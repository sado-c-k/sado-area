// バックエンド(Code.gs)の動作確認。GASのモックで Code.gs をそのまま動かす
var assert = require('assert'), fs = require('fs'), path = require('path');
var makeEnv = require('./mock_gas').makeEnv;
var ok = 0, ng = 0;
function T(name, fn) { try { fn(); ok++; console.log('  OK  ' + name); } catch (e) { ng++; console.log('  NG  ' + name + '\n      ' + String(e && e.stack || e).split('\n').slice(0, 3).join('\n      ')); } }
function parseCsv(t) { var rows = [], row = [], f = '', q = false, i; t = t.replace(/^﻿/, ''); for (i = 0; i < t.length; i++) { var c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c; } var h = rows.shift(); return rows.filter(function (r) { return r.length > 1; }).map(function (r) { var o = {}; h.forEach(function (k, j) { o[k] = r[j]; }); return o; }); }

var env = makeEnv({}); env.setup(); env.ctx.createAdmin_('admin', 'secret1', '管理者');
var SAMPLE = path.join(__dirname, '..', 'sample');
[['area', 'areas'], ['group', 'groups'], ['member', 'members'], ['building', 'buildings'], ['room', 'rooms']].forEach(function (x) {
  var rows = parseCsv(fs.readFileSync(path.join(SAMPLE, x[1] + '.csv'), 'utf8'));
  env.ctx.memoReset_(); if (x[0] === 'member') env.ctx.appendObjs_('member', rows); else env.ctx.ADMIN_.importRows({ displayName: 'setup' }, { kind: x[0], rows: rows });
});
function call(b) { return env.call(b); }
function must(b) { var r = call(b); if (!r.ok) throw new Error(b.action + ' 失敗: ' + r.error); return r.data; }
var AT = must({ action: 'login', loginId: 'admin', password: 'secret1' }).token;
function A(action, extra) { var b = { action: action, token: AT }; for (var k in (extra || {})) b[k] = extra[k]; return must(b); }
function sheetRows(name) { return (env.sheets[name] || { rows: [] }).rows.slice(1); }
// 地図の座標を短い文字列にする(画面側と同じ方式: 1e6倍した差分を、Google の polyline と同じ形で並べる)
function enc(pts) { var out = '', pl = 0, pg = 0; function e1(v) { v = v < 0 ? ~(v << 1) : (v << 1); var s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); } pts.forEach(function (p) { var la = Math.round(p[0] * 1e6), lg = Math.round(p[1] * 1e6); out += e1(la - pl) + e1(lg - pg); pl = la; pg = lg; }); return out; }
var LINE = enc([[38.0821, 138.4381], [38.0822, 138.4383], [38.0823, 138.4385]]);

