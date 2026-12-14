const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const ID = (c) => 'U' + c.repeat(32);
const OWNER = ID('0'), SUB = ID('1'), A = ID('a'), B = ID('b');
const USERS = {
  tokOwner: { userId: OWNER, displayName: '小林' }, tokSub: { userId: SUB, displayName: '阿華' },
  tokA: { userId: A, displayName: '小美' }, tokB: { userId: B, displayName: '阿明' }
};

function setup() {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'bot', GEMINI_API_KEY: 'g', ADMIN_USER_IDS: OWNER, WEBHOOK_KEY: 'k' },
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const api = (token, action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: token }, data || {})) }, parameter: {} }).content);
  return { gas, api };
}
const future = () => new Date(Date.now() + 8 * 3600e3 + 60 * 60000).toISOString().slice(0, 16);

test('管理員：只有主管理員能新增、移除；一般管理員能發布但不能管管理員；候選名單來自點過餐的人', () => {
  const { gas, api } = setup();
  assert.match(api('tokSub', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: '飯', price: 100 }] }).error, /只有管理員/);
  const m = api('tokOwner', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: '飯', price: 100 }] }).menu;
  api('tokSub', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }], realName: '林阿華' });
  let r = api('tokOwner', 'listAdmins');
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(r.admins.map(a => [a.userId, a.owner]), [[OWNER, true]]);
  assert.ok(r.candidates.some(c => c.userId === SUB && c.name === '林阿華（阿華）'), '點過餐的人可以選');
  assert.match(api('tokOwner', 'addAdmin', { userId: 'abc' }).error, /ID 格式不對/);
  r = api('tokOwner', 'addAdmin', { userId: SUB, name: '阿華' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(gas.sheets.Admins.data[0], ['userId', 'name', 'addedAt', 'addedBy']);
  assert.ok(!r.candidates.some(c => c.userId === SUB), '已經是管理員就不在候選名單');
  assert.match(api('tokOwner', 'addAdmin', { userId: SUB }).error, /已經是管理員/);
  assert.match(api('tokOwner', 'addAdmin', { userId: OWNER }).error, /主管理員/);
  // 一般管理員：能發布、看統計，不能管管理員
  const r2 = api('tokSub', 'publishMenu', { store: '麵店', cutoff: future(), items: [{ name: '麵', price: 80 }] });
  assert.ok(r2.ok, r2.error);
  assert.ok(api('tokSub', 'getSummary', { menuId: m.menuId }).ok);
  assert.match(api('tokSub', 'listAdmins').error, /只有主管理員/);
  assert.match(api('tokSub', 'addAdmin', { userId: A }).error, /只有主管理員/);
  assert.strictEqual(api('tokSub', 'me').isOwner, false);
  assert.strictEqual(api('tokOwner', 'me').isOwner, true);
  // 管理員的回應帶計時，一般人沒有
  assert.ok(api('tokSub', 'getMenu')._t.total >= 0);
  assert.strictEqual(api('tokA', 'getMenu')._t, undefined);
  // 移除
  assert.match(api('tokOwner', 'removeAdmin', { userId: OWNER }).error, /主管理員不能/);
  r = api('tokOwner', 'removeAdmin', { userId: SUB });
  assert.ok(r.ok, r.error);
  assert.match(api('tokSub', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: '飯', price: 100 }] }).error, /只有管理員/);
});

test('收款方式：各管各的；付款卡看發布者的；舊資料算主管理員的；沒設定就沒有', () => {
  const { gas, api } = setup();
  // 舊資料：沒有 ownerId 欄
  let r = api('tokOwner', 'savePayMethod', { label: '主管理員的帳號', note: '台銀 123' });
  assert.ok(r.ok, r.error);
  gas.sheets.Payments.data[1][10] = '';
  api('tokOwner', 'addAdmin', { userId: SUB });
  r = api('tokSub', 'savePayMethod', { label: '阿華的帳號', note: '郵局 456' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(r.methods.map(m => m.label), ['阿華的帳號'], '只回自己的');
  // 不能改、刪別人的
  const ownerPay = gas.sheets.Payments.data[1][0];
  assert.match(api('tokSub', 'deletePayMethod', { payId: ownerPay }).error, /找不到/);
  assert.match(api('tokSub', 'savePayMethod', { payId: ownerPay, label: 'x', note: 'y' }).error, /找不到/);
  // 管理員開頁只拿到自己的
  assert.deepStrictEqual(api('tokSub', 'bootstrap', { lazyPayImages: true }).payMethods.map(m => m.label), ['阿華的帳號']);
  assert.deepStrictEqual(api('tokOwner', 'bootstrap', { lazyPayImages: true }).payMethods.map(m => m.label), ['主管理員的帳號'], '舊資料算主管理員的');
  // 阿華發布的菜單：點餐的人看到阿華的
  const m = api('tokSub', 'publishMenu', { store: '麵店', cutoff: future(), items: [{ name: '麵', price: 80 }] }).menu;
  assert.strictEqual(m.payOwner, SUB);
  assert.strictEqual(m.payOwnerName, '阿華');
  assert.deepStrictEqual(api('tokA', 'getPayInfo', { menuId: m.menuId, lazyPayImages: true }).methods, [], '沒點餐看不到');
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  const b = api('tokA', 'bootstrap', { lazyPayImages: true });
  assert.deepStrictEqual(b.payMethods.map(x => x.label), ['阿華的帳號']);
  assert.deepStrictEqual(api('tokA', 'getPayInfo', { menuId: m.menuId, lazyPayImages: true }).methods.map(x => x.label), ['阿華的帳號']);
  // 刪光：點餐的人拿到空清單（網頁顯示「請直接付給阿華」）
  const subPay = r.methods[0].payId;
  assert.deepStrictEqual(api('tokSub', 'deletePayMethod', { payId: subPay }).methods, []);
  assert.deepStrictEqual(api('tokA', 'bootstrap', { lazyPayImages: true }).payMethods, []);
});

test('修改歷史菜單：只能改已截止的；改完店家不會變常用，舊訂單不變', () => {
  const { gas, api } = setup();
  const m = api('tokOwner', 'publishMenu', { store: '好味', cutoff: future(), items: [{ name: '雞腿飯', price: 110 }] }).menu;
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  const edit = { menuId: m.menuId, store: '好味便當', phone: '02-1234', storeNotes: '週日公休', items: [{ name: '雞腿飯', price: 120 }, { name: '排骨飯', price: 100 }] };
  assert.match(api('tokOwner', 'updateMenu', edit).error, /還在開放點餐/);
  api('tokOwner', 'closeMenu', { menuId: m.menuId });
  let r = api('tokOwner', 'updateMenu', edit);
  assert.ok(r.ok, r.error);
  assert.ok(r.menus.some(x => x.menuId === m.menuId && x.store === '好味便當'));
  const s = api('tokOwner', 'getSummary', { menuId: m.menuId });
  assert.deepStrictEqual(s.menu.items.map(i => [i.name, i.price]), [['雞腿飯', 120], ['排骨飯', 100]]);
  assert.strictEqual(s.menu.phone, '02-1234');
  assert.strictEqual(s.menu.storeNotes, '週日公休');
  assert.strictEqual(s.summary.people[0].amount, 110, '舊訂單金額不變');
  assert.ok(!gas.sheets.Stores || gas.sheets.Stores.data.length <= 1, '沒有變成常用店家');
  assert.match(api('tokA', 'updateMenu', edit).error, /只有管理員/);
  assert.match(api('tokOwner', 'updateMenu', Object.assign({}, edit, { items: [] })).error, /至少要有一個品項/);
});
