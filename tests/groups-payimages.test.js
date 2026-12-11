// 群組名稱快取（機器人離開群組後不再每次問 LINE）、收款圖片分開拿
const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '管理員' }, tokA: { userId: 'Ua', displayName: '小美' } };
const PNG = 'data:image/png;base64,' + 'A'.repeat(2000);

function setup(groupHandler) {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'botToken', GEMINI_API_KEY: 'gkey', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'wk' },
    fetchHandler(url, opts) {
      if (url.includes('verify?access_token=')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      if (url.includes('/v2/bot/group/')) return groupHandler ? groupHandler(url) : [200, { groupName: '午餐群' }];
      if (url.endsWith('/message/reply') || url.endsWith('/message/push')) return [200, {}];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const call = (body, q) => ctx.doPost({ postData: { contents: JSON.stringify(body) }, parameter: q || {} });
  const api = (tok, action, data) => JSON.parse(call(Object.assign({ action, accessToken: tok }, data || {})).content);
  const join = (gid) => call({ events: [{ type: 'join', replyToken: 'rt', source: { type: 'group', groupId: gid } }] }, { key: 'wk' });
  return { gas, api, join };
}
const future = (min) => new Date(Date.now() + 8 * 3600e3 + min * 60000).toISOString().slice(0, 16);

test('群組名稱：機器人已經不在群組（404），之後開管理頁不會每次都再問 LINE', () => {
  const { api, join, gas } = setup((url) => url.includes('/Cgone/') ? [404, { message: 'Not found' }] : [200, { groupName: '午餐群' }]);
  join('Cok'); join('Cgone');
  const groupCalls = () => gas.fetchLog.filter(f => f.url.includes('/v2/bot/group/')).length;
  const g1 = api('tokAdmin', 'listGroups').groups;
  assert.strictEqual(g1.find(g => g.groupId === 'Cok').name, '午餐群');
  assert.strictEqual(g1.find(g => g.groupId === 'Cgone').name, '群組 ' + 'Cgone'.slice(-6));
  const n = groupCalls();
  api('tokAdmin', 'listGroups'); api('tokAdmin', 'bootstrap');
  assert.strictEqual(groupCalls(), n, '查不到名稱的群組也要記住，不要再問');
});

test('群組名稱：暫時錯誤（500）只記一下，名字不會被記成「沒有」以外的怪東西', () => {
  const { api, join, gas } = setup(() => [500, 'oops']);
  join('Cx');
  const g = api('tokAdmin', 'listGroups').groups[0];
  assert.strictEqual(g.name, '群組 Cx');
  const cached = Object.entries(gas.cache).find(([k]) => k === 'gname_Cx');
  assert.ok(cached, '有記下來');
  assert.notStrictEqual(g.name, cached[1], '記號不會被當成群組名稱顯示');
});

test('收款圖片：lazyPayImages 時開頁只拿名稱和 hasImage，圖片另外拿；沒帶旗標（舊版網頁）照樣帶圖片', () => {
  const { api } = setup();
  const m = api('tokAdmin', 'publishMenu', { store: 'A', cutoff: future(60), items: [{ name: 'x', price: 10 }] }).menu;
  const saved = api('tokAdmin', 'savePayMethod', { label: 'LINE Pay', imageData: PNG });
  assert.ok(saved.ok, saved.error);
  api('tokAdmin', 'savePayMethod', { label: '轉帳', note: '帳號 123' });
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });

  const lazy = api('tokA', 'bootstrap', { lazyPayImages: true });
  assert.strictEqual(lazy.payMethods.length, 2);
  assert.ok(lazy.payMethods.every(p => p.image === undefined), '不帶圖片');
  const lp = lazy.payMethods.find(p => p.label === 'LINE Pay');
  assert.strictEqual(lp.hasImage, true);
  assert.strictEqual(lazy.payMethods.find(p => p.label === '轉帳').hasImage, false);
  assert.ok(lp.updatedAt > 0);

  const imgs = api('tokA', 'getPayImages', { ids: [lp.payId] });
  assert.ok(imgs.ok, imgs.error);
  assert.deepStrictEqual(imgs.images, [{ payId: lp.payId, updatedAt: lp.updatedAt, image: PNG }]);

  const old = api('tokA', 'bootstrap');
  assert.strictEqual(old.payMethods.find(p => p.label === 'LINE Pay').image, PNG, '舊版網頁照樣拿到圖片');
  const info = api('tokA', 'getPayInfo', { lazyPayImages: true });
  assert.strictEqual(info.methods.find(p => p.label === 'LINE Pay').image, undefined);
});

test('收款圖片：不含圖片的清單有快取；改圖片、刪除後立刻更新', () => {
  const { api, gas } = setup();
  const r = api('tokAdmin', 'savePayMethod', { label: 'LINE Pay', imageData: PNG });
  const id = r.methods[0].payId;
  const v1 = api('tokAdmin', 'getPayInfo', { lazyPayImages: true }).methods[0].updatedAt;
  const sh = gas.sheets.Payments;
  const reads = () => sh.stats.fullReads + sh.stats.rangeReads;
  const r0 = reads();
  api('tokAdmin', 'getPayInfo', { lazyPayImages: true });
  assert.strictEqual(reads(), r0, '第二次從快取拿，不讀試算表');

  // 改圖片：快取要清掉，updatedAt 會變（同一毫秒內存兩次的話就不一定，這裡等一下）
  const t = Date.now(); while (Date.now() === t) { /* 等到下一毫秒 */ }
  api('tokAdmin', 'savePayMethod', { payId: id, label: 'LINE Pay', imageData: PNG.replace(/A{10}$/, 'B'.repeat(10)) });
  const after = api('tokAdmin', 'getPayInfo', { lazyPayImages: true }).methods[0];
  assert.ok(after.updatedAt > v1, '更新時間變新，手機才知道要重新下載圖片');
  assert.match(api('tokAdmin', 'getPayImages', { ids: [id] }).images[0].image, /B{10}$/);

  api('tokAdmin', 'deletePayMethod', { payId: id });
  assert.deepStrictEqual(api('tokAdmin', 'getPayInfo', { lazyPayImages: true }).methods, []);
});

test('收款圖片：只回傳要的、存在的；有點餐的使用者可以拿（付款要看），沒點餐的拿不到', () => {
  const { api } = setup();
  const a = api('tokAdmin', 'savePayMethod', { label: 'A', imageData: PNG }).methods[0].payId;
  api('tokAdmin', 'savePayMethod', { label: 'B', imageData: PNG });
  const m = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(60), items: [{ name: '飯', price: 100 }] }).menu;
  assert.deepStrictEqual(api('tokA', 'getPayImages', { ids: [a] }).images, [], '還沒點餐 → 拿不到收款碼');
  assert.deepStrictEqual(api('tokA', 'getPayInfo', { lazyPayImages: true }).methods, [], '還沒點餐 → 拿不到收款方式');
  api('tokA', 'saveOrder', { menuId: m.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  const r = api('tokA', 'getPayImages', { ids: [a, 'nope'] });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(r.images.map(i => i.payId), [a]);
  assert.deepStrictEqual(api('tokA', 'getPayImages', {}).images, []);
});
