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
module.exports = { loadCore, loadBackend };
