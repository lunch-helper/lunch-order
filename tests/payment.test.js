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
// 約 70KB 的假圖片（base64 字元）
const bigImage = (n) => 'data:image/jpeg;base64,' + 'QUJD'.repeat(Math.ceil(n / 4)).slice(0, n);

test('Core：付款狀態、圖片驗證、分段、備註整理', () => {
  assert.strictEqual(C.payStatusOf_({ paid: true }), 'confirmed');
  assert.strictEqual(C.payStatusOf_({ paid: 'TRUE' }), 'confirmed');
  assert.strictEqual(C.payStatusOf_({ paid: false, claimedAt: 123 }), 'claimed');
  assert.strictEqual(C.payStatusOf_({ paid: false }), 'unpaid');
  assert.strictEqual(C.payStatusOf_({ paid: true, claimedAt: 5 }), 'confirmed', '已確認優先');
  assert.ok(C.validatePayImage_('data:image/png;base64,iVBORw0KGgo='));
  assert.throws(() => C.validatePayImage_('data:text/html;base64,AAAA'), /圖片格式/);
  assert.throws(() => C.validatePayImage_('javascript:alert(1)'), /圖片格式/);
  assert.throws(() => C.validatePayImage_('data:image/png;base64,<script>'), /圖片格式/);
  assert.throws(() => C.validatePayImage_(bigImage(140000)), /太大/);
  assert.deepStrictEqual(C.splitChunks_('abcdefg', 3), ['abc', 'def', 'g']);
  assert.throws(() => C.cleanPayInput_({ label: '  ' }), /名稱/);
  assert.deepStrictEqual(C.cleanPayInput_({ label: ' 街口  ', note: ' 玉山 808 \r\n\n 1234-5678 ' }), { label: '街口', note: '玉山 808\n1234-5678' });
});

const items = C.normalizeItems_([{ name: 'A', price: 100 }]);
function ord(uid, name, paid, claimedAt) { return { userId: uid, name, lines: C.sanitizeLines_([{ itemId: 'i1', qty: 1 }], items).lines, paid, claimedAt, updatedAt: 1 }; }

test('Core：統計的三種付款狀態、金額、分享名單', () => {
  const s = C.computeSummary_(items, [ord('U1', '小美', true, 0), ord('U2', '阿明', false, 999), ord('U3', '佳玲', false, 0), ord('U4', '志豪', false, 0)]);
  assert.deepStrictEqual(s.people.map(p => p.payStatus), ['confirmed', 'claimed', 'unpaid', 'unpaid']);
  assert.strictEqual(s.grandTotal, 400);
  assert.strictEqual(s.confirmedTotal, 100);
  assert.strictEqual(s.paidTotal, 100);
  assert.strictEqual(s.claimedTotal, 100);
  assert.strictEqual(s.noneTotal, 200);
  assert.strictEqual(s.unpaidTotal, 300, '未確認 = 自稱已付 + 未付');
  assert.strictEqual(s.paidCount, 1); assert.strictEqual(s.claimedCount, 1); assert.strictEqual(s.noneCount, 2);
  const menu = { store: '好味便當', cutoff: Date.UTC(2026, 11, 9, 2, 30) };
  const t = C.buildUnpaidText_(menu, s);
  assert.match(t, /還沒付款（2 人）\n・佳玲 \$100\n・志豪 \$100/);
  assert.match(t, /等我確認（1 人）\n・阿明 \$100/);
  assert.doesNotMatch(t, /小美/);
  const all = C.buildUnpaidText_(menu, C.computeSummary_(items, [ord('U1', '小美', true, 0)]));
  assert.match(all, /大家都付清/);
  assert.match(C.buildStatsText_(menu, s, false), /🟡 阿明/);
});

