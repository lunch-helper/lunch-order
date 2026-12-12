const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const USERS = {
  tokAdmin: { userId: 'Uadmin', displayName: '小林' },
  tokA: { userId: 'Ua', displayName: '小美' },
  tokB: { userId: 'Ub', displayName: '阿明' },
  tokOther: { userId: 'Ux', displayName: '別的app' }
};
let pushStatus = 200;

function setup() {
  const gas = makeGas({
    props: {
      LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'botToken', GEMINI_API_KEY: 'gkey',
      ADMIN_USER_IDS: 'Uadmin, Uother', WEBHOOK_KEY: 'secretkey', GEMINI_MODEL: 'gemini-flash-latest'
    },
    fetchHandler(url, opts) {
      let m;
      if ((m = url.match(/oauth2\/v2\.1\/verify\?access_token=(.+)$/))) {
        const t = decodeURIComponent(m[1]);
        if (!USERS[t]) return [400, { error: 'invalid_request' }];
        return [200, { client_id: t === 'tokOther' ? '999' : LOGIN_CH, expires_in: 3600, scope: 'profile openid' }];
      }
      if (url.endsWith('/v2/profile')) {
        const u = USERS[opts.headers.Authorization.replace('Bearer ', '')];
        return u ? [200, u] : [401, {}];
      }
      if (url.endsWith('/message/reply')) return [200, {}];
      if (url.endsWith('/message/push')) return [pushStatus, {}];
      if (url.includes('/v2/bot/group/')) return [200, { groupName: '資訊部午餐群' }];
      if (url.includes('generativelanguage.googleapis.com')) {
        assert.strictEqual(opts.headers['x-goog-api-key'], 'gkey');
        const p = JSON.parse(opts.payload);
        assert.ok(p.contents[0].parts[1].inline_data.data);
        return [200, { candidates: [{ content: { parts: [{ text: '{"store":"阿嬤麵館","phone":"","items":[{"name":"炸醬麵","price":70,"category":"麵","options":[{"name":"大","add":15}]},{"name":"滷蛋","price":null}]}' }] } }] }];
      }
      throw new Error('unexpected fetch ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const call = (body, query) => {
    const out = ctx.doPost({ postData: { contents: JSON.stringify(body) }, parameter: query || {} });
    if (Array.isArray(body.events)) { assert.strictEqual(out, undefined, 'webhook 不回傳內容（避免 302）'); return; }
    return JSON.parse(out.content);
  };
  const api = (token, action, data) => call(Object.assign({ action, accessToken: token }, data || {}));
  return { gas, ctx, call, api };
}

const future = (min) => {
  const d = new Date(Date.now() + 8 * 3600e3 + min * 60000);
  return d.toISOString().slice(0, 16);
};

test('身分驗證：access token 透過 LINE verify 驗證，擋掉假 token 和別的 channel', () => {
  const { api, gas } = setup();
  assert.deepStrictEqual(api('tokAdmin', 'me').isAdmin, true);
  assert.strictEqual(api('tokAdmin', 'me').user.userId, 'Uadmin');
  assert.strictEqual(api('tokA', 'me').isAdmin, false);
  assert.strictEqual(api('nope', 'me').ok, false);
  assert.match(api('tokOther', 'me').error, /登入來源不對/);
  assert.strictEqual(api(undefined, 'me').ok, false);
  // 第二次用快取，不再打 LINE
  const n = gas.fetchLog.length; api('tokA', 'me'); assert.strictEqual(gas.fetchLog.length, n);
});

test('一般人不能用管理功能', () => {
  const { api } = setup();
  for (const a of ['publishMenu', 'getSummary', 'setPaid', 'closeMenu', 'extractMenu', 'listGroups']) {
    assert.match(api('tokA', a).error, /只有管理員/, a);
  }
});

test('完整流程：發布 → 點餐 → 修改 → 統計 → 付款 → 結單', () => {
  const { api, gas } = setup();
  assert.strictEqual(api('tokA', 'getMenu').menu, null);
  assert.match(api('tokAdmin', 'publishMenu', { store: '好味', cutoff: future(-5), items: [{ name: 'A', price: 1 }] }).error, /晚於現在/);
  assert.match(api('tokAdmin', 'publishMenu', { store: '好味', cutoff: future(60), items: [] }).error, /至少/);
  const pub = api('tokAdmin', 'publishMenu', {
    store: '好味便當', phone: '02-1234', cutoff: future(60),
    items: [{ name: '雞腿飯', price: 110, options: [{ name: '大', add: 10 }] }, { name: '排骨飯', price: 100 }]
  });
  assert.ok(pub.ok, pub.error);
  assert.strictEqual(pub.push, null, '沒選群組就不推播');
  const menuId = pub.menu.menuId;
  assert.strictEqual(pub.menu.open, true);

  const g = api('tokA', 'getMenu');
  assert.strictEqual(g.menu.items.length, 2);
  assert.strictEqual(g.myOrder, null);

  // 前端亂傳價格也沒用
  let r = api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 2, note: '不要香菜', unitPrice: 1, subtotal: 1 }] });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.myOrder.amount, 220);
  r = api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i1', qty: 1, note: '不要香菜' }, { itemId: 'i1', option: '大', qty: 1 }] });
  assert.strictEqual(r.myOrder.amount, 230);
  assert.strictEqual(gas.sheets.Orders.data.length, 2, '修改是更新同一列，不是新增');
  api('tokB', 'saveOrder', { menuId, lines: [{ itemId: 'i2', qty: 1, note: '少飯' }] });
  assert.strictEqual(api('tokA', 'getMenu').myOrder.amount, 230);
  assert.strictEqual(api('tokB', 'getMenu').myOrder.lines[0].name, '排骨飯');

  let s = api('tokAdmin', 'getSummary', { menuId });
  assert.strictEqual(s.summary.grandTotal, 330);
  assert.strictEqual(s.summary.personCount, 2);
  assert.match(s.callText, /雞腿飯 ×1（不要香菜 ×1）/);
  assert.match(s.callText, /排骨飯 ×1（少飯 ×1）/);

  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ub', paid: true }).ok);
  s = api('tokAdmin', 'getSummary', { menuId });
  assert.strictEqual(s.summary.paidTotal, 100);
  assert.strictEqual(api('tokB', 'getMenu').myOrder.paid, true);
  // 付款狀態：金額沒變就保留；金額變了就改回未付（之前確認的金額已經不對）
  api('tokB', 'saveOrder', { menuId, lines: [{ itemId: 'i2', qty: 1, note: '少飯' }] });
  assert.strictEqual(api('tokB', 'getMenu').myOrder.paid, true, '金額沒變，已確認狀態保留');
  api('tokB', 'saveOrder', { menuId, lines: [{ itemId: 'i2', qty: 2 }] });
  let mo = api('tokB', 'getMenu').myOrder;
  assert.strictEqual(mo.paid, false, '加點後還沒付清');
  assert.strictEqual(mo.paidAmount, 100, '之前確認收到的錢保留');
  assert.strictEqual(mo.due, 100, '只要補差額');

  // 取消：已經付過錢 → 留一筆 $0 的訂單，顯示要退款；管理員按「已退款」才刪掉
  assert.ok(api('tokB', 'cancelOrder', { menuId }).ok);
  mo = api('tokB', 'getMenu').myOrder;
  assert.deepStrictEqual([mo.lines.length, mo.amount, mo.refund], [0, 0, 100]);
  s = api('tokAdmin', 'getSummary', { menuId }).summary;
  assert.strictEqual(s.personCount, 1, '取消的人不算點餐人數');
  assert.strictEqual(s.refundTotal, 100);
  assert.ok(api('tokAdmin', 'setPaid', { menuId, userId: 'Ub', paid: true }).removed);
  assert.strictEqual(api('tokB', 'getMenu').myOrder, null);
  assert.strictEqual(api('tokAdmin', 'getSummary', { menuId }).summary.refundTotal, 0);

  // 結單後不能改
  assert.strictEqual(api('tokAdmin', 'closeMenu', { menuId }).menu.open, false);
  assert.match(api('tokA', 'saveOrder', { menuId, lines: [] }).error, /截止/);
  assert.match(api('tokAdmin', 'reopenMenu', { menuId, cutoff: future(-1) }).error, /晚於現在/);
  assert.strictEqual(api('tokAdmin', 'getSummary', { menuId }).menu.status, 'closed', '失敗時狀態不變');
  assert.strictEqual(api('tokAdmin', 'reopenMenu', { menuId, cutoff: future(30) }).menu.open, true);
  assert.ok(api('tokA', 'saveOrder', { menuId, lines: [{ itemId: 'i2', qty: 1 }] }).ok);
  assert.strictEqual(api('tokAdmin', 'listMenus').menus.length, 1);
});

