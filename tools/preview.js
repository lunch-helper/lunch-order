// 用本機 Chrome（無頭模式）開模擬模式頁面、自動點幾下、截圖。需要 Node 22+（內建 WebSocket）。
// 用法：node tools/preview.js [chrome路徑]
const { spawn } = require('child_process');
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os');
const root = path.join(__dirname, '..');
const outDir = path.join(root, 'screenshots-preview');
const chrome = process.argv[2] || '/usr/bin/google-chrome';
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = http.createServer((req, res) => {
  const p = path.join(root, 'liff', decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(p, (err, data) => {
    if (err) { res.writeHead(404); return res.end(); }
    const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(p)] || 'application/octet-stream';
    res.writeHead(200, { 'Content-Type': type + '; charset=utf-8' }); res.end(data);
  });
}).listen(0);

(async () => {
  const port = server.address().port;
  const dport = 9333 + Math.floor(Math.random() * 500);
  // Chrome 153 起，全新設定檔會用空白密碼試登入 Windows，10 分鐘 10 次就鎖住使用者的帳戶：先寫好「檢查過了」，再關掉觸發的功能，兩樣都不能拿掉
  const profile = path.join(os.tmpdir(), 'lunch-preview-' + Date.now());
  fs.mkdirSync(profile, { recursive: true });
  fs.writeFileSync(path.join(profile, 'Local State'), JSON.stringify({ password_manager: { os_password_blank: false, os_password_last_changed: '9223372036854775807' } }));
  const proc = spawn(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', `--remote-debugging-port=${dport}`,
    '--user-data-dir=' + profile, '--disable-features=AutofillAiWalletPrivatePasses,AutofillAmbientAutofill', 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch(`http://127.0.0.1:${dport}/json`)).json()).find(t => t.type === 'page'); } catch (e) {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let id = 0; const pending = {}; const errors = [];
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map(a => a.value || a.description).join(' '));
    if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: true });
  };
  const send = (method, params = {}) => new Promise(r => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params })); });
  const evalJs = async expr => (await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
  await send('Runtime.enable');
  await send('Page.enable');
  const view = (h) => send('Emulation.setDeviceMetricsOverride', { width: 390, height: h, deviceScaleFactor: 2, mobile: true });
  await view(844);

  async function shot(name, full) {
    if (full) {
      const h = await evalJs('Math.max(document.documentElement.scrollHeight, 844)');
      await view(Math.min(h, 4000));
      await sleep(300);
    }
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, name), Buffer.from(r.result.data, 'base64'));
    if (full) await view(844);
    console.log('📸', name);
  }
  async function go(q) { await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html${q}` }); await sleep(900); }
  const click = sel => evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); if(!e) return false; e.click(); return true;})()`);
  const text = sel => evalJs(`(()=>{const e=document.querySelector(${JSON.stringify(sel)}); return e ? e.textContent : null;})()`);
  const openStores = async () => { await click('[data-act=pubFold][data-k=stores][aria-expanded=false]'); await sleep(200); };
  const checks = [];
  const check = (name, ok) => { checks.push([name, !!ok]); console.log(ok ? '✔' : '✖', name); };
  fs.mkdirSync(outDir, { recursive: true });

  await go('?mock=1');
  check('點餐頁顯示店名', (await text('.store')) === '好味便當');
  check('顯示 17 個品項', (await evalJs(`document.querySelectorAll('.item').length`)) === 17);

  // Bug 1：欄位式規格
  await click('[data-act=pick][data-id=i11]'); await sleep(250);
  const opts = await evalJs(`[...document.querySelectorAll('.sheet .opt')].map(b=>b.textContent.trim())`);
  check('特選牛雙寶沒有「標準」，只有 麵/粄條/手工麵疙瘩+10：' + JSON.stringify(opts), JSON.stringify(opts) === JSON.stringify(['麵', '粄條', '手工麵疙瘩 +10']));
  check('預設選第一個規格「麵」', await evalJs(`document.querySelector('.sheet .opt.on')?.textContent.trim()==='麵'`));
  await shot('7-options-no-standard.png');
  await click('[data-act=opt][data-v="手工麵疙瘩"]'); await sleep(150);
  check('選手工麵疙瘩 → $188', (await text('[data-act=addLine]')).includes('$188'));
  await click('[data-act=addLine]'); await sleep(200);
  // 只有加價規格的品項保留「標準」
  await click('[data-act=pick][data-id=i1]'); await sleep(250);
  const opts2 = await evalJs(`[...document.querySelectorAll('.sheet .opt')].map(b=>b.textContent.trim())`);
  check('只有「大+10」的品項仍有「標準」：' + JSON.stringify(opts2), opts2[0] === '標準' && opts2.length === 2);
  await click('.sheet [data-act=closeSheet]'); await sleep(150);

  // 備註：餐點沒有快速備註；飲料有甜度、冰塊
  await click('[data-act=pick][data-id=i2]'); await sleep(250);
  check('餐點（排骨飯）：沒有快速備註按鈕、沒有甜度冰塊，只有備註輸入', (await evalJs(`document.querySelectorAll('.sheet .qn, .sheet [data-act=sweet], .sheet [data-act=ice]').length`)) === 0 && (await evalJs(`!!document.getElementById('pickNote')`)));
  await sleep(2400);
  await shot('17-pick-food.png');
  await click('.sheet [data-act=closeSheet]'); await sleep(150);
  check('茶葉蛋不算飲料', (await evalJs(`!isDrinkItem_({name:'茶葉蛋'})`)));
  await click('[data-act=pick][data-id=i12]'); await sleep(250);
  const sw = await evalJs(`[...document.querySelectorAll('.sheet [data-act=sweet]')].map(b=>b.textContent.trim())`);
  const ic = await evalJs(`[...document.querySelectorAll('.sheet [data-act=ice]')].map(b=>b.textContent.trim())`);
  check('飲料（珍珠奶茶）甜度：' + JSON.stringify(sw), JSON.stringify(sw) === JSON.stringify(['無糖', '微糖（3分）', '半糖', '少糖（7分）', '全糖']));
  check('飲料冰塊：' + JSON.stringify(ic), JSON.stringify(ic) === JSON.stringify(['去冰', '微冰', '少冰', '正常冰', '溫', '熱']));
  await click('[data-act=addLine]'); await sleep(250);
  check('沒選甜度冰塊就按加入 → 提醒', (await text('.sheet .banner.warn') || '').includes('請先選'));
  await click('[data-act=sweet][data-v="半糖"]'); await sleep(150);
  await click('[data-act=ice][data-v="少冰"]'); await sleep(150);
  check('選了半糖、少冰', (await evalJs(`document.querySelectorAll('.sheet [data-act=sweet].on, .sheet [data-act=ice].on').length`)) === 2);
  await shot('18-pick-drink.png');
  await click('[data-act=addLine]'); await sleep(300);
  await click('[data-act=cart]'); await sleep(250);
  check('我的訂單顯示「珍珠奶茶 半糖 少冰」', (await text('.sheet')).replace(/\s+/g, ' ').includes('珍珠奶茶 半糖 少冰'));
  await sleep(2400);
  await shot('19-cart-drink.png');
  await click('.sheet [data-act=closeSheet]'); await sleep(150);

  await click('[data-act=cart]'); await sleep(200);
  check('我的訂單顯示特選牛雙寶（手工麵疙瘩）', (await text('.sheet')).includes('特選牛雙寶（手工麵疙瘩）'));
  await click('.sheet [data-act=submit]'); await sleep(400);
  // 第一次點餐要填本名
  check('第一次送出先問本名', await evalJs(`!!document.getElementById('realNameInput')`));
  await shot('11b-real-name.png', true);
  await evalJs(`document.getElementById('realNameInput').value = '林小華'`);
  await click('.sheet [data-act=saveRealName]'); await sleep(600);
  // 送出後自動打開「我的訂單」，裡面有金額、收款碼、「我付了」
  check('送出後顯示付款卡：你要付 $233', (await text('.sheet .paycard .owe')) === '你要付 $233');
  check('付款卡列出 2 種收款方式（不顯示收款圖片）', (await evalJs(`document.querySelectorAll('.sheet .paym').length`)) === 2 && (await evalJs(`document.querySelectorAll('.sheet .paym img').length`)) === 0);
  await shot('12-pay-card-after-submit.png', true);
  await click('.sheet [data-act=claimPaid][data-v="1"]'); await sleep(300);
  check('按「我付了」→ 自稱已付（待確認）', (await text('.sheet .paycard')).includes('自稱已付') && (await text('.sheet .paycard')).includes('等管理員確認'));
  await shot('13-pay-claimed.png', true);
  await click('.sheet [data-act=claimPaid][data-v="0"]'); await sleep(300);
  check('可以取消「我付了」', (await text('.sheet .paycard .chip')) === '未付');
  await click('.sheet [data-act=claimPaid][data-v="1"]'); await sleep(300);
  await click('.sheet [data-act=closeSheet]'); await sleep(150);
  check('訂單頁也顯示付款卡', await evalJs(`!!document.querySelector('#app .paycard')`));
  await click('[data-act=cart]'); await sleep(200);
  await shot('3-cart.png');
  await click('.sheet [data-act=closeSheet]'); await sleep(150);

  // 管理：統計與收款狀態
  await click('[data-act=tab][data-tab=admin]'); await sleep(400);
  const seg = await evalJs(`[...document.querySelectorAll('.seg button')].map(b=>b.textContent)`);
  check('最高管理員有五個分頁：' + JSON.stringify(seg), JSON.stringify(seg) === JSON.stringify(['發布菜單', '菜單管理', '統計收錢', '收款方式', '管理員']));
  await click('[data-act=aview][data-v=summary]'); await sleep(600);
  await evalJs(`(()=>{const s=document.getElementById('sumMenu'); if (s.value!=='mdemo'){ s.value='mdemo'; s.dispatchEvent(new Event('change',{bubbles:true})); }})()`); await sleep(600);
  const chips = await evalJs(`[...document.querySelectorAll('.person2 .chip')].map(c=>c.closest('.person2').querySelector('.nm').firstChild.textContent.trim()+':'+c.textContent)`);
  check('統計頁每人顯示付款狀態：' + JSON.stringify(chips), chips.includes('小美:未付') && chips.includes('阿明:自稱已付') && chips.includes('王經理:已確認') && chips.includes('林小華（小林）:自稱已付'));
  check('顯示已確認／自稱已付／未付金額', (await text('.grid3')).includes('已確認收款') && (await text('.grid3')).includes('自稱已付') && (await text('.grid3')).includes('未付'));
  await shot('14-admin-summary-pay.png', true);
  await evalJs(`(()=>{const b=[...document.querySelectorAll('[data-act=confirmPay][data-v="1"]')].find(x=>x.closest('.person2').textContent.includes('阿明')); b.click();})()`); await sleep(400);
  check('一鍵確認收款：阿明變已確認、已確認金額增加', (await evalJs(`[...document.querySelectorAll('.person2')].find(p=>p.textContent.includes('阿明')).querySelector('.chip').textContent`)) === '已確認');
  await evalJs(`[...document.querySelectorAll('[data-act=confirmPay][data-v="0"]')].find(x=>x.closest('.person2').textContent.includes('阿明')).click()`); await sleep(400);
  check('取消確認：回到自稱已付', (await evalJs(`[...document.querySelectorAll('.person2')].find(p=>p.textContent.includes('阿明')).querySelector('.chip').textContent`)) === '自稱已付');
  check('有「分享未付名單」按鈕', await evalJs(`!!document.querySelector('[data-act=shareUnpaid]')`));

  // 管理：收款方式設定
  await click('[data-act=aview][data-v=pay]'); await sleep(300);
  check('收款方式列表 2 個', (await evalJs(`document.querySelectorAll('.store-row').length`)) === 2);
  await shot('15-admin-pay-list.png', true);
  await click('[data-act=payNew]'); await sleep(200);
  check('收款方式編輯頁沒有上傳圖片', !(await evalJs(`!!document.querySelector('[for=payImageInput]')`)));
  await evalJs(`(()=>{const i=document.querySelector('[data-pfield=label]'); i.value='街口支付'; i.dispatchEvent(new Event('input',{bubbles:true}));
    const n=document.querySelector('[data-pfield=note]'); n.value='街口帳號 123456'; n.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await shot('16-admin-pay-editor.png', true);
  await click('[data-act=paySave]'); await sleep(500);
  check('儲存後列表變 3 個', (await evalJs(`document.querySelectorAll('.store-row').length`)) === 3);

  // 常用店家
  await click('[data-act=aview][data-v=publish]'); await sleep(200);
  // 常用店家平常是收起來的，展開才看得到
  check('發布頁的常用店家先收起', (await evalJs(`document.querySelectorAll('[data-act=useStore]').length`)) === 0);
  await openStores();
  check('展開後顯示常用店家快捷', (await evalJs(`document.querySelectorAll('[data-act=useStore]').length`)) === 2);
  await click('[data-act=aview][data-v=stores]'); await sleep(200);
  check('菜單管理：常用店家 2 家，顯示更新日期', (await evalJs(`document.querySelectorAll('.mgrgroup.favg .mrow').length`)) === 2 && (await evalJs(`document.body.textContent.includes('更新')`)));
  await shot('8-stores-list.png', true);
  await click('.mgrgroup.favg [data-act=mgrMore]'); await sleep(300);
  await click('[data-act=mgrDo][data-do=editStore]'); await sleep(200);
  await shot('9-store-editor.png', true);
  await evalJs(`(()=>{const i=document.querySelector('[data-sfield=phone]'); i.value='02-9999-0000'; i.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await click('[data-act=saveStore]'); await sleep(400);
  check('儲存店家後回列表', (await evalJs(`document.querySelectorAll('.mgrgroup.favg .mrow').length`)) === 2 && !(await evalJs(`!!document.querySelector('[data-act=backStores]')`)));

  // 用常用店家發布
  await click('[data-act=aview][data-v=publish]'); await sleep(200);
  await openStores();
  await click('[data-act=useStore]'); await sleep(300);
  check('點常用店家帶入店名與品項', (await evalJs(`document.querySelector('[data-field=store]').value`)) !== '' && (await evalJs(`document.querySelectorAll('.edit-item').length`)) > 0);
  await click('[data-act=publish]'); await sleep(500);
  check('發布成功', await evalJs(`document.body.textContent.includes('已發布「')`));
  const saveBtn = await evalJs(`!!document.querySelector('[data-act=savePublishedStore]')`);
  check('發布後有「存成常用店家／更新」', saveBtn);
  await shot('10-published-save-store.png', true);
  await click('[data-act=savePublishedStore]'); await sleep(400);
  check('更新常用店家成功', (await evalJs(`(document.querySelector('.banner.ok')||{}).textContent`)) === '已更新常用店家' && !(await evalJs(`document.getElementById('toast').textContent.includes('失敗')`)));

  // AI 進度
  await click('[data-act=newDraft]'); await sleep(200);
  await evalJs(`window.__mockExtractDelay = 2600; (async()=>{const c=document.createElement('canvas');c.width=600;c.height=800;const x=c.getContext('2d');x.fillStyle='#fff8e8';x.fillRect(0,0,600,800);
    const blob=await new Promise(r=>c.toBlob(r,'image/png'));const f=new File([blob],'menu.png',{type:'image/png'});const dt=new DataTransfer();dt.items.add(f);const inp=document.getElementById('photoInput');inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(1700);
  const prog = await text('#extractProgress');
  check('辨識中顯示進度與秒數：' + prog, /AI 辨識中，大約需要 10～30 秒（已經過 [1-9] 秒）/.test(prog || ''));
  await shot('11-extract-progress.png');
  await sleep(1800);
  check('選照片後出現預覽圖', await evalJs(`!!document.querySelector('img.photo')`));
  check('選照片的 input 已清空（同一張再選也會觸發）', (await evalJs(`document.getElementById('photoInput').value`)) === '');

  // 照片讀取失敗：要顯示錯誤，而不是什麼都沒發生
  await evalJs(`(()=>{const f=new File([new Uint8Array([1,2,3,4])],'bad.heic',{type:'image/heic'});const dt=new DataTransfer();dt.items.add(f);const inp=document.getElementById('photoInput');inp.files=dt.files;inp.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(2500);
  const perr = await evalJs(`[...document.querySelectorAll('.banner.err')].map(e=>e.textContent).join('|')`);
  check('壞掉的照片 → 顯示錯誤訊息：' + perr, /讀不到這張照片/.test(perr || ''));
  await shot('20-photo-read-error.png');

  // 快取與版本
  const vers = await evalJs(`[...new Set([...document.querySelectorAll('script[src],link[rel=stylesheet]')].map(e=>((e.getAttribute('src')||e.getAttribute('href')).match(/[?&]v=(\\d{8}-\\w+)$/)||[])[1]||'沒有版本號'))]`);
  check('index.html 的 js/css 都有同一個版本號：' + JSON.stringify(vers), vers.length === 1 && vers[0] !== '沒有版本號');
  check('管理頁底部顯示版本：' + (await evalJs(`(document.querySelector('.ver')||{}).textContent`)), ((await evalJs(`(document.querySelector('.ver')||{}).textContent`)) || '').includes('版本 ' + vers[0]));
  // 照片欄位不會被重畫換掉
  const same = await evalJs(`(()=>{const a=document.getElementById('photoInput'); document.querySelector('[data-act=refresh]') && 0; return !document.getElementById('app').contains(a);})()`);
  check('照片 input 在 #app 外面（重新繪製不會換掉它）', same);
  await evalJs(`window.__pi = document.getElementById('photoInput'); window.dispatchEvent(new Event('focus'));`);
  await sleep(500);
  check('回到頁面後照片 input 仍是同一個元素', await evalJs(`window.__pi === document.getElementById('photoInput')`));
  // 只觸發 input 事件（沒有 change）也要讀到照片
  await evalJs(`(async()=>{const c=document.createElement('canvas');c.width=300;c.height=300;c.getContext('2d').fillRect(0,0,300,300);
    const blob=await new Promise(r=>c.toBlob(r,'image/png'));const f=new File([blob],'cam2.png',{type:'image/png'});const dt=new DataTransfer();dt.items.add(f);const inp=document.getElementById('photoInput');inp.files=dt.files;inp.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await sleep(1500);
  check('只有 input 事件也會顯示預覽', await evalJs(`!!document.querySelector('img.photo')`));

  // 同時開好幾份菜單：上方切換；飲料加料
  await evalJs(`localStorage.removeItem('lunch_last_menu')`);
  await go('?mock=1');
  const tabs = await evalJs(`[...document.querySelectorAll('.menusw .mtab .mname')].map(e=>e.textContent)`);
  check('點餐頁上方有菜單切換：' + JSON.stringify(tabs), JSON.stringify(tabs) === JSON.stringify(['好味便當', '茶湯會']));
  check('預設選第一份（好味便當）', (await text('.store')) === '好味便當');
  await shot('21-menu-switcher.png');
  await click('[data-act=switchMenu][data-id=mdrink]'); await sleep(300);
  check('切換到茶湯會', (await text('.store')) === '茶湯會');
  const drinkNames = await evalJs(`[...document.querySelectorAll('.item .name')].map(e=>e.textContent)`);
  check('加料不單獨列成品項：' + JSON.stringify(drinkNames), drinkNames.length === 4 && !drinkNames.includes('蘆薈'));
  check('記住上次選的菜單', (await evalJs(`localStorage.getItem('lunch_last_menu')`)) === 'mdrink');
  await shot('22-menu-switcher-drink.png');
  await click('[data-act=pick][data-id=i1]'); await sleep(250);
  const adds = await evalJs(`[...document.querySelectorAll('.sheet [data-act=addon]')].map(b=>b.textContent.trim())`);
  check('飲料有加料選項（可複選，顯示加價）：' + JSON.stringify(adds), JSON.stringify(adds) === JSON.stringify(['草仔粿 +15', '招牌粉粿 +10', '琥珀粉圓 +10', '雙粉 +15', '蘆薈 +10', '嫩仙草 +10']));
  await click('[data-act=sweet][data-v="半糖"]'); await sleep(100);
  await click('[data-act=ice][data-v="少冰"]'); await sleep(100);
  await click('[data-act=addon][data-v=i10]'); await sleep(100);
  await click('[data-act=addon][data-v=i9]'); await sleep(100);
  check('加料加在價格上：$75', (await text('[data-act=addLine]')).includes('$75'));
  await shot('23-drink-toppings.png', true);
  await click('[data-act=addLine]'); await sleep(250);
  // 第二杯：不同加料 → 分開一行
  await click('[data-act=pick][data-id=i1]'); await sleep(250);
  await click('[data-act=sweet][data-v="半糖"]'); await sleep(100);
  await click('[data-act=ice][data-v="少冰"]'); await sleep(100);
  await click('[data-act=addon][data-v=i5]'); await sleep(100);
  await click('[data-act=addLine]'); await sleep(250);
  await click('[data-act=cart]'); await sleep(250);
  const ct = (await text('.sheet')).replace(/\s+/g, ' ');
  check('我的訂單：珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草 $75 和 加 草仔粿 $70 分開兩行', ct.includes('半糖 少冰 加 蘆薈、嫩仙草') && ct.includes('加 草仔粿') && ct.includes('$145'));
  await click('.sheet [data-act=submit]'); await sleep(600);
  // 重新開頁後模擬資料會還原，所以又要填一次本名
  await evalJs(`document.getElementById('realNameInput').value = '林小華'`);
  await click('.sheet [data-act=saveRealName]'); await sleep(600);
  check('付款卡金額含加料：你要付 $145', (await text('.sheet .paycard .owe')) === '你要付 $145');
  await shot('24-cart-toppings.png', true);
  await click('.sheet [data-act=closeSheet]'); await sleep(150);
  check('切換列顯示每份菜單我點了多少', (await evalJs(`[...document.querySelectorAll('.menusw .mmine')].map(e=>e.textContent).join('|')`)).includes('$145'));
  // 管理：統計選茶湯會
  await click('[data-act=tab][data-tab=admin]'); await sleep(400);
  await click('[data-act=aview][data-v=summary]'); await sleep(600);
  await evalJs(`(()=>{const s=document.getElementById('sumMenu'); s.value='mdrink'; s.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await sleep(600);
  const call = await text('.calltext');
  check('統計（茶湯會）打電話文字有加料：' + (call || '').split('\n')[1], /珍珠奶茶 半糖 少冰 加 蘆薈、嫩仙草 ×3/.test(call || ''));
  await shot('25-summary-toppings.png', true);
  // 管理編輯器：加料勾選
  await click('[data-act=aview][data-v=stores]'); await sleep(400);

  // 啟動快取：第二次開，先用手機裡的資料畫面（不用等後端），再更新
  await send('Page.navigate', { url: `http://127.0.0.1:${port}/index.html?mock=1&slow=1` }); await sleep(250);
  check('第二次開：還沒等到後端就先畫出菜單（快取）', (await evalJs(`!!document.querySelector('#app .store')`)) && (await evalJs(`!!document.querySelector('.stale')`)));
  await shot('26-boot-from-cache.png');
  await sleep(2200);
  check('後端資料到了以後「更新中」消失', !(await evalJs(`!!document.querySelector('.stale')`)));
  // 存成常用店家：樂觀更新（慢速後端也馬上顯示）
  await evalJs(`localStorage.removeItem('lunch_boot_v1')`);
  await click('[data-act=tab][data-tab=admin]'); await sleep(1800);
  await click('[data-act=aview][data-v=publish]'); await sleep(300);
  await openStores();
  await click('[data-act=useStore][data-id=s2]'); await sleep(300);
  await evalJs(`(()=>{const i=document.querySelector('[data-field=cutoff]'); if(i){ i.value=toLocalInput_(Date.now()+3600e3); i.dispatchEvent(new Event('input',{bubbles:true})); }})()`);
  await evalJs(`window.confirm=()=>true`);
  await evalJs(`(()=>{const b=document.querySelector('[data-act=publish]'); b && b.click();})()`); await sleep(2000);
  await evalJs(`(()=>{const b=[...document.querySelectorAll('[data-act=savePublishedStore]')][0]; b && b.click();})()`); await sleep(150);
  const optMsg = await evalJs(`(document.querySelector('.banner.ok')||{}).textContent||''`);
  check('按「存成常用店家」馬上顯示成功＋同步中：' + optMsg, /常用店家/.test(optMsg) && /同步中/.test(optMsg));
  await shot('27-save-store-optimistic.png');
  await sleep(2000);
  check('存好後「同步中」消失', !/同步中/.test(await evalJs(`(document.querySelector('.banner.ok')||{}).textContent||''`)));

  check('沒有 JavaScript 錯誤', errors.length === 0);
  if (errors.length) console.log(errors);
  ws.close(); proc.kill(); server.close();
  const failed = checks.filter(c => !c[1]).length;
  console.log(failed ? `\n${failed} 項失敗` : '\n全部通過');
  process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
