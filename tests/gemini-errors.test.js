const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const GOOD = '{"store":"咖哩屋","items":[{"name":"咖哩豬排飯","price":130}]}';
const ok = () => [200, { candidates: [{ content: { parts: [{ text: GOOD }] }, finishReason: 'STOP' }] }];
const q429 = (quotaId, delay) => [429, { error: { code: 429, status: 'RESOURCE_EXHAUSTED', message: 'You exceeded your current quota.', details: [
  { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId, quotaMetric: 'generativelanguage.googleapis.com/generate_content_free_tier_requests', quotaValue: '20' }] },
  ...(delay ? [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: delay }] : [])
] } }];
const e503 = () => [503, { error: { code: 503, status: 'UNAVAILABLE', message: 'The model is overloaded. Please try again later.' } }];

function setup(handler, extraProps) {
  // 這裡固定主模型為 gemini-flash-latest，用來測「主模型失敗→備援」的情境（程式預設主模型現在是 gemini-3.5-flash-lite）
  const props = Object.assign({ LIFF_ID: LOGIN_CH + '-AbCdEf', GEMINI_API_KEY: 'AIzaSyTESTKEY1234567890abcdef', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'wk', GEMINI_MODEL: 'gemini-flash-latest' }, extraProps || {});
  const gas = makeGas({
    props,
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, { userId: 'Uadmin', displayName: '小林' }];
      if (url.includes('generativelanguage.googleapis.com')) return handler(url, opts && opts.payload ? JSON.parse(opts.payload) : null);
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const api = (action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: 'tok' }, data || {})) }, parameter: {} }).content);
  const get = (parameter) => JSON.parse(ctx.doGet({ parameter }).content);
  const calls = () => gas.fetchLog.filter(f => f.url.includes('generativelanguage')).map(f => (f.url.match(/models\/([^:]+):/) || [])[1]);
  return { api, get, calls, ctx };
}
const model = (url) => (url.match(/models\/([^:]+):/) || [])[1];

test('429 每日額度：不在同模型重試，改用備援模型成功', () => {
  const { api, calls } = setup((url) => model(url) === 'gemini-flash-latest' ? q429('GenerateRequestsPerDayPerProjectPerModel-FreeTier') : ok());
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(calls(), ['gemini-flash-latest', 'gemini-3.5-flash-lite']);
});

test('429 每日額度：兩個模型都用完 → 訊息說今日額度與台灣時間重置，附 quotaId，且每個模型只打一次', () => {
  const { api, calls } = setup(() => q429('GenerateRequestsPerDayPerProjectPerModel-FreeTier'));
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /今日免費額度用完/);
  assert.match(r.error, /台灣時間下午 (15|16) 點/);
  assert.match(r.error, /HTTP 429 RESOURCE_EXHAUSTED/);
  assert.match(r.error, /quotaId=GenerateRequestsPerDayPerProjectPerModel-FreeTier/);
  assert.strictEqual(calls().length, 2);
});

test('429 每分鐘上限：顯示 retryDelay 秒數', () => {
  const { api } = setup(() => q429('GenerateRequestsPerMinutePerProjectPerModel-FreeTier', '23s'));
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.match(r.error, /每分鐘的次數上限到了，請 23 秒後再試/);
});

test('每日額度用完的模型會被記住，下一次直接跳過', () => {
  let n = 0;
  const { api, calls } = setup((url) => { n++; return model(url) === 'gemini-flash-latest' ? q429('GenerateRequestsPerDayPerProjectPerModel-FreeTier') : ok(); });
  api('extractMenu', { imageBase64: 'AAAA' });
  const before = calls().length;
  api('extractMenu', { imageBase64: 'AAAA' });
  assert.deepStrictEqual(calls().slice(before), ['gemini-3.5-flash-lite']);
});

test('503：同模型退避重試一次，再失敗換備援', () => {
  const { api, calls } = setup((url) => model(url) === 'gemini-flash-latest' ? e503() : ok());
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(calls(), ['gemini-flash-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite']);
});

test('503：第一次 503 第二次成功 → 不再多打', () => {
  let n = 0;
  const { api, calls } = setup(() => (++n === 1 ? e503() : ok()));
  assert.ok(api('extractMenu', { imageBase64: 'AAAA' }).ok);
  assert.strictEqual(calls().length, 2);
});