console.log('バックエンドの確認');
var env1 = {};
T('ログイン・初期データ・アカウント作成', function () {
  A('addUser', { loginId: 'worker1', password: 'pass1234', displayName: '奉仕者1', groupId: 'G1', role: 'editor' });
  A('addUser', { loginId: 'worker2', password: 'pass1234', displayName: '奉仕者2', groupId: 'G2', role: 'editor' });
  env1.w1 = must({ action: 'login', loginId: 'worker1', password: 'pass1234' }).token;
  env1.w2 = must({ action: 'login', loginId: 'worker2', password: 'pass1234' }).token;
  var b = must({ action: 'getBootstrap', token: env1.w1 }); assert(b.areas.length >= 2); assert.equal(b.settings.autoRefreshEnabled, true);
});
T('区域のデータ: 版(ver)が同じなら中身を送らない', function () {
  var d = A('getAreaData', { areaId: 'A-1' }); assert(d.buildings.length > 0 && d.rooms.length > 0 && d.ver); assert.deepEqual(d.hand, []);
  var s = A('getAreaData', { areaId: 'A-1', ifVer: d.ver }); assert.equal(s.same, true); assert.equal(s.ver, d.ver);
});
T('訪問記録: 使用中・担当の区域だけ記録できる', function () {
  var d = A('getAreaData', { areaId: 'A-1' }), r0 = d.rooms[0];
  var res = must({ action: 'sync', token: env1.w1, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, status: 'met', t: '2026-12-01T01:00:00.000Z' }] });
  assert.equal(res.results[0].ok, false, '使用中でないので記録できない');
  A('startAreaUse', { areaId: 'A-1', assigneeType: 'group', assigneeId: 'G1', startDate: '2026-12-01' }); A('setAssignments', { areaId: 'A-1', targets: [{ type: 'group', id: 'G1' }] });
  res = must({ action: 'sync', token: env1.w1, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, status: 'met', t: '2026-12-01T01:00:00.000Z' }] });
  assert.equal(res.results[0].ok, true, JSON.stringify(res)); assert.equal(A('getAreaData', { areaId: 'A-1' }).rooms.filter(function (r) { return r.roomId === r0.roomId; })[0].status, 'met');
});
T('まとめ読み(getAreaDataMany): 1回の通信で複数の区域。変わっていない区域は「同じ」だけ返す', function () {
  var d1 = A('getAreaData', { areaId: 'A-1' }), d2 = A('getAreaData', { areaId: 'A-2' });
  var m = A('getAreaDataMany', { items: [{ areaId: 'A-1', ifVer: d1.ver }, { areaId: 'A-2', ifVer: 'old' }, { areaId: 'nothing' }] });
  assert.equal(m.results['A-1'].same, true); assert.equal(m.results['A-2'].ver, d2.ver); assert(m.results['A-2'].rooms); assert(m.results.nothing.error);
});
var ver0;
T('手書きメモ: 誰でも書ける(担当外・使用中でない区域も)。区域のデータに入り、版も変わる', function () {
  ver0 = A('getAreaData', { areaId: 'A-2' }).ver;
  var res = must({ action: 'sync', token: env1.w1, ops: [{ type: 'hand', areaId: 'A-2', add: [{ id: 'h1abcdefg', c: '#E53935', w: 1.5, z: 17.5, p: LINE }, { id: 'h2abcdefg', c: '#1e88e5', w: 6, p: LINE }] }] });
  assert.equal(res.results[0].ok, true, JSON.stringify(res)); assert.equal(res.results[0].added, 2);
  var d = must({ action: 'getAreaData', token: env1.w2, areaId: 'A-2' });
  assert.equal(d.hand.length, 2); assert.equal(d.hand[0].c, '#e53935'); assert.equal(d.hand[0].w, 1.5, '細い線(1.5)もそのまま保存'); assert.equal(d.hand[0].z, 17.5, '書いたときの拡大率も保存'); assert.equal(d.hand[1].z, 0); assert.equal(d.hand[0].p, LINE); assert.equal(d.hand[0].by, '奉仕者1'); assert.notEqual(d.ver, ver0);
  assert.equal(sheetRows('手書きメモ').length, 2, 'シート「手書きメモ」が自動で作られ、線1本が1行');
});
T('手書きメモ: 同じ線を2回送っても1本(送り直しに備える)・おかしなデータは断る', function () {
  var res = must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', add: [{ id: 'h1abcdefg', c: '#e53935', w: 4, p: LINE }] }] });
  assert.equal(res.results[0].ok, true); assert.equal(res.results[0].added, 0); assert.equal(sheetRows('手書きメモ').length, 2);
  [{ id: 'bad', c: '#000000', w: 4, p: LINE }, { id: 'h9abcdefg', c: 'red', w: 4, p: LINE }, { id: 'h9abcdefg', c: '#000000', w: 99, p: LINE }, { id: 'h9abcdefg', c: '#000000', w: 4, p: '=SUM(A1)' }, { id: 'h9abcdefg', c: '#000000', w: 4, o: 1.5, p: LINE }, { id: 'h9abcdefg', c: '#000000', w: 4, o: 0.01, p: LINE }].forEach(function (a) {
    var r = must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', add: [a] }] }); assert.equal(r.results[0].ok, false, JSON.stringify(a));
  });
  assert.equal(sheetRows('手書きメモ').length, 2);
});
T('手書きメモ: 線の濃さ(o)を保存して返す。濃さのない以前の線は o なし', function () {
  must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', add: [{ id: 'h8opacity1', c: '#1e88e5', w: 3, o: 0.55, p: LINE }] }] });
  var d = must({ action: 'getAreaData', token: env1.w2, areaId: 'A-2' }), byId = {}; d.hand.forEach(function (h) { byId[h.id] = h; });
  assert.equal(byId.h8opacity1.o, 0.55); assert.equal(byId.h1abcdefg.o, undefined, '以前の線');
  var hs = env.sheets['手書きメモ'].rows, oi = hs[0].indexOf('opacity'); assert(oi >= 0); assert.equal(Number(hs.filter(function (r) { return r[0] === 'h8opacity1'; })[0][oi]), 0.55);
  must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', del: ['h8opacity1'] }] });
});
T('手書きメモ: 誰でも消せる(消しゴム)。消した線はシートから完全に削除される', function () {
  var res = must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', del: ['h1abcdefg'] }] });
  assert.equal(res.results[0].ok, true); assert.equal(res.results[0].erased, 1);
  var d = must({ action: 'getAreaData', token: env1.w1, areaId: 'A-2' }); assert.deepEqual(d.hand.map(function (h) { return h.id; }), ['h2abcdefg']); assert.equal(d.handErased, undefined);
  var rows = sheetRows('手書きメモ'); assert.equal(rows.length, 1); assert.equal(rows[0][0], 'h2abcdefg');
  var r2 = must({ action: 'sync', token: env1.w2, ops: [{ type: 'hand', areaId: 'A-2', add: [{ id: 'h7abcdefg', c: '#000000', w: 3, p: LINE }], del: ['h7abcdefg'] }] }); assert.equal(r2.results[0].added, 0, '同じ記録の中で書いて消した線は、書かない'); assert.equal(sheetRows('手書きメモ').length, 1);
  assert.equal(call({ action: 'restoreHand', token: AT, areaId: 'A-2' }).ok, false, '「消した線を戻す」の機能はない');
  must({ action: 'sync', token: env1.w1, ops: [{ type: 'hand', areaId: 'A-2', add: [{ id: 'h1bcdefgh', c: '#e53935', w: 3, z: 18, p: LINE }] }] }); // 次の確認用に1本足す
});
T('手書きメモ: 親区域には書けない', function () {
  var pid = A('addArea', { areaName: '親テスト', asParent: true, category: '国仲' }).areaId; env1.pid = pid;
  env1.k1 = A('addArea', { areaName: '親テスト-1', parentId: pid }).areaId; env1.k2 = A('addArea', { areaName: '親テスト-2', parentId: pid }).areaId;
  var r = must({ action: 'sync', token: env1.w1, ops: [{ type: 'hand', areaId: pid, add: [{ id: 'h3abcdefg', c: '#000000', w: 4, p: LINE }] }] }); assert.equal(r.results[0].ok, false);
  r = must({ action: 'sync', token: env1.w1, ops: [{ type: 'hand', areaId: env1.k1, add: [{ id: 'h4abcdefg', c: '#000000', w: 4, p: LINE }] }, { type: 'hand', areaId: env1.k2, add: [{ id: 'h5abcdefg', c: '#000000', w: 4, p: LINE }] }] });
  assert(r.results[0].ok && r.results[1].ok);
});
T('一括クリア: 手書きメモも消せて、「元に戻す」で戻る(親区域なら中の子区域すべて)', function () {
  var r = A('bulkClear', { scopeType: 'parent', scopeId: env1.pid, clearHand: true }); assert.equal(r.handCount, 2); assert.equal(r.count, 0);
  assert.equal(A('getAreaData', { areaId: env1.k1 }).hand.length, 0); assert.equal(A('getAreaData', { areaId: env1.k2 }).hand.length, 0);
  assert.equal(A('getAreaData', { areaId: 'A-2' }).hand.length, 2, '対象外の区域の線は残る');
  var l = A('getLastBulk'); assert.equal(l.clearHand, true); assert.equal(l.handCount, 2);
  var u = A('undoBulk'); assert.equal(u.handCount, 2); assert.equal(A('getAreaData', { areaId: env1.k1 }).hand.length, 1); assert.equal(A('getAreaData', { areaId: env1.k2 }).hand.length, 1);
});
T('一括クリア: 訪問と手書きメモを一緒に(区域単位)', function () {
  var r = A('bulkClear', { scopeType: 'area', scopeId: 'A-2', clearStatus: true, clearHand: true }); assert.equal(r.handCount, 2);
  assert.equal(sheetRows('手書きメモ').filter(function (x) { return x[1] === 'A-2'; }).length, 0);
  A('undoBulk'); var d = A('getAreaData', { areaId: 'A-2' }); assert.equal(d.hand.length, 2); assert.equal(sheetRows('手書きメモ').filter(function (x) { return x[1] === 'A-2'; }).length, 2);
});
T('各自の設定: テーマ2は選べない(テーマ1・テーマ3だけ)', function () {
  assert.equal(call({ action: 'saveMyPrefs', token: env1.w1, values: { ui: '2' } }).ok, false); assert.equal(call({ action: 'saveMyPrefs', token: env1.w1, values: { ui: '3' } }).ok, true);
});
T('部屋の並び順: 区域係・編集者が保存でき、建物は「並べ替え済み」になる。部屋番号の順に戻せる。奉仕者はできない', function () {
  var bid = A('createBuilding', { areaId: 'A-2', buildingName: '並び順テスト', lat: 38.09, lng: 138.45, rooms: ['101', '102', '103', '201'] });
  bid = (bid && bid.buildingId) || bid;
  var rooms = function () { return A('getAreaData', { areaId: 'A-2' }).rooms.filter(function (r) { return r.buildingId === bid; }); };
  var bld = function () { return A('getAreaData', { areaId: 'A-2' }).buildings.filter(function (b) { return b.buildingId === bid; })[0]; };
  var rs = rooms(), by = {}; rs.forEach(function (r) { by[r.roomName] = r.roomId; }); assert.equal(bld().roomOrder, '');
  A('setRoomOrder', { buildingId: bid, ids: [by['103'], by['101'], by['102'], by['201']] });
  var so = {}; rooms().forEach(function (r) { so[r.roomName] = r.sortOrder; }); assert.deepEqual([so['103'], so['101'], so['102'], so['201']], [1, 2, 3, 4]); assert.equal(bld().roomOrder, 'manual');
  A('addUser', { loginId: 'maint1', password: 'pass1234', displayName: '編集者1', groupId: '', role: 'maintainer' });
  var mt = must({ action: 'login', loginId: 'maint1', password: 'pass1234' }).token;
  must({ action: 'setRoomOrder', token: mt, buildingId: bid, ids: [by['101'], by['103'], by['102'], by['201']] }); so = {}; rooms().forEach(function (r) { so[r.roomName] = r.sortOrder; }); assert.equal(so['101'], 1, '編集者も使える(使用中でない区域でも)');
  assert.equal(call({ action: 'setRoomOrder', token: env1.w1, buildingId: bid, ids: [by['101']] }).ok, false, '奉仕者はできない');
  assert.equal(call({ action: 'setRoomOrder', token: AT, buildingId: bid, ids: ['nope'] }).ok, false, 'ほかの建物の部屋は断る');
  assert.equal(call({ action: 'setRoomOrder', token: AT, buildingId: bid, ids: [by['101'], by['101']] }).ok, false, '同じ部屋が2回は断る');
  A('setRoomOrder', { buildingId: bid, reset: true }); assert.equal(bld().roomOrder, '', '部屋番号の順に戻す');
});
T('奉仕者α: 使用中の区域では拒否・注意のメモをいつも見られ、担当の区域では印とメモを編集できる。奉仕者はできない', function () {
  A('addUser', { loginId: 'alpha1', password: 'pass1234', displayName: '奉仕者α1', groupId: 'G1', role: 'editorPlus' });
  assert.equal(A('getUsers').filter(function (u) { return u.loginId === 'alpha1'; })[0].role, 'editorPlus');
  var al = must({ action: 'login', loginId: 'alpha1', password: 'pass1234' }).token;
  A('saveSettings', { values: { showRejectMemo: 'false', showCautionMemo: 'false' } });
  var d = A('getAreaData', { areaId: 'A-1' }), r0 = d.rooms[0], r1 = d.rooms[1] || d.rooms[0];
  must({ action: 'sync', token: AT, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, mark: 'reject', memo: '拒否メモ', t: new Date().toISOString() }] });
  var memoOf = function (tk, area, rid) { return must({ action: 'getAreaData', token: tk, areaId: area }).rooms.filter(function (r) { return r.roomId === rid; })[0].memo; };
  assert.equal(memoOf(env1.w1, 'A-1', r0.roomId), '', '奉仕者には見えない(設定オフ)');
  assert.equal(memoOf(al, 'A-1', r0.roomId), '拒否メモ', '奉仕者αには、使用中の区域ではいつも見える');
  var res = must({ action: 'sync', token: al, ops: [{ type: 'status', areaId: 'A-1', roomId: r1.roomId, mark: 'caution', memo: 'αのメモ', t: new Date(Date.now() + 1000).toISOString() }] });
  assert.equal(res.results[0].ok, true); var x = A('getAreaData', { areaId: 'A-1' }).rooms.filter(function (r) { return r.roomId === r1.roomId; })[0]; assert.equal(x.mark, 'caution'); assert.equal(x.memo, 'αのメモ', '奉仕者αは印とメモを編集できる');
  must({ action: 'sync', token: env1.w1, ops: [{ type: 'status', areaId: 'A-1', roomId: r1.roomId, mark: '', memo: '奉仕者のメモ', t: new Date(Date.now() + 2000).toISOString() }] });
  x = A('getAreaData', { areaId: 'A-1' }).rooms.filter(function (r) { return r.roomId === r1.roomId; })[0]; assert.equal(x.mark, 'caution'); assert.equal(x.memo, 'αのメモ', '奉仕者は印もメモも変えられない');
  var d2 = A('getAreaData', { areaId: 'A-2' }), q = d2.rooms[0]; must({ action: 'sync', token: AT, ops: [{ type: 'status', areaId: 'A-2', roomId: q.roomId, mark: 'reject', memo: 'A2の拒否', t: new Date().toISOString() }] }).results[0];
  assert.equal(memoOf(al, 'A-2', q.roomId), '', '使用中でない区域では、ふつうの設定どおり(見えない)');
  assert.equal(must({ action: 'sync', token: al, ops: [{ type: 'status', areaId: 'A-2', roomId: q.roomId, mark: '', t: new Date(Date.now() + 3000).toISOString() }] }).results[0].ok, false, '使用中でない区域は編集できない');
  must({ action: 'sync', token: AT, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, mark: '', memo: '', t: new Date(Date.now() + 4000).toISOString() }, { type: 'status', areaId: 'A-1', roomId: r1.roomId, mark: '', memo: '', t: new Date(Date.now() + 4000).toISOString() }, { type: 'status', areaId: 'A-2', roomId: q.roomId, mark: '', memo: '', t: new Date(Date.now() + 4000).toISOString() }] });
});
T('設定: 権限の表示名を変えられる(空なら元の名前。12文字まで)', function () {
  var st = function () { return must({ action: 'getBootstrap', token: AT }).settings; };
  assert.deepEqual([st().roleNameAdmin, st().roleNameMaintainer, st().roleNameEditorPlus, st().roleNameEditor], ['区域係', '編集者', '奉仕者α', '奉仕者']);
  A('saveSettings', { values: { roleNameEditorPlus: 'ベテラン', roleNameEditor: '' } }); assert.equal(st().roleNameEditorPlus, 'ベテラン'); assert.equal(st().roleNameEditor, '奉仕者', '空なら元の名前');
  assert.equal(call({ action: 'saveSettings', token: AT, values: { roleNameAdmin: 'あいうえおかきくけこさしす' } }).ok, false, '13文字は断る');
  A('saveSettings', { values: { roleNameEditorPlus: '奉仕者α' } });
});
T('混雑対策: 変わっていない区域の確認は、シートを読まずに「同じ」と返す。書き込み・管理の操作・キャッシュ切れでは読み直す', function () {
  var w = env1.w1, d0 = must({ action: 'getAreaData', token: w, areaId: 'A-1' }), v0 = d0.ver;
  var st = env.sheets['入力'] || env.sheets[Object.keys(env.sheets).filter(function (k) { return /入力/.test(k); })[0]];
  var r0 = d0.rooms[0], ir = st.rows.filter(function (row) { return row[0] === r0.roomId; })[0];
  // シートを直接書き換える(APIを通さないので「変わった」印は付かない) → キャッシュの確認だけで「同じ」が返る = シートを読んでいない
  assert.ok(st && ir, '入力データの行がある');
  var memoCol = st.rows[0].indexOf('memo'), keep = ir[memoCol]; assert.ok(memoCol >= 0); ir[memoCol] = '直接書き換え';
  assert.equal(must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: v0 }).same, true, 'キャッシュで「同じ」');
  assert.equal(must({ action: 'getAreaDataMany', token: w, items: [{ areaId: 'A-1', ifVer: v0 }] }).results['A-1'].same, true, 'まとめて読むときも同じ');
  ir[memoCol] = keep;
  // 訪問記録を送ると、その区域は読み直し
  must({ action: 'sync', token: w, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, status: 'absent1', t: new Date(Date.now() + 5000).toISOString() }] });
  var d1 = must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: v0 }); assert.ok(!d1.same && d1.rooms, '書き込みのあとは読み直す');
  assert.equal(must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: d1.ver }).same, true);
  // 管理の操作(どの区域でも)のあとは、全区域を読み直す
  A('saveSettings', { values: { veilOpacity: '60' } }); assert.ok(!must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: d1.ver + 'x' }).same);
  var d2 = must({ action: 'getAreaData', token: w, areaId: 'A-1' }); A('saveSettings', { values: { veilOpacity: '60' } });
  var d3 = must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: d2.ver }); assert.equal(d3.same, true, '中身が同じなら、読み直しても「同じ」');
  // キャッシュが消えても、ふつうに読む
  Object.keys(env.cache).forEach(function (k) { if (/^(av:|uv:|aep)/.test(k)) delete env.cache[k]; });
  assert.equal(must({ action: 'getAreaData', token: w, areaId: 'A-1', ifVer: d2.ver }).same, true, 'キャッシュ切れでもシートを読んで正しく答える');
  must({ action: 'sync', token: w, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, status: 'unvisited', t: new Date(Date.now() + 6000).toISOString() }] });
});
T('混雑対策: ロックが取れないときは、すぐ BUSY を返して何も書かない(画面が送り直す)', function () {
  var w = env1.w1, d = must({ action: 'getAreaData', token: w, areaId: 'A-1' }), r = d.rooms[0];
  env.sim.lockBusy = true;
  var res = call({ action: 'sync', token: w, ops: [{ type: 'status', areaId: 'A-1', roomId: r.roomId, status: 'met', t: new Date(Date.now() + 7000).toISOString() }] });
  env.sim.lockBusy = false;
  assert.equal(res.ok, false); assert.equal(res.error, 'BUSY');
  assert.equal(must({ action: 'getAreaData', token: w, areaId: 'A-1' }).rooms.filter(function (x) { return x.roomId === r.roomId; })[0].status, r.status, '何も書いていない');
});
T('混雑対策: ユーザーの確認はキャッシュするが、アカウントを無効にすると次の通信からすぐ使えない', function () {
  A('addUser', { loginId: 'tmpu1', password: 'pass1234', displayName: '一時', groupId: 'G1', role: 'editor' });
  var tk = must({ action: 'login', loginId: 'tmpu1', password: 'pass1234' }).token;
  must({ action: 'getBootstrap', token: tk }); must({ action: 'getBootstrap', token: tk });
  A('updateUser', { loginId: 'tmpu1', active: false });
  var r = call({ action: 'getBootstrap', token: tk }); assert.equal(r.ok, false); assert.equal(r.error, 'SESSION_EXPIRED');
});
T('設定: 選んだ区域の外の覆いの濃さ(0〜90%)を保存でき、おかしな値は断る', function () {
  var at = env1.admin || must({ action: 'login', loginId: 'admin', password: 'secret1' }).token;
  assert.equal(must({ action: 'getBootstrap', token: at }).settings.veilOpacity, 60, '最初は60%');
  must({ action: 'saveSettings', token: at, values: { veilOpacity: '30' } }); assert.equal(must({ action: 'getBootstrap', token: at }).settings.veilOpacity, 30);
  ['95', '-1', 'abc', '100'].forEach(function (v) { var r = env.call({ action: 'saveSettings', token: at, values: { veilOpacity: v } }); assert.equal(r.ok, false, v); });
  must({ action: 'saveSettings', token: at, values: { veilOpacity: '60' } });
});
T('一括クリア: 何も選ばないと断る', function () { var r = call({ action: 'bulkClear', token: AT, scopeType: 'area', scopeId: 'A-2' }); assert.equal(r.ok, false); });
T('設定: 自動更新の入/切と間隔を保存できる', function () {
  A('saveSettings', { values: { autoRefreshEnabled: 'false', autoRefreshIntervalSec: '60' } });
  var b = must({ action: 'getBootstrap', token: env1.w1 }); assert.equal(b.settings.autoRefreshEnabled, false); assert.equal(b.settings.autoRefreshIntervalSec, 60);
  A('saveSettings', { values: { autoRefreshEnabled: 'true', autoRefreshIntervalSec: '15' } });
});
console.log('\n' + ok + ' 件OK' + (ng ? '、' + ng + ' 件失敗' : ''));
process.exit(ng ? 1 : 0);
