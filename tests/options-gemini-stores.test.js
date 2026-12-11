const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend, loadCore } = require('./load');
const C = loadCore();

/* ---------- Bug 1：規格 ---------- */
const menu = C.normalizeItems_([
  { name: '特選牛雙寶', price: 178, options: [{ name: '麵', add: 0 }, { name: '粄條', add: 0 }, { name: '手工麵疙瘩', add: 10 }] },
  { name: '雞腿飯', price: 110, options: [{ name: '大', add: 10 }] }, // 只有加價規格 → 保留「標準」
  { name: '排骨飯', price: 100 },
  { name: '錯序', price: 50, options: [{ name: '大', add: 20 }, { name: '小', add: 0 }] }
]);

test('規格：欄位式規格沒有「標準」、預設第一個；只有加價規格才保留標準', () => {
  const [niu, chicken, pork, wrong] = menu;
  assert.strictEqual(C.hasStandardOption_(niu), false);
  assert.strictEqual(C.defaultOption_(niu), '麵');
  assert.strictEqual(C.hasStandardOption_(chicken), true);
  assert.strictEqual(C.defaultOption_(chicken), '');
  assert.strictEqual(C.defaultOption_(pork), '');
  // 加價的規格排到後面，第一個一定是基本款
  assert.deepStrictEqual(wrong.options.map(o => o.name), ['小', '大']);
  assert.strictEqual(C.defaultOption_(wrong), '小');
});

test('規格：後端驗證與舊訂單（沒選規格）的處理', () => {
  // 欄位式：沒選 → 第一個規格（麵，+0），價格不變
  let r = C.sanitizeLines_([{ itemId: 'i1', qty: 1 }], menu);
  assert.strictEqual(r.lines[0].option, '麵');
  assert.strictEqual(r.amount, 178);
  // 舊畫面傳來的「標準」 → 第一個規格
  r = C.sanitizeLines_([{ itemId: 'i1', option: '標準', qty: 1 }], menu);
  assert.strictEqual(r.lines[0].option, '麵');
  r = C.sanitizeLines_([{ itemId: 'i1', option: '手工麵疙瘩', qty: 2 }], menu);
  assert.strictEqual(r.amount, 376);
  // 只有加價規格：沒選 = 標準款，沿用基本價格
  r = C.sanitizeLines_([{ itemId: 'i2', qty: 1 }], menu);
  assert.strictEqual(r.lines[0].option, '');
  assert.strictEqual(r.amount, 110);
  // 沒選 與 選了第一個規格 會合併成同一行
  r = C.sanitizeLines_([{ itemId: 'i1', qty: 1 }, { itemId: 'i1', option: '麵', qty: 1 }], menu);
  assert.strictEqual(r.lines.length, 1);
  assert.strictEqual(r.lines[0].qty, 2);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', option: '米粉', qty: 1 }], menu), /沒有「米粉」/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i3', option: '大', qty: 1 }], menu), /沒有「大」/);
});

/* ---------- Bug 2：Gemini 回傳解析 ---------- */
test('解析：``` 包裝、前後說明文字、結尾多逗號、陣列', () => {
  assert.strictEqual(C.parseGeminiJson_('```json\n{"items":[{"name":"A","price":1}]}\n```').items[0].name, 'A');
  const prose = '好的，以下是辨識結果：\n```json\n{"store":"咖哩屋","items":[{"name":"雞肉咖哩 {辣}","price":120}]}\n```\n希望有幫助！';
  const r = C.parseGeminiJson_(prose);
  assert.strictEqual(r.store, '咖哩屋');
  assert.strictEqual(r.items[0].name, '雞肉咖哩 {辣}');
  assert.strictEqual(C.parseGeminiJson_('{"items":[{"name":"A","price":1},]}').items.length, 1);
  assert.strictEqual(C.parseGeminiJson_('[{"name":"B","price":2}]').items[0].name, 'B');
});

test('解析：截斷或看不懂時，錯誤訊息附短片段', () => {
  assert.throws(() => C.parseGeminiJson_('{"items":[{"name":"咖哩豬排飯","price":1'), e => /格式看不懂/.test(e.message) && /咖哩豬排飯/.test(e.message) && e.parseFailed);
  assert.throws(() => C.parseGeminiJson_('抱歉，我看不清楚這張照片'), e => /格式看不懂/.test(e.message) && e.message.length < 160);
});