test('503：全部失敗 → 伺服器忙碌訊息＋原始狀態', () => {
  const { api, calls } = setup(() => e503());
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.match(r.error, /伺服器暫時無法使用/);
  assert.match(r.error, /HTTP 503 UNAVAILABLE/);
  assert.strictEqual(calls().length, 4); // 主 2 + 備援 2
});

test('403 key 問題：不會說成額度用完，附 Google 原始訊息，key 被遮蔽', () => {
  const { api, calls } = setup(() => [403, { error: { code: 403, status: 'PERMISSION_DENIED', message: 'Permission denied: Consumer has suspended. key=AIzaSyTESTKEY1234567890abcdef' } }]);
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.doesNotMatch(r.error, /額度用完/);
  assert.match(r.error, /HTTP 403 PERMISSION_DENIED/);
  assert.match(r.error, /Consumer has suspended/);
  assert.doesNotMatch(r.error, /AIzaSyTESTKEY/);
  assert.strictEqual(calls().length, 1);
});

test('備援模型可用 GEMINI_FALLBACK_MODEL 設定，off 可關閉', () => {
  const a = setup(() => q429('GenerateRequestsPerDayPerProjectPerModel-FreeTier'), { GEMINI_FALLBACK_MODEL: 'off' });
  a.api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(a.calls().length, 1);
  const b = setup((url) => model(url) === 'gemini-flash-latest' ? e503() : ok(), { GEMINI_FALLBACK_MODEL: 'gemini-3.1-flash-lite' });
  b.api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(b.calls().pop(), 'gemini-3.1-flash-lite');
});

test('診斷 GET：key 不對拒絕；對的話每個模型一次純文字呼叫', () => {
  const { get, calls } = setup((url) => model(url) === 'gemini-flash-latest' ? q429('GenerateRequestsPerDayPerProjectPerModel-FreeTier') : [200, { candidates: [{ content: { parts: [{ text: 'OK' }] } }], modelVersion: 'gemini-3.5-flash-lite' }]);
  assert.strictEqual(get({ diag: 'gemini', key: 'wrong' }).ok, false);
  assert.strictEqual(calls().length, 0);
  const r = get({ diag: 'gemini', key: 'wk' });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.results.length, 2);
  assert.strictEqual(r.results[0].httpStatus, 429);
  assert.strictEqual(r.results[0].quotaKind, 'day');
  assert.strictEqual(r.results[1].httpStatus, 200);
  assert.strictEqual(r.results[1].reply, 'OK');
  assert.strictEqual(calls().length, 2);
  assert.doesNotMatch(JSON.stringify(r), /AIzaSyTESTKEY/);
});

test('一般 GET 不受影響', () => {
  const { get } = setup(() => ok());
  assert.strictEqual(get({}).app, 'line-lunch-bot');
});

const e400 = (msg) => [400, { error: { code: 400, status: 'INVALID_ARGUMENT', message: msg } }];

test('400：thinking 被拒 → 拿掉 thinking 重試成功；成功的調整會記住，下次不再 400', () => {
  const { api, calls, gas } = setup((url, p) => p.generationConfig.thinkingConfig && p.generationConfig.thinkingConfig.thinkingLevel === 'MINIMAL' ? e400('Thinking level MINIMAL is not supported for this model.') : ok(), { GEMINI_MODEL: 'gemini-3.5-flash-lite', GEMINI_FALLBACK_MODEL: 'off' });
  assert.ok(api('extractMenu', { imageBase64: 'AAAA' }).ok);
  assert.strictEqual(calls().length, 2);
  api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(calls().length, 3); // 第二次直接用不含 thinking 的設定
});

test('400：錯誤訊息看不出參數 → 改送最精簡請求重試一次', () => {
  const { api, calls } = setup((url, p) => (p.generationConfig.responseSchema || p.generationConfig.thinkingConfig) ? e400('Invalid JSON payload received.') : ok(), { GEMINI_FALLBACK_MODEL: 'off' });
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(calls().length, 2);
});

test('400：一直失敗 → 換備援；訊息說 400 不是額度，附 Google 原始訊息', () => {
  const { api, calls } = setup((url) => model(url) === 'gemini-3.5-flash-lite' ? ok() : e400('Invalid JSON payload received.'));
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(calls(), ['gemini-flash-latest', 'gemini-flash-latest', 'gemini-3.5-flash-lite']);
});

