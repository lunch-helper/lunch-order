const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend, loadCore } = require('./load');
const C = loadCore();

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '柏全' }, tokA: { userId: 'Ua', displayName: '小美' }, tokB: { userId: 'Ub', displayName: '阿明' } };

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
