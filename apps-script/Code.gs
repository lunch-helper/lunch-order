/**
 * LINE 午餐點餐機器人 — Google Apps Script 後端
 *
 * 一個網頁應用程式網址同時負責兩件事：
 *   1. LINE Webhook（網址後面要加 ?key=WEBHOOK_KEY）
 *   2. LIFF 點餐頁的 JSON API（POST，Content-Type: text/plain）
 *
 * 需要的「指令碼屬性」（專案設定 → 指令碼屬性）：
 *   LINE_CHANNEL_ACCESS_TOKEN  Messaging API 的 Channel access token（長期）
 *   LINE_CHANNEL_SECRET        Messaging API 的 Channel secret（目前 Apps Script 無法驗簽，先存著）
 *   LIFF_ID                    LIFF app 的 ID，例如 2001234567-AbCdEfGh
 *   GEMINI_API_KEY             Google AI Studio 的 API key
 *   ADMIN_USER_IDS             管理員 LINE userId，多個用逗號分隔
 *   WEBHOOK_KEY                Webhook 網址用的密語（執行 generateWebhookKey 自動產生）
 * 選填：
 *   GEMINI_MODEL               預設 gemini-3.5-flash-lite（免費額度比較多）
 *   GEMINI_FALLBACK_MODEL      備援模型，預設 gemini-flash-latest（主要模型就是它時改用 gemini-3.5-flash-lite）。填 off 關閉
 *   LOGIN_CHANNEL_ID           LINE Login channel ID（預設從 LIFF_ID 前半段取得）
 *   BOT_DESTINATION            Bot 的 userId（Uxxxx），設了會多檢查 webhook 的 destination 欄位
 */

var SHEET_MENUS = 'Menus';
var SHEET_ORDERS = 'Orders';
var SHEET_GROUPS = 'Groups';
// storeNotes（店家注意事項）是後來加的欄位，舊的試算表會自動補上標題
var MENU_HEADERS = ['menuId', 'createdAt', 'store', 'phone', 'cutoff', 'status', 'itemsJson', 'createdBy', 'note', 'storeNotes', 'hidden', 'groupId'];
// claimedAt / confirmedAt 是後來加的欄位：舊試算表第一次用到時會自動補上標題，不用手動改
// paidAmount（已確認收到的錢）是後來加的欄位，舊的試算表會自動補上標題
var ORDER_HEADERS = ['menuId', 'userId', 'displayName', 'linesJson', 'amount', 'updatedAt', 'paid', 'claimedAt', 'confirmedAt', 'paidAmount'];
var GROUP_HEADERS = ['groupId', 'firstSeen', 'lastSeen'];

/* ------------------------------------------------------------------ */
/* 入口                                                                */
/* ------------------------------------------------------------------ */

function doGet(e) {
  var p = (e && e.parameter) || {};
  // 診斷：瀏覽器打開「部署網址?diag=gemini&key=你的WEBHOOK_KEY」，對設定的模型各做一次最小的純文字呼叫
  if (p.diag === 'gemini') {
    if (!checkWebhookKey_(e)) return json_({ ok: false, error: 'key 不對。網址要加上 ?diag=gemini&key=指令碼屬性 WEBHOOK_KEY 的值' });
    try { return json_(geminiDiag_()); } catch (err) { return json_({ ok: false, error: redactKey_(String(err.message || err)) }); }
  }
  return json_({ ok: true, app: 'line-lunch-bot', message: '後端運作中。這個網址是給 LINE 和點餐頁用的。' });
}

function doPost(e) {
  MEMO_ = {};
  var body;
  try {
    body = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return json_({ ok: false, error: '格式錯誤' });
  }
  // LINE Webhook：內容一定有 events 陣列。
  // 刻意「不 return 任何東西」：Apps Script 回傳內容時會先 302 轉址，LINE 後台的「Verify」會顯示 302 錯誤；
  // 不回傳內容就會直接回 200，Verify 才會顯示成功。
  if (body && Array.isArray(body.events)) {
    if (checkWebhookKey_(e)) handleWebhook_(body);
    return;
  }
  return json_(handleApi_(body || {}));
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function prop_(key, def) {
  var v = PropertiesService.getScriptProperties().getProperty(key);
  return (v === null || v === undefined || v === '') ? def : String(v).trim();
}

/* ------------------------------------------------------------------ */
/* 安全：Webhook 密語、LIFF token 驗證、管理員                          */
/* ------------------------------------------------------------------ */

/**
 * Apps Script 的 doPost 讀不到 HTTP header，所以無法驗證 LINE 的 x-line-signature。
 * 替代做法：Webhook 網址加上只有你和 LINE 知道的 ?key=密語。
 * 另外機器人只用 reply（回覆）回應，偽造的事件拿不到有效的 replyToken，所以就算有人偽造也看不到資料。
 */
function checkWebhookKey_(e) {
  var expected = prop_('WEBHOOK_KEY', '');
  var got = (e && e.parameter && e.parameter.key) || '';
  return !!expected && got === expected;
}

function loginChannelId_() {
  var id = prop_('LOGIN_CHANNEL_ID', '');
  if (id) return id;
  var m = prop_('LIFF_ID', '').match(/^(\d+)-/);
  return m ? m[1] : '';
}

/** 用 LINE 的 verify API 驗證 LIFF access token，再取得本人 profile。防止有人冒充別人點餐。 */
function authUser_(token) {
  if (!token) throw new Error('沒有登入 LINE，請從 LINE 裡開啟點餐頁');
  var channelId = loginChannelId_();
  if (!channelId) throw new Error('後端還沒設定 LIFF_ID');
  var cache = CacheService.getScriptCache();
  var hash = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token));
  var cacheKey = 'tok_' + hash;
  var hit = cache.get(cacheKey);
  if (hit) return JSON.parse(hit);
  if (T_) T_.authFetch = true;

  var v = UrlFetchApp.fetch('https://api.line.me/oauth2/v2.1/verify?access_token=' + encodeURIComponent(token), { muteHttpExceptions: true });
  if (v.getResponseCode() !== 200) throw new Error('LINE 登入已過期，請關掉點餐頁重新開啟');
  var info = JSON.parse(v.getContentText());
  if (String(info.client_id) !== String(channelId)) throw new Error('登入來源不對（不是這個點餐系統的 LIFF）');
  if (!(Number(info.expires_in) > 0)) throw new Error('LINE 登入已過期，請重新開啟');

  var p = UrlFetchApp.fetch('https://api.line.me/v2/profile', {
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
  });
  if (p.getResponseCode() !== 200) throw new Error('讀不到 LINE 個人資料，請確認 LIFF 有勾選 profile 權限');
  var prof = JSON.parse(p.getContentText());
  var user = { userId: prof.userId, name: prof.displayName || 'LINE 使用者', picture: prof.pictureUrl || '' };
  // 記 6 小時（快取最長就是 6 小時，也不超過 token 剩下的有效時間），中午再開幾乎不用再問 LINE
  cache.put(cacheKey, JSON.stringify(user), Math.max(60, Math.min(21600, Number(info.expires_in) || 60)));
  return user;
}

/** 主管理員：指令碼屬性 ADMIN_USER_IDS 裡的人。只有主管理員能新增、移除管理員 */
function adminIds_() {
  return prop_('ADMIN_USER_IDS', '').split(/[,\s，]+/).filter(function (s) { return s; });
}
function isOwner_(userId) {
  return !!userId && adminIds_().indexOf(userId) >= 0;
}
/** 第一位主管理員：舊的收款方式、沒記發布者的舊菜單都算他的 */
function primaryOwner_() { return adminIds_()[0] || ''; }
function isAdmin_(userId) {
  return isOwner_(userId) || (!!userId && !!subAdmins_()[userId]);
}

/* ---------- 一般管理員（Admins 工作表）：主管理員在管理頁新增，除了管理管理員以外都能做 ---------- */
var SHEET_ADMINS = 'Admins';
var ADMIN_HEADERS = ['userId', 'name', 'addedAt', 'addedBy'];
var ADMINS_KEY_ = 'admins_v1';
function subAdmins_(fresh) {
  return cached_(ADMINS_KEY_, 600, fresh, function () {
    var map = {};
    readRows_(SHEET_ADMINS, ADMIN_HEADERS).forEach(function (r) {
      if (r.userId) map[String(r.userId)] = { name: String(r.name || ''), addedAt: Number(r.addedAt) || 0, _row: r._row };
    });
    return map;
  });
}
var USER_ID_RE_ = /^U[0-9a-f]{32}$/;
/** 名字：有本名就「本名（LINE 名稱）」 */
function personName_(userId, fallback) {
  var mem = membersMap_()[userId];
  var rn = mem ? mem.realName : '', ln = (mem && mem.lineName) || fallback || '';
  if (rn && ln && !sameName_(rn, ln)) return rn + '（' + ln + '）';
  return rn || ln;
}
/** 管理員名單＋可以加入的人（點過餐、填過本名的人） */
function apiListAdmins_() {
  var subs = subAdmins_(), owners = adminIds_(), taken = {};
  owners.forEach(function (id) { taken[id] = true; });
  var admins = owners.map(function (id) { return { userId: id, name: personName_(id) || '主管理員', owner: true }; });
  Object.keys(subs).sort(function (a, b) { return subs[a].addedAt - subs[b].addedAt; }).forEach(function (id) {
    if (taken[id]) return;
    taken[id] = true;
    admins.push({ userId: id, name: personName_(id, subs[id].name) || '（還沒點過餐）', owner: false, addedAt: subs[id].addedAt });
  });
  var seen = {}, candidates = [];
  var add = function (id, name, at) {
    if (!id || taken[id] || seen[id]) return;
    seen[id] = true;
    candidates.push({ userId: id, name: personName_(id, name) || name || id, at: at || 0 });
  };
  readTailRows_(SHEET_ORDERS, ORDER_HEADERS, 500).reverse().forEach(function (r) { add(String(r.userId), String(r.displayName || ''), Number(r.updatedAt)); });
  var mem = membersMap_();
  Object.keys(mem).forEach(function (id) { add(id, mem[id].lineName, 0); });
  return { ok: true, admins: admins, candidates: candidates.slice(0, 100) };
}
function apiAddAdmin_(user, req) {
  var id = String(req.userId || '').trim();
  if (!USER_ID_RE_.test(id)) throw new Error('ID 格式不對：要是 U 開頭、後面 32 個英數字（在點餐頁最下面「我的 ID」複製）');
  return withLock_(function () {
    if (isOwner_(id)) throw new Error('他已經是主管理員了');
    var map = subAdmins_(true);
    if (map[id]) throw new Error('他已經是管理員了');
    sheet_(SHEET_ADMINS, ADMIN_HEADERS).appendRow([id, cleanText_(req.name, 60), Date.now(), user.userId]);
    dropCache_(ADMINS_KEY_);
    return apiListAdmins_();
  });
}
function apiRemoveAdmin_(req) {
  var id = String(req.userId || '');
  return withLock_(function () {
    if (isOwner_(id)) throw new Error('主管理員不能在這裡移除（要改 Apps Script 的 ADMIN_USER_IDS）');
    var map = subAdmins_(true);
    if (!map[id]) throw new Error('他已經不是管理員了');
    sheet_(SHEET_ADMINS, ADMIN_HEADERS).deleteRow(map[id]._row);
    dropCache_(ADMINS_KEY_);
    return apiListAdmins_();
  });
}

/**
 * 菜單綁群組：發布時選了群組的菜單，只有那個群組的成員（和管理員）看得到、點得了。
 * 向 LINE 查「這個人是不是群組成員」（不用推播額度）。是成員記 6 小時；不是記 10 分鐘（剛加入群組的人很快就能點）。
 * 查詢失敗（網路、LINE 出錯）當作不是成員，但不記，下次再查。
 */
function isGroupMember_(groupId, userId) {
  if (!groupId) return true;
  if (!userId) return false;
  var cache = CacheService.getScriptCache(), key = 'gm_' + groupId + '_' + userId;
  var hit = cache.get(key);
  if (hit) return hit === '1';
  var token = prop_('LINE_CHANNEL_ACCESS_TOKEN', '');
  if (!token) return false;
  var code = 0, tg = Date.now();
  try {
    code = UrlFetchApp.fetch('https://api.line.me/v2/bot/group/' + encodeURIComponent(groupId) + '/member/' + encodeURIComponent(userId), {
      headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
    }).getResponseCode();
  } catch (e) { return false; }
  tMark_('查群組成員', tg);
  if (code === 200) { cache.put(key, '1', 21600); return true; }
  if (code === 400 || code === 403 || code === 404) cache.put(key, '0', 600);
  return false;
}
/** 這個人能不能看、能不能點這份菜單。memo：同一次呼叫裡，同一個群組只查一次 */
function canAccessMenu_(user, admin, m, memo) {
  if (admin || !m || !m.groupId) return true;
  memo = memo || {};
  if (!(m.groupId in memo)) memo[m.groupId] = isGroupMember_(m.groupId, user && user.userId);
  return memo[m.groupId];
}
function assertMenuAccess_(user, m) {
  if (canAccessMenu_(user, isAdmin_(user.userId), m)) return;
  throw new Error('這份菜單只限「' + groupName_(m.groupId) + '」的成員點餐');
}

/* ------------------------------------------------------------------ */
/* 試算表存取                                                          */
/* ------------------------------------------------------------------ */

var HEADERS_CHECKED_ = {};

/** 取得工作表；不存在就建立。已存在但缺少新欄位的標題，會自動補上（舊資料不動） */
function sheet_(name, headers) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    HEADERS_CHECKED_[name] = true;
  } else if (!HEADERS_CHECKED_[name]) {
    HEADERS_CHECKED_[name] = true;
    // 標題檢查過就記 6 小時，之後每次呼叫少讀一次試算表
    var hk = 'hdr_' + name + '_' + headers.length;
    var hc = CacheService.getScriptCache();
    if (hc.get(hk)) return sh;
    if (sh.getMaxColumns && sh.getMaxColumns() < headers.length) {
      sh.insertColumnsAfter(sh.getMaxColumns(), headers.length - sh.getMaxColumns());
    }
    var cur = sh.getRange(1, 1, 1, headers.length).getValues()[0];
    var fixed = false;
    for (var i = 0; i < headers.length; i++) {
      if (cur[i] === '' || cur[i] === null || cur[i] === undefined) { cur[i] = headers[i]; fixed = true; }
    }
    if (fixed) sh.getRange(1, 1, 1, headers.length).setValues([cur]); // 一次寫完，不要一格一格寫
    hc.put(hk, '1', 21600);
  }
  return sh;
}