test('收款方式：只有管理員能改，使用者可以讀', () => {
  const { api } = setup();
  assert.match(api('tokA', 'savePayMethod', { label: 'LINE Pay', note: 'x' }).error, /只有管理員/);
  assert.match(api('tokA', 'deletePayMethod', { payId: 'x' }).error, /只有管理員/);
  assert.deepStrictEqual(api('tokA', 'getPayInfo').methods, []);
});

test('收款方式：存圖片（分段存進試算表、讀回來一模一樣）、編輯、刪除、數量上限', () => {
  const { api, gas } = setup();
  const img = bigImage(100000); // 要切成 3 段
  const r = api('tokAdmin', 'savePayMethod', { label: 'LINE Pay', note: 'ID：abc', imageData: img });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.methods.length, 1);
  assert.strictEqual(r.methods[0].image, img);
  assert.ok(gas.sheets.Payments, '第一次儲存時自動建立 Payments 工作表');
  const row = gas.sheets.Payments.data[1];
  assert.ok(row.slice(5).every(c => typeof c === 'string' && c.length <= 45001), '每格不超過試算表上限');
  assert.strictEqual(row[5][0], 'x');
  // 有點餐的使用者讀得到
  const mm = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: '飯', price: 100 }] }).menu;
  api('tokA', 'saveOrder', { menuId: mm.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  assert.strictEqual(api('tokA', 'getPayInfo').methods[0].image, img);
  // 編輯：不給圖片 → 保留
  const payId = r.methods[0].payId;
  let e = api('tokAdmin', 'savePayMethod', { payId, label: 'LINE Pay（小林）', note: '備註改了' });
  assert.strictEqual(e.methods[0].label, 'LINE Pay（小林）');
  assert.strictEqual(e.methods[0].image, img);
  // 換成短圖片：舊的分段要清乾淨
  e = api('tokAdmin', 'savePayMethod', { payId, label: 'LINE Pay', imageData: 'data:image/png;base64,iVBORw0KGgo=' });
  assert.strictEqual(e.methods[0].image, 'data:image/png;base64,iVBORw0KGgo=');
  assert.strictEqual(gas.sheets.Payments.data[1][6], '');
  // 移除圖片：沒備註就不行，有備註可以
  assert.match(api('tokAdmin', 'savePayMethod', { payId, label: 'LINE Pay', removeImage: true }).error, /至少/);
  e = api('tokAdmin', 'savePayMethod', { payId, label: '銀行轉帳', note: '玉山 808\n1234', removeImage: true });
  assert.strictEqual(e.methods[0].image, ''); assert.strictEqual(e.methods[0].note, '玉山 808\n1234');
  // 驗證
  assert.match(api('tokAdmin', 'savePayMethod', { label: 'x', imageData: 'data:text/html;base64,AAAA' }).error, /圖片格式/);
  assert.match(api('tokAdmin', 'savePayMethod', { label: '', note: 'x' }).error, /名稱/);
  assert.match(api('tokAdmin', 'savePayMethod', { payId: 'nope', label: 'x', note: 'y' }).error, /找不到/);
  // 數量上限
  for (let i = 0; i < 5; i++) assert.ok(api('tokAdmin', 'savePayMethod', { label: 'M' + i, note: 'n' }).ok);
  assert.match(api('tokAdmin', 'savePayMethod', { label: '第七個', note: 'n' }).error, /最多 6 個/);
  // 刪除
  assert.strictEqual(api('tokAdmin', 'deletePayMethod', { payId }).methods.length, 5);
  assert.match(api('tokAdmin', 'deletePayMethod', { payId }).error, /找不到/);
});

function publishAndOrder(api) {
  const pub = api('tokAdmin', 'publishMenu', { store: '好味', cutoff: future(), items: [{ name: '雞腿飯', price: 110 }, { name: '紅茶', price: 25 }] });
  const menuId = pub.menu.menuId;
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1 }, { itemId: 'i2', qty: 1 }] });
  api('tokB', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 2 }] });
  return menuId;
}

