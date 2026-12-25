/* 午餐點餐 LIFF 前端（點餐 + 管理） */
(function () {
  'use strict';
  var CFG = window.LUNCH_CONFIG || {};
  var params = new URLSearchParams(location.search);
  var MOCK = params.has('mock');
  var $app = document.getElementById('app');
  var $sheet = document.getElementById('sheet');


  var APP_BUILD = '20261225-debt1';
  var pickerPending_ = false;

  /* ---------------- 除錯紀錄（給 iPhone 拍照問題用） ---------------- */
  var DBG_KEY = 'lunch_debug_log';
  var DBG = [];
  try { DBG = JSON.parse(sessionStorage.getItem(DBG_KEY) || '[]') || []; } catch (e) { DBG = []; }
  function dbgTime_() {
    var d = new Date();
    function p(n, w) { n = String(n); while (n.length < (w || 2)) n = '0' + n; return n; }
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds()) + '.' + p(d.getMilliseconds(), 3);
  }
  function dbg_(msg) {
    DBG.push(dbgTime_() + ' ' + msg);
    if (DBG.length > 250) DBG = DBG.slice(-250);
    try { sessionStorage.setItem(DBG_KEY, JSON.stringify(DBG)); } catch (e) {}
    var el = document.getElementById('dbgLog');
    if (el) { el.textContent = DBG.join('\n'); el.scrollTop = el.scrollHeight; }
  }
  function dbgFile_(f) {
    if (!f) return '（沒有檔案）';
    return (f.name || '?') + ' type=' + (f.type || '?') + ' size=' + Math.round((f.size || 0) / 1024) + 'KB';
  }
  var DEBUG_ON = /[?&]debug=1/.test(location.search + location.hash);
  try { if (sessionStorage.getItem('lunch_debug_on') === '1') DEBUG_ON = true; } catch (e) {}
  // 網址不好加 ?debug=1 時：連續點 5 下頁面底部的「版本」標籤，可以打開／關閉除錯面板
  var verTapCount_ = 0, verTapAt_ = 0;
  document.addEventListener('click', function (ev) {
    var v = ev.target.closest && ev.target.closest('.ver');
    if (!v) return;
    var now = Date.now();
    verTapCount_ = (now - verTapAt_ < 1500) ? verTapCount_ + 1 : 1;
    verTapAt_ = now;
    if (verTapCount_ >= 5) {
      verTapCount_ = 0;
      DEBUG_ON = !DEBUG_ON;
      try { sessionStorage.setItem('lunch_debug_on', DEBUG_ON ? '1' : '0'); } catch (e) {}
      dbg_('除錯面板 ' + (DEBUG_ON ? '打開' : '關閉'));
      render();
    }
  });
  function debugPanelHtml_() {
    if (!DEBUG_ON) return '';
    return '<details class="dbg" open><summary>' + icon('bug') + '除錯紀錄（拍照沒反應時請截這塊）</summary>' +
      '<div class="row" style="margin:6px 0"><button class="btn sm" data-act="dbgCopy">複製紀錄</button>' +
      '<button class="btn sm" data-act="dbgClear">清除</button></div>' +
      '<pre class="dbglog" id="dbgLog">' + esc(DBG.join('\n')) + '</pre></details>';
  }
  // 這次載入是不是重新載入
  (function () {
    var nav = '';
    try { var e = performance.getEntriesByType && performance.getEntriesByType('navigation')[0]; nav = e ? e.type : ''; } catch (e) {}
    var loads = 0;
    try { loads = Number(sessionStorage.getItem('lunch_loads') || 0) + 1; sessionStorage.setItem('lunch_loads', String(loads)); } catch (e) {}
    dbg_('=== 頁面載入 #' + loads + ' navigation=' + (nav || '?') + ' 版本 ' + APP_BUILD + ' UA=' + navigator.userAgent.slice(0, 120));
  })();
  window.addEventListener('error', function (e) { dbg_('JS 錯誤：' + (e.message || '') + ' @' + (e.filename || '').split('/').pop() + ':' + (e.lineno || '')); });
  window.addEventListener('unhandledrejection', function (e) { dbg_('未處理的 Promise 錯誤：' + ((e.reason && e.reason.message) || e.reason)); });
  ['visibilitychange', 'pageshow', 'pagehide', 'focus', 'blur'].forEach(function (n) {
    var tgt = (n === 'visibilitychange') ? document : window;
    tgt.addEventListener(n, function () {
      var fl = ['photoInput', 'storePhotoInput'].map(function (id) { var el = document.getElementById(id); return id + '.files=' + (el && el.files ? el.files.length : '?'); }).join(' ');
      dbg_('事件 ' + n + (n === 'visibilitychange' ? '(' + document.visibilityState + ')' : '') + ' ' + fl);
    });
  });
  document.addEventListener('click', function (ev) {
    var lab = ev.target.closest && ev.target.closest('label[for=photoInput],label[for=storePhotoInput],label[for=payImageInput],label[for=itemPhotoInput]');
    if (lab) { pickerPending_ = true; dbg_('點了照片按鈕 → ' + lab.getAttribute('for')); }
  }, true);

  var S = {
    user: null, isAdmin: false, menu: null, myOrder: null, menuList: [],
    cart: [], dirty: false, saving: false,
    tab: 'order', adminView: 'publish',
    draft: null, photo: null, extracting: false, extractStart: 0, publishing: false, published: null,
    groups: [], menus: [], sumMenuId: '', sum: null, sumLoading: false,
    stores: [], storeEdit: null, publishedStore: null, savedStoreMsg: '',
    payMethods: null, payLoading: false, payBusy: false, payEdit: null, copyingMenu: '',
    itemPhotos: [], photoTarget: null, photoUploading: '',
    unsent: null, movedFrom: '', menuTouched: false, // 截止了沒送出的內容、舊連結的菜單編號、自己切換過菜單
    sumMode: 'menu', debts: null, debtsLoading: false, debtsErr: '', sumExtra: null, // 統計頁看單份還是欠款總表；清單以外的舊菜單
    orderAt: 0, sums: {} // 點餐頁什麼時候更新的、看過的統計（只放記憶體，不存進手機）
  };

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) { return '$' + (Number(n) || 0).toLocaleString('en-US'); }
  /* 線條圖示（Lucide 風格，直接內嵌，不載外部資源）。icon('clock') / icon('plus', 'lg') */
  var ICONS = {
    clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
    phone: '<path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.8 19.8 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.13.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.57 2.81.7A2 2 0 0 1 22 16.92z"/>',
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    minus: '<path d="M5 12h14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    checkCircle: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
    alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
    trash: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z"/><circle cx="12" cy="13" r="3"/>',
    sparkles: '<path d="M12 3l1.9 5.8L20 11l-6.1 2.2L12 19l-1.9-5.8L4 11l6.1-2.2z"/><path d="M19 3v4"/><path d="M21 5h-4"/>',
    send: '<path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>',
    share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4"/><path d="m15.4 6.5-6.8 4"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
    clipboard: '<rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/>',
    store: '<path d="M3 9 4.5 4h15L21 9"/><path d="M4 9v11h16V9"/><path d="M3 9a3 3 0 0 0 6 0 3 3 0 0 0 6 0 3 3 0 0 0 6 0"/><path d="M10 20v-5h4v5"/>',
    star: '<path d="m12 2 3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01z"/>',
    users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    wallet: '<path d="M19 7V4a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h15a1 1 0 0 1 1 1v4h-3a2 2 0 0 0 0 4h3a1 1 0 0 0 1-1v-2"/><path d="M3 5v14a2 2 0 0 0 2 2h15a1 1 0 0 0 1-1v-4"/>',
    card: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M2 10h20"/>',
    bank: '<path d="M3 22h18"/><path d="M6 18v-7"/><path d="M10 18v-7"/><path d="M14 18v-7"/><path d="M18 18v-7"/><path d="M12 2 21 7H3z"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
    note: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M16 13H8"/><path d="M16 17H8"/>',
    cup: '<path d="m6 8 1.75 12.28a2 2 0 0 0 2 1.72h4.54a2 2 0 0 0 2-1.72L18 8"/><path d="M5 8h14"/><path d="m12 8 1-6h2"/>',
    utensils: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
    chevronDown: '<path d="m6 9 6 6 6-6"/>',
    chevronRight: '<path d="m9 18 6-6-6-6"/>',
    arrowLeft: '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
    bug: '<path d="m8 2 1.88 1.88"/><path d="M14.12 3.88 16 2"/><path d="M9 7.13v-1a3 3 0 1 1 6 0v1"/><path d="M12 20c-3.3 0-6-2.7-6-6v-3a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v3c0 3.3-2.7 6-6 6"/><path d="M12 20v-9"/>',
    more: '<circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/><circle cx="5" cy="12" r="1.6"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>'
  };
  function icon(name, size) {
    return '<svg class="ic' + (size ? ' ' + size : '') + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (ICONS[name] || '') + '</svg>';
  }
  var toastTimer;
  function toast(msg, ms) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.add('hidden'); }, ms || 2200);
  }
  function liffUrl(menuId) { return 'https://liff.line.me/' + (CFG.LIFF_ID || '') + (menuId ? '?menu=' + encodeURIComponent(menuId) : ''); }
  function copyText(text, msg) {
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(msg || '已複製'); } catch (e) { toast('複製失敗，請長按文字手動複製'); }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(msg || '已複製'); }, fallback);
    } else fallback();
  }
  function loadScript(src) {
    return new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = src; s.charset = 'utf-8'; s.onload = res;
      s.onerror = function () { var e = new Error('載入 LINE SDK 失敗，請檢查網路'); e.net = true; rej(e); };
      document.head.appendChild(s);
    });
  }

  /* ---------------- API ---------------- */
  /* 斷線重試開始 */
  /**
   * 連線中斷（iPhone 顯示「Load failed」）的處理。
   * 只有「重送也不會重複」的動作才自動重試；發布、推播這類可能已經做完，只提示先確認。
   */
  var RETRY_ACTIONS_ = ['login', 'bootstrap', 'getMenu', 'getSummary', 'adminData', 'listMenus', 'listStores', 'listGroups', 'listAdmins',
    'getPayInfo', 'getPayImages', 'getItemPhotos', 'myHistory', 'listDebts', 'saveOrder', 'claimPaid', 'setRealName'];
  var NET_HINTS_ = {
    saveOrder: '網路不穩，不確定有沒有送出',
    claimPaid: '網路不穩，請再按一次',
    setRealName: '網路不穩，請再試一次',
    extractMenu: '連線中斷，AI 辨識沒有完成。請再按一次辨識',
    publishMenu: '連線中斷，不確定有沒有發布成功。請先到「統計收錢」看有沒有這份菜單，沒有再重新發布',
    setPaidAll: '連線中斷，不確定有沒有存好。已重新整理，請再看一次',
    pushMenu: '連線中斷，不確定有沒有推播成功。請先看群組有沒有收到，再決定要不要重推'
  };
  var NET_WAIT_ = [800, 2000];
  /** fetch 斷線一定是 TypeError；訊息會跟著手機語言變，所以不看文字 */
  function isNetError_(e) { return !!e && (e.net === true || e.name === 'TypeError' || e.name === 'AbortError'); }
  function netError_(action) {
    var e = new Error(NET_HINTS_[action] || (RETRY_ACTIONS_.indexOf(action) >= 0 ? '網路不穩，連線失敗，請再試一次' : '連線中斷，不確定有沒有完成。請重新整理確認後，再決定要不要重按'));
    e.net = e.done = true; // done：已經重試過了，外層不要再重試一輪
    return e;
  }
  /** 切到別的 App 時先不重試，回到點餐頁再試 */
  function whenVisible_() {
    if (document.visibilityState !== 'hidden') return Promise.resolve();
    return new Promise(function (res) {
      document.addEventListener('visibilitychange', function f() {
        if (document.visibilityState === 'hidden') return;
        document.removeEventListener('visibilitychange', f); res();
      });
    });
  }
  /** once(n)：送一次，n 是第幾次（從 0 開始）。重試過才收到的錯誤會標 retried */
  function netRetry_(action, once) {
    var max = RETRY_ACTIONS_.indexOf(action) >= 0 ? NET_WAIT_.length : 0;
    var go = function (n) {
      var t0 = Date.now();
      return once(n).catch(function (e) {
        if (!isNetError_(e)) { if (n && e && typeof e === 'object') e.retried = true; throw e; }
        if (e.done) throw netError_(action);
        logNetFail_(action, Date.now() - t0, n);
        if (n >= max) throw netError_(action);
        return whenVisible_().then(function () {
          return new Promise(function (res) { setTimeout(res, NET_WAIT_[n]); });
        }).then(function () { return go(n + 1); });
      });
    };
    return go(0);
  }
  /* 斷線重試結束 */
  /* 正在存幾筆、存過幾次：背景抓資料時剛好在存，拿到的可能是存之前的，不能拿來蓋掉畫面 */
  var WRITES_ = ['saveOrder', 'cancelOrder', 'claimPaid', 'setPaid', 'setPaidAll', 'closeMenu', 'reopenMenu'];
  var writes_ = 0, writeSeq_ = 0;
  /** 開始讀之前呼叫；讀完再呼叫它回傳的函式，true = 讀的期間沒有存過東西 */
  function readMark_() { var q = writeSeq_; return function () { return !writes_ && q === writeSeq_; }; }
  function api(action, data) {
    var p = netRetry_(action, function (n) { return apiOnce_(action, data, n); });
    if (WRITES_.indexOf(action) < 0) return p;
    writes_++; writeSeq_++;
    var end = function () {
      writes_--; writeSeq_++;
      if (!writes_ && refreshDue_) setTimeout(function () { autoRefresh_(0); }, 0);
    };
    p.then(end, end);
    return p;
  }
  /** 存完順便回傳最新數字（key）的動作：期間還存了別的，那份數字可能少算，丟掉讓畫面自己再抓 */
  function cleanWrite_(action, data, key) {
    var p = api(action, data), q = writeSeq_;
    return p.then(function (r) { if (writes_ || writeSeq_ !== q + 1) delete r[key]; return r; });
  }
  function apiOnce_(action, data, n) {
    if (MOCK) {
      var t0 = Date.now();
      return window.MockApi.call(action, data).then(function (j) { if (j._t) logPerf_(action, Date.now() - t0 + 1300, j._t); return j; });
    }
    if (!liffReady) startLiff_(); // 上次登入失敗：重新登入再送
    return liffReady.then(function () { return apiNow_(action, data, n); });
  }
  function apiNow_(action, data, n) {
    var body = Object.assign({ action: action, accessToken: window.liff.getAccessToken() }, data || {});
    var text = JSON.stringify(body), t0 = Date.now();
    // 用 text/plain 送 POST：瀏覽器不會先送 OPTIONS 預檢，Apps Script 才不會有 CORS 問題。
    // Apps Script 會回 302 轉址到 googleusercontent.com，fetch 預設會自動跟過去。
    // 送訂單、我付了：畫面先顯示成功，keepalive 讓頁面被關掉時請求還會送完
    var opt = { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: text };
    if (!n && (action === 'saveOrder' || action === 'claimPaid') && text.length < 60000) opt.keepalive = true;
    return fetch(CFG.API_URL, opt).then(function (r) {
      if (!r.ok) throw new Error('伺服器錯誤（' + r.status + '）');
      return r.text();
    }).then(function (t) {
      var j;
      try { j = JSON.parse(t); } catch (e) { throw new Error('後端回應不是 JSON，請確認 API_URL 是 /exec 結尾，且部署權限是「所有人」'); }
      if (j._t) logPerf_(action, Date.now() - t0, j._t);
      if (!j.ok) throw new Error(j.error || '發生錯誤');
      return j;
    });
  }
  /* 速度紀錄（只有管理員的回應有 _t）：記最近 40 筆在手機裡，點餐頁最下面「速度紀錄」可以看、可以複製 */
  var PERF_KEY = 'lunch_perf_v1';
  function perfLog_() { try { return JSON.parse(localStorage.getItem(PERF_KEY) || '[]') || []; } catch (e) { return []; } }
  function logPerf_(action, rt, t) {
    var list = perfLog_();
    list.push({ at: Date.now(), a: action, rt: rt, be: t.total, s: t.steps || [] });
    try { localStorage.setItem(PERF_KEY, JSON.stringify(list.slice(-40))); } catch (e) {}
  }
  /** 斷線也記一筆，之後才查得出是哪個動作、是不是切換 App 造成的 */
  var hiddenAt_ = 0;
  document.addEventListener('visibilitychange', function () { hiddenAt_ = Date.now(); });
  function logNetFail_(action, ms, n) {
    var bg = document.visibilityState === 'hidden' || (hiddenAt_ && Date.now() - hiddenAt_ < ms + 3000);
    dbg_('斷線 ' + action + ' 第 ' + (n + 1) + ' 次，' + ms + 'ms' + (bg ? '，切換過 App' : ''));
    var list = perfLog_();
    list.push({ at: Date.now(), a: action, rt: ms, fail: n + 1, bg: bg ? 1 : 0 });
    try { localStorage.setItem(PERF_KEY, JSON.stringify(list.slice(-40))); } catch (e) {}
  }
  function perfText_() {
    var sec = function (ms) { return (ms / 1000).toFixed(2); };
    return perfLog_().map(function (p) {
      var d = new Date(p.at);
      var hm = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
      if (p.fail) return hm + ' ' + p.a + ' ❌ 斷線（第 ' + p.fail + ' 次）' + sec(p.rt) + 's' + (p.bg ? '，當時切換過 App' : '');
      return hm + ' ' + p.a + ' 往返 ' + sec(p.rt) + 's｜後端 ' + sec(p.be) + 's' +
        (p.s.length ? '：' + p.s.map(function (x) { return x[0] + ' ' + sec(x[1]); }).join('、') : '');
    }).join('\n');
  }
  function openPerf_() {
    var t = perfText_();
    showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3>速度紀錄</h3>' +
      '<p class="muted small">「往返」是從按下去到收到回應；「後端」是 Apps Script 處理的時間，差的部分是網路和 Google 的固定成本。複製後貼給開發者，就能找出最慢的步驟。</p>' +
      (t ? '<pre class="perflog">' + esc(t) + '</pre><button class="btn primary block" data-act="copyPerf">' + icon('copy') + '複製全部</button>' +
        '<button class="btn ghost block" style="margin-top:8px" data-act="clearPerf">清除紀錄</button>'
        : '<div class="empty">還沒有紀錄。後端更新後，管理員每次操作都會記一筆。</div>') + '</div>');
  }

  /* ---------------- 啟動 ---------------- */
  function fatal(msg) {
    $app.innerHTML = '<div class="card"><h2>' + icon('alert') + '無法開啟</h2><p>' + esc(msg) + '</p>' +
      '<button class="btn primary" onclick="location.reload()">重試</button></div>';
  }

  /* 啟動流程（越快畫出畫面越好）：
   * 1. 先用上次存在手機裡的資料（localStorage）馬上畫出畫面，標示「更新中」
   * 2. 同時：載入 LINE SDK → liff.init；也先送一個 ping 叫醒後端
   * 3. 登入好之後只呼叫一次 bootstrap（菜單、我的訂單、收款方式；管理員再加菜單清單、店家、群組）
   * 4. 拿到新資料就重畫，並存回手機
   */
  var BOOT_KEY = 'lunch_boot_v1';
  var liffReady = null; // 登入好的 Promise；api() 會先等它
  var bootT0 = Date.now();
  function saveBootCache_(r) {
    if (r.admin && r.admin.sum) r = Object.assign({}, r, { admin: Object.assign({}, r.admin, { sum: undefined }) }); // 統計有同事的訂單，不存進手機
    try { localStorage.setItem(BOOT_KEY, JSON.stringify({ t: Date.now(), r: r })); }
    catch (e) {
      // 太大（收款圖片）就不存圖片
      try { var r2 = Object.assign({}, r); delete r2.payMethods; localStorage.setItem(BOOT_KEY, JSON.stringify({ t: Date.now(), r: r2 })); } catch (e2) {}
    }
  }
  function loadBootCache_() {
    try {
      var c = JSON.parse(localStorage.getItem(BOOT_KEY) || 'null');
      if (!c || !c.r || Date.now() - c.t > 3 * 86400e3) return null;
      // 快取裡的「開放中」可能已經過時，用現在時間重算
      (c.r.menus || []).forEach(function (x) { if (x.menu) x.menu.open = menuIsOpen_(x.menu, Date.now()); });
      return c.r;
    } catch (e) { return null; }
  }
  /** keep：讀的時候剛好在送訂單，訂單留畫面上那份 */
  function applyBoot_(r, fromCache, keep) {
    S.user = r.user; S.isAdmin = r.isAdmin; S.isOwner = !!r.isOwner;
    S.stale = !!fromCache;
    if (r.itemPhotos) S.itemPhotos = r.itemPhotos;
    var b = bootMenu_(menusOf_(r), deepMenuId_(), S.menuTouched && S.menu ? S.menu.menuId : '', Date.now());
    S.movedFrom = b.moved;
    applyMenuList_(r, b.id, keep);
    if (!fromCache) S.orderAt = Date.now();
    if (keep) refreshDue_ = true;
    if (r.payMethods) setPayMethods_(r.payMethods);
    if (r.admin) {
      S.menus = r.admin.menus || [];
      S.stores = r.admin.stores || [];
      S.groups = r.admin.groups || [];
      if (!fromCache && !keep) gotSum_(r.admin.sum);
      pickSumMenu_();
      if (!fromCache) S.adminLoadedAt = Date.now();
    }
    renderMe();
    if (S.isAdmin) document.getElementById('tabs').classList.remove('hidden');
  }
  /**
   * 自動更新：GitHub Pages 會讓瀏覽器把網頁暫存 10 分鐘，LINE 內建瀏覽器有時放更久，發布新版後還是開到舊的。
   * 打開時向伺服器問最新版本號（version.txt，發布時自動產生，不經過快取），比手上的新就重新開一次。
   * 用 liff.line.me 的網址重開（多帶 _v=版本），網址不一樣，LINE 就不會拿暫存的舊頁面。
   * 同一個版本 10 分鐘內只重開一次，避免一直重開；超過 6 秒才問到就不重開（使用者可能已經在操作）。
   */
  var RELOAD_KEY = 'lunch_reload_for';
  function checkVersion_() {
    if (MOCK || !CFG.LIFF_ID || !window.fetch) return;
    var t0 = Date.now();
    fetch('version.txt?t=' + t0, { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (v) {
      v = String(v || '').trim();
      if (!v || v === APP_BUILD || !/^[\w.-]{1,40}$/.test(v) || Date.now() - t0 > 6000) return;
      var last = {};
      try { last = JSON.parse(localStorage.getItem(RELOAD_KEY) || '{}') || {}; } catch (e) {}
      if (last.v === v && Date.now() - (last.t || 0) < 600000) return;
      try { localStorage.setItem(RELOAD_KEY, JSON.stringify({ v: v, t: Date.now() })); } catch (e) {}
      dbg_('有新版本 ' + v + '（目前 ' + APP_BUILD + '），重新開啟');
      var url = liffUrl(deepMenuId_());
      location.replace(url + (url.indexOf('?') >= 0 ? '&' : '?') + '_v=' + encodeURIComponent(v));
    }).catch(function () {});
  }
  /** 載入 LINE SDK 並登入。失敗就清掉 liffReady，下一次 api() 會重新登入 */
  function startLiff_() {
    var p = liffReady = netRetry_('login', function () {
      return (window.liff && window.liff.init ? Promise.resolve() : loadScript('https://static.line-scdn.net/liff/edge/2/sdk.js')).then(function () {
        return window.liff.init({ liffId: CFG.LIFF_ID });
      });
    }).then(function () {
      if (!window.liff.isLoggedIn()) { window.liff.login({ redirectUri: location.href }); throw 'redirect'; }
      dbg_('LINE 登入好了（' + (Date.now() - bootT0) + 'ms）');
    });
    p.catch(function (e) { if (e !== 'redirect' && liffReady === p) liffReady = null; });
  }
  function init() {
    checkVersion_();
    var cached = loadBootCache_();
    var first = true;
    function firstView_() {
      if (!first) return;
      first = false;
      var v = params.get('view') || '';
      if (S.isAdmin && v.indexOf('admin') === 0) {
        S.tab = 'admin';
        if (v === 'admin-summary') S.adminView = 'summary';
        if (v === 'admin-pay') S.adminView = 'pay';
        enterAdmin();
      }
      if (params.get('demo') === 'cart' && S.menu) demoCart();
    }
    if (cached) {
      applyBoot_(cached, true);
      firstView_();
      render();
      dbg_('用手機裡的資料先畫面（' + (Date.now() - bootT0) + 'ms）');
    }
    if (MOCK) {
      liffReady = Promise.resolve();
      var f = document.createElement('div'); f.className = 'mockflag'; f.textContent = '模擬模式';
      document.body.appendChild(f);
    } else {
      if (!CFG.LIFF_ID || !CFG.API_URL) return fatal('config.js 裡的 LIFF_ID 或 API_URL 還沒填。請看 SETUP.md 第 8 步。');
      // 叫醒後端（不用登入、不等結果），和載入 LINE SDK 同時進行
      try { fetch(CFG.API_URL, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: '{"action":"ping"}' }).catch(function () {}); } catch (e) {}
      startLiff_();
    }
    var ok;
    S.bootPending = liffReady.then(function () {
      ok = readMark_();
      return api('bootstrap', { menuId: deepMenuId_(), lazyPayImages: true }).catch(function (e) {
        // 後端還是舊版（沒有 bootstrap）→ 用舊的 getMenu
        if (/未知的動作/.test(e.message)) return api('getMenu', { menuId: deepMenuId_() });
        throw e;
      });
    }).then(function (r) {
      dbg_('後端資料到了（' + (Date.now() - bootT0) + 'ms）');
      S.bootPending = null;
      applyBoot_(r, false, !ok());
      saveBootCache_(r);
      firstView_();
      render();
      if (S.myOrder && !r.payMethods) loadPayMethods();
    }).catch(function (e) {
      S.bootPending = null;
      if (e === 'redirect') return;
      if (cached) { S.stale = false; S.staleError = (e && e.message) || String(e); render(); toast('更新失敗：' + S.staleError, 5000); return; }
      fatal(e && e.message ? e.message : String(e));
    });
  }

  function renderMe() {
    var u = S.user || {};
    document.getElementById('me').innerHTML =
      (u.picture ? '<img src="' + esc(u.picture) + '" alt="">' : '') + '<span>' + esc(u.name || '') + '</span>';
  }

  /* ----- 好幾份菜單同時開放（例如便當＋飲料） ----- */
  /** 分享連結指定的菜單：?menu=xxx（LIFF 也可能放在 liff.state 裡） */
  function deepMenuId_() {
    var q = new URLSearchParams(location.search);
    var id = q.get('menu') || '';
    if (!id && q.get('liff.state')) {
      try { id = new URLSearchParams(q.get('liff.state').replace(/^[^?]*\?/, '')).get('menu') || ''; } catch (e) {}
    }
    return /^[\w-]{1,40}$/.test(id) ? id : '';
  }
  var LAST_MENU_KEY = 'lunch_last_menu';
  /** 後端回傳的菜單清單（舊版後端只有 menu/myOrder，也能用） */
  function menusOf_(r) { return r.menus || (r.menu ? [{ menu: r.menu, myOrder: r.myOrder }] : []); }
  function applyMenuList_(r, wantId, keep) {
    var list = menusOf_(r);
    // 讀的時候剛好在送訂單：拿到的可能是送出前的，用畫面上那份，不要讓訂單突然不見
    if (keep) {
      syncMenuEntry_();
      list.forEach(function (x) { S.menuList.forEach(function (y) { if (x.menu.menuId === y.menu.menuId) x.myOrder = y.myOrder; }); });
    }
    S.menuList = list;
    // 分享連結指定的菜單綁了別的群組（自己不是成員）
    S.denied = r.denied || null;
    var cur = S.menu ? S.menu.menuId : '';
    var last = '';
    try { last = localStorage.getItem(LAST_MENU_KEY) || ''; } catch (e) {}
    var now = Date.now();
    // 過了截止時間就當作已截止（手機裡記住的舊資料，「開放中」可能已經過時）
    list.forEach(function (x) { if (x.menu && x.menu.open && Number(x.menu.cutoff) && x.menu.cutoff <= now) x.menu.open = false; });
    var has = function (id) { return id && list.some(function (x) { return x.menu.menuId === id; }); };
    var isOpen = function (id) { return id && list.some(function (x) { return x.menu.menuId === id && x.menu.open; }); };
    var firstOpen = (list.filter(function (x) { return x.menu.open; })[0] || { menu: {} }).menu.menuId;
    // 順序：分享連結指定的 → 正在看、而且還開著的 → 上次看、而且還開著的 → 第一份開放中的 → 剛剛看的 → 第一份
    var pickId = has(wantId) ? wantId : isOpen(cur) ? cur : isOpen(last) ? last : firstOpen ? firstOpen :
      has(cur) ? cur : has(last) ? last : (list[0] || { menu: {} }).menu.menuId;
    var e = list.filter(function (x) { return x.menu.menuId === pickId; })[0];
    if (e) setMenu(e.menu, e.myOrder); else setMenu(null, null);
  }
  /** 目前這份菜單的「我的訂單」寫回清單，切換時才不會遺失 */
  function syncMenuEntry_() {
    if (!S.menu) return;
    S.menuList.forEach(function (x) { if (x.menu.menuId === S.menu.menuId) x.myOrder = S.myOrder; });
  }
  function switchMenu_(id) {
    syncMenuEntry_();
    var e = S.menuList.filter(function (x) { return x.menu.menuId === id; })[0];
    if (!e) return;
    S.menuTouched = true; S.movedFrom = '';
    try { localStorage.setItem(LAST_MENU_KEY, id); } catch (er) {}
    closeSheet();
    setMenu(e.menu, e.myOrder);
    render(); window.scrollTo(0, 0);
    if (S.myOrder) loadPayMethods();
  }
  /** 背景更新點餐頁，留在目前這份。讀的時候剛好在送訂單、或換到別份了，就丟掉，晚點再更新 */
  function reloadMenus_() {
    var cur = S.menu ? S.menu.menuId : '', ok = readMark_();
    S.orderAt = Date.now();
    return api('getMenu', { menuId: cur || deepMenuId_() }).then(function (r) {
      var id = S.menu ? S.menu.menuId : '';
      if (!ok() || (id !== cur && !menusOf_(r).some(function (x) { return x.menu.menuId === id; }))) { refreshDue_ = true; return; }
      S.stale = false; S.staleError = '';
      applyMenuList_(r, id);
      if (S.tab === 'order') render();
    }).catch(function () {});
  }
  function pastCutoff_(m) { return !!m && m.open && Number(m.cutoff) > 0 && m.cutoff <= Date.now(); }
  /** 這份已經截止：清單和畫面都改成已截止，還沒送出的另外提醒 */
  function markClosed_(menuId) {
    S.menuList.forEach(function (x) { if (x.menu.menuId === menuId) x.menu.open = false; });
    if (!S.menu || S.menu.menuId !== menuId) return;
    S.menu.open = false; setMenu(S.menu, S.myOrder);
    if (S.unsent && S.tab === 'order') window.scrollTo(0, 0); // 提醒在最上面
  }
  /** 後端說已經截止了（例如管理員剛結單）：畫面跟著改 */
  function lateError_(e, menuId) {
    if (e.net || !/截止/.test(e.message)) return false;
    markClosed_(menuId);
    return true;
  }
  /** 截止時間到：畫面馬上改成已截止（視窗開著也一樣），過幾秒再抓一次，看有沒有延長、拿最後的數字 */
  function checkCutoff_() {
    var hit = false, had = S.unsent;
    S.menuList.concat([{ menu: S.menu }]).forEach(function (x) { if (pastCutoff_(x.menu)) { hit = true; markClosed_(x.menu.menuId); } });
    S.menus.forEach(function (m) { if (pastCutoff_(m)) m.open = false; });
    if (S.sum && pastCutoff_(S.sum.menu)) { hit = true; S.sum.menu.open = false; S.sum.wait = true; }
    if (!hit) return false;
    if (S.unsent && S.unsent !== had && S.tab === 'order') toast('時間到了，' + (orderHasLines_(S.myOrder) ? '你後來改的' : '你選的餐點') + '沒有送出', 6000);
    if (S.tab === 'order' || S.adminView === 'summary') render();
    if (S.sum && callSheetOpen_()) callSheet_();
    // 點餐頁每個人錯開幾秒，不要同一秒一起抓
    setTimeout(function () { refreshDue_ = true; autoRefresh_(0); }, S.tab === 'order' ? 2000 + Math.random() * 10000 : 3000);
    return true;
  }
  /**
   * 自動更新目前這一頁：切回頁面、截止時間到的時候。age：離上次更新超過多久（毫秒）才要更新。
   * 不會每隔幾秒一直抓，Google 同時最多只能跑 30 個。
   */
  var refreshDue_ = false;
  function autoRefresh_(age) {
    var sum = S.tab === 'admin' && S.adminView === 'summary', debts = sum && S.sumMode === 'debts';
    if (!S.user || S.bootPending || document.visibilityState === 'hidden' || (S.tab === 'admin' && !sum)) return;
    if (!refreshDue_ && Date.now() - ((debts ? S.debts && S.debts.at : sum ? S.sum && S.sum.at : S.orderAt) || 0) < age) return;
    // 開著視窗、正在送出時先不動，記著，等一下再更新（報給店家的視窗在等最後的數字，要更新）
    refreshDue_ = (sheetOpen_() && !(sum && callSheetOpen_())) || writes_ > 0 || S.saving || !!S.sending;
    if (refreshDue_) return;
    if (!sum) reloadMenus_(); else if (debts) loadDebts_(true); else if (!S.sumLoading) loadSummary(true);
  }
  function staleHtml_() {
    if (S.staleError) return '<div class="banner err small">' + icon('alert') + '<span>更新失敗，畫面是上次的資料：' + esc(S.staleError) + '</span><button class="btn sm" style="flex:none;margin-left:auto" data-act="reload">重試</button></div>';
    return S.stale ? '<div class="stale"><span class="spinner inline"></span> 更新中…（先顯示上次的資料）</div>' : '';
  }
  function sameDay_(ms) { return formatTime_(ms).split(' ')[0] === formatTime_(Date.now()).split(' ')[0]; }
  function switcherHtml_() {
    if (S.menuList.length < 2) return '';
    return '<div class="menusw" role="tablist">' + S.menuList.map(function (x) {
      var m = x.menu, on = S.menu && m.menuId === S.menu.menuId;
      var o = on ? S.myOrder : x.myOrder;
      var un = !m.open && (on ? S.unsent : leftover_(m, o));
      return '<button class="mtab' + (on ? ' on' : '') + (m.open ? '' : ' closed') + '" data-act="switchMenu" data-id="' + esc(m.menuId) + '" role="tab">' +
        '<span class="mname">' + esc(m.store) + '</span>' +
        '<span class="msub">' + (m.open ? icon('clock') + ' ' + esc(sameDay_(m.cutoff) ? m.cutoffText.replace(/^\d+\/\d+ /, '') : m.cutoffText) + ' 截止' : '已截止') + '</span>' +
        (un ? '<span class="mmine no">' + icon('alert') + (orderHasLines_(o) ? '修改沒送出' : '沒有送出') + '</span>' :
          orderHasLines_(o) ? '<span class="mmine">' + icon('check') + '已點 ' + money(o.amount) + '</span>' : (o ? '<span class="mmine">待退款</span>' : '')) + '</button>';
    }).join('') + '</div>';
  }

  /** 傳送中的訂單：後端確認前先留在手機裡，頁面中途被關掉，下次打開還在（標成「還沒送出」） */
  function sendKey_(menuId) { return 'lunch_sending_' + menuId; }
  function draftKey(menuId) { return 'lunch_cart_' + (menuId || (S.menu ? S.menu.menuId : '')); }
  /**
   * 開頁要看哪一份，回傳 { id, moved }。自己切換過就留在那份，不然看連結指定的。
   * 連結指定的已截止、自己在那份沒有訂單也沒有沒送出的、又有別份開放中 → 改看開放中的，moved 是原本那份的編號。
   */
  function bootMenu_(list, deepId, touchedId, now) {
    var find = function (id) { return id ? list.filter(function (x) { return x.menu && x.menu.menuId === id; })[0] : null; };
    var open = function (x) { return !!(x.menu && x.menu.open) && !(Number(x.menu.cutoff) && x.menu.cutoff <= now); };
    if (find(touchedId)) return { id: touchedId, moved: '' };
    var e = find(deepId);
    if (e && !open(e) && !e.myOrder && !leftover_(e.menu, null) && list.some(open)) return { id: '', moved: deepId };
    return { id: deepId, moved: '' };
  }
  /**
   * 這份菜單裡還沒送出的內容，沒有就回傳 null。空陣列 = 把訂單清空了，但還沒送出。
   * mem：畫面上正在改的（手機不能存資料時也不會弄丟）。跟已經送出的一樣就不算，順便清掉。
   */
  function leftover_(menu, myOrder, mem) {
    if (!menu) return null;
    var read = function (k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
    var drop = function (k) { try { localStorage.removeItem(k); } catch (e) {} };
    var same = function (ls) { try { return sameOrder_(myOrder, ls, menu.items); } catch (e) { return false; } };
    var dk = draftKey(menu.menuId), sk = sendKey_(menu.menuId);
    var d = mem || read(dk);
    if (Array.isArray(d) && (d.length || orderHasLines_(myOrder))) {
      if (!same(d)) return d;
      drop(dk);
    }
    var p = S.sending === menu.menuId ? null : read(sk); // 正在送的不算
    if (!Array.isArray(p) || !p.length) return null;
    if (!same(p)) return p;
    drop(sk); // 其實有送到
    return null;
  }
  function setMenu(menu, myOrder) {
    var same = !!(menu && S.menu && S.menu.menuId === menu.menuId);
    var left = leftover_(menu, myOrder, same ? (S.dirty ? S.cart : S.unsent) : null);
    S.menu = menu; S.myOrder = myOrder;
    S.cart = cartOf_(myOrder);
    S.dirty = false; S.unsent = null;
    // 還開著：放回購物車（例如不小心關掉頁面）。已經截止：另外提醒，不要混進「我的訂單」
    if (left && menu.open) { S.cart = left; S.dirty = true; }
    else if (left) S.unsent = left;
    // 開著的視窗：菜單換了就關掉，不然會加到別道菜
    if (pick && !pickOk_()) { closeSheet(); toast(menu && !menu.open ? '這份菜單已經截止了' : '菜單更新了，請重新選一次', 4000); }
    else if (cartOpen_()) { if (same && !S.unsent) openCart(); else closeSheet(); }
  }
  /** 後端的訂單 → 購物車 */
  function cartOf_(o) { return ((o && o.lines) || []).map(function (l) { return cartLine(l, S.menu && S.menu.items); }); }
  function cartLine(l, items) {
    var c = { itemId: l.itemId, option: l.option || '', qty: l.qty, note: l.note || '' };
    if (l.sweet) c.sweet = l.sweet;
    if (l.ice) c.ice = l.ice;
    if (l.addons && l.addons.length) c.addons = l.addons.map(function (a) { return typeof a === 'object' ? a.id : a; });
    if (l.setDrink) c.setDrink = { id: l.setDrink.id || '', size: l.setDrink.size || '', temp: l.setDrink.temp || '' };
    if (l.label || l.name) c.label = l.label || lineLabel_(l); // 當初點的完整名稱，itemOf_ 用來核對
    if (l.unitPrice !== undefined) c.unitPrice = l.unitPrice;
    if (items && l.name && labelOf_(c, items) !== c.label) {
      // 菜單改過再重新開放，品項編號會重排：照名稱換成現在的編號，全部對得起來才換
      var idOf = function (n) { return (items.filter(function (x) { return x.name === n; })[0] || {}).id || ''; };
      var t = Object.assign({}, c, { itemId: idOf(l.name) });
      if (c.addons) t.addons = l.addons.map(function (a) { return idOf(a.name); });
      if (c.setDrink && c.setDrink.id) t.setDrink = Object.assign({}, c.setDrink, { id: idOf(l.setDrink.name) });
      if (labelOf_(t, items) === c.label) return t;
    }
    return c;
  }
  /** 用這份菜單算出這一行的完整名稱（含規格、加料、套餐飲料）；菜單上沒有就是空白 */
  function labelOf_(l, items) { try { return lineLabel_(sanitizeLines_([l], items).lines[0]); } catch (e) { return ''; } }
  /** 購物車這一行是菜單上的哪一道。跟當初點的名稱不一樣（編號被別道菜用了）就當作沒有 */
  function itemOf_(l) {
    var it = itemById(l.itemId);
    return it && (!l.label || labelOf_(l, S.menu.items) === l.label) ? it : undefined;
  }
  /** 跟後端用同一套規則決定規格（見 Core.gs resolveOption_），舊訂單沒選規格時畫面和後端算出來的一樣 */
  function effOption(it, option) {
    if (!it) return option || '';
    try { return resolveOption_(it, option).option; } catch (e) { return option || ''; }
  }
  function saveDraft() {
    try {
      if (S.dirty) localStorage.setItem(draftKey(), JSON.stringify(S.cart));
      else localStorage.removeItem(draftKey());
      if (!S.sending && S.menu) localStorage.removeItem(sendKey_(S.menu.menuId));
    } catch (e) {}
  }
  function itemById(id) { return (S.menu.items || []).filter(function (i) { return i.id === id; })[0]; }
  function addonsSum_(ids) {
    var sum = 0;
    (ids || []).forEach(function (id) { var a = itemById(id); if (a) sum += a.price || 0; });
    return sum;
  }
  function addonNames_(ids) {
    return (ids || []).map(function (id) { var a = itemById(id); return a ? a.name : ''; }).filter(function (x) { return x; });
  }
  function unitPrice(it, option, addons, setDrink) {
    var base;
    try { base = (it.price || 0) + resolveOption_(it, option).add; } catch (e) { base = it.price || 0; }
    var sdAdd = 0;
    try { var r = resolveSetDrink_(it, S.menu.items, setDrink); sdAdd = r ? r.add : 0; } catch (e) {}
    return Math.max(0, base + addonsSum_(addons) + sdAdd); // 跟後端一樣，單價不會是負的
  }
  /** 購物車裡套餐飲料的文字，例如「＋鮮奶茶（大） 冰」 */
  function cartSetDrinkText_(it, sd) {
    try { return setDrinkText_(resolveSetDrink_(it, S.menu.items, sd)); } catch (e) { return ''; }
  }
  function cartTotals() {
    var qty = 0, amt = 0;
    S.cart.forEach(function (l) {
      var it = itemOf_(l);
      if (it) amt += unitPrice(it, l.option, l.addons, l.setDrink) * l.qty;
      if (it || !S.dirty) qty += l.qty;
    });
    // 沒有改過的訂單，金額以後端存的為準
    return { qty: qty, amount: !S.dirty && S.myOrder ? S.myOrder.amount : amt };
  }
  function demoCart() {
    S.cart = [{ itemId: 'i1', option: '', qty: 1, note: '少飯' }, { itemId: 'i8', option: '', qty: 1, note: '' }];
    S.dirty = true;
  }

  /* ---------------- 畫面 ---------------- */
  var renderCount_ = 0;
  function render() {
    renderCount_++;
    if (pickerPending_) dbg_('render #' + renderCount_ + '（照片選擇器可能還開著）');
    document.querySelectorAll('#tabs button').forEach(function (b) { b.classList.toggle('active', b.dataset.tab === S.tab); });
    var old = document.getElementById('bottombar');
    if (old) old.remove();
    if (S.tab === 'admin') renderAdmin(); else renderOrder();
    playViewFx_();
  }

  /* ---------- 特效（全部只在事件發生的那一次加 class，一般重畫不會重播） ---------- */
  var lastViewKey_ = '', seenMenus_ = {};
  function playViewFx_() {
    var key = S.tab === 'admin' ? 'admin:' + S.adminView : 'order:' + (S.menu ? S.menu.menuId : '');
    if (key !== lastViewKey_) {
      var first = !lastViewKey_;
      lastViewKey_ = key;
      if (!first) animOnce_($app, 'viewin');
      // 每份菜單第一次出現時，品項依序浮現
      if (S.tab !== 'admin' && S.menu && !seenMenus_[S.menu.menuId]) {
        seenMenus_[S.menu.menuId] = 1;
        Array.prototype.slice.call($app.querySelectorAll('.item'), 0, 12).forEach(function (el, i) {
          el.style.animationDelay = (i * 20) + 'ms'; animOnce_(el, 'risein');
        });
      }
    }
    if (S.fx && S.fx.added && S.tab !== 'admin') {
      var btn = $app.querySelector('.addbtn[data-id="' + S.fx.added + '"]');
      if (btn) { animOnce_(btn, 'pop'); var bd = btn.querySelector('.badge'); if (bd) animOnce_(bd, 'bump'); }
      var sum = document.querySelector('#bottombar .sum b');
      if (sum) animOnce_(sum, 'bump');
    }
    S.fx = null;
  }
  /** 讀取中的骨架畫面（會閃光的灰色框），kind：list = 列表、stats = 統計格子＋列表 */
  function skeletonHtml_(kind, n) {
    var row = '<div class="sk-row"><span class="sk sk-av"></span><span class="sk-col"><span class="sk sk-line w60"></span><span class="sk sk-line w40"></span></span><span class="sk sk-btn"></span></div>';
    var h = '<div class="skeleton" aria-busy="true" aria-label="讀取中">';
    if (kind === 'stats') h += '<div class="grid3" style="margin-bottom:12px">' + new Array(7).join('<span class="sk sk-stat"></span>') + '</div>';
    for (var i = 0; i < (n || 3); i++) h += row;
    return h + '</div>';
  }
  function animOnce_(el, cls) {
    el.classList.remove(cls); void el.offsetWidth; el.classList.add(cls);
    el.addEventListener('animationend', function h(e) { if (e.target !== el) return; el.classList.remove(cls); el.style.animationDelay = ''; el.removeEventListener('animationend', h); });
  }
  function vibrate_(ms) { try { if (navigator.vibrate) navigator.vibrate(ms); } catch (e) {} }
  function reducedMotion_() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  /** 金額從舊值滾到新值（約 0.3 秒） */
  function rollMoney_(el, from, to) {
    if (!el || from == null || from === to || reducedMotion_()) return;
    var t0 = performance.now(), dur = 320;
    el.textContent = money(from);
    setTimeout(function () { if (el.isConnected) el.textContent = money(to); }, dur + 80);
    requestAnimationFrame(function step(now) {
      if (!el.isConnected) return;
      var p = Math.min(1, Math.max(0, (now - t0) / dur));
      p = 1 - Math.pow(1 - p, 3);
      el.textContent = money(Math.round(from + (to - from) * p));
      if (p < 1) requestAnimationFrame(step);
    });
  }
  var rolled_ = {};
  /** 同一份菜單的金額有變才滾，換菜單或第一次出現直接顯示 */
  function rollAmount_(slot, el, amount) {
    var key = S.menu ? S.menu.menuId : '', prev = rolled_[slot];
    if (prev && prev.key === key) rollMoney_(el, prev.amount, amount);
    rolled_[slot] = { key: key, amount: amount };
  }
  /** 成功時的慶祝：ok = 綠色打勾，confetti = 彩色紙花。覆蓋層不擋操作，自己移除 */
  function celebrate_(kind) {
    if (reducedMotion_()) return;
    var fx = document.createElement('div');
    fx.className = 'fxlayer ' + kind;
    if (kind === 'confetti') {
      var colors = ['#EA580C', '#F59E0B', '#16A34A', '#2563EB', '#DB2777', '#FACC15'], h = '';
      for (var i = 0; i < 24; i++) {
        h += '<i style="--x:' + Math.round(Math.random() * 100) + 'vw;--dx:' + Math.round(Math.random() * 120 - 60) + 'px;--r:' + Math.round(Math.random() * 720 - 360) + 'deg;' +
          '--d:' + Math.round(Math.random() * 300) + 'ms;--c:' + colors[i % colors.length] + '"></i>';
      }
      fx.innerHTML = h;
    } else {
      fx.innerHTML = '<svg viewBox="0 0 80 80" aria-hidden="true"><circle cx="40" cy="40" r="34"/><path d="M25 41 l10 10 l20 -22"/></svg>';
    }
    document.body.appendChild(fx);
    vibrate_(kind === 'confetti' ? [10, 40, 10] : 15);
    setTimeout(function () { fx.remove(); }, 1500);
  }

  function statusChip(m) {
    if (m.open) return '<span class="chip open">開放點餐中</span>';
    return '<span class="chip closed">已截止</span>';
  }
  function remainText(m) {
    var ms = m.cutoff - Date.now();
    if (!m.open || ms <= 0) return '';
    var min = Math.floor(ms / 60000);
    return '（還剩 ' + (min >= 60 ? Math.floor(min / 60) + ' 小時 ' : '') + (min % 60) + ' 分）';
  }

  function deniedHtml_() {
    var d = S.denied;
    return d ? '<div class="banner warn">' + icon('lock') + '<span>「' + esc(d.store) + '」只限「' + esc(d.groupName) + '」的成員點餐。' +
      '如果你在那個群組裡，請從群組的連結打開，或在群組輸入「今日菜單」。</span></div>' : '';
  }
  function movedHtml_() {
    var e = S.menuList.filter(function (x) { return x.menu.menuId === S.movedFrom; })[0];
    return e ? '<div class="banner info">' + icon('clock') + '<span>你打開的「' + esc(e.menu.store) + '」' + esc(e.menu.cutoffText) + ' 就截止了，先帶你看開放中的菜單。要看原本那份，按上面標「已截止」的那個。</span></div>' : '';
  }
  /** 截止了還沒送出：寫清楚哪些沒送出、有送出的是什麼 */
  function unsentHtml_() {
    var u = S.unsent;
    if (!u) return '';
    var list = function (ls) { return esc(ls.map(function (l) { return (l.label || (itemById(l.itemId) || {}).name || '品項') + ' ×' + l.qty; }).join('、')); };
    var n = u.reduce(function (t, l) { return t + l.qty; }, 0), had = orderHasLines_(S.myOrder);
    return '<div class="banner err unsent">' + icon('alert') + '<div><b>' +
      (!n ? '你清空了訂單，但沒有送出' : had ? '你後來改的沒有送出' : '你選的 ' + n + ' 份沒有送出，店家不會做') + '</b>' +
      (n ? '<div>' + (had ? '你想改成：' : '沒有送出的：') + list(u) + '</div>' : '') +
      (had ? '<div>店家收到的還是：' + list(S.cart) + '，' + money(S.myOrder.amount) + '</div>' : '') +
      '<div>' + (!n ? '不想要了' : had ? '還是要改' : '還想要') + '的話，請直接找' + esc(S.menu.payOwnerName || '管理員') + '。</div>' +
      '<button class="btn sm" data-act="unsentOk">知道了</button></div></div>';
  }
  function renderOrder() {
    var m = S.menu;
    if (!m) {
      $app.innerHTML = staleHtml_() + deniedHtml_() + '<div class="empty"><div class="big">' + icon('utensils', 'xl') + '</div><p><b>今天還沒有發布菜單</b></p>' +
        (S.isAdmin ? '<button class="btn primary" data-act="tab" data-tab="admin">去發布菜單</button>' : '<p class="muted">等管理員發布後再回來看看</p>') + '</div>' + myIdLink();
      return;
    }
    syncMenuEntry_();
    var soon = m.open && m.cutoff - Date.now() < 30 * 60000;
    var h = staleHtml_() + deniedHtml_() + switcherHtml_() + movedHtml_() + unsentHtml_() + '<div class="card"><div class="row between">' + statusChip(m) +
      (m.phone ? '<a class="phonebtn" href="tel:' + esc(m.phone.replace(/[^\d+]/g, '')) + '">' + icon('phone') + esc(m.phone) + '</a>' : '') + '</div>' +
      '<div class="store">' + esc(m.store) + '</div>' +
      '<div class="meta' + (soon ? ' soon' : '') + '">' + icon('clock') + '<span>' + esc(m.cutoffText) + ' 截止 ' + remainText(m) + '</span></div>' +
      (m.note ? '<div class="meta">' + icon('note') + '<span>' + esc(m.note) + '</span></div>' : '') +
      (m.payOwnerName ? '<div class="meta">' + icon('users') + '<span>發布：' + esc(m.payOwnerName) + '</span></div>' : '') +
      (m.storeNotes ? '<details class="storenotes"><summary>' + icon('alert') + '店家注意事項' + icon('chevronDown') + '</summary><div class="body">' + esc(m.storeNotes) + '</div></details>' : '') + '</div>';

    if (S.myOrder && !S.dirty && !orderHasLines_(S.myOrder)) {
      h += '<div class="banner warn">' + icon('alert') + '<span>你已取消這份訂單' + (m.open ? '，截止前還可以重新點。' : '。') + '</span></div>';
      h += payCardHtml();
    } else if (S.myOrder && !S.dirty) {
      h += '<div class="banner ok">' + icon('checkCircle') + '<span>你的訂單已送出（' + money(S.myOrder.amount) + '）' + (m.open ? '，截止前都可以修改或取消。' : '。') + '</span></div>';
      h += payCardHtml();
    } else if (S.dirty && m.open) {
      h += '<div class="banner warn">' + icon('alert') + '<span>你的訂單有變更還沒送出，記得按下方「送出訂單」。</span></div>';
    }
    if (!m.open) h += '<div class="banner err">' + icon('lock') + '<span>已經截止，不能再點餐或修改。有問題請直接找管理員。</span></div>';

    var counts = {};
    S.cart.forEach(function (l) { if (itemOf_(l)) counts[l.itemId] = (counts[l.itemId] || 0) + l.qty; });
    var lastCat = null;
    (m.items || []).forEach(function (it) {
      if (isAddonItem_(it)) return; // 加料不單獨列出，在選品項時勾選
      var cat = it.category || '';
      if (cat !== lastCat) { if (cat) h += '<div class="cat">' + esc(cat) + '</div>'; lastCat = cat; }
      var sdi = it.setDrink ? '附' + it.setDrink.name + '，可換飲料或大杯' : '';
      h += '<div class="item' + (counts[it.id] ? ' picked' : '') + '"><div class="info"><div class="name">' + esc(it.name) + '</div>' +
        (it.desc ? '<div class="opts">' + esc(it.desc) + '</div>' : '') +
        (sdi && (!it.desc || it.desc.indexOf(it.setDrink.name) < 0) ? '<div class="opts">' + icon('cup') + ' ' + esc(sdi) + '</div>' : '') +
        (it.options && it.options.length ? '<div class="optchips">' + it.options.map(function (o) {
          return '<span>' + esc(o.name) + (o.add ? ' <b>' + (o.add > 0 ? '+' : '') + o.add + '</b>' : '') + '</span>';
        }).join('') + '</div>' : '') + '</div>' +
        '<div class="price">' + (it.price === null ? '時價' : money(it.price)) + '</div>' +
        itemRowPhoto_(m, it) +
        '<button class="addbtn' + (counts[it.id] ? ' has' : '') + '" data-act="pick" data-id="' + esc(it.id) + '"' + (m.open ? '' : ' disabled') + ' aria-label="加入 ' + esc(it.name) + '">' + icon('plus') +
        (counts[it.id] ? '<span class="badge">' + counts[it.id] + '</span>' : '') + '</button></div>';
    });
    var addons = menuAddons_(m.items);
    if (addons.length) {
      h += '<div class="cat">加料</div><div class="addonnote">' + esc(addons.map(function (a) { return a.name + ' +' + a.price; }).join('、')) +
        '<br>點' + (m.items.some(function (x) { return !isAddonItem_(x) && isDrinkItem_(x); }) ? '飲料' : '品項') + '時可以勾選加料。</div>';
    }
    $app.innerHTML = h + myIdLink();

    if (S.cart.length || S.myOrder) {
      var t = cartTotals();
      var bar = document.createElement('div');
      // 快截止了還沒送出：整條換顏色，寫剩幾分鐘
      var min = Math.floor((m.cutoff - Date.now()) / 60000), hurry = m.open && S.dirty && !S.saving && min < 10;
      bar.id = 'bottombar'; bar.className = 'bottombar' + (hurry ? ' hurry' : '');
      bar.innerHTML = '<div class="inner"><div class="sum"><div class="muted small">' + (hurry ? icon('alert') + '還沒送出，剩' + (min < 1 ? '不到 1' : ' ' + min) + ' 分' : '我的訂單 ' + t.qty + ' 份') + '</div><b>' + money(t.amount) + '</b></div>' +
        '<button class="btn" data-act="cart">查看</button>' +
        (m.open ? '<button class="btn primary' + (!S.dirty && !S.saving && orderHasLines_(S.myOrder) ? ' done' : '') + '" data-act="submit"' + (S.dirty && !S.saving ? '' : ' disabled') + '>' +
          (S.saving ? '<span class="spinner inline"></span> 送出中…' : (!S.dirty && orderHasLines_(S.myOrder) ? icon('check') + '已送出' : icon('send') + (orderHasLines_(S.myOrder) ? '更新訂單' : '送出訂單'))) + '</button>' : '') +
        '</div>';
      document.body.appendChild(bar);
      rollAmount_('bar', bar.querySelector('.sum b'), t.amount);
    } else rolled_.bar = null;
    if (params.get('demo') === 'cart' && !S._demoShown) { S._demoShown = true; openCart(); }
  }

  function myIdLink() {
    return '<button class="btn block histbtn" data-act="history">' + icon('clipboard') + '我的點餐紀錄</button>' +
      '<p class="muted small myid"><a href="#" data-act="myid">複製我的 LINE userId（設定管理員用）</a></p>' +
      verLine_();
  }
  function verLine_() {
    return '<p class="muted ver" style="text-align:center">版本 ' + APP_BUILD +
      (S.isAdmin ? '・<a href="#" data-act="perf">速度紀錄</a>' : '') + '</p>';
  }

  /* ----- 品項照片 ----- */
  /*
   * 照片清單（S.itemPhotos，不含圖片）開頁就有；圖片用 getItemPhotos 拿，存在手機裡（photoId＋版本 v）。
   * 用「店名＋品名」（去空白、不分大小寫）對應，跟後端 photoKey_ 一樣。
   */
  var ITEMIMG_KEY = 'lunch_itemimg_v1', ITEMIMG_MAX = 2000000;
  var itemImgMem_ = null, itemImgWant_ = {}, itemImgBusy_ = false;
  function photoKey_(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  function photoFor_(store, item) {
    var sk = photoKey_(store), ik = photoKey_(item);
    if (!sk || !ik) return null;
    return (S.itemPhotos || []).filter(function (p) { return p.store === sk && p.item === ik; })[0] || null;
  }
  function itemImgCache_() {
    if (!itemImgMem_) { try { itemImgMem_ = JSON.parse(localStorage.getItem(ITEMIMG_KEY) || '{}') || {}; } catch (e) { itemImgMem_ = {}; } }
    return itemImgMem_;
  }
  function saveItemImgCache_() {
    var c = itemImgCache_(), ids = Object.keys(c), total = 0;
    ids.sort(function (a, b) { return (c[b].t || 0) - (c[a].t || 0); });
    ids.forEach(function (id) { total += (c[id].d || '').length; if (total > ITEMIMG_MAX) delete c[id]; });
    try { localStorage.setItem(ITEMIMG_KEY, JSON.stringify(c)); }
    catch (e) { itemImgMem_ = {}; try { localStorage.removeItem(ITEMIMG_KEY); } catch (e2) {} }
  }
  /** 有就回傳圖片；沒有就排隊去拿，拿到後把畫面上同一張的位置補上 */
  function itemImg_(p) {
    var c = itemImgCache_()[p.id];
    if (c && c.v === p.v) return c.d;
    itemImgWant_[p.id] = true;
    setTimeout(fetchItemImgs_, 0);
    return '';
  }
  function fetchItemImgs_() {
    if (itemImgBusy_) return;
    var ids = Object.keys(itemImgWant_).slice(0, 8);
    if (!ids.length) return;
    itemImgBusy_ = true;
    api('getItemPhotos', { ids: ids }).then(function (r) {
      var c = itemImgCache_(), now = Date.now();
      ids.forEach(function (id) { delete itemImgWant_[id]; });
      (r.photos || []).forEach(function (p) {
        c[p.id] = { v: p.v, d: p.image, t: now };
        var els = document.querySelectorAll('[data-photo="' + p.id + '"]');
        for (var i = 0; i < els.length; i++) { els[i].classList.remove('loading'); els[i].innerHTML = '<img alt="" src="' + p.image + '">'; }
      });
      saveItemImgCache_();
    }).catch(function () {
      ids.forEach(function (id) { delete itemImgWant_[id]; });
    }).then(function () {
      itemImgBusy_ = false;
      if (Object.keys(itemImgWant_).length) setTimeout(fetchItemImgs_, 0);
    });
  }
  function photoThumb_(p, cls, attrs) {
    if (!p) return '';
    var d = itemImg_(p);
    return '<span class="' + cls + (d ? '' : ' loading') + '" data-photo="' + esc(p.id) + '"' + (attrs || '') + '>' + (d ? '<img alt="" src="' + d + '">' : '') + '</span>';
  }
  /** 點餐頁品項列：有照片顯示縮圖；沒照片給相機鈕（截止後也能加，餐點送到才拍得到） */
  function itemRowPhoto_(m, it) {
    var p = photoFor_(m.store, it.name);
    if (p) return photoThumb_(p, 'ithumb', ' data-act="pick" data-id="' + esc(it.id) + '"');
    if (S.photoUploading === photoKey_(m.store) + '/' + photoKey_(it.name)) return '<span class="iaddphoto busy"><span class="spinner inline"></span></span>';
    return photoLabel_(icon('camera') + '<span>加照片</span>', m.store, it.name, m.menuId, 'iaddphoto');
  }
  function canEditPhoto_(p) { return !!p && (S.isAdmin || (S.user && p.by === S.user.userId)); }
  function photoLabel_(text, store, item, menuId, cls) {
    return '<label class="' + (cls || 'btn sm') + '" for="itemPhotoInput" data-act="photoFor" data-store="' + esc(store || '') + '" data-item="' + esc(item || '') + '"' +
      (menuId ? ' data-menu="' + esc(menuId) + '"' : '') + '>' + text + '</label>';
  }
  /** 選規格視窗上方：大圖＋誰提供；沒照片就給「加照片」 */
  function pickPhotoHtml_(it) {
    var m = S.menu, p = photoFor_(m.store, it.name);
    var busy = S.photoUploading === photoKey_(m.store) + '/' + photoKey_(it.name);
    if (!p) {
      return busy ? '<div class="pickphoto-add busy"><span class="spinner inline"></span><b>上傳中…</b></div>' :
        photoLabel_(icon('camera') + '<b>拍張照片幫大家選</b><span>還沒有照片，拍照或從相簿選一張</span>', m.store, it.name, m.menuId, 'pickphoto-add');
    }
    return photoThumb_(p, 'pickphoto') + '<div class="photoby muted small">' +
      (p.byName ? '照片由 ' + esc(p.byName) + ' 提供' : '') +
      (busy ? ' <span class="spinner inline"></span> 上傳中…' : canEditPhoto_(p) ?
        photoLabel_('換照片', m.store, it.name, m.menuId, 'linkbtn') + '<a href="#" class="linkbtn danger" data-act="delItemPhoto" data-id="' + esc(p.id) + '">刪除</a>' : '') + '</div>';
  }
  /** 管理員的品項列表：相機（沒照片）或小縮圖（有照片，點了換） */
  function editorPhotoHtml_(scope, it) {
    var tg = editTarget_(scope), store = scope === 'store' ? (tg && tg.name) : (tg && tg.store);
    var p = photoFor_(store, it.name);
    var busy = S.photoUploading && S.photoUploading === photoKey_(store) + '/' + photoKey_(it.name);
    if (busy) return '<span class="iconbtn"><span class="spinner inline"></span></span>';
    if (!p) return photoLabel_(icon('camera'), store, it.name, '', 'iconbtn photo');
    return '<span class="photowrap">' + photoLabel_(photoThumb_(p, 'ethumb'), store, it.name, '', 'iconbtn photo has') +
      '<button class="photodel" data-act="delItemPhoto" data-id="' + esc(p.id) + '" aria-label="刪除照片">' + icon('x') + '</button></span>';
  }
  /** 按了「加照片」：記下要加給誰；店名或品名沒填就不開相機 */
  function photoFor__(ev, el) {
    var store = cleanText_(el.dataset.store || ''), item = cleanText_(el.dataset.item || '');
    if (!store || !item) { ev.preventDefault(); toast('請先填好店名和品名，再加照片'); return; }
    if (S.photoUploading) { ev.preventDefault(); toast('上一張照片還在上傳，請稍等'); return; }
    S.photoTarget = { store: store, item: item, menuId: el.dataset.menu || '' };
    pickerPending_ = true;
  }
  function uploadItemPhoto_(file) {
    var t = S.photoTarget;
    if (!t) return;
    var key = photoKey_(t.store) + '/' + photoKey_(t.item);
    S.photoUploading = key; rerenderPhoto_();
    compressItemPhoto_(file).then(function (d) {
      var req = { item: t.item, imageData: d };
      if (t.menuId) req.menuId = t.menuId; else req.store = t.store;
      return api('saveItemPhoto', req).then(function (r) {
        S.itemPhotos = r.itemPhotos || S.itemPhotos;
        var p = photoFor_(t.store, t.item);
        if (p) { itemImgCache_()[p.id] = { v: p.v, d: d, t: Date.now() }; saveItemImgCache_(); }
        toast('📷 已加上照片');
      });
    }).catch(function (e) { toast('❌ ' + e.message, 5000); }).then(function () {
      S.photoUploading = ''; S.photoTarget = null; rerenderPhoto_();
    });
  }
  function deleteItemPhoto_(id) {
    if (!confirm('確定刪除這張照片？')) return;
    api('deleteItemPhoto', { photoId: id }).then(function (r) {
      S.itemPhotos = r.itemPhotos || []; delete itemImgCache_()[id]; saveItemImgCache_();
      toast('已刪除照片'); rerenderPhoto_();
    }).catch(function (e) { toast(e.message, 4000); });
  }
  function rerenderPhoto_() {
    if (pick && sheetOpen_()) renderPick();
    render();
  }

  /* ----- 選品項的底部視窗 ----- */
  var pick = null;
  /** i：修改購物車的第 i 行；不給就是新加一份 */
  function openPick(id, i) {
    var l = i === undefined ? null : S.cart[i], it = l ? itemOf_(l) : itemById(id);
    if (!it) return;
    var sdDef = it.setDrink ? setDrinkItem_(it, S.menu.items) : null, sd = l && l.setDrink;
    pick = { menuId: S.menu.menuId, open: S.menu.open, it: it, edit: l ? i : -1, key: l ? lineKey_(l) : '',
      option: l ? effOption(it, l.option) : defaultOption_(it), qty: l ? l.qty : 1, note: (l && l.note) || '',
      sweet: (l && l.sweet) || '', ice: (l && l.ice) || '', drink: isDrinkItem_(it), warn: false,
      addons: l && l.addons ? l.addons.slice() : [], canAddon: addonAppliesTo_(it, S.menu.items),
      // 套餐飲料：預設套餐附的那杯、第一個杯型（中杯）；溫度要自己選
      sd: it.setDrink ? { id: (sd && sd.id) || (sdDef ? sdDef.id : ''), size: sd ? sd.size : (sdDef ? defaultOption_(sdDef) : ''), temp: (sd && sd.temp) || '' } : null };
    renderPick();
    sheetTop_();
  }
  function renderPick() {
    var it = pick.it;
    var h = '<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button>' +
      pickPhotoHtml_(it) + '<h3>' + esc(it.name) + '</h3>' +
      '<div class="sheetprice">' + (it.price === null ? '時價（金額以店家為準）' : money(it.price)) + '</div>' +
      (it.desc ? '<div class="sheetdesc">' + esc(it.desc) + '</div>' : '');
    // 截止後點照片：只能看，不能再加
    if (!S.menu.open) return showSheet(h + '<p class="muted small">已經截止，不能再加點。</p></div>');
    if (it.options && it.options.length) {
      h += '<div class="label">規格</div><div class="opts-group">';
      // 只有「加價規格」（例如只寫 大+10）才多一個「標準」；欄位式規格（麵/粄條/手工麵疙瘩）每個都列在 options 裡，不再多一個標準
      if (hasStandardOption_(it)) h += '<button class="opt' + (pick.option === '' ? ' on' : '') + '" data-act="opt" data-v="">標準</button>';
      it.options.forEach(function (o) {
        h += '<button class="opt' + (pick.option === o.name ? ' on' : '') + '" data-act="opt" data-v="' + esc(o.name) + '">' +
          esc(o.name) + (o.add ? ' <span class="add">' + (o.add > 0 ? '+' : '') + o.add + '</span>' : '') + '</button>';
      });
      h += '</div>';
    }
    // 飲料：甜度、冰塊兩個單選；餐點：沒有快速備註按鈕，只有自己輸入的備註
    if (pick.drink) {
      h += '<div class="label">甜度 <span class="req">必選</span></div><div class="opts-group">' + DRINK_SWEET_.map(function (v) {
        return '<button class="opt' + (pick.sweet === v ? ' on' : '') + '" data-act="sweet" data-v="' + esc(v) + '">' + esc(v) + '</button>';
      }).join('') + '</div>';
      var iceList = drinkIceChoices_(it);
      h += '<div class="label">' + (iceList.length > DRINK_ICE_.length || iceList.indexOf('去冰') < 0 ? '冰塊／溫度' : '冰塊') + ' <span class="req">必選</span></div><div class="opts-group">' + iceList.map(function (v) {
        return '<button class="opt' + (pick.ice === v ? ' on' : '') + '" data-act="ice" data-v="' + esc(v) + '">' + esc(v) + '</button>';
      }).join('') + '</div>';
    }
    if (pick.sd) h += setDrinkPickHtml_();
    if (pick.canAddon) {
      h += '<div class="label">加料 <span class="muted small">可複選</span></div><div class="opts-group">' + menuAddons_(S.menu.items).map(function (a) {
        return '<button class="opt addon' + (pick.addons.indexOf(a.id) >= 0 ? ' on' : '') + '" data-act="addon" data-v="' + esc(a.id) + '">' +
          esc(a.name) + ' <span class="add">+' + a.price + '</span></button>';
      }).join('') + '</div>';
    }
    h += '<div class="label">份數</div><div class="qtybox"><button data-act="pq" data-d="-1" aria-label="減少">' + icon('minus') + '</button><span>' + pick.qty + '</span><button data-act="pq" data-d="1" aria-label="增加">' + icon('plus') + '</button></div>';
    h += '<div class="label">備註 <span class="muted small">選填</span></div><input class="txt" id="pickNote" maxlength="60" placeholder="' + (pick.drink ? '例如：少冰一點、去珍珠' : '例如：少飯、不要香菜') + '" value="' + esc(pick.note) + '">';
    if (pick.drink && pick.warn && !(pick.sweet && pick.ice)) {
      h += '<div class="banner warn" style="margin-top:12px">' + icon('alert') + '<span>請先選' + (!pick.sweet ? '「甜度」' : '') + (!pick.sweet && !pick.ice ? '和' : '') + (!pick.ice ? '「冰塊」' : '') + '</span></div>';
    }
    if (pick.sd && pick.warn && !pick.sd.temp) h += '<div class="banner warn" style="margin-top:12px">' + icon('alert') + '<span>請先選套餐飲料的「冰／溫／熱」</span></div>';
    var edit = pick.edit >= 0;
    h += '<div class="sheetfoot"><button class="btn primary block lg" data-act="addLine">' + icon(edit ? 'save' : 'plus') + (edit ? '儲存修改 ' : '加入 ') + money(unitPrice(it, pick.option, pick.addons, pick.sd) * pick.qty) + '</button>';
    h += (edit ? '<button class="btn ghost block" data-act="cart">不改了，回我的訂單</button>'
      : '<p class="muted small">同一道菜想要不同備註（例如一份少飯、一份正常），請分開加入。</p>') + '</div></div>';
    showSheet(h);
  }
  /** 套餐飲料：選哪杯（可升級）、杯型（中／大）、冰溫熱 */
  function setDrinkPickHtml_() {
    var it = pick.it, items = S.menu.items, sd = pick.sd;
    var def = setDrinkItem_(it, items), base = setDrinkBase_(it, items);
    var cur = sd.id ? itemById(sd.id) : def;
    var h = '<div class="label">' + icon('cup') + '套餐飲料 <span class="muted small">附' + esc(it.setDrink.name) + '，換別的飲料或大杯要補差價</span></div>';
    if (def) {
      h += '<select class="txt" id="sdSelect">' + menuDrinks_(items).map(function (d) {
        var add = Math.max(0, (d.price || 0) + (d.options && d.options.length && !hasStandardOption_(d) ? (d.options[0].add || 0) : 0) - base);
        return '<option value="' + esc(d.id) + '"' + (cur && cur.id === d.id ? ' selected' : '') + '>' + esc(d.name) +
          (d.id === def.id ? '（套餐附的）' : (add ? ' +' + add : ' +0')) + '</option>';
      }).join('') + '</select>';
      if (cur && cur.options && cur.options.length) {
        h += '<div class="opts-group" style="margin-top:8px">' + (hasStandardOption_(cur) ? [{ name: '', add: 0 }] : []).concat(cur.options).map(function (o) {
          var add = Math.max(0, (cur.price || 0) + (o.add || 0) - base);
          return '<button class="opt' + (sd.size === o.name ? ' on' : '') + '" data-act="sdSize" data-v="' + esc(o.name) + '">' + esc(o.name || '標準') + (add ? ' <span class="add">+' + add + '</span>' : '') + '</button>';
        }).join('') + '</div>';
      }
    }
    var temps = cur ? drinkTemps_(cur) : DRINK_TEMPS_;
    h += '<div class="label">套餐飲料 冰／溫／熱 <span class="req">必選</span></div><div class="opts-group">' + temps.map(function (t) {
      return '<button class="opt' + (sd.temp === t ? ' on' : '') + '" data-act="sdTemp" data-v="' + t + '">' + t + '</button>';
    }).join('') + '</div>';
    return h;
  }
  /**
   * 顯示底部視窗。視窗已經開著時（例如選規格、按 ＋／−）只換掉裡面的內容：
   * 保留原本的 .sheet 元素和捲動位置、不重播滑入動畫，畫面才不會閃一下、往下跳。
   */
  function sheetOpen_() { return !$sheet.classList.contains('hidden') && !sheetCloseT_; }
  function sheetTop_() { var s = $sheet.querySelector(':scope > .sheet'); if (s) s.scrollTop = 0; }
  function cartOpen_() { return sheetOpen_() && !!$sheet.querySelector('.carttotal'); }
  /** 選餐視窗開著時，菜單還是同一份、沒有變成截止、那道菜也沒變；改餐點的話，購物車那一行也還在 */
  function pickOk_() {
    var l = pick.edit >= 0 ? S.cart[pick.edit] : null;
    return !!S.menu && pick.menuId === S.menu.menuId && pick.open === S.menu.open &&
      JSON.stringify(itemById(pick.it.id)) === JSON.stringify(pick.it) && (pick.edit < 0 || (!!l && lineKey_(l) === pick.key));
  }
  function showSheet(h) {
    if (sheetCloseT_) finishClose_();
    var cur = !$sheet.classList.contains('hidden') && $sheet.querySelector(':scope > .sheet');
    var tmp = document.createElement('div');
    tmp.innerHTML = h;
    var next = tmp.firstElementChild;
    if (cur && next && next.classList.contains('sheet') && tmp.children.length === 1) {
      var top = cur.scrollTop;
      var active = document.activeElement && document.activeElement.id && cur.contains(document.activeElement) ? document.activeElement.id : '';
      cur.className = next.className;
      cur.innerHTML = next.innerHTML;
      cur.scrollTop = top;
      if (active && document.getElementById(active)) document.getElementById(active).focus({ preventScroll: true });
      return;
    }
    $sheet.innerHTML = h;
    var s = $sheet.querySelector(':scope > .sheet');
    if (s) {
      s.classList.add('enter');
      s.addEventListener('animationend', function () { s.classList.remove('enter'); }, { once: true });
    }
    $sheet.classList.remove('hidden');
  }
  /** 關閉視窗：往下滑出、背景淡出（0.2 秒），期間不擋點擊；接著馬上開新視窗也沒問題 */
  var sheetCloseT_ = 0;
  function closeSheet() {
    pick = null;
    if ($sheet.classList.contains('hidden') || sheetCloseT_) return;
    if (reducedMotion_() || !$sheet.querySelector(':scope > .sheet')) return finishClose_();
    $sheet.classList.add('closing');
    sheetCloseT_ = setTimeout(finishClose_, 200);
  }
  function finishClose_() {
    clearTimeout(sheetCloseT_); sheetCloseT_ = 0;
    $sheet.classList.remove('closing'); $sheet.classList.add('hidden');
    $sheet.style.background = ''; $sheet.innerHTML = '';
  }
  /** 視窗往下拖可關閉：內容捲到最上面時往下拉，超過 1/3 或用力一甩就關，不然彈回去 */
  (function sheetDrag_() {
    var d = null;
    function reset_() {
      var s = d.s;
      s.style.transition = 'transform .4s var(--spring-soft)';
      s.style.transform = '';
      $sheet.style.background = '';
      s.addEventListener('transitionend', function () { s.style.transition = ''; }, { once: true });
    }
    $sheet.addEventListener('touchstart', function (e) {
      d = null;
      var s = e.target.closest && e.target.closest('.sheet');
      if (!s || s.parentNode !== $sheet || e.touches.length !== 1 || sheetCloseT_) return;
      if (e.target.closest('input,textarea,select')) return;
      var p = e.touches[0];
      d = { s: s, x0: p.clientX, y0: p.clientY, on: false, dy: 0, v: 0, ly: p.clientY, lt: performance.now() };
    }, { passive: true });
    $sheet.addEventListener('touchmove', function (e) {
      if (!d) return;
      var p = e.touches[0], dy = p.clientY - d.y0, dx = p.clientX - d.x0;
      if (!d.on) {
        if (d.s.scrollTop > 0 || dy <= 0 || Math.abs(dx) > dy) { if (Math.abs(dy) > 6 || Math.abs(dx) > 6) d = null; return; }
        d.on = true; d.s.style.transition = 'none';
      }
      if (e.cancelable) e.preventDefault();
      var now = performance.now();
      d.v = (p.clientY - d.ly) / Math.max(1, now - d.lt); d.ly = p.clientY; d.lt = now;
      d.dy = Math.max(0, dy);
      d.s.style.transform = 'translateY(' + d.dy + 'px)';
      $sheet.style.background = 'rgba(15,23,42,' + (0.45 * Math.max(0, 1 - d.dy / d.s.offsetHeight)).toFixed(3) + ')';
    }, { passive: false });
    function end_() {
      if (!d) return;
      if (d.on) {
        if (d.dy > d.s.offsetHeight / 3 || (d.v > 0.5 && d.dy > 24)) { d.s.style.transition = ''; closeSheet(); }
        else reset_();
      }
      d = null;
    }
    $sheet.addEventListener('touchend', end_);
    $sheet.addEventListener('touchcancel', end_);
  })();

  function lineKey_(l) {
    return l.itemId + '|' + (l.option || '') + '|' + (l.note || '') + '|' + (l.sweet || '') + '|' + (l.ice || '') + '|' + (l.addons || []).join(',') +
      (l.setDrink ? '|' + (l.setDrink.id || '') + '|' + (l.setDrink.size || '') + '|' + (l.setDrink.temp || '') : '');
  }
  function addLine() {
    if (!pickOk_()) { closeSheet(); render(); return toast('菜單更新了，請重新選一次', 4000); }
    if (pick.sd && !pick.sd.temp) { pick.warn = true; pick.note = document.getElementById('pickNote').value; renderPick(); return; }
    var note = cleanText_(document.getElementById('pickNote').value, 60);
    var nl = { itemId: pick.it.id, option: pick.option, qty: pick.qty, note: note };
    if (pick.drink && pick.sweet) nl.sweet = pick.sweet;
    if (pick.drink && pick.ice) nl.ice = pick.ice;
    if (pick.sd) nl.setDrink = { id: pick.sd.id, size: pick.sd.size, temp: pick.sd.temp };
    if (pick.canAddon && pick.addons.length) {
      var order = menuAddons_(S.menu.items).map(function (a) { return a.id; });
      nl.addons = pick.addons.slice().sort(function (a, b) { return order.indexOf(a) - order.indexOf(b); });
    }
    nl.label = labelOf_(nl, S.menu.items);
    if (pick.edit >= 0) return saveLine_(nl);
    var key = lineKey_(nl);
    var ex = S.cart.filter(function (l) { return lineKey_(l) === key; })[0];
    if (ex) ex.qty = Math.min(50, ex.qty + pick.qty);
    else S.cart.push(nl);
    S.dirty = true; S.menuTouched = true; saveDraft();
    S.fx = { added: pick.it.id }; vibrate_(10);
    closeSheet(); render();
    toast('已加入，記得按「' + (S.myOrder ? '更新訂單' : '送出訂單') + '」');
  }


  /** 購物車「修改」存檔：換掉那一行；改完跟別行一樣就合併成一行 */
  function saveLine_(nl) {
    var i = pick.edit, key = lineKey_(nl);
    if (key !== pick.key || nl.qty !== S.cart[i].qty) {
      var same = S.cart.filter(function (l, j) { return j !== i && lineKey_(l) === key; })[0];
      if (same) { same.qty = Math.min(50, same.qty + nl.qty); S.cart.splice(i, 1); } else S.cart[i] = nl;
      S.dirty = true; S.menuTouched = true; saveDraft(); render();
      toast('已修改，記得按「' + (S.myOrder ? '更新訂單' : '送出訂單') + '」');
    }
    openCart(); sheetTop_();
  }

  /* ---------------- 付款（給點餐的人） ---------------- */
  function loadPayMethods(force) {
    // 正在讀的可能是別份菜單的：讀完再讀一次
    if (S.payLoading) return force ? S.payLoading.then(function () { return loadPayMethods(true); }) : Promise.resolve();
    if (S.payMethods && !force) return Promise.resolve();
    return S.payLoading = api('getPayInfo', { lazyPayImages: true, menuId: S.menu && S.menu.menuId }).then(function (r) {
      S.payLoading = false; setPayMethods_(r.methods || []);
      refreshPayUi();
    }).catch(function (e) {
      S.payLoading = false; S.payMethods = S.payMethods || [];
      refreshPayUi();
    });
  }
  /*
   * 收款圖片：後端只給 hasImage 和 updatedAt，圖片另外用 getPayImages 拿，存在手機裡。
   * 圖片沒換（updatedAt 一樣）就直接用手機裡的，不用每次開頁都下載好幾百 KB。
   * 舊版後端會直接帶 image，也照樣存起來。
   */
  var PAYIMG_KEY = 'lunch_payimg_v1';
  var payImgLoading = false;
  function payImgCache_() {
    try { return JSON.parse(localStorage.getItem(PAYIMG_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function savePayImgCache_(c) {
    try { localStorage.setItem(PAYIMG_KEY, JSON.stringify(c)); } catch (e) {}
  }
  function setPayMethods_(list) {
    var c = payImgCache_(), changed = false, seen = {}, missing = [];
    // 複製一份再加上圖片：bootstrap 的回應會存進手機快取，不要把圖片也塞進去
    S.payMethods = (list || []).map(function (m) {
      var x = Object.assign({}, m);
      seen[x.payId] = true;
      var hit = c[x.payId];
      if (x.image) {
        if (!hit || hit.v !== x.updatedAt || hit.d !== x.image) { c[x.payId] = { v: x.updatedAt, d: x.image }; changed = true; }
      } else if (x.hasImage) {
        if (hit && hit.v === x.updatedAt) x.image = hit.d;
        else missing.push(x.payId);
      }
      return x;
    });
    Object.keys(c).forEach(function (id) { if (!seen[id]) { delete c[id]; changed = true; } });
    if (changed) savePayImgCache_(c);
    // 收款圖片已經不顯示，不再下載
    if (false && missing.length && !payImgLoading) {
      payImgLoading = true;
      api('getPayImages', { ids: missing, menuId: S.menu && S.menu.menuId }).then(function (r) {
        payImgLoading = false;
        var c2 = payImgCache_();
        (r.images || []).forEach(function (im) {
          c2[im.payId] = { v: im.updatedAt, d: im.image };
          (S.payMethods || []).forEach(function (m) { if (m.payId === im.payId) m.image = im.image; });
        });
        savePayImgCache_(c2);
        refreshPayUi();
      }).catch(function () { payImgLoading = false; });
    }
  }
  function refreshPayUi() {
    if (S.tab === 'order') render();
    else if (S.tab === 'admin' && S.adminView === 'pay') render();
    if ($sheet && sheetOpen_() && $sheet.querySelector('[data-paycard]') && S.menu) openCart();
  }
  /** 自己的收款方式（管理頁）。舊版後端沒有 ownerId，全部當作自己的 */
  function myPays_() {
    var me = S.user && S.user.userId;
    return (S.payMethods || []).filter(function (m) { return !m.ownerId || m.ownerId === me; });
  }
  /** 這份菜單的發布者的收款方式（付款卡） */
  function menuPays_(menu) {
    var owner = menu && menu.payOwner;
    return (S.payMethods || []).filter(function (m) { return !owner || !m.ownerId || m.ownerId === owner; });
  }
  /** 存、刪收款方式後：新後端只回自己的，別人的（付款卡用）留著 */
  function setMyPays_(r) {
    if (!r.mine) return setPayMethods_(r.methods);
    var me = S.user && S.user.userId;
    setPayMethods_((S.payMethods || []).filter(function (m) { return m.ownerId && m.ownerId !== me; }).concat(r.methods || []));
  }
  var STATUS_TEXT = { unpaid: '未付', claimed: '自稱已付', confirmed: '已確認' };
  /** 有沒有點東西（取消訂單但付過錢的人，會留一筆沒有品項的訂單等退款） */
  function orderHasLines_(o) { return !!(o && o.lines && o.lines.length); }

  var LINEPAY_TRANSFER_URL = 'https://line.me/R/pay/transfer';
  function payMethodsHtml(methods) {
    return methods.map(function (m) {
      return '<div class="paym"><div class="row between"><b>' + esc(m.label) + '</b>' +
        (m.note ? '<button class="btn sm" data-act="copyNote" data-id="' + esc(m.payId) + '">複製備註</button>' : '') + '</div>' +
        (m.linePay ? '<button class="btn linepay block" data-act="openLinePay">' + icon('send') + '用 LINE Pay 轉帳</button>' +
          '<p class="muted small" style="margin:4px 0 0">' + (m.linePayName ? '打開後搜尋「<b>' + esc(m.linePayName) + '</b>」，' : '打開後選管理員，') + '輸入金額就能轉帳。</p>' : '') +
        (m.note ? '<div class="paynote">' + esc(m.note) + '</div>' : '') + '</div>';
    }).join('');
  }

  /** 我要付多少、收款方式、「我付了」按鈕。訂單有未送出的變更時不顯示 */
  function payCardHtml() {
    var o = S.myOrder;
    if (!o || S.dirty || !S.menu) return '';
    var st = o.payStatus || (o.paid ? 'confirmed' : (o.claimedAt ? 'claimed' : 'unpaid'));
    // 舊版後端沒有 paidAmount：已確認 = 付清，其他 = 整筆未付（payBalance_ 會自動這樣算）
    var b = payBalance_(o);
    var h = '<div class="paycard" data-paycard="1"><div class="row between"><span class="payhead">' + icon('wallet') + '付款</span>' +
      '<span class="chip ' + (b.refund ? 'warn' : (st === 'confirmed' ? 'open' : (st === 'claimed' ? 'warn' : 'gray'))) + '">' + (b.refund ? '待退款' : STATUS_TEXT[st]) + '</span></div>';
    if (b.refund) {
      h += '<div class="owe">多付了 <b>' + money(b.refund) + '</b></div>' +
        '<div class="banner warn">' + icon('undo') + '<span>你已付 ' + money(b.paidAmount) + '，訂單現在是 ' + money(o.amount) + '。多付的 ' + money(b.refund) + ' 請找管理員退款。</span></div>';
      return h + '</div>';
    }
    if (st !== 'confirmed' && b.paidAmount > 0) {
      h += '<div class="owe">還要補 <b>' + money(b.due) + '</b></div>' +
        '<div class="muted small">訂單 ' + money(o.amount) + '，已付 ' + money(b.paidAmount) + '，只要補差額。</div>';
    } else {
      h += '<div class="owe">你要付 <b>' + money(o.amount) + '</b></div>';
    }
    if (st === 'confirmed') {
      h += '<div class="banner ok">' + icon('checkCircle') + '<span>管理員已確認收到款項，謝謝！</span></div>';
    } else {
      var pays = menuPays_(S.menu);
      if (S.payMethods === null) h += '<div class="muted small"><span class="spinner inline"></span> 載入收款方式…</div>';
      else if (!pays.length) h += '<div class="banner warn">' + icon('alert') + '<span>' + (S.menu.payOwnerName ? '這份菜單由 <b>' + esc(S.menu.payOwnerName) + '</b> 發布，請直接付給他。' : '管理員還沒有設定收款方式，請直接付給他。') + '</span></div>';
      else h += payMethodsHtml(pays);
      if (st === 'claimed') {
        h += '<div class="banner warn">' + icon('clock') + '<span>你在 ' + esc(formatTime_(o.claimedAt)) + ' 說已經付了，等管理員確認。</span></div>' +
          '<button class="btn block" data-act="claimPaid" data-v="0"' + (S.payBusy || S.sending ? ' disabled' : '') + '>' + icon('undo') + '我還沒付（取消「我付了」）</button>';
      } else {
        h += '<button class="btn primary block lg" style="margin-top:10px" data-act="claimPaid" data-v="1"' + (S.payBusy || S.sending ? ' disabled' : '') + '>' + icon('check') + '我付了</button>' +
          '<p class="muted small">付款後再按，管理員確認收到款項後會標記為「已確認」。</p>';
      }
    }
    return h + '</div>';
  }

  /** 換了菜單的話，改那份菜單的紀錄，不要改到現在這份 */
  function setOrderOf_(menuId, o) {
    if (S.menu && S.menu.menuId === menuId) { S.myOrder = o; syncMenuEntry_(); return; }
    S.menuList.forEach(function (x) { if (x.menu.menuId === menuId) x.myOrder = o; });
  }
  /** 我付了／取消：畫面先改，背景再送；失敗就改回來 */
  function claimPaid(claimed) {
    if (S.payBusy || S.sending || !S.menu || !S.myOrder) return;
    var menuId = S.menu.menuId, prev = S.myOrder;
    S.payBusy = true;
    setOrderOf_(menuId, Object.assign({}, prev, { claimedAt: claimed ? Date.now() : 0, payStatus: claimed ? 'claimed' : 'unpaid' }));
    refreshPayUi();
    if (claimed) celebrate_('ok');
    toast(claimed ? '已通知管理員，等他確認收款' : '已取消');
    api('claimPaid', { menuId: menuId, claimed: claimed }).then(function (r) {
      S.payBusy = false; setOrderOf_(menuId, r.myOrder); refreshPayUi();
    }).catch(function (e) {
      S.payBusy = false; setOrderOf_(menuId, prev); refreshPayUi();
      toast('沒有送到：' + e.message, 5000);
    });
  }

  /* ----- 我的訂單 ----- */
  /*
   * 要等後端回應的按鈕：剛點到的那顆轉圈、暫時不能按，等回應後恢復（畫面重畫的話就直接換掉了）。
   * 也避免慢的時候被連按好幾次。
   */
  var lastTapped_ = null;
  function busy_(promise) {
    var el = lastTapped_;
    if (el && el.tagName === 'BUTTON' && document.body.contains(el) && !el.classList.contains('busy')) {
      var html = el.innerHTML, w = el.offsetWidth;
      el.classList.add('busy'); el.disabled = true; el.style.minWidth = w + 'px';
      el.innerHTML = '<span class="spinner inline"></span>';
      var done = function () { if (document.body.contains(el)) { el.classList.remove('busy'); el.disabled = false; el.style.minWidth = ''; el.innerHTML = html; } };
      promise.then(done, done);
    }
    return promise;
  }
  // iPhone 的瀏覽器要有 touchstart 監聽，按下時的 :active 樣式（縮一下、變深）才會出現
  document.addEventListener('touchstart', function () {}, { passive: true });

  /* ----- 我的點餐紀錄 ----- */
  function historyHtml_(r) {
    var h = '<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3 data-history="1">我的點餐紀錄</h3>';
    if (S.user && S.user.realName !== undefined) {
      h += '<div class="row between realname"><span class="muted small">我的本名：<b>' + esc(S.user.realName || '還沒填') + '</b></span>' +
        '<button class="btn sm" data-act="editRealName">' + icon('note') + (S.user.realName ? '修改' : '填寫') + '</button></div>';
    }
    if (!r) return h + skeletonHtml_('stats', 3) + '</div>';
    h += '<div class="grid3" style="margin:4px 0 14px">' +
      '<div class="stat"><b>' + r.month.count + '</b><span>' + esc(r.month.label) + '點了幾次</span></div>' +
      '<div class="stat"><b>' + money(r.month.amount) + '</b><span>' + esc(r.month.label) + '花了</span></div>' +
      '<div class="stat ' + (r.unpaid ? 'st-none' : 'st-ok') + '"><b>' + money(r.unpaid) + '</b><span>還沒付清</span></div></div>';
    if (!r.orders.length) return h + '<div class="empty"><div class="big">' + icon('utensils', 'xl') + '</div>最近 ' + r.days + ' 天沒有點過餐</div></div>';
    r.orders.forEach(function (o) {
      var st = o.refund ? 'claimed' : o.payStatus;
      var chip = o.refund ? '<span class="chip warn">待退款 ' + money(o.refund) + '</span>' :
        '<span class="chip ' + (st === 'confirmed' ? 'open' : (st === 'claimed' ? 'warn' : 'gray')) + '">' + STATUS_TEXT[st] + (o.due && st !== 'confirmed' ? ' ' + money(o.due) : '') + '</span>';
      h += '<div class="person2 hist pst-' + (o.refund ? 'claimed' : st) + '"><div class="info">' +
        '<div class="row between"><span class="nm">' + esc(o.store) + '</span><b>' + money(o.amount) + '</b></div>' +
        '<div class="muted small">' + esc(o.dateText) + (o.open ? '・開放點餐中' : '') + '</div>' +
        (o.items.length ? '<div class="small">' + o.items.map(esc).join('、') + '</div>' : '<div class="small muted">已取消</div>') +
        '<div class="row between" style="margin-top:6px">' + chip +
        (st === 'unpaid' && o.due ? '<button class="btn primary sm" data-act="goPay" data-id="' + esc(o.menuId) + '">' + icon('wallet') + '去付款</button>' : '') + '</div></div></div>';
    });
    return h + '<p class="muted small">只列最近 ' + r.days + ' 天。付款狀態以管理員確認為準。</p></div>';
  }
  /** 填本名的視窗。from = 'submit'：填完接著送出訂單；'edit'：只改本名 */
  function openRealName_(from) {
    var cur = (S.user && S.user.realName) || '';
    showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button>' +
      '<h3>' + (from === 'submit' ? '第一次點餐，請輸入你的本名' : '我的本名') + '</h3>' +
      '<p class="muted small">給管理員對帳、收錢用。統計頁會顯示成「本名（' + esc(S.user ? S.user.name : 'LINE 名稱') + '）」。只要填一次，之後在「我的點餐紀錄」可以修改。</p>' +
      '<input class="txt" id="realNameInput" maxlength="20" autocomplete="name" placeholder="例如：王小明" value="' + esc(cur) + '">' +
      '<div class="sheetfoot"><button class="btn primary block lg" data-act="saveRealName" data-from="' + from + '">' +
      (from === 'submit' ? icon('send') + '送出訂單' : icon('save') + '儲存') + '</button></div></div>');
    setTimeout(function () { var i = document.getElementById('realNameInput'); if (i) i.focus(); }, 300);
  }
  function saveRealName(from) {
    var v = cleanText_((document.getElementById('realNameInput') || {}).value, 20);
    if (!v) return toast('請輸入本名');
    if (from === 'submit') { closeSheet(); return submit(v); }
    busy_(api('setRealName', { realName: v })).then(function (r) {
      S.user.realName = r.realName || v; toast('已更新本名'); openHistory();
    }).catch(function (e) { toast(e.message, 4000); });
  }

  function openHistory() {
    var mine = function () { return sheetOpen_() && $sheet.querySelector('[data-history]'); }; // 回應晚到時，可能已經開了別的視窗
    showSheet(historyHtml_(null));
    api('myHistory', {}).then(function (r) {
      if (!mine()) return;
      showSheet(historyHtml_(r));
    }).catch(function (e) { if (!mine()) return; closeSheet(); toast('讀取失敗：' + e.message, 4000); });
  }

  /** 點餐紀錄的「去付款」：打開那份菜單的付款卡（收款方式、「我付了」） */
  function goPay_(menuId) {
    var ok = readMark_();
    busy_(api('getMenu', { menuId: menuId })).then(function (r) {
      if (!menusOf_(r).some(function (x) { return x.menu.menuId === menuId && x.myOrder; })) return toast('找不到這筆訂單，請直接找管理員付款', 4000);
      applyMenuList_(r, menuId, !ok());
      S.menuTouched = true; S.movedFrom = ''; S.orderAt = Date.now(); S.tab = 'order';
      if (!menuPays_(S.menu).length) S.payMethods = null; // 還沒有這位發布者的收款方式：先顯示載入中
      loadPayMethods(true);
      render(); window.scrollTo(0, 0);
      openCart(); sheetTop_();
    }).catch(function (e) { toast(e.message, 4000); });
  }

  function openCart() {
    pick = null;
    var m = S.menu, t = cartTotals();
    var h = '<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3>我的訂單</h3>' +
      '<div class="meta">' + icon('store') + '<span>' + esc(m.store) + '・' + esc(m.cutoffText) + ' 截止</span></div>';
    if (!S.cart.length) h += '<div class="empty"><div class="big">' + icon('utensils', 'xl') + '</div>還沒有選任何品項</div>';
    S.cart.forEach(function (l, i) {
      var it = itemOf_(l);
      if (!it) {
        h += '<div class="line"><div class="info"><div><b>' + esc(l.label || '找不到的品項') + '</b></div>' +
          (m.open ? '<div class="note">菜單上沒有這道了，請刪掉再重新選</div>' : '') + '</div>' +
          (m.open ? '<button class="btn sm" data-act="lineDel" data-i="' + i + '">' + icon('trash') + '刪除</button>' : '<b>×' + l.qty + '</b>') + '</div>';
        return;
      }
      var eo = effOption(it, l.option);
      var an = addonNames_(l.addons);
      var dk = [drinkText_({ sweet: l.sweet, ice: l.ice }), an.length ? '加 ' + an.join('、') : '', it.setDrink ? cartSetDrinkText_(it, l.setDrink) : ''].filter(function (x) { return x; }).join(' ');
      // 沒改過的訂單，單價照當初點的（菜單之後可能改過價錢）
      var up = !S.dirty && l.unitPrice !== undefined ? l.unitPrice : unitPrice(it, l.option, l.addons, l.setDrink);
      h += '<div class="line"><div class="info"' + (m.open ? ' data-act="editLine" data-i="' + i + '"' : '') + '><div><b>' + esc(it.name) + '</b>' + (eo ? '（' + esc(eo) + '）' : '') + (dk ? ' <span class="drinktag">' + esc(dk) + '</span>' : '') + '</div>' +
        (l.note ? '<div class="note">備註：' + esc(l.note) + '</div>' : '') +
        '<div class="muted small">' + money(up) + ' × ' + l.qty + ' = ' + money(up * l.qty) +
        (m.open ? '<button class="linkbtn" data-act="editLine" data-i="' + i + '">修改</button>' : '') + '</div></div>' +
        (m.open ? '<div class="qtybox sm"><button data-act="lq" data-i="' + i + '" data-d="-1" aria-label="減少">' + icon('minus') + '</button><span>' + l.qty + '</span><button data-act="lq" data-i="' + i + '" data-d="1" aria-label="增加">' + icon('plus') + '</button></div>' : '<b>×' + l.qty + '</b>') +
        '</div>';
    });
    h += '<div class="carttotal"><b>合計 ' + t.qty + ' 份</b><b>' + money(t.amount) + '</b></div>';
    if (m.open) {
      h += '<button class="btn primary block lg" data-act="submit"' + (S.dirty ? '' : ' disabled') + '>' + icon('send') + (orderHasLines_(S.myOrder) ? '更新訂單' : '送出訂單') + '</button>';
      if (S.dirty && S.myOrder) h += '<button class="btn block" style="margin-top:8px" data-act="revert">' + icon('undo') + '放棄變更，回到已送出的內容</button>';
      if (orderHasLines_(S.myOrder)) h += '<button class="btn ghost danger block" style="margin-top:4px" data-act="cancelOrder">' + icon('trash') + '取消我的整筆訂單</button>';
    }
    h += payCardHtml();
    h += '</div>';
    var wasCart = sheetOpen_() && !!$sheet.querySelector('.carttotal');
    showSheet(h);
    if (!wasCart) rolled_.cart = null;
    rollAmount_('cart', $sheet.querySelector('.carttotal b:last-child'), t.amount);
  }

  function submit(realName) {
    if (S.saving) return;
    if (S.sending || S.payBusy) return toast('上一次送出還在傳送中，請稍候');
    if (S.cart.some(function (l) { return !itemOf_(l); })) { openCart(); return toast('有品項菜單上沒有了，請先刪掉再送出', 4000); }
    // 第一次點餐先問本名（舊版後端不會回 realName，就不問）
    var needName = S.user && S.user.realName === '' && S.cart.length && !realName;
    if (needName) return openRealName_('submit');
    if (S.cart.length) return submitFast_(realName);
    S.saving = true; render();
    var body = { menuId: S.menu.menuId, lines: S.cart };
    if (realName) body.realName = realName;
    sendOrder_(body).then(function (r) {
      if (realName && S.user) S.user.realName = realName;
      S.saving = false; S.myOrder = r.myOrder; syncMenuEntry_();
      S.cart = cartOf_(r.myOrder); S.unsent = null;
      S.dirty = false; saveDraft();
      closeSheet(); render();
      if (r.myOrder) { loadPayMethods(); openCart(); celebrate_('ok'); }
      var rb = r.myOrder ? payBalance_(r.myOrder) : null;
      toast(!orderHasLines_(r.myOrder) ? '已清空訂單' : (rb.refund ? '✅ 已送出！多付的 ' + money(rb.refund) + ' 請找管理員退款' :
        (rb.paidAmount && rb.due ? '✅ 已送出！只要補差額 ' + money(rb.due) : '✅ 已送出！付款後記得按「我付了」')), 4000);
    }).catch(function (e) {
      S.saving = false; lateError_(e, body.menuId); render(); toast(e.message, 4000);
    });
  }
  /**
   * 送出訂單：畫面先顯示「已送出」（照後端的規則算好金額和付款狀態），背景再送；
   * 失敗就回到送出前、標成「還沒送出」。送出途中又改了訂單，回來時保留新改的。
   */
  function submitFast_(realName) {
    var menuId = S.menu.menuId, prev = S.myOrder, t = cartTotals();
    // 複製一份：送出途中又改購物車，不能改到正在送的內容。價格照現在的菜單，不留當初的單價
    var sent = S.cart.map(function (l) { var c = Object.assign({}, l); delete c.unitPrice; return c; });
    var pay = carryPayment_(prev, t.amount);
    var temp = { lines: sent, amount: t.amount, updatedAt: Date.now(), paid: pay.paid, claimedAt: pay.claimedAt,
      confirmedAt: pay.confirmedAt, paidAmount: pay.paidAmount };
    temp.payStatus = payStatusOf_(temp);
    var tb = payBalance_(temp);
    temp.due = tb.due; temp.refund = tb.refund;
    var body = { menuId: menuId, lines: sent };
    if (realName) { body.realName = realName; if (S.user) S.user.realName = realName; }
    S.sending = menuId;
    setOrderOf_(menuId, temp); S.cart = sent.map(function (l) { return Object.assign({}, l); }); S.dirty = false; saveDraft();
    try { localStorage.setItem(sendKey_(menuId), JSON.stringify(sent)); } catch (e) {}
    closeSheet(); render();
    loadPayMethods(); openCart(); celebrate_('ok');
    toast(tb.refund ? '✅ 已送出！多付的 ' + money(tb.refund) + ' 請找管理員退款' :
      (tb.paidAmount && tb.due ? '✅ 已送出！只要補差額 ' + money(tb.due) : '✅ 已送出！付款後記得按「我付了」'), 4000);
    sendOrder_(body).then(function (r) {
      S.sending = false;
      try { localStorage.removeItem(sendKey_(menuId)); } catch (e) {}
      setOrderOf_(menuId, r.myOrder);
      if (S.menu && S.menu.menuId === menuId && !S.dirty) { S.cart = cartOf_(r.myOrder); saveDraft(); }
      render();
      if (sheetOpen_() && $sheet.querySelector('[data-paycard]') && S.menu && S.menu.menuId === menuId) openCart();
    }).catch(function (e) {
      S.sending = false;
      if (realName && S.user) S.user.realName = '';
      setOrderOf_(menuId, prev);
      if (S.menu && S.menu.menuId === menuId) {
        if (!S.dirty) S.cart = sent;
        S.dirty = true; saveDraft();
      }
      var late = lateError_(e, menuId); // 送到時已經截止，再按也沒用
      render();
      if (sheetOpen_() && $sheet.querySelector('[data-paycard]')) openCart();
      toast(late ? '❌ 來不及了，訂單沒有送出：' + e.message : e.unsure ? '⚠️ ' + e.message : e.net ? '⚠️ ' + e.message + '。請再按一次「送出訂單」，不會變成兩筆' : '❌ 訂單沒有送出：' + e.message + '。請再按一次「送出訂單」', 7000);
    });
  }
  /** 後端存的訂單跟要送的是不是同一份：要送的先用後端的規則整理（補規格、合併重複），再比全部欄位 */
  function sameOrder_(o, lines, items) {
    var sig = function (ls) { return ls.map(function (l) { return lineKey_(cartLine(l)) + '|' + l.qty; }).join('\n'); };
    return sig((o && o.lines) || []) === sig(sanitizeLines_(lines, items).lines);
  }
  /**
   * 送訂單。第一次其實有存到、只是回應斷了，重試時剛好過了截止時間會被拒絕：先看後端存的是不是這份。
   * 連核對都斷線就說不確定，不要說沒送出。
   */
  function sendOrder_(body) {
    return api('saveOrder', body).catch(function (e) {
      if (!e.retried) throw e;
      return api('getMenu', { menuId: body.menuId }).then(function (r) {
        var x = (r.menus || []).filter(function (y) { return y.menu && y.menu.menuId === body.menuId; })[0];
        if (!x || !sameOrder_(x.myOrder, body.lines, x.menu.items)) throw e;
        return { myOrder: x.myOrder };
      }, function () {
        var u = new Error('網路不穩，不確定訂單有沒有更新。請重新整理確認，或找管理員');
        u.unsure = true;
        throw u;
      });
    });
  }
  function cancelOrder() {
    if (S.sending || S.payBusy) return toast('上一次送出還在傳送中，請稍候');
    if (!confirm('確定要取消你的整筆訂單嗎？')) return;
    var id = S.menu.menuId;
    busy_(api('cancelOrder', { menuId: id })).then(function (r) {
      // 已經付過錢的話，後端會留一筆待退款的紀錄（舊版後端回 null）
      S.myOrder = (r && r.myOrder) || null; syncMenuEntry_(); S.cart = []; S.dirty = false; saveDraft();
      closeSheet(); render();
      var rf = S.myOrder ? payBalance_(S.myOrder).refund : 0;
      toast(rf ? '已取消。已付的 ' + money(rf) + ' 請找管理員退款' : '已取消你的訂單', rf ? 5000 : undefined);
    }).catch(function (e) { if (lateError_(e, id)) render(); toast(e.message, 4000); });
  }

  /* ---------------- 管理 ---------------- */
  function defaultCutoff() {
    var hm = (CFG.DEFAULT_CUTOFF || '10:30').split(':');
    var today = toLocalInput_(Date.now()).slice(0, 10);
    var s = today + 'T' + ('0' + hm[0]).slice(-2) + ':' + ('0' + (hm[1] || '0')).slice(-2);
    if (parseCutoff_(s) <= Date.now() + 10 * 60000) s = toLocalInput_(Date.now() + 60 * 60000);
    return s;
  }
  var LAST_GROUP_KEY = 'lunch_last_group';
  function groupNameOf_(id) {
    var g = id ? (S.groups || []).filter(function (x) { return x.groupId === id; })[0] : null;
    return g ? g.name : (id ? '群組 ' + String(id).slice(-6) : '');
  }
  /** 發布頁選的群組：機器人已經不在那個群組（清單裡沒有）就當作「所有人」 */
  function draftGroup_(d) {
    return d.groupId && (S.groups || []).some(function (g) { return g.groupId === d.groupId; }) ? d.groupId : '';
  }
  function loadDraft() {
    try { S.draft = JSON.parse(localStorage.getItem('lunch_admin_draft') || 'null'); } catch (e) {}
    if (!S.draft) {
      var lastGroup = '';
      try { lastGroup = localStorage.getItem(LAST_GROUP_KEY) || ''; } catch (e) {}
      S.draft = { store: '', phone: '', note: '', storeNotes: '', cutoff: '', items: [], groupId: lastGroup, pushGroup: false };
    }
    if (!S.draft.cutoff || parseCutoff_(S.draft.cutoff) <= Date.now()) S.draft.cutoff = defaultCutoff();
  }
  function saveAdminDraft() { try { localStorage.setItem('lunch_admin_draft', JSON.stringify(S.draft)); } catch (e) {} }

  function enterAdmin() {
    if (!S.draft) loadDraft();
    // bootstrap 剛拿過管理資料（1 分鐘內）就不用再分開抓；只有統計頁要另外讀
    if (S.bootPending) {
      // 開頁的資料還在讀：等它，不要同時再打好幾個請求（會互相拖慢）
      S.bootPending.then(function () {
        if (S.tab !== 'admin') return;
        if (!S.adminLoadedAt) return refreshAdmin_();
        if (S.adminView === 'summary') showSumView_(); else render();
      });
    } else if (S.adminLoadedAt && Date.now() - S.adminLoadedAt < 5 * 60000) {
      if (S.adminView === 'summary') showSumView_();
    } else refreshAdmin_();
    if (!S.storeEdit) {
      try { var se = JSON.parse(localStorage.getItem('lunch_store_edit') || 'null'); if (se) S.storeEdit = se; } catch (e) {}
    }
  }
  /** 管理頁資料一次拿（菜單、店家、群組、收款方式）；舊版後端沒有 adminData 就分開拿 */
  function refreshAdmin_() {
    var ok = readMark_();
    return api('adminData', { lazyPayImages: true, menuId: S.menu && S.menu.menuId }).then(function (r) {
      S.menus = r.menus || []; S.stores = r.stores || []; S.groups = r.groups || []; S.menusStale = false;
      setPayMethods_(r.payMethods || []);
      if (r.itemPhotos) S.itemPhotos = r.itemPhotos;
      S.adminLoadedAt = Date.now();
      if (ok()) gotSum_(r.sum);
      pickSumMenu_(true);
      if (S.tab !== 'admin') return;
      if (S.adminView === 'summary') showSumView_(); else render();
    }).catch(function (e) {
      if (!/未知的動作/.test(e.message)) return toast(e.message, 4000);
      api('listGroups').then(function (r) { S.groups = r.groups || []; if (S.tab === 'admin') render(); }).catch(function () {});
      loadMenus();
      loadStores();
      loadPayMethods(true);
    });
  }
  /** listOnly：統計已經另外在抓，這裡只更新清單（換到別份才抓統計） */
  function loadMenus(listOnly) {
    return api('listMenus').then(function (r) {
      var was = S.sumMenuId;
      S.menus = r.menus || []; S.menusStale = false;
      pickSumMenu_(true);
      if (S.adminView === 'summary' && !(listOnly && was === S.sumMenuId)) return loadSummary();
      else if (S.tab === 'admin') render();
    }).catch(function (e) { toast(e.message, 4000); return false; });
  }
  /** 統計頁的「重新整理」：按鈕轉圈、統計內容保留，讀完提示 */
  function refreshSummary() {
    if (S.sumRefreshing) return;
    S.sumRefreshing = true;
    // 統計和菜單清單一起抓，不用排隊等
    Promise.all([loadSummary(), loadMenus(true)]).then(function (a) {
      S.sumRefreshing = false; render();
      if (a[0] !== false && a[1] !== false) toast('已更新');
    });
  }
  /**
   * 統計頁列哪些菜單：一般管理員只列自己發布的；主管理員可以打開「顯示其他管理員的菜單」。
   * 舊版後端沒有 payOwner，全部列。
   */
  var SUM_ALL_KEY = 'lunch_sum_all';
  function sumMenus_() {
    var me = S.user && S.user.userId;
    if (S.isOwner && S.sumAll === undefined) { try { S.sumAll = localStorage.getItem(SUM_ALL_KEY) === '1'; } catch (e) { S.sumAll = false; } }
    var list = S.menus.filter(function (m) { return !m.payOwner || m.payOwner === me || (S.isOwner && S.sumAll); }), x = S.sumExtra;
    // 從欠款總表點進來的舊菜單，清單（最近 15 份）裡沒有就補在最後
    return x && x.menuId === S.sumMenuId && !list.some(function (m) { return m.menuId === x.menuId; }) ? list.concat([x]) : list;
  }
  /**
   * 統計頁要看哪一份菜單：已經在看的就留在那份（剛結單的不會自己跳走），還沒看過才挑開放中的。
   * noLoad：呼叫的人自己會載入統計
   */
  function pickSumMenu_(noLoad) {
    var list = sumMenus_();
    if (!list.length) { if (S.sumMenuId) { S.sumMenuId = ''; S.sum = null; } return; }
    var now = Date.now();
    S.menus.forEach(function (m) { if (m.open && Number(m.cutoff) && m.cutoff <= now) m.open = false; });
    var curM = list.filter(function (m) { return m.menuId === S.sumMenuId; })[0];
    if (curM && (S.sumPicked || S.sum || curM.open)) return;
    var next = (list.filter(function (m) { return m.open; })[0] || curM || list[0]).menuId;
    if (next === S.sumMenuId) return;
    S.sumMenuId = next; S.sum = S.sums[next] || null;
    if (!noLoad && S.tab === 'admin' && S.adminView === 'summary') loadSummary();
  }
  /** 統計資料多記兩個：at = 什麼時候讀的；wait = 已經截止，但最後的數字還沒讀到（這時不能複製給店家） */
  function setSum_(r) {
    var m = r.menu;
    r.at = Date.now();
    S.sum = S.sums[S.sumMenuId] = r;
    if (m) S.menus.forEach(function (x) { if (x.menuId === m.menuId) { x.open = m.open; x.cutoff = m.cutoff; x.cutoffText = m.cutoffText; } });
  }
  /** 開頁時後端順便給的統計：先放著，打開統計頁馬上看得到 */
  function gotSum_(r) {
    if (!r || !r.menu) return;
    r.at = Date.now(); S.sums[r.menu.menuId] = r;
    if (r.menu.menuId === S.sumMenuId) S.sum = r;
  }
  /** 打開統計頁：剛剛（15 秒內）才拿到的就不用再抓 */
  function showSumView_() {
    var d = S.sumMode === 'debts' ? S.debts : S.sum;
    if (d && Date.now() - d.at < 15000 && !d.wait && !pastCutoff_(d.menu)) return render();
    return S.sumMode === 'debts' ? loadDebts_() : loadSummary();
  }
  /** quiet：自動更新，失敗不跳訊息 */
  function loadSummary(quiet) {
    if (!S.sumMenuId) { render(); return Promise.resolve(); }
    var id = S.sumMenuId, ok = readMark_(); // 回應晚到、已經改選別份菜單就丟掉
    if (S.sum && pastCutoff_(S.sum.menu)) { S.sum.menu.open = false; S.sum.wait = true; }
    var draw = function () { render(); if (callSheetOpen_()) callSheet_(); };
    var done = function () { S.sumLoading = false; draw(); };
    S.sumLoading = true; draw();
    return api('getSummary', { menuId: id }).then(function (r) {
      if (id !== S.sumMenuId) return;
      // 讀的時候又按了「確認收款」或結單：這份可能是按之前的，存好後再讀一次
      if (!ok()) { S.sumLoading = false; refreshDue_ = true; render(); autoRefresh_(0); return; }
      setSum_(r); done();
    }).catch(function (e) { if (id !== S.sumMenuId) return; done(); if (!quiet) toast(e.message, 4000); return false; });
  }
  /** 換看另一份：看過的先顯示剛剛的數字，再更新 */
  function showSum_(id) {
    S.sumMenuId = id; S.sumPicked = true; S.sum = S.sums[id] || null;
    loadSummary();
  }

  /* ----- 欠款總表：自己發布的菜單，誰還沒付、哪幾餐 ----- */
  function loadDebts_(quiet) {
    if (S.debtsLoading) return Promise.resolve();
    var ok = readMark_();
    S.debtsLoading = true; S.debtsErr = ''; render();
    return api('listDebts').then(function (r) {
      S.debtsLoading = false;
      if (!ok()) { refreshDue_ = true; render(); autoRefresh_(0); return; } // 讀的時候剛好在存，存好再讀一次
      setDebts_(r.debts); render();
    }).catch(function (e) {
      S.debtsLoading = false;
      S.debtsErr = /未知的動作/.test(e.message) ? '欠款總表要先更新 Google 後端：把 Code.gs、Core.gs 貼到 Apps Script，再重新部署。' : e.message;
      render(); if (!quiet && S.debts) toast(S.debtsErr, 4000);
      return false;
    });
  }
  function setDebts_(d) { d.at = Date.now(); S.debts = d; }
  function debtsHtml_() {
    var d = S.debts;
    var h = '<div class="card"><div class="row between"><div class="muted small">' + (d && d.at ? '資料時間 ' + timeText_(d.at) : '') + '</div>' +
      '<button class="btn sm" data-act="refreshDebts"' + (S.debtsLoading ? ' disabled' : '') + '>' + (S.debtsLoading ? '<span class="spinner inline"></span> 更新中…' : icon('refresh') + '重新整理') + '</button></div>';
    if (S.debtsErr) h += '<div class="banner warn" style="margin-top:10px">' + icon('alert') + '<span>' + esc(S.debtsErr) + '</span></div>';
    if (!d) return h + (S.debtsErr ? '' : skeletonHtml_('stats', 3)) + '</div>';
    h += '<div class="grid3 debtsum"><div class="stat st-none"><b>' + money(d.due - d.claimed) + '</b><span>還沒付</span></div>' +
      '<div class="stat st-warn"><b>' + money(d.claimed) + '</b><span>說付了，待確認</span></div>' +
      '<div class="stat"><b>' + money(d.refund) + '</b><span>要退給同事</span></div></div>';
    if (d.due) h += '<div class="btnrow"><button class="btn sm" data-act="shareDebts">' + icon('share') + '分享催款名單</button><button class="btn sm" data-act="copyDebts">' + icon('copy') + '複製催款名單</button></div>';
    h += '<p class="muted small debtnote">只算你發布的菜單、最近 ' + d.days + ' 天，不含你自己點的。</p></div>';
    if (!d.people.length) return h + '<div class="empty"><div class="big">' + icon('checkCircle', 'xl') + '</div>大家都付清了</div>';
    d.people.forEach(function (p) {
      h += '<div class="card debt"><div class="row between"><b class="nm">' + esc(p.name) + '</b><b>' + (p.due ? money(p.due) : '') + (p.refund ? ' <span class="refund">要退 ' + money(p.refund) + '</span>' : '') + '</b></div>' +
        p.items.map(function (x) {
          return '<button class="debtrow" data-act="debtMenu" data-uid="' + esc(p.userId) + '" data-id="' + esc(x.menuId) + '"><span class="info">' + esc(x.dateText + ' ' + x.store) +
            (x.open ? '<span class="muted small">・點餐中</span>' : '') + (x.due && x.paidAmount ? '<span class="muted small">・已付 ' + money(x.paidAmount) + '，補差額</span>' : '') + '</span>' +
            '<span class="chip ' + (x.refund || x.payStatus === 'claimed' ? 'warn' : 'gray') + '">' + (x.refund ? '待退款' : STATUS_TEXT[x.payStatus]) + '</span><b>' + money(x.refund || x.due) + '</b></button>';
        }).join('') +
        (p.due ? '<button class="btn primary block" data-act="payAllDebt" data-uid="' + esc(p.userId) + '">' + icon('check') + (p.items.filter(function (x) { return x.due; }).length > 1 ? '全部收到 ' : '確認收到 ') + money(p.due) + '</button>' : '') +
        (p.refund ? '<p class="muted small">退完錢，點上面「待退款」那筆進去按「已退款」。</p>' : '') + '</div>';
    });
    return h;
  }
  /** 點欠款的某一筆：打開那份菜單的統計 */
  function openDebtMenu_(uid, id) {
    var p = S.debts.people.filter(function (x) { return x.userId === uid; })[0];
    var x = p && p.items.filter(function (y) { return y.menuId === id; })[0];
    if (!x) return;
    S.sumExtra = { menuId: id, store: x.store, cutoff: x.at, cutoffText: formatTime_(x.at), open: x.open, payOwner: S.user.userId };
    S.sumMode = 'menu'; showSum_(id); window.scrollTo(0, 0);
  }
  /** 這個人欠的一次全部確認；送出畫面上的金額，有一筆剛改過後端就整批不寫 */
  function payAllDebt_(uid) {
    var p = S.debts.people.filter(function (x) { return x.userId === uid; })[0];
    if (!p) return;
    var list = p.items.filter(function (x) { return x.due; });
    if (!confirm('已經收到「' + p.name + '」的 ' + money(p.due) + ' 了嗎？\n' + list.map(function (x) { return x.dateText + ' ' + x.store + ' ' + money(x.due); }).join('\n'))) return;
    busy_(cleanWrite_('setPaidAll', { userId: uid, items: list.map(function (x) { return { menuId: x.menuId, amount: x.amount }; }) }, 'debts')).then(function (r) {
      S.sums = {}; if (S.sum) S.sum.at = 0; // 單份菜單的統計也變了，切過去時重抓
      toast('已確認收到「' + p.name + '」的 ' + money(p.due));
      if (r.debts) { setDebts_(r.debts); render(); } else loadDebts_();
    }).catch(function (e) { toast(e.message, 5000); loadDebts_(true); });
  }
  function debtText_() { return buildDebtText_(S.debts) + '\n👉 點餐頁的「我的點餐紀錄」看得到是哪幾筆，也可以從那裡付款：' + liffUrl(); }

  /** 今天的只寫時間，不是今天的才加日期 */
  function timeText_(ms) { return sameDay_(ms) ? formatTime_(ms).split(' ')[1] : formatTime_(ms); }

  function renderAdmin() {
    var views = [['publish', '發布菜單'], ['stores', '菜單管理'], ['summary', '統計收錢'], ['pay', '收款方式']];
    if (S.isOwner) views.push(['admins', '管理員']);
    if (S.adminView === 'admins' && !S.isOwner) S.adminView = 'publish';
    var h = '<div class="seg' + (views.length > 4 ? ' seg5' : '') + '">' + views.map(function (v) {
      return '<button data-act="aview" data-v="' + v[0] + '" class="' + (S.adminView === v[0] ? 'on' : '') + '">' + v[1] + '</button>';
    }).join('') + '</div>';
    h += S.adminView === 'publish' ? publishHtml() : (S.adminView === 'stores' ? storesHtml() : (S.adminView === 'pay' ? payAdminHtml() :
      (S.adminView === 'admins' ? adminsHtml_() : summaryHtml())));
    h += verLine_();
    $app.innerHTML = h;
  }

  function itemsEditorHtml_(items, scope) {
    var sc = scope ? ' data-scope="' + scope + '"' : '';
    var h = '<div class="card"' + (scope ? '' : ' id="itemsCard"') + '><h2>' + (scope === 'store' ? icon('clipboard') + '品項' : '<span class="step">2</span>核對品項') + '（' + items.length + '）</h2>';
    if (!scope && S.justApplied) h += '<div class="banner ok">' + icon('checkCircle') + '<span>已帶入 <b>' + S.justApplied.n + '</b> 個品項（' + esc(S.justApplied.src) + '），請核對品名和價格</span></div>';
    if (!items.length) h += '<p class="muted">還沒有品項。可以用 AI 辨識，或按下面按鈕手動新增。</p>';
    items.forEach(function (it, i) {
      h += '<div class="edit-item"><div class="r1">' +
        '<input class="txt" data-edit="name" data-i="' + i + '"' + sc + ' placeholder="品名" value="' + esc(it.name) + '">' +
        '<input class="txt" data-edit="price" data-i="' + i + '"' + sc + ' inputmode="numeric" placeholder="價格" value="' + (it.price == null ? '' : esc(it.price)) + '">' +
        editorPhotoHtml_(scope, it) +
        '<button class="iconbtn" data-act="delItem" data-i="' + i + '"' + sc + ' aria-label="刪除這個品項" class="iconbtn danger">' + icon('trash') + '</button></div>' +
        '<div class="r2"><input class="txt" data-edit="category" data-i="' + i + '"' + sc + ' placeholder="分類" value="' + esc(it.category || '') + '">' +
        '<input class="txt" data-edit="optionsText" data-i="' + i + '"' + sc + ' placeholder="規格，例如：麵, 粄條, 手工麵疙瘩+10" value="' + esc(it.optionsText || '') + '"></div>' +
        '<input class="txt r3" data-edit="desc" data-i="' + i + '"' + sc + ' maxlength="100" placeholder="說明（選填），例如：全麥吐司＋薯餅，附中杯紅茶" value="' + esc(it.desc || '') + '">' +
        '<input class="txt r3" data-edit="setDrinkText" data-i="' + i + '"' + sc + ' maxlength="40" placeholder="套餐附飲料（選填），例如：錫蘭紅茶 25" value="' + esc(it.setDrinkText || '') + '">' +
        '<div class="chkrow"><label class="drinkchk"><input type="checkbox" data-drink="1" data-i="' + i + '"' + sc + (draftIsDrink_(it) ? ' checked' : '') + '> ' + icon('cup') + '飲料（點餐時可選甜度、冰塊）</label>' +
        '<label class="drinkchk"><input type="checkbox" data-addon="1" data-i="' + i + '"' + sc + (draftIsAddon_(it) ? ' checked' : '') + '> ' + icon('plus') + '加料（不單點，點餐時勾選加在品項上）</label>' +
        (draftIsDrink_(it) && !draftIsAddon_(it) ? '<span class="drinkchk temps">可選：' + DRINK_TEMPS_.map(function (t) {
          return '<label><input type="checkbox" data-temp="' + t + '" data-i="' + i + '"' + sc + (drinkTemps_(it).indexOf(t) >= 0 ? ' checked' : '') + '> ' + t + '</label>';
        }).join(' ') + '</span>' : '') + '</div></div>';
    });
    if (items.length) h += '<p class="muted small">' + icon('camera') + ' 按品項旁的相機可以加照片。照片用「店名＋品名」對應，店名或品名改了，原本的照片就對不上。</p>';
    if (items.length) h += '<p class="muted small">「套餐附飲料」填飲料名稱和價格（例如：錫蘭紅茶 25），點套餐的人可以選冰溫熱，也能換別的飲料或大杯，差價自動加上（換的那杯價格 − 這裡填的價格）。</p>';
    h += '<button class="btn block" data-act="addItem"' + sc + '>' + icon('plus') + '新增品項</button>' +
      (items.length ? '<button class="btn ghost danger sm" style="margin-top:8px" data-act="clearItems"' + sc + '>' + icon('trash') + '清空全部品項</button>' : '') + '</div>';
    return h;
  }
  /** 編輯器裡的品項是不是加料：管理員勾過就用勾的，沒勾過就看分類（加料／配料／加購） */
  function draftIsAddon_(it) {
    var b = typeof it.isAddon === 'boolean' ? it.isAddon : null;
    return b !== null ? b : guessAddon_(it.name, it.category);
  }
  /** 編輯器裡的品項是不是飲料：管理員勾過就用勾的，沒勾過就用關鍵字猜 */
  function draftIsDrink_(it) {
    var b = typeof it.isDrink === 'boolean' ? it.isDrink : null;
    return b !== null ? b : guessDrink_(it.name, it.category);
  }
  function editTarget_(scope) { return scope === 'store' ? S.storeEdit : S.draft; }
  function saveEditTarget_(scope) { if (scope === 'store') saveStoreEdit(); else saveAdminDraft(); }
  function itemsFromDraft_(list) {
    return normalizeItems_((list || []).map(function (it) {
      return { name: it.name, price: it.price === '' ? null : it.price, category: it.category, options: parseOptionsText_(it.optionsText), isDrink: typeof it.isDrink === 'boolean' ? it.isDrink : undefined, isAddon: typeof it.isAddon === 'boolean' ? it.isAddon : undefined,
        desc: it.desc || '', setDrink: parseSetDrinkText_(it.setDrinkText), temps: it.temps };
    }));
  }

  /* 發布頁的「常用店家」：可以收起來（預設收起，手機記住），超過 8 個有搜尋框 */
  var PUB_OPEN_KEY = 'lunch_pub_open';
  function pubOpen_(k) {
    try { return (JSON.parse(localStorage.getItem(PUB_OPEN_KEY) || '{}') || {})[k] === true; } catch (e) { return false; }
  }
  function togglePubOpen_(k) {
    var o = {};
    try { o = JSON.parse(localStorage.getItem(PUB_OPEN_KEY) || '{}') || {}; } catch (e) {}
    o[k] = !o[k];
    try { localStorage.setItem(PUB_OPEN_KEY, JSON.stringify(o)); } catch (e) {}
    render();
  }
  function foldCardHtml_(k, title, chips, hint) {
    var open = pubOpen_(k);
    var h = '<div class="card fold"><button class="foldhead" data-act="pubFold" data-k="' + k + '" aria-expanded="' + open + '">' +
      '<span>' + title + '（' + chips.length + '）</span><span class="muted small">' + (open ? '收起 ' + icon('chevronDown') : '展開 ' + icon('chevronRight')) + '</span></button>';
    if (!open) return h + '</div>';
    if (chips.length > 8) h += '<input class="txt" type="search" data-pubsearch="' + k + '" placeholder="搜尋店名" style="margin-top:8px">';
    return h + '<div class="storechips" data-chips="' + k + '">' + chips.join('') + '</div>' +
      '<p class="muted small nofound hidden" data-nofound="' + k + '">找不到這家店</p>' +
      '<p class="muted small">' + hint + '</p></div>';
  }
  /** 搜尋只隱藏不符合的按鈕，不重畫畫面（重畫會讓輸入框失去焦點） */
  function filterPubChips_(k, q) {
    q = cleanText_(q).toLowerCase();
    var box = document.querySelector('[data-chips="' + k + '"]');
    if (!box) return;
    var shown = 0;
    Array.prototype.forEach.call(box.children, function (b) {
      var ok = !q || String(b.getAttribute('data-name') || '').toLowerCase().indexOf(q) >= 0;
      b.style.display = ok ? '' : 'none';
      if (ok) shown++;
    });
    var nf = document.querySelector('[data-nofound="' + k + '"]');
    if (nf) nf.classList.toggle('hidden', shown > 0);
  }

  function publishHtml() {
    var d = S.draft, h = '';
    if (S.published) {
      h += '<div class="card"><h2>' + icon('checkCircle') + '已發布「' + esc(S.published.store) + '」</h2>' +
        (S.published.groupId ? '<p class="muted small">' + icon('lock') + ' 只限「' + esc(groupNameOf_(S.published.groupId)) + '」的成員點餐</p>' : '') +
        (S.publishedPush ? '<div class="banner ' + (S.publishedPush.ok ? 'ok">已推播到群組' : 'err">' + esc(S.publishedPush.error)) + '</div>' : '') +
        (S.payMethods && !myPays_().length ? '<div class="banner warn">' + icon('alert') + '<span>你還沒設定收款方式，同事付款時只會看到「請直接付給你」。<a href="#" data-act="aview" data-v="pay">去設定</a></span></div>' : '') +
        '<p class="muted">接下來把點餐連結給大家（以下兩種都不會用到推播額度）：</p>' +
        '<button class="btn primary block lg" data-act="share">' + icon('share') + '用我的 LINE 分享到群組</button>' +
        '<button class="btn block" style="margin-top:8px" data-act="copyLink">' + icon('link') + '複製點餐連結</button>' +
        '<p class="muted small">或在群組輸入「今日菜單」，機器人會回覆' + (S.published.groupId ? '這份菜單和其他不限群組的菜單' : '所有開放中菜單') + '的點餐按鈕。</p>' +
        '<p class="muted small">其他開放中的菜單不受影響，大家在點餐頁上方可以切換（例如便當＋飲料）。</p>' +
        '<button class="btn block" style="margin-top:8px" data-act="newDraft">' + icon('plus') + '再發布另一份菜單</button></div>';
      var ps = S.publishedStore;
      if (ps) {
        var same = findStoreByName_(ps.store);
        h += '<div class="card"><h2>' + icon('star') + '常用店家</h2>';
        if (S.savedStoreMsg) h += '<div class="banner ok">' + esc(S.savedStoreMsg) + (S.storeSaving ? ' <span class="muted small"><span class="spinner inline"></span> 同步中…</span>' : '') + '</div>' +
          '<div class="storechips"><span class="btn sm">' + (S.storeSaving ? '<span class="spinner inline"></span> ' : icon('star') + ' ') + esc(S.publishedStore.store) + '</span></div>';
        else if (same) {
          h += '<p class="muted">常用店家裡已經有「' + esc(same.name) + '」（' + same.itemCount + ' 項，更新於 ' + esc(same.updatedText) + '）。</p>' +
            '<button class="btn block" data-act="savePublishedStore" data-mode="replace">用這次的菜單更新「' + esc(same.name) + '」</button>' +
            '<button class="btn block" style="margin-top:8px" data-act="savePublishedStore" data-mode="merge">合併到「' + esc(same.name) + '」（同名品項更新價格，新品項加在後面）</button>';
        } else {
          h += '<p class="muted">把這家存成常用店家，下次不用再拍照。</p>' +
            '<button class="btn block" data-act="savePublishedStore" data-mode="replace">' + icon('star') + '存成常用店家</button>';
        }
        h += '</div>';
      }
      return h;
    }
    if (S.stores.length) {
      h += foldCardHtml_('stores', icon('star') + '常用店家', S.stores.map(function (st) {
        return '<button class="btn sm" data-act="useStore" data-id="' + esc(st.storeId) + '" data-name="' + esc(st.name) + '"' + (st.saving ? ' disabled' : '') + '>' +
          esc(st.name) + ' <span class="muted small">' + st.itemCount + ' 項</span></button>';
      }), '點一下就帶入那家的菜單。要新增、修改或刪除，到上方「<a href="#" data-act="aview" data-v="stores">菜單管理</a>」。');
    }
    h += '<div class="card"><h2><span class="step">1</span>拍菜單，讓 AI 辨識</h2>' +
      '<label class="dropzone" for="photoInput">' + icon('camera') + (S.photo ? '換一張照片' : '拍照或選照片') + '<small>拍清楚整張菜單，AI 會幫你整理品項和價格</small></label>' +
      photoStatusHtml_('') +
      (S.photo && !S.photoLoading ? '<img class="photo" src="' + S.photo.dataUrl + '" alt="菜單照片">' : '') +
      (S.extractError ? '<div class="banner err detail">' + esc(S.extractError) + '</div>' : '') +
      (S.photo && !S.photoLoading ? '<button class="btn block" data-act="extract"' + (S.extracting ? ' disabled' : '') + '>' +
        (S.extracting ? '<span class="spinner inline"></span> <span id="extractProgress">' + extractProgressText() + '</span>' : icon('sparkles') + '用 AI 辨識這張照片') + '</button>' : '') + recognizedHtml_(d, '') +
      '<p class="muted small">照片會先在手機上縮小再上傳。AI 可能會看錯，請務必核對下面的品項和價格。</p>' +
      debugPanelHtml_() + '</div>';

    h += itemsEditorHtml_(d.items, '');
    h += '<div class="card"><h2><span class="step">3</span>店家與截止時間</h2>' +
      '<div class="label">店名 *</div><input class="txt" data-field="store" maxlength="40" value="' + esc(d.store) + '" placeholder="例如：好味便當">' +
      '<div class="label">店家電話（選填）</div><input class="txt" data-field="phone" inputmode="tel" maxlength="30" value="' + esc(d.phone) + '">' +
      '<div class="label">點餐截止時間 *</div><input class="txt" type="datetime-local" data-field="cutoff" value="' + esc(d.cutoff) + '">' +
      '<div class="label">給大家的備註（選填）</div><input class="txt" data-field="note" maxlength="100" value="' + esc(d.note) + '" placeholder="例如：12:00 送到 3 樓">' +
      '<div class="label">店家注意事項（選填）</div><textarea class="txt" data-field="storeNotes" rows="3" maxlength="300" placeholder="例如：本店飲品使用台灣鮮乳">' + esc(d.storeNotes || '') + '</textarea>' +
      '<div class="label">這份菜單給誰點？</div><select class="txt" data-field="groupId"><option value="">所有人（拿到連結就能點）</option>' +
      S.groups.map(function (g) { return '<option value="' + esc(g.groupId) + '"' + (draftGroup_(d) === g.groupId ? ' selected' : '') + '>只限「' + esc(g.name) + '」的成員</option>'; }).join('') +
      '</select><p class="muted small">選了群組，就只有那個群組的人看得到、點得了，在別的群組輸入「今日菜單」也不會出現。' +
      (S.groups.length ? '' : '<br>（機器人還沒加入任何群組，或群組裡還沒人說過話。）') + '</p>' +
      (draftGroup_(d) ? '<label class="drinkchk"><input type="checkbox" id="pubPush"' + (d.pushGroup ? ' checked' : '') + '> 發布後推播到「' + esc(groupNameOf_(draftGroup_(d))) + '」</label>' +
        '<p class="muted small">推播會用掉 LINE 免費額度，群組有幾個人就算幾則。不推播的話，可以用「分享」按鈕或在群組輸入「今日菜單」，都不用錢。</p>' : '') +
      '<div class="pubbar"><button class="btn primary block lg" data-act="publish"' + (S.publishing ? ' disabled' : '') + '>' + (S.publishing ? '<span class="spinner inline"></span> 發布中…' : icon('send') + '發布今日菜單') + '</button></div>' +
      '<p class="muted small">只想先存菜單、還不發布？到上方「<a href="#" data-act="aview" data-v="stores">菜單管理</a>」→「新增」→ 拍照讓 AI 辨識 → 儲存。之後在這頁上方的常用店家點一下就能帶入。</p></div>';
    return h;
  }

  function summaryHtml() {
    var list = sumMenus_(), me = S.user && S.user.userId;
    var h = '<div class="seg">' + [['menu', '單份菜單'], ['debts', '欠款總表']].map(function (v) {
      return '<button data-act="sumMode" data-v="' + v[0] + '" class="' + (S.sumMode === v[0] ? 'on' : '') + '">' + v[1] + '</button>';
    }).join('') + '</div>';
    if (S.sumMode === 'debts') return h + debtsHtml_();
    h += '<div class="card"><div class="row"><select class="txt" id="sumMenu" style="flex:1">' +
      (list.length ? '' : '<option>（還沒有你發布的菜單）</option>') +
      list.map(function (m) {
        var who = m.payOwner && m.payOwner !== me ? '・' + (m.payOwnerName || '其他管理員') : '';
        return '<option value="' + esc(m.menuId) + '"' + (m.menuId === S.sumMenuId ? ' selected' : '') + '>' + esc(m.cutoffText + ' ' + m.store + (m.open ? '（開放中）' : '') + who) + '</option>';
      }).join('') + '</select><button class="btn sm" data-act="refresh"' + (S.sumRefreshing ? ' disabled' : '') + '>' + (S.sumRefreshing ? '<span class="spinner inline"></span> 更新中…' : icon('refresh') + '重新整理') + '</button></div>' +
      (S.isOwner && S.menus.some(function (m) { return m.payOwner && m.payOwner !== me; })
        ? '<label class="drinkchk" style="margin-top:10px"><input type="checkbox" id="sumAll"' + (S.sumAll ? ' checked' : '') + '> 顯示其他管理員的菜單</label>' : '') +
      (S.sum && S.sum.at ? '<div class="muted small sumat">資料時間 ' + timeText_(S.sum.at) + (S.sumLoading ? '　<span class="spinner inline"></span> 更新中…' : '') + '</div>' : '') +
      '</div>';
    if (S.menusStale) h += '<div class="banner warn">' + icon('alert') + '<span>菜單清單還不是最新的。請先按「重新整理」，再看剛剛有沒有發布成功。</span></div>';
    if (!list.length) return h + '<div class="empty">還沒有你發布的菜單。<br><span class="small">統計收錢只列你自己發布的菜單。</span></div>';
    if (S.sumLoading && !S.sum) return h + '<div class="card">' + skeletonHtml_('stats', 3) + '</div>';
    var r = S.sum;
    if (!r || !r.menu) return h + '<div class="empty">還沒有資料</div>';
    var m = r.menu, s = r.summary;
    h += '<div class="card"><div class="row between">' + statusChip(m) + '<span class="muted small">' + esc(m.cutoffText) + ' 截止</span></div>' +
      '<div class="store">' + esc(m.store) + '</div>' +
      (m.groupId ? '<div class="muted small">' + icon('lock') + ' 只限「' + esc(groupNameOf_(m.groupId)) + '」的成員</div>' : '') +
      '<div class="grid3" style="margin:10px 0">' +
      '<div class="stat"><b>' + s.totalQty + '</b><span>總份數</span></div>' +
      '<div class="stat"><b>' + s.personCount + '</b><span>點餐人數</span></div>' +
      '<div class="stat"><b>' + money(s.grandTotal) + '</b><span>總金額</span></div>' +
      '<div class="stat st-ok"><b>' + money(s.confirmedTotal) + '</b><span>已確認收款（' + s.paidCount + ' 人）</span></div>' +
      '<div class="stat st-warn"><b>' + money(s.claimedTotal) + '</b><span>自稱已付（' + s.claimedCount + ' 人）</span></div>' +
      '<div class="stat st-none"><b>' + money(s.noneTotal) + '</b><span>未付（' + s.noneCount + ' 人）</span></div>' +
      (s.refundCount ? '<div class="stat st-refund">' + icon('undo') + '<b>' + money(s.refundTotal) + '</b><span>待退款（' + s.refundCount + ' 人，多付或取消訂單）</span></div>' : '') + '</div>' +
      '<div class="muted small" style="margin:-4px 0 10px">還沒確認收到的總額：<b>' + money(s.unpaidTotal) + '</b></div>' +
      (m.open
        ? '<button class="btn danger block" data-act="closeMenu">' + icon('lock') + '現在結單（停止點餐）</button>' +
          '<div class="btnrow extrow"><span class="muted small">延長截止</span><button class="btn sm" data-act="extend" data-min="15">＋15 分</button>' +
          '<button class="btn sm" data-act="extend" data-min="30">＋30 分</button><button class="btn sm" data-act="pickCutoff">自己選</button></div>'
        : '<button class="btn block" data-act="pickCutoff">' + icon('undo') + '重新開放點餐</button>') +
      '<div class="btnrow">' + (m.open ? '<button class="btn sm" data-act="notifySoon">' + icon('clock') + '提醒快截止</button>'
        : '<button class="btn sm" data-act="notifyFood">' + icon('utensils') + '通知餐到了</button>') + '<button class="btn sm" data-act="share">' + icon('share') + '分享點餐連結</button>' +
      (S.groups.length ? '<button class="btn sm" data-act="pushAgain">' + icon('send') + '推播到群組</button>' : '') +
      '<button class="btn sm" data-act="copyMenu" data-id="' + esc(m.menuId) + '">' + icon('clipboard') + '複製這份菜單再開一次</button></div></div>';

    h += '<div class="card"><h2>' + icon('phone') + '打給店家用</h2>' + (r.wait ? waitHtml_() : '') +
      '<pre class="calltext' + (r.wait ? ' old' : '') + '">' + esc(r.callText) + '</pre>' + callBtns_(m, m.open ? 'callSheet' : '', r.wait) + '</div>';

    h += '<div class="card"><h2>' + icon('utensils') + '品項統計</h2>';
    if (!s.items.length) h += '<p class="muted">還沒有人點餐</p>';
    s.items.forEach(function (g) {
      h += '<div class="agg"><div class="top"><span>' + esc(g.label) + '</span><span><span class="qty">×' + g.qty + '</span> <span class="muted small">' + money(g.subtotal) + '</span></span></div><ul>';
      g.notes.forEach(function (n) {
        h += '<li>' + (n.note ? '<b>' + esc(n.note) + '</b>' : '無備註') + ' ×' + n.qty + ' <span class="who">（' + esc(n.people.join('、')) + '）</span></li>';
      });
      h += '</ul></div>';
    });
    h += '</div>';

    h += '<div class="card"><h2>' + icon('users') + '每人明細・收錢</h2>';
    if (!s.people.length) h += '<p class="muted">還沒有人點餐</p>';
    s.people.forEach(function (p) {
      var st = p.payStatus || (p.paid ? 'confirmed' : 'unpaid');
      var b = payBalance_(p);
      var when = st === 'confirmed' ? (p.confirmedAt ? '確認於 ' + formatTime_(p.confirmedAt) : '') : (st === 'claimed' && p.claimedAt ? '按「我付了」於 ' + formatTime_(p.claimedAt) : '');
      var money2 = b.refund ? '已付 ' + money(b.paidAmount) + '，<b class="refund">要退 ' + money(b.refund) + '</b>'
        : (b.paidAmount > 0 && b.due > 0 ? '已付 ' + money(b.paidAmount) + '，<b>差 ' + money(b.due) + '</b>' : '');
      var btn = b.refund
        ? '<button class="btn primary sm" data-act="confirmPay" data-uid="' + esc(p.userId) + '" data-v="1">已退款</button>'
        : (st === 'confirmed'
          ? '<button class="btn sm" data-act="confirmPay" data-uid="' + esc(p.userId) + '" data-v="0">取消確認</button>'
          : '<button class="btn primary sm" data-act="confirmPay" data-uid="' + esc(p.userId) + '" data-v="1">' + (b.paidAmount > 0 ? '確認收到 ' + money(b.due) : '確認收款') + '</button>');
      h += '<div class="person2 pst-' + (b.refund ? 'claimed' : st) + '"><div class="info"><div class="row between"><span class="nm">' + esc(p.name) +
        ' <span class="chip ' + (b.refund ? 'warn' : (st === 'confirmed' ? 'open' : (st === 'claimed' ? 'warn' : 'gray'))) + '">' + (b.refund ? '待退款' : STATUS_TEXT[st]) + '</span></span><b>' + money(p.amount) + '</b></div>' +
        (money2 ? '<div class="small">' + money2 + '</div>' : '') +
        '<div class="muted">' + (p.lines.length ? p.lines.map(function (l) {
          return esc(lineLabel_(l)) + ' ×' + l.qty + (l.note ? '（' + esc(l.note) + '）' : '');
        }).join('、') : '（已取消訂單）') + '</div>' + (when ? '<div class="muted small">' + esc(when) + '</div>' : '') + '</div>' +
        btn + '</div>';
    });
    if (s.people.length) {
      h += '<p class="muted small">已確認 ' + money(s.confirmedTotal) + '，自稱已付待確認 ' + money(s.claimedTotal) + '，未付 ' + money(s.noneTotal) + '。收到錢（或同事說已付、你查過帳）再按「確認收款」。' +
        '同事確認收款後又加點，只要收差額；改少或取消的人顯示「要退」，退完錢按「已退款」。</p>' +
        '<div class="btnrow"><button class="btn sm" data-act="shareUnpaid">' + icon('share') + '分享未付名單到群組</button><button class="btn sm" data-act="copyUnpaid">' + icon('copy') + '複製未付名單</button></div>';
    }
    if (s.hasUnknownPrice) h += '<p class="banner warn">' + icon('alert') + '<span>有品項沒有標價（時價），金額以 $0 計算，請自己補收。</span></p>';
    h += '</div>';
    return h;
  }

  /** 已經截止、最後的數字還沒讀到 */
  function waitHtml_() {
    return S.sumLoading ? '<div class="banner info"><span class="spinner inline"></span><span>已經截止，正在讀最後的數字…</span></div>'
      : '<div class="banner warn">' + icon('alert') + '<span>已經截止，但最後的數字還沒讀到。</span><button class="btn sm" style="flex:none;margin-left:auto" data-act="refresh">再讀一次</button></div>';
  }
  /** 「複製文字」「撥打」。ask：還在開放，先跳視窗問；off：現在不能按 */
  function callBtns_(m, ask, off) {
    var tel = m.phone ? m.phone.replace(/[^\d+]/g, '') : '', dis = off ? ' disabled' : '';
    return '<div class="row"><button class="btn ' + (m.open && !ask ? '' : 'primary ') + 'sm" data-act="' + (ask || 'copyCall') + '"' + dis + '>' + icon('copy') + '複製文字</button>' +
      (!tel ? '' : ask || off ? '<button class="btn sm" data-act="' + ask + '"' + dis + '>' + icon('phone') + '撥打 ' + esc(m.phone) + '</button>'
        : '<a class="btn sm" href="tel:' + esc(tel) + '">' + icon('phone') + '撥打 ' + esc(m.phone) + '</a>') + '</div>';
  }
  function callSheetOpen_() { return sheetOpen_() && !!$sheet.querySelector('[data-callsheet]'); }
  /**
   * 報給店家前的視窗。還在開放：先問要不要結單，免得報完又有人加點。
   * 結單後：直接給最後的文字，複製、撥打都在這裡按（iPhone 要直接點按鈕才能複製、撥號）。
   */
  function callSheet_() {
    var r = S.sum, m = r.menu;
    if (m.open && Date.now() - r.at > 60000 && !S.sumLoading && !callSheetOpen_()) loadSummary(true); // 先換成最新的數字
    showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button>' +
      '<h3 data-callsheet="1">' + (m.open ? '還在開放點餐' : r.wait ? '已截止' : '這是最後的數字') + '</h3>' +
      (m.open ? '<p class="muted">' + esc(timeText_(m.cutoff)) + ' 才截止。現在就報給店家，之後有人加點或改餐，數字會對不上。</p>' +
        '<button class="btn primary block lg" data-act="closeMenu" data-then="1">' + icon('lock') + '現在結單，用最後的數字</button>' +
        '<div class="label">或照目前的數字' + (S.sumLoading ? '<span class="muted small"><span class="spinner inline"></span> 更新中…</span>' : '<span class="muted small">' + timeText_(r.at) + ' 的資料</span>') + '</div>' + callBtns_(m, '', S.sumLoading)
        : r.wait ? waitHtml_() : '<pre class="calltext">' + esc(r.callText) + '</pre>' + callBtns_(m)) + '</div>');
  }

  /**
   * 讀照片並縮小成 JPEG。iPhone（LINE 內建瀏覽器）偶爾第一次讀不到圖，所以：
   *   1. 優先用 createImageBitmap（比較穩，也會處理照片方向）
   *   2. 不行再用 <img> + blob 網址
   *   3. 再不行用 FileReader 讀成 data URL
   *   每一種都有逾時，失敗會自動換下一種，不會「什麼都沒發生」。
   */
  function withTimeout_(promise, ms, msg) {
    return new Promise(function (resolve, reject) {
      var done = false;
      var t = setTimeout(function () { if (!done) { done = true; reject(new Error(msg || 'timeout')); } }, ms);
      promise.then(function (v) { if (!done) { done = true; clearTimeout(t); resolve(v); } },
        function (e) { if (!done) { done = true; clearTimeout(t); reject(e); } });
    });
  }
  function drawToJpeg_(src, sw, sh, max, quality) {
    var scale = Math.min(1, max / Math.max(sw, sh));
    var w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(src, 0, 0, w, h);
    var dataUrl = c.toDataURL('image/jpeg', quality || 0.8);
    if (!dataUrl || dataUrl.length < 100 || dataUrl.indexOf('data:image/jpeg') !== 0) throw new Error('empty');
    return { dataUrl: dataUrl, base64: dataUrl.split(',')[1] };
  }
  function decodeViaBitmap_(file, max) {
    if (typeof window.createImageBitmap !== 'function') return Promise.reject(new Error('no bitmap'));
    return withTimeout_(window.createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return window.createImageBitmap(file); }), 15000, 'bitmap timeout')
      .then(function (bmp) {
        try { return drawToJpeg_(bmp, bmp.width, bmp.height, max); }
        finally { if (bmp.close) bmp.close(); }
      });
  }
  function decodeViaImg_(src, max, revoke) {
    return withTimeout_(new Promise(function (resolve, reject) {
      var img = new Image();
      var finish = function () {
        if (!img.naturalWidth || !img.naturalHeight) { reject(new Error('empty image')); return; }
        try { resolve(drawToJpeg_(img, img.naturalWidth, img.naturalHeight, max)); } catch (e) { reject(e); }
      };
      img.onload = function () {
        if (img.decode) img.decode().then(finish, finish); else finish();
      };
      img.onerror = function () { reject(new Error('img error')); };
      img.src = src;
    }), 15000, 'img timeout').then(function (v) { if (revoke) revoke(); return v; }, function (e) { if (revoke) revoke(); throw e; });
  }
  function decodeViaObjectUrl_(file, max) {
    if (!window.URL || !URL.createObjectURL) return Promise.reject(new Error('no object url'));
    var url = URL.createObjectURL(file);
    return decodeViaImg_(url, max, function () { URL.revokeObjectURL(url); });
  }
  function decodeViaFileReader_(file, max) {
    return withTimeout_(new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result)); };
      fr.onerror = function () { reject(new Error('read error')); };
      fr.readAsDataURL(file);
    }), 15000, 'reader timeout').then(function (dataUrl) { return decodeViaImg_(dataUrl, max); });
  }
  /** 把 File 內容複製成新的 Blob，避免之後清空 input 導致原檔失效 */
  function snapshotFile_(file) {
    if (!file.arrayBuffer) return Promise.resolve(file);
    return withTimeout_(file.arrayBuffer(), 20000, '讀取照片內容逾時').then(function (buf) {
      dbg_('照片內容已複製到記憶體 ' + Math.round(buf.byteLength / 1024) + 'KB');
      return new Blob([buf], { type: file.type || 'image/jpeg' });
    }).catch(function (e) { dbg_('複製照片內容失敗，改用原檔：' + e.message); return file; });
  }

  function resizeImage(file, max) {
    var errs = [];
    dbg_('解碼開始：' + dbgFile_(file));
    return decodeViaBitmap_(file, max).then(function (v) { dbg_('解碼成功（createImageBitmap）'); return v; })
      .catch(function (e) { errs.push('bitmap:' + e.message); dbg_('createImageBitmap 失敗：' + e.message + ' → 改用 blob 網址'); return decodeViaObjectUrl_(file, max); })
      .then(function (v) { if (!errs.length) return v; dbg_('解碼成功（blob 網址）'); return v; })
      .catch(function (e) { errs.push('url:' + e.message); dbg_('blob 網址失敗：' + e.message + ' → 改用 FileReader'); return decodeViaFileReader_(file, max); })
      .then(function (v) { if (errs.length === 2) dbg_('解碼成功（FileReader）'); return v; })
      .catch(function (e) {
        errs.push('reader:' + e.message);
        dbg_('三種解碼都失敗：' + errs.join('；'));
        var type = (file && file.type) || '未知格式';
        var err = new Error('讀不到這張照片（' + type + '）。請再選一次，或改用「照片圖庫」裡的 JPG 照片');
        err.detail = errs.join('；');
        throw err;
      });
  }

  function photoStatusHtml_(scope) {
    var loading = scope === 'store' ? S.storePhotoLoading : S.photoLoading;
    var err = scope === 'store' ? S.storePhotoError : S.photoError;
    if (loading) return '<div class="banner info"><span class="spinner inline"></span> 讀取照片中…（iPhone 第一次可能要幾秒）</div>';
    if (err) return '<div class="banner err">' + icon('alert') + '<span>' + esc(err) + '</span></div>';
    return '';
  }
  var photoSeq_ = { '': 0, store: 0 };
  var lastPhotoSig_ = '', lastPhotoSigAt_ = 0;
  /** 選好照片：立刻清空 input（同一張再選也會觸發 change）、顯示讀取中、讀好才顯示預覽並開始辨識 */
  function handlePhotoPicked_(input) {
    var scope = input.id === 'storePhotoInput' ? 'store' : '';
    var file = input.files && input.files[0];
    if (!file) return;
    // 同一個檔案可能同時收到 change、input、回到頁面檢查，只處理一次
    var sig = input.id + '|' + file.name + '|' + file.size + '|' + file.lastModified;
    if (sig === lastPhotoSig_ && Date.now() - lastPhotoSigAt_ < 8000) { dbg_('同一個檔案重複通知，略過'); return; }
    lastPhotoSig_ = sig; lastPhotoSigAt_ = Date.now();
    pickerPending_ = false;
    dbg_('收到照片：' + input.id + ' files=' + input.files.length + ' ' + dbgFile_(file));
    if (scope === 'store' && !S.storeEdit) return;
    var seq = ++photoSeq_[scope];
    if (scope === 'store') { S.storePhotoLoading = true; S.storePhotoError = ''; }
    else { S.photoLoading = true; S.photoError = ''; }
    render();
    // 先把照片內容複製到記憶體，再清空欄位：清空 input 在某些 iOS 版本會讓原本的 File 失效
    snapshotFile_(file).then(function (safeFile) {
      try { input.value = ''; } catch (e) {}
      return resizeImage(safeFile, 1600);
    }).then(function (p) {
      if (seq !== photoSeq_[scope]) { dbg_('已經又選了別張，丟棄這張的結果'); return; }
      dbg_('預覽準備好，大小 ' + Math.round(p.dataUrl.length / 1024) + 'KB（文字）');
      if (scope === 'store') {
        S.storePhotoLoading = false;
        if (!S.storeEdit) return;
        S.storeEdit.photo = p; S.storeEdit.recognized = null; render(); storeExtract();
      } else {
        S.photoLoading = false; S.photo = p; persistPhoto_();
        if (S.draft) S.draft.recognized = null;
        render(); extract();
      }
    }).catch(function (e) {
      if (seq !== photoSeq_[scope]) return;
      dbg_('處理照片失敗：' + e.message + (e.detail ? '（' + e.detail + '）' : ''));
      if (scope === 'store') { S.storePhotoLoading = false; S.storePhotoError = e.message; }
      else { S.photoLoading = false; S.photoError = e.message; }
      lastPhotoSig_ = ''; // 讀失敗的話，同一張再選一次還可以再試
      render();
      toast(e.message, 5000);
    });
  }

  function extractProgressText() {
    var sec = S.extractStart ? Math.floor((Date.now() - S.extractStart) / 1000) : 0;
    return 'AI 辨識中，大約需要 10～30 秒（已經過 ' + sec + ' 秒）' + (sec >= 45 ? '，還在處理，請再等一下…' : '');
  }
  var extractTimer = null;
  function startExtractProgress() {
    S.extractStart = Date.now();
    clearInterval(extractTimer);
    extractTimer = setInterval(function () {
      var el = document.getElementById('extractProgress');
      if (!el || !S.extracting) { clearInterval(extractTimer); return; }
      el.textContent = extractProgressText();
    }, 1000);
  }
  function stopExtractProgress() { clearInterval(extractTimer); S.extracting = false; }

  function extract() {
    if (!S.photo || S.extracting) return;
    S.extracting = true; S.extractError = ''; startExtractProgress(); render();
    api('extractMenu', { imageBase64: S.photo.base64, mimeType: 'image/jpeg' }).then(function (r) {
      stopExtractProgress();
      var res = r.result || {}, got = toDraftItems(res.items);
      // 已經有品項：跟菜單管理一樣，選取代或合併
      if (S.draft.items.length) S.draft.recognized = got; else S.draft.items = got;
      if (!S.draft.store && res.store) S.draft.store = res.store;
      if (!S.draft.phone && res.phone) S.draft.phone = res.phone;
      if (!cleanText_(S.draft.storeNotes) && res.notes) S.draft.storeNotes = res.notes;
      saveAdminDraft();
      if (S.draft.recognized) { S.justApplied = null; render(); return askRecognized_('辨識到 ' + got.length + ' 個品項，請選'); }
      showApplied_(got.length, 'AI 辨識');
      toast('辨識到 ' + got.length + ' 個品項，請核對價格');
    }).catch(function (e) { stopExtractProgress(); S.extractError = e.message; render(); toast('AI 辨識失敗，原因顯示在照片下方', 4000); });
  }
  function toDraftItems(items) {
    return (items || []).map(function (it) {
      return { name: it.name, price: it.price, category: it.category || '', optionsText: optionsToText_(it.options), isDrink: typeof it.isDrink === 'boolean' ? it.isDrink : undefined, isAddon: typeof it.isAddon === 'boolean' ? it.isAddon : undefined,
        desc: it.desc || '', setDrinkText: setDrinkToText_(it.setDrink), temps: Array.isArray(it.temps) ? it.temps.slice() : undefined };
    });
  }

  function publish() {
    var d = S.draft;
    if (d.recognized) return askRecognized_('AI 辨識的品項還沒選');
    var items = d.items.map(function (it) {
      return { name: it.name, price: it.price === '' ? null : it.price, category: it.category, options: parseOptionsText_(it.optionsText), isDrink: typeof it.isDrink === 'boolean' ? it.isDrink : undefined, isAddon: typeof it.isAddon === 'boolean' ? it.isAddon : undefined,
        desc: it.desc || '', setDrink: parseSetDrinkText_(it.setDrinkText), temps: it.temps };
    });
    var clean = normalizeItems_(items);
    if (!clean.length) return toast('請至少輸入一個品項');
    if (!cleanText_(d.store)) return toast('請填店名');
    if (!d.cutoff) return toast('請設定截止時間');
    if (parseCutoff_(d.cutoff) <= Date.now()) return toast('截止時間要晚於現在');
    var noPrice = clean.filter(function (i) { return i.price === null; }).length;
    var gid = draftGroup_(d), gname = groupNameOf_(gid);
    if (!confirm('確定發布「' + d.store + '」？\n共 ' + clean.length + ' 個品項' + (noPrice ? '（' + noPrice + ' 個沒有價格）' : '') +
      '\n截止：' + formatTime_(parseCutoff_(d.cutoff)) + '\n給誰點：' + (gid ? '只限「' + gname + '」' : '所有人') +
      (gid && d.pushGroup ? '\n會推播到：' + gname : ''))) return;
    S.publishing = true; render();
    try { localStorage.setItem(LAST_GROUP_KEY, gid); } catch (e) {}
    api('publishMenu', { store: d.store, phone: d.phone, note: d.note, storeNotes: d.storeNotes || '', cutoff: d.cutoff, items: clean, groupId: gid || undefined, pushGroupId: gid && d.pushGroup ? gid : '' }).then(function (r) {
      S.publishing = false;
      S.published = r.menu; S.publishedPush = r.push; celebrate_('confetti');
      S.publishedStore = { store: cleanText_(d.store, 40), phone: cleanText_(d.phone, 30), notes: cleanNotes_(d.storeNotes, 300), items: clean };
      S.savedStoreMsg = '';
      S.sumMenuId = r.menu.menuId; S.sumPicked = true; S.sum = null; S.menuTouched = true;
      try { localStorage.setItem(LAST_MENU_KEY, r.menu.menuId); } catch (e) {}
      syncMenuEntry_(); setMenu(r.menu, null); reloadMenus_();
      S.draft = null; S.justApplied = null; S.photo = null; persistPhoto_(); try { localStorage.removeItem('lunch_admin_draft'); } catch (e) {}
      loadDraft(); loadMenus(); render();
    }).catch(function (e) {
      S.publishing = false; render(); toast(e.message, e.net ? 9000 : 5000);
      // 斷線時可能已經發布了：更新清單，到「統計收錢」才看得到
      if (e.net) S.menusStale = true, S.adminLoadedAt = 0, api('listMenus').then(function (r) { S.menus = r.menus || []; S.menusStale = false; pickSumMenu_(true); if (S.tab === 'admin') render(); }).catch(function () {});
    });
  }

  /**
   * 用 LINE App 內建的分享畫面（line.me/R/share）選聊天室。
   * 不用 shareTargetPicker：它在 iPhone 全螢幕 LIFF 裡叉叉會跑進狀態列，不選人就關不掉。
   * 不在 LINE 裡（電腦瀏覽器）就改成複製文字。
   */
  function shareText_(text, copiedMsg) {
    if (!MOCK && window.liff && liff.isInClient && liff.isInClient()) {
      try { liff.openWindow({ url: 'https://line.me/R/share?text=' + encodeURIComponent(text), external: false }); return; } catch (e) {}
    }
    copyText(text, copiedMsg);
  }
  function share() {
    var m = (S.adminView === 'summary' && S.sum && S.sum.menu) || S.published || S.menu;
    var text = '🍱 今日午餐：' + (m ? m.store : '') + '\n⏰ ' + (m ? m.cutoffText : '') + ' 截止\n👉 點這裡點餐：' + liffUrl(m && m.menuId);
    shareText_(text, '已複製點餐訊息，貼到 LINE 群組就好');
  }

  /** 結單、重新開放、延長：用後端回傳的菜單直接更新畫面，留在同一份，不用再抓菜單清單 */
  function applyStatus_(r) {
    var m = r.menu, id = m.menuId;
    S.menus.forEach(function (x) { if (x.menuId === id) { x.open = m.open; x.cutoff = m.cutoff; x.cutoffText = m.cutoffText; } });
    if (!S.menuList.some(function (x) { return x.menu.menuId === id; })) S.orderAt = 0; // 點餐頁沒有這份：切過去時再抓
    S.menuList.forEach(function (x) { if (x.menu.menuId === id) x.menu = m; });
    if (S.menu && S.menu.menuId === id) setMenu(m, S.myOrder);
    if (id !== S.sumMenuId || !S.sum) return render();
    S.sumPicked = true;
    if (r.summary) { setSum_(r); return render(); } // 新版後端順便給了最新的統計，不用再抓
    S.sum.menu = m; S.sum.wait = !m.open;
    if (m.open) render(); else loadSummary(true); // 結單後只再抓一次最後的數字
  }
  /** then：結單後接著給最後的叫餐文字（從「複製文字」「撥打」進來的） */
  function closeMenu(then) {
    if (!then && !confirm('確定現在結單？結單後大家就不能再點或修改。')) return;
    busy_(cleanWrite_('closeMenu', { menuId: S.sumMenuId }, 'summary')).then(function (r) {
      toast('已結單'); applyStatus_(r);
      if (then && S.sum && r.menu.menuId === S.sumMenuId) callSheet_();
    }).catch(function (e) { toast(e.message, 4000); });
  }
  /** 選新的截止時間：重新開放、延長的「自己選」共用，不用手打 */
  function openCutoff_() {
    var m = S.sum.menu, from = m.open ? m.cutoff : Date.now();
    showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button>' +
      '<h3>' + (m.open ? '改截止時間' : '重新開放點餐') + '</h3><p class="muted small">「' + esc(m.store) + '」' + (m.open ? '現在是 ' + timeText_(m.cutoff) + ' 截止' : '要開放到什麼時候？') + '</p>' +
      (m.open ? '' : '<div class="btnrow cutquick">' + [[30, '30 分後'], [60, '1 小時後'], [120, '2 小時後']].map(function (q) {
        return '<button class="btn" data-act="extend" data-min="' + q[0] + '">' + q[1] + '<span class="muted small">' + timeText_(from + q[0] * 60000) + '</span></button>';
      }).join('') + '</div>') +
      '<div class="label">' + (m.open ? '新的截止時間' : '或自己選時間') + '</div>' +
      '<input class="txt" type="datetime-local" id="cutoffInput" value="' + toLocalInput_(from + 30 * 60000) + '">' +
      '<div class="sheetfoot"><button class="btn primary block lg" data-act="setCutoff">' + icon('check') + (m.open ? '改成這個時間' : '用這個時間重新開放') + '</button></div></div>');
  }
  /** v：YYYY-MM-DDTHH:mm */
  function setCutoff_(v) {
    var ms = 0, was = S.sum.menu.open;
    try { ms = parseCutoff_(v); } catch (e) {}
    if (ms <= Date.now()) return toast('截止時間要晚於現在');
    busy_(cleanWrite_('reopenMenu', { menuId: S.sumMenuId, cutoff: v }, 'summary')).then(function (r) {
      closeSheet(); applyStatus_(r);
      toast(was ? '截止時間改成 ' + timeText_(r.menu.cutoff) : '已重新開放，' + timeText_(r.menu.cutoff) + ' 截止', 4000);
    }).catch(function (e) { toast(e.message, 4000); });
  }
  /** 一鍵通知：打開 LINE 的分享畫面自己選群組，不花推播額度。soon = 快截止了，不然就是餐到了 */
  function notifyGroup_(soon) {
    var m = S.sum.menu, link = '\n👉 ' + liffUrl(m.menuId);
    shareText_(soon ? '⏰ 「' + m.store + '」' + timeText_(m.cutoff) + ' 截止，還沒點的快來！\n選好記得按「送出訂單」' + link
      : '🍱 「' + m.store + '」到了，來拿餐囉！' + (S.sum.summary.noneCount ? '\n還沒付款的，點這裡看金額和付款方式，付完按「我付了」' + link : ''),
      '已複製通知，貼到 LINE 群組就好');
  }
  /** 推播：好幾個群組就跳出來選；限定群組的菜單只能推到那個群組（別的群組收到也點不了） */
  function pushAgain(groupId) {
    var m = S.sum.menu, list = S.groups.filter(function (x) { return !m.groupId || x.groupId === m.groupId; });
    if (!list.length) return toast('機器人已經不在「' + groupNameOf_(m.groupId) + '」，不能推播', 4000);
    var g = list.length === 1 ? list[0] : list.filter(function (x) { return x.groupId === groupId; })[0];
    if (!g) {
      return showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3>要推播到哪個群組？</h3>' +
        '<div class="actlist">' + list.map(function (x) {
          return '<button data-act="pushAgain" data-id="' + esc(x.groupId) + '">' + icon('send') + esc(x.name) + '</button>';
        }).join('') + '</div></div>');
    }
    if (!confirm('推播會用掉免費額度（群組有幾個人就算幾則），確定推播到「' + g.name + '」？')) return;
    busy_(api('pushMenu', { menuId: S.sumMenuId, groupId: g.groupId })).then(function (r) {
      closeSheet(); toast(r.push && r.push.ok ? '已推播到「' + g.name + '」' : (r.push && r.push.error) || '推播失敗', 4000);
    }).catch(function (e) { toast(e.message, 4000); });
  }

  /* ---------------- 管理：確認收款、未付名單 ---------------- */
  function recomputePayTotals_(sm) {
    var t = payTotals_(sm.people);
    sm.confirmedTotal = sm.paidTotal = t.confirmedTotal; sm.claimedTotal = t.claimedTotal; sm.noneTotal = t.noneTotal;
    sm.paidCount = t.paidCount; sm.claimedCount = t.claimedCount; sm.noneCount = t.noneCount;
    sm.refundTotal = t.refundTotal; sm.refundCount = t.refundCount; sm.unpaidTotal = sm.grandTotal - t.confirmedTotal;
  }
  /** 依已付金額重算一個人的付款欄位（畫面先更新，不用等後端） */
  function setPersonPaid_(p, paidAmount, confirmedAt) {
    p.paidAmount = paidAmount; p.confirmedAt = confirmedAt;
    p.payStatus = payStatusOf_(p); p.paid = p.payStatus === 'confirmed';
    var b = payBalance_(p); p.due = b.due; p.refund = b.refund;
  }
  function confirmPay(uid, paid) {
    var sm = S.sum && S.sum.summary;
    var p = sm && sm.people.filter(function (x) { return x.userId === uid; })[0];
    if (!p) return;
    var refund = payBalance_(p).refund;
    if (!paid && !confirm('取消「' + p.name + '」的收款確認？\n會改回還沒收到 ' + money(p.amount) + '。')) return;
    if (paid && refund && !confirm('已經把 ' + money(refund) + ' 退給「' + p.name + '」了嗎？' + (p.lines.length ? '' : '\n按確定後，這筆取消的訂單會從名單移除，不能復原。'))) return;
    var prev = { paidAmount: payBalance_(p).paidAmount, confirmedAt: p.confirmedAt, idx: sm.people.indexOf(p), amount: p.amount };
    // 取消訂單的人退完款（「已退款」）：後端會刪掉這筆
    var removing = paid && !p.lines.length;
    if (removing) sm.people.splice(prev.idx, 1);
    else setPersonPaid_(p, paid ? p.amount : 0, paid ? Date.now() : 0);
    recomputePayTotals_(sm); render();
    if (S.debts) S.debts.at = 0; // 欠款總表下次打開要重抓
    // 送出畫面上看到的金額：同事剛好改了訂單的話，後端會拒絕，不會照新金額記成已收
    api('setPaid', { menuId: S.sumMenuId, userId: uid, paid: paid, amount: prev.amount }).catch(function (e) {
      if (removing) sm.people.splice(prev.idx, 0, p);
      else setPersonPaid_(p, prev.paidAmount, prev.confirmedAt);
      recomputePayTotals_(sm); render();
      toast('儲存失敗：' + e.message, 4000);
      if (/剛剛改過/.test(e.message)) loadSummary();
    });
  }
  function unpaidText() {
    var r = S.sum;
    return buildUnpaidText_(r.menu, r.summary) + (r.summary.noneCount || r.summary.claimedCount ? '\n👉 到點餐頁「我的訂單」看付款方式，付完按「我付了」：' + liffUrl(r.menu && r.menu.menuId) : '');
  }
  function shareUnpaid() {
    shareText_(unpaidText(), '已複製未付名單，貼到 LINE 群組就好');
  }

  /* ---------------- 管理：收款方式設定 ---------------- */
  function payAdminHtml() {
    var e = S.payEdit;
    if (e) {
      return '<div class="card"><div class="row between"><h2 style="margin:0">' + (e.payId ? '編輯收款方式' : '新增收款方式') + '</h2>' +
        '<button class="btn sm" data-act="payBack">' + icon('arrowLeft') + '回列表</button></div>' +
        '<div class="label">名稱 *（大家會看到）</div><input class="txt" data-pfield="label" maxlength="20" value="' + esc(e.label) + '" placeholder="例如：LINE Pay、街口、玉山銀行">' +
        '<label class="drinkchk" style="margin-top:12px"><input type="checkbox" id="payLinePay"' + (e.linePay ? ' checked' : '') + '> 顯示 LINE Pay 轉帳按鈕</label>' +
        (e.linePay ? '<div class="label">同事要搜尋的名字</div><input class="txt" data-pfield="linePayName" maxlength="30" value="' + esc(e.linePayName) + '" placeholder="你在 LINE 上的名字">' +
          '<p class="muted small">同事按按鈕會打開 LINE Pay 的轉帳好友清單，搜尋這個名字找到你，再輸入金額轉帳。</p>' : '') +
        '<div class="label">備註（選填，例如銀行帳號、轉帳說明）</div>' +
        '<textarea class="txt" data-pfield="note" rows="3" maxlength="300" placeholder="例如：玉山銀行 808\n帳號 0123-456-789012">' + esc(e.note) + '</textarea>' +
        '<button class="btn primary block" style="margin-top:12px" data-act="paySave"' + (S.payBusy ? ' disabled' : '') + '>' + (S.payBusy ? '<span class="spinner inline"></span> 儲存中…' : icon('save') + '儲存') + '</button>' +
        (e.payId ? '<button class="btn ghost danger block" style="margin-top:8px" data-act="payDelete">' + icon('trash') + '刪除這個收款方式</button>' : '') + '</div>';
    }
    var mine = myPays_();
    var h = '<div class="card"><div class="row between"><h2 style="margin:0">' + icon('wallet') + '我的收款方式（' + mine.length + '）</h2>' +
      '<button class="btn primary sm" data-act="payNew">' + icon('plus') + '新增</button></div>' +
      '<p class="muted small">同事點了<b>你發布的菜單</b>，送出後會看到這裡設定的 LINE Pay 轉帳按鈕、備註和「我付了」按鈕。每個管理員各自設定，看不到別人的。</p>';
    if (S.payMethods === null) h += skeletonHtml_('list', 2);
    else if (!mine.length) h += '<div class="empty"><div class="big">' + icon('card', 'xl') + '</div>還沒有收款方式<br><span class="small">新增 LINE Pay 轉帳，或在備註寫銀行帳號。</span></div>';
    else mine.forEach(function (m) {
      h += '<div class="store-row"><div class="paythumb none">' + icon(m.linePay ? 'send' : 'bank', 'lg') + '</div>' +
        '<div class="info"><div class="nm">' + esc(m.label) + '</div>' +
        (m.linePay ? '<div class="muted small">LINE Pay 轉帳按鈕' + (m.linePayName ? '（搜尋「' + esc(m.linePayName) + '」）' : '') + '</div>' : '') + (m.note ? '<div class="muted small" style="white-space:pre-line">' + esc(m.note) + '</div>' : '') + '</div>' +
        '<button class="btn sm" data-act="payEdit" data-id="' + esc(m.payId) + '">編輯</button></div>';
    });
    return h + '</div>';
  }
  function openPayEditor(id) {
    var m = id ? (S.payMethods || []).filter(function (x) { return x.payId === id; })[0] : null;
    if (id && !m) return toast('找不到這個收款方式');
    S.payEdit = { payId: m ? m.payId : '', label: m ? m.label : '', note: m ? m.note : '', image: m ? m.image : '', imageChanged: false, removeImage: false,
      linePay: !!(m && m.linePay), linePayName: (m && m.linePayName) || '' };
    render(); window.scrollTo(0, 0);
  }
  function savePayMethod() {
    var e = S.payEdit;
    if (!cleanText_(e.label)) return toast('請填名稱，例如 LINE Pay');
    if (!cleanText_(e.note) && !e.linePay) return toast('請打開 LINE Pay 轉帳按鈕，或填寫備註（例如銀行帳號）');
    S.payBusy = true; render();
    api('savePayMethod', {
      payId: e.payId || undefined, label: e.label, note: e.note,
      linePay: !!e.linePay, linePayName: e.linePay ? cleanText_(e.linePayName) : ''
    }).then(function (r) {
      S.payBusy = false; setMyPays_(r); S.payEdit = null; render();
      // 舊版後端不認得 linePay，回傳的資料裡不會有這個欄位
      var oldBackend = e.linePay && (r.methods || []).length && (r.methods || []).every(function (m) { return m.linePay === undefined; });
      toast(oldBackend ? '已儲存，但後端還是舊版，LINE Pay 轉帳按鈕要等 Apps Script 更新後才會出現' : '已儲存', oldBackend ? 6000 : undefined);
    }).catch(function (err) { S.payBusy = false; render(); toast(err.message, 5000); });
  }
  /** 打開 LINE Pay 的轉帳好友清單（在 LINE 裡用新視窗開，點餐頁不會被關掉） */
  function openLinePay() {
    if (!MOCK && window.liff && liff.isInClient && liff.isInClient()) {
      try { liff.openWindow({ url: LINEPAY_TRANSFER_URL, external: false }); return; } catch (e) {}
    }
    window.open(LINEPAY_TRANSFER_URL, '_blank');
  }
  function deletePayMethod() {
    var e = S.payEdit;
    if (!e || !e.payId) return;
    if (!confirm('確定刪除「' + e.label + '」？')) return;
    busy_(api('deletePayMethod', { payId: e.payId })).then(function (r) {
      setMyPays_(r); S.payEdit = null; render(); toast('已刪除');
    }).catch(function (err) { toast(err.message, 4000); });
  }
  /** 把收款圖縮小成 JPEG，確保大小在上傳限制內（約 110KB 以內） */
  function compressPayImage(file) { return compressImage_(file, 640, 110000, 130000, '圖片太複雜，壓縮後還是太大，請裁切成只剩 QR code 再試一次'); }
  /** 品項照片：最長邊 480px、60KB 以內 */
  function compressItemPhoto_(file) { return compressImage_(file, 480, 60000, 88000, '照片壓縮後還是太大，請換一張或裁切後再試'); }
  function compressImage_(file, maxSide, limit, hardLimit, tooBig) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var max = maxSide, q = 0.85, out = '';
        for (var i = 0; i < 12; i++) {
          var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          var w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
          var c = document.createElement('canvas'); c.width = w; c.height = h;
          var ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); ctx.drawImage(img, 0, 0, w, h);
          out = c.toDataURL('image/jpeg', q);
          if (out.length <= limit) break;
          if (q > 0.55) q -= 0.1; else max = Math.round(max * 0.8);
        }
        URL.revokeObjectURL(url);
        if (out.length > hardLimit) reject(new Error(tooBig));
        else resolve(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('讀不到這張圖片，請改用 JPG 或 PNG')); };
      img.src = url;
    });
  }

  /* ---------------- 常用店家 ---------------- */
  function findStoreByName_(name) {
    var n = cleanText_(name).toLowerCase();
    return S.stores.filter(function (st) { return cleanText_(st.name).toLowerCase() === n; })[0] || null;
  }
  function loadStores() {
    return api('listStores').then(function (r) {
      S.stores = r.stores || [];
      if (S.tab === 'admin') render();
    }).catch(function (e) { toast(e.message, 4000); });
  }
  function saveStoreEdit() {
    try {
      if (S.storeEdit && S.storeEdit.dirty) localStorage.setItem('lunch_store_edit', JSON.stringify(S.storeEdit));
      else localStorage.removeItem('lunch_store_edit');
    } catch (e) {}
  }
  function storeToEdit_(st) {
    return {
      storeId: st ? st.storeId : '', name: st ? st.name : '', phone: st ? st.phone : '', notes: st ? (st.notes || '') : '',
      items: st ? toDraftItems(st.items) : [], updatedText: st ? st.updatedText : '',
      dirty: false, photo: null, recognized: null
    };
  }
  function openStoreEditor(storeId, fromPublish) {
    var st = storeId ? S.stores.filter(function (x) { return x.storeId === storeId; })[0] : null;
    if (storeId && !st) return toast('找不到這個店家');
    S.storeEdit = storeToEdit_(st);
    S.storeEdit.fromPublish = !!fromPublish;
    if (fromPublish) {
      // 從發布頁帶入目前草稿的內容
      var d = S.draft;
      S.storeEdit.items = d.items.map(function (it) { return Object.assign({}, it); });
      if (!S.storeEdit.name) S.storeEdit.name = d.store;
      if (!S.storeEdit.phone) S.storeEdit.phone = d.phone;
      if (!S.storeEdit.notes) S.storeEdit.notes = d.storeNotes || '';
    }
    S.storeEdit.dirty = true; saveStoreEdit();
    S.adminView = 'stores'; render(); window.scrollTo(0, 0);
  }

  /** 歷史菜單：同一家店只列最近那一份；隱藏（刪除）的、已經是常用店家的不列 */
  function historyMenus_() {
    var seen = {};
    S.stores.forEach(function (st) { seen[cleanText_(st.name).toLowerCase()] = true; });
    return S.menus.slice().sort(function (a, b) { return (b.cutoff || 0) - (a.cutoff || 0); }).filter(function (m) {
      if (m.hidden) return false;
      var k = cleanText_(m.store).toLowerCase();
      if (!k || seen[k]) return false;
      seen[k] = true; return true;
    });
  }
  /** 讀一份菜單的完整內容（品項、電話、備註）。不用 getSummary：統計只有發布者和主管理員能看，其他管理員會被擋 */
  function fetchMenu_(menuId) {
    return api('getMenu', { menuId: menuId }).then(function (r) {
      var e = (r.menus || []).filter(function (x) { return x.menu && x.menu.menuId === menuId; })[0];
      return { menu: e ? e.menu : null };
    });
  }
  /** 歷史菜單按「編輯」：用那份菜單的內容打開編輯頁，儲存後變成常用店家 */
  function editMenu(menuId) {
    if (!menuId || S.copyingMenu) return;
    var open = function (m) {
      S.storeEdit = storeToEdit_(null);
      S.storeEdit.fromMenu = true; S.storeEdit.menuId = m.menuId || menuId;
      S.storeEdit.name = m.store || ''; S.storeEdit.phone = m.phone || ''; S.storeEdit.notes = m.storeNotes || '';
      S.storeEdit.items = toDraftItems(m.items);
      S.storeEdit.dirty = true; saveStoreEdit();
      S.adminView = 'stores'; render(); window.scrollTo(0, 0);
    };
    if (S.sum && S.sum.menu && S.sum.menu.menuId === menuId && S.sum.menu.items) return open(S.sum.menu);
    S.copyingMenu = menuId; render();
    fetchMenu_(menuId).then(function (r) {
      S.copyingMenu = '';
      if (!r.menu || !r.menu.items) { render(); return toast('找不到這份菜單'); }
      open(r.menu);
    }).catch(function (e) { S.copyingMenu = ''; render(); toast('讀取菜單失敗：' + e.message, 4000); });
  }
  /** 菜單管理：上面是 ★ 常用店家，下面是歷史菜單。一家一行，右邊「發布」和「⋯」（編輯、常用、刪除收在選單裡） */
  function storesHtml() {
    var e = S.storeEdit;
    if (e) return storeEditorHtml(e);
    var past = historyMenus_(), total = S.stores.length + past.length;
    var h = '<div class="mgrtop"><div><h2>菜單管理</h2><p class="muted small">常用店家可以在發布頁一鍵帶入</p></div>' +
      '<button class="btn primary sm" data-act="newStore">' + icon('plus') + '新增</button></div>';
    if (!total) return h + '<div class="card"><div class="empty"><div class="big">' + icon('store', 'xl') + '</div>還沒有任何菜單<br><span class="small">按「新增」拍菜單，或到發布頁發布第一份菜單。</span></div></div>';
    if (total > 8) h += '<input class="txt mgrsearch" type="search" data-mgrsearch="1" placeholder="搜尋店名">';
    var row = function (name, sub, pubAct, id, kind, busy) {
      return '<div class="mrow" data-name="' + esc(name) + '"><div class="info"><div class="nm">' + esc(name) + '</div><div class="sub">' + sub + '</div></div>' +
        '<button class="btn sm pub" data-act="' + pubAct + '" data-id="' + esc(id) + '"' + (busy || S.copyingMenu ? ' disabled' : '') + '>' +
        (busy ? '<span class="spinner inline"></span>' : '發布') + '</button>' +
        '<button class="iconbtn" data-act="mgrMore" data-kind="' + kind + '" data-id="' + esc(id) + '" aria-label="更多">' + icon('more') + '</button></div>';
    };
    if (S.stores.length) {
      h += '<div class="mgrgroup favg" data-group="1"><div class="ghead">' + icon('star') + '常用店家<span class="cnt">' + S.stores.length + '</span></div><div class="mlist">';
      S.stores.forEach(function (st) {
        h += st.saving
          ? '<div class="mrow" data-name="' + esc(st.name) + '"><div class="info"><div class="nm">' + esc(st.name) + '</div><div class="sub"><span class="spinner inline"></span> 儲存中…</div></div></div>'
          : row(st.name, st.itemCount + ' 項・' + esc(formatDate_(st.updatedAt)) + ' 更新', 'useStore', st.storeId, 'store', false);
      });
      h += '</div></div>';
    }
    if (past.length) {
      h += '<div class="mgrgroup" data-group="1"><div class="ghead">' + icon('clock') + '歷史菜單<span class="cnt">' + past.length + '</span></div><div class="mlist">';
      past.forEach(function (m) {
        var busy = S.copyingMenu === m.menuId || S.favBusy === m.menuId;
        h += row(m.store, '最近 ' + esc(formatDate_(m.cutoff)), 'copyMenu', m.menuId, 'menu', busy);
      });
      h += '</div></div>';
    }
    return h + '<p class="muted small nofound hidden" data-nofound="mgr">找不到這家店</p>';
  }
  /** 「⋯」選單（從下方彈出） */
  function openMgrMore_(kind, id) {
    var name = '', items = [];
    if (kind === 'store') {
      var st = S.stores.filter(function (x) { return x.storeId === id; })[0];
      if (!st) return;
      name = st.name;
      items = [['editStore', 'edit', '編輯'], ['unfavStore', 'star', '移出常用店家']];
    } else {
      var m = S.menus.filter(function (x) { return x.menuId === id; })[0];
      if (!m) return;
      name = m.store;
      items = [['editMenu', 'edit', '編輯'], ['histFav', 'star', '加入常用店家'], ['histHide', 'trash', '刪除', 'danger']];
    }
    showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3>' + esc(name) + '</h3>' +
      '<div class="actlist">' + items.map(function (a) {
        return '<button class="' + (a[3] || '') + '" data-act="mgrDo" data-do="' + a[0] + '" data-id="' + esc(id) + '">' + icon(a[1]) + a[2] + '</button>';
      }).join('') + '</div></div>');
  }
  /** 菜單管理搜尋：只隱藏不符合的行，整組都不符合就把那組藏起來 */
  function filterMgr_(q) {
    q = cleanText_(q).toLowerCase();
    var shown = 0;
    Array.prototype.forEach.call(document.querySelectorAll('[data-group]'), function (g) {
      var n = 0;
      Array.prototype.forEach.call(g.querySelectorAll('.mrow'), function (r) {
        var ok = !q || String(r.getAttribute('data-name') || '').toLowerCase().indexOf(q) >= 0;
        r.style.display = ok ? '' : 'none'; if (ok) n++;
      });
      g.style.display = n ? '' : 'none'; shown += n;
    });
    var nf = document.querySelector('[data-nofound="mgr"]');
    if (nf) nf.classList.toggle('hidden', shown > 0);
  }

  /** AI 辨識完、本來就有品項：選取代還是合併（發布頁和菜單管理共用） */
  function recognizedHtml_(e, scope) {
    if (!e.recognized) return '';
    var sc = scope ? ' data-scope="' + scope + '"' : '';
    return '<div class="banner warn" style="margin-top:12px">AI 辨識到 ' + e.recognized.length + ' 個品項：' +
      esc(e.recognized.slice(0, 5).map(function (it) { return it.name + (it.price == null ? '' : ' $' + it.price); }).join('、')) +
      (e.recognized.length > 5 ? '…' : '') + '</div>' +
      '<button class="btn block" data-act="applyRecognized" data-mode="replace"' + sc + '>取代目前的 ' + e.items.length + ' 個品項</button>' +
      '<button class="btn block" style="margin-top:8px" data-act="applyRecognized" data-mode="merge"' + sc + '>合併（同名品項更新價格，新品項加在後面）</button>';
  }
  /** 捲到「取代／合併」那兩個按鈕，請他先選 */
  function askRecognized_(msg) {
    var b = $app.querySelector('[data-act="applyRecognized"]');
    if (b) b.scrollIntoView({ block: 'center' });
    toast(msg + '「取代」或「合併」', 4000);
  }
  function storeEditorHtml(e) {
    var h = '<div class="card"><div class="row between"><h2 style="margin:0">' + (e.storeId ? '編輯店家' : (e.fromMenu ? '編輯歷史菜單' : '新增')) + '</h2>' +
      '<button class="btn sm" data-act="backStores">' + icon('arrowLeft') + '回列表</button></div>' +
      (e.updatedText ? '<div class="muted small">上次更新：' + esc(e.updatedText) + '</div>' : '') +
      (e.fromMenu && e.menuId ? '<p class="muted small">只修改這份歷史菜單，<b>不會</b>加入常用店家，也不會發布。之後在歷史菜單按「發布」就會用改好的內容。</p>'
        : (!e.storeId ? '<p class="muted small">儲存後會加入常用店家。</p>' : '')) +
      '<div class="label">店名 *</div><input class="txt" data-sfield="name" maxlength="40" value="' + esc(e.name) + '">' +
      '<div class="label">店家電話（選填）</div><input class="txt" data-sfield="phone" inputmode="tel" maxlength="30" value="' + esc(e.phone) + '">' +
      '<div class="label">注意事項（選填）</div><textarea class="txt" data-sfield="notes" rows="3" maxlength="300" placeholder="例如：本店飲品使用台灣鮮乳；可自備環保杯">' + esc(e.notes || '') + '</textarea>' +
      '<p class="muted small">發布這家店的菜單時會一起帶過去，大家在點餐頁可以展開看。</p></div>';
    h += '<div class="card"><h2>' + icon('camera') + '用照片更新品項（選填）</h2>' +
      '<label class="dropzone" for="storePhotoInput">' + icon('camera') + (e.items.length ? '拍新的菜單照片<small>AI 辨識後可以取代或合併目前的品項</small>' : '拍菜單照片<small>AI 會辨識成品項，核對後儲存</small>') + '</label>' +
      photoStatusHtml_('store') +
      (e.photo && !S.storePhotoLoading ? '<img class="photo" src="' + e.photo.dataUrl + '" alt="菜單照片">' : '') +
      (e.extractError ? '<div class="banner err detail">' + esc(e.extractError) + '</div>' : '') +
      debugPanelHtml_() +
      (e.photo && !S.storePhotoLoading ? '<button class="btn block" data-act="storeExtract"' + (S.extracting ? ' disabled' : '') + '>' +
        (S.extracting ? '<span class="spinner inline"></span> <span id="extractProgress">' + extractProgressText() + '</span>' : icon('sparkles') + '用 AI 辨識這張照片') + '</button>' : '');
    h += recognizedHtml_(e, 'store') + '</div>';
    h += itemsEditorHtml_(e.items, 'store');
    if (e.fromMenu && e.menuId) return h + '<div class="card"><button class="btn primary block lg" data-act="saveHistMenu">' + icon('save') + '儲存菜單</button></div>';
    h += '<div class="card"><button class="btn primary block lg" data-act="saveStore">' + icon('save') + '儲存店家</button>' +
      (e.storeId ? '<button class="btn block" style="margin-top:8px" data-act="useStore" data-id="' + esc(e.storeId) + '">用這家發布今日菜單</button>' +
        '<button class="btn ghost danger block" style="margin-top:8px" data-act="deleteStore">' + icon('trash') + '刪除這個店家</button>' : '') + '</div>';
    return h;
  }

  /** 帶入品項後：顯示「已帶入 N 個品項」，捲到「核對品項」並閃一下 */
  function showApplied_(n, src) {
    S.justApplied = { n: n, src: src };
    render();
    var c = document.getElementById('itemsCard');
    if (!c) return;
    // 等畫面排好再捲（LINE 內建瀏覽器重畫後馬上捲有時會失準）
    setTimeout(function () {
      try { c.scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (e) { c.scrollIntoView(true); }
      animOnce_(c, 'flashok');
    }, 60);
  }
  function useStore(storeId) {
    var st = S.stores.filter(function (x) { return x.storeId === storeId; })[0];
    if (!st) return toast('找不到這個店家');
    var d = S.draft;
    if ((d.items.length || cleanText_(d.store)) && !confirm('發布頁目前有還沒發布的內容，要用「' + st.name + '」取代嗎？')) return;
    d.store = st.name; d.phone = st.phone; d.storeNotes = st.notes || ''; d.items = toDraftItems(st.items); d.recognized = null;
    if (!d.cutoff || parseCutoff_(d.cutoff) <= Date.now()) d.cutoff = defaultCutoff();
    saveAdminDraft();
    S.published = null; S.storeEdit = null; S.adminView = 'publish';
    showApplied_(d.items.length, '常用店家「' + st.name + '」');
    toast('已帶入「' + st.name + '」，核對後設定截止時間再發布');
  }

  /* 複製之前的菜單：帶入店名、電話、備註、品項，設定新的截止時間就能再發布一次（舊菜單和訂單不受影響） */
  function copyMenuToDraft_(m) {
    if (!S.draft) loadDraft();
    var d = S.draft;
    if ((d.items.length || cleanText_(d.store)) && !confirm('發布頁目前有還沒發布的內容，要用「' + m.store + '」的菜單取代嗎？')) return;
    d.store = m.store || ''; d.phone = m.phone || ''; d.note = m.note || ''; d.storeNotes = m.storeNotes || ''; d.items = toDraftItems(m.items); d.recognized = null;
    if (!d.cutoff || parseCutoff_(d.cutoff) <= Date.now()) d.cutoff = defaultCutoff();
    saveAdminDraft();
    S.published = null; S.publishedPush = null; S.publishedStore = null; S.storeEdit = null; S.adminView = 'publish';
    showApplied_(d.items.length, '歷史菜單「' + m.store + '」');
    toast('已帶入「' + m.store + '」的菜單，核對後設定截止時間再發布');
  }
  function copyMenu(menuId) {
    if (!menuId || S.copyingMenu) return;
    if (S.sum && S.sum.menu && S.sum.menu.menuId === menuId && S.sum.menu.items) return copyMenuToDraft_(S.sum.menu);
    S.copyingMenu = menuId; render();
    fetchMenu_(menuId).then(function (r) {
      S.copyingMenu = '';
      if (!r.menu || !r.menu.items) { render(); return toast('找不到這份菜單'); }
      copyMenuToDraft_(r.menu);
    }).catch(function (e) { S.copyingMenu = ''; render(); toast('讀取菜單失敗：' + e.message, 4000); });
  }

  function storeExtract() {
    var e = S.storeEdit;
    if (!e || !e.photo || S.extracting) return;
    S.extracting = true; e.extractError = ''; startExtractProgress(); render();
    api('extractMenu', { imageBase64: e.photo.base64, mimeType: 'image/jpeg' }).then(function (r) {
      stopExtractProgress();
      var res = r.result || {};
      var got = toDraftItems(res.items);
      if (!e.name && res.store) e.name = res.store;
      if (!e.phone && res.phone) e.phone = res.phone;
      if (!cleanText_(e.notes) && res.notes) e.notes = res.notes;
      if (!e.items.length) {
        // 還沒有品項（新增店家）：直接帶入，不用選取代或合併
        e.items = got; e.recognized = null; e.dirty = true;
        toast('已帶入 ' + got.length + ' 個品項，請核對後按「儲存店家」');
      } else {
        e.recognized = got;
      }
      saveStoreEdit(); render();
    }).catch(function (err) { stopExtractProgress(); if (S.storeEdit) S.storeEdit.extractError = err.message; render(); toast('AI 辨識失敗，原因顯示在照片下方', 4000); });
  }

  function applyRecognized(mode, scope) {
    var e = editTarget_(scope);
    if (!e || !e.recognized) return;
    var n = e.recognized.length;
    if (mode === 'merge') {
      var merged = e.items.slice();
      e.recognized.forEach(function (n) {
        var idx = -1;
        merged.forEach(function (o, i) { if (cleanText_(o.name).toLowerCase() === cleanText_(n.name).toLowerCase()) idx = i; });
        if (idx >= 0) merged[idx] = { name: n.name, price: n.price, category: n.category || merged[idx].category, optionsText: n.optionsText, isDrink: typeof n.isDrink === 'boolean' ? n.isDrink : merged[idx].isDrink, isAddon: typeof n.isAddon === 'boolean' ? n.isAddon : merged[idx].isAddon,
          desc: n.desc || merged[idx].desc || '', setDrinkText: n.setDrinkText || merged[idx].setDrinkText || '', temps: n.temps || merged[idx].temps };
        else merged.push(n);
      });
      e.items = merged;
    } else {
      if (e.items.length && !confirm('用辨識結果取代目前的 ' + e.items.length + ' 個品項？')) return;
      e.items = e.recognized.slice();
    }
    e.recognized = null; e.dirty = true; saveEditTarget_(scope);
    if (scope) render(); else showApplied_(n, 'AI 辨識');
  }

  function saveStore() {
    var e = S.storeEdit;
    var items = itemsFromDraft_(e.items);
    if (!cleanText_(e.name)) return toast('請填店名');
    if (!items.length) return toast('請至少輸入一個品項');
    busy_(api('saveStore', { storeId: e.storeId || undefined, name: e.name, phone: e.phone, notes: e.notes || '', items: items })).then(function (r) {
      S.storeEdit = null; saveStoreEdit();
      toast(r.created ? '已存成常用店家「' + r.store.name + '」' : '已更新「' + r.store.name + '」');
      if (r.stores) { S.stores = r.stores; render(); } else loadStores();
    }).catch(function (err) { toast(err.message, 4000); });
  }

  /** 儲存歷史菜單（不變成常用店家、不發布） */
  function saveHistMenu_() {
    var e = S.storeEdit;
    var items = itemsFromDraft_(e.items);
    if (!cleanText_(e.name)) return toast('請填店名');
    if (!items.length) return toast('請至少輸入一個品項');
    busy_(api('updateMenu', { menuId: e.menuId, store: e.name, phone: e.phone, storeNotes: e.notes || '', items: items })).then(function (r) {
      if (r.menus) S.menus = r.menus;
      if (S.sum && S.sum.menu && S.sum.menu.menuId === e.menuId) S.sum = null;
      delete S.sums[e.menuId];
      S.storeEdit = null; saveStoreEdit(); render(); window.scrollTo(0, 0);
      toast('已儲存「' + cleanText_(e.name) + '」，留在歷史菜單');
    }).catch(function (err) {
      toast(/未知的動作/.test(err.message) ? '後端還是舊版，請先更新 Apps Script 並重新部署' : err.message, 5000);
    });
  }

  /* ---------------- 管理員（只有主管理員看得到） ---------------- */
  function loadAdmins_() {
    S.adminsData = S.adminsData || null; render();
    return api('listAdmins').then(function (r) { S.adminsData = r; render(); })
      .catch(function (e) { S.adminsData = { error: e.message }; render(); });
  }
  function adminsHtml_() {
    var d = S.adminsData;
    var h = '<div class="card"><h2>' + icon('users') + '管理員</h2>' +
      '<p class="muted small">管理員可以發布菜單、統計收錢、結單、推播、管理店家，也有自己的收款方式。只有你（主管理員）能新增或移除管理員。</p>';
    if (!d) return h + skeletonHtml_('list', 3) + '</div>';
    if (d.error) return h + '<div class="banner err">' + esc(/未知的動作/.test(d.error) ? '後端還是舊版，請先更新 Apps Script 並重新部署' : d.error) + '</div></div>';
    d.admins.forEach(function (a) {
      h += '<div class="mrow"><div class="info"><div class="nm">' + esc(a.name) + '</div>' + (a.owner ? '' : '<div class="sub">管理員</div>') + '</div>' +
        (a.owner ? '<span class="chip open">主管理員</span>' : '<button class="btn sm ghost danger" data-act="removeAdmin" data-id="' + esc(a.userId) + '" data-name="' + esc(a.name) + '">移除</button>') + '</div>';
    });
    h += '</div><div class="card"><h2>' + icon('plus') + '新增管理員</h2>';
    if (d.candidates.length) {
      h += '<p class="muted small">從點過餐的人裡面選：</p>';
      if (d.candidates.length > 8) h += '<input class="txt mgrsearch" type="search" data-mgrsearch="1" placeholder="搜尋名字">';
      h += '<div class="mlist" data-group="1">';
      d.candidates.forEach(function (c) {
        h += '<div class="mrow" data-name="' + esc(c.name) + '"><div class="info"><div class="nm">' + esc(c.name) + '</div></div>' +
          '<button class="btn sm" data-act="addAdmin" data-id="' + esc(c.userId) + '" data-name="' + esc(c.name) + '">' + icon('plus') + '加入</button></div>';
      });
      h += '</div>';
    } else h += '<p class="muted small">還沒有其他人點過餐。對方點過一次餐後就會出現在這裡。</p>';
    h += '<div class="label">或貼上對方的 ID（對方在點餐頁最下面「複製我的 LINE userId」）</div>' +
      '<div class="row" style="gap:8px"><input class="txt" id="adminIdInput" placeholder="U 開頭的 33 個字" autocomplete="off" style="flex:1">' +
      '<button class="btn" data-act="addAdminId">加入</button></div></div>';
    return h;
  }
  function addAdmin_(id, name) {
    if (!id) return toast('請貼上對方的 ID');
    if (!confirm('把「' + (name || id) + '」設為管理員？\n他可以發布菜單、統計收錢、管理店家和自己的收款方式。')) return;
    busy_(api('addAdmin', { userId: id, name: name || '' })).then(function (r) {
      S.adminsData = r; render(); toast('已加入管理員');
    }).catch(function (e) { toast(e.message, 5000); });
  }
  function removeAdmin_(id, name) {
    if (!confirm('移除管理員「' + name + '」？\n他之後只能點餐。')) return;
    busy_(api('removeAdmin', { userId: id })).then(function (r) {
      S.adminsData = r; render(); toast('已移除');
    }).catch(function (e) { toast(e.message, 5000); });
  }

  function deleteStore() {
    var e = S.storeEdit;
    if (!e || !e.storeId) return;
    if (!confirm('確定刪除常用店家「' + e.name + '」？\n（已經發布過的菜單和訂單不受影響）')) return;
    busy_(api('deleteStore', { storeId: e.storeId })).then(function () {
      S.storeEdit = null; saveStoreEdit(); toast('已刪除'); loadStores();
    }).catch(function (err) { toast(err.message, 4000); });
  }
  /** 移除常用店家（列表上的 ★、歷史菜單上的 ★）：先從畫面拿掉，失敗再放回來 */
  function unfavStore(storeId) {
    var st = S.stores.filter(function (x) { return x.storeId === storeId; })[0];
    if (!st || st.saving) return;
    if (!confirm('把「' + st.name + '」移出常用店家？\n（發布過的菜單會回到下面的「歷史菜單」，之後可以再按 ☆ 加回來）')) return;
    var before = S.stores.slice();
    S.stores = S.stores.filter(function (x) { return x.storeId !== storeId; });
    render();
    api('deleteStore', { storeId: storeId }).then(function () { toast('已移出常用店家'); })
      .catch(function (err) { S.stores = before; render(); toast('移除失敗：' + err.message, 4000); });
  }
  /** 歷史菜單的 ☆：還不是常用店家就存進去，已經是就移除 */
  function histFav(menuId) {
    var m = S.menus.filter(function (x) { return x.menuId === menuId; })[0];
    if (!m || S.favBusy) return;
    var fav = findStoreByName_(m.store);
    if (fav) return unfavStore(fav.storeId);
    S.favBusy = menuId; render();
    var got = S.sum && S.sum.menu && S.sum.menu.menuId === menuId && S.sum.menu.items ? Promise.resolve({ menu: S.sum.menu }) : fetchMenu_(menuId);
    got.then(function (r) {
      var mm = r.menu;
      if (!mm || !mm.items) throw new Error('找不到這份菜單');
      return api('saveStore', { name: mm.store, phone: mm.phone, notes: mm.storeNotes || undefined, items: mm.items, mode: 'replace', keepPhoneIfEmpty: true });
    }).then(function (r) {
      S.favBusy = '';
      if (r.stores) S.stores = r.stores; else loadStores();
      render(); toast('已加入常用店家');
    }).catch(function (err) { S.favBusy = ''; render(); toast('加入失敗：' + err.message, 4000); });
  }
  /** 歷史菜單的垃圾桶：從清單隱藏，菜單和訂單都保留 */
  function histHide(menuId) {
    var m = S.menus.filter(function (x) { return x.menuId === menuId; })[0];
    if (!m) return;
    if (!confirm('從歷史菜單刪除「' + m.store + '」？\n（訂單、統計和大家的點餐紀錄都會保留）')) return;
    // 同一家店可能有好幾份舊菜單，一起隱藏，不然刪掉一份又冒出更舊的
    var k = cleanText_(m.store).toLowerCase();
    var ids = S.menus.filter(function (x) { return !x.hidden && cleanText_(x.store).toLowerCase() === k; }).map(function (x) { return x.menuId; });
    ids.forEach(function (id) { S.menus.forEach(function (x) { if (x.menuId === id) x.hidden = true; }); });
    render();
    ids.reduce(function (p, id) { return p.then(function () { return api('hideMenu', { menuId: id }); }); }, Promise.resolve())
      .then(function () { toast('已刪除'); })
      .catch(function (err) {
        ids.forEach(function (id) { S.menus.forEach(function (x) { if (x.menuId === id) x.hidden = false; }); });
        render();
        toast(/未知的動作/.test(err.message) ? '後端還是舊版，請先更新 Apps Script 並重新部署' : '刪除失敗：' + err.message, 5000);
      });
  }

  /**
   * 存成常用店家：先樂觀地顯示成功（店家標籤上轉圈圈），背景再存；失敗就復原並顯示原因。
   */
  function savePublishedStore(mode) {
    var ps = S.publishedStore;
    if (!ps || S.storeSaving) return;
    var same = findStoreByName_(ps.store);
    var before = { stores: S.stores.slice(), msg: S.savedStoreMsg };
    var tmpId = same ? same.storeId : 'tmp' + Date.now();
    var optimistic = { storeId: tmpId, name: ps.store, phone: ps.phone, items: ps.items, itemCount: ps.items.length, updatedAt: Date.now(), updatedText: formatTime_(Date.now()), saving: true };
    S.stores = [optimistic].concat(S.stores.filter(function (x) { return x.storeId !== tmpId; }));
    S.savedStoreMsg = !same ? '已存成常用店家' : (mode === 'merge' ? '已合併到常用店家' : '已更新常用店家');
    S.storeSaving = true;
    render();
    api('saveStore', { storeId: same ? same.storeId : undefined, name: ps.store, phone: ps.phone, notes: ps.notes || undefined, items: ps.items, mode: mode, keepPhoneIfEmpty: true })
      .then(function (r) {
        S.storeSaving = false;
        if (r.stores) S.stores = r.stores; else loadStores();
        render();
      }).catch(function (err) {
        S.storeSaving = false;
        S.stores = before.stores; S.savedStoreMsg = before.msg;
        render();
        toast('存成常用店家失敗：' + err.message, 5000);
      });
  }

  /* ---------------- 事件 ---------------- */
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest('[data-act]');
    if (!el) {
      if (ev.target === $sheet) closeSheet();
      return;
    }
    lastTapped_ = el;
    if (el.tagName === 'A' && el.getAttribute('href') === '#') ev.preventDefault();
    var act = el.dataset.act;
    if (el.tagName === 'A') ev.preventDefault();
    switch (act) {
      case 'history': openHistory(); break;
      case 'editRealName': openRealName_('edit'); break;
      case 'saveRealName': saveRealName(el.dataset.from); break;
      case 'myid': copyText(S.user.userId); toast('已複製：' + S.user.userId, 4000); break;
      case 'tab':
        S.tab = el.dataset.tab;
        if (S.tab === 'admin') enterAdmin();
        closeSheet(); render(); window.scrollTo(0, 0);
        if (S.tab === 'order') autoRefresh_(60000);
        break;
      case 'pick': openPick(el.dataset.id); break;
      case 'photoFor': photoFor__(ev, el); break;
      case 'delItemPhoto': deleteItemPhoto_(el.dataset.id); break;
      case 'opt': pick.option = el.dataset.v; pick.note = document.getElementById('pickNote').value; renderPick(); break;
      case 'sweet': pick.note = document.getElementById('pickNote').value; pick.sweet = pick.sweet === el.dataset.v ? '' : el.dataset.v; renderPick(); break;
      case 'addon':
        pick.note = document.getElementById('pickNote').value;
        var ai2 = pick.addons.indexOf(el.dataset.v);
        if (ai2 >= 0) pick.addons.splice(ai2, 1); else pick.addons.push(el.dataset.v);
        renderPick(); break;
      case 'switchMenu': switchMenu_(el.dataset.id); break;
      case 'ice': pick.note = document.getElementById('pickNote').value; pick.ice = pick.ice === el.dataset.v ? '' : el.dataset.v; renderPick(); break;
      case 'sdSize': pick.note = document.getElementById('pickNote').value; pick.sd.size = el.dataset.v; renderPick(); break;
      case 'sdTemp': pick.note = document.getElementById('pickNote').value; pick.sd.temp = pick.sd.temp === el.dataset.v ? '' : el.dataset.v; renderPick(); break;
      case 'pq': pick.note = document.getElementById('pickNote').value; pick.qty = Math.max(1, Math.min(50, pick.qty + Number(el.dataset.d))); renderPick(); break;
      case 'addLine':
        if (pick.it.options && pick.it.options.length && !pick.option && !hasStandardOption_(pick.it)) { toast('請選一個規格'); break; }
        if (pick.drink && !(pick.sweet && pick.ice)) {
          pick.note = document.getElementById('pickNote').value; pick.warn = true; renderPick();
          toast('飲料請選甜度和冰塊'); break;
        }
        if (pick.sd && !pick.sd.temp) {
          pick.note = document.getElementById('pickNote').value; pick.warn = true; renderPick();
          toast('請選套餐飲料的冰／溫／熱'); break;
        }
        addLine(); break;
      case 'closeSheet': closeSheet(); break;
      case 'cart': openCart(); sheetTop_(); break;
      case 'goPay': goPay_(el.dataset.id); break;
      case 'lq':
        var l = S.cart[Number(el.dataset.i)];
        if (!l) break;
        l.qty += Number(el.dataset.d);
        if (l.qty <= 0) S.cart.splice(Number(el.dataset.i), 1);
        if (l.qty > 50) l.qty = 50;
        S.dirty = true; saveDraft(); openCart(); render(); break;
      case 'editLine': openPick('', Number(el.dataset.i)); break;
      case 'lineDel': S.cart.splice(Number(el.dataset.i), 1); S.dirty = true; saveDraft(); openCart(); render(); break;
      case 'unsentOk':
        try { localStorage.removeItem(draftKey()); localStorage.removeItem(sendKey_(S.menu.menuId)); } catch (e3) {}
        S.unsent = null; render(); break;
      case 'revert':
        S.cart = cartOf_(S.myOrder); S.dirty = false; saveDraft(); openCart(); render(); break;
      case 'submit': submit(); break;
      case 'cancelOrder': cancelOrder(); break;
      case 'aview':
        S.adminView = el.dataset.v;
        if (S.adminView === 'summary') { if (S.menusStale && S.sumMode !== 'debts') { render(); loadMenus(); } else showSumView_(); }
        else if (S.adminView === 'admins') loadAdmins_();
        else render();
        break;
      case 'perf': openPerf_(); break;
      case 'copyPerf': copyText(perfText_()); toast('已複製速度紀錄'); break;
      case 'clearPerf': try { localStorage.removeItem(PERF_KEY); } catch (e2) {} openPerf_(); break;
      case 'addAdmin': addAdmin_(el.dataset.id, el.dataset.name); break;
      case 'addAdminId': addAdmin_(cleanText_((document.getElementById('adminIdInput') || {}).value), ''); break;
      case 'removeAdmin': removeAdmin_(el.dataset.id, el.dataset.name); break;
      case 'saveHistMenu': saveHistMenu_(); break;
      case 'extract': extract(); break;
      case 'dbgCopy': copyText(DBG.join('\n')); break;
      case 'dbgClear': DBG = []; try { sessionStorage.removeItem(DBG_KEY); } catch (e) {} render(); break;
      case 'addItem': { var tg = editTarget_(el.dataset.scope); tg.items.push({ name: '', price: '', category: '', optionsText: '' }); tg.dirty = true; saveEditTarget_(el.dataset.scope); render(); break; }
      case 'delItem': { var tg2 = editTarget_(el.dataset.scope); tg2.items.splice(Number(el.dataset.i), 1); tg2.dirty = true; saveEditTarget_(el.dataset.scope); render(); break; }
      case 'clearItems': if (confirm('清空全部品項？')) { var tg3 = editTarget_(el.dataset.scope); tg3.items = []; tg3.dirty = true; if (!el.dataset.scope) S.justApplied = null; saveEditTarget_(el.dataset.scope); render(); } break;
      case 'reload': location.reload(); break;
      case 'publish': publish(); break;
      case 'newDraft': S.published = null; S.publishedPush = null; S.publishedStore = null; render(); break;
      case 'useStore': useStore(el.dataset.id); break;
      case 'copyMenu': copyMenu(el.dataset.id); break;
      case 'newStore': openStoreEditor(null); break;
      case 'editStore': openStoreEditor(el.dataset.id); break;
      case 'backStores':
        if (S.storeEdit && S.storeEdit.dirty && !confirm('還沒儲存，要離開嗎？')) break;
        S.storeEdit = null; saveStoreEdit(); render(); break;
      case 'storeExtract': storeExtract(); break;
      case 'applyRecognized': applyRecognized(el.dataset.mode, el.dataset.scope); break;
      case 'saveStore': saveStore(); break;
      case 'deleteStore': deleteStore(); break;
      case 'unfavStore': unfavStore(el.dataset.id); break;
      case 'histFav': histFav(el.dataset.id); break;
      case 'histHide': histHide(el.dataset.id); break;
      case 'editMenu': editMenu(el.dataset.id); break;
      case 'mgrMore': openMgrMore_(el.dataset.kind, el.dataset.id); break;
      case 'mgrDo': {
        var mdo = el.dataset.do, mid = el.dataset.id;
        closeSheet();
        ({ editStore: openStoreEditor, unfavStore: unfavStore, editMenu: editMenu, histFav: histFav, histHide: histHide })[mdo](mid);
        break;
      }
      case 'savePublishedStore': savePublishedStore(el.dataset.mode); break;
      case 'claimPaid': claimPaid(el.dataset.v === '1'); break;
      case 'confirmPay': confirmPay(el.dataset.uid, el.dataset.v === '1'); break;
      case 'shareUnpaid': shareUnpaid(); break;
      case 'copyUnpaid': copyText(unpaidText()); break;
      case 'payNew': openPayEditor(null); break;
      case 'payEdit': openPayEditor(el.dataset.id); break;
      case 'payBack': S.payEdit = null; render(); break;
      case 'payRemoveImage': S.payEdit.removeImage = true; S.payEdit.imageChanged = false; render(); break;
      case 'paySave': savePayMethod(); break;
      case 'payDelete': deletePayMethod(); break;
      case 'openLinePay': openLinePay(); break;
      case 'pubFold': togglePubOpen_(el.dataset.k); break;
      case 'copyNote': {
        var pm = (S.payMethods || []).filter(function (x) { return x.payId === el.dataset.id; })[0];
        if (pm) copyText(pm.note); break;
      }
      case 'zoom': {
        var zm = (S.payMethods || []).filter(function (x) { return x.payId === el.dataset.id; })[0];
        if (zm && zm.image) showSheet('<div class="sheet"><button class="close" data-act="closeSheet" aria-label="關閉">' + icon('x') + '</button><h3>' + esc(zm.label) + '</h3>' +
          '<img class="payqr big" src="' + esc(zm.image) + '" alt=""><p class="muted small">在 LINE 裡長按圖片可以儲存或掃描。</p></div>');
        break;
      }
      case 'share': share(); break;
      case 'copyLink': copyText(liffUrl(S.published && S.published.menuId)); break;
      case 'copyCall': copyText(S.sum.callText); if (S.sum.menu.open) closeSheet(); break;
      case 'callSheet': checkCutoff_(); if (S.sum.wait) toast('時間到了，正在讀最後的數字'); else callSheet_(); break;
      case 'refresh': refreshSummary(); break;
      case 'sumMode': S.sumMode = el.dataset.v; showSumView_(); break;
      case 'refreshDebts': loadDebts_(); break;
      case 'debtMenu': openDebtMenu_(el.dataset.uid, el.dataset.id); break;
      case 'payAllDebt': payAllDebt_(el.dataset.uid); break;
      case 'shareDebts': shareText_(debtText_(), '已複製催款名單，貼到 LINE 群組就好'); break;
      case 'copyDebts': copyText(debtText_()); break;
      case 'closeMenu': closeMenu(el.dataset.then === '1'); break;
      case 'pickCutoff': openCutoff_(); break;
      case 'setCutoff': setCutoff_((document.getElementById('cutoffInput') || {}).value); break;
      case 'extend': setCutoff_(toLocalInput_((S.sum.menu.open ? S.sum.menu.cutoff : Date.now()) + el.dataset.min * 60000)); break;
      case 'notifySoon': notifyGroup_(true); break;
      case 'notifyFood': notifyGroup_(false); break;
      case 'pushAgain': pushAgain(el.dataset.id); break;
    }
  });

  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t.dataset.pubsearch) {
      filterPubChips_(t.dataset.pubsearch, t.value);
    } else if (t.dataset.mgrsearch) {
      filterMgr_(t.value);
    } else if (t.dataset.pfield && S.payEdit) {
      S.payEdit[t.dataset.pfield] = t.value;
    } else if (t.dataset.sfield && S.storeEdit) {
      S.storeEdit[t.dataset.sfield] = t.value; S.storeEdit.dirty = true; saveStoreEdit();
    } else if (t.dataset.edit) {
      var tg = editTarget_(t.dataset.scope);
      var it = tg.items[Number(t.dataset.i)];
      if (t.dataset.edit === 'price') it.price = t.value.trim() === '' ? '' : toPrice_(t.value);
      else it[t.dataset.edit] = t.value;
      tg.dirty = true; saveEditTarget_(t.dataset.scope);
    } else if (t.dataset.field) {
      S.draft[t.dataset.field] = t.value; saveAdminDraft();
    }
  });

  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'pubPush' && S.draft) {
      S.draft.pushGroup = !!t.checked; saveAdminDraft();
    } else if (t.dataset && t.dataset.field === 'groupId' && S.draft) {
      S.draft.groupId = t.value; S.draft.pushGroup = false; saveAdminDraft(); render();
    } else if (t.dataset && t.dataset.drink) {
      var tgd = editTarget_(t.dataset.scope);
      tgd.items[Number(t.dataset.i)].isDrink = !!t.checked;
      tgd.dirty = true; saveEditTarget_(t.dataset.scope);
    } else if (t.dataset && t.dataset.temp) {
      var tgt = editTarget_(t.dataset.scope);
      var ti = tgt.items[Number(t.dataset.i)];
      var cur = drinkTemps_(ti).filter(function (x) { return x !== t.dataset.temp; });
      if (t.checked) cur.push(t.dataset.temp);
      // 全部勾掉沒有意義，當作三種都可以
      ti.temps = cleanTemps_(cur) || undefined;
      tgt.dirty = true; saveEditTarget_(t.dataset.scope); render();
    } else if (t.dataset && t.dataset.addon) {
      var tga = editTarget_(t.dataset.scope);
      var ai = tga.items[Number(t.dataset.i)];
      ai.isAddon = !!t.checked;
      if (ai.isAddon) ai.isDrink = false;
      tga.dirty = true; saveEditTarget_(t.dataset.scope); render();
    } else if (t.id === 'payLinePay' && S.payEdit) {
      S.payEdit.linePay = !!t.checked; render();
    } else if (t.id === 'itemPhotoInput') {
      if (t.files && t.files[0]) uploadItemPhoto_(t.files[0]);
      t.value = '';
    } else if (t.id === 'payImageInput' && t.files && t.files[0] && S.payEdit) {
      compressPayImage(t.files[0]).then(function (d) { S.payEdit.image = d; S.payEdit.imageChanged = true; S.payEdit.removeImage = false; render(); })
        .catch(function (e) { toast(e.message, 5000); });
    } else if (t.id === 'storePhotoInput' || t.id === 'photoInput') {
      dbg_('change 事件：' + t.id + ' files=' + (t.files ? t.files.length : '?'));
      handlePhotoPicked_(t);
    } else if (t.id === 'sdSelect' && pick && pick.sd) {
      // 換飲料：杯型回到那杯的預設（中杯），溫度如果那杯沒有就清掉
      var nd = itemById(t.value);
      pick.note = (document.getElementById('pickNote') || {}).value || pick.note;
      pick.sd.id = t.value; pick.sd.size = nd ? defaultOption_(nd) : '';
      if (nd && drinkTemps_(nd).indexOf(pick.sd.temp) < 0) pick.sd.temp = '';
      renderPick();
    } else if (t.id === 'sumMenu') {
      showSum_(t.value);
    } else if (t.id === 'sumAll') {
      S.sumAll = t.checked;
      try { localStorage.setItem(SUM_ALL_KEY, t.checked ? '1' : '0'); } catch (e2) {}
      S.sumPicked = false;
      var keep = sumMenus_().some(function (m) { return m.menuId === S.sumMenuId; });
      if (!keep) { S.sumMenuId = ''; S.sum = null; }
      pickSumMenu_(true);
      if (S.sumMenuId && !S.sum) loadSummary(); else render();
    }
  });

  // 有些 iPhone／LINE 版本從相機回來時不會觸發 change，只觸發 input，或兩個都不觸發。
  // 所以 input 事件也處理，並在回到頁面（focus／pageshow／visibilitychange）時再檢查一次 input.files。
  document.addEventListener('input', function (ev) {
    var t = ev.target;
    if (t && (t.id === 'storePhotoInput' || t.id === 'photoInput')) { dbg_('input 事件：' + t.id + ' files=' + (t.files ? t.files.length : '?')); if (t.files && t.files[0]) handlePhotoPicked_(t); }
  });
  function checkPendingPhotoInputs_() {
    ['photoInput', 'storePhotoInput'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el && el.files && el.files[0]) { if (!(lastPhotoSig_.indexOf(id + '|') === 0 && Date.now() - lastPhotoSigAt_ < 8000)) dbg_('回到頁面檢查：' + id + ' 有 ' + el.files.length + ' 個檔案'); handlePhotoPicked_(el); }
    });
  }
  function onShow_() {
    if (document.visibilityState === 'hidden') return;
    setTimeout(checkPendingPhotoInputs_, 300);
    checkCutoff_(); autoRefresh_(60000); // 離開超過 1 分鐘就更新目前這頁
  }
  document.addEventListener('visibilitychange', onShow_);
  window.addEventListener('pageshow', onShow_);
  window.addEventListener('focus', onShow_);

  // 記住照片：iPhone 開相機時如果網頁被系統回收重載，照片不會消失
  function persistPhoto_() {
    try {
      if (S.photo && S.photo.dataUrl && S.photo.dataUrl.length < 3500000) sessionStorage.setItem('lunch_photo', JSON.stringify(S.photo));
      else sessionStorage.removeItem('lunch_photo');
    } catch (e) {}
  }
  function restorePhoto_() {
    try { var p = JSON.parse(sessionStorage.getItem('lunch_photo') || 'null'); if (p && p.dataUrl && !S.photo) S.photo = p; } catch (e) {}
  }
  try { restorePhoto_(); } catch (e) {}

  // 每 20 秒看一次截止時間到了沒、有沒有欠著的更新；倒數每分鐘重畫
  var ticks_ = 0;
  setInterval(function () {
    ticks_++;
    if (!checkCutoff_() && ticks_ % 3 === 0 && S.menu && S.tab === 'order' && !sheetOpen_()) render();
    if (refreshDue_) autoRefresh_(0);
  }, 20000);

  init();
})();
