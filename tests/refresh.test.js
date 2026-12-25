// 自動更新、截止時間到、結單後的統計（從 app.js 拿函式出來測）
const test = require('node:test');
const assert = require('node:assert');
const { loadApp } = require('./load');

const NAMES = ['orderHasLines_', 'readMark_', 'api', 'menusOf_', 'applyMenuList_', 'syncMenuEntry_', 'reloadMenus_', 'pastCutoff_', 'markClosed_', 'lateError_', 'checkCutoff_', 'autoRefresh_',
  'sumMenus_', 'pickSumMenu_', 'setSum_', 'loadSummary', 'showSum_', 'gotSum_', 'showSumView_', 'cleanWrite_', 'loadDebts_', 'setDebts_', 'payAllDebt_', 'openDebtMenu_', 'saveBootCache_', 'applyStatus_', 'closeMenu', 'timeText_', 'sameDay_'];
/** 每次呼叫後端都先停住，測試自己決定什麼時候、用什麼資料回應：calls[i].ok(資料) */
function load(state, opt) {
  opt = opt || {};
  const calls = [], log = [], timers = [];
  const S = Object.assign({ user: { userId: 'Uboss' }, tab: 'order', adminView: 'summary', menuList: [], menu: null, myOrder: null, menus: [], sum: null, sums: {}, sumMenuId: '', orderAt: 0, isOwner: false, sumAll: false }, state);
  const env = {
    S, WRITES_: ['saveOrder', 'cancelOrder', 'claimPaid', 'setPaid', 'setPaidAll', 'closeMenu', 'reopenMenu'], writes_: 0, writeSeq_: 0, refreshDue_: false,
    netRetry_: (action, once) => once(0), apiOnce_: (action, data) => new Promise((ok, no) => calls.push({ action, data, ok, no })),
    document: { visibilityState: 'visible' }, window: { scrollTo() {} }, localStorage: { getItem: () => '', setItem: (k, v) => log.push(v) }, BOOT_KEY: 'boot', money: n => '$' + n, LAST_MENU_KEY: 'x', SUM_ALL_KEY: 'y',
    sheetOpen_: () => !!opt.sheet, callSheetOpen_: () => !!opt.callSheet, callSheet_: () => log.push('callSheet'), render: () => log.push('render'), toast: m => log.push(m), confirm: () => true,
    busy_: p => p, deepMenuId_: () => '', setTimeout: (f, ms) => { timers.push([f, ms]); },
    setMenu: (m, o) => { S.menu = m; S.myOrder = o; }
  };
  return Object.assign(loadApp(NAMES, env), { S, calls, log, timers, opt, env });
}
const tick = () => new Promise(r => setImmediate(r));
const M = (id, o) => Object.assign({ menuId: id, store: id, open: true, cutoff: Date.now() + 3600e3, cutoffText: '' }, o);
const L = (...ms) => ({ menus: ms.map(m => ({ menu: m, myOrder: null })) });
const SUM = (m, text) => ({ menu: m, summary: { people: [] }, callText: text });

test('切回頁面：超過 1 分鐘才更新，留在正在看的那份菜單', async () => {
  const a = load({ menuList: L(M('A'), M('B')).menus, menu: M('B'), orderAt: Date.now() - 30e3 });
  a.autoRefresh_(60000);
  assert.strictEqual(a.calls.length, 0);
  a.S.orderAt = Date.now() - 61e3;
  a.autoRefresh_(60000); a.autoRefresh_(60000); // visibilitychange、focus 會一起來，只抓一次
  assert.deepStrictEqual(a.calls.map(c => [c.action, c.data.menuId]), [['getMenu', 'B']]);
  a.calls[0].ok(L(M('A'), M('B', { cutoffText: '新時間' })));
  await tick();
  assert.strictEqual(a.S.menu.menuId, 'B');
  assert.strictEqual(a.S.menu.cutoffText, '新時間');
});

test('開著視窗、正在送出、頁面在背景：先不更新，之後補', async () => {
  const a = load({ menu: M('A') }, { sheet: true });
  a.autoRefresh_(0);
  assert.strictEqual(a.calls.length, 0);
  assert.strictEqual(a.$('refreshDue_'), true);
  a.opt.sheet = false;
  a.env.document.visibilityState = 'hidden'; a.autoRefresh_(0);
  assert.strictEqual(a.calls.length, 0);
  a.env.document.visibilityState = 'visible'; a.autoRefresh_(60000);
  assert.strictEqual(a.calls.length, 1);
});