test('我付了：自稱已付 → 可取消；管理員確認後不能取消；金額變動會重設', () => {
  const { api } = setup();
  const menuId = publishAndOrder(api);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'unpaid');
  const t0 = Date.now();
  let r = api('tokA', 'claimPaid', { menuId });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.myOrder.payStatus, 'claimed');
  assert.ok(r.myOrder.claimedAt >= t0);
  const first = r.myOrder.claimedAt;
  assert.strictEqual(api('tokA', 'claimPaid', { menuId }).myOrder.claimedAt, first, '重複按不會更新時間');
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'claimed');

  // 管理員看到三種狀態與金額
  let s = api('tokAdmin', 'getSummary', { menuId }).summary;
  const byName = n => s.people.find(p => p.name === n);
  assert.strictEqual(byName('小美').payStatus, 'claimed');
  assert.strictEqual(byName('阿明').payStatus, 'unpaid');
  assert.strictEqual(s.grandTotal, 355);
  assert.strictEqual(s.claimedTotal, 135);
  assert.strictEqual(s.noneTotal, 220);
  assert.strictEqual(s.confirmedTotal, 0);

  // 取消
  r = api('tokA', 'claimPaid', { menuId, claimed: false });
  assert.strictEqual(r.myOrder.payStatus, 'unpaid');
  api('tokA', 'claimPaid', { menuId });

  // 管理員確認 / 取消確認
  r = api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true });
  assert.strictEqual(r.payStatus, 'confirmed');
  s = api('tokAdmin', 'getSummary', { menuId }).summary;
  assert.strictEqual(s.confirmedTotal, 135); assert.strictEqual(s.claimedTotal, 0); assert.strictEqual(s.unpaidTotal, 220);
  assert.ok(s.people.find(p => p.name === '小美').confirmedAt > 0);
  const mine = api('tokA', 'getMenu').myOrder;
  assert.strictEqual(mine.payStatus, 'confirmed');
  assert.match(api('tokA', 'claimPaid', { menuId, claimed: false }).error, /已經確認收款/);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'confirmed');

  r = api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: false });
  assert.strictEqual(r.payStatus, 'claimed', '取消確認後回到「自稱已付」');
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'claimed');

  // 改訂單金額 → 重設
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'unpaid');
  // 不能替別人按
  assert.match(api('tokA', 'claimPaid', { menuId: 'nope' }).error, /找不到/);
  const c = setup(); const other = c.api('tokAdmin', 'publishMenu', { store: 'x', cutoff: future(), items: [{ name: 'a', price: 1 }] }).menu.menuId;
  assert.match(c.api('tokB', 'claimPaid', { menuId: other }).error, /還沒有訂單/);
});

test('截止後仍可以按「我付了」', () => {
  const { api, gas } = setup();
  const menuId = publishAndOrder(api);
  api('tokAdmin', 'closeMenu', { menuId });
  assert.strictEqual(api('tokB', 'claimPaid', { menuId }).myOrder.payStatus, 'claimed');
});