/* ---------- 後端 Gemini 呼叫 ---------- */
const LOGIN_CH = '2001234567';
function geminiResp(text, finishReason) {
  return [200, { candidates: [{ content: { parts: [{ text: '（思考摘要）', thought: true }, { text }] }, finishReason: finishReason || 'STOP' }] }];
}
function setup(geminiHandler, extraProps) {
  const props = Object.assign({
    LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'botToken', GEMINI_API_KEY: 'gkey',
    ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'k', GEMINI_MODEL: 'gemini-flash-latest'
  }, extraProps || {});
  const gas = makeGas({
    props,
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) {
        const t = opts.headers.Authorization.replace('Bearer ', '');
        return [200, t === 'tokAdmin' ? { userId: 'Uadmin', displayName: '柏全' } : { userId: 'Ua', displayName: '小美' }];
      }
      if (url.includes('generativelanguage.googleapis.com')) return geminiHandler(JSON.parse(opts.payload), url);
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const api = (token, action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: token }, data || {})) }, parameter: {} }).content);
  const geminiCalls = () => gas.fetchLog.filter(f => f.url.includes('generativelanguage'));
  return { gas, api, geminiCalls, props };
}
const GOOD = '{"store":"咖哩屋","items":[{"name":"咖哩豬排飯","price":130},{"name":"特選牛雙寶","price":178,"options":[{"name":"麵","add":0},{"name":"粄條","add":0},{"name":"手工麵疙瘩","add":10}]}]}';

test('Gemini 請求：JSON 模式＋schema、maxOutputTokens 16384、flash-latest 不送 MINIMAL 改 LOW', () => {
  const { api, geminiCalls } = setup(() => geminiResp(GOOD));
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.result.items.length, 2);
  const p = geminiCalls()[0].payload;
  assert.strictEqual(p.generationConfig.responseMimeType, 'application/json');
  assert.ok(p.generationConfig.responseSchema.properties.items);
  assert.strictEqual(p.generationConfig.maxOutputTokens, 16384); // 預設從 32768 降到 16384
  assert.deepStrictEqual(p.generationConfig.thinkingConfig, { thinkingLevel: 'LOW' });
  assert.match(p.contents[0].parts[0].text, /欄位式規格/);
  assert.match(geminiCalls()[0].url, /gemini-flash-latest:generateContent/);
});

test('Gemini：成功就不重試', () => {
  const { api, geminiCalls } = setup(() => geminiResp('這是結果：\n```json\n' + GOOD + '\n```'));
  assert.ok(api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' }).ok);
  assert.strictEqual(geminiCalls().length, 1);
});

test('Gemini：格式看不懂 → 自動重試一次，第二次成功', () => {
  let n = 0;
  const { api, geminiCalls } = setup(() => (++n === 1 ? geminiResp('抱歉我無法辨識') : geminiResp(GOOD)));
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(geminiCalls().length, 2);
});

test('Gemini：兩次都看不懂 → 錯誤附片段，不會一直重試', () => {
  const { api, geminiCalls } = setup(() => geminiResp('抱歉我無法辨識這張圖片'));
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /格式看不懂/);
  assert.match(r.error, /抱歉我無法辨識/);
  assert.strictEqual(geminiCalls().length, 2);
});

test('Gemini：MAX_TOKENS 截斷 → 專屬錯誤，不重試', () => {
  const { api, geminiCalls } = setup(() => geminiResp('{"items":[{"name":"咖哩豬排飯","pr', 'MAX_TOKENS'));
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.match(r.error, /被截斷/);
  assert.strictEqual(geminiCalls().length, 1);
});

test('Gemini：thinking 被拒 → 拿掉 thinking 重試', () => {
  let n = 0;
  const { api, geminiCalls } = setup(() => {
    n++;
    if (n === 1) return [400, { error: { message: 'Thinking level MINIMAL is not supported for this model.' } }];
    if (n === 2) return [400, { error: { message: 'thinking_config is not supported' } }];
    return geminiResp(GOOD);
  });
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  const calls = geminiCalls().map(c => c.payload.generationConfig.thinkingConfig);
  // 預設模型 gemini-flash-latest 已知不支援 MINIMAL，一開始就送 LOW
  assert.deepStrictEqual(calls[0], { thinkingLevel: 'LOW' });
  assert.strictEqual(calls[1], undefined);
});

