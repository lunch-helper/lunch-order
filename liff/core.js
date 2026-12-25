/**
 * Core.gs — 純邏輯（不依賴 Google 服務）
 * 這個檔案同時用在：Apps Script 後端、LIFF 網頁（liff/core.js 是同一份複本）、Node 測試。
 * 修改後請執行 `node tools/sync-core.js` 讓 liff/core.js 保持一致。
 */

var LUNCH_TZ_OFFSET_MIN = 480; // 台灣 UTC+8，沒有日光節約時間

function cleanText_(s, max) {
  s = (s === null || s === undefined) ? '' : String(s);
  s = s.replace(/\s+/g, ' ').trim();
  return max ? s.slice(0, max) : s;
}

/** 把 "$120"、"120元"、120 轉成整數；無法判斷回傳 null */
function toPrice_(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return isFinite(v) ? Math.round(v) : null;
  var digits = String(v).replace(/[０-９]/g, function (c) {
    return String.fromCharCode(c.charCodeAt(0) - 0xFEE0);
  }).replace(/[^\d.\-]/g, '');
  if (!/\d/.test(digits)) return null;
  var n = Number(digits);
  return isFinite(n) ? Math.round(n) : null;
}

/** "大+10, 小、加蛋+15" → [{name:'大',add:10},{name:'小',add:0},{name:'加蛋',add:15}] */
function parseOptionsText_(text) {
  var out = [];
  String(text || '').split(/[,，、;；\/\n]+/).forEach(function (part) {
    part = cleanText_(part);
    if (!part) return;
    var m = part.match(/^(.*?)\s*([+＋\-－])\s*\$?\s*([0-9０-９]+)\s*元?$/);
    if (m && cleanText_(m[1])) {
      var add = toPrice_(m[3]) || 0;
      if (m[2] === '-' || m[2] === '－') add = -add;
      out.push({ name: cleanText_(m[1], 30), add: add });
    } else {
      out.push({ name: cleanText_(part, 30), add: 0 });
    }
  });
  return out;
}

function optionsToText_(opts) {
  return (opts || []).map(function (o) {
    if (!o.add) return o.name;
    return o.name + (o.add > 0 ? '+' : '') + o.add;
  }).join(', ');
}


/**
 * 有沒有「標準款」：品項有規格，但沒有任何一個規格是加價 0 的
 * （例如只寫「大 +10」，代表基本款就是標準，沒被列成規格）。
 * 這種品項點餐時才會多一個「標準」可以選。
 */
function hasStandardOption_(it) {
  var opts = (it && it.options) || [];
  return opts.length > 0 && !opts.some(function (o) { return !(o.add > 0); });
}

/**
 * 品項的預設規格（打開選品項視窗時先選好的那個）。
 * - 沒有規格 → ''
 * - 有規格且有加價 0 的（例如 麵/粄條/手工麵疙瘩+10）→ 第一個規格，不會有「標準」
 * - 有規格但全部都要加價（例如 大+10）→ ''（標準款）
 */
function defaultOption_(it) {
  var opts = (it && it.options) || [];
  if (!opts.length || hasStandardOption_(it)) return '';
  return opts[0].name;
}

/**
 * 決定某一行訂單要用哪個規格。
 * - 有列基本款的品項：沒傳規格、或傳了菜單上沒有的「標準」 → 用第一個規格（舊訂單、舊草稿相容）
 * - 只有加價規格的品項：沒傳規格 → 標準款（沿用原本的基本價格）
 * - 規格不在菜單上 → 丟錯誤
 * 回傳 { option, add }
 */
function resolveOption_(it, option) {
  option = cleanText_(option, 30);
  var opts = (it && it.options) || [];
  if (!opts.length) {
    if (option) throw new Error('「' + it.name + '」沒有「' + option + '」這個選項');
    return { option: '', add: 0 };
  }
  var found = null;
  opts.forEach(function (o) { if (o.name === option) found = o; });
  if (found) return { option: found.name, add: found.add || 0 };
  if (option === '' || option === '標準') {
    if (hasStandardOption_(it)) return { option: '', add: 0 };
    return { option: opts[0].name, add: opts[0].add || 0 };
  }
  throw new Error('「' + it.name + '」沒有「' + option + '」這個選項，請重新選擇規格');
}

/**
 * 規格排序：加價 0（基本款）的排前面，加價的排後面，同組維持原本順序。
 * 這樣「第一個規格」就是基本款，預設選它不會多收錢。
 */
function orderOptions_(opts) {
  var base = [], extra = [];
  opts.forEach(function (o) { (o.add > 0 ? extra : base).push(o); });
  return base.concat(extra);
}

/**
 * 飲料判斷（沒有 isDrink 標記的舊菜單／舊常用店家用這個猜）。
 * 先排除容易誤判的食物（茶葉蛋、奶油、烏龍麵、冬瓜排骨…），再看品名或分類有沒有飲料關鍵字。
 */
