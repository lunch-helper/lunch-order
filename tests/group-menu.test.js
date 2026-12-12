const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '小林' }, tokA: { userId: 'Ua', displayName: '小美' }, tokB: { userId: 'Ub', displayName: '阿明' } };
// 群組成員：公司群 Gwork 有小美；家庭群 Ghome 有阿明
const MEMBERS = { Gwork: ['Ua'], Ghome: ['Ub'] };
const future = () => new Date(Date.now() + 8 * 3600e3 + 60 * 60000).toISOString().slice(0, 16);

function setup() {
  let memberCalls = 0;
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'bot', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'k' },
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      let m = url.match(/\/v2\/bot\/group\/(\w+)\/member\/(\w+)$/);
      if (m) { memberCalls++; return (MEMBERS[m[1]] || []).includes(m[2]) ? [200, { userId: m[2] }] : [404, { message: 'Not found' }]; }
      m = url.match(/\/v2\/bot\/group\/(\w+)\/summary$/);
      if (m) return [200, { groupName: m[1] === 'Gwork' ? '公司午餐群' : '家庭群' }];
      if (url.includes('/v2/bot/message/')) return [200, {}];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const api = (token, action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: token }, data || {})) }, parameter: {} }).content);
  const hook = (source, text) => {
    gas.fetchLog.length = 0;
    ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source, message: { type: 'text', text } }] }) }, parameter: { key: 'k' } });
    const reply = gas.fetchLog.filter(f => f.url.endsWith('/message/reply'))[0];
    return reply ? JSON.stringify(reply.payload.messages) : '';
  };
  return { gas, api, hook, memberCalls: () => memberCalls };
}

function publishBoth(t) {
  // 機器人待過兩個群組（有人說過話就會記下來）
  t.hook({ type: 'group', groupId: 'Gwork', userId: 'Ua' }, '早安');
  t.hook({ type: 'group', groupId: 'Ghome', userId: 'Ub' }, '早安');
  const items = [{ name: '便當', price: 100 }];
  const work = t.api('tokAdmin', 'publishMenu', { store: '公司便當', cutoff: future(), items, groupId: 'Gwork' });
  const home = t.api('tokAdmin', 'publishMenu', { store: '家裡火鍋', cutoff: future(), items, groupId: 'Ghome' });
  const all = t.api('tokAdmin', 'publishMenu', { store: '大家的飲料', cutoff: future(), items });
  assert.ok(work.ok && home.ok && all.ok, work.error || home.error || all.error);
  return { work: work.menu, home: home.menu, all: all.menu };
}
const stores = r => r.menus.map(x => x.menu.store).sort();

test('群組菜單：成員只看到自己群組的＋不分群組的，管理員看全部', () => {
  const t = setup();
  const m = publishBoth(t);
  assert.strictEqual(m.work.groupId, 'Gwork');
  assert.deepStrictEqual(stores(t.api('tokA', 'getMenu')), ['公司便當', '大家的飲料']);
  assert.deepStrictEqual(stores(t.api('tokB', 'getMenu')), ['大家的飲料', '家裡火鍋']);
  assert.deepStrictEqual(stores(t.api('tokAdmin', 'getMenu')), ['公司便當', '大家的飲料', '家裡火鍋']);
  // 查過一次就記住，不會每次都問 LINE
  const n = t.memberCalls();
  t.api('tokA', 'getMenu');
  assert.strictEqual(t.memberCalls(), n);
});

