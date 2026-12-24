// 斷線自動重試：把 app.js 裡標記的那一段拿出來單獨測
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const src = fs.readFileSync(path.join(__dirname, '../liff/app.js'), 'utf8');
const part = src.slice(src.indexOf('/* 斷線重試開始 */'), src.indexOf('/* 斷線重試結束 */'));
function load() {
  const doc = { visibilityState: 'visible', ls: [], addEventListener(n, f) { this.ls.push(f); }, removeEventListener(n, f) { this.ls = this.ls.filter(x => x !== f); } };
  const fails = [];
  const api = new Function('document', 'logNetFail_', 'setTimeout', part + '; return { netRetry_, RETRY_ACTIONS_ };')(doc, (a, ms, n) => fails.push([a, n]), f => setImmediate(f));
  return Object.assign(api, { doc, fails });
}
const lost = () => Promise.reject(new TypeError('Load failed'));

test('斷線：讀取和送訂單會重試，成功就當沒事', async () => {
  const { netRetry_, fails } = load();
  for (const a of ['bootstrap', 'saveOrder', 'claimPaid']) {
    const r = await netRetry_(a, n => n < 2 ? lost() : Promise.resolve('ok' + n));
    assert.strictEqual(r, 'ok2');
  }
  assert.strictEqual(fails.length, 6);
});

test('斷線：一直失敗，試 3 次後給中文訊息', async () => {
  const { netRetry_ } = load();
  let n = 0;
  await assert.rejects(netRetry_('getMenu', () => { n++; return lost(); }), e => e.net === true && /網路不穩/.test(e.message) && !/Load failed/.test(e.message));
  assert.strictEqual(n, 3);
});

test('斷線：重送會重複或耗額度的動作只送一次', async () => {
  const { netRetry_, RETRY_ACTIONS_ } = load();
  for (const a of ['publishMenu', 'pushMenu', 'extractMenu', 'saveStore', 'savePayMethod', 'saveItemPhoto', 'setPaid', 'cancelOrder', 'addAdmin', 'deleteStore']) {
    assert.ok(!RETRY_ACTIONS_.includes(a), a);
    let n = 0;
    await assert.rejects(netRetry_(a, () => { n++; return lost(); }), /連線中斷/);
    assert.strictEqual(n, 1, a);
  }
});

test('後端回的錯誤不重試、訊息照舊；重試後才收到的標 retried', async () => {
  const { netRetry_ } = load();
  let n = 0;
  await assert.rejects(netRetry_('saveOrder', () => { n++; return Promise.reject(new Error('已經截止囉')); }), e => e.message === '已經截止囉' && !e.retried);
  assert.strictEqual(n, 1);
  await assert.rejects(netRetry_('saveOrder', i => i ? Promise.reject(new Error('已經截止囉')) : lost()), e => e.retried === true);
});

test('登入已經重試過的錯誤，外層不再重試一輪', async () => {
  const { netRetry_, fails } = load();
  let n = 0;
  await assert.rejects(netRetry_('saveOrder', () => { n++; return netRetry_('login', lost); }), e => e.net === true);
  assert.strictEqual(n, 1);
  assert.deepStrictEqual(fails.map(f => f[0]), ['login', 'login', 'login']);
});

test('切到別的 App 時等回來才重試', async () => {
  const { netRetry_, doc } = load();
  doc.visibilityState = 'hidden';
  let n = 0;
  const p = netRetry_('getMenu', () => { n++; return n === 1 ? lost() : Promise.resolve('ok'); });
  await new Promise(r => setTimeout(r, 30));
  assert.strictEqual(n, 1);
  doc.visibilityState = 'visible'; doc.ls.slice().forEach(f => f());
  assert.strictEqual(await p, 'ok');
  assert.strictEqual(doc.ls.length, 0);
});