var DRINK_NOT_RE_ = /茶葉蛋|茶葉|茶香|茶燻|茶油|茶鵝|茶鴨|茶凍|奶油|奶酥|奶皇|奶黃|奶酪|焗烤|起司|烏龍麵|冬瓜(?![茶露檸])|美式(?!咖啡)(?![\s（(]*(冰|熱)?$)/;
var DRINK_WORD_RE_ = /茶|拿鐵|咖啡|美式|卡布|摩卡|可可|果汁|汽水|可樂|冬瓜|多多|多綠|冰沙|豆漿|米漿|珍奶|珍珠奶|鮮奶|奶昔|優酪|優格|養樂多|思慕昔|檸檬汁|柳橙汁|氣泡|飲品|飲料|雪碧|紅茶|綠茶|烏龍/;
var DRINK_CAT_RE_ = /飲|茶|咖啡|果汁|冰品|手搖/;

function guessDrink_(name, category) {
  var n = cleanText_(name), c = cleanText_(category);
  if (DRINK_CAT_RE_.test(c) && !/湯|甜點/.test(c)) return true;
  if (!n) return false;
  if (DRINK_NOT_RE_.test(n)) return false;
  return DRINK_WORD_RE_.test(n);
}

/** 這個品項是不是飲料：有明確標記（管理員或 AI 設定）就用標記，沒有就用關鍵字猜 */
function isDrinkItem_(it) {
  if (!it) return false;
  if (it.isDrink === true || it.isDrink === false) return it.isDrink;
  return guessDrink_(it.name, it.category);
}

/** 把 true/false/'true'/'false'/1/0 轉成布林；其他（沒填）回傳 null */
function toBoolOrNull_(v) {
  if (v === true || v === false) return v;
  if (v === 1 || v === '1') return true;
  if (v === 0 || v === '0') return false;
  if (typeof v === 'string') {
    var t = v.trim().toLowerCase();
    if (t === 'true' || t === 'yes') return true;
    if (t === 'false' || t === 'no') return false;
  }
  return null;
}

/**
 * 加料（配料、加購）：菜單上「加料」區的品項，例如 珍珠 +10、蘆薈 +15。
 * 不單獨點，而是在點飲料時勾選，加在那一杯的價格上。
 * 有明確標記 isAddon（AI 或管理員設定）就用標記；沒有標記的舊資料看分類名稱猜。
 */
var ADDON_CAT_RE_ = /加料|配料|加購|加點|^加$|^可加|^另加|^加價|^\+$/;
function guessAddon_(name, category) {
  var c = cleanText_(category);
  return !!c && ADDON_CAT_RE_.test(c);
}
function isAddonItem_(it) {
  if (!it) return false;
  if (it.isAddon === true || it.isAddon === false) return it.isAddon;
  return guessAddon_(it.name, it.category);
}
/** 菜單上的加料清單 [{id,name,price}] */
function menuAddons_(items) {
  return (items || []).filter(isAddonItem_).map(function (a) { return { id: a.id, name: a.name, price: a.price || 0 }; });
}
/**
 * 這個品項可不可以加料：
 * - 菜單有飲料 → 只有飲料可以加料
 * - 菜單沒有飲料（例如豆花店）→ 每個品項都可以加料
 */
function addonAppliesTo_(it, items) {
  if (!it || isAddonItem_(it)) return false;
  var list = items || [];
  if (!list.some(isAddonItem_)) return false;
  var hasDrink = list.some(function (x) { return !isAddonItem_(x) && isDrinkItem_(x); });
  return hasDrink ? isDrinkItem_(it) : true;
}
/** 加料文字，例如「加 蘆薈、嫩仙草」 */
function addonText_(l) {
  var a = (l && l.addons) || [];
  return a.length ? '加 ' + a.map(function (x) { return x.name; }).join('、') : '';
}

var DRINK_SWEET_ = ['無糖', '微糖（3分）', '半糖', '少糖（7分）', '全糖'];
var DRINK_ICE_ = ['去冰', '微冰', '少冰', '正常冰'];

var DRINK_TEMPS_ = ['冰', '溫', '熱'];

/** 甜度／冰塊：只接受清單裡的值，空白或看不懂的值當成沒選 */
function cleanDrinkChoice_(v, list) {
  var t = cleanText_(v, 20);
  return list.indexOf(t) >= 0 ? t : '';
}

/** 飲料可以選的溫度（菜單上寫的「冰/溫/熱」）。沒設定 = 三種都可以 */
function drinkTemps_(it) {
  var t = (it && Array.isArray(it.temps)) ? it.temps.filter(function (x) { return DRINK_TEMPS_.indexOf(x) >= 0; }) : [];
  return t.length ? t : DRINK_TEMPS_.slice();
}
/** 整理溫度清單：只留冰/溫/熱、照固定順序；三種都有（或沒填）就不存，用預設 */
function cleanTemps_(v) {
  var raw = Array.isArray(v) ? v : (typeof v === 'string' ? v.split(/[\s,，、\/]+/) : []);
  var set = {};
  raw.forEach(function (x) { var t = cleanText_(x, 4).replace(/^(冰的|冰飲)$/, '冰').replace(/^(熱的|熱飲)$/, '熱'); if (DRINK_TEMPS_.indexOf(t) >= 0) set[t] = 1; });
  var out = DRINK_TEMPS_.filter(function (t) { return set[t]; });
  return out.length && out.length < DRINK_TEMPS_.length ? out : null;
}
/**
 * 飲料的「冰塊／溫度」選項：可以冰的列出冰塊程度（去冰…正常冰），再加上「溫」「熱」（菜單上有寫才有）。
 * 例：冰/溫/熱 → 去冰、微冰、少冰、正常冰、溫、熱；只有冰 → 去冰…正常冰；只有熱 → 熱
 */
function drinkIceChoices_(it) {
  var temps = drinkTemps_(it);
  return (temps.indexOf('冰') >= 0 ? DRINK_ICE_.slice() : []).concat(temps.filter(function (t) { return t !== '冰'; }));
}

/**
 * 套餐附的飲料（setDrink）：{ name: '錫蘭紅茶', price: 25 }，price 是那杯飲料的中杯價，用來算升級差價。
 * 點套餐時可以換成菜單上的其他飲料、換大杯：加價 = 換的那杯價格 − price（不會變便宜）。
 */
function cleanSetDrink_(v) {
  if (typeof v === 'string') v = parseSetDrinkText_(v);
  if (!v || typeof v !== 'object') return null;
  var name = cleanText_(v.name, 20);
  if (!name) return null;
  return { name: name, price: toPrice_(v.price) };
}
/** 核對畫面用的文字：「錫蘭紅茶 25」⇄ { name, price } */
function setDrinkToText_(sd) {
  if (!sd || !sd.name) return '';
  return sd.name + (sd.price !== null && sd.price !== undefined ? ' ' + sd.price : '');
}
function parseSetDrinkText_(text) {
  var t = cleanText_(text, 40);
  if (!t) return null;
  var m = t.match(/^(.*?)[\s$＄]*([0-9０-９]+)\s*元?$/);
  if (m && cleanText_(m[1])) return { name: cleanText_(m[1], 20), price: toPrice_(m[2]) };
  return { name: cleanText_(t, 20), price: null };
}
/** 菜單上可以當套餐飲料的品項（飲料、不是加料） */
function menuDrinks_(items) {
  return (items || []).filter(function (x) { return !isAddonItem_(x) && isDrinkItem_(x); });
}
/** 套餐附的那杯飲料在菜單上是哪一項：同名優先，其次品名包含（例如「紅茶」→「錫蘭紅茶」） */
function setDrinkItem_(it, items) {
  var sd = it && it.setDrink;
  if (!sd) return null;
  var drinks = menuDrinks_(items), n = cleanText_(sd.name).toLowerCase();
  var exact = drinks.filter(function (d) { return cleanText_(d.name).toLowerCase() === n; })[0];
  if (exact) return exact;
  return drinks.filter(function (d) { var dn = cleanText_(d.name).toLowerCase(); return dn.indexOf(n) >= 0 || n.indexOf(dn) >= 0; })[0] || null;
}
/** 套餐飲料的基本價（算差價用）：有寫就用寫的，沒寫就用菜單上那杯飲料的價格 */
function setDrinkBase_(it, items) {
  var sd = it && it.setDrink;
  if (!sd) return 0;
  if (sd.price !== null && sd.price !== undefined) return sd.price;
  var d = setDrinkItem_(it, items);
  return d ? (d.price || 0) : 0;
}
/**
 * 決定套餐的飲料。want: { id, size, temp }（id 空白 = 套餐原本附的那杯）
 * 回傳 { id, name, size, temp, add }，add 是升級加價；不是套餐回傳 null。
 * 舊版網頁不會送 want：用套餐原本附的那杯、溫度空白。
 */
function resolveSetDrink_(it, items, want) {
  if (!it || !it.setDrink) return null;
  want = want && typeof want === 'object' ? want : {};
  var def = setDrinkItem_(it, items);
  var d = def;
  var wid = cleanText_(want.id, 20);
  if (wid && (!def || wid !== def.id)) {
    d = menuDrinks_(items).filter(function (x) { return x.id === wid; })[0];
    if (!d) throw new Error('「' + it.name + '」的套餐飲料找不到，請重新選擇');
  }
  if (!d) {
    // 菜單上找不到套餐附的飲料：只能選溫度，不能升級
    var t0 = cleanDrinkChoice_(want.temp, DRINK_TEMPS_);
    return { id: '', name: it.setDrink.name, size: '', temp: t0, add: 0 };
  }
  var r = resolveOption_(d, want.size);
  var temp = cleanDrinkChoice_(want.temp, drinkTemps_(d));
  var add = Math.max(0, (d.price || 0) + r.add - setDrinkBase_(it, items));
  return { id: d.id, name: d.name, size: r.option, temp: temp, add: add };
}
/** 套餐飲料的文字，例如「＋鮮奶茶（大） 冰」 */
function setDrinkText_(sd) {
  if (!sd || !sd.name) return '';
  return '＋' + sd.name + (sd.size ? '（' + sd.size + '）' : '') + (sd.temp ? ' ' + sd.temp : '');
}

/** 整理菜單品項，重新編號 id（i1, i2, ...）。發布後菜單就不再修改，所以 id 穩定。 */
function normalizeItems_(items) {
  var out = [];
  (Array.isArray(items) ? items : []).forEach(function (it) {
    if (!it) return;
    var name = cleanText_(it.name, 60);
    if (!name) return;
    var options = [];
    if (Array.isArray(it.options)) {
      it.options.forEach(function (o) {
        var oname = cleanText_(typeof o === 'string' ? o : (o && o.name), 30);
        if (!oname) return;
        options.push({ name: oname, add: (o && typeof o === 'object') ? (toPrice_(o.add) || 0) : 0 });
      });
    } else if (typeof it.options === 'string') {
      options = parseOptionsText_(it.options);
    }
    // 去除重複選項名稱
    var seen = {};
    options = options.filter(function (o) { if (seen[o.name]) return false; seen[o.name] = 1; return true; });
    options = orderOptions_(options);
    var item = {
      id: 'i' + (out.length + 1),
      name: name,
      price: toPrice_(it.price),
      category: cleanText_(it.category, 30),
      options: options
    };
    // isDrink：只有明確設定（true/false）才存；沒設定的舊資料由 isDrinkItem_ 用關鍵字判斷
    var drink = toBoolOrNull_(it.isDrink);
    if (drink !== null) item.isDrink = drink;
    var addon = toBoolOrNull_(it.isAddon);
    if (addon !== null) item.isAddon = addon;
    // 說明（套餐內容、附餐…）、套餐附的飲料、飲料可選的溫度：有才存
    var desc = cleanText_(it.desc, 100);
    if (desc) item.desc = desc;
    var sd = cleanSetDrink_(it.setDrink);
    if (sd) item.setDrink = sd;
    var temps = cleanTemps_(it.temps);
    if (temps) item.temps = temps;
    out.push(item);
  });
  return out;
}

/**
 * 驗證並計算某人的訂單。價格一律用菜單上的價格計算，不相信前端傳來的金額。
 * lines: [{itemId, option, qty, note}]
 */
function sanitizeLines_(lines, items) {
  if (!Array.isArray(lines)) throw new Error('訂單格式錯誤');
  if (lines.length > 30) throw new Error('品項太多了（最多 30 行）');
  var byId = {}, pos = {};
  (items || []).forEach(function (it, i) { byId[it.id] = it; pos[it.id] = i; });
  var out = [], merged = {}, amount = 0;
  lines.forEach(function (l) {
    var it = byId[l && l.itemId];
    if (!it) throw new Error('菜單上找不到這個品項，請重新整理頁面');
    var qty = Math.floor(Number(l.qty));
    if (!(qty >= 1 && qty <= 50)) throw new Error('「' + it.name + '」的份數要在 1～50 之間');
    var resolved = resolveOption_(it, l.option);
    var option = resolved.option, add = resolved.add;
    var note = cleanText_(l.note, 60);
    // 飲料的甜度／冰塊：只有飲料品項才保留；不是清單裡的值就當成沒選
    var drink = isDrinkItem_(it);
    var sweet = drink ? cleanDrinkChoice_(l.sweet, DRINK_SWEET_) : '';
    var ice = drink ? cleanDrinkChoice_(l.ice, drinkIceChoices_(it)) : '';
    // 套餐飲料：換飲料、換大杯的差價算在這一份上
    var setDrink = resolveSetDrink_(it, items, l.setDrink);
    // 加料：只接受這份菜單上的加料品項，價格用菜單上的
    var addons = [], seenA = {};
    var wanted = Array.isArray(l.addons) ? l.addons : [];
    if (wanted.length) {
      if (!addonAppliesTo_(it, items)) throw new Error('「' + it.name + '」不能加料');
      if (wanted.length > 12) throw new Error('加料太多了');
      wanted.forEach(function (w) {
        var a = byId[w && typeof w === 'object' ? w.id : w];
        if (!a || !isAddonItem_(a)) throw new Error('找不到這個加料，請重新整理頁面');
        if (seenA[a.id]) return;
        seenA[a.id] = 1;
        addons.push({ id: a.id, name: a.name, price: a.price || 0 });
      });
      addons.sort(function (x, y) { return pos[x.id] - pos[y.id]; });
    }
    var addSum = addons.reduce(function (t, a) { return t + a.price; }, 0);
    // 減價規格（例如「小 -10」）打錯時不能讓單價變負的
    var unit = Math.max(0, (it.price || 0) + add + addSum + (setDrink ? setDrink.add : 0));
    var key = it.id + '|' + option + '|' + note + '|' + sweet + '|' + ice + '|' + addons.map(function (a) { return a.id; }).join(',') +
      (setDrink ? '|' + setDrink.id + '|' + setDrink.size + '|' + setDrink.temp : '');
    if (merged[key]) {
      merged[key].qty += qty;
      merged[key].subtotal = merged[key].qty * merged[key].unitPrice;
    } else {
      merged[key] = {
        itemId: it.id, name: it.name, option: option, unitPrice: unit,
        qty: qty, note: note, subtotal: unit * qty, priceUnknown: it.price === null
      };
      if (sweet) merged[key].sweet = sweet;
      if (ice) merged[key].ice = ice;
      if (addons.length) merged[key].addons = addons;
      if (setDrink) merged[key].setDrink = setDrink;
      out.push(merged[key]);
    }
  });
  out.forEach(function (l) {
    if (l.qty > 50) throw new Error('「' + l.name + '」的份數太多了');
    amount += l.subtotal;
  });
  return { lines: out, amount: amount };
}

/**
 * 付款：
 *   paidAmount 管理員已確認收到的錢（Orders 的 paidAmount 欄）。
 *              舊資料沒有這欄：paid = TRUE 就當作收到當時的訂單金額。
 *   due        還要付多少 = 訂單金額 − 已確認收到的錢（加點時就是差額）
 *   refund     多付了多少（改少或取消訂單時），管理員要退
 * 付款狀態（payStatus）：
 *   confirmed 已確認收到的錢 ≥ 訂單金額（多付的看 refund）
 *   claimed   本人按了「我付了」，等管理員確認（claimedAt 有時間）
 *   unpaid    未付（可能已付一部分，看 paidAmount）
 */
function isTrue_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}
function hasPaidAmount_(o) {
  var r = o && o.paidAmount;
  return r !== undefined && r !== null && r !== '';
}
function paidAmountOf_(o) {
  if (!o) return 0;
  if (hasPaidAmount_(o)) return Math.max(0, Number(o.paidAmount) || 0);
  return isTrue_(o.paid) ? (Number(o.amount) || 0) : 0;
}
function payStatusOf_(o) {
  if (!o) return 'unpaid';
  if (hasPaidAmount_(o)) {
    var pa = paidAmountOf_(o);
    if (pa > 0 && pa >= (Number(o.amount) || 0)) return 'confirmed';
  } else if (isTrue_(o.paid)) {
    return 'confirmed';
  }
  if (Number(o.claimedAt) > 0) return 'claimed';
  return 'unpaid';
}
/** { paidAmount, due（還要付）, refund（要退） } */
function payBalance_(o) {
  var pa = paidAmountOf_(o), amt = Number(o && o.amount) || 0;
  return { paidAmount: pa, due: Math.max(0, amt - pa), refund: Math.max(0, pa - amt) };
}
/**
 * 訂單改了以後的付款欄位：已確認收到的錢保留（加點只要補差額）；
 * 金額沒變才保留「我付了」（金額變了，之前說付的是舊金額）。
 */
