const test = require('node:test');
const assert = require('node:assert');
const C = require('../apps-script/Core.gs');

test('飲料判斷：飲料關鍵字', () => {
  ['珍珠奶茶', '古早味紅茶', '綠茶', '烏龍茶', '拿鐵', '美式咖啡', '冰美式', '熱可可', '柳橙汁', '可樂', '冬瓜茶', '多多綠', '芒果冰沙', '豆漿', '鮮奶茶']
    .forEach(n => assert.strictEqual(C.guessDrink_(n, ''), true, n));
});

test('飲料判斷：容易誤判的食物不算飲料', () => {
  ['茶葉蛋', '奶油義大利麵', '奶油白菜', '烏龍麵', '冬瓜排骨湯', '冬瓜盅', '美式炸雞', '奶酥麵包', '招牌雞腿飯', '味噌湯']
    .forEach(n => assert.strictEqual(C.guessDrink_(n, ''), false, n));
});

test('飲料判斷：分類是飲料/飲品就當飲料；明確標記優先於關鍵字', () => {
  assert.strictEqual(C.guessDrink_(n = '今日特調', '飲料'), true);
  assert.strictEqual(C.guessDrink_('今日特調', '飲品'), true);
  assert.strictEqual(C.isDrinkItem_({ name: '珍珠奶茶', isDrink: false }), false);
  assert.strictEqual(C.isDrinkItem_({ name: '茶葉蛋', isDrink: true }), true);
  assert.strictEqual(C.isDrinkItem_({ name: '珍珠奶茶' }), true);
});

test('normalizeItems_：只有明確的 isDrink 才保存', () => {
  const items = C.normalizeItems_([
    { name: 'A', price: 1, isDrink: true },
    { name: 'B', price: 1, isDrink: false },
    { name: 'C', price: 1 },
    { name: 'D', price: 1, isDrink: 'true' }
  ]);
  assert.strictEqual(items[0].isDrink, true);
  assert.strictEqual(items[1].isDrink, false);
  assert.ok(!('isDrink' in items[2]));
  assert.strictEqual(items[3].isDrink, true);
});

const menu = C.normalizeItems_([
  { name: '排骨飯', price: 100 },
  { name: '珍珠奶茶', price: 45 },
  { name: '紅茶', price: 25, options: [{ name: '大', add: 5 }] }
]);

test('訂單：飲料保留甜度冰塊，不同甜度冰塊不合併；餐點忽略甜度冰塊', () => {
  const r = C.sanitizeLines_([
    { itemId: 'i2', qty: 1, sweet: '半糖', ice: '少冰' },
    { itemId: 'i2', qty: 2, sweet: '半糖', ice: '少冰' },
    { itemId: 'i2', qty: 1, sweet: '無糖', ice: '去冰' },
    { itemId: 'i1', qty: 1, note: '少飯', sweet: '半糖', ice: '少冰' }
  ], menu);
  assert.strictEqual(r.lines.length, 3);
  assert.strictEqual(r.lines[0].qty, 3);
  assert.strictEqual(r.lines[0].sweet, '半糖');
  assert.strictEqual(r.lines[1].ice, '去冰');
  assert.ok(!r.lines[2].sweet && !r.lines[2].ice);
  assert.strictEqual(r.amount, 45 * 4 + 100);
});

test('訂單：不在清單裡的甜度/冰塊當成沒選（向下相容舊訂單沒有欄位）', () => {
  const r = C.sanitizeLines_([{ itemId: 'i2', qty: 1, sweet: '<script>', ice: '很多冰' }, { itemId: 'i2', qty: 1 }], menu);
  assert.strictEqual(r.lines.length, 1);
  assert.ok(!r.lines[0].sweet);
});

test('顯示：lineLabel_ 與統計、打電話文字含甜度冰塊', () => {
  assert.strictEqual(C.lineLabel_({ name: '珍珠奶茶', sweet: '半糖', ice: '少冰' }), '珍珠奶茶 半糖 少冰');
  assert.strictEqual(C.lineLabel_({ name: '紅茶', option: '大', sweet: '無糖' }), '紅茶（大） 無糖');
  const a = C.sanitizeLines_([{ itemId: 'i2', qty: 1, sweet: '半糖', ice: '少冰' }], menu);
  const b = C.sanitizeLines_([{ itemId: 'i2', qty: 2, sweet: '無糖', ice: '去冰' }, { itemId: 'i1', qty: 1, note: '少飯' }], menu);
  const s = C.computeSummary_(menu, [
    { userId: 'U1', name: '小美', lines: a.lines, amount: a.amount, updatedAt: 1 },
    { userId: 'U2', name: '阿明', lines: b.lines, amount: b.amount, updatedAt: 2 }
  ]);
  const labels = s.items.map(g => g.label);
  assert.ok(labels.includes('珍珠奶茶 半糖 少冰'), JSON.stringify(labels));
  assert.ok(labels.includes('珍珠奶茶 無糖 去冰'));
  const call = C.buildCallText_({ store: '店', cutoff: Date.now() }, s);
  assert.ok(call.includes('珍珠奶茶 半糖 少冰 ×1'), call);
  assert.ok(call.includes('珍珠奶茶 無糖 去冰 ×2'), call);
  const stats = C.buildStatsText_({ store: '店', cutoff: Date.now() }, s, true);
  assert.ok(stats.includes('珍珠奶茶 半糖 少冰×1'), stats);
});

test('Gemini：提示詞和 schema 有 isDrink', () => {
  const fs = require('fs');
  const src = fs.readFileSync(require('path').join(__dirname, '../apps-script/Code.gs'), 'utf8');
  assert.ok(/isDrink：這個品項是不是「飲料」/.test(src));
  assert.ok(/isDrink: \{ type: 'BOOLEAN'/.test(src));
});