test('向下相容：舊的 Orders 工作表（只有 7 欄）自動補欄位，舊訂單照常運作', () => {
  const { api, gas } = setup(g => {
    // 模擬舊版試算表：Menus 有一份菜單，Orders 只有舊的 7 個欄位，其中一人已勾選已付
    const mk = (name) => { const ss = g.globals.SpreadsheetApp.getActiveSpreadsheet(); return ss.insertSheet(name); };
    const menus = mk('Menus');
    menus.appendRow(['menuId', 'createdAt', 'store', 'phone', 'cutoff', 'status', 'itemsJson', 'createdBy', 'note']);
    menus.appendRow(['mold', Date.now() - 1000, '舊店', '', Date.now() + 3600e3, 'open', JSON.stringify([{ id: 'i1', name: '雞腿飯', price: 110, category: '', options: [] }]), 'Uadmin', '']);
    const orders = mk('Orders');
    orders.appendRow(['menuId', 'userId', 'displayName', 'linesJson', 'amount', 'updatedAt', 'paid']);
    const line = [{ itemId: 'i1', name: '雞腿飯', option: '', unitPrice: 110, qty: 1, note: '', subtotal: 110 }];
    orders.appendRow(['mold', 'Ua', '小美', JSON.stringify(line), 110, 5, true]);
    orders.appendRow(['mold', 'Ub', '阿明', JSON.stringify(line), 110, 6, false]);
    const stores = mk('Stores');
    stores.appendRow(['storeId', 'name', 'phone', 'itemsJson', 'createdAt', 'updatedAt']);
  });
  // 舊資料的 paid=TRUE 當作「已確認」
  let s = api('tokAdmin', 'getSummary', { menuId: 'mold' }).summary;
  assert.deepStrictEqual(s.people.map(p => p.name + ':' + p.payStatus), ['小美:confirmed', '阿明:unpaid']);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'confirmed');
  // 阿明按「我付了」→ 第一次寫入時補上標題
  const r = api('tokB', 'claimPaid', { menuId: 'mold' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(gas.sheets.Orders.data[0], ['menuId', 'userId', 'displayName', 'linesJson', 'amount', 'updatedAt', 'paid', 'claimedAt', 'confirmedAt', 'paidAmount']);
  s = api('tokAdmin', 'getSummary', { menuId: 'mold' }).summary;
  assert.deepStrictEqual(s.people.map(p => p.payStatus), ['confirmed', 'claimed']);
  // 舊店家工作表不受影響
  assert.deepStrictEqual(api('tokAdmin', 'listStores').stores, []);
  assert.ok(api('tokAdmin', 'saveStore', { name: 'S', items: [{ name: 'a', price: 1 }] }).ok);
  // 新訂單照常
  assert.ok(api('tokA', 'saveOrder', { menuId: 'mold', lines: [{ itemId: 'i1', qty: 2 }] }).ok);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'unpaid');
});

test('Webhook 統計文字含三種狀態', () => {
  const { api, gas } = setup();
  const menuId = publishAndOrder(api);
  api('tokA', 'claimPaid', { menuId });
  api('tokAdmin', 'setPaid', { menuId, userId: 'Ub', paid: true });
  const s = api('tokAdmin', 'getSummary', { menuId });
  assert.match(s.callText, /總金額 \$355/);
});

test('Core：LINE Pay 轉帳按鈕欄位（沒送就不放，關掉時清掉名字）', () => {
  assert.deepStrictEqual(C.cleanPayInput_({ label: 'LINE Pay', linePay: true, linePayName: '  王 小明 ' }), { label: 'LINE Pay', note: '', linePay: true, linePayName: '王 小明' });
  assert.deepStrictEqual(C.cleanPayInput_({ label: 'LINE Pay', linePay: false, linePayName: '王小明' }), { label: 'LINE Pay', note: '', linePay: false, linePayName: '' });
  assert.ok(!('linePay' in C.cleanPayInput_({ label: 'LINE Pay', note: 'x' })), '舊版網頁沒送就不放');
});