function carryPayment_(existing, newAmount) {
  var pa = existing ? paidAmountOf_(existing) : 0;
  var same = !!existing && (Number(existing.amount) || 0) === newAmount;
  return {
    paidAmount: pa,
    paid: pa > 0 && pa >= newAmount,
    claimedAt: same && Number(existing.claimedAt) > 0 ? Number(existing.claimedAt) : 0,
    confirmedAt: pa > 0 ? (Number(existing.confirmedAt) || 0) : 0
  };
}
/** 統計頁的付款總額。confirmedTotal + claimedTotal + noneTotal = 總金額；refundTotal 是要退的錢 */
function payTotals_(people) {
  var t = { confirmedTotal: 0, claimedTotal: 0, noneTotal: 0, refundTotal: 0, paidCount: 0, claimedCount: 0, noneCount: 0, refundCount: 0 };
  (people || []).forEach(function (p) {
    var b = payBalance_(p);
    t.confirmedTotal += Math.min(b.paidAmount, Number(p.amount) || 0);
    if (p.payStatus === 'confirmed') { if (p.amount > 0) t.paidCount++; }
    else if (p.payStatus === 'claimed') { t.claimedTotal += b.due; t.claimedCount++; }
    else { t.noneTotal += b.due; t.noneCount++; }
    if (b.refund > 0) { t.refundTotal += b.refund; t.refundCount++; }
  });
  return t;
}