test('更新途中送出訂單：晚到的舊資料不能把剛送出的訂單蓋掉', async () => {
  const a = load({ menuList: L(M('A')).menus, menu: M('A') });
  a.reloadMenus_();
  a.api('saveOrder', {});
  a.S.myOrder = { amount: 100 };
  a.calls[1].ok({}); await tick();
  a.calls[0].ok(L(M('A'))); await tick(); // 送出前讀的：沒有訂單
  assert.deepStrictEqual(a.S.myOrder, { amount: 100 });
  assert.strictEqual(a.$('refreshDue_'), true);
});

test('開頁資料晚到、期間剛送出訂單：留畫面上的訂單', () => {
  const a = load({ menuList: L(M('A')).menus, menu: M('A'), myOrder: { amount: 100 } });
  a.applyMenuList_(L(M('A')), 'A', true);
  assert.deepStrictEqual(a.S.myOrder, { amount: 100 });
});

test('截止時間到：清單和統計都改成已截止，過幾秒再抓一次', () => {
  const past = { cutoff: Date.now() - 1 };
  const a = load({ menuList: L(M('A', past), M('B')).menus, menus: [M('A', past), M('B')], sum: SUM(M('A', past), '舊'), sumMenuId: 'A' });
  a.S.menu = a.S.menuList[0].menu;
  assert.strictEqual(a.checkCutoff_(), true);
  assert.deepStrictEqual([a.S.menu.open, a.S.menuList[1].menu.open, a.S.menus[0].open, a.S.sum.menu.open, a.S.sum.wait], [false, true, false, false, true]);
  assert.strictEqual(a.checkCutoff_(), false); // 只處理一次
  assert.strictEqual(a.timers.length, 1);
  assert.ok(a.timers[0][1] >= 2000 && a.timers[0][1] <= 12000);
  a.timers[0][0]();
  assert.strictEqual(a.calls[0].action, 'getMenu');
});

test('後端說已經截止：畫面跟著改；斷線不算', () => {
  const a = load({ menuList: L(M('A')).menus });
  a.S.menu = a.S.menuList[0].menu;
  assert.strictEqual(a.lateError_(Object.assign(new Error('網路不穩，截止'), { net: true }), 'A'), false);
  assert.strictEqual(a.S.menu.open, true);
  assert.strictEqual(a.lateError_(new Error('已經截止囉，不能再修改。'), 'A'), true);
  assert.strictEqual(a.S.menu.open, false);
});

test('結單：一趟就變成已截止、留在同一份，最後的數字到之前標成還沒讀到', async () => {
  const A = M('A'), B = M('B');
  const a = load({ tab: 'admin', menus: [Object.assign({}, A), Object.assign({}, B)], menuList: L(A, B).menus, menu: A, sum: SUM(A, '舊的'), sumMenuId: 'A' });
  a.closeMenu();
  a.calls[0].ok({ menu: M('A', { open: false }) }); await tick();
  assert.deepStrictEqual([a.S.sumMenuId, a.S.sum.menu.open, a.S.sum.wait, a.S.sum.callText], ['A', false, true, '舊的']);
  assert.deepStrictEqual([a.S.menus[0].open, a.S.menuList[0].menu.open, a.S.menu.open], [false, false, false]);
  assert.deepStrictEqual(a.calls.map(c => c.action), ['closeMenu', 'getSummary']); // 不再抓 listMenus、getMenu
  a.calls[1].ok(SUM(M('A', { open: false }), '最後的')); await tick();
  assert.deepStrictEqual([a.S.sum.callText, !!a.S.sum.wait, a.S.sumMenuId], ['最後的', false, 'A']);
  a.pickSumMenu_(true); // 之後清單更新，也不會自己跳到開放中的 B
  assert.strictEqual(a.S.sumMenuId, 'A');
});