test('收款方式：LINE Pay 轉帳按鈕（只開按鈕不用圖片、舊版網頁編輯時保留、開頁清單也有）', () => {
  const { gas, api } = setup((g) => {
    // 舊的試算表：只有 8 欄標題、一筆舊資料
    const sh = g.globals.SpreadsheetApp.getActiveSpreadsheet().insertSheet('Payments');
    sh.data.push(['payId', 'label', 'note', 'createdAt', 'updatedAt', 'img1', 'img2', 'img3']);
    sh.data.push(['pold', '銀行', '帳號 123', 1, 1, '', '', '']);
  });
  let r = api('tokAdmin', 'getPayInfo');
  assert.strictEqual(r.methods[0].linePay, false, '舊資料沒有這欄 → 不顯示按鈕');
  assert.strictEqual(r.methods[0].linePayName, '');
  // 只開 LINE Pay 按鈕，沒有圖片也沒有備註 → 可以存
  r = api('tokAdmin', 'savePayMethod', { label: 'LINE Pay', linePay: true, linePayName: '小林' });
  assert.ok(r.ok, r.error);
  const lp = r.methods.find(m => m.label === 'LINE Pay');
  assert.strictEqual(lp.linePay, true); assert.strictEqual(lp.linePayName, '小林');
  assert.deepStrictEqual(gas.sheets.Payments.data[0].slice(8), ['linePay', 'linePayName', 'ownerId'], '舊試算表自動補標題');
  // 有點餐的同事開頁（不含圖片的清單）也拿得到
  const mm = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: '飯', price: 100 }] }).menu;
  api('tokA', 'saveOrder', { menuId: mm.menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  const meta = api('tokA', 'getPayInfo', { lazyPayImages: true }).methods.find(m => m.payId === lp.payId);
  assert.strictEqual(meta.linePay, true); assert.strictEqual(meta.linePayName, '小林');
  // 舊版網頁編輯（沒送 linePay）→ 保留
  r = api('tokAdmin', 'savePayMethod', { payId: lp.payId, label: 'LINE Pay 轉帳', note: '謝謝' });
  assert.ok(r.ok, r.error);
  let m = r.methods.find(x => x.payId === lp.payId);
  assert.strictEqual(m.linePay, true); assert.strictEqual(m.linePayName, '小林');
  // 關掉按鈕，又沒圖片沒備註 → 不行
  assert.match(api('tokAdmin', 'savePayMethod', { payId: lp.payId, label: 'LINE Pay', note: '', linePay: false }).error, /至少/);
  // 關掉按鈕但有備註 → 可以，名字清掉，開頁清單也跟著更新（快取有清）
  r = api('tokAdmin', 'savePayMethod', { payId: lp.payId, label: 'LINE Pay', note: '謝謝', linePay: false });
  m = r.methods.find(x => x.payId === lp.payId);
  assert.strictEqual(m.linePay, false); assert.strictEqual(m.linePayName, '');
  assert.strictEqual(api('tokA', 'getPayInfo', { lazyPayImages: true }).methods.find(x => x.payId === lp.payId).linePay, false);
});

