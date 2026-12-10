// 同時開好幾份菜單、飲料加料
const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend, loadCore } = require('./load');
const C = loadCore();

const DRINK_MENU = C.normalizeItems_([
  { name: '珍珠奶茶', price: 55, category: '奶茶' },
  { name: '四季春青茶', price: 35, category: '茶飲' },
  { name: '蛋餅', price: 30, category: '點心' },
  { name: '草仔粿', price: 15, category: '加料' },
  { name: '蘆薈', price: 10, category: '加料' },
  { name: '嫩仙草', price: 10, category: '加料' }
]);

/* ---------- 加料：判斷 ---------- */
test('加料判斷：分類是 加料／配料／加購 就算加料；明確標記優先', () => {
  assert.ok(C.isAddonItem_({ name: '珍珠', category: '加料' }));
  assert.ok(C.isAddonItem_({ name: '椰果', category: '配料' }));
  assert.ok(C.isAddonItem_({ name: '布丁', category: '加購' }));
  assert.ok(C.isAddonItem_({ name: '珍珠', category: '加' }));
  assert.ok(!C.isAddonItem_({ name: '珍珠奶茶', category: '奶茶' }));
  assert.ok(!C.isAddonItem_({ name: '加蛋', category: '' }), '沒有分類就不猜');
  assert.ok(!C.isAddonItem_({ name: '珍珠', category: '加料', isAddon: false }));
  assert.ok(C.isAddonItem_({ name: '珍珠', category: '', isAddon: true }));
  const n = C.normalizeItems_([{ name: 'a', isAddon: true }, { name: 'b', isAddon: 'false' }, { name: 'c' }]);
  assert.strictEqual(n[0].isAddon, true);
  assert.strictEqual(n[1].isAddon, false);
  assert.ok(!('isAddon' in n[2]), '沒設定就不存（舊資料用分類判斷）');
});

test('加料只加在飲料上；菜單沒有飲料（例如豆花）就每個品項都能加', () => {
  const byName = (items, n) => items.find(i => i.name === n);
  assert.ok(C.addonAppliesTo_(byName(DRINK_MENU, '珍珠奶茶'), DRINK_MENU));
  assert.ok(!C.addonAppliesTo_(byName(DRINK_MENU, '蛋餅'), DRINK_MENU));
  assert.ok(!C.addonAppliesTo_(byName(DRINK_MENU, '蘆薈'), DRINK_MENU), '加料本身不能再加料');
  const douhua = C.normalizeItems_([{ name: '豆花', price: 40, category: '豆花' }, { name: '豆花冰', price: 50, category: '冰品甜湯' }, { name: '花生', price: 10, category: '配料' }]);
  // 「冰品」分類會被當成飲料，所以這裡明確標成不是飲料
  douhua[1].isDrink = false;
  assert.ok(C.addonAppliesTo_(douhua[0], douhua));
  assert.ok(C.addonAppliesTo_(douhua[1], douhua));
  const noAddon = C.normalizeItems_([{ name: '紅茶', price: 30 }]);
  assert.ok(!C.addonAppliesTo_(noAddon[0], noAddon));
  assert.deepStrictEqual(C.menuAddons_(DRINK_MENU).map(a => a.name + a.price), ['草仔粿15', '蘆薈10', '嫩仙草10']);
});