test('Gemini：GEMINI_THINKING_LEVEL=OFF 不送 thinkingConfig；GEMINI_RETRY=off 不重試', () => {
  const { api, geminiCalls } = setup(() => geminiResp('亂碼'), { GEMINI_THINKING_LEVEL: 'OFF', GEMINI_RETRY: 'off' });
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(r.ok, false);
  assert.strictEqual(geminiCalls().length, 1);
  assert.strictEqual(geminiCalls()[0].payload.generationConfig.thinkingConfig, undefined);
});

test('Gemini：404 → 提示檢查 GEMINI_MODEL', () => {
  const { api } = setup(() => [404, { error: { message: 'not found' } }]);
  assert.match(api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' }).error, /GEMINI_MODEL/);
});

/* ---------- 常用店家 ---------- */
test('常用店家：只有管理員可以用；Stores 工作表自動建立', () => {
  const { api, gas } = setup(() => geminiResp(GOOD));
  for (const a of ['listStores', 'saveStore', 'deleteStore']) assert.match(api('tokA', a, { name: 'x', items: [{ name: 'a' }] }).error, /只有管理員/);
  assert.strictEqual(gas.sheets.Stores, undefined);
  const r = api('tokAdmin', 'saveStore', { name: '好味便當', phone: '02-1', items: [{ name: '雞腿飯', price: 110 }] });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.created, true);
  assert.ok(gas.sheets.Stores, '第一次儲存時自動建立 Stores');
  assert.deepStrictEqual(gas.sheets.Stores.data[0], ['storeId', 'name', 'phone', 'itemsJson', 'createdAt', 'updatedAt', 'notes']);
  assert.ok(r.store.updatedText);
});

test('常用店家：同名更新、編輯、合併、刪除；發布是複製品項', () => {
  const { api } = setup(() => geminiResp(GOOD));
  const a = api('tokAdmin', 'saveStore', { name: '好味便當', phone: '02-1', items: [{ name: '雞腿飯', price: 110 }, { name: '排骨飯', price: 100 }] });
  const id = a.store.storeId;
  // 同名（沒給 id）→ 更新，不新增
  const b = api('tokAdmin', 'saveStore', { name: ' 好味便當 ', items: [{ name: '雞腿飯', price: 120 }], keepPhoneIfEmpty: true });
  assert.strictEqual(b.created, false);
  assert.strictEqual(b.store.storeId, id);
  assert.strictEqual(b.store.phone, '02-1', '沒給電話時保留原電話');
  assert.strictEqual(api('tokAdmin', 'listStores').stores.length, 1);

  // 從常用店家發布今天的菜單
  const future = new Date(Date.now() + 8 * 3600e3 + 60 * 60000).toISOString().slice(0, 16);
  const pub = api('tokAdmin', 'publishMenu', { store: b.store.name, phone: b.store.phone, cutoff: future, items: b.store.items });
  assert.ok(pub.ok, pub.error);
  api('tokA', 'saveOrder', { menuId: pub.menu.menuId, lines: [{ itemId: 'i1', qty: 1 }] });

  // 合併：同名品項更新價格，新品項加後面
  const m = api('tokAdmin', 'saveStore', { storeId: id, name: '好味便當', items: [{ name: '雞腿飯', price: 130 }, { name: '滷蛋', price: 15 }], mode: 'merge' });
  assert.deepStrictEqual(m.store.items.map(i => i.name + ':' + i.price), ['雞腿飯:130', '滷蛋:15']);

  // 已發布的菜單保留舊價格
  const s = api('tokAdmin', 'getSummary', { menuId: pub.menu.menuId });
  assert.strictEqual(s.menu.items[0].price, 120);
  assert.strictEqual(s.summary.grandTotal, 120);

  // 改名撞名
  api('tokAdmin', 'saveStore', { name: '別家', items: [{ name: 'x', price: 1 }] });
  assert.match(api('tokAdmin', 'saveStore', { storeId: id, name: '別家', items: [{ name: 'x' }] }).error, /已經有一家/);

  // 刪除
  assert.ok(api('tokAdmin', 'deleteStore', { storeId: id }).ok);
  assert.deepStrictEqual(api('tokAdmin', 'listStores').stores.map(x => x.name), ['別家']);
  assert.match(api('tokAdmin', 'deleteStore', { storeId: id }).error, /找不到/);
  // 刪除店家不影響已發布菜單
  assert.strictEqual(api('tokAdmin', 'getSummary', { menuId: pub.menu.menuId }).summary.grandTotal, 120);
});