test('AI 辨識菜單（Gemini 模擬）', () => {
  const { api, gas } = setup();
  const r = api('tokAdmin', 'extractMenu', { imageBase64: 'AAAA', mimeType: 'image/jpeg' });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.result.store, '阿嬤麵館');
  assert.deepStrictEqual(r.result.items.map(i => i.name), ['炸醬麵', '滷蛋']);
  assert.ok(gas.fetchLog.some(f => /models\/gemini-flash-latest:generateContent/.test(f.url)));
  assert.match(api('tokAdmin', 'extractMenu', {}).error, /沒有收到照片/);
});

test('Webhook：沒有正確 key 一律忽略', () => {
  const { call, gas } = setup();
  const ev = { destination: 'Ubot', events: [{ type: 'message', replyToken: 'rt', source: { type: 'user', userId: 'Ua' }, message: { type: 'text', text: '我的ID' } }] };
  call(ev, {});
  call(ev, { key: 'wrong' });
  assert.ok(!gas.fetchLog.some(f => f.url.endsWith('/reply')));
});

test('Webhook：我的ID、今日菜單、統計、加入群組、推播', () => {
  const { call, api, gas } = setup();
  const send = (text, src) => call({ events: [{ type: 'message', replyToken: 'rt', source: src, message: { type: 'text', text } }] }, { key: 'secretkey' });
  const lastReply = () => gas.fetchLog.filter(f => f.url.endsWith('/reply')).pop().payload;
  const grp = { type: 'group', groupId: 'Cgroup1', userId: 'Ua' };

  call({ events: [{ type: 'join', replyToken: 'rt', source: { type: 'group', groupId: 'Cgroup1' } }] }, { key: 'secretkey' });
  assert.match(lastReply().messages[0].text, /點餐小幫手/);

  send('我的 ID', grp);
  assert.match(lastReply().messages[0].text, /Ua[\s\S]*Cgroup1/);

  send('今日菜單', grp);
  assert.match(lastReply().messages[0].text, /還沒有發布/);

  const pub = api('tokAdmin', 'publishMenu', { store: '好味便當', cutoff: future(60), items: [{ name: '雞腿飯', price: 110 }], pushGroupId: 'Cgroup1' });
  assert.deepStrictEqual(pub.push, { ok: true });
  const push = gas.fetchLog.filter(f => f.url.endsWith('/push')).pop().payload;
  assert.strictEqual(push.to, 'Cgroup1');
  assert.strictEqual(push.messages[0].type, 'flex');
  assert.match(push.messages[0].contents.footer.contents[0].action.uri, /^https:\/\/liff\.line\.me\/2001234567-AbCdEf\?menu=m[0-9a-z]+$/);

  send('今日菜單', grp);
  assert.strictEqual(lastReply().messages[0].type, 'flex');

  api('tokA', 'saveOrder', { menuId: pub.menu.menuId, lines: [{ itemId: 'i1', qty: 1, note: '少飯' }] });
  send('統計', grp);
  assert.match(lastReply().messages[0].text, /只有管理員/);
  send('統計', { type: 'group', groupId: 'Cgroup1', userId: 'Uadmin' });
  assert.match(lastReply().messages[0].text, /雞腿飯 ×1（少飯 ×1）[\s\S]*小美 \$110/);

  const n = gas.fetchLog.filter(f => f.url.endsWith('/reply')).length;
  send('今天天氣真好', grp);
  assert.strictEqual(gas.fetchLog.filter(f => f.url.endsWith('/reply')).length, n, '閒聊不回應');

  const groups = api('tokAdmin', 'listGroups').groups;
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].name, '資訊部午餐群');

  pushStatus = 429;
  const p2 = api('tokAdmin', 'pushMenu', { menuId: pub.menu.menuId, groupId: 'Cgroup1' });
  assert.match(p2.push.error, /額度/);
  pushStatus = 200;
});

test('BOT_DESTINATION 設了之後，destination 不符就忽略', () => {
  const { call, gas } = setup();
  gas.props.BOT_DESTINATION = 'Ubot';
  call({ destination: 'Ufake', events: [{ type: 'message', replyToken: 'rt', source: { type: 'user', userId: 'Ua' }, message: { type: 'text', text: '我的ID' } }] }, { key: 'secretkey' });
  assert.ok(!gas.fetchLog.some(f => f.url.endsWith('/reply')));
  call({ destination: 'Ubot', events: [{ type: 'message', replyToken: 'rt', source: { type: 'user', userId: 'Ua' }, message: { type: 'text', text: '我的ID' } }] }, { key: 'secretkey' });
  assert.ok(gas.fetchLog.some(f => f.url.endsWith('/reply')));
});

test('doGet 健康檢查', () => {
  const { ctx } = setup();
  assert.strictEqual(JSON.parse(ctx.doGet({}).content).ok, true);
});
