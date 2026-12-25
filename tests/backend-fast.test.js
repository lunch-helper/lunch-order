// 第二批後端：少讀資料、開頁帶回統計、結單一趟有最後數字、存檔順序、欠款總表
const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend, loadCore } = require('./load');

const LOGIN_CH = '2001234567';
const ID = c => 'U' + c.repeat(32);
const BOSS = ID('0'), SUB = ID('1'), A = ID('a'), B = ID('b');
const USERS = { boss: { userId: BOSS, displayName: '小林' }, sub: { userId: SUB, displayName: '阿華' }, a: { userId: A, displayName: '小美' }, b: { userId: B, displayName: '阿明' } };
const future = min => new Date(Date.now() + 8 * 3600e3 + (min || 60) * 60000).toISOString().slice(0, 16);
const ITEMS = [{ name: '雞腿飯', price: 100 }, { name: '排骨飯', price: 90 }];
const IMG = c => 'data:image/jpeg;base64,' + c.repeat(60000);
function setup() {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'bot', ADMIN_USER_IDS: BOSS, WEBHOOK_KEY: 'k' },
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      if (url.includes('/v2/bot/group/')) return [200, { groupName: '群組' }];
      if (url.includes('/v2/bot/message/')) return [200, {}];
      throw new Error('unexpected ' + url);
    }
  });
  // 跟真的一樣：每次呼叫都是新的一次執行，變數不會留到下一次
  const api = (tok, action, data) => JSON.parse(loadBackend(gas.globals).doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: tok }, data || {})) }, parameter: {} }).content);
  const must = (...a) => { const r = api(...a); assert.ok(r.ok, a[1] + '：' + r.error); return r; };
  const publish = (tok, store, min, more) => must(tok, 'publishMenu', Object.assign({ store, cutoff: future(min), items: ITEMS }, more)).menu.menuId;
  const order = (tok, menuId, qty = 1, itemId = 'i1') => must(tok, 'saveOrder', { menuId, lines: [{ itemId, qty }] });
  return { gas, api, must, publish, order };
}
const age = (s, menuId, days) => { const r = s.gas.sheets.Menus.data.find(x => x[0] === menuId); r[1] = Date.now() - days * 86400e3; r[4] = r[1] + 3600e3; Object.keys(s.gas.cache).forEach(k => { if (/^menus_recent/.test(k)) delete s.gas.cache[k]; }); };

test('開頁跟快取拿資料的次數：不會隨照片變多，管理員 20 次以內、同事 15 次以內', () => {
  const s = setup(), m = s.publish('boss', '好味');
  s.order('a', m);
  for (let i = 0; i < 40; i++) s.must('boss', 'saveItemPhoto', { store: '好味', item: '品項' + i, imageData: IMG('A') });
  for (const [tok, max] of [['boss', 20], ['a', 15]]) {
    s.must(tok, 'bootstrap');
    s.gas.hooks.cacheReads = 0;
    s.must(tok, 'bootstrap');
    assert.ok(s.gas.hooks.cacheReads <= max, tok + ' ' + s.gas.hooks.cacheReads + ' 次');
  }
});

test('照片：清單不讀圖片；抓 1 張只讀那一列；中間隔很遠的分開讀', () => {
  const s = setup();
  let list;
  for (let i = 0; i < 40; i++) list = s.must('boss', 'saveItemPhoto', { store: '好味', item: '品項' + i, imageData: IMG(i % 2 ? 'A' : 'B') }).itemPhotos;
  const sh = s.gas.sheets.ItemPhotos, zero = () => Object.keys(sh.stats).forEach(k => { sh.stats[k] = 0; });
  zero();
  const got = s.must('a', 'getItemPhotos', { ids: [list[20].id, 'nope'] }).photos;
  assert.deepStrictEqual(got.map(p => [p.id, p.image === IMG('B')]), [[list[20].id, true]]);
  assert.strictEqual(sh.stats.fullReads, 0);
  assert.strictEqual(sh.stats.cellsRead, 40 + 8, '編號欄＋那一列');
  zero();
  assert.deepStrictEqual(s.must('a', 'getItemPhotos', { ids: [0, 1, 3, 30].map(i => list[i].id) }).photos.map(p => p.id), [0, 1, 3, 30].map(i => list[i].id));
  assert.strictEqual(sh.stats.rangeReads, 3, '編號欄、第 0～3 列一起、第 30 列');
  assert.strictEqual(s.must('a', 'getItemPhotos', { ids: [] }).photos.length, 0);
});