/* ---- 快取（CacheService）：常讀、少寫的資料。寫入時一定要呼叫 dropCache_ ---- */
var CACHE_MAX_ = 95000; // CacheService 一個值最多 100KB
/*
 * 一個快取值最多 100KB：太大的切成好幾塊存（key、key#1、key#2…），第一塊開頭記「~塊數~」。
 * 以前超過就整個不存，菜單一多就每次都要讀試算表。
 */
var CACHE_CHUNKS_ = 10;
function cacheGetJson_(key) {
  try {
    var c = CacheService.getScriptCache(), v = c.get(key);
    if (!v) return null;
    var m = /^~(\d+)~/.exec(v);
    if (!m) return JSON.parse(v);
    var n = Number(m[1]), keys = [];
    for (var i = 1; i < n; i++) keys.push(key + '#' + i);
    var got = c.getAll(keys), s = v.slice(m[0].length);
    for (var j = 0; j < keys.length; j++) { if (got[keys[j]] == null) return null; s += got[keys[j]]; }
    return JSON.parse(s);
  } catch (e) { return null; }
}
function cachePutJson_(key, obj, sec) {
  try {
    var t = JSON.stringify(obj), c = CacheService.getScriptCache();
    if (t.length < CACHE_MAX_) { c.put(key, t, sec); return; }
    var n = Math.ceil(t.length / CACHE_MAX_);
    if (n > CACHE_CHUNKS_) return;
    var all = {};
    for (var i = 0; i < n; i++) all[i ? key + '#' + i : key] = (i ? '' : '~' + n + '~') + t.slice(i * CACHE_MAX_, (i + 1) * CACHE_MAX_);
    c.putAll(all, sec);
  } catch (e) {}
}
/**
 * 清掉快取。用「版本號」的方式：版本號換掉，舊的快取就再也不會被讀到；
 * 就算有一個正在讀舊資料的請求晚一步寫回快取，也是寫在舊版本號底下，不會蓋掉新資料。
 */
function dropCache_(key) {
  delete MEMO_[key];
  SpreadsheetApp.flush(); // 先真的寫進試算表再換版本號，不然別人可能把還沒更新的內容記到新版本號底下
  try { CacheService.getScriptCache().put('ver_' + key, String(Date.now()) + Math.random().toString(36).slice(2, 6), 21600); } catch (e) {}
}
function verKey_(key) {
  var v = null;
  try { v = CacheService.getScriptCache().get('ver_' + key); } catch (e) {}
  return key + '@' + (v || '0');
}

/**
 * 讀一份常用資料：這次請求讀過就直接用（MEMO_），再來是快取，都沒有才讀試算表。fresh：一定要重讀試算表。
 * 回傳的是共用的那一份，要排序先 slice()。
 */
var MEMO_ = {};
function cached_(name, sec, fresh, read) {
  if (!fresh && MEMO_[name]) return MEMO_[name];
  var key = verKey_(name), hit = fresh ? null : cacheGetJson_(key);
  if (!hit) { hit = read(); cachePutJson_(key, hit, sec); }
  return (MEMO_[name] = hit);
}

/* ---- 計時：管理員的回應會附上各步驟花了多久（_t），網頁最下面看得到 ---- */
var T_ = null;
function tMark_(label, since) {
  if (!T_) return;
  var ms = Date.now() - since;
  for (var i = 0; i < T_.steps.length; i++) if (T_.steps[i][0] === label) { T_.steps[i][1] += ms; return; }
  T_.steps.push([label, ms]);
}

function readRows_(name, headers) {
  var t = Date.now();
  var sh = sheet_(name, headers);
  var values = sh.getDataRange().getValues();
  tMark_('讀 ' + name, t);
  var rows = [];
  for (var r = 1; r < values.length; r++) {
    var obj = { _row: r + 1 };
    for (var c = 0; c < headers.length; c++) obj[headers[c]] = values[r][c];
    rows.push(obj);
  }
  return rows;
}

/** 只讀工作表最後 n 列（新的資料都在最後面），試算表越用越大也不會變慢 */
function readTailRows_(name, headers, n) {
  var t = Date.now();
  var sh = sheet_(name, headers);
  var last = sh.getLastRow();
  if (last < 2) { tMark_('讀 ' + name, t); return []; }
  var start = Math.max(2, last - n + 1);
  var values = sh.getRange(start, 1, last - start + 1, headers.length).getValues();
  tMark_('讀 ' + name, t);
  return values.map(function (v, i) {
    var obj = { _row: start + i };
    for (var c = 0; c < headers.length; c++) obj[headers[c]] = v[c];
    return obj;
  });
}

/**
 * 只讀第一欄（編號）是 ids 的那幾列：先讀編號欄找列號，再讀那幾列。隔一列以內的一起讀，少跑幾趟。
 * 給一列很大的工作表用（照片、菜單的品項），不用把整張表讀出來。
 */
function rowsById_(name, headers, ids) {
  var want = {}, t = Date.now();
  ids.forEach(function (id) { want[String(id)] = true; });
  var sh = sheet_(name, headers), last = sh.getLastRow(), runs = [], out = [];
  if (last >= 2 && ids.length) {
    sh.getRange(2, 1, last - 1, 1).getValues().forEach(function (v, i) {
      if (!want[String(v[0])]) return;
      var run = runs[runs.length - 1];
      if (run && i + 2 - run.to <= 2) run.to = i + 2; else runs.push({ from: i + 2, to: i + 2 });
    });
  }
  runs.forEach(function (run) {
    sh.getRange(run.from, 1, run.to - run.from + 1, headers.length).getValues().forEach(function (v, i) {
      if (!want[String(v[0])]) return;
      var obj = { _row: run.from + i };
      for (var c = 0; c < headers.length; c++) obj[headers[c]] = v[c];
      out.push(obj);
    });
  });
  tMark_('讀 ' + name, t);
  return out;
}

/** 整張表，但只讀前 n 欄和 more 那一欄（跳過中間很大的欄位） */
function headRows_(name, headers, n, more) {
  var t = Date.now(), sh = sheet_(name, headers), last = sh.getLastRow();
  if (last < 2) return [];
  var a = sh.getRange(2, 1, last - 1, n).getValues();
  var b = sh.getRange(2, headers.indexOf(more) + 1, last - 1, 1).getValues();
  tMark_('讀 ' + name, t);
  return a.map(function (v, i) {
    var obj = { _row: i + 2 };
    for (var c = 0; c < n; c++) obj[headers[c]] = v[c];
    obj[more] = b[i][0];
    return obj;
  }).filter(function (r) { return r[headers[0]]; });
}

/*
 * 電話：試算表看到全是數字會自動轉成數字，開頭的 0 就不見了（0901323796 → 901323796）。
 * 寫入時前面加 '（試算表當文字存，畫面上看不到這個符號）；
 * 讀到 8～9 位的「數字」就是被吃掉 0 的舊資料，補回去（台灣電話都是 0 開頭）。
 */
function phoneCell_(p) { p = String(p || ''); return p ? "'" + p : ''; }
function phoneOut_(v) {
  if (typeof v === 'number' && isFinite(v)) {
    var s = String(v);
    return /^\d{8,9}$/.test(s) ? '0' + s : s;
  }
  return String(v || '');
}

function rowToMenu_(r) {
  var items = [];
  try { items = JSON.parse(r.itemsJson || '[]'); } catch (e) {}
  return {
    menuId: String(r.menuId), createdAt: Number(r.createdAt), store: String(r.store || ''),
    phone: phoneOut_(r.phone), cutoff: Number(r.cutoff), status: String(r.status || 'open'),
    items: items, createdBy: String(r.createdBy || ''), note: String(r.note || ''), storeNotes: String(r.storeNotes || ''),
    hidden: r.hidden === true || String(r.hidden).toUpperCase() === 'TRUE', groupId: String(r.groupId || ''), _row: r._row
  };
}

function rowToOrder_(r) {
  var lines = [];
  try { lines = JSON.parse(r.linesJson || '[]'); } catch (e) {}
  return {
    menuId: String(r.menuId), userId: String(r.userId), name: String(r.displayName || ''),
    lines: lines, amount: Number(r.amount) || 0, updatedAt: Number(r.updatedAt) || 0,
    paid: r.paid === true || String(r.paid).toUpperCase() === 'TRUE',
    claimedAt: Number(r.claimedAt) || 0, confirmedAt: Number(r.confirmedAt) || 0,
    // 空白 = 舊資料（還沒有這欄），由 paidAmountOf_ 依 paid 推算
    paidAmount: r.paidAmount === '' || r.paidAmount === null || r.paidAmount === undefined ? '' : Number(r.paidAmount) || 0,
    _row: r._row
  };
}

/** 給本人看的訂單（含付款狀態） */
function myOrderView_(o) {
  var b = payBalance_(o);
  return {
    lines: o.lines, amount: o.amount, updatedAt: o.updatedAt, paid: payStatusOf_(o) === 'confirmed',
    payStatus: payStatusOf_(o), claimedAt: o.claimedAt || 0, confirmedAt: o.confirmedAt || 0,
    paidAmount: b.paidAmount, due: b.due, refund: b.refund
  };
}

/** 所有菜單的基本資料（不含品項，品項很大）：點餐紀錄、欠款總表用 */
function menuHeads_() {
  return headRows_(SHEET_MENUS, MENU_HEADERS, 6, 'createdBy').map(rowToMenu_);
}

/** 最近 30 份菜單（點餐頁、機器人用）。快取 15 分鐘（keepWarm 每 5 分鐘更新），發布、結單、重新開放時清掉 */
var RECENT_MENUS_KEY_ = 'menus_recent_v2'; // v2：電話補回開頭的 0
function recentMenus_(fresh) {
  return cached_(RECENT_MENUS_KEY_, 900, fresh, function () {
    return readTailRows_(SHEET_MENUS, MENU_HEADERS, 30).filter(function (r) { return r.menuId; }).map(rowToMenu_);
  });
}

function currentMenu_(fresh) {
  return recentMenus_(fresh).slice().sort(function (a, b) { return b.createdAt - a.createdAt; })[0] || null;
}

function menuById_(id, fresh) {
  // 要寫入的時候（fresh）不用快取，列號一定要是最新的
  if (!id) return currentMenu_(fresh);
  var found = fresh ? null : recentMenus_().filter(function (m) { return m.menuId === String(id); })[0];
  if (!found) found = rowsById_(SHEET_MENUS, MENU_HEADERS, [id]).map(rowToMenu_)[0];
  if (!found) throw new Error('找不到這份菜單');
  return found;
}

function ordersFor_(menuId) {
  return ordersForMenus_([menuId]);
}

/**
 * 好幾份菜單的訂單。先只讀 menuId 那一欄找到第一筆相關的列，再讀從那裡到最後的列，
 * 舊訂單越來越多也不用整張表讀出來。
 */
function ordersForMenus_(menuIds) {
  var want = {};
  menuIds.forEach(function (id) { want[String(id)] = true; });
  var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
  var last = sh.getLastRow();
  if (last < 2) return [];
  var ids = sh.getRange(2, 1, last - 1, 1).getValues();
  var first = -1;
  for (var i = 0; i < ids.length; i++) { if (want[String(ids[i][0])]) { first = i + 2; break; } }
  if (first < 0) return [];
  var values = sh.getRange(first, 1, last - first + 1, ORDER_HEADERS.length).getValues();
  var out = [];
  values.forEach(function (v, k) {
    if (!want[String(v[0])]) return;
    var obj = { _row: first + k };
    for (var c = 0; c < ORDER_HEADERS.length; c++) obj[ORDER_HEADERS[c]] = v[c];
    out.push(rowToOrder_(obj));
  });
  return out;
}

function withLock_(fn) {
  var lock = LockService.getScriptLock(), t = Date.now();
  lock.waitLock(15000);
  tMark_('等其他人', t);
  MEMO_ = {}; // 等的時候別人可能剛改過（例如結單），前面讀過的不能再用
  try {
    var r = fn();
    SpreadsheetApp.flush(); // 真的寫進試算表才放開鎖，不然下一個人會讀到還沒更新的資料；寫失敗要回報，不能當成功
    return r;
  } finally { lock.releaseLock(); }
}

function publicMenu_(m, now) {
  if (!m) return null;
  return {
    menuId: m.menuId, store: m.store, phone: m.phone, cutoff: m.cutoff,
    cutoffText: formatTime_(m.cutoff), status: m.status, open: menuIsOpen_(m, now),
    items: m.items, note: m.note, storeNotes: m.storeNotes || '', groupId: m.groupId || '',
    payOwner: payOwnerOf_(m), payOwnerName: personName_(payOwnerOf_(m)) || '管理員'
  };
}
/** 誰收這份菜單的錢：發布的人（舊菜單沒記就算第一位主管理員） */
function payOwnerOf_(m) { return (m && m.createdBy) || primaryOwner_(); }
/** 統計、收錢、結單、重開、推播：發布的人和主管理員才能做 */
function canManageMenu_(userId, m) { return isOwner_(userId) || payOwnerOf_(m) === userId; }
function assertManage_(user, m) {
  if (m && !canManageMenu_(user.userId, m)) throw new Error('這份菜單是 ' + (personName_(payOwnerOf_(m)) || '其他管理員') + ' 發布的，只有他能管理');
}

/* ------------------------------------------------------------------ */
/* LIFF API                                                            */
/* ------------------------------------------------------------------ */

/**
 * 定時喊醒：Apps Script 閒置一陣子再被呼叫會比較慢（冷啟動），也順便把常用資料放回快取。
 * 在 Apps Script 左邊「觸發條件」手動新增：函式 keepWarm、時間驅動、分鐘計時器、每 5 分鐘（步驟在 SETUP.md）。
 * 會變動的每次重讀，快取才不會剛好在有人開頁時到期。
 */
function keepWarm() {
  recentMenus_(true);
  membersMap_(true);
  subAdmins_(true);
  allStores_(true);
  payMetas_();
  itemPhotoList_();
  apiListGroups_();
}
function setupKeepWarm() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'keepWarm') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('keepWarm').timeBased().everyMinutes(5).create();
  keepWarm();
  Logger.log('已設定：每 5 分鐘自動喊醒一次');
}

function handleApi_(req) {
  try {
    var action = String(req.action || '');
    if (action === 'ping') return { ok: true, now: Date.now() };
    T_ = { t0: Date.now(), steps: [] };
    var ta = Date.now();
    var user = authUser_(req.accessToken);
    tMark_(T_.authFetch ? '登入（問 LINE）' : '登入', ta);
    var admin = isAdmin_(user.userId);
    var res = handleAction_(action, user, admin, req);
    if (admin && res && res.ok) {
      res._t = { total: Date.now() - T_.t0, steps: T_.steps };
      res.isOwner = isOwner_(user.userId);
    }
    return res;
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  } finally {
    T_ = null;
  }
}