var PAY_IMAGE_CHUNK = 45000;      // 試算表一格最多 50000 字，留一點空間
var PAY_IMAGE_MAX_CHUNKS = 3;     // 一張圖最多 135000 字（約 100KB）
var PAY_MAX_METHODS = 6;

/** 驗證收款圖片（data URL）。回傳整理過的字串；不合格丟錯誤 */
function validatePayImage_(dataUrl) {
  var s = String(dataUrl || '');
  var m = s.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+\/=]+)$/);
  if (!m) throw new Error('圖片格式不對，請選 JPG、PNG 或 WebP 圖片');
  if (s.length > PAY_IMAGE_CHUNK * PAY_IMAGE_MAX_CHUNKS) throw new Error('圖片太大了，請用小一點的圖（網頁會自動縮小，若還是太大請裁切成只剩 QR code）');
  return s;
}

/** 把長字串切成每段最多 n 字 */
function splitChunks_(s, n) {
  var out = [];
  for (var i = 0; i < s.length; i += n) out.push(s.slice(i, i + n));
  return out;
}

/** 整理收款方式（名稱、備註、LINE Pay 轉帳按鈕），不含圖片資料 */
/** 多行文字（收款備註、店家注意事項）：保留換行，每行去掉多餘空白，刪掉空行 */
function cleanNotes_(s, max) {
  return String(s === null || s === undefined ? '' : s).replace(/\r/g, '').split('\n').map(function (x) { return x.replace(/[ \t]+/g, ' ').trim(); })
    .filter(function (x) { return x; }).join('\n').slice(0, max || 300);
}