test('結單只讀那份菜單，不讀整張表；結單的回應就有最後的統計', () => {
  const s = setup(), m = s.publish('boss', '好味');
  s.publish('boss', '別家');
  s.order('a', m, 2);
  const sh = s.gas.sheets.Menus; sh.stats.fullReads = 0;
  const r = s.must('boss', 'closeMenu', { menuId: m });
  assert.strictEqual(sh.stats.fullReads, 0);
  assert.deepStrictEqual([r.menu.open, r.summary.grandTotal], [false, 200]);
  assert.match(r.callText, /雞腿飯 ×2/);
  assert.deepStrictEqual(r.summary, s.must('boss', 'getSummary', { menuId: m }).summary);
});

test('結單後算統計失敗：結單還是成功', () => {
  const s = setup(), m = s.publish('boss', '好味');
  s.order('a', m);
  const get = s.gas.sheets.Orders.getLastRow;
  s.gas.sheets.Orders.getLastRow = () => { throw new Error('讀不到'); };
  const r = s.must('boss', 'closeMenu', { menuId: m });
  s.gas.sheets.Orders.getLastRow = get;
  assert.deepStrictEqual([r.menu.open, r.summary], [false, undefined]);
});

test('等鎖的時候剛好結單：訂單要被擋下來，不能照前面讀過的菜單收單', () => {
  const s = setup(), m = s.publish('boss', '好味');
  s.gas.hooks.onLock = () => s.must('boss', 'closeMenu', { menuId: m });
  assert.match(s.api('a', 'saveOrder', { menuId: m, lines: [{ itemId: 'i1', qty: 1 }] }).error, /已經截止/);
  assert.strictEqual(s.must('boss', 'getSummary', { menuId: m }).summary.people.length, 0);
});

test('存檔：先真的寫進試算表才放開鎖；寫失敗要回報錯誤，而且鎖要放開', () => {
  const s = setup(), m = s.publish('boss', '好味');
  s.gas.hooks.log.length = 0;
  s.order('a', m);
  assert.deepStrictEqual(s.gas.hooks.log.slice(-2), ['flush', 'release']);
  s.gas.hooks.onFlush = () => { throw new Error('寫入失敗'); };
  assert.match(s.api('a', 'saveOrder', { menuId: m, lines: [{ itemId: 'i1', qty: 3 }] }).error, /寫入失敗/);
  assert.strictEqual(s.gas.hooks.log.at(-1), 'release');
});

test('換快取版本號之前要先寫進試算表，不然別人會把舊菜單記到新版本', () => {
  const s = setup(), m = s.publish('boss', '好味');
  const key = Object.keys(s.gas.cache).find(k => k.startsWith('ver_menus_recent'));
  const before = s.gas.cache[key], seen = [];
  s.gas.hooks.onFlush = () => seen.push(s.gas.cache[key] === before && s.gas.sheets.Menus.data[1][5] === 'closed');
  s.must('boss', 'closeMenu', { menuId: m });
  assert.strictEqual(seen[0], true);
});