test('結單後最後的數字沒讀到：還是標成沒讀到，不能當成最後的', async () => {
  const A = M('A');
  const a = load({ tab: 'admin', menus: [A], sum: SUM(A, '舊的'), sumMenuId: 'A' });
  a.closeMenu();
  a.calls[0].ok({ menu: M('A', { open: false }) }); await tick();
  a.calls[1].no(new Error('網路不穩')); await tick();
  assert.strictEqual(a.S.sum.wait, true);
  assert.strictEqual(a.S.sumLoading, false);
});

test('讀統計途中按了確認收款：舊的那份丟掉，存好後重讀', async () => {
  const A = M('A');
  const a = load({ tab: 'admin', menus: [A], sum: SUM(A, '1'), sumMenuId: 'A' });
  a.loadSummary();
  a.api('setPaid', {});
  a.calls[0].ok(SUM(A, '按之前的')); await tick();
  assert.strictEqual(a.S.sum.callText, '1');
  assert.strictEqual(a.calls.length, 2); // 還在存，先等
  a.calls[1].ok({}); await tick();
  a.timers.forEach(t => t[0]());
  assert.strictEqual(a.calls[2].action, 'getSummary');
  a.calls[2].ok(SUM(A, '按之後的')); await tick();
  assert.strictEqual(a.S.sum.callText, '按之後的');
});

test('報給店家的視窗開著時截止：照樣讀最後的數字，視窗跟著更新；別的視窗開著就先等', async () => {
  const past = { cutoff: Date.now() - 1 };
  const run = async callSheet => {
    const a = load({ tab: 'admin', menus: [M('A', past)], sum: SUM(M('A', past), '舊的'), sumMenuId: 'A' }, { sheet: true, callSheet });
    a.checkCutoff_(); a.timers[0][0]();
    if (a.calls.length) { a.calls[0].ok(SUM(M('A', { open: false }), '最後的')); await tick(); }
    return [a.calls.length, a.S.sum.callText, a.log.filter(x => x === 'callSheet').length];
  };
  assert.deepStrictEqual(await run(true), [1, '最後的', 3]); // 截止、開始讀、讀到，各更新一次
  assert.deepStrictEqual(await run(false), [0, '舊的', 0]);
});

test('換看另一份：看過的先顯示剛剛的數字；沒看過的不會留著上一份的', async () => {
  const A = M('A'), B = M('B');
  const a = load({ tab: 'admin', menus: [A, B], sumMenuId: 'A' });
  a.loadSummary(); a.calls[0].ok(SUM(A, 'A 的')); await tick();
  a.showSum_('B');
  assert.strictEqual(a.S.sum, null);
  a.calls[1].ok(SUM(B, 'B 的')); await tick();
  a.showSum_('A');
  assert.strictEqual(a.S.sum.callText, 'A 的');
  a.showSum_('B');
  a.calls[2].ok(SUM(A, '晚到的 A')); await tick(); // 已經改看 B
  assert.strictEqual(a.S.sum.callText, 'B 的');
});

test('等結單的時候換看別份：不要打開別份的叫餐視窗', async () => {
  const a = load({ tab: 'admin', menus: [M('A'), M('B')], sum: SUM(M('A'), 'A 的'), sumMenuId: 'A' });
  a.closeMenu(true);
  a.showSum_('B');
  a.calls[0].ok({ menu: M('A', { open: false }) }); await tick();
  assert.ok(!a.log.includes('callSheet'));
  assert.deepStrictEqual([a.S.sumMenuId, a.S.menus[0].open], ['B', false]);
});

test('剛打開、還沒看統計：清單更新後改挑開放中的', () => {
  const a = load({ menus: [M('A', { open: false }), M('B')], sumMenuId: 'A' });
  a.pickSumMenu_(true);
  assert.strictEqual(a.S.sumMenuId, 'B');
});

test('結單的回應帶最後統計：一趟就好，不再抓；結單途中又存了別的就不能用那份，改成重抓', async () => {
  const A = M('A'), closed = () => SUM(M('A', { open: false }), '最後的');
  let a = load({ tab: 'admin', menus: [A], sum: SUM(A, '舊的'), sumMenuId: 'A' });
  a.closeMenu(true); a.calls[0].ok(closed()); await tick();
  assert.deepStrictEqual([a.calls.length, a.S.sum.callText, !!a.S.sum.wait, a.S.sum.menu.open], [1, '最後的', false, false]);
  assert.ok(a.log.includes('callSheet'));
  a = load({ tab: 'admin', menus: [A], sum: SUM(A, '舊的'), sumMenuId: 'A' });
  a.closeMenu(); a.api('setPaid', {});
  a.calls[0].ok(closed()); await tick();
  assert.deepStrictEqual([a.S.sum.callText, a.S.sum.wait], ['舊的', true]);
  assert.strictEqual(a.calls[2].action, 'getSummary');
});

