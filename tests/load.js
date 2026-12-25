// 在 Node 載入 Apps Script 的 .gs 檔
const fs = require('fs'), path = require('path'), vm = require('vm');
const dir = path.join(__dirname, '../apps-script');
function loadCore() {
  const module = { exports: {} };
  // 用 Function 在同一個 realm 執行，物件比較（deepStrictEqual）才不會因原型不同而失敗
  new Function('module', fs.readFileSync(path.join(dir, 'Core.gs'), 'utf8'))(module);
  return module.exports;
}
function loadBackend(globals) {
  const ctx = vm.createContext(Object.assign({ console: { log() {}, warn() {}, error() {} } }, globals));
  for (const f of ['Core.gs', 'Code.gs']) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, { filename: f });
  return ctx;
}
/** 從 liff/app.js 拿出幾個函式來測；它們用到的其他東西（S、api、render…）由 env 給。$('變數') 可以看裡面的變數 */
function loadApp(names, env) {
  const src = fs.readFileSync(path.join(__dirname, '../liff/app.js'), 'utf8').replace(/\r\n/g, '\n');
  const code = names.map(n => {
    const i = src.indexOf('\n  function ' + n + '(') + 1, end = src.indexOf('\n', i);
    if (!i) throw new Error('app.js 找不到函式 ' + n);
    return src.slice(i, /\{\s*$/.test(src.slice(i, end)) ? src.indexOf('\n  }\n', i) + 5 : end + 1);
  }).join('');
  const all = Object.assign({}, loadCore(), env);
  return new Function(...Object.keys(all), code + '; return { ' + names.join(', ') + ', $: function (n) { return eval(n); } };')(...Object.values(all));
}
module.exports = { loadCore, loadBackend, loadApp };