test('開頁、管理資料帶回會先看的那份統計：自己的、開放中優先；別人的不給、一般人沒有', () => {
  const s = setup();
  s.must('boss', 'addAdmin', { userId: SUB, name: '阿華' });
  const m1 = s.publish('boss', '第一家'), m2 = s.publish('boss', '第二家'), m3 = s.publish('sub', '阿華的店');
  s.order('a', m1, 3); s.order('a', m3);
  s.must('boss', 'closeMenu', { menuId: m2 });
  const b = s.must('boss', 'bootstrap');
  assert.deepStrictEqual([b.admin.sum.menu.menuId, b.admin.sum.summary.grandTotal], [m1, 300]);
  assert.deepStrictEqual(b.admin.sum.summary, s.must('boss', 'getSummary', { menuId: m1 }).summary);
  assert.strictEqual(s.must('boss', 'adminData').sum.menu.menuId, m1);
  assert.strictEqual(s.must('sub', 'bootstrap').admin.sum.menu.menuId, m3);
  assert.strictEqual(s.must('a', 'bootstrap').admin, undefined);
  // 自己的都是很久以前的：開頁沒有讀到那份的訂單，就不附
  age(s, m1, 5); age(s, m2, 6);
  assert.strictEqual(s.must('boss', 'bootstrap').admin.sum, undefined);
});

test('推播：限定群組的菜單一律推到那個群組', () => {
  const s = setup();
  s.gas.globals.LockService.getScriptLock(); // 只是確認模擬有這個服務
  loadBackend(s.gas.globals).doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'join', replyToken: 'r', source: { type: 'group', groupId: 'G1' } }] }) }, parameter: { key: 'k' } });
  const m = s.publish('boss', '好味', 60, { groupId: 'G1' });
  s.must('boss', 'pushMenu', { menuId: m, groupId: 'G2' });
  assert.strictEqual(s.gas.fetchLog.filter(f => /message\/push/.test(f.url)).at(-1).payload.to, 'G1');
});

test('打開很舊的菜單、點餐紀錄：舊菜單還找得到，紀錄不讀品項那一欄', () => {
  const s = setup(), old = s.publish('boss', '舊店');
  s.order('a', old);
  for (let i = 0; i < 35; i++) s.publish('boss', '店' + i);
  assert.ok(s.must('a', 'getMenu', { menuId: old }).menus.some(x => x.menu.menuId === old && x.myOrder));
  const sh = s.gas.sheets.Menus; sh.stats.fullReads = sh.stats.cellsRead = 0;
  assert.strictEqual(s.must('a', 'myHistory').orders[0].store, '舊店');
  assert.deepStrictEqual([sh.stats.fullReads, sh.stats.cellsRead], [0, 36 * 7]);
  assert.match(s.api('a', 'saveOrder', { menuId: 'mxxx', lines: [] }).error, /找不到/);
});

test('keepWarm：每次都重讀會變動的資料，不會跳過', () => {
  const s = setup(); s.publish('boss', '好味');
  loadBackend(s.gas.globals).keepWarm();
  const n = s.gas.sheets.Menus.stats.rangeReads;
  loadBackend(s.gas.globals).keepWarm();
  assert.ok(s.gas.sheets.Menus.stats.rangeReads > n);
});

function debtSetup() {
  const s = setup();
  s.must('boss', 'addAdmin', { userId: SUB, name: '阿華' });
  const m1 = s.publish('boss', '一'), m2 = s.publish('boss', '二'), m3 = s.publish('sub', '三'), m4 = s.publish('boss', '太久以前');
  s.order('a', m1); s.order('a', m2, 2); s.order('a', m3); s.order('a', m4);
  s.order('b', m1); s.order('boss', m1);
  age(s, m4, 61);
  return Object.assign(s, { m1, m2, m3, m4 });
}

