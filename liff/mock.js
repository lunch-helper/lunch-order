/* 模擬模式：網址加上 ?mock=1 就不需要 LINE 和後端，可以先看畫面。資料只存在這個分頁裡。 */
(function () {
  if (!/[?&]mock(=|&|$)/.test(location.search)) return;
  var now = Date.now();
  var sampleItems = normalizeItems_([
    { name: '招牌雞腿飯', price: 110, category: '便當', options: [{ name: '大', add: 10 }] },
    { name: '排骨飯', price: 100, category: '便當' },
    { name: '控肉飯', price: 95, category: '便當' },
    { name: '鯖魚飯', price: 105, category: '便當' },
    { name: '素食便當', price: 90, category: '便當' },
    { name: '紅燒牛肉麵', price: 150, category: '麵類', options: [{ name: '大碗', add: 20 }] },
    { name: '麻醬乾麵', price: 50, category: '麵類' },
    { name: '貢丸湯', price: 30, category: '湯品' },
    { name: '味噌湯', price: 25, category: '湯品' },
    { name: '古早味紅茶', price: 25, category: '飲料', options: [{ name: '無糖', add: 0 }, { name: '微糖', add: 0 }] },
    { name: '特選牛雙寶', price: 178, category: '主廚推薦', options: [{ name: '麵', add: 0 }, { name: '粄條', add: 0 }, { name: '手工麵疙瘩', add: 10 }] },
    { name: '珍珠奶茶', price: 45, category: '飲料' },
    { name: '茶葉蛋', price: 15, category: '小菜' },
    // 早餐店的套餐：附中杯紅茶，可以換飲料、換大杯（補差價）
    { name: '特製總匯套餐', price: 110, category: '套餐', desc: '全麥吐司＋薯餅，附中杯紅茶，飲料升級需補差價', setDrink: { name: '錫蘭紅茶', price: 25 } },
    { name: '錫蘭紅茶', price: 25, category: '早餐飲料', isDrink: true, temps: ['冰', '溫', '熱'], options: [{ name: '中', add: 0 }, { name: '大', add: 5 }] },
    { name: '鮮奶茶', price: 35, category: '早餐飲料', isDrink: true, temps: ['冰', '溫', '熱'], options: [{ name: '中', add: 0 }, { name: '大', add: 10 }] },
    { name: '可樂', price: 25, category: '早餐飲料', isDrink: true, temps: ['冰'] }
  ]);
  // 第二份菜單：飲料店（有加料區），示範同時開好幾份菜單
  var drinkItems = normalizeItems_([
    { name: '珍珠奶茶', price: 55, category: '奶茶', isDrink: true },
    { name: '四季春青茶', price: 35, category: '茶飲', isDrink: true },
    { name: '招牌紅茶', price: 30, category: '茶飲', isDrink: true },
    { name: '冬瓜檸檬', price: 50, category: '果茶', isDrink: true },
    { name: '草仔粿', price: 15, category: '加料', isAddon: true },
    { name: '招牌粉粿', price: 10, category: '加料', isAddon: true },
    { name: '琥珀粉圓', price: 10, category: '加料', isAddon: true },
    { name: '雙粉', price: 15, category: '加料', isAddon: true },
    { name: '蘆薈', price: 10, category: '加料', isAddon: true },
    { name: '嫩仙草', price: 10, category: '加料', isAddon: true }
  ]);
  var me = { userId: 'Umock000000000000000000000000me', name: '小林', picture: '', realName: '' };
  var state = {
    menus: [{
      menuId: 'mdemo', createdAt: now - 3600e3, store: '好味便當', phone: '02-2345-6789',
      cutoff: now + 95 * 60000, status: 'open', items: sampleItems, note: '12:00 送到 3 樓'
    }, {
      menuId: 'mdrink', createdAt: now - 1800e3, store: '茶湯會', phone: '02-2555-1234',
      cutoff: now + 125 * 60000, status: 'open', items: drinkItems, note: '下午茶 14:30 送到',
      storeNotes: '本店飲品使用台灣鮮乳\n杏仁凍含牛奶，對乳製品過敏請注意\n可自備環保杯折 5 元'
    }],
    orders: [],
    admins: [{ userId: 'Umockhua000000000000000000000000', name: '林阿華（阿華）', addedAt: now - 86400e3 * 5 }],
    groups: [{ groupId: 'Cmockgroup1', name: '資訊部午餐群', lastSeen: now }, { groupId: 'Cmockgroup2', name: '業務部下午茶', lastSeen: now }],
    stores: [
      { storeId: 's1', name: '好味便當', phone: '02-2345-6789', items: sampleItems, createdAt: now - 86400e3 * 3, updatedAt: now - 86400e3 * 2 },
      { storeId: 's2', name: '阿嬤的家常麵館', phone: '02-2567-8901', items: normalizeItems_([{ name: '炸醬麵', price: 70, category: '麵類', options: [{ name: '大', add: 15 }] }, { name: '酸辣湯餃', price: 85, category: '水餃' }]), createdAt: now - 86400e3 * 9, updatedAt: now - 86400e3 * 9 }
    ]
  };
  function addOrder(uid, name, lines, paid, t, claimedAt, menuId) {
    var r = sanitizeLines_(lines, byId(menuId || 'mdemo').items);
    state.orders.push({ menuId: menuId || 'mdemo', userId: uid, name: name, lines: r.lines, amount: r.amount, paid: paid, updatedAt: now - t,
      claimedAt: claimedAt || 0, confirmedAt: paid ? now - 600e3 : 0 });
  }
  // 假的 QR code 圖片（只是示意，不能掃）
  function fakeQr(color, seed) {
    var c = document.createElement('canvas'); c.width = c.height = 240;
    var x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, 240, 240); x.fillStyle = color;
    var n = 25, u = 240 / (n + 2), r = seed;
    function rnd() { r = (r * 9301 + 49297) % 233280; return r / 233280; }
    for (var i = 0; i < n; i++) for (var j = 0; j < n; j++) {
      var inFinder = (i < 8 && j < 8) || (i < 8 && j >= n - 8) || (i >= n - 8 && j < 8);
      if (!inFinder && rnd() > 0.5) x.fillRect((i + 1) * u, (j + 1) * u, u, u);
    }
    [[0, 0], [0, n - 7], [n - 7, 0]].forEach(function (p) {
      x.fillRect((p[0] + 1) * u, (p[1] + 1) * u, 7 * u, 7 * u); x.fillStyle = '#fff'; x.fillRect((p[0] + 2) * u, (p[1] + 2) * u, 5 * u, 5 * u);
      x.fillStyle = color; x.fillRect((p[0] + 3) * u, (p[1] + 3) * u, 3 * u, 3 * u);
    });
    return c.toDataURL('image/png');
  }
  state.pays = [
    { payId: 'p1', label: 'LINE Pay', note: '', linePay: true, linePayName: '王小明', image: fakeQr('#06a13d', 7), createdAt: 1765000000000, updatedAt: 1765000000000, ownerId: me.userId },
    { payId: 'p2', label: '玉山銀行轉帳', note: '玉山銀行 808\n帳號 0123-456-789012', image: '', createdAt: 1765000100000, updatedAt: 1765000100000, ownerId: me.userId }
  ];
  // ?payother=1：茶湯會改成阿華發布（他沒設定收款方式），看付款卡「請直接付給」
  if (/[?&]payother=1/.test(location.search)) state.menus[1].createdBy = 'Umockhua000000000000000000000000';
  // 已截止的舊菜單（歷史菜單「編輯」用）
  state.menus.push({ menuId: 'mold', createdAt: now - 86400e3 * 2, store: '巷口滷味', phone: '02-2777-1234', cutoff: now - 86400e3 * 2 + 3600e3, status: 'closed',
    items: normalizeItems_([{ name: '豆干', price: 15 }, { name: '海帶', price: 15 }, { name: '王子麵', price: 20 }]), note: '' });
  addOrder('U1', '小美', [{ itemId: 'i1', qty: 1, note: '不要香菜' }, { itemId: 'i10', option: '微糖', qty: 1 }], false, 3000e3);
  addOrder('U2', '阿明', [{ itemId: 'i2', qty: 1, note: '少飯' }, { itemId: 'i2', qty: 1 }, { itemId: 'i8', qty: 1 }], false, 2500e3, now - 900e3);
  addOrder('U3', '王經理', [{ itemId: 'i6', option: '大碗', qty: 1, note: '不要辣' }], true, 2000e3);
  addOrder('U4', '佳玲', [{ itemId: 'i1', qty: 2, note: '不要香菜' }, { itemId: 'i5', qty: 1 }], false, 1000e3);
  addOrder('U5', '志豪', [{ itemId: 'i1', option: '大', qty: 1 }, { itemId: 'i9', qty: 1 }], true, 500e3);
  addOrder('U6', '雅婷', [{ itemId: 'i11', option: '粄條', qty: 1, note: '不要辣' }], false, 100e3);

  addOrder('U1', '小美', [{ itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i9', 'i10'] }], false, 800e3, 0, 'mdrink');
  addOrder('U2', '阿明', [{ itemId: 'i1', qty: 1, sweet: '半糖', ice: '少冰', addons: ['i9', 'i10'] }, { itemId: 'i2', qty: 1, sweet: '無糖', ice: '去冰' }], false, 700e3, 0, 'mdrink');
  addOrder('U4', '佳玲', [{ itemId: 'i1', qty: 1, sweet: '微糖（3分）', ice: '正常冰', addons: ['i7'] }], true, 600e3, 0, 'mdrink');

  // 前天的滷味還沒付：測點餐紀錄的「去付款」
  addOrder(me.userId, me.name, [{ itemId: 'i1', qty: 2 }, { itemId: 'i3', qty: 1 }], false, 86400e3 * 2, 0, 'mold');
  addOrder('U1', '小美', [{ itemId: 'i2', qty: 2 }], false, 86400e3 * 2, 0, 'mold');
  addOrder('U5', '志豪', [{ itemId: 'i1', qty: 1 }], true, 86400e3 * 2, 0, 'mold');
  state.orders[state.orders.length - 1].paidAmount = 35; // 付過 $35，後來改少，要退 $20

  function pubStore(s) {
    return { storeId: s.storeId, name: s.name, phone: s.phone, notes: s.notes || '', items: s.items, itemCount: s.items.length, updatedAt: s.updatedAt, updatedText: formatTime_(s.updatedAt) };
  }
  function cur() { return state.menus.slice().sort(function (a, b) { return b.createdAt - a.createdAt; })[0] || null; }
  function byId(id) { return id ? state.menus.filter(function (m) { return m.menuId === id; })[0] : cur(); }
  var NAMES = { 'Umockhua000000000000000000000000': '林阿華（阿華）' };
  function pub(m) {
    return m && {
      payOwner: m.createdBy || me.userId, payOwnerName: NAMES[m.createdBy] || (me.realName ? me.realName + '（' + me.name + '）' : me.name), menuId: m.menuId, store: m.store, phone: m.phone, cutoff: m.cutoff, cutoffText: formatTime_(m.cutoff), status: m.status, open: menuIsOpen_(m, Date.now()), items: m.items, note: m.note, storeNotes: m.storeNotes || '', groupId: m.groupId || '' };
  }
  function mine(m) {
    var o = m && state.orders.filter(function (o) { return o.menuId === m.menuId && o.userId === me.userId; })[0];
    if (!o) return null;
    var b = payBalance_(o);
    return { lines: o.lines, amount: o.amount, updatedAt: o.updatedAt, paid: payStatusOf_(o) === 'confirmed', claimedAt: o.claimedAt || 0, confirmedAt: o.confirmedAt || 0,
      payStatus: payStatusOf_(o), paidAmount: b.paidAmount, due: b.due, refund: b.refund };
  }
  // 跟後端一樣：lazyPayImages 時不帶圖片，只給 hasImage、updatedAt
  function payList(d) {
    // 看得到：自己的，和自己有點餐的菜單的發布者的
    var owners = {}; owners[me.userId] = true;
    state.menus.forEach(function (m) { if (mine(m)) owners[m.createdBy || me.userId] = true; });
    var list = state.pays.filter(function (p) { return owners[p.ownerId]; });
    if (!(d && d.lazyPayImages)) return list;
    return list.map(function (p) { return { ownerId: p.ownerId, payId: p.payId, label: p.label, note: p.note, hasImage: !!p.image, linePay: !!p.linePay, linePayName: p.linePayName || '', updatedAt: p.updatedAt }; });
  }
  // 品項照片：假圖片用 SVG 色塊＋字
  function fakePhoto(bg, emoji) {
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"><rect width="480" height="360" fill="' + bg + '"/><text x="240" y="220" font-size="150" text-anchor="middle">' + emoji + '</text></svg>');
  }
  function pkey(s) { return String(s || '').replace(/\s+/g, '').toLowerCase(); }
  state.photos = [
    { id: 'ph1', store: pkey('好味便當'), item: pkey('招牌雞腿飯'), v: now - 5000, by: 'Umockhua000000000000000000000000', byName: '林阿華（阿華）', image: fakePhoto('#FED7AA', '🍗') },
    { id: 'ph2', store: pkey('好味便當'), item: pkey('排骨飯'), v: now - 4000, by: me.userId, byName: '小林', image: fakePhoto('#FDE68A', '🍖') }
  ];
  function photoList() { return state.photos.map(function (p) { return { id: p.id, store: p.store, item: p.item, v: p.v, by: p.by, byName: p.byName }; }); }
  /** 跟後端一樣：自己發布的、開放中優先的那份 */
  function firstSum() {
    var own = state.menus.filter(function (m) { return (m.createdBy || me.userId) === me.userId; }).sort(function (a, b) { return b.createdAt - a.createdAt; });
    var m = own.filter(function (x) { return menuIsOpen_(x, Date.now()); })[0] || own[0];
    return m ? handlers.getSummary({ menuId: m.menuId }) : undefined;
  }
  function debts() {
    var d = computeDebts_(state.menus.filter(function (m) { return (m.createdBy || me.userId) === me.userId; }), state.orders.filter(function (o) { return o.userId !== me.userId; }), Date.now());
    d.days = 60; return d;
  }
  var handlers = {
    listDebts: function () { return { debts: debts() }; },
    setPaidAll: function (d) {
      var list = d.items.map(function (x) {
        var o = state.orders.filter(function (y) { return y.menuId === x.menuId && y.userId === d.userId; })[0];
        if (!o || o.amount !== x.amount) throw new Error('「' + byId(x.menuId).store + '」的訂單剛剛改過，全部都還沒確認。已重新整理，請再看一次');
        return o;
      });
      list.forEach(function (o) { o.paid = true; o.confirmedAt = Date.now(); o.paidAmount = o.amount; });
      return { debts: debts() };
    },
    getItemPhotos: function (d) {
      var ids = d.ids || [];
      return { photos: state.photos.filter(function (p) { return ids.indexOf(p.id) >= 0; }).map(function (p) { return { id: p.id, v: p.v, image: p.image }; }) };
    },
    saveItemPhoto: function (d) {
      var store = d.menuId ? byId(d.menuId).store : d.store;
      var sk = pkey(store), ik = pkey(d.item), cur = state.photos.filter(function (p) { return p.store === sk && p.item === ik; })[0];
      if (cur) { cur.image = d.imageData; cur.v = Date.now(); cur.by = me.userId; cur.byName = '小林'; }
      else state.photos.push({ id: 'ph' + Date.now().toString(36), store: sk, item: ik, v: Date.now(), by: me.userId, byName: '小林', image: d.imageData });
      return { itemPhotos: photoList() };
    },
    deleteItemPhoto: function (d) {
      state.photos = state.photos.filter(function (p) { return p.id !== d.photoId; });
      return { itemPhotos: photoList() };
    },
    me: function () { return { user: me, isAdmin: true, isOwner: true }; },
    getMenu: function (d) {
      var list = activeMenus_(state.menus, Date.now(), d && d.menuId).map(function (m) { return { menu: pub(m), myOrder: mine(m) }; });
      return { user: me, isAdmin: true, isOwner: true, now: Date.now(), menus: list, menu: list[0] ? list[0].menu : null, myOrder: list[0] ? list[0].myOrder : null };
    },
    bootstrap: function (d) {
      var r = handlers.getMenu(d);
      r.payMethods = payList(d);
      r.admin = { menus: handlers.listMenus().menus, stores: handlers.listStores().stores, groups: state.groups, sum: firstSum() };
      r.itemPhotos = photoList();
      return r;
    },
    saveOrder: function (d) {
      var m = byId(d.menuId);
      if (!menuIsOpen_(m, Date.now())) throw new Error('已經截止囉，不能再修改。');
      var r = sanitizeLines_(d.lines, m.items);
      var old = state.orders.filter(function (o) { return o.menuId === m.menuId && o.userId === me.userId; })[0];
      // 跟後端一樣：已確認收到的錢保留（加點補差額）；付過錢的人取消，留一筆 $0 的訂單等退款
      var pay = carryPayment_(old, r.amount);
      state.orders = state.orders.filter(function (o) { return !(o.menuId === m.menuId && o.userId === me.userId); });
      if (d.realName) me.realName = cleanText_(d.realName, 20);
      if (r.lines.length || pay.paidAmount) state.orders.push({ menuId: m.menuId, userId: me.userId, name: me.realName ? me.realName + '（' + me.name + '）' : me.name, lines: r.lines, amount: r.amount,
        paid: pay.paid, claimedAt: pay.claimedAt, confirmedAt: pay.confirmedAt, paidAmount: pay.paidAmount || '', updatedAt: Date.now() });
      return { myOrder: mine(m) };
    },
    setRealName: function (d) {
      var rn = cleanText_(d.realName, 20);
      if (!rn) throw new Error('請填本名');
      me.realName = rn;
      state.orders.forEach(function (o) { if (o.userId === me.userId) o.name = rn + '（小林）'; });
      return { realName: rn };
    },
    cancelOrder: function (d) { return handlers.saveOrder({ menuId: d.menuId, lines: [] }); },
    // 我的點餐紀錄：這個分頁裡點的，加上幾筆假的舊紀錄
    myHistory: function () {
      var list = state.orders.filter(function (o) { return o.userId === me.userId; }).map(function (o) {
        var m = byId(o.menuId), b = payBalance_(o);
        return { menuId: o.menuId, store: m.store, at: m.cutoff, dateText: formatDate_(m.cutoff), items: o.lines.map(function (l) { return lineLabel_(l) + ' ×' + l.qty; }),
          amount: o.amount, payStatus: payStatusOf_(o), paidAmount: b.paidAmount, due: b.due, refund: b.refund, open: menuIsOpen_(m, Date.now()) };
      });
      [[1, '阿嬤的家常麵館', ['炸醬麵（大） ×1', '燙青菜 ×1'], 120, 'confirmed', 0], [3, '好味便當', ['排骨飯 ×1'], 100, 'claimed', 100], [6, '茶湯會', ['珍珠奶茶 微糖（3分） 少冰 ×1'], 55, 'confirmed', 0],
        [9, '好味便當', ['控肉飯 ×1', '貢丸湯 ×1'], 125, 'unpaid', 125]].forEach(function (x) {
        var at = now - x[0] * 86400e3;
        list.push({ menuId: 'old' + x[0], store: x[1], at: at, dateText: formatDate_(at), items: x[2], amount: x[3], payStatus: x[4], paidAmount: x[4] === 'confirmed' ? x[3] : 0, due: x[5], refund: 0, open: false });
      });
      list.sort(function (a, b) { return b.at - a.at; });
      var p = new Date(now + 8 * 3600e3), month = { count: 0, amount: 0, label: (p.getUTCMonth() + 1) + ' 月' };
      list.forEach(function (o) { var q = new Date(o.at + 8 * 3600e3); if (o.items.length && q.getUTCMonth() === p.getUTCMonth() && q.getUTCFullYear() === p.getUTCFullYear()) { month.count++; month.amount += o.amount; } });
      return { days: 60, month: month, unpaid: list.reduce(function (s, o) { return s + o.due; }, 0), orders: list };
    },
    extractMenu: function () {
      return { result: { store: '阿嬤的家常麵館', phone: '02-2567-8901', notes: '湯餃可改乾拌\n週日公休', items: normalizeItems_([
        { name: '炸醬麵', price: 70, category: '麵類', options: [{ name: '大', add: 15 }] },
        { name: '酸辣湯餃', price: 85, category: '水餃' },
        { name: '韭菜水餃（10顆）', price: 70, category: '水餃' },
        { name: '燙青菜', price: 35, category: '小菜' },
        { name: '滷蛋', price: null, category: '小菜' }
      ]) } };
    },
    publishMenu: function (d) {
      var items = normalizeItems_(d.items);
      if (!items.length) throw new Error('菜單至少要有一個品項');
      if (!cleanText_(d.store)) throw new Error('請填店名');
      var cutoff = parseCutoff_(d.cutoff);
      if (cutoff <= Date.now()) throw new Error('截止時間要晚於現在');
      var m = { menuId: 'm' + Date.now().toString(36), createdAt: Date.now(), store: cleanText_(d.store, 40), phone: cleanText_(d.phone, 30), cutoff: cutoff, status: 'open', items: items, note: cleanText_(d.note, 100), storeNotes: cleanNotes_(d.storeNotes, 300), groupId: d.groupId ? String(d.groupId) : '' };
      state.menus.push(m);
      return { menu: pub(m), push: d.pushGroupId ? { ok: true } : null, liffUrl: 'https://liff.line.me/MOCK' };
    },
    pushMenu: function () { return { push: { ok: true } }; },
    closeMenu: function (d) { var m = byId(d.menuId); m.status = 'closed'; return handlers.getSummary(d); },
    reopenMenu: function (d) {
      var m = byId(d.menuId); var c = d.cutoff ? parseCutoff_(d.cutoff) : m.cutoff;
      if (c <= Date.now()) throw new Error('重新開放時，請設定一個晚於現在的截止時間');
      m.cutoff = c; m.status = 'open'; return handlers.getSummary(d);
    },
    getSummary: function (d) {
      var m = byId(d.menuId); if (!m) return { menu: null };
      var s = computeSummary_(m.items, state.orders.filter(function (o) { return o.menuId === m.menuId; }));
      return { menu: pub(m), summary: s, callText: buildCallText_(m, s) };
    },
    setPaid: function (d) {
      var o = state.orders.filter(function (x) { return x.menuId === d.menuId && x.userId === d.userId; })[0];
      if (!o) throw new Error('找不到這個人的訂單');
      if (d.amount !== undefined && Number(d.amount) !== o.amount) throw new Error('這筆訂單剛剛改過（現在是 $' + o.amount + '），已重新整理，請再確認一次');
      if (d.paid && !o.lines.length) { state.orders.splice(state.orders.indexOf(o), 1); return { removed: true }; }
      o.paid = !!d.paid; o.confirmedAt = d.paid ? Date.now() : 0; o.paidAmount = d.paid ? o.amount : '';
      return {};
    },
    getPayInfo: function (d) { return { methods: payList(d) }; },
    getPayImages: function (d) {
      var ids = (d && d.ids) || [];
      return { images: state.pays.filter(function (p) { return ids.indexOf(p.payId) >= 0 && p.image; })
        .map(function (p) { return { payId: p.payId, updatedAt: p.updatedAt, image: p.image }; }) };
    },
    savePayMethod: function (d) {
      var label = cleanText_(d.label, 20);
      if (!label) throw new Error('請填收款方式的名稱，例如「LINE Pay」');
      var t = d.payId ? state.pays.filter(function (x) { return x.payId === d.payId; })[0] : null;
      var image = d.imageData || (t && !d.removeImage ? t.image : '');
      var lp = d.linePay !== undefined ? !!d.linePay : !!(t && t.linePay);
      var lpName = d.linePay !== undefined ? (lp ? cleanText_(d.linePayName, 30) : '') : ((t && t.linePayName) || '');
      if (!image && !cleanText_(d.note) && !lp) throw new Error('請至少上傳一張收款圖片、填寫備註（例如銀行帳號），或打開 LINE Pay 轉帳按鈕');
      if (t) { t.label = label; t.note = d.note || ''; t.image = image; t.linePay = lp; t.linePayName = lpName; t.updatedAt = Date.now(); }
      else state.pays.push({ payId: 'p' + Date.now().toString(36), label: label, note: d.note || '', image: image, linePay: lp, linePayName: lpName, createdAt: Date.now(), updatedAt: Date.now(), ownerId: me.userId });
      return { methods: state.pays.filter(function (p) { return p.ownerId === me.userId; }), mine: true };
    },
    deletePayMethod: function (d) {
      state.pays = state.pays.filter(function (x) { return !(x.payId === d.payId && x.ownerId === me.userId); });
      return { methods: state.pays.filter(function (p) { return p.ownerId === me.userId; }), mine: true };
    },
    adminData: function (d) {
      return { menus: handlers.listMenus().menus, stores: handlers.listStores().stores, groups: state.groups, payMethods: payList(d), itemPhotos: photoList(), sum: firstSum() };
    },
    updateMenu: function (d) {
      var m = byId(d.menuId);
      if (!m) throw new Error('找不到菜單');
      if (menuIsOpen_(m, Date.now())) throw new Error('這份菜單還在開放點餐，不能在這裡修改');
      var items = normalizeItems_(d.items);
      if (!items.length) throw new Error('菜單至少要有一個品項');
      m.store = cleanText_(d.store, 40); m.phone = cleanText_(d.phone, 30); m.storeNotes = cleanNotes_(d.storeNotes, 300); m.items = items;
      var r = handlers.listMenus(); r.menuId = m.menuId; return r;
    },
    listAdmins: function () {
      var taken = {}; taken[me.userId] = true;
      state.admins.forEach(function (a) { taken[a.userId] = true; });
      var seen = {}, cands = [];
      state.orders.slice().reverse().forEach(function (o) {
        if (taken[o.userId] || seen[o.userId]) return;
        seen[o.userId] = true; cands.push({ userId: o.userId, name: o.name });
      });
      return { admins: [{ userId: me.userId, name: me.realName ? me.realName + '（' + me.name + '）' : me.name, owner: true }].concat(state.admins.map(function (a) {
        return { userId: a.userId, name: a.name, owner: false, addedAt: a.addedAt };
      })), candidates: cands };
    },
    addAdmin: function (d) {
      var id = String(d.userId || '');
      if (!/^U[0-9a-zA-Z]{32}$/.test(id) && !/^U\d$/.test(id)) throw new Error('ID 格式不對：要是 U 開頭、後面 32 個英數字（在點餐頁最下面「我的 ID」複製）');
      if (id === me.userId) throw new Error('他已經是主管理員了');
      if (state.admins.some(function (a) { return a.userId === id; })) throw new Error('他已經是管理員了');
      var o = state.orders.filter(function (x) { return x.userId === id; })[0];
      state.admins.push({ userId: id, name: d.name || (o && o.name) || '（還沒點過餐）', addedAt: Date.now() });
      return handlers.listAdmins();
    },
    removeAdmin: function (d) {
      if (d.userId === me.userId) throw new Error('主管理員不能在這裡移除（要改 Apps Script 的 ADMIN_USER_IDS）');
      state.admins = state.admins.filter(function (a) { return a.userId !== d.userId; });
      return handlers.listAdmins();
    },
    claimPaid: function (d) {
      var o = state.orders.filter(function (x) { return x.menuId === d.menuId && x.userId === me.userId; })[0];
      if (!o) throw new Error('你在這份菜單還沒有訂單');
      if (d.claimed === false) { if (payStatusOf_(o) === 'confirmed') throw new Error('管理員已經確認收款了，不能取消。'); o.claimedAt = 0; }
      else if (payStatusOf_(o) === 'unpaid') o.claimedAt = Date.now();
      return { myOrder: mine(byId(d.menuId)) };
    },
    listMenus: function () {
      return { menus: state.menus.slice().sort(function (a, b) { return b.createdAt - a.createdAt; }).map(function (m) {
        var p = pub(m);
        return { menuId: m.menuId, store: m.store, cutoff: m.cutoff, cutoffText: formatTime_(m.cutoff), open: menuIsOpen_(m, Date.now()), hidden: !!m.hidden, groupId: m.groupId || '', payOwner: p.payOwner, payOwnerName: p.payOwnerName };
      }) };
    },
    hideMenu: function (d) {
      state.menus.forEach(function (m) { if (m.menuId === d.menuId) m.hidden = d.hidden !== false; });
      return handlers.listMenus();
    },
    listGroups: function () { return { groups: state.groups }; },
    listStores: function () {
      return { stores: state.stores.slice().sort(function (a, b) { return b.updatedAt - a.updatedAt; }).map(pubStore) };
    },
    saveStore: function (d) {
      var name = cleanText_(d.name, 40);
      if (!name) throw new Error('請填店名');
      var items = normalizeItems_(d.items);
      if (!items.length) throw new Error('店家至少要有一個品項');
      var eq = function (a, b) { return cleanText_(a).toLowerCase() === cleanText_(b).toLowerCase(); };
      var target = d.storeId ? state.stores.filter(function (x) { return x.storeId === d.storeId; })[0] : state.stores.filter(function (x) { return eq(x.name, name); })[0];
      if (d.storeId && !target) throw new Error('找不到這個店家，可能已被刪除');
      if (target && d.mode === 'merge') {
        var merged = target.items.slice();
        items.forEach(function (n) {
          var idx = -1; merged.forEach(function (o, i) { if (eq(o.name, n.name)) idx = i; });
          if (idx >= 0) merged[idx] = { name: n.name, price: n.price, category: n.category || merged[idx].category, options: n.options, isDrink: n.isDrink, isAddon: n.isAddon }; else merged.push(n);
        });
        items = normalizeItems_(merged);
      }
      if (target) {
        target.name = name; if (d.phone || !d.keepPhoneIfEmpty) target.phone = cleanText_(d.phone, 30);
        target.items = items; target.updatedAt = Date.now();
        if (d.notes !== undefined) target.notes = cleanNotes_(d.notes, 300);
        return { store: pubStore(target), created: false, stores: handlers.listStores().stores };
      }
      var st = { storeId: 's' + Date.now().toString(36), name: name, phone: cleanText_(d.phone, 30), notes: cleanNotes_(d.notes, 300), items: items, createdAt: Date.now(), updatedAt: Date.now() };
      state.stores.push(st);
      return { store: pubStore(st), created: true, stores: handlers.listStores().stores };
    },
    deleteStore: function (d) {
      state.stores = state.stores.filter(function (x) { return x.storeId !== d.storeId; });
      return {};
    }
  };
  window.MockApi = {
    state: state,
    me: me,
    call: function (action, data) {
      return new Promise(function (resolve, reject) {
        setTimeout(function () {
          try {
            var h = handlers[action];
            if (!h) throw new Error('未知的動作：' + action);
            var r = h(JSON.parse(JSON.stringify(data || {})));
            r.ok = true;
            // 假的計時（跟後端管理員回應一樣的格式），「速度紀錄」才看得到東西
            r._t = { total: 900 + Math.round(Math.random() * 600), steps: [['登入', 3], ['讀 Menus', 120 + Math.round(Math.random() * 80)], ['讀 Orders', 200 + Math.round(Math.random() * 150)]] };
            resolve(JSON.parse(JSON.stringify(r)));
          } catch (e) { reject(e); }
        }, action === 'extractMenu' ? (window.__mockExtractDelay || 900) : (window.__mockDelay || (/[?&]slow=1/.test(location.search) ? 1500 : 60)));
      });
    }
  };
})();