function handleAction_(action, user, admin, req) {
    switch (action) {
      case 'me': return { ok: true, user: user, isAdmin: admin, isOwner: isOwner_(user.userId) };
      case 'getMenu': return apiGetMenu_(user, admin, req);
      case 'bootstrap': return apiBootstrap_(user, admin, req);
      case 'saveOrder': return apiSaveOrder_(user, req);
      case 'cancelOrder': return apiCancelOrder_(user, req);
      case 'setRealName': return apiSetRealName_(user, req);
      case 'myHistory': return apiMyHistory_(user);
      // 收款資訊（銀行帳號、QR code）：自己的，和自己有點餐的菜單的發布者的
      case 'getPayInfo': return apiGetPayInfo_(user, admin, req);
      case 'getPayImages': return apiGetPayImages_(user, admin, req);
      case 'claimPaid': return apiClaimPaid_(user, req);
      // 品項照片：大家都能傳；換、刪只有管理員和原上傳者
      case 'getItemPhotos': return apiGetItemPhotos_(req);
      case 'saveItemPhoto': return apiSaveItemPhoto_(user, admin, req);
      case 'deleteItemPhoto': return apiDeleteItemPhoto_(user, admin, req);
    }
    if (!admin) throw new Error('只有管理員可以使用這個功能');
    switch (action) {
      case 'extractMenu': return apiExtractMenu_(req);
      case 'publishMenu': return apiPublishMenu_(user, req);
      case 'closeMenu': return apiSetStatus_(user, req, 'closed');
      case 'reopenMenu': return apiSetStatus_(user, req, 'open');
      case 'hideMenu': return apiHideMenu_(req);
      case 'getSummary': return apiGetSummary_(user, req);
      case 'setPaid': return apiSetPaid_(user, req);
      case 'listDebts': return { ok: true, debts: debtsOf_(user) };
      case 'setPaidAll': return apiSetPaidAll_(user, req);
      case 'listMenus': return apiListMenus_();
      case 'listGroups': return apiListGroups_();
      case 'pushMenu': return apiPushMenu_(user, req);
      case 'savePayMethod': return apiSavePayMethod_(user, req);
      case 'deletePayMethod': return apiDeletePayMethod_(user, req);
      case 'listStores': return apiListStores_();
      case 'saveStore': return apiSaveStore_(req);
      case 'deleteStore': return apiDeleteStore_(req);
      case 'updateMenu': return apiUpdateMenu_(req);
      case 'adminData': return apiAdminData_(user, admin, req);
    }
    if (!isOwner_(user.userId)) throw new Error('只有主管理員可以管理管理員');
    switch (action) {
      case 'listAdmins': return apiListAdmins_();
      case 'addAdmin': return apiAddAdmin_(user, req);
      case 'removeAdmin': return apiRemoveAdmin_(req);
    }
    throw new Error('未知的動作：' + action);
}

/**
 * 點餐頁資料。可以同時開好幾份菜單（例如便當＋飲料），全部回傳在 menus，每份附上「我的訂單」。
 * menu / myOrder 是第一份（舊版網頁相容）。req.menuId：分享連結指定的菜單，一定會包含在內。
 * out：給了就把讀到的訂單（所有人的）放在 out.menus、out.orders，後端自己算統計用，不會回傳給網頁。
 */
function apiGetMenu_(user, admin, req, out) {
  var now = Date.now();
  var wantId = req && req.menuId ? String(req.menuId) : '';
  var menus = recentMenus_();
  if (wantId && !menus.some(function (m) { return m.menuId === wantId; })) {
    try { menus = menus.concat([menuById_(wantId)]); } catch (e) {}
  }
  // 綁了群組的菜單：不是成員就不列（先過濾再挑，免得「沒有開放中的菜單」時列出別的群組的舊菜單）
  var denied = null;
  if (!admin) {
    var memo = {};
    var wanted = wantId ? menus.filter(function (m) { return m && m.menuId === wantId; })[0] : null;
    menus = menus.filter(function (m) { return m && canAccessMenu_(user, false, m, memo); });
    if (wanted && !canAccessMenu_(user, false, wanted, memo)) {
      denied = { store: wanted.store, groupName: groupName_(wanted.groupId) };
      wantId = '';
    }
  }
  var act = activeMenus_(menus, now, wantId);
  var orders = act.length ? ordersForMenus_(act.map(function (m) { return m.menuId; })) : [];
  if (out) { out.menus = act; out.orders = orders; }
  var mineAll = orders.filter(function (o) { return o.userId === user.userId; });
  var list = act.map(function (m) {
    var o = mineAll.filter(function (x) { return x.menuId === m.menuId; })[0];
    return { menu: publicMenu_(m, now), myOrder: o ? myOrderView_(o) : null };
  });
  return {
    ok: true, user: withRealName_(user), isAdmin: admin, now: now, menus: list, denied: denied,
    menu: list[0] ? list[0].menu : null, myOrder: list[0] ? list[0].myOrder : null
  };
}

/**
 * 開頁面時一次拿齊（取代 getMenu + getPayInfo + listMenus + listStores + listGroups 好幾趟）：
 * - 所有人：開放中的菜單、每份的「我的訂單」、收款方式（有訂單才給，圖片比較大）
 * - 管理員：再加上菜單清單、常用店家、群組、統計頁會先看的那份統計
 */
function apiBootstrap_(user, admin, req) {
  var got = {}, r = apiGetMenu_(user, admin, req, got);
  var hasOrder = r.menus.some(function (x) { return !!x.myOrder; });
  // lazyPayImages：新版網頁只要名稱、備註和圖片的更新時間，圖片另外用 getPayImages 拿（手機有記住就不用再下載）
  if (hasOrder || admin) r.payMethods = visiblePays_(user, admin, r, req && req.lazyPayImages);
  if (admin) {
    r.admin = { menus: apiListMenus_().menus, stores: apiListStores_().stores, groups: apiListGroups_().groups, sum: firstSum_(user, got) };
  }
  r.itemPhotos = itemPhotoList_();
  return r;
}
/**
 * 統計頁會先看的那份（自己發布的，開放中的優先，跟網頁的 pickSumMenu_ 同一套）。
 * 只用這次已經讀到的訂單來算；那份的訂單沒讀到就不給，網頁自己再抓，開頁不會因此變慢。
 */
function firstSum_(user, got) {
  try {
    var now = Date.now();
    var mine = recentMenus_().filter(function (m) { return payOwnerOf_(m) === user.userId; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    var m = mine.filter(function (x) { return menuIsOpen_(x, now); })[0] || mine[0];
    if (!m || !got.menus.some(function (x) { return x.menuId === m.menuId; })) return undefined;
    return sumView_(m, got.orders.filter(function (o) { return o.menuId === m.menuId; }));
  } catch (e) { return undefined; }
}

/**
 * 能不能看收款資訊：管理員，或在點餐頁列出的菜單（跟 bootstrap 同一套，含 req.menuId 指定的那份）有訂單的人。
 * 只拿到點餐連結、沒有點餐的人看不到銀行帳號和收款碼。
 */
/** 看得到誰的收款方式：管理員看得到自己的；有點餐的菜單，看得到發布者的 */
function payOwnersFor_(user, admin, menuList) {
  var owners = {};
  if (admin) owners[user.userId] = true;
  (menuList.menus || []).forEach(function (x) { if (x.myOrder && x.menu) owners[x.menu.payOwner] = true; });
  return owners;
}
/** 管理頁要的資料一次給（以前分 4 次呼叫，每次都要多付 1.5～2.5 秒的固定成本） */
function apiAdminData_(user, admin, req) {
  var got = {}, list = apiGetMenu_(user, admin, req, got);
  return {
    ok: true, menus: apiListMenus_().menus, stores: apiListStores_().stores, groups: apiListGroups_().groups,
    payMethods: visiblePays_(user, admin, list, true), itemPhotos: itemPhotoList_(), sum: firstSum_(user, got)
  };
}
function visiblePays_(user, admin, menuList, lazy) {
  var owners = payOwnersFor_(user, admin, menuList);
  var list = lazy ? payMetas_() : allPayMethods_().map(publicPay_);
  return list.filter(function (m) { return owners[m.ownerId || primaryOwner_()]; });
}

function apiSaveOrder_(user, req) {
  // 群組成員檢查要呼叫 LINE，放在鎖外面，不要讓其他人排隊等
  var pre = menuById_(req.menuId);
  if (pre) assertMenuAccess_(user, pre);
  return withLock_(function () {
    var now = Date.now();
    var m = menuById_(req.menuId);
    if (!m) throw new Error('目前沒有開放點餐的菜單');
    if (!menuIsOpen_(m, now)) throw new Error('已經截止囉，不能再修改。請直接找管理員。');
    var result = sanitizeLines_(req.lines, m.items);
    // 第一次點餐時網頁會一起送本名，順便記下來
    if (req.realName !== undefined && cleanText_(req.realName, 20)) saveRealName_(user, req.realName);
    var shownName = orderName_(user);
    var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
    var existing = ordersFor_(m.menuId).filter(function (o) { return o.userId === user.userId; })[0];
    // 已確認收到的錢保留：加點只要補差額，改少或取消就是管理員要退錢
    var pay = carryPayment_(existing, result.amount);
    if (!result.lines.length && !pay.paidAmount) {
      if (existing) sh.deleteRow(existing._row);
      return { ok: true, myOrder: null };
    }
    // 取消訂單但已經付過錢：留下一筆 $0 的訂單，等管理員退款後按「已退款」才刪掉
    var row = [m.menuId, user.userId, shownName, JSON.stringify(result.lines), result.amount, now,
      pay.paid, pay.claimedAt || '', pay.confirmedAt || '', pay.paidAmount || ''];
    if (existing) sh.getRange(existing._row, 1, 1, row.length).setValues([row]);
    else sh.appendRow(row);
    return { ok: true, myOrder: myOrderView_({ lines: result.lines, amount: result.amount, updatedAt: now, paid: pay.paid,
      claimedAt: pay.claimedAt, confirmedAt: pay.confirmedAt, paidAmount: pay.paidAmount || '' }) };
  });
}

/* ---------- 本名（Members 工作表）：讓管理員認得出是誰，統計頁顯示「本名（LINE 名稱）」 ---------- */
var SHEET_MEMBERS = 'Members';
var MEMBER_HEADERS = ['userId', 'realName', 'lineName', 'updatedAt'];
var MEMBERS_KEY_ = 'members_v2';
function membersMap_(fresh) {
  return cached_(MEMBERS_KEY_, 600, fresh, function () {
    var map = {};
    readRows_(SHEET_MEMBERS, MEMBER_HEADERS).forEach(function (r) {
      if (r.userId) map[String(r.userId)] = { realName: String(r.realName || ''), lineName: String(r.lineName || ''), _row: r._row };
    });
    return map;
  });
}
function realNameOf_(userId) {
  var m = membersMap_()[userId];
  return m ? m.realName : '';
}
function withRealName_(user) {
  var u = {};
  for (var k in user) u[k] = user[k];
  u.realName = realNameOf_(user.userId);
  return u;
}
/** 訂單上的名字：有本名就是「本名（LINE 名稱）」，本名和 LINE 名稱一樣就只寫一次 */
function orderName_(user) {
  var rn = realNameOf_(user.userId);
  if (!rn) return user.name;
  return sameName_(rn, user.name) ? rn : rn + '（' + user.name + '）';
}
function saveRealName_(user, name) {
  var rn = cleanText_(name, 20);
  if (!rn) throw new Error('請填本名');
  var map = membersMap_(true);
  var sh = sheet_(SHEET_MEMBERS, MEMBER_HEADERS);
  var row = [user.userId, rn, user.name, Date.now()];
  if (map[user.userId]) sh.getRange(map[user.userId]._row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  dropCache_(MEMBERS_KEY_);
  return rn;
}
/** 改本名：也把還開著的菜單裡自己的訂單名字一起改掉 */
function apiSetRealName_(user, req) {
  return withLock_(function () {
    var rn = saveRealName_(user, req.realName);
    var shown = orderName_(user), now = Date.now();
    var open = recentMenus_().filter(function (m) { return menuIsOpen_(m, now); }).map(function (m) { return m.menuId; });
    if (open.length) {
      var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
      ordersForMenus_(open).forEach(function (o) {
        if (o.userId === user.userId && o.name !== shown) sh.getRange(o._row, 3).setValue(shown);
      });
    }
    return { ok: true, realName: rn };
  });
}

function apiCancelOrder_(user, req) {
  return apiSaveOrder_(user, { menuId: req.menuId, lines: [] });
}

/**
 * 我的點餐紀錄：最近 60 天自己的訂單（只讀 Orders 最後 3000 列）。
 * 取消的訂單不列，除非已經付過錢、還要退款。
 */
var HISTORY_DAYS_ = 60;
function apiMyHistory_(user) {
  var now = Date.now(), since = now - HISTORY_DAYS_ * 86400000;
  var mine = readTailRows_(SHEET_ORDERS, ORDER_HEADERS, 3000).filter(function (r) { return String(r.userId) === user.userId; }).map(rowToOrder_);
  var menus = {};
  if (mine.length) menuHeads_().forEach(function (m) { menus[m.menuId] = m; });
  var thisMonth = twParts_(now), month = { count: 0, amount: 0 }, unpaid = 0;
  var list = [];
  mine.forEach(function (o) {
    var m = menus[o.menuId];
    if (!m || m.createdAt < since) return;
    var b = payBalance_(o);
    var has = o.lines && o.lines.length;
    if (!has && !b.refund) return;
    var p = twParts_(m.cutoff || m.createdAt);
    if (has && p.y === thisMonth.y && p.mo === thisMonth.mo) { month.count++; month.amount += o.amount; }
    unpaid += b.due;
    list.push({
      menuId: o.menuId, store: m.store, at: m.cutoff || m.createdAt, dateText: formatDate_(m.cutoff || m.createdAt),
      items: (o.lines || []).map(function (l) { return lineLabel_(l) + ' ×' + l.qty; }),
      amount: o.amount, payStatus: payStatusOf_(o), paidAmount: b.paidAmount, due: b.due, refund: b.refund,
      open: menuIsOpen_(m, now)
    });
  });
  list.sort(function (a, b) { return b.at - a.at; });
  return { ok: true, days: HISTORY_DAYS_, month: { count: month.count, amount: month.amount, label: thisMonth.mo + ' 月' }, unpaid: unpaid, orders: list };
}

function apiExtractMenu_(req) {
  var b64 = String(req.imageBase64 || '');
  if (!b64) throw new Error('沒有收到照片');
  if (b64.length > 8 * 1024 * 1024) throw new Error('照片太大，請重新拍或裁切');
  var mime = /^image\/(jpeg|png|webp)$/.test(req.mimeType) ? req.mimeType : 'image/jpeg';
  return { ok: true, result: geminiExtract_(b64, mime) };
}

var GEMINI_PROMPT = [
  '這是一張台灣餐廳/便當店的紙本菜單照片。請把菜單上所有可以點的餐點列出來，輸出 JSON。',
  '規則：',
  '1. name：品名，使用繁體中文，照菜單上的寫法，不要加價格。',
  '2. 欄位式規格：如果同一列品名旁邊有好幾個價格欄（例如欄位標題是「麵 178｜粄條 178｜手工麵疙瘩 188」，或大/小、乾/湯），這是「一個品項、多個規格」：',
  '   - 只輸出一個品項，不要拆成好幾個品項。',
  '   - price 填這些規格裡最便宜的價格。',
  '   - options 把每一個規格都列出來（包含最便宜的那個），add 是這個規格的價格減掉 price，所以最便宜的規格 add 是 0。',
  '     例：{"name":"特選牛雙寶","price":178,"options":[{"name":"麵","add":0},{"name":"粄條","add":0},{"name":"手工麵疙瘩","add":10}]}',
  '3. 只有一種價格的品項：price 填那個價格，options 給空陣列。如果菜單有寫「加大 +10」這種加價，可以放進 options：[{"name":"加大","add":10}]。',
  '4. price 看不清楚或沒有標價填 null。',
  '5. category：菜單上的分類標題（例如 便當、咖哩、麵類、湯品、飲料），沒有就給空字串。',
  '6. 菜單很密的話也要把所有品項都列出來，不要漏掉、不要合併不同品項。只列菜單上真的有的品項，不要自己編造。',
  '7. store 填店名、phone 填電話（看得到的話），沒有就給空字串。',
  '   notes：整家店的注意事項，例如菜單最下面的附註「本店飲品使用台灣鮮乳」「可自備環保杯」，每則一行（用換行分開），沒有就給空字串。只關係到特定品項的附註不要放這裡，照規則 15 寫進那些品項的 desc。',
  '8. isDrink：這個品項是不是「飲料」（可以選甜度、冰塊的，例如奶茶、紅茶、咖啡、果汁、可樂、豆漿）。是就 true，不是就 false。',
  '   注意：茶葉蛋、奶油類餐點、烏龍麵、冬瓜排骨湯這類食物不是飲料。分類標題是「飲料」「飲品」底下的品項通常是飲料。',
  '9. isAddon：這個品項是不是「加料」——菜單上「加料」「配料」「加購」「加」區塊裡、要加在別的品項上的東西（例如珍珠、椰果、蘆薈、粉圓、仙草、布丁、加蛋）。是就 true，category 填「加料」；一般可以單點的品項填 false。加料的 price 填加價金額（例如「+10」就填 10），isDrink 填 false。',
  '10. desc：品項的說明，例如套餐內容、附餐、份量、注意事項（菜單上寫在這個品項旁邊，或寫在整個區塊上方、適用整區的說明，例如「套餐均附中杯紅茶，飲料升級需補差價」）。用一句短的繁體中文，沒有就給空字串。',
  '11. setDrink：套餐或附餐有「附飲料」時，填 {"name": 附的那杯飲料, "price": 那杯飲料的價格}。',
  '   - name 盡量用菜單飲料區裡的品名（例如說明寫「附中杯紅茶」、飲料區有「錫蘭紅茶 中25 大30」，就填 "錫蘭紅茶"）。',
  '   - price 填飲料區那杯飲料「附的那個杯型」的價格（例如中杯 25）；飲料區找不到就填 null。',
  '   - 沒有附飲料的品項填 null。',
  '12. temps：飲料可以選的溫度，只能用 "冰"、"溫"、"熱"。菜單寫（冰/溫/熱）就填 ["冰","溫","熱"]，只寫（冰）就填 ["冰"]，寫（冰/熱）就填 ["冰","熱"]。看不出來、或不是飲料，給空陣列。',
  '13. 飲料有中杯、大杯兩個價格欄時，依規則 2 處理：price 填中杯價，options 填 [{"name":"中","add":0},{"name":"大","add":大杯價減中杯價}]。',
  '14. 圖例：菜單上常有圖例說明符號的意思（例如「冰 = 僅限冰飲」「固 = 固定糖冰」）。先讀圖例，再看每個品項有沒有標這些符號，套到那個品項上：',
  '   - 「僅限冰飲」「只有冰的」：temps 填 ["冰"]；「僅限熱飲」：temps 填 ["熱"]。',
  '   - 其他限制寫進 desc，例如「固定甜度」「固定無糖」「固定糖冰」「冰塊只能少冰/去冰」「最低微冰」「無咖啡因」。',
  '15. 附註：菜單上用 * 或小字寫的附註，如果只關係到特定品項（例如「杏仁凍含牛奶／乳製品」「玄米蕎麥不額外加糖」），寫進每個相關品項的 desc（加料也算，例如杏仁凍、杏仁凍五桐茶都要寫）。品項本來就有 desc 的話，用「；」接在後面。',
  '16. 只輸出 JSON，不要加說明文字。'
].join('\n');

var GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    store: { type: 'STRING' },
    phone: { type: 'STRING' },
    notes: { type: 'STRING', nullable: true },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          price: { type: 'NUMBER', nullable: true },
          category: { type: 'STRING' },
          isDrink: { type: 'BOOLEAN', nullable: true },
          isAddon: { type: 'BOOLEAN', nullable: true },
          desc: { type: 'STRING' },
          setDrink: { type: 'OBJECT', nullable: true, properties: { name: { type: 'STRING' }, price: { type: 'NUMBER', nullable: true } } },
          temps: { type: 'ARRAY', items: { type: 'STRING' } },
          options: {
            type: 'ARRAY',
            items: { type: 'OBJECT', properties: { name: { type: 'STRING' }, add: { type: 'NUMBER' } }, required: ['name'] }
          }
        },
        required: ['name']
      }
    }
  },
  required: ['items']
};