test('群組菜單：拿到別的群組的連結 → 不列出、回 denied；不能點餐、不能按我付了', () => {
  const t = setup();
  const m = publishBoth(t);
  const r = t.api('tokB', 'getMenu', { menuId: m.work.menuId });
  assert.ok(!r.menus.some(x => x.menu.menuId === m.work.menuId));
  assert.deepStrictEqual(r.denied, { store: '公司便當', groupName: '公司午餐群' });
  const s = t.api('tokB', 'saveOrder', { menuId: m.work.menuId, lines: [{ itemId: m.work.items[0].id, qty: 1 }] });
  assert.strictEqual(s.ok, false);
  assert.match(s.error, /只限「公司午餐群」的成員/);
  assert.strictEqual(t.api('tokB', 'claimPaid', { menuId: m.work.menuId }).ok, false);
  // 成員可以點
  assert.ok(t.api('tokA', 'saveOrder', { menuId: m.work.menuId, lines: [{ itemId: m.work.items[0].id, qty: 1 }] }).ok);
  // 不分群組的菜單誰都能點
  assert.ok(t.api('tokB', 'saveOrder', { menuId: m.all.menuId, lines: [{ itemId: m.all.items[0].id, qty: 1 }] }).ok);
});

test('群組菜單：收款資訊只給看得到菜單、而且點過餐的人', () => {
  const t = setup();
  const m = publishBoth(t);
  t.api('tokAdmin', 'savePayMethod', { label: '銀行', note: '808-123' });
  t.api('tokA', 'saveOrder', { menuId: m.work.menuId, lines: [{ itemId: m.work.items[0].id, qty: 1 }] });
  assert.strictEqual(t.api('tokA', 'getPayInfo', { menuId: m.work.menuId }).methods.length, 1);
  assert.strictEqual(t.api('tokB', 'getPayInfo', { menuId: m.work.menuId }).methods.length, 0);
});

test('群組菜單：今日菜單在哪個群組問就回哪個群組的；1 對 1 回他所在群組的；外人沒有', () => {
  const t = setup();
  publishBoth(t);
  let r = t.hook({ type: 'group', groupId: 'Gwork', userId: 'Ua' }, '今日菜單');
  assert.ok(r.includes('公司便當') && r.includes('大家的飲料') && !r.includes('家裡火鍋'), r);
  r = t.hook({ type: 'group', groupId: 'Ghome', userId: 'Ub' }, '今日菜單');
  assert.ok(r.includes('家裡火鍋') && !r.includes('公司便當'), r);
  r = t.hook({ type: 'user', userId: 'Ub' }, '今日菜單');
  assert.ok(r.includes('家裡火鍋') && !r.includes('公司便當'), r);
  r = t.hook({ type: 'group', groupId: 'Gwork', userId: 'Uadmin' }, '統計');
  assert.ok(r.includes('公司便當') && !r.includes('家裡火鍋'), '在公司群打統計，不能貼出家裡的菜單');
});

test('群組菜單：1 對 1 聊天的外人，只有不分群組的菜單；都沒有就說沒有可以點的', () => {
  const t = setup();
  t.hook({ type: 'group', groupId: 'Gwork', userId: 'Ua' }, '早安');
  t.api('tokAdmin', 'publishMenu', { store: '公司便當', cutoff: future(), items: [{ name: '便當', price: 100 }], groupId: 'Gwork' });
  const r = t.hook({ type: 'user', userId: 'Ustranger' }, '今日菜單');
  assert.ok(r.includes('目前沒有你可以點的菜單') && !r.includes('公司便當'), r);
});

test('群組菜單：只能選機器人待過的群組；推播一律推到菜單的群組', () => {
  const t = setup();
  t.hook({ type: 'group', groupId: 'Gwork', userId: 'Ua' }, '早安');
  const bad = t.api('tokAdmin', 'publishMenu', { store: 'X', cutoff: future(), items: [{ name: 'a', price: 1 }], groupId: 'Gnope' });
  assert.strictEqual(bad.ok, false);
  t.gas.fetchLog.length = 0;
  const ok = t.api('tokAdmin', 'publishMenu', { store: 'Y', cutoff: future(), items: [{ name: 'a', price: 1 }], groupId: 'Gwork', pushGroupId: 'Ghome' });
  assert.ok(ok.ok, ok.error);
  const push = t.gas.fetchLog.filter(f => f.url.endsWith('/message/push'))[0];
  assert.strictEqual(push.payload.to, 'Gwork');
});