/* ---------- 加料：訂單 ---------- */
test('訂單：加料加在那一杯的價格上；同樣的加料合併，不同加料分開', () => {
  const r = C.sanitizeLines_([
    { itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i6', 'i5'] },
    { itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i5', 'i6', 'i5'] },
    { itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i4'] },
    { itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰' }
  ], DRINK_MENU);
  assert.strictEqual(r.lines.length, 3);
  assert.deepStrictEqual(r.lines[0].addons.map(a => a.name), ['蘆薈', '嫩仙草'], '依菜單順序、去重複');
  assert.strictEqual(r.lines[0].qty, 2);
  assert.strictEqual(r.lines[0].unitPrice, 75);
  assert.strictEqual(r.lines[1].unitPrice, 70);
  assert.strictEqual(r.lines[2].unitPrice, 55);
  assert.ok(!('addons' in r.lines[2]));
  assert.strictEqual(r.amount, 75 * 2 + 70 + 55);
  assert.strictEqual(C.lineLabel_(r.lines[0]), '珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草');
});

test('訂單：擋掉亂加的加料', () => {
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i3', qty: 1, addons: ['i5'] }], DRINK_MENU), /不能加料/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', qty: 1, addons: ['i2'] }], DRINK_MENU), /找不到這個加料/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', qty: 1, addons: ['i99'] }], DRINK_MENU), /找不到這個加料/);
  // 前端傳物件、價格亂寫也沒用，用菜單價格
  const r = C.sanitizeLines_([{ itemId: 'i1', qty: 1, addons: [{ id: 'i5', price: 0 }] }], DRINK_MENU);
  assert.strictEqual(r.amount, 65);
});

test('統計：不同加料分開統計，打電話文字與每人明細有加料', () => {
  const mk = (lines) => C.sanitizeLines_(lines, DRINK_MENU);
  const a = mk([{ itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i5', 'i6'] }]);
  const b = mk([{ itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i5', 'i6'] }, { itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰' }]);
  const s = C.computeSummary_(DRINK_MENU, [
    { userId: 'U1', name: '小美', lines: a.lines, amount: a.amount, updatedAt: 1 },
    { userId: 'U2', name: '阿明', lines: b.lines, amount: b.amount, updatedAt: 2 }
  ]);
  assert.strictEqual(s.items.length, 2);
  const g = s.items.find(x => /加 蘆薈/.test(x.label));
  assert.strictEqual(g.qty, 2);
  assert.strictEqual(g.subtotal, 150);
  assert.strictEqual(s.grandTotal, 75 + 75 + 55);
  const call = C.buildCallText_({ store: '茶湯會', cutoff: Date.now() }, s);
  assert.match(call, /珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草 ×2/);
  assert.match(call, /珍珠奶茶 半糖 少冰 ×1/);
  const stats = C.buildStatsText_({ store: '茶湯會', cutoff: Date.now() }, s, true);
  assert.match(stats, /阿明 \$130：珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草×1/);
});

/* ---------- 同時開好幾份菜單 ---------- */
test('activeMenus_：開放中的全部列出（先發布的在前），最近截止的也列出，太舊的不列', () => {
  const now = Date.now();
  const m = (id, created, cutoffMin, status) => ({ menuId: id, createdAt: now + created * 60000, cutoff: now + cutoffMin * 60000, status: status || 'open' });
  const menus = [m('old', -3000, -2000), m('bento', -60, 30), m('drink', -30, 90), m('closedToday', -200, -100, 'closed')];
  assert.deepStrictEqual(C.activeMenus_(menus, now).map(x => x.menuId), ['bento', 'drink', 'closedToday']);
  assert.deepStrictEqual(C.activeMenus_([m('old', -3000, -2000), m('older', -5000, -4000)], now).map(x => x.menuId), ['old'], '都很舊 → 只列最新一份（舊版行為）');
  assert.deepStrictEqual(C.activeMenus_(menus, now, 'old').map(x => x.menuId), ['bento', 'drink', 'closedToday', 'old'], '分享連結指定的舊菜單也列出');
  assert.deepStrictEqual(C.activeMenus_([], now), []);
});

/* ---------- 後端 ---------- */
const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '柏全' }, tokA: { userId: 'Ua', displayName: '小美' } };
function setup(geminiText) {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'botToken', GEMINI_API_KEY: 'gkey', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'wk' },
    fetchHandler(url, opts) {
      let m;
      if ((m = url.match(/verify\?access_token=(.+)$/))) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      if (url.endsWith('/message/reply') || url.endsWith('/message/push')) return [200, {}];
      if (url.includes('generativelanguage')) return [200, { candidates: [{ content: { parts: [{ text: geminiText } ] }, finishReason: 'STOP' }] }];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const call = (body, q) => ctx.doPost({ postData: { contents: JSON.stringify(body) }, parameter: q || {} });
  const api = (tok, action, data) => JSON.parse(call(Object.assign({ action, accessToken: tok }, data || {})).content);
  const send = (text, userId) => call({ events: [{ type: 'message', replyToken: 'rt', source: { type: 'group', groupId: 'Cg', userId }, message: { type: 'text', text } }] }, { key: 'wk' });
  const lastReply = () => gas.fetchLog.filter(f => f.url.endsWith('/reply')).pop().payload;
  return { gas, ctx, api, send, lastReply };
}
const future = (min) => new Date(Date.now() + 8 * 3600e3 + min * 60000).toISOString().slice(0, 16);

test('後端：發布第二份菜單不會蓋掉第一份；點餐、付款、統計、結單都分開', () => {
  const { api, send, lastReply } = setup('{}');
  const bento = api('tokAdmin', 'publishMenu', { store: '好味便當', cutoff: future(60), items: [{ name: '雞腿飯', price: 110 }] }).menu;
  const drink = api('tokAdmin', 'publishMenu', { store: '茶湯會', cutoff: future(120), items: [
    { name: '珍珠奶茶', price: 55, category: '奶茶' }, { name: '蘆薈', price: 10, category: '加料' }, { name: '嫩仙草', price: 10, category: '加料' }] }).menu;
  let g = api('tokA', 'getMenu');
  assert.ok(g.ok, g.error);
  assert.deepStrictEqual(g.menus.map(x => x.menu.store), ['好味便當', '茶湯會']);
  assert.strictEqual(g.menu.menuId, bento.menuId, '舊版網頁相容：menu 是第一份');

  assert.ok(api('tokA', 'saveOrder', { menuId: bento.menuId, lines: [{ itemId: 'i1', qty: 1 }] }).ok);
  const so = api('tokA', 'saveOrder', { menuId: drink.menuId, lines: [{ itemId: 'i1', qty: 2, sweet: '半糖', ice: '少冰', addons: ['i2', 'i3'] }] });
  assert.ok(so.ok, so.error);
  assert.strictEqual(so.myOrder.amount, 150);
  g = api('tokA', 'getMenu');
  assert.deepStrictEqual(g.menus.map(x => x.myOrder && x.myOrder.amount), [110, 150]);

  api('tokA', 'claimPaid', { menuId: drink.menuId, claimed: true });
  g = api('tokA', 'getMenu');
  assert.deepStrictEqual(g.menus.map(x => x.myOrder.payStatus), ['unpaid', 'claimed']);

  const s = api('tokAdmin', 'getSummary', { menuId: drink.menuId });
  assert.match(s.callText, /珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草 ×2/);
  assert.strictEqual(s.summary.grandTotal, 150);
  assert.strictEqual(api('tokAdmin', 'getSummary', { menuId: bento.menuId }).summary.grandTotal, 110);

  api('tokAdmin', 'closeMenu', { menuId: bento.menuId });
  g = api('tokA', 'getMenu');
  assert.deepStrictEqual(g.menus.map(x => [x.menu.store, x.menu.open]), [['茶湯會', true], ['好味便當', false]], '結單只影響那一份，已截止的排後面');
  assert.match(api('tokA', 'saveOrder', { menuId: bento.menuId, lines: [] }).error, /截止/);

  // 分享連結指定菜單
  assert.ok(api('tokA', 'getMenu', { menuId: drink.menuId }).menus.some(x => x.menu.menuId === drink.menuId));

  // 機器人：今日菜單 → 只列開放中的；兩份開放時是可以左右滑的 carousel，每張卡片連到自己的菜單
  api('tokAdmin', 'reopenMenu', { menuId: bento.menuId, cutoff: future(30) });
  send('今日菜單', 'Ua');
  const msg = lastReply().messages[0];
  assert.strictEqual(msg.contents.type, 'carousel');
  assert.strictEqual(msg.contents.contents.length, 2);
  assert.deepStrictEqual(msg.contents.contents.map(b => b.footer.contents[0].action.uri),
    [bento.menuId, drink.menuId].map(id => 'https://liff.line.me/2001234567-AbCdEf?menu=' + id));
  assert.match(msg.altText, /2 份菜單/);
  // 卡片預覽不列加料
  assert.ok(!JSON.stringify(msg.contents.contents[1].body).includes('蘆薈'));
  // 統計：每份菜單一則
  send('統計', 'Uadmin');
  const r = lastReply().messages;
  assert.strictEqual(r.length, 2);
  assert.match(r[0].text, /好味便當/);
  assert.match(r[1].text, /茶湯會[\s\S]*加 蘆薈、嫩仙草/);
  // 只剩一份開放 → 跟以前一樣一張卡片
  api('tokAdmin', 'closeMenu', { menuId: bento.menuId });
  send('今日菜單', 'Ua');
  assert.strictEqual(lastReply().messages[0].contents.type, 'bubble');
  send('說明', 'Ua');
  assert.match(lastReply().messages[0].text, /好幾份菜單/);
});

test('後端：AI 辨識的加料（isAddon）會保留；提示詞與 schema 有 isAddon', () => {
  const { api, ctx } = setup('{"store":"茶湯會","items":[{"name":"珍珠奶茶","price":55,"isDrink":true,"isAddon":false},{"name":"蘆薈","price":10,"category":"加料","isAddon":true}]}');
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.result.items[1].isAddon, true);
  assert.strictEqual(r.result.items[0].isAddon, false);
  assert.ok(ctx.GEMINI_SCHEMA.properties.items.items.properties.isAddon);
  assert.match(ctx.GEMINI_PROMPT, /isAddon[\s\S]*加料/);
});

test('後端：常用店家保留加料標記（合併時也保留）', () => {
  const { api } = setup('{}');
  const st = api('tokAdmin', 'saveStore', { name: '茶湯會', items: [{ name: '珍珠奶茶', price: 55 }, { name: '蘆薈', price: 10, isAddon: true }] });
  assert.ok(st.ok, st.error);
  const m = api('tokAdmin', 'saveStore', { name: '茶湯會', mode: 'merge', items: [{ name: '蘆薈', price: 15 }] });
  const aloe = m.store.items.find(i => i.name === '蘆薈');
  assert.strictEqual(aloe.price, 15);
  assert.strictEqual(aloe.isAddon, true);
});