test('欠款總表：只算自己發布的、60 天內、不列自己；說付了、補差額、要退款分得清楚', () => {
  const s = debtSetup();
  let d = s.must('boss', 'listDebts').debts;
  assert.deepStrictEqual(d.people.map(p => [p.userId, p.due, p.items.map(x => x.menuId)]), [[A, 300, [s.m1, s.m2]], [B, 100, [s.m1]]]);
  assert.deepStrictEqual([d.due, d.claimed, d.refund, d.days], [400, 0, 0, 60]);
  assert.deepStrictEqual(s.must('sub', 'listDebts').debts.people.map(p => p.items.map(x => x.menuId)), [[s.m3]]);
  assert.match(s.api('a', 'listDebts').error, /只有管理員/);
  // 小美說付了一筆；阿明付清後加點，只差 90；再改少就是要退
  s.must('a', 'claimPaid', { menuId: s.m1, claimed: true });
  s.must('boss', 'setPaid', { menuId: s.m1, userId: B, paid: true });
  s.must('b', 'saveOrder', { menuId: s.m1, lines: [{ itemId: 'i1', qty: 1 }, { itemId: 'i2', qty: 1 }] });
  d = s.must('boss', 'listDebts').debts;
  assert.deepStrictEqual([d.due, d.claimed, d.people[1].due, d.people[1].items[0].paidAmount], [390, 100, 90, 100]);
  s.order('b', s.m1, 1, 'i2');
  d = s.must('boss', 'listDebts').debts;
  assert.deepStrictEqual([d.refund, d.people[1].due, d.people[1].refund], [10, 0, 10]);
});

test('全部收到：一次確認好幾筆；有一筆剛改過就整批都不寫；不能確認別人發布的', () => {
  const s = debtSetup(), items = [{ menuId: s.m1, amount: 100 }, { menuId: s.m2, amount: 200 }];
  s.order('a', s.m2, 3); // 畫面打開後又加點
  assert.match(s.api('boss', 'setPaidAll', { userId: A, items }).error, /「二」.*剛剛改過/);
  assert.strictEqual(s.must('boss', 'listDebts').debts.people[0].due, 400, '第一筆也沒有寫進去');
  items[1].amount = 300;
  const r = s.must('boss', 'setPaidAll', { userId: A, items });
  assert.deepStrictEqual(r.debts.people.map(p => p.userId), [B]);
  assert.strictEqual(s.must('boss', 'getSummary', { menuId: s.m2 }).summary.confirmedTotal, 300);
  s.must('boss', 'setPaidAll', { userId: A, items }); // 再按一次也沒關係
  assert.match(s.api('sub', 'setPaidAll', { userId: B, items: [{ menuId: s.m1, amount: 100 }] }).error, /只有他能管理/);
  assert.match(s.api('boss', 'setPaidAll', { userId: B, items: [] }).error, /沒有要確認/);
  assert.match(s.api('boss', 'setPaidAll', { userId: B, items: [{ menuId: s.m2, amount: 100 }] }).error, /剛剛改過/, '沒有這筆訂單');
  assert.match(s.api('a', 'setPaidAll', { userId: B, items }).error, /只有管理員/);
});

test('催款名單：只有名字、金額、筆數；說付了的另外列；都付清另外說', () => {
  const { computeDebts_, buildDebtText_ } = loadCore();
  const menus = [{ menuId: 'x', store: '好味', cutoff: Date.UTC(2026, 11, 24, 4) }, { menuId: 'y', store: '茶湯', cutoff: Date.UTC(2026, 11, 25, 4) }];
  const o = (menuId, userId, amount, more) => Object.assign({ menuId, userId, name: userId, amount, lines: [], updatedAt: 1 }, more);
  const d = computeDebts_(menus, [o('y', '小美', 50), o('x', '小美', 100), o('x', '阿明', 80, { claimedAt: 5 }), o('x', '付清', 60, { paidAmount: 60 }), o('x', '舊資料付清', 60, { paid: true }), o('x', '多付', 40, { paidAmount: 60 })], Date.now());
  assert.deepStrictEqual(d.people.map(p => p.name), ['小美', '阿明', '多付']);
  assert.deepStrictEqual(d.people[0].items.map(x => x.store), ['好味', '茶湯'], '從舊到新');
  assert.strictEqual(buildDebtText_(d, Date.UTC(2026, 11, 25, 4)), '【午餐欠款】12/25（五）\n\n💸 還沒付款（1 人）\n・小美 $150（2 筆）\n\n🕓 已說付了、等我確認（1 人）\n・阿明 $80（1 筆）');
  assert.match(buildDebtText_(computeDebts_([], [], 0)), /都付清了/);
});