test('Core：已付金額、差額、退款（加點只補差額、改少要退、舊資料照舊）', () => {
  // 舊資料：沒有 paidAmount，已確認 = 收到整筆
  assert.deepStrictEqual(C.payBalance_({ amount: 400, paid: true }), { paidAmount: 400, due: 0, refund: 0 });
  assert.deepStrictEqual(C.payBalance_({ amount: 400, paid: false }), { paidAmount: 0, due: 400, refund: 0 });
  // 加點：已付 400，現在 540
  const add = { amount: 540, paidAmount: 400, paid: false, claimedAt: 0 };
  assert.deepStrictEqual(C.payBalance_(add), { paidAmount: 400, due: 140, refund: 0 });
  assert.strictEqual(C.payStatusOf_(add), 'unpaid');
  assert.strictEqual(C.payStatusOf_(Object.assign({}, add, { claimedAt: 9 })), 'claimed');
  // 改少：已付 400，現在 300 → 已確認，要退 100
  const less = { amount: 300, paidAmount: 400 };
  assert.strictEqual(C.payStatusOf_(less), 'confirmed');
  assert.strictEqual(C.payBalance_(less).refund, 100);
  // 訂單改了以後的付款欄位
  assert.deepStrictEqual(C.carryPayment_({ amount: 400, paid: true, confirmedAt: 7, claimedAt: 3 }, 540), { paidAmount: 400, paid: false, claimedAt: 0, confirmedAt: 7 });
  assert.deepStrictEqual(C.carryPayment_({ amount: 400, paid: false, claimedAt: 3 }, 400), { paidAmount: 0, paid: false, claimedAt: 3, confirmedAt: 0 }, '金額沒變，「我付了」保留');
  assert.deepStrictEqual(C.carryPayment_(null, 100), { paidAmount: 0, paid: false, claimedAt: 0, confirmedAt: 0 });

  // 統計：總額 = 已確認 + 自稱已付 + 未付；要退的另外算
  const two = C.sanitizeLines_([{ itemId: 'i1', qty: 2 }], items).lines;
  const s = C.computeSummary_(items, [
    { userId: 'U1', name: '小美', lines: two, amount: 200, paidAmount: 100, updatedAt: 1 },              // 加點，差 100
    { userId: 'U2', name: '阿明', lines: two, amount: 200, paidAmount: 100, claimedAt: 5, updatedAt: 2 }, // 補了差額，等確認
    { userId: 'U3', name: '佳玲', lines: [], amount: 0, paidAmount: 100, paid: true, updatedAt: 3 }        // 取消，要退
  ]);
  assert.strictEqual(s.grandTotal, 400);
  assert.strictEqual(s.confirmedTotal, 200);
  assert.strictEqual(s.claimedTotal, 100);
  assert.strictEqual(s.noneTotal, 100);
  assert.strictEqual(s.refundTotal, 100); assert.strictEqual(s.refundCount, 1);
  assert.strictEqual(s.personCount, 2);
  assert.strictEqual(s.paidCount, 0, '取消的人不算已付人數');
  const menu = { store: '好味便當', cutoff: Date.UTC(2026, 11, 9, 2, 30) };
  const t = C.buildUnpaidText_(menu, s);
  assert.match(t, /還沒付款（1 人）\n・小美 \$100（已付 \$100，補差額）/);
  assert.match(t, /等我確認（1 人）\n・阿明 \$100（已付 \$100，補差額）/);
  assert.match(t, /我會退款（1 人）\n・佳玲 退 \$100/);
  const st = C.buildStatsText_(menu, s, false);
  assert.match(st, /小美 \$200（已付 \$100，差 \$100）/);
  assert.match(st, /佳玲 \$0（要退 \$100）：（已取消訂單）/);
});

test('付款：確認 $400 後加點 $140 → 只要補 $140；確認後已付 $540；改少要退；舊資料加點也算得對', () => {
  const { api, gas } = setup();
  const pub = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: 'A', price: 400 }, { name: 'B', price: 140 }] });
  const menuId = pub.menu.menuId, [a, b] = pub.menu.items.map(i => i.id);
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: a, qty: 1 }] });
  api('tokA', 'claimPaid', { menuId });
  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true }).ok);
  // 加點
  let mo = api('tokA', 'saveOrder', { menuId, lines: [{ itemId: a, qty: 1 }, { itemId: b, qty: 1 }] }).myOrder;
  assert.deepStrictEqual([mo.amount, mo.paidAmount, mo.due, mo.payStatus], [540, 400, 140, 'unpaid']);
  let s = api('tokAdmin', 'getSummary', { menuId }).summary;
  assert.deepStrictEqual([s.confirmedTotal, s.noneTotal, s.people[0].due], [400, 140, 140]);
  // 補差額 → 我付了 → 確認
  mo = api('tokA', 'claimPaid', { menuId }).myOrder;
  assert.strictEqual(mo.payStatus, 'claimed');
  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true }).ok);
  mo = api('tokA', 'getMenu').myOrder;
  assert.deepStrictEqual([mo.paidAmount, mo.due, mo.payStatus], [540, 0, 'confirmed']);
  // 改少 → 要退 400，狀態仍是已確認
  mo = api('tokA', 'saveOrder', { menuId, lines: [{ itemId: b, qty: 1 }] }).myOrder;
  assert.deepStrictEqual([mo.amount, mo.refund, mo.payStatus], [140, 400, 'confirmed']);
  // 管理員按「已退款」（= 確認收款）→ 收到的錢 = 現在的金額
  api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true });
  mo = api('tokA', 'getMenu').myOrder;
  assert.deepStrictEqual([mo.paidAmount, mo.refund], [140, 0]);
  // 取消確認 → 歸零
  api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: false });
  assert.deepStrictEqual([api('tokA', 'getMenu').myOrder.paidAmount, api('tokA', 'getMenu').myOrder.due], [0, 140]);
  // 沒付過錢的人取消 → 直接刪掉
  api('tokB', 'saveOrder', { menuId, lines: [{ itemId: b, qty: 1 }] });
  assert.strictEqual(api('tokB', 'cancelOrder', { menuId }).myOrder, null);

  // 舊資料：paidAmount 欄空白、paid = TRUE（舊版確認的）→ 加點時當作已收 400
  const sh = gas.sheets.Orders;
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: a, qty: 1 }] });
  const row = sh.data.findIndex(r => r[1] === 'Ua');
  sh.data[row][6] = true; sh.data[row][9] = ''; // 模擬舊版：已確認 $400、沒有 paidAmount
  mo = api('tokA', 'saveOrder', { menuId, lines: [{ itemId: a, qty: 1 }, { itemId: b, qty: 1 }] }).myOrder;
  assert.deepStrictEqual([mo.paidAmount, mo.due], [400, 140]);
});

