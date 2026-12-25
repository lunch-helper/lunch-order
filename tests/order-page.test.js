// 點餐頁：忘記送出、不會變成別道菜、舊連結、購物車改餐點（從 app.js 拿函式出來測）
const test = require('node:test');
const assert = require('node:assert');
const { loadCore, loadApp } = require('./load');
const core = loadCore();

const items = core.normalizeItems_([
  { name: '雞腿飯', price: 110, category: '便當', options: [{ name: '大', add: 10 }] }, { name: '排骨飯', price: 100, category: '便當' },
  { name: '紅茶', price: 30, category: '茶飲', isDrink: true }, { name: '珍珠', price: 10, category: '加料', isAddon: true }]);
const order = (lines, its) => { const r = core.sanitizeLines_(lines, its || items); return { lines: r.lines, amount: r.amount }; };
const NAMES = ['orderHasLines_', 'sendKey_', 'draftKey', 'bootMenu_', 'leftover_', 'setMenu', 'cartOf_', 'cartLine', 'labelOf_', 'itemOf_', 'itemById', 'lineKey_',
  'sameOrder_', 'pickOk_', 'saveLine_', 'saveDraft', 'addonsSum_', 'unitPrice', 'cartTotals'];
function load(opt) {
  opt = opt || {};
  const store = Object.assign({}, opt.store), log = [];
  const localStorage = opt.noStorage ? { getItem() { throw new Error('不能用'); }, setItem() { throw new Error('不能用'); }, removeItem() { throw new Error('不能用'); } }
    : { getItem: k => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; } };
  const S = { menu: null, myOrder: null, cart: [], dirty: false, unsent: null, sending: false };
  const app = loadApp(NAMES, { S, localStorage, pick: opt.pick || null, render: () => log.push('render'), toast: m => log.push(m), openCart: () => log.push('openCart'),
    closeSheet: () => log.push('close'), cartOpen_: () => !!opt.cartOpen, sheetTop_() {} });
  return Object.assign(app, { S, store, log });
}
const menu = (o) => Object.assign({ menuId: 'm1', store: '好味便當', open: true, cutoff: 9e15, items }, o);
const draft = lines => ({ lunch_cart_m1: JSON.stringify(lines) });
const plain = v => JSON.parse(JSON.stringify(v));

test('選了沒送出就截止：不算進我的訂單，另外列成「沒有送出」', () => {
  const a = load({ store: draft([{ itemId: 'i1', option: '', qty: 2, note: '' }]) });
  a.setMenu(menu({ open: false }), null);
  assert.deepStrictEqual(a.S.cart, []);
  assert.strictEqual(a.S.dirty, false);
  assert.strictEqual(a.S.unsent[0].qty, 2);
});

test('送出過又改、沒再送出就截止：我的訂單是送出的那份，改的另外提醒', () => {
  const o = order([{ itemId: 'i1', qty: 1 }]);
  const a = load({ store: draft([{ itemId: 'i1', option: '', qty: 3, note: '' }]) });
  a.setMenu(menu({ open: false }), o);
  assert.strictEqual(a.S.cart[0].qty, 1);
  assert.deepStrictEqual(a.cartTotals(), { qty: 1, amount: 110 });
  assert.strictEqual(a.S.unsent[0].qty, 3);
});

