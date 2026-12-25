// 簡易 Google Apps Script 服務模擬（只實作這個專案用到的部分）
const crypto = require('crypto');

// 跟真的試算表一樣：全是數字的字串會變成數字（開頭的 0 不見）；開頭有 ' 就當文字存（' 不會留下）
function cell(v) {
  if (typeof v !== 'string') return v;
  if (v[0] === "'") return v.slice(1);
  if (/^-?\d+(\.\d+)?$/.test(v) && v.length < 16) return Number(v);
  return v;
}
function makeSheet(name) {
  const sh = {
    name, data: [], stats: { fullReads: 0, rangeReads: 0, writes: 0, cellsRead: 0 },
    getDataRange() { return { getValues: () => { sh.stats.fullReads++; sh.stats.cellsRead += sh.data.reduce((t, r) => t + r.length, 0); return sh.data.length ? sh.data.map(r => r.slice()) : [['']]; } }; },
    getRange(r, c, nr = 1, nc = 1) {
      return {
        setValues(vals) {
          sh.stats.writes++;
          for (let i = 0; i < nr; i++) {
            while (sh.data.length < r + i) sh.data.push([]);
            for (let j = 0; j < nc; j++) sh.data[r - 1 + i][c - 1 + j] = cell(vals[i][j]);
          }
        },
        setValue(v) { sh.stats.writes++; while (sh.data.length < r) sh.data.push([]); sh.data[r - 1][c - 1] = cell(v); },
        getValues() {
          sh.stats.rangeReads++; sh.stats.cellsRead += nr * nc;
          const out = [];
          for (let i = 0; i < nr; i++) { const row = []; for (let j = 0; j < nc; j++) { const v = (sh.data[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); }
          return out;
        }
      };
    },
    getLastRow() { return sh.data.length; },
    appendRow(row) { sh.stats.writes++; sh.data.push(row.map(cell)); },
    deleteRow(r) { sh.data.splice(r - 1, 1); },
    setFrozenRows() {},
    getMaxColumns() { return sh.maxColumns || 26; },
    insertColumnsAfter(pos, n) { sh.maxColumns = (sh.maxColumns || 26) + n; }
  };
  return sh;
}

function makeGas({ props = {}, fetchHandler }) {
  const sheets = {};
  const cache = {};
  const fetchLog = [];
  // onLock：等鎖的時候別人剛好做了什麼；log：flush 和放開鎖的順序；cacheReads：跟快取拿了幾次
  const hooks = { onLock: null, onFlush: null, log: [], cacheReads: 0 };
  const resp = (code, body) => ({ getResponseCode: () => code, getContentText: () => typeof body === 'string' ? body : JSON.stringify(body) });
  const globals = {
    SpreadsheetApp: {
      flush() { hooks.log.push('flush'); if (hooks.onFlush) hooks.onFlush(); },
      getActiveSpreadsheet: () => ({
        getSheetByName: n => sheets[n] || null,
        insertSheet: n => (sheets[n] = makeSheet(n)),
        getSheets: () => Object.values(sheets),
        deleteSheet: s => { delete sheets[s.name]; }
      })
    },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: k => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = v; },
        getProperties: () => Object.assign({}, props)
      })
    },
    CacheService: { getScriptCache: () => ({ get: k => { hooks.cacheReads++; return k in cache ? cache[k] : null; }, put: (k, v) => { if (String(v).length > 100000) throw new Error('快取值超過 100KB'); cache[k] = String(v); }, remove: k => { delete cache[k]; },
      getAll: ks => { hooks.cacheReads++; const o = {}; ks.forEach(k => { if (k in cache) o[k] = cache[k]; }); return o; },
      putAll: (obj) => { Object.keys(obj).forEach(k => { if (String(obj[k]).length > 100000) throw new Error('快取值超過 100KB'); cache[k] = String(obj[k]); }); } }) },
    LockService: { getScriptLock: () => ({ waitLock() { const f = hooks.onLock; hooks.onLock = null; if (f) f(); }, releaseLock() { hooks.log.push('release'); } }) },
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: s => ({ content: s, setMimeType() { return this; } }) },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, s) => Array.from(crypto.createHash('sha256').update(s).digest()),
      base64EncodeWebSafe: bytes => Buffer.from(bytes).toString('base64url'),
      getUuid: () => crypto.randomUUID(),
      sleep: () => {}
    },
    UrlFetchApp: {
      fetch(url, opts = {}) {
        fetchLog.push({ url, opts, payload: opts.payload ? JSON.parse(opts.payload) : null });
        const r = fetchHandler(url, opts);
        return resp(r[0], r[1]);
      }
    }
  };
  return { globals, sheets, cache, fetchLog, props, hooks };
}

module.exports = { makeGas };
