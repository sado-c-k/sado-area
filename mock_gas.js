// GAS(Apps Script)の簡易モック: Code.gs をそのまま読み込んで動作を確認するための道具
var fs = require('fs'), vm = require('vm'), crypto = require('crypto'), path = require('path');
function makeEnv(opts) {
  opts = opts || {};
  var sheets = {}, cache = {}, fakeNow = opts.now || null, docs = {}, env = { lockBusy: false };
  function Sheet(name) { this.name = name; this.rows = []; this.frozen = 0; }
  Sheet.prototype.getLastRow = function () { return this.rows.length; };
  Sheet.prototype.getLastColumn = function () { return this.rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0); };
  Sheet.prototype.getMaxRows = function () { return Math.max(this.rows.length, 1000); };
  Sheet.prototype.setFrozenRows = function (n) { this.frozen = n; };
  Sheet.prototype.getRange = function (r, c, nr, nc) {
    var sh = this; nr = nr || 1; nc = nc || 1;
    return {
      getValues: function () { var out = []; for (var i = 0; i < nr; i++) { var row = []; for (var j = 0; j < nc; j++) { var v = (sh.rows[r - 1 + i] || [])[c - 1 + j]; row.push(v === undefined ? '' : v); } out.push(row); } return out; },
      setValues: function (vals) { for (var i = 0; i < nr; i++) { var rr = r - 1 + i; while (sh.rows.length <= rr) sh.rows.push([]); for (var j = 0; j < nc; j++) sh.rows[rr][c - 1 + j] = vals[i][j]; } },
      setNumberFormat: function () {}
    };
  };
  Sheet.prototype.deleteRows = function (start, n) { this.rows.splice(start - 1, n); };
  Sheet.prototype.deleteRow = function (r) { this.rows.splice(r - 1, 1); };
  var ctx = {
    console: console, JSON: JSON, Date: Date, Math: Math, String: String, Number: Number, Object: Object, Array: Array,
    SpreadsheetApp: { getActiveSpreadsheet: function () { return {
      getSheetByName: function (n) { return sheets[n] || null; },
      insertSheet: function (n) { return (sheets[n] = new Sheet(n)); },
      getSheets: function () { return Object.keys(sheets).map(function (k) { return sheets[k]; }); },
      deleteSheet: function (s) { delete sheets[s.name]; } }; }, getUi: function () { throw new Error('no ui'); } },
    Session: { getScriptTimeZone: function () { return 'Asia/Tokyo'; } },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: function (a, s) { var b = crypto.createHash('sha256').update(s, 'utf8').digest(); return Array.prototype.map.call(b, function (x) { return x > 127 ? x - 256 : x; }); },
      getUuid: function () { return crypto.randomUUID(); },
      formatDate: function (d, tz, f) { var j = new Date(d.getTime() + 9 * 3600000), p = function (n) { return (n < 10 ? '0' : '') + n; }; var y = j.getUTCFullYear(), mo = j.getUTCMonth() + 1, da = j.getUTCDate(); return f === 'yyyy' ? String(y) : f === 'M' ? String(mo) : y + '-' + p(mo) + '-' + p(da); },
      base64Encode: function (b) { return Buffer.from(b).toString('base64'); }
    },
    CacheService: { getScriptCache: function () { return { get: function (k) { return cache[k] || null; }, put: function (k, v) { cache[k] = v; }, remove: function (k) { delete cache[k]; },
      getAll: function (ks) { var o = {}; ks.forEach(function (k) { if (cache[k] != null) o[k] = cache[k]; }); return o; }, putAll: function (m) { for (var k in m) cache[k] = m[k]; } }; } },
    LockService: { getScriptLock: function () { return { waitLock: function () {}, tryLock: function () { return !env.lockBusy; }, releaseLock: function () {} }; } }, // env.lockBusy = true で「ロックが取れない(混雑)」を試せる
    ContentService: { MimeType: { JSON: 'json' }, createTextOutput: function (t) { return { text: t, setMimeType: function () { return this; } }; } },
    ScriptApp: { getProjectTriggers: function () { return []; } },
    DocumentApp: { openById: function (id) { if (!docs[id]) throw new Error('doc not found ' + id); return docs[id]; } },
    DriveApp: {}
  };
  if (fakeNow) { // 日付を固定してテストする
    var RealDate = Date;
    ctx.Date = function (a, b, c) { if (arguments.length === 0) return new RealDate(fakeNow.t); if (arguments.length === 1) return new RealDate(a); return new RealDate(a, b, c); };
    ctx.Date.now = function () { return fakeNow.t; };
    ctx.Date.prototype = RealDate.prototype;
  }
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'gas', 'Code.gs'), 'utf8'), ctx);
  return {
    ctx: ctx, sheets: sheets, docs: docs, cache: cache, sim: env, // cache: キャッシュの中身(テストで消せる)。sim.lockBusy: ロックが取れない状態を試す
    call: function (body) { var o = JSON.parse(vm.runInContext('doPost', ctx)({ postData: { contents: JSON.stringify(body) } }).text); return o; },
    setup: function () { ctx.ensureSheets_(); },
    fakeNow: fakeNow
  };
}
module.exports = { makeEnv: makeEnv };