/**
 * 呼叫 Gemini 一次。
 * 設定：
 *   GEMINI_MODEL              預設 gemini-3.5-flash-lite（見 GEMINI_DEFAULT_MODEL）
 *   GEMINI_THINKING_LEVEL     預設 MINIMAL（思考最少，最快）。可填 LOW / MEDIUM / HIGH；填 OFF 就不送這個設定。
 *                             模型不支援 MINIMAL 時會自動改用 LOW，再不支援就拿掉這個設定。
 *   GEMINI_RETRY              預設 on：只有「回傳格式看不懂」時自動重試一次。填 off 就不重試。
 *   GEMINI_MAX_OUTPUT_TOKENS  預設 16384
 *   GEMINI_MEDIA_RESOLUTION   選填，例如 MEDIA_RESOLUTION_HIGH（看得比較清楚小字，但比較慢）
 */
/** 從 Gemini 回應裡取出文字（略過 thought 摘要）、finishReason */
function geminiText_(data) {
  var cand = data.candidates && data.candidates[0];
  var parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
  var text = parts.filter(function (p) { return !p.thought; }).map(function (p) { return p.text || ''; }).join('');
  return { text: text, finishReason: cand ? String(cand.finishReason || '') : '', blockReason: data.promptFeedback ? String(data.promptFeedback.blockReason || '') : '' };
}

/**
 * 呼叫次數的上限（一次「AI 辨識」最多打幾次 Gemini）：
 *   主要模型：第一次 + 格式看不懂重試一次（GEMINI_RETRY）+ 5xx 退避重試一次 = 最多 3 次
 *   備援模型：主要模型遇到 429／5xx 時換過去，最多 2 次（5xx 再退避一次）
 *   400 設定不相容（thinking／schema）的重試很快、而且請求被拒，不算在上面，另有上限 3 次。
 * 429（額度用完）絕不在同一個模型重試；每日額度用完的模型會記下來 30 分鐘，之後直接跳過。
 */
var GEMINI_DEFAULT_MODEL = 'gemini-3.5-flash-lite';
// 備援預設用 Google 的別名 gemini-flash-latest（一定存在）；主要模型本身就是它時，備援改用 flash-lite
var GEMINI_DEFAULT_FALLBACK = 'gemini-flash-latest';
var GEMINI_SAFE_MODEL = 'gemini-flash-latest';

function sleep_(ms) { Utilities.sleep(ms); }

function geminiModels_() {
  var primary = prop_('GEMINI_MODEL', GEMINI_DEFAULT_MODEL);
  var fb = prop_('GEMINI_FALLBACK_MODEL', '') || (primary === GEMINI_DEFAULT_FALLBACK ? GEMINI_DEFAULT_MODEL : GEMINI_DEFAULT_FALLBACK);
  if (/^(off|none|no)$/i.test(fb)) fb = '';
  var list = [primary];
  if (fb && fb !== primary) list.push(fb);
  return list;
}