function cleanPayInput_(req) {
  var label = cleanText_(req && req.label, 20);
  if (!label) throw new Error('請填收款方式的名稱，例如「LINE Pay」');
  // 備註保留換行（銀行帳號常常分行寫）
  var note = cleanNotes_(req && req.note, 300);
  var out = { label: label, note: note };
  // LINE Pay 轉帳按鈕：舊版網頁不會送這兩個欄位，沒送就不放，存檔時保留原本的設定
  if (req && req.linePay !== undefined) {
    out.linePay = !!req.linePay;
    out.linePayName = out.linePay ? cleanText_(req.linePayName, 30) : '';
  }
  return out;
}

/**
 * 欠款總表：每個人還欠哪幾筆。due = 還沒確認收到（含 claimed 說付了、待確認的），refund = 多付了要退的。
 * menus 只要 menuId、store、cutoff、createdAt、status；已經付清的不列。欠最多的排前面，每個人的從舊到新。
 */
function computeDebts_(menus, orders, now) {
  var byMenu = {}, byUser = {}, people = [], t = { due: 0, claimed: 0, refund: 0 };
  (menus || []).forEach(function (m) { byMenu[m.menuId] = m; });
  (orders || []).slice().sort(function (a, b) { return (a.updatedAt || 0) - (b.updatedAt || 0); }).forEach(function (o) {
    var m = byMenu[o.menuId], b = payBalance_(o);
    if (!m || !(b.due || b.refund)) return;
    var p = byUser[o.userId], st = payStatusOf_(o), at = m.cutoff || m.createdAt;
    if (!p) { p = byUser[o.userId] = { userId: o.userId, name: '', due: 0, claimed: 0, refund: 0, items: [] }; people.push(p); }
    p.name = o.name; // 用最近一筆訂單上的名字
    var claimed = st === 'claimed' ? b.due : 0;
    p.due += b.due; p.claimed += claimed; p.refund += b.refund;
    t.due += b.due; t.claimed += claimed; t.refund += b.refund;
    p.items.push({ menuId: m.menuId, store: m.store, at: at, dateText: formatDate_(at), open: menuIsOpen_(m, now),
      amount: Number(o.amount) || 0, paidAmount: b.paidAmount, due: b.due, refund: b.refund, payStatus: st });
  });
  people.forEach(function (p) { p.items.sort(function (a, b) { return a.at - b.at; }); });
  people.sort(function (a, b) { return b.due - a.due || b.refund - a.refund; });
  return { people: people, due: t.due, claimed: t.claimed, refund: t.refund };
}
/** 催款名單：只寫名字、金額、筆數 */
function buildDebtText_(debts, now) {
  var t = '【午餐欠款】' + formatDate_(now || Date.now()), any = false;
  [['\n\n💸 還沒付款', false], ['\n\n🕓 已說付了、等我確認', true]].forEach(function (g) {
    var rows = [];
    debts.people.forEach(function (p) {
      var list = p.items.filter(function (x) { return x.due && (x.payStatus === 'claimed') === g[1]; });
      if (list.length) rows.push('\n・' + p.name + ' $' + list.reduce(function (s, x) { return s + x.due; }, 0) + '（' + list.length + ' 筆）');
    });
    if (rows.length) { any = true; t += g[0] + '（' + rows.length + ' 人）' + rows.join(''); }
  });
  return any ? t : t + '\n🎉 大家都付清了，謝謝！';
}

