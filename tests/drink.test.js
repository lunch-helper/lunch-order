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

test('套餐飲料：附中杯紅茶，可換飲料、換大杯（補差價）、選冰溫熱', () => {
  const C2 = require('./load').loadCore();
  const items = C2.normalizeItems_([
    { name: '特製總匯', price: 110, category: '套餐', desc: '  附中杯紅茶，飲料升級需補差價 ', setDrink: { name: '紅茶', price: null } },
    { name: '錫蘭紅茶', price: 25, category: '飲料', isDrink: true, temps: ['冰', '溫', '熱'], options: [{ name: '中', add: 0 }, { name: '大', add: 5 }] },
    { name: '鮮奶茶', price: 35, category: '飲料', isDrink: true, temps: '冰/溫/熱', options: [{ name: '中', add: 0 }, { name: '大', add: 10 }] },
    { name: '可樂', price: 25, category: '飲料', isDrink: true, temps: ['冰'] },
    { name: '蛋餅', price: 35, category: '蛋餅' }
  ]);
  const [set, tea, milk, cola] = items;
  assert.strictEqual(set.desc, '附中杯紅茶，飲料升級需補差價');
  assert.deepStrictEqual(set.setDrink, { name: '紅茶', price: null });
  assert.strictEqual(tea.temps, undefined, '三種都有就不存（預設）');
  assert.deepStrictEqual(cola.temps, ['冰']);
  assert.strictEqual(C2.setDrinkItem_(set, items).id, tea.id, '「紅茶」對到「錫蘭紅茶」');
  assert.strictEqual(C2.setDrinkBase_(set, items), 25, '沒寫價格就用飲料區的價格');
  // 冰塊／溫度選項
  assert.deepStrictEqual(C2.drinkIceChoices_(tea), ['去冰', '微冰', '少冰', '正常冰', '溫', '熱']);
  assert.deepStrictEqual(C2.drinkIceChoices_(cola), ['去冰', '微冰', '少冰', '正常冰']);
  assert.deepStrictEqual(C2.drinkIceChoices_({ temps: ['熱'] }), ['熱']);

  const order = (sd, qty = 1) => C2.sanitizeLines_([{ itemId: set.id, qty, setDrink: sd }], items);
  // 原本的中杯紅茶：不加錢
  let r = order({ id: tea.id, size: '中', temp: '熱' });
  assert.strictEqual(r.amount, 110);
  assert.deepStrictEqual(r.lines[0].setDrink, { id: tea.id, name: '錫蘭紅茶', size: '中', temp: '熱', add: 0 });
  assert.strictEqual(C2.lineLabel_(r.lines[0]), '特製總匯 ＋錫蘭紅茶（中） 熱');
  // 大杯紅茶 +5、中杯鮮奶茶 +10、大杯鮮奶茶 +20
  assert.strictEqual(order({ id: tea.id, size: '大', temp: '冰' }).amount, 115);
  assert.strictEqual(order({ id: milk.id, size: '中', temp: '溫' }).amount, 120);
  assert.strictEqual(order({ id: milk.id, size: '大', temp: '冰' }, 2).amount, 260);
  // 可樂沒有熱的 → 溫度當作沒選
  assert.strictEqual(order({ id: cola.id, temp: '熱' }).lines[0].setDrink.temp, '');
  // 換成不是飲料的品項 → 錯誤；舊版網頁沒送 → 用套餐附的那杯
  assert.throws(() => order({ id: items[4].id, temp: '冰' }), /套餐飲料/);
  assert.deepStrictEqual(order(undefined).lines[0].setDrink, { id: tea.id, name: '錫蘭紅茶', size: '中', temp: '', add: 0 });
  // 不同飲料分開統計、打電話文字寫得出來
  const lines = C2.sanitizeLines_([
    { itemId: set.id, qty: 1, setDrink: { id: tea.id, size: '中', temp: '冰' } },
    { itemId: set.id, qty: 1, setDrink: { id: milk.id, size: '大', temp: '熱' } },
    { itemId: set.id, qty: 1, setDrink: { id: tea.id, size: '中', temp: '冰' } }
  ], items).lines;
  assert.strictEqual(lines.length, 2, '同樣的組合合併');
  const s = C2.computeSummary_(items, [{ userId: 'U1', name: '小美', lines, amount: 350, updatedAt: 1 }]);
  assert.strictEqual(s.items.length, 2);
  const call = C2.buildCallText_({ store: '早餐店', cutoff: Date.UTC(2026, 11, 9, 2, 30) }, s);
  assert.match(call, /特製總匯 ＋錫蘭紅茶（中） 冰 ×2/);
  assert.match(call, /特製總匯 ＋鮮奶茶（大） 熱 ×1/);
  // 沒有附飲料的品項：送了 setDrink 也忽略
  assert.strictEqual(C2.sanitizeLines_([{ itemId: items[4].id, qty: 1, setDrink: { id: tea.id } }], items).lines[0].setDrink, undefined);
  // 核對畫面的文字
  assert.strictEqual(C2.setDrinkToText_({ name: '錫蘭紅茶', price: 25 }), '錫蘭紅茶 25');
  assert.deepStrictEqual(C2.parseSetDrinkText_('錫蘭紅茶 25'), { name: '錫蘭紅茶', price: 25 });
  assert.deepStrictEqual(C2.parseSetDrinkText_('紅茶'), { name: '紅茶', price: null });
  assert.strictEqual(C2.parseSetDrinkText_(''), null);
});