/** 把錯誤內容裡可能出現的 API key 拿掉 */
function redactKey_(text) {
  var t = String(text || '');
  var key = prop_('GEMINI_API_KEY', '');
  if (key && key.length >= 6) t = t.split(key).join('***');
  return t.replace(/key=[^&\s"']+/gi, 'key=***').replace(/AIza[0-9A-Za-z_\-]{20,}/g, '***');
}

/**
 * 解析 Google 的錯誤 JSON：status、message、QuotaFailure（quotaId／quotaMetric）、RetryInfo（retryDelay）。
 * 回傳 { status, message, quotaIds:[], quotaMetrics:[], quotaValues:[], retrySec:number|null, quotaKind:'day'|'minute'|'token'|'' }
 */
function parseGeminiError_(body) {
  var out = { status: '', message: '', quotaIds: [], quotaMetrics: [], quotaValues: [], retrySec: null, quotaKind: '' };
  var j = null;
  try { j = JSON.parse(body); } catch (e) {}
  var err = j && j.error ? j.error : null;
  if (!err) { out.message = snippet_(String(body || ''), 200); return out; }
  out.status = String(err.status || '');
  out.message = String(err.message || '');
  (err.details || []).forEach(function (d) {
    var type = String(d['@type'] || '');
    if (/QuotaFailure/.test(type)) {
      (d.violations || []).forEach(function (v) {
        if (v.quotaId) out.quotaIds.push(String(v.quotaId));
        if (v.quotaMetric) out.quotaMetrics.push(String(v.quotaMetric));
        if (v.quotaValue !== undefined) out.quotaValues.push(String(v.quotaValue));
      });
    }
    if (/RetryInfo/.test(type) && d.retryDelay) {
      var m = String(d.retryDelay).match(/^([\d.]+)s$/);
      if (m) out.retrySec = Math.ceil(Number(m[1]));
    }
  });
  var all = (out.quotaIds.join(' ') + ' ' + out.quotaMetrics.join(' ')).toLowerCase();
  if (/perday|per_day|daily/.test(all)) out.quotaKind = 'day';
  else if (/token/.test(all) && /minute/.test(all)) out.quotaKind = 'token';
  else if (/perminute|per_minute/.test(all)) out.quotaKind = 'minute';
  if (out.retrySec === null) {
    var mm = out.message.match(/retry in ([\d.]+)\s*s/i);
    if (mm) out.retrySec = Math.ceil(Number(mm[1]));
  }
  return out;
}

/** 太平洋時間午夜＝每日額度重置。回傳台灣時間幾點（夏令時間 15 點、冬令時間 16 點） */
function pacificMidnightInTaipeiHour_(now) {
  // 美國夏令時間：3 月第二個星期日 ～ 11 月第一個星期日
  var d = new Date(now);
  var y = d.getUTCFullYear();
  function nthSundayUtc(month, n, utcHour) {
    var first = new Date(Date.UTC(y, month, 1));
    var day = first.getUTCDay();
    return Date.UTC(y, month, 1 + ((7 - day) % 7) + (n - 1) * 7, utcHour);
  }
  // 開始：當地 2:00 PST = UTC 10 點；結束：當地 2:00 PDT = UTC 9 點
  var dstStart = nthSundayUtc(2, 2, 10), dstEnd = nthSundayUtc(10, 1, 9);
  var dst = now >= dstStart && now < dstEnd;
  return dst ? 15 : 16;
}

function quotaExhaustedModels_() {
  try { return JSON.parse(CacheService.getScriptCache().get('gemini_daily_exhausted') || '{}'); } catch (e) { return {}; }
}
function markDailyExhausted_(model) {
  try {
    var c = CacheService.getScriptCache();
    var o = quotaExhaustedModels_();
    o[model] = Date.now();
    c.put('gemini_daily_exhausted', JSON.stringify(o), 1800); // 快取最多 6 小時，這裡記 30 分鐘，之後再試一次
  } catch (e) {}
}
function isDailyExhausted_(model) {
  var o = quotaExhaustedModels_();
  return !!o[model] && Date.now() - o[model] < 1800e3;
}

/** 組合給使用者看的錯誤訊息（附 Google 原始狀態與訊息，key 已遮蔽） */
function geminiErrorText_(attempts) {
  var lines = [];
  var last = attempts[attempts.length - 1];
  var kinds = attempts.map(function (a) { return a.kind; });
  var models = attempts.map(function (a) { return a.model; }).filter(function (m, i, arr) { return arr.indexOf(m) === i; });
  var hour = pacificMidnightInTaipeiHour_(Date.now());
  if (kinds.indexOf('day') >= 0 && kinds.every(function (k) { return k === 'day' || k === 'skip'; })) {
    lines.push('Gemini 今日免費額度用完了（' + models.join('、') + '）。每日額度在太平洋時間午夜重置，也就是台灣時間下午 ' + hour + ' 點。可以先手動輸入品項。');
  } else if (kinds.indexOf('minute') >= 0 || kinds.indexOf('token') >= 0) {
    var sec = null;
    attempts.forEach(function (a) { if (a.retrySec) sec = Math.max(sec || 0, a.retrySec); });
    lines.push('Gemini 每分鐘的次數上限到了' + (sec ? '，請 ' + sec + ' 秒後再試' : '，請等 1 分鐘再試') + '。也可以先手動輸入品項。');
  } else if (kinds.indexOf('day') >= 0 || kinds.indexOf('quota') >= 0) {
    lines.push('Gemini 額度不足（' + models.join('、') + '）。每日額度在台灣時間下午 ' + hour + ' 點重置。可以先手動輸入品項。');
  } else if (kinds.some(function (k) { return k === 'server'; })) {
    lines.push('Gemini 伺服器暫時無法使用（忙碌或維護中），請過一兩分鐘再試，或先手動輸入品項。');
  } else if (kinds.indexOf('badrequest') >= 0) {
    lines.push('Gemini 不接受我們送出的設定（HTTP 400），已自動拿掉可能不相容的參數重試仍失敗。請把下面「Google 原始回應」告訴我，或先手動輸入品項。');
  } else if (kinds.indexOf('notfound') >= 0) {
    lines.push('找不到 Gemini 模型「' + last.model + '」，請檢查指令碼屬性 GEMINI_MODEL／GEMINI_FALLBACK_MODEL。');
  } else {
    lines.push('Gemini 呼叫失敗（' + last.code + '），請檢查 GEMINI_API_KEY 或模型設定，或先手動輸入品項。');
  }
  // 有模型名稱打錯（404），但主要原因是別的（例如忙碌）：另外提醒去改設定，不然備援永遠派不上用場
  var bad = attempts.filter(function (a) { return a.kind === 'notfound'; }).map(function (a) { return a.model; });
  if (bad.length && !/找不到 Gemini 模型/.test(lines[0])) {
    lines.push('另外，模型名稱「' + bad.join('、') + '」不存在（Google 回 404），請到 Apps Script 的指令碼屬性把 GEMINI_MODEL／GEMINI_FALLBACK_MODEL 改成存在的模型，例如 ' + GEMINI_SAFE_MODEL + '。');
  }
  // 原始資訊（診斷用）
  var raw = attempts.filter(function (a) { return a.kind !== 'skip'; }).map(function (a) {
    var e = a.err || {};
    var s = a.model + '：HTTP ' + a.code + (e.status ? ' ' + e.status : '');
    if (e.quotaIds && e.quotaIds.length) s += '，quotaId=' + e.quotaIds.join('/');
    if (e.message) s += '，' + snippet_(e.message, 160);
    return s;
  });
  if (raw.length) lines.push('（Google 原始回應：' + redactKey_(raw.join('；')) + '）');
  return lines.join('\n');
}

/**
 * 依模型決定思考等級。
 * Gemini 4 全系列、Gemini 3.7／3.8 Flash 不支援 MINIMAL（會回 400），這些模型改用 LOW。
 * gemini-flash-latest 這個別名目前指向哪一個模型不確定，所以也當成不支援 MINIMAL。
 * 參考：Google「Thinking」文件的 Supported thinking levels by model。
 */
function thinkingLevelFor_(model, requested) {
  var lvl = String(requested || 'MINIMAL').toUpperCase();
  if (lvl === 'OFF') return '';
  var noMinimal = /^gemini-4|gemini-3\.[78]-flash|^gemini-flash-latest$/i.test(String(model || ''));
  if (lvl === 'MINIMAL' && noMinimal) return 'LOW';
  return lvl;
}

function tweakCacheKey_(model) { return 'gemini_tweak_' + String(model).replace(/[^\w.-]/g, '_').slice(0, 200); }
function loadTweak_(model) {
  try { return JSON.parse(CacheService.getScriptCache().get(tweakCacheKey_(model)) || '{}'); } catch (e) { return {}; }
}
function saveTweak_(model, tweak) {
  try {
    var keep = {};
    ['thinking', 'noMedia', 'noSchema', 'noTemp', 'capTokens', 'bare'].forEach(function (k) { if (tweak[k] !== undefined) keep[k] = tweak[k]; });
    CacheService.getScriptCache().put(tweakCacheKey_(model), JSON.stringify(keep), 21600);
  } catch (e) {}
}

/**
 * 對一個模型呼叫。400（參數不相容）時依錯誤內容拿掉／調整有問題的參數再試，最多調整 4 次；
 * 錯誤內容看不出是哪個參數時，改送「最精簡」的請求（只留 JSON 模式）。
 * 成功的調整會記住 6 小時，下次直接用，不再浪費一次 400。
 * 回傳 { code, body, model }
 */
function geminiRequest_(model, parts, tweak, budget) {
  var key = prop_('GEMINI_API_KEY', '');
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent';
  var saved = loadTweak_(model);
  Object.keys(saved).forEach(function (k) { if (tweak[k] === undefined) tweak[k] = saved[k]; });
  var r;
  for (var fixes = 0; fixes < 5; fixes++) {
    var maxTok = Number(prop_('GEMINI_MAX_OUTPUT_TOKENS', '16384')) || 16384;
    if (tweak.capTokens) maxTok = Math.min(maxTok, 8192);
    var gc = { maxOutputTokens: maxTok, responseMimeType: 'application/json', responseSchema: GEMINI_SCHEMA };
    if (!tweak.noTemp) gc.temperature = 0.1;
    if (tweak.textOnly) { delete gc.responseSchema; delete gc.responseMimeType; gc.maxOutputTokens = 64; }
    var level = thinkingLevelFor_(model, tweak.thinking !== undefined ? tweak.thinking : prop_('GEMINI_THINKING_LEVEL', 'MINIMAL'));
    if (level) gc.thinkingConfig = { thinkingLevel: level };
    var media = prop_('GEMINI_MEDIA_RESOLUTION', '');
    if (media && !tweak.noMedia && !tweak.textOnly) gc.mediaResolution = media.toUpperCase();
    if (tweak.noSchema) delete gc.responseSchema;
    if (tweak.bare) { // 最精簡：不送 thinking、mediaResolution、schema、temperature
      delete gc.thinkingConfig; delete gc.mediaResolution; delete gc.responseSchema; delete gc.temperature;
    }
    var payload = { contents: [{ role: 'user', parts: parts }], generationConfig: gc };
    budget.calls++;
    var res = UrlFetchApp.fetch(url, {
      method: 'post', contentType: 'application/json', payload: JSON.stringify(payload),
      headers: { 'x-goog-api-key': key }, muteHttpExceptions: true
    });
    r = { code: res.getResponseCode(), body: res.getContentText(), model: model };
    if (r.code !== 400) {
      if (r.code === 200 && fixes > 0) saveTweak_(model, tweak);
      return r;
    }
    var body = r.body || '';
    // API key 本身的問題，調整參數也沒用，不要浪費呼叫
    if (/api[_ ]?key not valid|API_KEY_INVALID|API key expired/i.test(body)) return r;
    var changed = false;
    if (/thinking/i.test(body) && gc.thinkingConfig) {
      tweak.thinking = level === 'MINIMAL' ? 'LOW' : 'OFF';
      changed = true;
    } else if (/media_?resolution/i.test(body) && gc.mediaResolution) {
      tweak.noMedia = true; changed = true;
    } else if (/schema/i.test(body) && gc.responseSchema) {
      tweak.noSchema = true; changed = true;
    } else if (/temperature/i.test(body) && gc.temperature !== undefined) {
      tweak.noTemp = true; changed = true;
    } else if (/max_?output_?tokens/i.test(body) && !tweak.capTokens) {
      tweak.capTokens = true; changed = true;
    } else if (!tweak.bare && (gc.thinkingConfig || gc.mediaResolution || gc.responseSchema || gc.temperature !== undefined)) {
      tweak.bare = true; changed = true;
    }
    console.log('Gemini（' + model + '）400：' + redactKey_(body).slice(0, 400) + (changed ? '（調整參數後重試）' : ''));
    if (!changed) return r;
  }
  return r;
}

function geminiExtract_(b64, mime) {
  if (!prop_('GEMINI_API_KEY', '')) throw new Error('後端還沒設定 GEMINI_API_KEY');
  var parts = [{ text: GEMINI_PROMPT }, { inline_data: { mime_type: mime, data: b64 } }];
  var models = geminiModels_();
  var retryOnParse = prop_('GEMINI_RETRY', 'on').toLowerCase() !== 'off';
  var budget = { calls: 0 };
  var attempts = [];   // 失敗紀錄 { model, code, kind, err, retrySec }
  var t0 = Date.now();

  for (var mi = 0; mi < models.length; mi++) {
    var model = models[mi];
    var isLastModel = mi === models.length - 1;
    if (isDailyExhausted_(model) && !isLastModel) {
      attempts.push({ model: model, code: 429, kind: 'skip' });
      console.log('Gemini（' + model + '）最近回報每日額度用完，直接跳過改用備援');
      continue;
    }
    var tweak = {};
    var parseRetried = false, serverRetried = false, contentTries = 0;
    var switchModel = false;
    while (contentTries < 2) {
      var r = geminiRequest_(model, parts, tweak, budget);

      if (r.code === 429) {
        var e429 = parseGeminiError_(r.body);
        var kind = e429.quotaKind || 'quota'; // 沒有 quotaId 時不亂猜是每分鐘還是每天
        if (kind === 'day') markDailyExhausted_(model);
        attempts.push({ model: model, code: 429, kind: kind, err: e429, retrySec: e429.retrySec });
        console.log('Gemini（' + model + '）429 ' + kind + '：' + redactKey_(r.body).slice(0, 600));
        switchModel = true; break; // 不在同一個模型重試
      }
      if (r.code >= 500) {
        if (!serverRetried) {
          serverRetried = true;
          console.log('Gemini（' + model + '）' + r.code + '，等 1.5 秒重試一次');
          sleep_(1500);
          continue;
        }
        attempts.push({ model: model, code: r.code, kind: 'server', err: parseGeminiError_(r.body) });
        switchModel = true; break;
      }
      if (r.code === 404) {
        attempts.push({ model: model, code: 404, kind: 'notfound', err: parseGeminiError_(r.body) });
        // 模型名稱打錯（例如 gemini-3.5-flash-latest）：最後再用一定存在的別名試一次
        if (models.indexOf(GEMINI_SAFE_MODEL) < 0) models.push(GEMINI_SAFE_MODEL);
        switchModel = true; break;
      }
      if (r.code === 400 && /api[_ ]?key not valid|API_KEY_INVALID|API key expired/i.test(r.body || '')) {
        attempts.push({ model: model, code: 400, kind: 'client', err: parseGeminiError_(r.body) });
        throw new Error(geminiErrorText_(attempts));
      }
      if (r.code === 400) {
        // 參數不相容（已在 geminiRequest_ 內調整重試過仍失敗）：換備援模型試試；不是額度問題
        attempts.push({ model: model, code: 400, kind: 'badrequest', err: parseGeminiError_(r.body) });
        switchModel = true; break;
      }
      if (r.code !== 200) {
        // 401／403 等：key 或權限問題，換模型也沒用
        attempts.push({ model: model, code: r.code, kind: 'client', err: parseGeminiError_(r.body) });
        throw new Error(geminiErrorText_(attempts));
      }

      contentTries++;
      var info;
      try { info = geminiText_(JSON.parse(r.body)); } catch (e) { info = { text: '', finishReason: '', blockReason: '' }; }
      console.log('Gemini（' + model + '）第 ' + contentTries + ' 次，finishReason=' + (info.finishReason || '（無）') +
        '，回傳長度=' + info.text.length + '，到目前 ' + Math.round((Date.now() - t0) / 1000) + ' 秒\n原始回傳：\n' + info.text.slice(0, 20000));

      if (/MAX_TOKENS/.test(info.finishReason)) {
        throw new Error('菜單品項太多，AI 的回答被截斷了。請把菜單分成上下兩半各拍一張，分別辨識後再合併，或手動補上品項' +
          (info.text.trim() ? '（AI 回傳片段：「' + snippet_(info.text, 60) + '」）' : ''));
      }
      if (!info.text.trim()) {
        var why = info.blockReason || info.finishReason;
        throw new Error('AI 沒有回傳結果' + (why ? '（' + why + '）' : '') + '，照片可能不清楚，請重拍或手動輸入品項');
      }
      try {
        var parsed = parseGeminiJson_(info.text);
        if (parsed.items.length) return parsed;
        throw new Error('AI 沒有在照片裡找到品項，請確認照片拍到菜單，或手動輸入品項');
      } catch (e) {
        if (e.parseFailed && retryOnParse && !parseRetried) { parseRetried = true; continue; }
        throw e;
      }
    }
    if (!switchModel) break;
  }
  throw new Error(geminiErrorText_(attempts.length ? attempts : [{ model: models[0], code: 0, kind: 'client' }]));
}

/** 診斷：對每個設定的模型各做一次最小的純文字呼叫，回傳狀態與 Google 原始訊息（key 已遮蔽） */
function geminiDiag_() {
  var key = prop_('GEMINI_API_KEY', '');
  var models = geminiModels_();
  var out = { ok: true, keyConfigured: !!key, keyTail: key ? '…' + key.slice(-4) : '', configuredModel: prop_('GEMINI_MODEL', '') || '（未設定，用預設 ' + GEMINI_DEFAULT_MODEL + '）',
    configuredFallback: prop_('GEMINI_FALLBACK_MODEL', '') || '（未設定，用預設 ' + GEMINI_DEFAULT_FALLBACK + '）', results: [] };
  models.forEach(function (model) {
    var budget = { calls: 0 };
    var r;
    try {
      r = geminiRequest_(model, [{ text: '請只回覆 OK 兩個字母。' }], { textOnly: true }, budget);
    } catch (e) {
      out.results.push({ model: model, error: redactKey_(String(e.message || e)) });
      return;
    }
    var item = { model: model, httpStatus: r.code, calls: budget.calls, dailyExhaustedRecently: isDailyExhausted_(model) };
    if (r.code === 200) {
      var info;
      try { info = geminiText_(JSON.parse(r.body)); } catch (e) { info = { text: '' }; }
      item.reply = snippet_(info.text, 60);
      try { item.modelVersion = JSON.parse(r.body).modelVersion || ''; } catch (e) {}
    } else {
      var pe = parseGeminiError_(r.body);
      item.googleStatus = pe.status;
      item.googleMessage = redactKey_(pe.message);
      item.quotaIds = pe.quotaIds;
      item.quotaKind = pe.quotaKind;
      item.retrySec = pe.retrySec;
    }
    out.results.push(item);
  });
  return out;
}

function apiPublishMenu_(user, req) {
  var items = normalizeItems_(req.items);
  if (!items.length) throw new Error('菜單至少要有一個品項');
  if (items.length > 200) throw new Error('品項太多了（最多 200 個）');
  var store = cleanText_(req.store, 40);
  if (!store) throw new Error('請填店名');
  var cutoff = parseCutoff_(req.cutoff);
  if (cutoff <= Date.now()) throw new Error('截止時間要晚於現在');
  var menu = {
    menuId: 'm' + Date.now().toString(36) + Math.floor(Math.random() * 1296).toString(36), createdAt: Date.now(), store: store,
    phone: cleanText_(req.phone, 30), cutoff: cutoff, status: 'open', items: items,
    createdBy: user.userId, note: cleanText_(req.note, 100), storeNotes: cleanNotes_(req.storeNotes, 300),
    groupId: req.groupId ? String(req.groupId) : ''
  };
  if (menu.groupId && !knownGroup_(menu.groupId)) throw new Error('找不到這個群組，請重新整理後再選一次');
  // 記下發布者的 LINE 名稱，付款卡才能寫「請直接付給 誰」
  if (!membersMap_()[user.userId]) {
    withLock_(function () {
      if (membersMap_(true)[user.userId]) return;
      sheet_(SHEET_MEMBERS, MEMBER_HEADERS).appendRow([user.userId, '', user.name, Date.now()]);
      dropCache_(MEMBERS_KEY_);
    });
  }
  withLock_(function () {
    sheet_(SHEET_MENUS, MENU_HEADERS).appendRow([
      menu.menuId, menu.createdAt, menu.store, phoneCell_(menu.phone), menu.cutoff, menu.status,
      JSON.stringify(menu.items), menu.createdBy, menu.note, menu.storeNotes, '', menu.groupId
    ]);
    dropCache_(RECENT_MENUS_KEY_);
  });
  var push = null;
  // 綁了群組的菜單只能推播到那個群組
  var pushTo = req.pushGroupId ? String(req.pushGroupId) : '';
  if (pushTo && menu.groupId && pushTo !== menu.groupId) pushTo = menu.groupId;
  if (pushTo) push = pushMenuTo_(pushTo, menu);
  return { ok: true, menu: publicMenu_(menu, Date.now()), push: push, liffUrl: liffUrl_(menu.menuId) };
}

function apiPushMenu_(user, req) {
  var m = menuById_(req.menuId);
  if (!m) throw new Error('目前沒有菜單');
  assertManage_(user, m);
  var to = m.groupId || req.groupId; // 限定群組的菜單只能推到那個群組，別的群組收到也點不了
  if (!to) throw new Error('請選擇群組');
  return { ok: true, push: pushMenuTo_(String(to), m) };
}

function apiSetStatus_(user, req, status) {
  var m = withLock_(function () {
    var m = menuById_(req.menuId, true);
    if (!m) throw new Error('找不到菜單');
    assertManage_(user, m);
    var sh = sheet_(SHEET_MENUS, MENU_HEADERS);
    if (status === 'open') {
      var cutoff = req.cutoff ? parseCutoff_(req.cutoff) : m.cutoff;
      if (cutoff <= Date.now()) throw new Error('重新開放時，請設定一個晚於現在的截止時間');
      m.cutoff = cutoff;
    }
    m.status = status;
    // cutoff、status 是相鄰兩欄，一次寫入
    sh.getRange(m._row, MENU_HEADERS.indexOf('cutoff') + 1, 1, 2).setValues([[m.cutoff, m.status]]);
    dropCache_(RECENT_MENUS_KEY_);
    return m;
  });
  // 放開鎖之後順便算統計，結單只要一趟就有最後的數字；算失敗不影響結單，網頁會自己再抓
  var r = { ok: true, menu: publicMenu_(m, Date.now()) };
  try { var s = sumView_(m, ordersFor_(m.menuId)); r.summary = s.summary; r.callText = s.callText; } catch (e) {}
  return r;
}

/** 統計頁要的資料：菜單、統計、叫餐文字 */
function sumView_(m, orders) {
  var s = computeSummary_(m.items, orders);
  return { menu: publicMenu_(m, Date.now()), summary: s, callText: buildCallText_(m, s) };
}

function apiGetSummary_(user, req) {
  var m = menuById_(req.menuId);
  if (!m) return { ok: true, menu: null };
  assertManage_(user, m);
  var r = sumView_(m, ordersFor_(m.menuId));
  r.ok = true;
  return r;
}

function apiSetPaid_(user, req) {
  assertManage_(user, menuById_(req.menuId));
  return withLock_(function () {
    var o = ordersFor_(req.menuId).filter(function (x) { return x.userId === String(req.userId); })[0];
    if (!o) throw new Error('找不到這個人的訂單');
    // 管理員畫面上看到的金額（新版網頁會送）跟現在的訂單不一樣 = 同事剛改過訂單，不能照舊金額確認／退款
    if (req.amount !== undefined && req.amount !== null && Number(req.amount) !== o.amount) {
      throw new Error('這筆訂單剛剛改過（現在是 $' + o.amount + '），已重新整理，請再確認一次');
    }
    var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
    var paid = !!req.paid;
    // 取消了訂單、錢也退了（「已退款」）：這筆 $0 的訂單就刪掉
    if (paid && !o.lines.length) {
      sh.deleteRow(o._row);
      return { ok: true, payStatus: 'confirmed', removed: true };
    }
    markPaid_(sh, o, paid);
    return { ok: true, payStatus: paid ? 'confirmed' : (o.claimedAt ? 'claimed' : 'unpaid') };
  });
}
/**
 * 確認收款 = 收到的錢等於現在的訂單金額（加點補差額、多付退款後都一樣）；取消確認 = 歸零。
 * paid、claimedAt、confirmedAt、paidAmount 四欄相鄰，一次寫入
 */
function markPaid_(sh, o, paid) {
  sh.getRange(o._row, ORDER_HEADERS.indexOf('paid') + 1, 1, 4).setValues([[paid, o.claimedAt || '', paid ? Date.now() : '', paid ? o.amount : '']]);
}

/** 欠款總表：自己發布的菜單、最近 60 天（跟同事的點餐紀錄一樣），不列自己點的 */
function debtsOf_(user) {
  var since = Date.now() - HISTORY_DAYS_ * 86400000;
  var menus = menuHeads_().filter(function (m) { return m.createdAt >= since && payOwnerOf_(m) === user.userId; });
  var orders = menus.length ? ordersForMenus_(menus.map(function (m) { return m.menuId; })) : [];
  var d = computeDebts_(menus, orders.filter(function (o) { return o.userId !== user.userId; }), Date.now());
  d.days = HISTORY_DAYS_;
  return d;
}

/**
 * 一個人的欠款一次全部確認收到。req: { userId, items: [{ menuId, amount（畫面上看到的訂單金額） }] }
 * 先全部比對，有一筆跟畫面上不一樣就整批都不寫。
 */
function apiSetPaidAll_(user, req) {
  var items = Array.isArray(req.items) ? req.items : [], uid = String(req.userId || '');
  if (!uid || !items.length || items.length > 200) throw new Error('沒有要確認的款項');
  withLock_(function () {
    var want = {}, heads = {}, mine = {};
    items.forEach(function (x) { want[String(x && x.menuId)] = Number(x && x.amount); });
    var ids = Object.keys(want);
    menuHeads_().forEach(function (m) { heads[m.menuId] = m; });
    ids.forEach(function (id) {
      if (!heads[id]) throw new Error('找不到這份菜單');
      assertManage_(user, heads[id]);
    });
    ordersForMenus_(ids).forEach(function (o) { if (o.userId === uid) mine[o.menuId] = o; });
    ids.forEach(function (id) {
      var o = mine[id];
      if (!o || o.amount !== want[id] || payBalance_(o).refund) {
        throw new Error('「' + heads[id].store + '」' + formatDate_(heads[id].cutoff) + ' 的訂單剛剛改過，全部都還沒確認。已重新整理，請再看一次');
      }
    });
    var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
    ids.forEach(function (id) { if (payBalance_(mine[id]).due) markPaid_(sh, mine[id], true); });
  });
  var r = { ok: true };
  try { r.debts = debtsOf_(user); } catch (e) {} // 已經存好了；重讀失敗網頁會自己再抓
  return r;
}

/** 從發布頁「歷史菜單」隱藏（菜單和訂單都保留，統計、個人紀錄不受影響） */
function apiHideMenu_(req) {
  return withLock_(function () {
    var m = menuById_(req.menuId, true);
    if (!m || !req.menuId) throw new Error('找不到菜單');
    var hidden = req.hidden !== false;
    sheet_(SHEET_MENUS, MENU_HEADERS).getRange(m._row, MENU_HEADERS.indexOf('hidden') + 1).setValue(hidden ? true : '');
    dropCache_(RECENT_MENUS_KEY_);
    return apiListMenus_();
  });
}

/** 修改歷史菜單（已截止的）：店名、電話、注意事項、品項。訂單自己記了品名和單價，不受影響 */
function apiUpdateMenu_(req) {
  var items = normalizeItems_(req.items);
  if (!items.length) throw new Error('菜單至少要有一個品項');
  if (items.length > 200) throw new Error('品項太多了（最多 200 個）');
  var store = cleanText_(req.store, 40);
  if (!store) throw new Error('請填店名');
  return withLock_(function () {
    var m = menuById_(req.menuId, true);
    if (!m || !req.menuId) throw new Error('找不到菜單');
    if (menuIsOpen_(m, Date.now())) throw new Error('這份菜單還在開放點餐，不能在這裡修改');
    var sh = sheet_(SHEET_MENUS, MENU_HEADERS);
    var set = function (col, v) { sh.getRange(m._row, MENU_HEADERS.indexOf(col) + 1).setValue(v); };
    set('store', store);
    set('phone', phoneCell_(cleanText_(req.phone, 30)));
    set('itemsJson', JSON.stringify(items));
    set('storeNotes', cleanNotes_(req.storeNotes, 300));
    dropCache_(RECENT_MENUS_KEY_);
    var r = apiListMenus_();
    r.menuId = m.menuId;
    return r;
  });
}

function apiListMenus_() {
  var now = Date.now();
  var menus = recentMenus_().slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).slice(0, 15);
  return {
    ok: true,
    menus: menus.map(function (m) {
      return { menuId: m.menuId, store: m.store, cutoff: m.cutoff, cutoffText: formatTime_(m.cutoff), open: menuIsOpen_(m, now), hidden: !!m.hidden, groupId: m.groupId || '',
        payOwner: payOwnerOf_(m), payOwnerName: personName_(payOwnerOf_(m)) || '管理員' };
    })
  };
}

var GNAME_NONE_ = '__lunch_no_group_name__';
/** 群組名稱（向 LINE 查，記 6 小時）。拿不到就用「群組 ＋ ID 後 6 碼」 */
function groupName_(groupId) {
  groupId = String(groupId || '');
  if (!groupId) return '';
  var nk = 'gname_' + groupId;
  var cached = CacheService.getScriptCache().get(nk);
  // GNAME_NONE_ = 之前問過 LINE 但拿不到（例如機器人已經離開群組），先不要再問，不然每次開管理頁都要多等
  var name = cached && cached !== GNAME_NONE_ ? cached : '';
  var token = prop_('LINE_CHANNEL_ACCESS_TOKEN', '');
  if (cached === null && token) {
    var noneSec = 600;
    try {
      var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/group/' + encodeURIComponent(groupId) + '/summary', {
        headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
      });
      var code = res.getResponseCode();
      if (code === 200) name = JSON.parse(res.getContentText()).groupName || '';
      else if (code === 403 || code === 404) noneSec = 86400; // 不在群組裡了：記 1 天
    } catch (e) {}
    // 群組名稱記 6 小時；拿不到就記「沒有」（不在群組 1 天，其他錯誤 10 分鐘）
    if (name) CacheService.getScriptCache().put(nk, name, 21600);
    else CacheService.getScriptCache().put(nk, GNAME_NONE_, noneSec);
  }
  return name || ('群組 ' + groupId.slice(-6));
}