test('確認收款／已退款：畫面上的金額跟訂單不一樣（同事剛改過）就拒絕，不會照新金額記成已收', () => {
  const { api } = setup();
  const menuId = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: 'A', price: 100 }, { name: 'B', price: 50 }] }).menu.menuId;
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  // 管理員看到 $100，同事加點變 $150
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1 }, { itemId: 'i2', qty: 1 }] });
  assert.match(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true, amount: 100 }).error, /剛剛改過/);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.payStatus, 'unpaid');
  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true, amount: 150 }).ok);
  assert.strictEqual(api('tokA', 'getMenu').myOrder.paidAmount, 150);
  // 取消（待退 $150）→ 又重新點 $100；管理員照舊畫面（$0、待退款）按「已退款」→ 拒絕，不會把新訂單記成已付
  api('tokA', 'cancelOrder', { menuId });
  api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1 }] });
  assert.match(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true, amount: 0 }).error, /剛剛改過/);
  // 舊版網頁沒送 amount → 照舊
  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ua', paid: true }).ok);
});

test('單價不會是負的：減價規格打錯也一樣', () => {
  const items = C.normalizeItems_([{ name: '時價魚', price: null, options: '大, 小-10' }]);
  const r = C.sanitizeLines_([{ itemId: 'i1', option: '小', qty: 2 }], items);
  assert.strictEqual(r.lines[0].unitPrice, 0);
  assert.strictEqual(r.amount, 0);
  const ok = C.sanitizeLines_([{ itemId: 'i1', option: '小', qty: 1 }], C.normalizeItems_([{ name: '魚', price: 80, options: '大, 小-10' }]));
  assert.strictEqual(ok.amount, 70, '正常的減價規格照算');
});

test('結單沒指定菜單：用試算表裡最新的一份，不用快取', () => {
  const { api, gas } = setup();
  const m = api('tokAdmin', 'publishMenu', { store: '店', cutoff: future(), items: [{ name: 'A', price: 100 }] }).menu;
  api('tokA', 'getMenu'); // 快取起來
  // 別的地方直接改了試算表（例如另一個請求重新開放、改了截止時間）
  const row = gas.sheets.Menus.data[1];
  const newCutoff = Number(row[4]) + 3600e3;
  row[4] = newCutoff;
  const r = api('tokAdmin', 'closeMenu', {});
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.menu.menuId, m.menuId);
  assert.strictEqual(Number(gas.sheets.Menus.data[1][4]), newCutoff, '沒有把快取裡的舊截止時間寫回去');
  assert.strictEqual(gas.sheets.Menus.data[1][5], 'closed');
});