test('草稿跟送出的一樣就不提醒，順便清掉', () => {
  const o = order([{ itemId: 'i3', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i4'] }]);
  const a = load({ store: draft([{ itemId: 'i3', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i4'], note: '' }]) });
  for (const open of [true, false]) {
    a.setMenu(menu({ open }), o);
    assert.strictEqual(a.S.unsent, null);
    assert.strictEqual(a.S.dirty, false);
  }
  assert.deepStrictEqual(a.store, {});
});

test('把訂單清空但沒送出：也要提醒；本來就沒訂單就不用', () => {
  const a = load({ store: draft([]) });
  a.setMenu(menu({ open: false }), order([{ itemId: 'i1', qty: 1 }]));
  assert.deepStrictEqual(a.S.unsent, []);
  const b = load({ store: draft([]) });
  b.setMenu(menu({ open: false }), null);
  assert.strictEqual(b.S.unsent, null);
});

test('截止後延長或重新開放：沒送出的放回購物車（手機不能存資料也一樣）', () => {
  for (const noStorage of [false, true]) {
    const a = load({ noStorage }), m = menu();
    a.setMenu(m, null);
    a.S.cart = [{ itemId: 'i2', option: '', qty: 1, note: '少飯' }]; a.S.dirty = true; a.saveDraft();
    m.open = false; a.setMenu(m, null);
    assert.strictEqual(a.S.unsent.length, 1);
    a.setMenu(menu(), null);
    assert.strictEqual(a.S.unsent, null);
    assert.strictEqual(a.S.dirty, true);
    assert.strictEqual(a.S.cart[0].note, '少飯');
  }
});

test('正在傳送的不算沒送出；頁面中途被關掉、下次打開才算', () => {
  const store = { lunch_sending_m1: JSON.stringify([{ itemId: 'i1', option: '', qty: 1, note: '' }]) };
  const a = load({ store });
  a.S.sending = 'm1';
  a.setMenu(menu({ open: false }), null);
  assert.strictEqual(a.S.unsent, null);
  const b = load({ store });
  b.setMenu(menu({ open: false }), null);
  assert.strictEqual(b.S.unsent.length, 1);
});

test('菜單改過再重新開放：排骨飯還是排骨飯，不會照舊編號變成雞腿飯', () => {
  const o = order([{ itemId: 'i2', qty: 1, note: '少飯' }, { itemId: 'i3', qty: 1, sweet: '無糖', ice: '去冰', addons: ['i4'] }]);
  const changed = core.normalizeItems_([{ name: '鯖魚飯', price: 120, category: '便當' }].concat(items));
  const a = load();
  a.setMenu(menu({ items: changed }), o);
  const names = a.S.cart.map(l => a.itemOf_(l) && a.itemOf_(l).name);
  assert.deepStrictEqual(names, ['排骨飯', '紅茶']);
  const sent = core.sanitizeLines_(a.S.cart, changed).lines;
  assert.deepStrictEqual(sent.map(core.lineLabel_), ['排骨飯', '紅茶 無糖 去冰 加 珍珠']);
});

test('菜單上已經沒有的品項：標成找不到，不會換成別道', () => {
  const o = order([{ itemId: 'i2', qty: 1 }]);
  const a = load();
  a.setMenu(menu({ items: core.normalizeItems_([{ name: '鯖魚飯', price: 120 }, { name: '雞腿飯', price: 110 }]) }), o);
  assert.strictEqual(a.itemOf_(a.S.cart[0]), undefined);
  assert.strictEqual(a.S.cart[0].label, '排骨飯');
  assert.deepStrictEqual(a.cartTotals(), { qty: 1, amount: 100 }); // 沒改過的訂單，金額照後端存的
});

test('舊草稿沒有記名稱：照編號找', () => {
  const a = load({ store: draft([{ itemId: 'i2', option: '', qty: 1, note: '' }]) });
  a.setMenu(menu(), null);
  assert.strictEqual(a.itemOf_(a.S.cart[0]).name, '排骨飯');
});

test('舊連結：已截止、沒訂單、又有別份開放中，才帶到開放中的', () => {
  const now = Date.now();
  const old = (o) => ({ menu: menu(Object.assign({ menuId: 'm1', open: false, cutoff: now - 1000 })), myOrder: o || null });
  const live = { menu: menu({ menuId: 'm2', store: '茶湯會', cutoff: now + 60000 }), myOrder: null };
  const run = (list, touched, store) => load({ store }).bootMenu_(list, 'm1', touched || '', now);
  assert.deepStrictEqual(run([old(), live]), { id: '', moved: 'm1' });
  assert.deepStrictEqual(run([old(order([{ itemId: 'i1', qty: 1 }])), live]), { id: 'm1', moved: '' }); // 有訂單：要付款
  assert.deepStrictEqual(run([old(), live], '', draft([{ itemId: 'i1', qty: 1 }])), { id: 'm1', moved: '' }); // 有沒送出的：要看到提醒
  assert.deepStrictEqual(run([old()]), { id: 'm1', moved: '' }); // 沒有別份開放中
  assert.deepStrictEqual(run([old(), live], 'm2'), { id: 'm2', moved: '' }); // 自己切換過
  const late = { menu: menu({ menuId: 'm1', open: true, cutoff: now - 1 }), myOrder: null }; // 手機記住的資料還寫開放中
  assert.deepStrictEqual(run([late, live]), { id: '', moved: 'm1' });
});

test('選餐視窗開著時資料更新：同一道菜照常，菜單換了、截止了、品項變了就關掉', () => {
  const pick = () => ({ menuId: 'm1', open: true, it: items[0], edit: -1, key: '' });
  const run = m => { const a = load({ pick: pick() }); a.setMenu(m, null); return a.log; };
  assert.deepStrictEqual(run(menu()), []);
  assert.ok(run(menu({ menuId: 'm2' })).includes('close'));
  assert.ok(run(menu({ open: false })).includes('這份菜單已經截止了'));
  assert.ok(run(menu({ items: core.normalizeItems_([{ name: '紅燒牛肉麵', price: 150 }]) })).includes('close'));
});

test('購物車改餐點：換掉那一行；改成跟別行一樣就合併；沒改就不用重送', () => {
  const start = [{ itemId: 'i1', option: '', qty: 1, note: '' }, { itemId: 'i1', option: '大', qty: 2, note: '' }];
  const run = (nl) => {
    const a = load();
    a.setMenu(menu(), null);
    a.S.cart = plain(start);
    a.$('pick = { edit: 0, key: lineKey_(S.cart[0]) }');
    a.saveLine_(nl);
    return a;
  };
  const a = run({ itemId: 'i1', option: '', qty: 1, note: '少飯' });
  assert.deepStrictEqual(a.S.cart.map(l => [l.option, l.note, l.qty]), [['', '少飯', 1], ['大', '', 2]]);
  assert.strictEqual(a.S.dirty, true);
  const b = run({ itemId: 'i1', option: '大', qty: 1, note: '' });
  assert.deepStrictEqual(b.S.cart.map(l => [l.option, l.qty]), [['大', 3]]);
  const c = run({ itemId: 'i1', option: '', qty: 1, note: '' });
  assert.strictEqual(c.S.dirty, false);
  assert.deepStrictEqual(c.log, ['openCart']);
});

test('去付款：正在讀別份菜單的收款方式時，讀完再讀這一份的', async () => {
  const S = { menu: { menuId: 'A' }, payMethods: null, payLoading: false }, calls = [];
  const a = loadApp(['loadPayMethods'], { S, refreshPayUi() {}, setPayMethods_: m => { S.payMethods = m; },
    api: (action, d) => new Promise(ok => calls.push([d.menuId, ok])) });
  a.loadPayMethods();
  S.menu = { menuId: 'B' };
  const p = a.loadPayMethods(true);
  a.loadPayMethods(); // 不是強制的，不用重讀
  calls[0][1]({ methods: ['A 的'] });
  await new Promise(r => setImmediate(r));
  assert.deepStrictEqual(calls.map(c => c[0]), ['A', 'B']);
  calls[1][1]({ methods: ['B 的'] });
  await p;
  assert.deepStrictEqual([S.payMethods, S.payLoading], [['B 的'], false]);
});