/** 群組清單（快取 1 小時；機器人記到新群組時清掉） */
var GROUPS_KEY_ = 'groups_v1';
function groupRows_() {
  return cached_(GROUPS_KEY_, 3600, false, function () {
    return readRows_(SHEET_GROUPS, GROUP_HEADERS).filter(function (g) { return g.groupId; })
      .map(function (g) { return { groupId: String(g.groupId), lastSeen: Number(g.lastSeen) || 0 }; });
  });
}
function apiListGroups_() {
  var groups = groupRows_();
  return {
    ok: true,
    groups: groups.map(function (g) {
      return { groupId: String(g.groupId), name: groupName_(g.groupId), lastSeen: Number(g.lastSeen) || 0 };
    })
  };
}
/** 發布時選的群組要是機器人待過的群組 */
function knownGroup_(groupId) {
  groupId = String(groupId || '');
  return !!groupId && groupRows_().some(function (g) { return g.groupId === groupId; });
}

/* ------------------------------------------------------------------ */
/* LINE Webhook                                                        */
/* ------------------------------------------------------------------ */

function handleWebhook_(body) {
  var dest = prop_('BOT_DESTINATION', '');
  if (dest && body.destination !== dest) return;
  body.events.forEach(function (ev) {
    try { handleEvent_(ev); } catch (err) { console.error(err); }
  });
}

var HELP_TEXT = [
  '🍱 午餐點餐小幫手',
  '・今日菜單：取得點餐連結（同時開好幾份菜單時會全部列出，例如便當＋飲料）',
  '・我的ID：查詢你的 LINE userId（設定管理員用）',
  '・統計：看今天每份菜單的點餐統計（限管理員）'
].join('\n');

function handleEvent_(ev) {
  var src = ev.source || {};
  if (src.type === 'group' && src.groupId) rememberGroup_(src.groupId);

  if (ev.type === 'join') {
    return reply_(ev.replyToken, [textMsg_('大家好！我是午餐點餐小幫手 🍱\n\n' + HELP_TEXT)]);
  }
  if (ev.type === 'follow') {
    return reply_(ev.replyToken, [textMsg_('謝謝加我好友！\n\n' + HELP_TEXT)]);
  }
  if (ev.type !== 'message' || !ev.message || ev.message.type !== 'text') return;

  var t = String(ev.message.text || '').trim();
  var tl = t.replace(/\s+/g, '').toLowerCase();

  if (tl === '我的id' || tl === 'myid') {
    var msg = '你的 userId：\n' + (src.userId || '（讀不到，請先加機器人好友再試一次）');
    if (src.type === 'group') msg += '\n\n這個群組的 groupId：\n' + src.groupId;
    return reply_(ev.replyToken, [textMsg_(msg)]);
  }
  if (tl === '今日菜單' || tl === '今天菜單' || tl === '點餐' || tl === '菜單') {
    var now = Date.now();
    var mine = menusForSource_(src, recentMenus_());
    var openMenus = activeMenus_(mine, now).filter(function (x) { return menuIsOpen_(x, now); });
    if (!openMenus.length) {
      var m = mine.slice().sort(function (a, b) { return b.createdAt - a.createdAt; })[0];
      if (src.type === 'user' && !m) return reply_(ev.replyToken, [textMsg_('目前沒有你可以點的菜單。\n菜單會發在你所在的午餐群組裡，請到群組輸入「今日菜單」。')]);
      return reply_(ev.replyToken, [textMsg_(m ? '今天的「' + m.store + '」已經截止囉。' : '今天還沒有發布菜單喔。')]);
    }
    return reply_(ev.replyToken, [menusFlex_(openMenus)]);
  }
  if (tl === '統計') {
    if (!isAdmin_(src.userId)) return reply_(ev.replyToken, [textMsg_('只有管理員可以看統計喔。')]);
    // 在群組裡只列這個群組的菜單（和不分群組的），不要把家裡的菜單貼到公司群組
    var act = activeMenus_(src.type === 'user' ? recentMenus_() : menusForSource_(src, recentMenus_()), Date.now());
    // 一般管理員只看自己發布的，主管理員看全部
    act = act.filter(function (m) { return canManageMenu_(src.userId, m); });
    if (!act.length) return reply_(ev.replyToken, [textMsg_('還沒有你發布的菜單。')]);
    // 每份菜單一則訊息（LINE 一次回覆最多 5 則）
    return reply_(ev.replyToken, act.slice(0, 5).map(function (cm) {
      var r = sumView_(cm, ordersFor_(cm.menuId));
      return textMsg_(buildStatsText_(cm, r.summary, menuIsOpen_(cm, Date.now())));
    }));
  }
  if (tl === '說明' || tl === 'help' || tl === '指令') {
    return reply_(ev.replyToken, [textMsg_(HELP_TEXT)]);
  }
  // 其他訊息不回應，避免在群組裡吵到大家
}