/** 給「還沒付款」名單用的分享文字（只列管理員還沒確認的人） */
function buildUnpaidText_(menu, summary) {
  var none = summary.people.filter(function (p) { return p.payStatus === 'unpaid'; });
  var claimed = summary.people.filter(function (p) { return p.payStatus === 'claimed'; });
  var t = '【' + (menu.store || '訂餐') + '】' + formatDate_(menu.cutoff || Date.now()) + ' 付款提醒';
  var refund = summary.people.filter(function (p) { return payBalance_(p).refund > 0; });
  // 已付一部分（加點）的人，只列要補的差額
  function owe(p) {
    var b = payBalance_(p);
    return '\n・' + p.name + ' $' + b.due + (b.paidAmount > 0 ? '（已付 $' + b.paidAmount + '，補差額）' : '');
  }
  if (!none.length && !claimed.length) t += '\n🎉 大家都付清了，謝謝！';
  if (none.length) {
    t += '\n\n💸 還沒付款（' + none.length + ' 人）';
    none.forEach(function (p) { t += owe(p); });
  }
  if (claimed.length) {
    t += '\n\n🕓 已說付了、等我確認（' + claimed.length + ' 人）';
    claimed.forEach(function (p) { t += owe(p); });
  }
  if (refund.length) {
    t += '\n\n↩️ 多付了、我會退款（' + refund.length + ' 人）';
    refund.forEach(function (p) { t += '\n・' + p.name + ' 退 $' + payBalance_(p).refund; });
  }
  return t;
}

/** 一行訂單的名稱：品名（規格） 甜度 冰塊，例如「珍珠奶茶（大） 半糖 少冰」 */
function lineLabel_(l) {
  var a = addonText_(l), sd = setDrinkText_(l.setDrink);
  return l.name + (l.option ? '（' + l.option + '）' : '') + (l.sweet ? ' ' + l.sweet : '') + (l.ice ? ' ' + l.ice : '') + (a ? ' ' + a : '') + (sd ? ' ' + sd : '');
}

/** 飲料客製（甜度、冰塊）的文字，例如「半糖 少冰」 */
function drinkText_(l) {
  return [l && l.sweet, l && l.ice].filter(function (x) { return x; }).join(' ');
}

/**
 * 統計：每個品項的份數（相同備註合併）、每個人的明細與金額、總金額。
 * orders: [{userId, name, lines, amount, paid, updatedAt}]
 */
function computeSummary_(menuItems, orders) {
  var idx = {};
  (menuItems || []).forEach(function (it, i) { idx[it.id] = i; });
  var groups = {}, list = [], people = [];
  var grand = 0, qtyAll = 0, unknown = false;
  (orders || []).slice().sort(function (a, b) { return (a.updatedAt || 0) - (b.updatedAt || 0); })
    .forEach(function (o) {
      var amt = 0;
      (o.lines || []).forEach(function (l) {
        var key = l.itemId + '|' + (l.option || '') + '|' + (l.sweet || '') + '|' + (l.ice || '') + '|' +
          ((l.addons || []).map(function (a) { return a.id; }).join(',')) +
          (l.setDrink ? '|' + l.setDrink.id + '|' + (l.setDrink.size || '') + '|' + (l.setDrink.temp || '') + '|' + l.setDrink.name : '');
        var g = groups[key];
        if (!g) {
          g = groups[key] = {
            itemId: l.itemId, name: l.name, option: l.option || '', label: lineLabel_(l),
            unitPrice: l.unitPrice, qty: 0, subtotal: 0, notes: [],
            _n: {}, _order: idx.hasOwnProperty(l.itemId) ? idx[l.itemId] : 9999
          };
          list.push(g);
        }
        g.qty += l.qty;
        g.subtotal += l.subtotal;
        var nk = cleanText_(l.note);
        var ng = g._n[nk];
        if (!ng) { ng = g._n[nk] = { note: nk, qty: 0, people: [] }; g.notes.push(ng); }
        ng.qty += l.qty;
        if (ng.people.indexOf(o.name) < 0) ng.people.push(o.name);
        amt += l.subtotal;
        qtyAll += l.qty;
        if (l.priceUnknown) unknown = true;
      });
      var ps = payStatusOf_(o);
      // 舊資料（沒有 paidAmount）已確認 = 收到整筆金額
      var b = payBalance_({ amount: amt, paidAmount: hasPaidAmount_(o) ? paidAmountOf_(o) : (isTrue_(o.paid) ? amt : 0) });
      people.push({
        userId: o.userId, name: o.name, lines: o.lines || [], amount: amt, paid: ps === 'confirmed', payStatus: ps,
        paidAmount: b.paidAmount, due: b.due, refund: b.refund,
        claimedAt: Number(o.claimedAt) || 0, confirmedAt: Number(o.confirmedAt) || 0, updatedAt: o.updatedAt || 0
      });
      grand += amt;
    });
  list.sort(function (a, b) {
    if (a._order !== b._order) return a._order - b._order;
    return a.label < b.label ? -1 : (a.label > b.label ? 1 : 0);
  });
  list.forEach(function (g) {
    delete g._n; delete g._order;
    g.notes.sort(function (a, b) {
      if (a.note === '') return -1;
      if (b.note === '') return 1;
      return b.qty - a.qty;
    });
    var plain = g.notes.filter(function (n) { return n.note === ''; })[0];
    g.plainQty = plain ? plain.qty : 0;
  });
  // 付款三種狀態：已確認 / 自稱已付（待確認）/ 未付。unpaidTotal = 還沒確認收到的總額（含自稱已付）
  var pt = payTotals_(people);
  return {
    items: list, people: people, grandTotal: grand, totalQty: qtyAll,
    // 取消訂單但付過錢的人（要退款）會留在 people 裡，不算點餐人數
    personCount: people.filter(function (p) { return p.lines.length; }).length,
    paidTotal: pt.confirmedTotal, unpaidTotal: grand - pt.confirmedTotal, paidCount: pt.paidCount,
    confirmedTotal: pt.confirmedTotal, claimedTotal: pt.claimedTotal, noneTotal: pt.noneTotal,
    claimedCount: pt.claimedCount, noneCount: pt.noneCount, refundTotal: pt.refundTotal, refundCount: pt.refundCount,
    hasUnknownPrice: unknown
  };
}

