// 速度相關：一次拿齊的 bootstrap、快取、批次寫入、只讀需要的列
const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '小林' }, tokA: { userId: 'Ua', displayName: '小美' } };
function setup() {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'botToken', GEMINI_API_KEY: 'gkey', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'wk' },
    fetchHandler(url, opts) {
      if (url.includes('verify?access_token=')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      if (url.includes('/v2/bot/group/')) return [200, { groupName: '資訊部午餐群' }];
      if (url.endsWith('/message/reply') || url.endsWith('/message/push')) return [200, {}];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const call = (body, q) => ctx.doPost({ postData: { contents: JSON.stringify(body) }, parameter: q || {} });
  const api = (tok, action, data) => JSON.parse(call(Object.assign({ action, accessToken: tok }, data || {})).content);
  const fresh = () => loadBackend(gas.globals); // 模擬新的一次執行（Apps Script 每次呼叫都是新的）
  return { gas, ctx, api, call, fresh };
}
const future = (min) => new Date(Date.now() + 8 * 3600e3 + min * 60000).toISOString().slice(0, 16);

test('bootstrap：一般人一次拿到菜單、我的訂單、收款方式；管理員再加菜單清單、店家、群組', () => {
  const { api, call } = setup();
  call({ events: [{ type: 'join', replyToken: 'rt', source: { type: 'group', groupId: 'Cg1' } }] }, { key: 'wk' });
  const m = api('tokAdmin', 'publishMenu', { store: '好味便當', cutoff: future(60), items: [{ name: '雞腿飯', price: 110 }] }).menu;
  api('tokAdmin', 'saveStore', { name: '好味便當', items: [{ name: '雞腿飯', price: 110 }] });
  api('tokAdmin', 'savePayMethod', { label: '轉帳', note: '帳號 123' });
  let b = api('tokA', 'bootstrap');
  assert.ok(b.ok, b.error);
  assert.strictEqual(b.menus.length, 1);
  assert.strictEqual(b.payMethods, undefined, '沒有訂單的人不用下載收款圖片');
  assert.strictEqual(b.admin, undefined);
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  b = api('tokA', 'bootstrap');
  assert.strictEqual(b.menus[0].myOrder.amount, 110);
  assert.strictEqual(b.payMethods[0].label, '轉帳');
  const a = api('tokAdmin', 'bootstrap');
  assert.strictEqual(a.admin.menus[0].menuId, m.menuId);
  assert.strictEqual(a.admin.stores[0].name, '好味便當');
  assert.strictEqual(a.admin.groups[0].name, '資訊部午餐群');
});

test('快取：LINE 登入驗證、群組名稱、菜單、店家都記住；寫入時清掉，不會讀到舊資料', () => {
  const { api, gas } = setup();
  const lineCalls = () => gas.fetchLog.filter(f => /verify|profile|\/group\//.test(f.url)).length;
  const m = api('tokAdmin', 'publishMenu', { store: 'A', cutoff: future(60), items: [{ name: 'x', price: 10 }] }).menu;
  api('tokA', 'bootstrap');
  const n = lineCalls();
  api('tokA', 'bootstrap'); api('tokA', 'bootstrap');
  assert.strictEqual(lineCalls(), n, '同一個 token 不再問 LINE');
  // 菜單快取：第二次讀不碰 Menus 工作表
  const menusSheet = gas.sheets.Menus;
  const r0 = menusSheet.stats.rangeReads + menusSheet.stats.fullReads;
  api('tokA', 'bootstrap');
  assert.strictEqual(menusSheet.stats.rangeReads + menusSheet.stats.fullReads, r0, '菜單用快取');
  // 結單後快取清掉，馬上看到已截止
  api('tokAdmin', 'closeMenu', { menuId: m.menuId });
  assert.strictEqual(api('tokA', 'bootstrap').menus[0].menu.open, false);
  // 新發布的菜單馬上出現
  api('tokAdmin', 'publishMenu', { store: 'B', cutoff: future(90), items: [{ name: 'y', price: 20 }] });
  assert.deepStrictEqual(api('tokA', 'bootstrap').menus.map(x => x.menu.store), ['B', 'A']);
  // 店家：存了馬上看得到；刪了馬上消失
  const st = api('tokAdmin', 'saveStore', { name: 'S1', items: [{ name: 'a', price: 1 }] });
  assert.deepStrictEqual(st.stores.map(s => s.name), ['S1'], 'saveStore 直接回傳整份清單');
  assert.deepStrictEqual(api('tokAdmin', 'listStores').stores.map(s => s.name), ['S1']);
  api('tokAdmin', 'saveStore', { storeId: st.store.storeId, name: 'S1改', items: [{ name: 'a', price: 2 }] });
  assert.deepStrictEqual(api('tokAdmin', 'listStores').stores.map(s => s.name + s.items[0].price), ['S1改2']);
  api('tokAdmin', 'deleteStore', { storeId: st.store.storeId });
  assert.deepStrictEqual(api('tokAdmin', 'listStores').stores, []);
});

test('寫入批次化：存店家、結單、確認收款各只寫一次；標題檢查有記住', () => {
  const { api, gas } = setup();
  api('tokAdmin', 'saveStore', { name: 'S', items: [{ name: 'a', price: 1 }] });
  const w0 = gas.sheets.Stores.stats.writes;
  api('tokAdmin', 'saveStore', { name: 'S', items: [{ name: 'a', price: 3 }] });
  assert.strictEqual(gas.sheets.Stores.stats.writes - w0, 1, '更新店家只寫一次');
  const m = api('tokAdmin', 'publishMenu', { store: 'A', cutoff: future(60), items: [{ name: 'x', price: 10 }] }).menu;
  let w = gas.sheets.Menus.stats.writes;
  api('tokAdmin', 'reopenMenu', { menuId: m.menuId, cutoff: future(120) });
  assert.strictEqual(gas.sheets.Menus.stats.writes - w, 1, '重新開放（截止時間＋狀態）一次寫入');
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  w = gas.sheets.Orders.stats.writes;
  api('tokAdmin', 'setPaid', { menuId: m.menuId, userId: 'Ua', paid: true });
  assert.strictEqual(gas.sheets.Orders.stats.writes - w, 1, '確認收款一次寫入');
  const row = gas.sheets.Orders.data[1];
  assert.strictEqual(row[6], true);
  assert.ok(row[8] > 0);
});

test('訂單只讀相關的列：舊訂單很多時，點餐頁不用整張表讀出來', () => {
  const { api, gas } = setup();
  const old = api('tokAdmin', 'publishMenu', { store: 'old', cutoff: future(10), items: [{ name: 'x', price: 10 }] }).menu;
  // 塞 300 筆舊訂單
  const sh = gas.sheets.Orders || (api('tokA', 'saveOrder', { menuId: old.menuId, lines: [{ itemId: 'i1', qty: 1 }] }), gas.sheets.Orders);
  for (let i = 0; i < 300; i++) sh.data.push([old.menuId, 'U' + i, 'n', '[]', 10, 1, false, '', '']);
  const m = api('tokAdmin', 'publishMenu', { store: 'new', cutoff: future(60), items: [{ name: 'y', price: 20 }] }).menu;
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  api('tokAdmin', 'closeMenu', { menuId: old.menuId });
  // 讓舊菜單變成很久以前的
  gas.sheets.Menus.data[1][4] = Date.now() - 3 * 86400e3;
  gas.sheets.Menus.data[1][1] = Date.now() - 3 * 86400e3;
  api('tokAdmin', 'closeMenu', { menuId: m.menuId }); api('tokAdmin', 'reopenMenu', { menuId: m.menuId, cutoff: future(60) }); // 清快取
  sh.stats.cellsRead = 0; sh.stats.fullReads = 0;
  const b = api('tokA', 'bootstrap');
  assert.strictEqual(b.menus.length, 1);
  assert.strictEqual(b.menus[0].myOrder.amount, 20);
  assert.strictEqual(sh.stats.fullReads, 0, '不整張讀');
  assert.ok(sh.stats.cellsRead < 400, '只讀 menuId 欄＋最後幾列：' + sh.stats.cellsRead);
});