/**
 * 從哪裡問的，就給哪些菜單：
 * - 群組：這個群組的菜單＋不分群組的
 * - 1 對 1 聊天：他所在群組的菜單＋不分群組的（管理員看全部）
 * - 多人聊天室：只有不分群組的
 */
function menusForSource_(src, menus) {
  if (src.type === 'group') return menus.filter(function (m) { return !m.groupId || m.groupId === src.groupId; });
  if (src.type === 'user') {
    var admin = isAdmin_(src.userId), memo = {};
    return menus.filter(function (m) { return canAccessMenu_({ userId: src.userId }, admin, m, memo); });
  }
  return menus.filter(function (m) { return !m.groupId; });
}

function rememberGroup_(groupId) {
  var cache = CacheService.getScriptCache();
  if (cache.get('g_' + groupId)) return; // 6 小時內記過就跳過，減少讀寫試算表
  cache.put('g_' + groupId, '1', 21600);
  withLock_(function () {
    var sh = sheet_(SHEET_GROUPS, GROUP_HEADERS);
    var rows = readRows_(SHEET_GROUPS, GROUP_HEADERS);
    var now = Date.now();
    var found = rows.filter(function (r) { return String(r.groupId) === groupId; })[0];
    if (found) sh.getRange(found._row, 3).setValue(now);
    else sh.appendRow([groupId, now, now]);
    dropCache_(GROUPS_KEY_);
  });
}

function liffUrl_(menuId) {
  return 'https://liff.line.me/' + prop_('LIFF_ID', '') + (menuId ? '?menu=' + encodeURIComponent(menuId) : '');
}

function textMsg_(text) {
  return { type: 'text', text: String(text).slice(0, 5000) };
}

/** 好幾份菜單：一則可以左右滑的訊息（carousel），每份一張卡片 */
function menusFlex_(menus) {
  if (menus.length === 1) return menuFlex_(menus[0]);
  return {
    type: 'flex',
    altText: '🍱 今天有 ' + menus.length + ' 份菜單：' + menus.map(function (m) { return m.store; }).join('、') + '，點這裡點餐',
    contents: { type: 'carousel', contents: menus.slice(0, 12).map(function (m) { return menuFlex_(m).contents; }) }
  };
}

function menuFlex_(m) {
  var mains = (m.items || []).filter(function (it) { return !isAddonItem_(it); });
  var preview = mains.slice(0, 6).map(function (it) {
    return {
      type: 'box', layout: 'horizontal', contents: [
        { type: 'text', text: it.name, size: 'sm', color: '#333333', flex: 4, wrap: true },
        { type: 'text', text: it.price === null ? '—' : '$' + it.price, size: 'sm', color: '#888888', flex: 1, align: 'end' }
      ]
    };
  });
  if (mains.length > 6) preview.push({ type: 'text', text: '…等 ' + mains.length + ' 項', size: 'xs', color: '#999999' });
  return {
    type: 'flex',
    altText: '🍱 今日午餐：' + m.store + '，' + formatTime_(m.cutoff) + ' 截止，點這裡點餐',
    contents: {
      type: 'bubble',
      body: {
        type: 'box', layout: 'vertical', spacing: 'sm', contents: [
          { type: 'text', text: '🍱 今日午餐', weight: 'bold', color: '#06C755', size: 'sm' },
          { type: 'text', text: m.store, weight: 'bold', size: 'xl', wrap: true },
          { type: 'text', text: '⏰ ' + formatTime_(m.cutoff) + ' 截止', size: 'sm', color: '#E5533D' },
          { type: 'separator', margin: 'md' },
          { type: 'box', layout: 'vertical', margin: 'md', spacing: 'xs', contents: preview.length ? preview : [{ type: 'text', text: '（無品項）', size: 'sm' }] }
        ]
      },
      footer: {
        type: 'box', layout: 'vertical', contents: [
          { type: 'button', style: 'primary', color: '#06C755', action: { type: 'uri', label: '我要點餐', uri: liffUrl_(m.menuId) } }
        ]
      }
    }
  };
}

function lineApi_(path, payload) {
  var token = prop_('LINE_CHANNEL_ACCESS_TOKEN', '');
  if (!token) throw new Error('後端還沒設定 LINE_CHANNEL_ACCESS_TOKEN');
  var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/' + path, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(payload),
    headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true
  });
  return { code: res.getResponseCode(), body: res.getContentText() };
}

function reply_(replyToken, messages) {
  if (!replyToken) return null;
  var r = lineApi_('reply', { replyToken: replyToken, messages: messages });
  if (r.code !== 200) console.warn('reply failed', r.code, r.body);
  return r;
}

function pushMenuTo_(groupId, m) {
  var r = lineApi_('push', { to: groupId, messages: [menuFlex_(m)] });
  if (r.code === 429) return { ok: false, error: '本月免費推播額度已用完。請在群組輸入「今日菜單」（回覆不用錢），或用「分享」按鈕。' };
  if (r.code !== 200) return { ok: false, error: '推播失敗（' + r.code + '）：' + r.body.slice(0, 200) };
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/* 在 Apps Script 編輯器手動執行的小工具                                */
/* ------------------------------------------------------------------ */

/** 第一次使用：建立三個工作表 */
function setupSheets() {
  sheet_(SHEET_MENUS, MENU_HEADERS);
  sheet_(SHEET_ORDERS, ORDER_HEADERS);
  sheet_(SHEET_GROUPS, GROUP_HEADERS);
  var def = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('工作表1') || SpreadsheetApp.getActiveSpreadsheet().getSheetByName('Sheet1');
  if (def && SpreadsheetApp.getActiveSpreadsheet().getSheets().length > 3) SpreadsheetApp.getActiveSpreadsheet().deleteSheet(def);
  console.log('工作表建立完成');
}

/** 產生 Webhook 密語，存到 WEBHOOK_KEY */
function generateWebhookKey() {
  var key = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('WEBHOOK_KEY', key);
  console.log('WEBHOOK_KEY 已設定。部署後，LINE 的 Webhook URL 填：\n<你的網頁應用程式網址>?key=' + key);
}

/** 檢查設定有沒有漏 */
function checkConfig() {
  var need = ['LINE_CHANNEL_ACCESS_TOKEN', 'LINE_CHANNEL_SECRET', 'LIFF_ID', 'GEMINI_API_KEY', 'ADMIN_USER_IDS', 'WEBHOOK_KEY'];
  need.forEach(function (k) {
    console.log((prop_(k, '') ? '✅ ' : '❌ 缺少 ') + k);
  });
  console.log('LINE Login channel ID（從 LIFF_ID 取得）：' + (loginChannelId_() || '（無）'));
  var gm = geminiModels_();
  console.log('Gemini 模型：' + gm[0] + (prop_('GEMINI_MODEL', '') ? '' : '（未設定 GEMINI_MODEL，用預設）') +
    '；備援：' + (gm[1] || '（無：備援跟主要模型相同或已關閉）'));
  var token = prop_('LINE_CHANNEL_ACCESS_TOKEN', '');
  if (token) {
    var res = UrlFetchApp.fetch('https://api.line.me/v2/bot/info', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      var info = JSON.parse(res.getContentText());
      console.log('LINE Bot 連線：✅ ' + info.displayName + '\nBot userId（BOT_DESTINATION 可以填這個）：' + info.userId);
    } else {
      console.log('LINE Bot 連線：❌ ' + res.getResponseCode() + '（Channel access token 可能貼錯）');
    }
    var q = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/quota/consumption', { headers: { Authorization: 'Bearer ' + token }, muteHttpExceptions: true });
    if (q.getResponseCode() === 200) console.log('本月已用推播則數：' + JSON.parse(q.getContentText()).totalUsage);
  }
}

/* ------------------------------------------------------------------ */
/* 常用店家（Stores 工作表，第一次用到時自動建立，不用重新執行 setupSheets）  */
/* ------------------------------------------------------------------ */

var SHEET_STORES = 'Stores';
// notes（注意事項）是後來加的欄位，舊的試算表會自動補上標題
var STORE_HEADERS = ['storeId', 'name', 'phone', 'itemsJson', 'createdAt', 'updatedAt', 'notes'];

var STORES_KEY_ = 'stores_v2'; // v2：電話補回開頭的 0
function allStores_(fresh) { return cached_(STORES_KEY_, 600, fresh, readStores_); }
function readStores_() {
  return readRows_(SHEET_STORES, STORE_HEADERS).filter(function (r) { return r.storeId; }).map(function (r) {
    var items = [];
    try { items = JSON.parse(r.itemsJson || '[]'); } catch (e) {}
    return {
      storeId: String(r.storeId), name: String(r.name || ''), phone: phoneOut_(r.phone), items: items,
      createdAt: Number(r.createdAt) || 0, updatedAt: Number(r.updatedAt) || 0, notes: String(r.notes || ''), _row: r._row
    };
  });
}

function publicStore_(s) {
  return {
    storeId: s.storeId, name: s.name, phone: s.phone, items: s.items, notes: s.notes || '',
    itemCount: s.items.length, updatedAt: s.updatedAt, updatedText: formatTime_(s.updatedAt)
  };
}

function sameName_(a, b) {
  return cleanText_(a).toLowerCase() === cleanText_(b).toLowerCase();
}

function storesSorted_(list) {
  return list.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; }).map(publicStore_);
}
function apiListStores_() {
  return { ok: true, stores: storesSorted_(allStores_()) };
}

/**
 * 儲存店家。
 * - 有 storeId → 更新那家
 * - 沒有 storeId → 同名的店家存在就更新它，否則新增
 * mode（只有從照片重新辨識時用）：
 *   replace（預設）整份換成新的品項
 *   merge 新品項加在後面；同名品項（不分大小寫）用新的價格、分類、規格覆蓋
 */
function apiSaveStore_(req) {
  var name = cleanText_(req.name, 40);
  if (!name) throw new Error('請填店名');
  var items = normalizeItems_(req.items);
  if (!items.length) throw new Error('店家至少要有一個品項');
  if (items.length > 200) throw new Error('品項太多了（最多 200 個）');
  var phone = cleanText_(req.phone, 30);
  var notes = cleanNotes_(req.notes, 300);
  return withLock_(function () {
    var stores = allStores_(true);
    var target = null;
    if (req.storeId) {
      target = stores.filter(function (s) { return s.storeId === String(req.storeId); })[0];
      if (!target) throw new Error('找不到這個店家，可能已被刪除');
      var dup = stores.filter(function (s) { return s.storeId !== target.storeId && sameName_(s.name, name); })[0];
      if (dup) throw new Error('已經有一家叫「' + name + '」的店家了');
    } else {
      target = stores.filter(function (s) { return sameName_(s.name, name); })[0] || null;
    }
    var now = Date.now();
    var sh = sheet_(SHEET_STORES, STORE_HEADERS);
    if (target && req.mode === 'merge') {
      var merged = target.items.map(function (it) { return it; });
      items.forEach(function (n) {
        var idx = -1;
        merged.forEach(function (o, i) { if (sameName_(o.name, n.name)) idx = i; });
        if (idx >= 0) merged[idx] = { name: n.name, price: n.price, category: n.category || merged[idx].category, options: n.options, isDrink: typeof n.isDrink === 'boolean' ? n.isDrink : merged[idx].isDrink, isAddon: typeof n.isAddon === 'boolean' ? n.isAddon : merged[idx].isAddon,
          desc: n.desc || merged[idx].desc, setDrink: n.setDrink || merged[idx].setDrink, temps: n.temps || merged[idx].temps };
        else merged.push(n);
      });
      items = normalizeItems_(merged);
    }
    if (target) {
      // 從照片重新辨識時，照片上沒有電話就保留原本的電話
      var newPhone = (!phone && req.keepPhoneIfEmpty) ? target.phone : phone;
      // 舊版網頁不會送 notes：沒送就保留原本的注意事項
      var newNotes = req.notes === undefined ? (target.notes || '') : notes;
      var row = [target.storeId, name, phoneCell_(newPhone), JSON.stringify(items), target.createdAt || now, now, newNotes];
      sh.getRange(target._row, 1, 1, row.length).setValues([row]);
      var tIdx = stores.indexOf(target);
      target = { storeId: target.storeId, name: name, phone: newPhone, items: items, createdAt: row[4], updatedAt: now, notes: newNotes, _row: target._row };
      stores[tIdx] = target;
      dropCache_(STORES_KEY_);
      // 回傳整份清單，網頁不用再呼叫一次 listStores
      return { ok: true, store: publicStore_(target), created: false, stores: storesSorted_(stores) };
    }
    var id = 's' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
    sh.appendRow([id, name, phoneCell_(phone), JSON.stringify(items), now, now, notes]);
    dropCache_(STORES_KEY_);
    var created = { storeId: id, name: name, phone: phone, items: items, createdAt: now, updatedAt: now, notes: notes };
    return { ok: true, store: publicStore_(created), created: true, stores: storesSorted_(stores.concat([created])) };
  });
}