/** 打電話／傳給店家用的文字 */
function buildCallText_(menu, summary) {
  var lines = [];
  lines.push('【' + (menu.store || '訂餐') + '】' + formatDate_(menu.cutoff || Date.now()) + ' 訂餐');
  if (!summary.items.length) {
    lines.push('（目前沒有人點餐）');
    return lines.join('\n');
  }
  summary.items.forEach(function (g) {
    var s = '・' + g.label + ' ×' + g.qty;
    var noted = g.notes.filter(function (n) { return n.note; });
    if (noted.length) {
      s += '（' + noted.map(function (n) { return n.note + ' ×' + n.qty; }).join('、') + '）';
    }
    lines.push(s);
  });
  lines.push('共 ' + summary.totalQty + ' 份，總金額 $' + summary.grandTotal);
  if (summary.hasUnknownPrice) lines.push('（有品項沒有標價，金額僅供參考）');
  return lines.join('\n');
}

/** 管理員在群組輸入「統計」時回覆的文字 */
function buildStatsText_(menu, summary, isOpen) {
  var t = buildCallText_(menu, summary);
  t += '\n\n📋 每人明細（' + summary.personCount + ' 人，已確認 ' + summary.paidCount + ' 人' + (summary.claimedCount ? '，自稱已付 ' + summary.claimedCount + ' 人' : '') + '）';
  summary.people.forEach(function (p) {
    var b = payBalance_(p);
    t += '\n' + (p.payStatus === 'confirmed' ? '✅ ' : (p.payStatus === 'claimed' ? '🟡 ' : '⬜ ')) + p.name + ' $' + p.amount +
      (b.paidAmount > 0 && b.due > 0 ? '（已付 $' + b.paidAmount + '，差 $' + b.due + '）' : '') +
      (b.refund > 0 ? '（要退 $' + b.refund + '）' : '') + '：' +
      (p.lines.length ? p.lines.map(function (l) { return lineLabel_(l) + '×' + l.qty + (l.note ? '(' + l.note + ')' : ''); }).join('、') : '（已取消訂單）');
  });
  t += '\n\n狀態：' + (isOpen ? '開放點餐中，' + formatTime_(menu.cutoff) + ' 截止' : '已截止');
  if (t.length > 4900) t = t.slice(0, 4900) + '\n…（太長了，請到管理頁查看）';
  return t;
}

/** "2026-12-09T10:30" 或 "2026-12-09 10:30"（台灣時間）→ 毫秒時間戳 */
function parseCutoff_(s) {
  var m = String(s || '').match(/^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})/);
  if (!m) throw new Error('截止時間格式錯誤');
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - LUNCH_TZ_OFFSET_MIN * 60000;
}

function twParts_(ms) {
  var d = new Date(Number(ms) + LUNCH_TZ_OFFSET_MIN * 60000);
  return { y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), wd: d.getUTCDay() };
}
function pad2_(n) { return (n < 10 ? '0' : '') + n; }
function formatTime_(ms) { var p = twParts_(ms); return p.mo + '/' + p.d + ' ' + pad2_(p.h) + ':' + pad2_(p.mi); }
function formatDate_(ms) { var p = twParts_(ms); return p.mo + '/' + p.d + '（' + '日一二三四五六'.charAt(p.wd) + '）'; }
/** 給 <input type="datetime-local"> 用的字串 */
function toLocalInput_(ms) { var p = twParts_(ms); return p.y + '-' + pad2_(p.mo) + '-' + pad2_(p.d) + 'T' + pad2_(p.h) + ':' + pad2_(p.mi); }

function menuIsOpen_(menu, now) {
  return !!menu && menu.status === 'open' && (now || Date.now()) < Number(menu.cutoff);
}

/**
 * 點餐頁要列出的菜單（可以同時開好幾份，例如便當＋飲料）：
 * - 開放中的菜單全部列出（先發布的排前面）
 * - 已截止但截止不到 18 小時的也列出（還要看自己的訂單、付款）
 * - 都沒有的話，列出最新的一份（跟舊版一樣）
 * - wantId（分享連結指定的菜單）一定會列出
 * 最多 8 份。
 */