test('開頁帶回的統計：馬上看得到，15 秒內不重抓；存進手機的資料沒有統計', () => {
  const a = load({ tab: 'admin', menus: [M('A')] });
  a.gotSum_(SUM(M('A'), '開頁給的')); a.pickSumMenu_(true); a.showSumView_();
  assert.deepStrictEqual([a.calls.length, a.S.sum.callText], [0, '開頁給的']);
  a.S.sum.wait = true; a.showSumView_(); // 截止了、最後數字還沒讀到：一定要抓
  assert.strictEqual(a.calls[0].action, 'getSummary');
  a.gotSum_(undefined); // 舊後端沒有給
  const r = { menus: [], admin: { menus: [1], sum: SUM(M('A'), '同事的訂單') } };
  a.saveBootCache_(r);
  assert.ok(!/同事的訂單/.test(a.log.at(-1)) && /"menus":\[1\]/.test(a.log.at(-1)));
  assert.ok(r.admin.sum, '畫面用的那份還在');
});

const DEBTS = () => ({ due: 300, claimed: 0, refund: 10, days: 60, people: [{ userId: 'U1', name: '小美', due: 300, refund: 10, items: [
  { menuId: 'A', store: '一', dateText: '12/24', at: 1, amount: 100, due: 100, refund: 0 }, { menuId: 'B', store: '二', dateText: '12/25', at: 2, amount: 250, due: 200, refund: 0 }, { menuId: 'C', store: '三', dateText: '12/25', at: 3, amount: 5, due: 0, refund: 10 }] }] });

test('欠款總表：全部收到送出畫面上的訂單金額（要退的不送），單份統計之後要重抓；失敗就重讀', async () => {
  const a = load({ tab: 'admin', sumMode: 'debts', sum: SUM(M('A'), ''), sums: { A: 1 }, debts: DEBTS() });
  a.payAllDebt_('U1');
  assert.deepStrictEqual(a.calls[0].data, { userId: 'U1', items: [{ menuId: 'A', amount: 100 }, { menuId: 'B', amount: 250 }] });
  a.calls[0].ok({ debts: { people: [] } }); await tick();
  assert.deepStrictEqual([a.S.debts.people.length, a.S.sum.at, a.S.sums, a.calls.length], [0, 0, {}, 1]);
  a.S.debts = DEBTS(); a.payAllDebt_('U1');
  a.calls[1].no(new Error('剛剛改過')); await tick();
  assert.strictEqual(a.calls[2].action, 'listDebts');
  assert.strictEqual(a.S.debts.people.length, 1);
});

test('欠款總表：舊後端提示先重新部署；自動更新抓欠款不抓統計', async () => {
  const a = load({ tab: 'admin', sumMode: 'debts' });
  a.autoRefresh_(60000); a.autoRefresh_(60000);
  assert.deepStrictEqual(a.calls.map(c => c.action), ['listDebts']);
  a.calls[0].no(new Error('未知的動作：listDebts')); await tick();
  assert.match(a.S.debtsErr, /重新部署/);
  assert.strictEqual(a.S.debtsLoading, false);
});

test('從欠款點進很舊的菜單：清單裡沒有也停在那份，換看別份後就不列', () => {
  const a = load({ tab: 'admin', sumMode: 'debts', menus: [M('Z', { payOwner: 'Uboss' })], debts: DEBTS() });
  a.openDebtMenu_('U1', 'A');
  assert.deepStrictEqual([a.S.sumMode, a.S.sumMenuId, a.calls[0].data.menuId], ['menu', 'A', 'A']);
  a.pickSumMenu_(true);
  assert.strictEqual(a.S.sumMenuId, 'A');
  a.showSum_('Z');
  assert.deepStrictEqual(a.sumMenus_().map(m => m.menuId), ['Z']);
});