function apiDeleteStore_(req) {
  return withLock_(function () {
    var s = allStores_(true).filter(function (x) { return x.storeId === String(req.storeId); })[0];
    if (!s) throw new Error('找不到這個店家');
    sheet_(SHEET_STORES, STORE_HEADERS).deleteRow(s._row);
    dropCache_(STORES_KEY_);
    return { ok: true };
  });
}

/* ------------------------------------------------------------------ */
/* 付款：收款方式（Payments 工作表）與「我付了」                          */
/* ------------------------------------------------------------------ */
/**
 * 收款方式的圖片直接存在試算表（不用 Google Drive，所以不需要額外授權）。
 * 一格最多 50000 字，所以一張圖切成最多 3 段放在 img1～img3；每段前面加一個 x，避免試算表把全是數字的段落轉成數字。
 */

var SHEET_PAYS = 'Payments';
// linePay、linePayName 是後來加的欄位，放在最後面，舊的試算表會自動補上標題
// ownerId：誰的收款方式（空白 = 第一位主管理員，舊資料都是）
var PAY_HEADERS = ['payId', 'label', 'note', 'createdAt', 'updatedAt', 'img1', 'img2', 'img3', 'linePay', 'linePayName', 'ownerId'];

function payImageFromRow_(r) {
  var out = '';
  ['img1', 'img2', 'img3'].forEach(function (k) {
    var v = r[k];
    if (v === '' || v === null || v === undefined) return;
    out += String(v).slice(1);
  });
  return out;
}

function allPayMethods_() {
  return readRows_(SHEET_PAYS, PAY_HEADERS).filter(function (r) { return r.payId; }).map(function (r) {
    return {
      payId: String(r.payId), label: String(r.label || ''), note: String(r.note || ''), image: payImageFromRow_(r),
      linePay: r.linePay === true || String(r.linePay || '').toUpperCase() === 'Y' || String(r.linePay || '').toUpperCase() === 'TRUE',
      linePayName: String(r.linePayName || ''), ownerId: String(r.ownerId || '') || primaryOwner_(),
      createdAt: Number(r.createdAt) || 0, updatedAt: Number(r.updatedAt) || 0, _row: r._row
    };
  }).sort(function (a, b) { return a.createdAt - b.createdAt; });
}

function publicPay_(m) {
  return { payId: m.payId, label: m.label, note: m.note, image: m.image, linePay: m.linePay, linePayName: m.linePayName, updatedAt: m.updatedAt, ownerId: m.ownerId };
}

function apiGetPayInfo_(user, admin, req) {
  var r = apiGetMenu_(user, admin, req);
  return { ok: true, methods: visiblePays_(user, admin, r, req && req.lazyPayImages) };
}
/** 自己的收款方式（管理頁用） */
function myPays_(user) {
  return allPayMethods_().filter(function (m) { return m.ownerId === user.userId; }).map(publicPay_);
}

/**
 * 收款方式的「不含圖片」清單：hasImage 表示有沒有圖，updatedAt 用來判斷手機裡記住的圖片是不是最新的。
 * 很小，記在快取 6 小時；新增、修改、刪除收款方式時清掉。
 */
var PAYS_KEY_ = 'pays_meta_v3'; // v3：多了 ownerId
function payMetas_() {
  return cached_(PAYS_KEY_, 21600, false, function () {
    return allPayMethods_().map(function (m) {
      return { payId: m.payId, label: m.label, note: m.note, hasImage: !!m.image, linePay: m.linePay, linePayName: m.linePayName, updatedAt: m.updatedAt, ownerId: m.ownerId };
    });
  });
}

/** 收款圖片。req.ids：要哪幾個收款方式的圖片（最多 PAY_MAX_METHODS 個） */
function apiGetPayImages_(user, admin, req) {
  var want = {};
  (Array.isArray(req.ids) ? req.ids : []).slice(0, PAY_MAX_METHODS * 3).forEach(function (id) { want[String(id)] = true; });
  var owners = payOwnersFor_(user, admin, apiGetMenu_(user, admin, req));
  var images = allPayMethods_().filter(function (m) { return want[m.payId] && m.image && owners[m.ownerId]; }).map(function (m) {
    return { payId: m.payId, updatedAt: m.updatedAt, image: m.image };
  });
  return { ok: true, images: images };
}

function payImageCells_(dataUrl) {
  var chunks = dataUrl ? splitChunks_(dataUrl, PAY_IMAGE_CHUNK) : [];
  var cells = [];
  for (var i = 0; i < PAY_IMAGE_MAX_CHUNKS; i++) cells.push(chunks[i] ? 'x' + chunks[i] : '');
  return cells;
}

/**
 * 新增或修改收款方式。
 * req: { payId?, label, note, imageData?（data URL）, removeImage?, linePay?, linePayName? }
 * 修改時沒給 imageData 就保留原本的圖片；沒給 linePay（舊版網頁）就保留原本的 LINE Pay 設定。
 * 至少要有圖片、備註或 LINE Pay 轉帳按鈕其中一個。
 */
function apiSavePayMethod_(user, req) {
  var info = cleanPayInput_(req);
  var newImage = req.imageData ? validatePayImage_(req.imageData) : '';
  return withLock_(function () {
    // 每個管理員各管各的：只看得到、改得到自己的
    var list = allPayMethods_().filter(function (m) { return m.ownerId === user.userId; });
    var target = null;
    if (req.payId) {
      target = list.filter(function (m) { return m.payId === String(req.payId); })[0];
      if (!target) throw new Error('找不到這個收款方式，可能已被刪除');
    } else if (list.length >= PAY_MAX_METHODS) {
      throw new Error('收款方式最多 ' + PAY_MAX_METHODS + ' 個，請先刪除不用的');
    }
    var image = newImage || (target && !req.removeImage ? target.image : '');
    var linePay = info.linePay !== undefined ? info.linePay : !!(target && target.linePay);
    var linePayName = info.linePay !== undefined ? info.linePayName : (target && target.linePay ? target.linePayName : '');
    if (!image && !info.note && !linePay) throw new Error('請至少上傳一張收款圖片、填寫備註（例如銀行帳號），或打開 LINE Pay 轉帳按鈕');
    var now = Date.now();
    var sh = sheet_(SHEET_PAYS, PAY_HEADERS);
    var cells = payImageCells_(image);
    if (target) {
      var row = [target.payId, info.label, info.note, target.createdAt || now, now].concat(cells, [linePay ? 'Y' : '', linePayName, user.userId]);
      sh.getRange(target._row, 1, 1, row.length).setValues([row]);
      dropCache_(PAYS_KEY_);
      return { ok: true, methods: myPays_(user), mine: true };
    }
    var id = 'p' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36);
    sh.appendRow([id, info.label, info.note, now, now].concat(cells, [linePay ? 'Y' : '', linePayName, user.userId]));
    dropCache_(PAYS_KEY_);
    return { ok: true, methods: myPays_(user), mine: true };
  });
}

function apiDeletePayMethod_(user, req) {
  return withLock_(function () {
    var m = allPayMethods_().filter(function (x) { return x.payId === String(req.payId) && x.ownerId === user.userId; })[0];
    if (!m) throw new Error('找不到這個收款方式');
    sheet_(SHEET_PAYS, PAY_HEADERS).deleteRow(m._row);
    dropCache_(PAYS_KEY_);
    return { ok: true, methods: myPays_(user), mine: true };
  });
}

/* ------------------------------------------------------------------ */
/* 品項照片（ItemPhotos 工作表）                                         */
/* ------------------------------------------------------------------ */
/*
 * 一個品項一張照片，用「店名＋品名」（去空白、不分大小寫）對應：
 * 品項編號每次發布都會重排，用名字對應，常用店家和每次發布的菜單都共用同一張。
 * 圖片切成 2 格存（一格最多 5 萬字）。清單（不含圖片）很小，記在快取；圖片另外用 getItemPhotos 拿。
 */
var SHEET_ITEM_PHOTOS = 'ItemPhotos';
var ITEM_PHOTO_HEADERS = ['photoId', 'store', 'item', 'uploadedBy', 'uploadedAt', 'img1', 'img2', 'byName'];
var ITEM_PHOTOS_KEY_ = 'item_photos_v1';
var ITEM_PHOTO_MAX_CHARS = PAY_IMAGE_CHUNK * 2;   // 約 65KB（網頁會先壓到 60KB 以內）
var ITEM_PHOTO_DAILY = 30;                       // 一般人每天最多傳幾張

function photoKey_(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }

/** 所有照片的基本資料，不讀圖片（一張約 60KB） */
function itemPhotoHeads_() {
  return headRows_(SHEET_ITEM_PHOTOS, ITEM_PHOTO_HEADERS, 5, 'byName').map(function (r) {
    return {
      photoId: String(r.photoId), store: String(r.store || ''), item: String(r.item || ''), uploadedBy: String(r.uploadedBy || ''),
      uploadedAt: Number(r.uploadedAt) || 0, byName: String(r.byName || ''), _row: r._row
    };
  });
}
/** 給網頁的清單：{ id, store, item（都是對應用的 key）, v（版本）, by, byName }，不含圖片 */
function itemPhotoList_() {
  return cached_(ITEM_PHOTOS_KEY_, 21600, false, function () {
    return itemPhotoHeads_().map(function (p) { return { id: p.photoId, store: p.store, item: p.item, v: p.uploadedAt, by: p.uploadedBy, lineName: p.byName }; });
  }).map(function (p) {
    return { id: p.id, store: p.store, item: p.item, v: p.v, by: p.by, byName: personName_(p.by, p.lineName) || p.lineName || '' };
  });
}

function apiGetItemPhotos_(req) {
  var ids = (Array.isArray(req.ids) ? req.ids : []).slice(0, 20);
  return { ok: true, photos: rowsById_(SHEET_ITEM_PHOTOS, ITEM_PHOTO_HEADERS, ids).map(function (r) {
    return { id: String(r.photoId), v: Number(r.uploadedAt) || 0, image: String(r.img1 || '').slice(1) + String(r.img2 || '').slice(1) };
  }).filter(function (p) { return p.image; }) };
}

/** 一般人只能幫看得到的菜單裡的品項傳照片；管理員（編輯店家時）不用指定菜單 */
function itemPhotoTarget_(user, admin, req) {
  var store = cleanText_(req.store, 60), item = cleanText_(req.item, 60);
  if (req.menuId) {
    var m = menuById_(req.menuId);
    if (!m) throw new Error('找不到菜單');
    assertMenuAccess_(user, m);
    var it = (m.items || []).filter(function (x) { return photoKey_(x.name) === photoKey_(item); })[0];
    if (!it) throw new Error('這份菜單沒有這個品項');
    return { store: photoKey_(m.store), item: photoKey_(it.name) };
  }
  if (!admin) throw new Error('請從點餐頁的品項加照片');
  if (!store || !item) throw new Error('請先填好店名和品項名稱，再加照片');
  return { store: photoKey_(store), item: photoKey_(item) };
}

function apiSaveItemPhoto_(user, admin, req) {
  var s = String(req.imageData || '');
  if (!/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(s)) throw new Error('照片格式不對，請重新選一張');
  if (s.length > ITEM_PHOTO_MAX_CHARS) throw new Error('照片太大了，請換一張或裁切後再試');
  var t = itemPhotoTarget_(user, admin, req);
  // 每日上限（管理員不限）
  var cache = CacheService.getScriptCache();
  var dayKey = 'ipday_' + user.userId + '_' + Math.floor((Date.now() + 8 * 3600e3) / 86400e3); // 台灣日期
  var used = Number(cache.get(dayKey) || 0);
  if (!admin && used >= ITEM_PHOTO_DAILY) throw new Error('今天已經傳了 ' + ITEM_PHOTO_DAILY + ' 張照片，明天再來吧');
  return withLock_(function () {
    var cur = itemPhotoHeads_().filter(function (p) { return p.store === t.store && p.item === t.item; })[0];
    if (cur && !admin && cur.uploadedBy !== user.userId) throw new Error('這個品項已經有照片了，只有管理員或原本上傳的人可以換');
    var now = Date.now(), sh = sheet_(SHEET_ITEM_PHOTOS, ITEM_PHOTO_HEADERS);
    var chunks = splitChunks_(s, PAY_IMAGE_CHUNK);
    var cells = [chunks[0] ? 'x' + chunks[0] : '', chunks[1] ? 'x' + chunks[1] : ''];
    if (cur) {
      sh.getRange(cur._row, 1, 1, 8).setValues([[cur.photoId, t.store, t.item, user.userId, now].concat(cells, [user.name || ''])]);
    } else {
      sh.appendRow(['ph' + now.toString(36) + Math.floor(Math.random() * 1296).toString(36), t.store, t.item, user.userId, now].concat(cells, [user.name || '']));
    }
    dropCache_(ITEM_PHOTOS_KEY_);
    try { cache.put(dayKey, String(used + 1), 86400); } catch (e) {}
    return { ok: true, itemPhotos: itemPhotoList_() };
  });
}

function apiDeleteItemPhoto_(user, admin, req) {
  return withLock_(function () {
    var p = itemPhotoHeads_().filter(function (x) { return x.photoId === String(req.photoId || ''); })[0];
    if (!p) throw new Error('找不到這張照片，可能已經刪掉了');
    if (!admin && p.uploadedBy !== user.userId) throw new Error('只有管理員或上傳的人可以刪除這張照片');
    sheet_(SHEET_ITEM_PHOTOS, ITEM_PHOTO_HEADERS).deleteRow(p._row);
    dropCache_(ITEM_PHOTOS_KEY_);
    return { ok: true, itemPhotos: itemPhotoList_() };
  });
}

/** 本人按「我付了」或取消。已被管理員確認的，不能自己取消。req: { menuId, claimed: true/false } */
function apiClaimPaid_(user, req) {
  var pre = menuById_(req.menuId);
  if (pre) assertMenuAccess_(user, pre);
  return withLock_(function () {
    var m = menuById_(req.menuId);
    if (!m) throw new Error('找不到菜單');
    var o = ordersFor_(m.menuId).filter(function (x) { return x.userId === user.userId; })[0];
    if (!o) throw new Error('你在這份菜單還沒有訂單');
    var sh = sheet_(SHEET_ORDERS, ORDER_HEADERS);
    var col = ORDER_HEADERS.indexOf('claimedAt') + 1;
    if (req.claimed === false) {
      if (payStatusOf_(o) === 'confirmed') throw new Error('管理員已經確認收款了，不能取消。有問題請直接找管理員。');
      sh.getRange(o._row, col).setValue('');
      o.claimedAt = 0;
    } else if (payStatusOf_(o) === 'unpaid') {
      o.claimedAt = Date.now();
      sh.getRange(o._row, col).setValue(o.claimedAt);
    }
    return { ok: true, myOrder: myOrderView_(o) };
  });
}