var ACTIVE_RECENT_MS_ = 18 * 3600 * 1000;
function activeMenus_(menus, now, wantId) {
  now = now || Date.now();
  var all = (menus || []).slice().sort(function (a, b) { return b.createdAt - a.createdAt; });
  var act = all.filter(function (m) { return menuIsOpen_(m, now) || Number(m.cutoff) > now - ACTIVE_RECENT_MS_; });
  if (!act.length && all.length) act = [all[0]];
  var open = act.filter(function (m) { return menuIsOpen_(m, now); }).sort(function (a, b) { return a.createdAt - b.createdAt; });
  var closed = act.filter(function (m) { return !menuIsOpen_(m, now); });
  var out = open.concat(closed).slice(0, 8);
  if (wantId && !out.some(function (m) { return m.menuId === String(wantId); })) {
    var w = all.filter(function (m) { return m.menuId === String(wantId); })[0];
    if (w) out.push(w);
  }
  return out;
}

/** 從 start 開始，找出成對的最外層 JSON（物件或陣列），會忽略字串裡的括號。沒有結尾就回傳空字串 */
function balancedFrom_(t, start) {
  var open = t[start], close = open === '{' ? '}' : ']', depth = 0, inStr = false, esc = false;
  for (var j = start; j < t.length; j++) {
    var c = t[j];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') { inStr = true; continue; }
    if (c === open) depth++;
    else if (c === close) {
      depth--;
      if (depth === 0) return t.slice(start, j + 1);
    }
  }
  return '';
}

/** 找出文字裡所有完整的 JSON 物件／陣列（由前到後） */
function findJsonCandidates_(t) {
  var out = [];
  for (var i = 0; i < t.length && out.length < 20; i++) {
    if (t[i] !== '{' && t[i] !== '[') continue;
    var piece = balancedFrom_(t, i);
    if (!piece) continue;
    try {
      var v = JSON.parse(piece);
      if (v && typeof v === 'object') out.push(v);
      i += piece.length - 1; // 跳過這個 JSON 的內容
    } catch (e) {}
  }
  return out;
}

function isMenuShape_(d) {
  return !!d && typeof d === 'object' && (Array.isArray(d) || Array.isArray(d.items));
}

function snippet_(t, n) {
  t = String(t || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

/**
 * 解析 Gemini 回傳的 JSON 文字。容忍：``` 包裝、前後有說明文字、最外層是陣列。
 * 失敗時丟出錯誤，錯誤訊息會附一小段原始回傳，方便除錯。
 */
function parseGeminiJson_(text) {
  var raw = String(text || '');
  var t = raw.trim()
    .replace(/^```(?:json|javascript|js)?\s*/i, '')
    .replace(/```\s*$/, '')
    .trim();
  var data = null, err = null;
  try { data = JSON.parse(t); } catch (e) { err = e; }
  if (!isMenuShape_(data)) {
    var fixed = t.replace(/,\s*([}\]])/g, '$1'); // 常見小問題：結尾多逗號
    var cands = findJsonCandidates_(fixed);
    for (var k = 0; k < cands.length; k++) {
      if (isMenuShape_(cands[k])) { data = cands[k]; break; }
    }
  }
  if (!isMenuShape_(data)) {
    var e = new Error('AI 回傳的格式看不懂，請再試一次，或改成手動輸入品項' + (raw.trim() ? '（AI 回傳片段：「' + snippet_(raw, 80) + '」）' : ''));
    e.parseFailed = true;
    throw e;
  }
  if (Array.isArray(data)) data = { items: data };
  return {
    store: cleanText_(data.store, 40),
    phone: cleanText_(data.phone, 30),
    notes: cleanNotes_(data.notes, 300),
    items: normalizeItems_(data.items)
  };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    cleanText_: cleanText_, cleanNotes_: cleanNotes_, toPrice_: toPrice_, parseOptionsText_: parseOptionsText_, optionsToText_: optionsToText_,
    normalizeItems_: normalizeItems_, sanitizeLines_: sanitizeLines_, computeSummary_: computeSummary_,
    buildCallText_: buildCallText_, buildStatsText_: buildStatsText_, parseCutoff_: parseCutoff_,
    formatTime_: formatTime_, formatDate_: formatDate_, toLocalInput_: toLocalInput_, menuIsOpen_: menuIsOpen_,
    drinkTemps_: drinkTemps_, cleanTemps_: cleanTemps_, drinkIceChoices_: drinkIceChoices_, cleanSetDrink_: cleanSetDrink_,
    setDrinkToText_: setDrinkToText_, parseSetDrinkText_: parseSetDrinkText_, menuDrinks_: menuDrinks_, setDrinkItem_: setDrinkItem_,
    setDrinkBase_: setDrinkBase_, resolveSetDrink_: resolveSetDrink_, setDrinkText_: setDrinkText_,
    payStatusOf_: payStatusOf_, paidAmountOf_: paidAmountOf_, payBalance_: payBalance_, carryPayment_: carryPayment_, payTotals_: payTotals_, validatePayImage_: validatePayImage_, splitChunks_: splitChunks_, cleanPayInput_: cleanPayInput_,
    buildUnpaidText_: buildUnpaidText_, computeDebts_: computeDebts_, buildDebtText_: buildDebtText_,
    parseGeminiJson_: parseGeminiJson_, lineLabel_: lineLabel_, defaultOption_: defaultOption_, hasStandardOption_: hasStandardOption_,
    isDrinkItem_: isDrinkItem_, guessDrink_: guessDrink_, drinkText_: drinkText_, DRINK_SWEET_: DRINK_SWEET_, DRINK_ICE_: DRINK_ICE_,
    resolveOption_: resolveOption_, findJsonCandidates_: findJsonCandidates_,
    isAddonItem_: isAddonItem_, guessAddon_: guessAddon_, menuAddons_: menuAddons_, addonAppliesTo_: addonAppliesTo_, addonText_: addonText_,
    activeMenus_: activeMenus_
  };
}
