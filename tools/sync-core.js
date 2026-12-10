// 把 apps-script/Core.gs 複製成 liff/core.js（兩邊共用同一份邏輯）
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..');
fs.copyFileSync(path.join(root, 'apps-script/Core.gs'), path.join(root, 'liff/core.js'));
console.log('liff/core.js 已更新');