test('400：兩個模型都 400 → 顯示 400 與原始訊息，不說額度用完', () => {
  const { api } = setup(() => e400('Unknown name "foo": Cannot find field.'));
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(r.ok, false);
  assert.match(r.error, /HTTP 400/);
  assert.match(r.error, /Unknown name/);
  assert.doesNotMatch(r.error, /額度用完/);
});

test('400：API key 無效 → 不重試', () => {
  const { api, calls } = setup(() => e400('API key not valid. Please pass a valid API key.'));
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.strictEqual(calls().length, 1);
  assert.match(r.error, /API key not valid/);
});

test('思考等級：Gemini 4／3.8 Flash／flash-latest 不送 MINIMAL；flash-lite 可以', () => {
  const { ctx } = setup(() => ok());
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-flash-latest', 'MINIMAL'), 'LOW');
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-4-hydrogen', 'MINIMAL'), 'LOW');
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-3.8-flash', 'MINIMAL'), 'LOW');
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-3.5-flash-lite', 'MINIMAL'), 'MINIMAL');
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-flash-lite-latest', 'MINIMAL'), 'MINIMAL');
  assert.strictEqual(ctx.thinkingLevelFor_('gemini-4-hydrogen', 'OFF'), '');
});

test('預設主模型是 gemini-3.5-flash-lite（沒設定 GEMINI_MODEL 時）', () => {
  const { api, calls, ctx } = setup(() => ok(), { GEMINI_MODEL: '' });
  assert.strictEqual(ctx.GEMINI_DEFAULT_MODEL, 'gemini-3.5-flash-lite');
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(calls(), ['gemini-3.5-flash-lite']);
});

test('每日額度重置時間：11 月夏令時間在 UTC 9 點結束（當地 2:00 PDT）', () => {
  const { ctx } = setup(() => ok());
  // 2026 年夏令時間：3/8 ～ 11/1
  assert.strictEqual(ctx.pacificMidnightInTaipeiHour_(Date.UTC(2026, 10, 1, 8, 59)), 15);
  assert.strictEqual(ctx.pacificMidnightInTaipeiHour_(Date.UTC(2026, 10, 1, 9, 30)), 16, '結束後那一小時已經是冬令時間');
  assert.strictEqual(ctx.pacificMidnightInTaipeiHour_(Date.UTC(2026, 2, 8, 9, 59)), 16);
  assert.strictEqual(ctx.pacificMidnightInTaipeiHour_(Date.UTC(2026, 2, 8, 10, 0)), 15);
});

test('備援模型名稱打錯（404）：主要 503 → 備援 404 → 自動改用 gemini-flash-latest 成功', () => {
  const { api, calls } = setup((url) => {
    const m = model(url);
    if (m === 'gemini-3.5-flash-lite') return e503();
    if (m === 'gemini-3.5-flash-latest') return [404, { error: { code: 404, status: 'NOT_FOUND', message: 'models/gemini-3.5-flash-latest is not found' } }];
    return ok();
  }, { GEMINI_MODEL: '', GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash-latest' });
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.ok(r.ok, r.error);
  assert.deepStrictEqual(calls(), ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-3.5-flash-latest', 'gemini-flash-latest']);
});

test('備援名稱打錯而且全部失敗：訊息說忙碌，也提醒改模型名稱', () => {
  const { api } = setup((url) => model(url) === 'gemini-3.5-flash-latest'
    ? [404, { error: { code: 404, status: 'NOT_FOUND', message: 'not found' } }] : e503(),
  { GEMINI_MODEL: '', GEMINI_FALLBACK_MODEL: 'gemini-3.5-flash-latest' });
  const r = api('extractMenu', { imageBase64: 'AAAA' });
  assert.match(r.error, /伺服器暫時無法使用/);
  assert.match(r.error, /模型名稱「gemini-3\.5-flash-latest」不存在/);
});

test('沒設定備援時：預設備援是 gemini-flash-latest；主要模型就是它時改用 flash-lite', () => {
  const a = setup((url) => model(url) === 'gemini-3.5-flash-lite' ? e503() : ok(), { GEMINI_MODEL: '' });
  assert.ok(a.api('extractMenu', { imageBase64: 'AAAA' }).ok);
  assert.deepStrictEqual(a.calls(), ['gemini-3.5-flash-lite', 'gemini-3.5-flash-lite', 'gemini-flash-latest']);
  assert.strictEqual(JSON.stringify(setup(() => ok()).ctx.geminiModels_()), '["gemini-flash-latest","gemini-3.5-flash-lite"]');
});
