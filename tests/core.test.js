const test = require('node:test');
const assert = require('node:assert');
const C = require('./load').loadCore();

const items = C.normalizeItems_([
  { name: '雞腿飯', price: 110, category: '便當', options: [{ name: '大', add: 10 }] },
  { name: ' 排骨飯 ', price: '$100元' },
  { name: '滷蛋', price: null },
  { name: '' },
  { name: '紅茶', price: 25, options: '無糖, 微糖、大杯+10' }
]);

test('normalizeItems_：重新編號、清理、價格與選項', () => {
  assert.strictEqual(items.length, 4);
  assert.deepStrictEqual(items.map(i => i.id), ['i1', 'i2', 'i3', 'i4']);
  assert.strictEqual(items[1].name, '排骨飯');
  assert.strictEqual(items[1].price, 100);
  assert.strictEqual(items[2].price, null);
  assert.deepStrictEqual(items[3].options, [{ name: '無糖', add: 0 }, { name: '微糖', add: 0 }, { name: '大杯', add: 10 }]);
});

test('toPrice_ / parseOptionsText_', () => {
  assert.strictEqual(C.toPrice_('１２０元'), 120);
  assert.strictEqual(C.toPrice_('時價'), null);
  assert.strictEqual(C.toPrice_(''), null);
  assert.deepStrictEqual(C.parseOptionsText_('大＋15，小-5'), [{ name: '大', add: 15 }, { name: '小', add: -5 }]);
  assert.strictEqual(C.optionsToText_([{ name: '大', add: 10 }, { name: '小', add: 0 }]), '大+10, 小');
});

test('sanitizeLines_：用菜單價格計算、合併相同備註、擋掉亂傳', () => {
  const r = C.sanitizeLines_([
    { itemId: 'i1', option: '大', qty: 1, note: ' 不要  香菜 ', unitPrice: 1 },
    { itemId: 'i1', option: '大', qty: 2, note: '不要 香菜' },
    { itemId: 'i2', qty: 1 }
  ], items);
  assert.strictEqual(r.lines.length, 2);
  assert.strictEqual(r.lines[0].qty, 3);
  assert.strictEqual(r.lines[0].unitPrice, 120);
  assert.strictEqual(r.lines[0].subtotal, 360);
  assert.strictEqual(r.amount, 460);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'zz', qty: 1 }], items), /找不到/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', qty: 0 }], items), /份數/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', qty: 1, option: '特大' }], items), /沒有「特大」/);
  assert.throws(() => C.sanitizeLines_('x', items), /格式/);
  assert.throws(() => C.sanitizeLines_([{ itemId: 'i1', qty: 30 }, { itemId: 'i1', qty: 30 }], items), /太多/);
  const unk = C.sanitizeLines_([{ itemId: 'i3', qty: 2 }], items);
  assert.strictEqual(unk.amount, 0);
  assert.strictEqual(unk.lines[0].priceUnknown, true);
});

function order(userId, name, lines, paid, t) {
  const r = C.sanitizeLines_(lines, items);
  return { userId, name, lines: r.lines, amount: r.amount, paid, updatedAt: t };
}

const orders = [
  order('U2', '阿明', [{ itemId: 'i2', qty: 1, note: '少飯' }, { itemId: 'i2', qty: 1 }], false, 200),
  order('U1', '小美', [{ itemId: 'i1', qty: 1, note: '不要香菜' }, { itemId: 'i4', option: '微糖', qty: 1 }], true, 100),
  order('U3', '佳玲', [{ itemId: 'i1', qty: 2, note: '不要香菜' }, { itemId: 'i1', qty: 1 }, { itemId: 'i1', option: '大', qty: 1 }], false, 300)
];

