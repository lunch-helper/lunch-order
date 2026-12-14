const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend, loadCore } = require('./load');
const C = loadCore();

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '小林' }, tokA: { userId: 'Ua', displayName: '小美' }, tokB: { userId: 'Ub', displayName: '阿明' } };

function setup(preSheets) {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'bot', GEMINI_API_KEY: 'g', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'k' },
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      throw new Error('unexpected ' + url);
    }
  });
  if (preSheets) preSheets(gas);
  const ctx = loadBackend(gas.globals);
  const api = (token, action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: token }, data || {})) }, parameter: {} }).content);
  return { gas, api };
}
const future = () => new Date(Date.now() + 8 * 3600e3 + 60 * 60000).toISOString().slice(0, 16);
const twMonth = (ms) => { const d = new Date(ms + 8 * 3600e3); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

test('Core：cleanNotes_ 保留換行、去掉空行和多餘空白；AI 結果帶出 notes', () => {
  assert.strictEqual(C.cleanNotes_('  本店使用鮮乳 \r\n\n  可自備   環保杯 '), '本店使用鮮乳\n可自備 環保杯');
  assert.strictEqual(C.cleanNotes_(null), '');
  assert.strictEqual(C.cleanNotes_('x'.repeat(400), 300).length, 300);
  const r = C.parseGeminiJson_('{"store":"茶店","notes":"杏仁凍含牛奶\\n週日公休","items":[{"name":"紅茶","price":30,"isDrink":true,"temps":["冰"]}]}');
  assert.strictEqual(r.notes, '杏仁凍含牛奶\n週日公休');
  assert.deepStrictEqual(r.items[0].temps, ['冰'], '僅限冰飲');
  assert.strictEqual(C.parseGeminiJson_('{"items":[{"name":"A","price":1}]}').notes, '', '沒有 notes 給空字串');
});

test('店家注意事項：存、讀、沒送就保留、送空字串就清掉；發布帶到菜單', () => {
  const { api } = setup();
  let r = api('tokAdmin', 'saveStore', { name: '茶店', notes: '本店使用鮮乳\n可自備環保杯', items: [{ name: '紅茶', price: 30 }] });
  assert.ok(r.ok, r.error);
  const id = r.store.storeId;
  assert.strictEqual(r.store.notes, '本店使用鮮乳\n可自備環保杯');
  assert.strictEqual(api('tokAdmin', 'listStores').stores[0].notes, '本店使用鮮乳\n可自備環保杯');
  // 舊版網頁（或從發布頁存、沒有注意事項）不送 notes：保留原本的
  r = api('tokAdmin', 'saveStore', { storeId: id, name: '茶店', items: [{ name: '紅茶', price: 35 }] });
  assert.strictEqual(r.store.notes, '本店使用鮮乳\n可自備環保杯');
  r = api('tokAdmin', 'saveStore', { storeId: id, name: '茶店', notes: '', items: [{ name: '紅茶', price: 35 }] });
  assert.strictEqual(r.store.notes, '');

  const pub = api('tokAdmin', 'publishMenu', { store: '茶店', storeNotes: ' 杏仁凍含牛奶 \n\n週日公休', cutoff: future(), items: [{ name: '紅茶', price: 30 }] });
  assert.ok(pub.ok, pub.error);
  assert.strictEqual(pub.menu.storeNotes, '杏仁凍含牛奶\n週日公休');
  assert.strictEqual(api('tokA', 'getMenu').menu.storeNotes, '杏仁凍含牛奶\n週日公休');
});

test('舊的 Stores、Menus 工作表（沒有注意事項欄）照常運作', () => {
  const { api } = setup(g => {
    const ss = g.globals.SpreadsheetApp.getActiveSpreadsheet();
    const stores = ss.insertSheet('Stores');
    stores.appendRow(['storeId', 'name', 'phone', 'itemsJson', 'createdAt', 'updatedAt']);
    stores.appendRow(['sold', '舊店', '', JSON.stringify([{ id: 'i1', name: '飯', price: 80, category: '', options: [] }]), 1, 2]);
    const menus = ss.insertSheet('Menus');
    menus.appendRow(['menuId', 'createdAt', 'store', 'phone', 'cutoff', 'status', 'itemsJson', 'createdBy', 'note']);
    menus.appendRow(['mold', Date.now() - 1000, '舊店', '', Date.now() + 3600e3, 'open', JSON.stringify([{ id: 'i1', name: '飯', price: 80, category: '', options: [] }]), 'Uadmin', '']);
  });
  assert.strictEqual(api('tokAdmin', 'listStores').stores[0].notes, '');
  assert.strictEqual(api('tokA', 'getMenu').menu.storeNotes, '');
  const r = api('tokAdmin', 'saveStore', { storeId: 'sold', name: '舊店', notes: '新的注意事項', items: [{ name: '飯', price: 80 }] });
  assert.ok(r.ok, r.error);
  assert.strictEqual(api('tokAdmin', 'listStores').stores[0].notes, '新的注意事項');
});

test('我的點餐紀錄：只看得到自己的、取消的不列、超過 60 天的不列、本月合計和未付金額', () => {
  const old = Date.now() - 70 * 86400e3;
  const { api } = setup(g => {
    const ss = g.globals.SpreadsheetApp.getActiveSpreadsheet();
    const menus = ss.insertSheet('Menus');
    menus.appendRow(['menuId', 'createdAt', 'store', 'phone', 'cutoff', 'status', 'itemsJson', 'createdBy', 'note', 'storeNotes']);
    menus.appendRow(['mvold', old, '很久以前的店', '', old + 3600e3, 'closed', JSON.stringify([{ id: 'i1', name: '飯', price: 80, category: '', options: [] }]), 'Uadmin', '', '']);
    const orders = ss.insertSheet('Orders');
    orders.appendRow(['menuId', 'userId', 'displayName', 'linesJson', 'amount', 'updatedAt', 'paid', 'claimedAt', 'confirmedAt', 'paidAmount']);
    orders.appendRow(['mvold', 'Ua', '小美', JSON.stringify([{ itemId: 'i1', name: '飯', option: '', unitPrice: 80, qty: 1, note: '', subtotal: 80 }]), 80, old, false, 0, 0, '']);
  });
  const m1 = api('tokAdmin', 'publishMenu', { store: '好味', cutoff: future(), items: [{ name: '雞腿飯', price: 110 }, { name: '紅茶', price: 25 }] }).menu;
  const m2 = api('tokAdmin', 'publishMenu', { store: '茶店', cutoff: future(), items: [{ name: '奶茶', price: 50 }] }).menu;
  const m3 = api('tokAdmin', 'publishMenu', { store: '麵店', cutoff: future(), items: [{ name: '乾麵', price: 60 }] }).menu;
  api('tokA', 'saveOrder', { menuId: m1.menuId, lines: [{ itemId: 'i1', qty: 1 }, { itemId: 'i2', qty: 1 }] });
  api('tokA', 'saveOrder', { menuId: m2.menuId, lines: [{ itemId: 'i1', qty: 2 }] });
  api('tokA', 'saveOrder', { menuId: m3.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  api('tokA', 'cancelOrder', { menuId: m3.menuId });
  api('tokB', 'saveOrder', { menuId: m1.menuId, lines: [{ itemId: 'i1', qty: 3 }] });
  api('tokAdmin', 'setPaid', { menuId: m2.menuId, userId: 'Ua', paid: true, amount: 100 });

  const r = api('tokA', 'myHistory');
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(r.orders.map(o => o.store).sort(), ['好味', '茶店'], '只有自己的、沒有取消的、沒有 70 天前的');
  const a1 = r.orders.find(o => o.store === '好味');
  assert.strictEqual(a1.amount, 135);
  assert.deepStrictEqual(a1.items, ['雞腿飯 ×1', '紅茶 ×1']);
  assert.strictEqual(a1.payStatus, 'unpaid');
  assert.strictEqual(a1.open, true);
  assert.strictEqual(r.orders.find(o => o.store === '茶店').payStatus, 'confirmed');
  assert.strictEqual(r.unpaid, 135, '未付清只算好味那筆');
  const sameMonth = twMonth(m1.cutoff) === twMonth(Date.now());
  assert.strictEqual(r.month.count, sameMonth ? 2 : 0);
  assert.strictEqual(r.month.amount, sameMonth ? 235 : 0);

  // 付過錢才取消：要退款，所以留在紀錄裡
  api('tokAdmin', 'setPaid', { menuId: m1.menuId, userId: 'Ua', paid: true, amount: 135 });
  api('tokA', 'cancelOrder', { menuId: m1.menuId });
  const r2 = api('tokA', 'myHistory');
  const refund = r2.orders.find(o => o.store === '好味');
  assert.ok(refund, '要退款的取消訂單要列出來');
  assert.strictEqual(refund.refund, 135);
  assert.deepStrictEqual(refund.items, []);
  assert.strictEqual(r2.unpaid, 0);

  assert.deepStrictEqual(api('tokB', 'myHistory').orders.map(o => o.store), ['好味']);
});

test('本名：第一次點餐帶本名就記住，統計顯示「本名（LINE 名稱）」，之後不用再帶；改本名會更新開放中的訂單', () => {
  const { api, gas } = setup();
  assert.strictEqual(api('tokA', 'getMenu').user.realName, '', '還沒填是空字串（網頁靠這個決定要不要問）');
  const m = api('tokAdmin', 'publishMenu', { store: '好味', cutoff: future(), items: [{ name: '雞腿飯', price: 110 }] }).menu;
  let r = api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }], realName: '  王小美 ' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(gas.sheets.Members.data[0], ['userId', 'realName', 'lineName', 'updatedAt']);
  assert.strictEqual(api('tokA', 'getMenu').user.realName, '王小美');
  api('tokB', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  let names = api('tokAdmin', 'getSummary', { menuId: m.menuId }).summary.people.map(p => p.name).sort();
  assert.deepStrictEqual(names, ['王小美（小美）', '阿明'], '沒填本名的照舊顯示 LINE 名稱');
  // 之後再改訂單不用帶本名
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 2 }] });
  assert.ok(api('tokAdmin', 'getSummary', { menuId: m.menuId }).summary.people.some(p => p.name === '王小美（小美）'));
  // 改本名：開放中的訂單名字一起改
  r = api('tokA', 'setRealName', { realName: '王美美' });
  assert.strictEqual(r.realName, '王美美');
  names = api('tokAdmin', 'getSummary', { menuId: m.menuId }).summary.people.map(p => p.name).sort();
  assert.deepStrictEqual(names, ['王美美（小美）', '阿明']);
  assert.strictEqual(gas.sheets.Members.data.filter(r => r[0] === 'Ua').length, 1, '同一個人只有一列');
  assert.match(api('tokA', 'setRealName', { realName: '   ' }).error, /請填本名/);
  // 本名跟 LINE 名稱一樣就只寫一次
  api('tokB', 'setRealName', { realName: '阿明' });
  assert.ok(api('tokAdmin', 'getSummary', { menuId: m.menuId }).summary.people.some(p => p.name === '阿明'));
});
