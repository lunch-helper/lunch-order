const test = require('node:test');
const assert = require('node:assert');
const { makeGas } = require('./gas-mock');
const { loadBackend } = require('./load');

const LOGIN_CH = '2001234567';
const USERS = { tokAdmin: { userId: 'Uadmin', displayName: '小林' }, tokA: { userId: 'Ua', displayName: '小美' }, tokB: { userId: 'Ub', displayName: '阿明' } };
const MEMBERS = { Gwork: ['Ua'] };
const future = () => new Date(Date.now() + 8 * 3600e3 + 60 * 60000).toISOString().slice(0, 16);
const IMG = (c) => 'data:image/jpeg;base64,' + c.repeat(200);

function setup() {
  const gas = makeGas({
    props: { LIFF_ID: LOGIN_CH + '-AbCdEf', LINE_CHANNEL_ACCESS_TOKEN: 'bot', ADMIN_USER_IDS: 'Uadmin', WEBHOOK_KEY: 'k' },
    fetchHandler(url, opts) {
      if (url.includes('oauth2/v2.1/verify')) return [200, { client_id: LOGIN_CH, expires_in: 3600 }];
      if (url.endsWith('/v2/profile')) return [200, USERS[opts.headers.Authorization.replace('Bearer ', '')]];
      let m = url.match(/\/v2\/bot\/group\/(\w+)\/member\/(\w+)$/);
      if (m) return (MEMBERS[m[1]] || []).includes(m[2]) ? [200, { userId: m[2] }] : [404, { message: 'Not found' }];
      m = url.match(/\/v2\/bot\/group\/(\w+)\/summary$/);
      if (m) return [200, { groupName: '公司午餐群' }];
      if (url.includes('/v2/bot/message/')) return [200, {}];
      throw new Error('unexpected ' + url);
    }
  });
  const ctx = loadBackend(gas.globals);
  const api = (token, action, data) => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(Object.assign({ action, accessToken: token }, data || {})) }, parameter: {} }).content);
  const hook = (source, text) => ctx.doPost({ postData: { contents: JSON.stringify({ events: [{ type: 'message', replyToken: 'r', source, message: { type: 'text', text } }] }) }, parameter: { key: 'k' } });
  return { gas, api, hook, ctx };
}

test('品項照片：點餐的人上傳，同一家店的新菜單、常用店家都對得到；換、刪只限管理員和原上傳者', () => {
  const { api } = setup();
  const items = [{ name: '排骨 便當', price: 100 }, { name: '雞腿便當', price: 120 }];
  const m = api('tokAdmin', 'publishMenu', { store: '好味便當', cutoff: future(), items }).menu;
  // 小美幫排骨便當傳照片（品名空白不同也對得到）
  let r = api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '排骨便當', imageData: IMG('A') });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.itemPhotos.length, 1);
  const p = r.itemPhotos[0];
  assert.deepStrictEqual([p.store, p.item, p.by, p.byName], ['好味便當', '排骨便當', 'Ua', '小美']);
  // 開頁就拿得到清單；圖片另外拿
  const boot = api('tokB', 'bootstrap', {});
  assert.strictEqual(boot.itemPhotos[0].id, p.id);
  const imgs = api('tokB', 'getItemPhotos', { ids: [p.id, 'nope'] }).photos;
  assert.strictEqual(imgs.length, 1);
  assert.strictEqual(imgs[0].image, IMG('A'));
  // 阿明不能換小美的照片、也不能刪
  assert.match(api('tokB', 'saveItemPhoto', { menuId: m.menuId, item: '排骨便當', imageData: IMG('B') }).error, /已經有照片/);
  assert.match(api('tokB', 'deleteItemPhoto', { photoId: p.id }).error, /只有管理員或上傳的人/);
  // 小美自己可以換；版本變了
  r = api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '排骨便當', imageData: IMG('C') });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.itemPhotos.length, 1);
  assert.strictEqual(r.itemPhotos[0].id, p.id);
  // 管理員可以換別人的；在編輯店家時不用指定菜單
  r = api('tokAdmin', 'saveItemPhoto', { store: '好味便當', item: '排骨便當', imageData: IMG('D') });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.itemPhotos[0].by, 'Uadmin');
  // 一般人不能不指定菜單就傳
  assert.match(api('tokA', 'saveItemPhoto', { store: '好味便當', item: '雞腿便當', imageData: IMG('E') }).error, /從點餐頁/);
  // 這份菜單沒有的品項不行
  assert.match(api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '牛肉麵', imageData: IMG('E') }).error, /沒有這個品項/);
  // 管理員刪除
  r = api('tokAdmin', 'deleteItemPhoto', { photoId: p.id });
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.itemPhotos.length, 0);
});

test('品項照片：格式、大小、每日上限；別的群組的菜單不能傳', () => {
  const { api, hook } = setup();
  hook({ type: 'group', groupId: 'Gwork', userId: 'Ua' }, '早安');
  const items = Array.from({ length: 35 }, (_, i) => ({ name: '品項' + i, price: 10 }));
  const m = api('tokAdmin', 'publishMenu', { store: '公司便當', cutoff: future(), items, groupId: 'Gwork' }).menu;
  assert.match(api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '品項0', imageData: 'data:image/png;base64,AAAA' }).error, /格式不對/);
  assert.match(api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '品項0', imageData: 'data:image/jpeg;base64,' + 'A'.repeat(100000) }).error, /太大/);
  // 阿明不是公司群成員
  assert.match(api('tokB', 'saveItemPhoto', { menuId: m.menuId, item: '品項0', imageData: IMG('A') }).error, /只限/);
  for (let i = 0; i < 30; i++) assert.ok(api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '品項' + i, imageData: IMG('A') }).ok);
  assert.match(api('tokA', 'saveItemPhoto', { menuId: m.menuId, item: '品項30', imageData: IMG('A') }).error, /今天已經傳了 30 張/);
  // 管理員不受每日上限
  assert.ok(api('tokAdmin', 'saveItemPhoto', { menuId: m.menuId, item: '品項31', imageData: IMG('A') }).ok);
});