test('computeSummary_：品項依菜單順序、相同備註合併、每人金額、已付/未付', () => {
  const s = C.computeSummary_(items, orders);
  assert.deepStrictEqual(s.items.map(g => g.label + 'x' + g.qty), ['雞腿飯x4', '雞腿飯（大）x1', '排骨飯x2', '紅茶（微糖）x1']);
  const chicken = s.items[0];
  assert.strictEqual(chicken.plainQty, 1);
  assert.deepStrictEqual(chicken.notes.map(n => [n.note, n.qty, n.people.join(',')]), [['', 1, '佳玲'], ['不要香菜', 3, '小美,佳玲']]);
  assert.strictEqual(chicken.subtotal, 440);
  assert.deepStrictEqual(s.people.map(p => p.name + ':' + p.amount), ['小美:135', '阿明:200', '佳玲:450']);
  assert.strictEqual(s.grandTotal, 785);
  assert.strictEqual(s.totalQty, 8);
  assert.strictEqual(s.personCount, 3);
  assert.strictEqual(s.paidTotal, 135);
  assert.strictEqual(s.unpaidTotal, 650);
  assert.strictEqual(s.paidCount, 1);
  assert.strictEqual(s.hasUnknownPrice, false);
  // 每人金額加總 = 總金額 = 品項小計加總
  assert.strictEqual(s.people.reduce((a, p) => a + p.amount, 0), s.grandTotal);
  assert.strictEqual(s.items.reduce((a, g) => a + g.subtotal, 0), s.grandTotal);
});

test('computeSummary_：沒有訂單', () => {
  const s = C.computeSummary_(items, []);
  assert.strictEqual(s.items.length, 0);
  assert.strictEqual(s.grandTotal, 0);
  assert.match(C.buildCallText_({ store: 'A', cutoff: Date.UTC(2026, 11, 9, 2, 30) }, s), /沒有人點餐/);
});

test('buildCallText_ / buildStatsText_', () => {
  const menu = { store: '好味便當', cutoff: Date.UTC(2026, 11, 9, 2, 30) }; // 台灣 12/9 10:30
  const s = C.computeSummary_(items, orders);
  const t = C.buildCallText_(menu, s);
  assert.strictEqual(t, [
    '【好味便當】12/9（三） 訂餐',
    '・雞腿飯 ×4（不要香菜 ×3）',
    '・雞腿飯（大） ×1',
    '・排骨飯 ×2（少飯 ×1）',
    '・紅茶（微糖） ×1',
    '共 8 份，總金額 $785'
  ].join('\n'));
  const st = C.buildStatsText_(menu, s, false);
  assert.match(st, /✅ 小美 \$135/);
  assert.match(st, /⬜ 佳玲 \$450/);
  assert.match(st, /已截止/);
  const unk = C.computeSummary_(items, [order('U9', 'X', [{ itemId: 'i3', qty: 1 }], false, 1)]);
  assert.match(C.buildCallText_(menu, unk), /沒有標價/);
});

test('時間：台灣時區解析與格式化', () => {
  const ms = C.parseCutoff_('2026-12-09T10:30');
  assert.strictEqual(new Date(ms).toISOString(), '2026-12-09T02:30:00.000Z');
  assert.strictEqual(C.parseCutoff_('2026-12-09 10:30'), ms);
  assert.strictEqual(C.formatTime_(ms), '12/9 10:30');
  assert.strictEqual(C.toLocalInput_(ms), '2026-12-09T10:30');
  assert.throws(() => C.parseCutoff_('明天'), /格式/);
  assert.strictEqual(C.menuIsOpen_({ status: 'open', cutoff: ms }, ms - 1), true);
  assert.strictEqual(C.menuIsOpen_({ status: 'open', cutoff: ms }, ms), false);
  assert.strictEqual(C.menuIsOpen_({ status: 'closed', cutoff: ms }, ms - 1), false);
});

test('parseGeminiJson_：容忍 ``` 包裝與陣列格式', () => {
  const r = C.parseGeminiJson_('```json\n{"store":"阿嬤麵館","phone":"02-1234","items":[{"name":"炸醬麵","price":70,"options":[{"name":"大","add":15}]},{"name":"滷蛋","price":null}]}\n```');
  assert.strictEqual(r.store, '阿嬤麵館');
  assert.strictEqual(r.items.length, 2);
  assert.strictEqual(r.items[0].options[0].add, 15);
  assert.strictEqual(C.parseGeminiJson_('[{"name":"A","price":"50"}]').items[0].price, 50);
  assert.throws(() => C.parseGeminiJson_('抱歉看不清楚'), /看不懂/);
});

test('liff/core.js 與 apps-script/Core.gs 內容一致', () => {
  const fs = require('fs'), path = require('path');
  const a = fs.readFileSync(path.join(__dirname, '../apps-script/Core.gs'), 'utf8');
  const b = fs.readFileSync(path.join(__dirname, '../liff/core.js'), 'utf8');
  assert.strictEqual(a, b, '請執行 node tools/sync-core.js');
});
