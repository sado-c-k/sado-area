/* 佐渡住宅GAS: 編集モード(区域係だけ)。地図の上で、建物の追加(集合住宅・一軒家)・ピンの移動・部屋の追加と削除・建物の削除・区域の変更、
   新しい区域の追加と、区域の境界線の変更ができる。
   佐渡アパートGASの「管理者モード→編集モード」と同じ流れ: ✐で入る → 変更は「保存」で反映 → 「戻す」で1つずつ取り消し → 「終了」 */
(function () {
  'use strict';
  var SADO = window.SADO, esc = SADO.esc, $ = SADO.$, api = SADO.api, toast = SADO.toast, S = SADO.S;
  // mode: null / 'apt'(集合住宅の位置を選ぶ) / 'house'(一軒家を何軒か置く) / 'area'(新しい区域の枠を描く) / 'bound'(枠の形を直す)
  var E = { on: false, pend: {}, undo: [], mode: null, areaKind: '', tmp: null, pts: [], av: [], avLayers: [], bd: null, sel: {}, box: false, mk: {} };

  function map() { return SADO.map; }
  function isAdmin() { return !!(S.user && S.user.role === 'admin'); }
  function canEdit() { return !!(S.user && (S.user.role === 'admin' || S.user.role === 'maintainer')); } // 編集者は、区域の追加・境界線の変更はできない
  function fail(e) { toast(e && e.message ? e.message : String(e), 6000); }
  function count() { return Object.keys(E.pend).length; }
  // 保存したあと、地図への反映に数秒かかるので、終わるまで「反映中」を出す
  // 保存したあとの地図は、サーバーから読み直さず、手元のデータを書き換えてすぐ反映する(アクセスを増やさない)
  function stash() { try { if (S.cur && S.data[S.cur]) SADO.idb.set('area', S.cur, S.data[S.cur]); } catch (e) {} }
  function localAdd(areaId, nb, rooms) {
    var d = S.data[areaId]; if (!d) return; d.buildings.push({ buildingId: nb.buildingId, buildingName: nb.buildingName || '', lat: nb.lat, lng: nb.lng, buildingMemo: '' });
    var rl = (rooms && rooms.length) ? rooms : [{ roomName: '（建物）', floor: '' }];
    rl.forEach(function (r, i) { d.rooms.push({ roomId: nb.buildingId + '-' + (i + 1), buildingId: nb.buildingId, roomName: r.roomName, tenant: '', floor: r.floor || '', sortOrder: i + 1, mark: '', status: 'unvisited', memo: '', updatedAt: '', updatedBy: '' }); });
    if (areaId === S.cur) stash();
  }
  function rm(l) { if (l && map()) map().removeLayer(l); }

  // ---------- どの区域の枠の中か ----------
  function inRing(lat, lng, ring) {
    var inside = false;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if (((yi > lat) !== (yj > lat)) && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi)) inside = !inside;
    }
    return inside;
  }
  function inGeom(lat, lng, g) {
    var polys = g.type === 'Polygon' ? [g.coordinates] : (g.type === 'MultiPolygon' ? g.coordinates : []);
    return polys.some(function (p) { return p.length && inRing(lat, lng, p[0]) && !p.slice(1).some(function (h) { return inRing(lat, lng, h); }); });
  }
  function areaAt(lat, lng, shownOnly) { // shownOnly: 右下のスイッチで消した区分の区域は選ばない(重なった枠から選びやすくする)
    var f = SADO.frameFeatures ? SADO.frameFeatures() : [];
    for (var i = 0; i < f.length; i++) { var fa = SADO.areaById(f[i].areaId); if (fa && !fa.isParent && (!shownOnly || !SADO.frameShown || SADO.frameShown(fa)) && inGeom(lat, lng, f[i].geometry)) return f[i].areaId; }
    return '';
  }
  SADO.areaAt = areaAt;

  // ---------- 画面の出し分け ----------
  SADO.onEnter = function (can) { if (!can && E.on) toggle(true); };
  SADO.editOn = function () { return E.on; };
  var HINT = {
    none: '',
    apt: '集合住宅を置く場所を、地図でタップしてください',
    house: '一軒家を置く場所を、地図でタップ(何軒でも)。\n置き終わったら「確定」を押します。',
    area: '新しい区域の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。',
    multi: '建物をタップすると、選択に加わります(もう一度タップで外れます)。\n「四角で選ぶ」をオンにして地図をなぞると、囲んだ範囲の建物をまとめて選べます(オンの間は地図を動かせません)。',
    bound: '白い点をドラッグ → 角を動かす / 点をタップ → 角を消す\n辺の中央の小さい点をタップ → 角を増やす。直したら「枠を保存」'
  };
  function curCat() { var a = S.cur && SADO.areaById(S.cur); return a ? SADO.catName(a) : ''; }
  function aptCats() { return SADO.cats().filter(function (c) { return c.kind === 'A'; }); }
  function kCats() { return SADO.cats().filter(function (c) { return c.kind !== 'A'; }); }
  function paint() {
    var adm = isAdmin(); $('#edRow1').classList.toggle('hidden', !adm || !!(S.cur && E.mode !== 'area'));
    $('#editFrame').classList.toggle('hidden', !E.on);
    $('#editBar').classList.toggle('hidden', !E.on);
    $('#editBar').classList.toggle('adding', !!E.mode); document.body.classList.toggle('editing', E.on);
    // 2行目: 国仲・遠方の区域を選んでいるとき「一軒家」「集合住宅」/ アパートの区域を選んでいるとき「アパート」
    var cat = curCat(), apt = SADO.isAptName(cat), r2 = !!(S.cur && cat);
    $('#edRow2').classList.toggle('hidden', !r2); $('#edHouseBtn').classList.toggle('hidden', apt); $('#edAddBtn').textContent = apt ? '＋' + cat : '＋集合住宅';
    var ac = aptCats(); $('#edAptAreaBtn').textContent = '＋' + (ac.length === 1 ? ac[0].name : 'アパート') + '区域'; $('#edAptAreaBtn').classList.toggle('hidden', !ac.length); $('#edParBtn').classList.toggle('hidden', !kCats().length); $('#edKidBtn').classList.toggle('hidden', !kCats().length);
    $('#edBoundBtn').classList.toggle('hidden', !adm); $('#edMultiBtn').classList.toggle('on', E.mode === 'multi'); $('#edMultiRow').classList.toggle('hidden', E.mode !== 'multi'); if (E.mode === 'multi') { var sn = selIds().length; $('#edMultiInfo').textContent = '選択 ' + sn + '件'; $('#edDelSelBtn').disabled = !sn; $('#edDelSelBtn').textContent = '削除' + (sn ? '(' + sn + ')' : ''); $('#edBoxBtn').classList.toggle('on', E.box); $('#edBoxBtn').textContent = E.box ? '四角で選ぶ:オン' : '四角で選ぶ'; } $('#edAddBtn').classList.toggle('on', E.mode === 'apt'); $('#edHouseBtn').classList.toggle('on', E.mode === 'house'); $('#edBoundBtn').classList.toggle('on', E.mode === 'bound');
    $('#edParBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'P'); $('#edKidBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'K'); $('#edAptAreaBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'A');
    var tool = $('#edToolRow'), n;
    tool.classList.toggle('hidden', !(E.mode === 'house' || E.mode === 'area' || E.mode === 'bound'));
    if (E.mode === 'house') { n = E.pts.length; $('#edToolInfo').textContent = '一軒家 ' + n + '軒'; $('#edToolOk').textContent = '確定'; $('#edToolOk').disabled = !n; }
    else if (E.mode === 'area') { n = E.av.length; $('#edToolInfo').textContent = '角 ' + n + '点'; $('#edToolOk').textContent = '確定'; $('#edToolOk').disabled = n < 3; }
    else if (E.mode === 'bound') { $('#edToolInfo').textContent = E.bd ? '「' + E.bd.name + '」の枠' : ''; $('#edToolOk').textContent = '枠を保存'; $('#edToolOk').disabled = !(E.bd && E.bd.undo.length); }
    var canUndo = E.mode === 'house' ? E.pts.length : E.mode === 'area' ? E.av.length : E.mode === 'bound' ? (E.bd && E.bd.undo.length) : E.undo.length;
    $('#edUndoBtn').disabled = !canUndo;
    var dirty = !!(count() || E.pts.length || E.av.length || (E.bd && E.bd.undo.length)); // 何も編集していないときは「終了」だけ
    $('#edSaveBtn').classList.toggle('hidden', !dirty); $('#edQuitBtn').textContent = dirty ? '保存せずに終了' : '終了';
    $('#edSaveBtn').textContent = '保存して終了' + (count() ? '（' + count() + '）' : '');
    var hint = (E.mode === 'area' ? ({ P: '親区域(大きな区域)の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。', K: '子区域(小さな区域)の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。', A: (aptCats().length === 1 ? aptCats()[0].name : 'アパート') + '区域の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。' }[E.areaKind]) : '') || HINT[E.mode || 'none'] || (E.on && !E.mode && !S.cur ? '地図の区域の枠(オレンジの点線)の中をタップすると、その区域を選べます' : ''); $('#editHint').textContent = hint; $('#editHint').classList.toggle('hidden', !hint);
  }
  function redraw() { SADO.drawFrames(); if (S.cur) { SADO.drawBuildings(false); SADO.renderSheet(); } }
  SADO.hideFrame = function (id) { return !!(E.bd && E.bd.areaId === id); };

  // ---------- 入る・終了する ----------
  function toggle(force) {
    if (!E.on) {
      if (!canEdit()) return;
      if (!S.online) { toast('編集モードは、電波のあるところで使います。'); return; }
      SADO.clearArea(); // 編集モードに入るときは、選ばれていた区域をいったん解除する(地図の表示は変えない)
      E.on = true; S.edit = true; try { if (SADO.MapRot) SADO.MapRot.syncEditLock(); } catch (x) {} map().on('click', onMap); paint(); redraw(); toast('編集モードにしました。', 1500); return;
    }
    if (!force && (count() || E.pts.length || E.av.length || (E.bd && E.bd.undo.length)) && !window.confirm('保存していない変更があります。捨てて終了しますか？')) return;
    endMode(); map().off('click', onMap); E.on = false; S.edit = false; try { if (SADO.MapRot) SADO.MapRot.syncEditLock(); } catch (x) {} E.pend = {}; E.undo = [];
    paint(); redraw();
    SADO.clearArea(); paint(); // 編集を終えたら、選ばれていた区域を解除する(保存していない動かし方は、次に区域を開いたとき元の位置で読み直される)
  }
  SADO.editToggle = function () { toggle(); };
  SADO.editBeforeClear = function () { // 編集中でも、左上の矢印で区域の選択を解除できるようにする
    if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); return false; }
    if ((E.pts.length || E.av.length || (E.bd && E.bd.undo.length)) && !window.confirm('作業中の追加・枠の変更は保存されません。区域の選択を解除しますか？')) return false;
    endMode(); paint(); return true;
  };
  SADO.onAreaShown = function () { if (E.on) paint(); };
  SADO.onAreaChange = function () { if (E.on) { E.pend = {}; E.undo = []; endMode(); paint(); } };

  // ---------- ピン(点の建物)をドラッグで動かす ----------
  var GLYPH_H = '<svg viewBox="0 0 24 24" width="16" height="16" fill="#fff"><path d="M12 3 2 12h3v8h5v-5h4v5h5v-8h3z"/></svg>', GLYPH_A = '<svg viewBox="0 0 24 24" width="16" height="16" fill="#fff"><path d="M4 21V3h11v6h5v12h-6v-4h-3v4zM7 6v2h2V6zm0 4v2h2v-2zm0 4v2h2v-2zm9 1v2h2v-2zm0-4v2h2v-2z"/></svg>';
  SADO.editMarker = function (b) { // 集合住宅(青い四角+ビル)と一軒家(オレンジの丸+家)で、形と色を変える。名前があれば、下に出す
    var apt = SADO.isApt ? SADO.isApt(b) : false, nm = String(b.buildingName || '').trim();
    var m = L.marker([b.lat, b.lng], { draggable: E.mode !== 'multi', icon: L.divIcon({ className: '', html: '<div class="edpin2 ' + (apt ? 'apt' : 'house') + (E.sel[b.buildingId] ? ' sel' : '') + '">' + (apt ? GLYPH_A : GLYPH_H) + '</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) });
    if (nm) m.bindTooltip(nm, { permanent: true, direction: 'bottom', offset: [0, 12], className: 'edlabel' });
    E.mk[b.buildingId] = m;
    m.on('dragend', function (e) {
      var p = e.target.getLatLng(), cur = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === b.buildingId; })[0]; if (!cur) return;
      E.undo.push({ bid: b.buildingId, prev: { lat: cur.lat, lng: cur.lng }, had: !!E.pend[b.buildingId], name: cur.buildingName });
      cur.lat = p.lat; cur.lng = p.lng; E.pend[b.buildingId] = { lat: p.lat, lng: p.lng };
      toast('「' + (cur.buildingName || '') + '」の位置を動かしました。保存で反映されます。', 1500); paint();
    });
    return m;
  };
  function undoMove() {
    var u = E.undo.pop(); if (!u) { toast('戻せる変更はありません。', 1200); return; }
    var cur = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === u.bid; })[0];
    if (cur) { cur.lat = u.prev.lat; cur.lng = u.prev.lng; }
    if (!u.had) delete E.pend[u.bid];
    paint(); redraw(); toast('「' + (u.name || '') + '」の位置をひとつ前に戻しました。', 1500);
  }
  function save(thenQuit) { // 位置の変更と、枠の変更を、まとめて保存する
    if (E.pts.length || E.av.length) { toast('追加の途中です。「確定」を押して完了するか、「戻す」で取り消してください。', 3500); return; }
    var ids = Object.keys(E.pend), hasB = !!(E.bd && E.bd.undo.length);
    if (!ids.length && !hasB) { if (thenQuit) toggle(true); return; }
    $('#edSaveBtn').disabled = true;
    var p = Promise.resolve();
    if (ids.length) p = api('updateBuildingPositions', { items: ids.map(function (id) { return { buildingId: id, lat: E.pend[id].lat, lng: E.pend[id].lng }; }) }) // 動かした建物は、1回の通信でまとめて保存する
      .then(function (r) {
        var mv = r && r.to ? Object.keys(r.to) : []; toast(ids.length + '件の位置を保存しました。' + (mv.length ? mv.length + '件は、入った枠にあわせて区域を自動で変えました。' : ''), mv.length ? 3500 : 2000);
        stash(); E.pend = {}; E.undo = [];
        if (mv.length && S.cur) return SADO.refreshBootstrap().then(function () { return SADO.reloadCur(); });
      });
    if (hasB) p = p.then(function () { return saveBoundCore(); });
    p.then(function () { $('#edSaveBtn').disabled = false; if (thenQuit) { toggle(true); return; } paint(); redraw(); }, function (e) { $('#edSaveBtn').disabled = false; paint(); fail(e); });
  }

  // ---------- 小さなダイアログ ----------
  function modal(title, html, okText, ok, danger) {
    var m = $('#modal'); if (m) m.parentNode.removeChild(m);
    m = document.createElement('div'); m.id = 'modal';
    m.innerHTML = '<div class="mb"><h3>' + esc(title) + '</h3>' + html + '<div class="modal-msg" id="mdMsg"></div><div class="fxact"><button class="btn" id="mdNo">キャンセル</button><button class="btn ' + (danger ? 'danger' : 'primary') + '" id="mdOk">' + esc(okText) + '</button></div></div>';
    document.body.appendChild(m);
    var close = function () { if (m.parentNode) m.parentNode.removeChild(m); };
    $('#mdNo').onclick = function () { close(); if (modal.onCancel) { var f = modal.onCancel; modal.onCancel = null; f(); } };
    $('#mdOk').onclick = function () {
      $('#mdOk').disabled = true; modal.onCancel = null;
      Promise.resolve().then(ok).then(function () { close(); }, function (e) { $('#mdOk').disabled = false; $('#mdMsg').textContent = e && e.message ? e.message : String(e); });
    };
    return close;
  }
  function kids() { return S.areas.filter(function (a) { return !a.isParent; }); }
  function nat(x, y) { return String(x).localeCompare(String(y), 'ja', { numeric: true }); }
  // 区域の選択肢: 区分 → 大きな区域ごとにまとめ、名前順(数字は大きさ順)に並べる。選ばれている区域は、いちばん上にも出す
  function areaOptions(sel, onlyIds) {
    var list = kids().filter(function (a) { return !onlyIds || onlyIds.indexOf(a.areaId) >= 0; }), pn = {};
    S.areas.forEach(function (a) { if (a.isParent) pn[a.areaId] = a; });
    var groups = {}, keys = [];
    list.forEach(function (a) {
      var par = a.parentId && pn[a.parentId], cat = SADO.catName(a), pre = par ? par.areaName : (SADO.isAptName(cat) ? cat : (String(a.areaName).split('-')[0] || 'その他')), label = (cat && !SADO.isAptName(cat) ? cat + ' / ' : '') + pre; // 親区域の記録がないときは、区域名の頭の番号(007-1 なら 007)でまとめる
      if (!groups[label]) { groups[label] = { label: label, cat: cat, name: pre, items: [] }; keys.push(label); }
      groups[label].items.push(a);
    });
    keys.sort(function (x, y) { var gx = groups[x], gy = groups[y], CNs = SADO.catNames(), cx = CNs.indexOf(gx.cat), cy = CNs.indexOf(gy.cat); return (cx - cy) || nat(gx.name, gy.name); });
    var o = function (a) { return '<option value="' + esc(a.areaId) + '"' + (a.areaId === sel ? ' selected' : '') + '>' + esc(a.areaName) + '</option>'; };
    var top = sel && list.filter(function (a) { return a.areaId === sel; })[0];
    return (top ? '<optgroup label="いま選ばれている区域"><option value="' + esc(top.areaId) + '" selected>' + esc(top.areaName) + '</option></optgroup>' : '') +
      keys.map(function (k) { var g = groups[k]; g.items.sort(function (a, b) { return nat(a.areaName, b.areaName); }); return '<optgroup label="' + esc(k) + '">' + g.items.map(function (a) { return o(a).replace(' selected', ''); }).join('') + '</optgroup>'; }).join('');
  }
  function parentsList() { return S.areas.filter(function (a) { return a.isParent; }); }
  function areaName(id) { var a = SADO.areaById(id); return a ? a.areaName : ''; }
  function num(id, def, lo, hi) { var v = parseInt((document.getElementById(id) || {}).value, 10); return isNaN(v) ? def : Math.max(lo, Math.min(hi, v)); }

  // ---------- モードの切り替えと、地図のタップ ----------
  function endMode() {
    if (map()) {
      if (E.tmp) rm(E.tmp); E.pts.forEach(function (p) { rm(p.m); }); clearAv(); clearBd();
    }
    E.tmp = null; E.pts = []; E.av = []; E.bd = null; E.mode = null; E.areaKind = ''; E.sel = {}; boxOff(); E.box = false;
  }
  function setMode(m, kind) {
    if (E.mode === m && (m !== 'area' || E.areaKind === kind)) { if (((m === 'house' && E.pts.length) || (m === 'area' && E.av.length) || (m === 'bound' && E.bd && E.bd.undo.length)) && !window.confirm('今の作業を捨てて、閉じますか？')) return; endMode(); paint(); redraw(); return; }
    if (E.mode && ((E.mode === 'house' && E.pts.length) || (E.mode === 'area' && E.av.length) || (E.mode === 'bound' && E.bd && E.bd.undo.length)) && !window.confirm('今の作業を捨てて、切り替えますか？')) return;
    endMode(); E.mode = m; E.areaKind = m === 'area' ? kind : ''; paint(); redraw();
    if (m === 'bound') { try { startBound(S.cur); } catch (e) { endMode(); paint(); redraw(); fail(e); } }
  }
  function onMap(ev) {
    var ll = ev.latlng; if (!ll) return;
    if (E.mode === 'apt') {
      E.mode = null; paint(); if (E.tmp) rm(E.tmp); E.tmp = L.marker(ll, { opacity: 0.6 }).addTo(map()); aptDialog(ll.lat, ll.lng);
    } else if (E.mode === 'house') addHousePoint(ll.lat, ll.lng);
    else if (E.mode === 'area') { E.av.push({ lat: ll.lat, lng: ll.lng }); drawAv(); paint(); }
    else if (!E.mode) { // 何も選んでいないとき: 区域の枠の中をタップして、編集する区域を選ぶ(ほかの区域へも切り替えられる)
      var id = areaAt(ll.lat, ll.lng, true); if (!id || id === S.cur) return;
      if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); return; }
      SADO.selectArea(id).then(paint);
    }
  }
  function numIcon(n) { return L.divIcon({ className: '', html: '<div class="edn">' + n + '</div>', iconSize: [26, 26], iconAnchor: [13, 13] }); }

  // ---------- 集合住宅を追加する ----------
  function parseRoomNames(text) {
    var out = [];
    String(text || '').split(/[,、，\s]+/).forEach(function (t) {
      t = t.trim(); if (!t) return;
      var m = t.match(/^(\d+)\s*[-〜~ー－]\s*(\d+)$/);
      if (m) { var a = Number(m[1]), b = Number(m[2]); if (b >= a && b - a <= 200) for (var n = a; n <= b; n++) { var x = String(n); while (x.length < m[1].length) x = '0' + x; out.push(x); } }
      else out.push(t);
    });
    return out;
  }
  function floorOf(name) { var m = String(name).match(/^(\d+)$/); if (!m) return ''; var n = Number(m[1]); return n >= 100 ? String(Math.floor(n / 100)) : ''; }
  function genRooms(floors, per, start) {
    var rooms = [];
    for (var f = 1; f <= floors; f++) for (var i = 0; i < per; i++) { var no = start + i; rooms.push({ roomName: String(f) + (no < 10 ? '0' + no : String(no)), floor: String(f) }); }
    return rooms;
  }
  function afterCreate(areaIds, openId) { // 手元のデータはすでに書き換え済み。地図とシートを描き直すだけ
    toast('建物を追加しました。');
    if (S.cur && areaIds.indexOf(S.cur) >= 0) { redraw(); if (openId) SADO.openBuilding(openId); return; }
    redraw();
  }
  function aptDialog(lat, lng) {
    var auto = areaAt(lat, lng), def = S.cur || auto || '';
    modal('集合住宅を追加',
      '<label>建物名</label><input id="nbN" maxlength="60" placeholder="例：コーポ山田"><label>区域</label><select id="nbA">' + (def ? '' : '<option value="">区域を選んでください</option>') + areaOptions(def) + '</select><div class="note">現在選択中の区域に追加します。ほかの区域に追加したい場合は、区域を変更してください。</div>' +
      '<label>部屋をまとめて作成</label><div class="gen"><div><label>階数</label><input id="nbF" type="number" value="2"></div><div><label>1階の部屋数</label><input id="nbP" type="number" value="4"></div><div><label>開始番号</label><input id="nbS" type="number" value="1"></div></div><div class="prev" id="nbPrev"></div>' +
      '<div class="note">部屋はあとから「部屋を追加」でも足せます。部屋なしで作る場合は、階数を0にしてください。</div>', '追加する', function () {
        var name = ($('#nbN').value || '').trim(), area = $('#nbA').value; if (!name) throw new Error('建物名を入力してください。'); if (!area) throw new Error('区域を選んでください。');
        var rooms = genRooms(num('nbF', 0, 0, 30), num('nbP', 0, 0, 30), num('nbS', 1, 0, 99));
        return api('createBuilding', { areaId: area, buildingName: name, lat: lat, lng: lng, rooms: rooms }).then(function (r) {
          if (E.tmp) { rm(E.tmp); E.tmp = null; }
          if (area !== S.cur && S.cur) { toast('建物を追加しました(「' + areaName(area) + '」)。'); return; }
          localAdd(area, { buildingId: r.buildingId, buildingName: name, lat: lat, lng: lng }, rooms);
          afterCreate([area], r.buildingId);
        });
      });
    modal.onCancel = function () { if (E.tmp) { rm(E.tmp); E.tmp = null; } };
    var upd = function () {
      var rs = genRooms(num('nbF', 0, 0, 30), num('nbP', 0, 0, 30), num('nbS', 1, 0, 99)), el = $('#nbPrev'); if (!el) return;
      if (!rs.length) { el.textContent = '部屋は作成しません'; return; }
      var by = {}; rs.forEach(function (r) { (by[r.floor] = by[r.floor] || []).push(r.roomName); });
      el.textContent = Object.keys(by).map(function (f) { var l = by[f]; return f + '階: ' + l[0] + (l.length > 1 ? '〜' + l[l.length - 1] : ''); }).join(' / ') + '（計' + rs.length + '部屋）';
    };
    ['nbF', 'nbP', 'nbS'].forEach(function (id) { $('#' + id).oninput = upd; }); upd();
  }

  // ---------- 一軒家をまとめて追加する ----------
  function addHousePoint(lat, lng) {
    var p = { lat: lat, lng: lng }, n = E.pts.length + 1;
    p.m = L.marker([lat, lng], { draggable: true, icon: numIcon(n) }).addTo(map());
    p.m.on('dragend', function (e) { var q = e.target.getLatLng(); p.lat = q.lat; p.lng = q.lng; });
    E.pts.push(p); paint();
  }
  function houseDialog() {
    if (!E.pts.length) return;
    var rows = E.pts.map(function (p, i) {
      var a = S.cur || areaAt(p.lat, p.lng) || '';
      return '<div class="hrow"><b>' + (i + 1) + '</b><input data-hn="' + i + '" maxlength="60" placeholder="名前(空のままでもOK)"><select data-ha="' + i + '">' + (a ? '' : '<option value="">区域を選ぶ</option>') + areaOptions(a) + '</select></div>';
    }).join('');
    modal('一軒家を' + E.pts.length + '軒追加', '<div class="note">現在選択中の区域以外に追加したい場合は、区域を変更してください。名前は空のままでも登録できます。</div><div style="max-height:46vh;overflow:auto">' + rows + '</div>', '追加する', function () {
      var items = E.pts.map(function (p, i) {
        var nm = (document.querySelector('[data-hn="' + i + '"]').value || '').trim(), ar = document.querySelector('[data-ha="' + i + '"]').value;
        if (!ar) throw new Error((i + 1) + '軒目の区域を選んでください。');
        return { areaId: ar, buildingName: nm, lat: p.lat, lng: p.lng };
      });
      return api('createBuildings', { items: items }).then(function (r) {
        var areas = items.map(function (x) { return x.areaId; }); items.forEach(function (x, i) { if (r && r.buildingIds && r.buildingIds[i]) localAdd(x.areaId, { buildingId: r.buildingIds[i], buildingName: x.buildingName, lat: x.lat, lng: x.lng }, []); });
        endMode(); paint(); toast(items.length + '軒の一軒家を追加しました。'); redraw();
      });
    });
  }

  // ---------- 新しい区域の枠を描く ----------
  function clearAv() { E.avLayers.forEach(rm); E.avLayers = []; }
  function drawAv() {
    clearAv(); if (!map()) return;
    if (E.av.length >= 2) E.avLayers.push(L.polygon(E.av.map(function (p) { return [p.lat, p.lng]; }), { color: '#ef6c00', weight: 3, fillOpacity: 0.12 }).addTo(map()));
    E.av.forEach(function (p, i) {
      var m = L.marker([p.lat, p.lng], { draggable: true, icon: numIcon(i + 1) }).addTo(map());
      m.on('dragend', function (e) { var q = e.target.getLatLng(); p.lat = q.lat; p.lng = q.lng; drawAvLine(); });
      E.avLayers.push(m);
    });
  }
  function drawAvLine() { var keep = E.avLayers.filter(function (l) { return l.kind === 'marker'; }); E.avLayers.filter(function (l) { return l.kind !== 'marker'; }).forEach(rm); E.avLayers = keep; if (E.av.length >= 2) E.avLayers.push(L.polygon(E.av.map(function (p) { return [p.lat, p.lng]; }), { color: '#ef6c00', weight: 3, fillOpacity: 0.12 }).addTo(map())); }
  function ringGeom(pts) { var r = pts.map(function (p) { return [p.lng, p.lat]; }); r.push(r[0].slice()); return { type: 'Polygon', coordinates: [r] }; }
  function areaDialog() {
    if (E.av.length < 3) { toast('3点以上置いてください。'); return; }
    var kind = E.areaKind || 'K', ac = aptCats(), ttl = { P: '親区域を追加', K: '子区域を追加', A: (ac.length === 1 ? ac[0].name : 'アパート') + '区域を追加' }[kind], CN = SADO.catNames(), pars = parentsList().slice().sort(function (a, b) { return (CN.indexOf(SADO.catName(a)) - CN.indexOf(SADO.catName(b))) || nat(a.areaName, b.areaName); }), h = '<label>区域名</label><input id="naN" maxlength="30" placeholder="' + (kind === 'P' ? '例: 007 羽吉' : kind === 'K' ? '例: 007-1' : '例: A01 両津') + '">';
    if (kind === 'P') h += '<label>区分</label><select id="naC">' + kCats().map(function (c) { return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>'; }).join('') + '</select>';
    else if (kind === 'K') h += '<label>所属する親区域</label><select id="naP"><option value="">親区域を選んでください</option>' + pars.filter(function (p) { return !SADO.isAptName(SADO.catName(p)); }).map(function (p) { return '<option value="' + esc(p.areaId) + '">' + esc(SADO.catName(p)) + ' / ' + esc(p.areaName) + '</option>'; }).join('') + '</select><div class="note">区分は、親区域と同じになります。</div>';
    else h += ac.length > 1 ? '<label>区分</label><select id="naA">' + ac.map(function (c) { return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>'; }).join('') + '</select>' : '<div class="note">区分は「' + esc((ac[0] || { name: 'アパート' }).name) + '」になります。</div>';
    modal(ttl, h + '<div class="note">描いた枠(' + E.av.length + '点)がこの区域の境界線になります。建物は、区域を選んでから「＋一軒家」「＋集合住宅」で追加できます。</div>', '追加する', function () {
      var name = ($('#naN').value || '').trim(); if (!name) throw new Error('区域名を入力してください。');
      var body = { areaName: name, boundary: ringGeom(E.av) };
      if (kind === 'P') { body.category = $('#naC').value; body.asParent = true; }
      else if (kind === 'K') { body.parentId = $('#naP').value; if (!body.parentId) throw new Error('所属する親区域を選んでください。'); var pp = SADO.areaById(body.parentId); body.category = pp ? SADO.catName(pp) : (kCats()[0] || {}).name; }
      else { body.category = $('#naA') ? $('#naA').value : (ac[0] || { name: 'アパート' }).name; }
      return api('addArea', body).then(function () {
        endMode(); paint(); toast('区域「' + name + '」を追加しました。'); SADO.refreshBootstrap().then(redraw);
      });
    });
  }

  // ---------- 境界線を直す ----------
  function clearBd() { if (E.bd) { (E.bd.layers || []).forEach(rm); E.bd.layers = []; } }
  function startBound(areaId) {
    if (!areaId) throw new Error('先に区域を選んでください。');
    var f = SADO.frameFeatures().filter(function (x) { return x.areaId === areaId; })[0], geom = f && f.geometry;
    if (!geom) { // まだ枠がない区域(アパートなど): 建物の位置のまわりに四角い枠を置いて、そこから直す
      var bs = ((S.data[areaId] || {}).buildings || []).filter(function (b) { return b.lat !== '' && b.lat != null && isFinite(b.lat) && isFinite(b.lng); }), la = bs.map(function (b) { return +b.lat; }), ln = bs.map(function (b) { return +b.lng; }), c = map().getCenter(), m = 0.0004;
      var y0 = (la.length ? Math.min.apply(null, la) : c.lat) - m, y1 = (la.length ? Math.max.apply(null, la) : c.lat) + m, x0 = (ln.length ? Math.min.apply(null, ln) : c.lng) - m, x1 = (ln.length ? Math.max.apply(null, ln) : c.lng) + m;
      geom = { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] }; E.bd0 = true;
    }
    var g = JSON.parse(JSON.stringify(geom)), polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
    var rings = polys.map(function (p) { var r = p[0].map(function (c) { return { lat: c[1], lng: c[0] }; }); r.pop(); return r; });
    E.bd = { areaId: areaId, name: areaName(areaId), geom: g, rings: rings, undo: E.bd0 ? [JSON.stringify(rings)] : [], layers: [] }; E.bd0 = false; E.bd.last = JSON.stringify(rings);
    SADO.drawFrames(); drawBd(); paint();
    try { var b = L.latLngBounds(rings[0].map(function (p) { return [p.lat, p.lng]; })); map().fitBounds(b, { padding: [40, 40] }); } catch (e) {}
  }
  function bdChanged() { E.bd.undo.push(E.bd.last); E.bd.last = JSON.stringify(E.bd.rings); drawBd(); paint(); }
  function drawBd() {
    if (!E.bd) return; clearBd(); var L_ = E.bd.layers;
    E.bd.rings.forEach(function (ring) {
      L_.push(L.polygon(ring.map(function (p) { return [p.lat, p.lng]; }), { color: '#ef6c00', weight: 3, fillOpacity: 0.1, interactive: false }).addTo(map()));
      ring.forEach(function (p, i) {
        var v = L.marker([p.lat, p.lng], { draggable: true, icon: L.divIcon({ className: '', html: '<div class="edv"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }) }).addTo(map());
        v.on('dragend', function (e) { var q = e.target.getLatLng(); p.lat = q.lat; p.lng = q.lng; bdChanged(); });
        v.on('click', function () { if (ring.length <= 3) { toast('これ以上、点を減らせません(3点まで)。'); return; } ring.splice(i, 1); bdChanged(); toast('角を1つ削除しました。「戻す」で取り消せます。', 1500); });
        v._bdv = true; L_.push(v);
        var q = ring[(i + 1) % ring.length], mid = { lat: (p.lat + q.lat) / 2, lng: (p.lng + q.lng) / 2 };
        var mm = L.marker([mid.lat, mid.lng], { icon: L.divIcon({ className: '', html: '<div class="edm"></div>', iconSize: [12, 12], iconAnchor: [6, 6] }) }).addTo(map());
        mm.on('click', function () { ring.splice(i + 1, 0, mid); bdChanged(); }); mm._bdm = true; L_.push(mm);
      });
    });
  }
  function saveBoundCore() { // 枠の保存(通信)。成功したら、枠の編集を終えて地図を描き直す
    var g = E.bd.geom, polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates, nm = E.bd.name;
    E.bd.rings.forEach(function (ring, k) { var r = ring.map(function (p) { return [p.lng, p.lat]; }); r.push(r[0].slice()); polys[k][0] = r; });
    return api('saveAreaBoundary', { areaId: E.bd.areaId, geometry: g }).then(function (r) {
      var mv = r && r.moved || 0; endMode();
      toast('「' + nm + '」の境界線を保存しました。' + (mv ? mv + '件の建物の区域を、枠にあわせて自動で変えました。' : ''), mv ? 4000 : 2000);
      return SADO.refreshBootstrap().then(function () { return mv && S.cur ? SADO.reloadCur() : 0; });
    });
  }
  function saveBound() {
    if (!E.bd || !E.bd.undo.length) return;
    $('#edToolOk').disabled = true;
    saveBoundCore().then(function () { paint(); redraw(); }, function (e) { paint(); fail(e); });
  }

  // ---------- 戻す・確定 ----------
  function undo() {
    if (E.mode === 'house') { var p = E.pts.pop(); if (p) rm(p.m); paint(); }
    else if (E.mode === 'area') { E.av.pop(); drawAv(); paint(); }
    else if (E.mode === 'bound') { if (!E.bd || !E.bd.undo.length) return; E.bd.last = E.bd.undo.pop(); E.bd.rings = JSON.parse(E.bd.last); drawBd(); paint(); }
    else undoMove();
  }

  // ---------- 建物のシートの下に出す道具 ----------
  SADO.editRoom = function (roomId, patch) { // 編集者・区域係: 部屋名・階数の変更
    if (patch.roomName !== undefined && !patch.roomName) { toast('部屋名は空にできません。'); return; }
    var p = { roomId: roomId }; for (var k in patch) p[k] = patch[k];
    api('updateRoom', p).then(function () { toast('保存しました。', 1200); return SADO.reloadCur(); }, fail);
  };
  SADO.sheetTools = function (b) {
    var nr = SADO.roomsOf ? SADO.roomsOf(b.areaId || S.cur, b.buildingId).length : 0;
    return '<div class="tools edtools"><div class="flabel">この建物を編集</div><div class="row"><button class="btn small primary" data-act="ed:addRooms" data-v="' + esc(b.buildingId) + '">＋ 部屋を追加</button>' + (nr >= 2 ? '<button class="btn small" data-act="ed:roomOrder" data-v="' + esc(b.buildingId) + '">部屋の並び順</button>' : '') + '<button class="btn small danger" data-act="ed:delB" data-v="' + esc(b.buildingId) + '">この建物を削除</button></div>' +
      '<div class="row" style="margin-top:8px"><span class="note">別の区域へ移す</span><select id="bArea">' + areaOptions(S.cur) + '</select><button class="btn small" data-act="ed:moveB" data-v="' + esc(b.buildingId) + '">移す</button></div></div>';
  };
  // 部屋の並び順: 階ごとに、↑↓で順番を入れ替えて保存する(建物の詳細に出る順番。全員の端末で同じ順になる)
  function roomOrderDialog(bid) {
    var d = S.data[S.cur], b = d && d.buildings.filter(function (x) { return x.buildingId === bid; })[0]; if (!b) return;
    var groups = SADO.floorGroups(b, SADO.roomsOf(b.areaId || S.cur, bid)).map(function (g) { return { floor: g.floor, ids: g.rooms.map(function (r) { return r.roomId; }), name: g.rooms.reduce(function (m, r) { m[r.roomId] = r.roomName || '(部屋名なし)'; return m; }, {}) }; });
    var draw = function () {
      $('#roList').innerHTML = groups.map(function (g, gi) {
        return '<div class="ro-fl">' + (g.floor === '不明' ? '階数不明' : esc(g.floor) + '階') + '</div>' + g.ids.map(function (id, i) {
          return '<div class="ro-row"><span class="ro-n">' + (i + 1) + '</span><b class="ro-nm">' + esc(g.name[id]) + '</b><button class="btn small" data-ro="up" data-g="' + gi + '" data-i="' + i + '"' + (i ? '' : ' disabled') + ' aria-label="上へ">↑</button><button class="btn small" data-ro="down" data-g="' + gi + '" data-i="' + i + '"' + (i < g.ids.length - 1 ? '' : ' disabled') + ' aria-label="下へ">↓</button></div>';
        }).join('');
      }).join('');
    };
    modal('部屋の並び順', '<div class="note">建物の詳細に出る部屋の順番です。↑↓で、同じ階の中で入れ替えます(階の順番は変わりません)。保存すると、全員の端末で同じ順になります。</div><div id="roList" class="ro-list"></div>' +
      (b.roomOrder === 'manual' ? '<div class="row" style="margin-top:8px"><button class="btn small" id="roReset">部屋名の番号順に戻す</button></div>' : ''), '保存', function () {
      var ids = [].concat.apply([], groups.map(function (g) { return g.ids; }));
      return api('setRoomOrder', { buildingId: bid, ids: ids }).then(function () { toast('部屋の並び順を保存しました。', 1500); return SADO.reloadCur(); });
    });
    draw();
    $('#roList').onclick = function (ev) {
      var t = ev.target.closest && ev.target.closest('[data-ro]'); if (!t || t.disabled) return;
      var g = groups[Number(t.getAttribute('data-g'))], i = Number(t.getAttribute('data-i')), j = t.getAttribute('data-ro') === 'up' ? i - 1 : i + 1; if (!g || j < 0 || j >= g.ids.length) return;
      var x = g.ids[i]; g.ids[i] = g.ids[j]; g.ids[j] = x; draw();
    };
    var rb = $('#roReset'); if (rb) rb.onclick = function () {
      rb.disabled = true; api('setRoomOrder', { buildingId: bid, reset: true }).then(function () { var m = $('#modal'); if (m) m.parentNode.removeChild(m); toast('部屋名の番号順に戻しました。', 1500); return SADO.reloadCur(); })['catch'](function (e) { rb.disabled = false; fail(e); });
    };
  }
  function addRoomsDialog(bid) {
    modal('部屋を追加', '<label>部屋番号</label><input id="arN" placeholder="例：101-105, 201, 202"><label>階(空欄なら部屋番号から自動で判定)</label><input id="arF" maxlength="10" placeholder="例：1"><div class="prev" id="arPrev"></div>' +
      '<div class="note">「101-105」のように書くと、101〜105をまとめて追加できます。すでにある部屋番号は追加されません。</div>', '追加する', function () {
        var names = parseRoomNames($('#arN').value), fl = ($('#arF').value || '').trim(); if (!names.length) throw new Error('部屋番号を入力してください。');
        return api('addRooms', { buildingId: bid, rooms: names.map(function (n) { return { roomName: n, floor: fl || floorOf(n) }; }) }).then(function (n) {
          toast(n ? n + '部屋を追加しました。' : '追加できる部屋がありません(すべて登録済みです)。'); SADO.reloadCur()['catch'](fail);
        });
      });
    $('#arN').oninput = function () { var ns = parseRoomNames(this.value); $('#arPrev').textContent = ns.length ? ns.length + '部屋: ' + ns.slice(0, 12).join(', ') + (ns.length > 12 ? ' …' : '') : ''; };
  }

  // ---------- 複数選択(建物をまとめて選んで、まとめて削除) ----------
  function selIds() { return Object.keys(E.sel).filter(function (k) { return E.sel[k]; }); }
  function setSel(bid, on) {
    if (on) E.sel[bid] = true; else delete E.sel[bid];
    var m = E.mk[bid], el = m && m.getElement && m.getElement(), pin = el && el.querySelector('.edpin2'); if (pin) pin.classList.toggle('sel', !!on);
  }
  SADO.multiTap = function (bid) { // 建物の丸・ピンを押したとき、複数選択中なら選択を切り替える(trueを返すと、建物詳細は開かない)
    if (!E.on || E.mode !== 'multi') return false;
    setSel(bid, !E.sel[bid]); paint(); return true;
  };
  var bx = null;
  function boxDown(ev) {
    if (!E.box || E.mode !== 'multi' || (ev.button !== undefined && ev.button > 0)) return;
    var c = map().getContainer(); if (ev.target.closest && ev.target.closest('.leaflet-control,.leaflet-control-container')) return;
    ev.preventDefault(); ev.stopPropagation();
    var r = c.getBoundingClientRect(), el = document.createElement('div'); el.className = 'edbox'; c.appendChild(el);
    bx = { x0: ev.clientX - r.left, y0: ev.clientY - r.top, x1: ev.clientX - r.left, y1: ev.clientY - r.top, el: el, id: ev.pointerId, r: r };
    try { c.setPointerCapture(ev.pointerId); } catch (x) {}
    boxDraw();
  }
  function boxDraw() { if (!bx) return; var l = Math.min(bx.x0, bx.x1), t = Math.min(bx.y0, bx.y1); bx.el.style.cssText = 'left:' + l + 'px;top:' + t + 'px;width:' + Math.abs(bx.x1 - bx.x0) + 'px;height:' + Math.abs(bx.y1 - bx.y0) + 'px'; }
  function boxMove(ev) { if (!bx || ev.pointerId !== bx.id) return; ev.preventDefault(); bx.x1 = ev.clientX - bx.r.left; bx.y1 = ev.clientY - bx.r.top; boxDraw(); }
  function boxUp(ev) {
    if (!bx || ev.pointerId !== bx.id) return; ev.preventDefault();
    var b = bx; bx = null; if (b.el.parentNode) b.el.parentNode.removeChild(b.el);
    var l = Math.min(b.x0, b.x1), r = Math.max(b.x0, b.x1), t = Math.min(b.y0, b.y1), btm = Math.max(b.y0, b.y1), n = 0;
    if (r - l < 6 && btm - t < 6) return; // ただのタップ(なぞっていない)は無視
    ((S.data[S.cur] || {}).buildings || []).forEach(function (x) {
      if (x.lat == null || x.lat === '' || x.lng == null || !isFinite(x.lat) || !isFinite(x.lng)) return;
      var p = map().latLngToContainerPoint([+x.lat, +x.lng]);
      if (p.x >= l && p.x <= r && p.y >= t && p.y <= btm && !E.sel[x.buildingId]) { setSel(x.buildingId, true); n++; }
    });
    paint(); toast(n ? n + '件を選択に加えました。' : '囲んだ範囲に、新しく選べる建物はありません。', 1500);
  }
  function boxOn() { var c = map() && map().getContainer && map().getContainer(); if (!c) return; map().dragging.disable(); c.style.touchAction = 'none'; c.classList.add('boxing'); c.addEventListener('pointerdown', boxDown, true); c.addEventListener('pointermove', boxMove, true); c.addEventListener('pointerup', boxUp, true); c.addEventListener('pointercancel', boxUp, true); }
  function boxOff() { var c = map() && map().getContainer && map().getContainer(); if (!c) return; if (bx && bx.el.parentNode) bx.el.parentNode.removeChild(bx.el); bx = null; try { map().dragging.enable(); } catch (x) {} c.style.touchAction = ''; c.classList.remove('boxing'); c.removeEventListener('pointerdown', boxDown, true); c.removeEventListener('pointermove', boxMove, true); c.removeEventListener('pointerup', boxUp, true); c.removeEventListener('pointercancel', boxUp, true); }
  function boxToggle() { E.box = !E.box; if (E.box) boxOn(); else boxOff(); paint(); }
  function selAll() { ((S.data[S.cur] || {}).buildings || []).forEach(function (x) { if (x.lat != null && x.lat !== '' && isFinite(x.lat)) setSel(x.buildingId, true); }); paint(); }
  function selNone() { selIds().forEach(function (k) { setSel(k, false); }); E.sel = {}; paint(); }
  function restoreDialog() {
    if (!S.cur) return; var area = S.cur;
    toast('削除した建物を探しています…', 20000);
    api('getDataEdit', { areaId: area }).then(function (r) {
      toast('', 1);
      var gone = (r.buildings || []).filter(function (b) { return b.active === false || /^false$/i.test(String(b.active)); });
      if (!gone.length) { toast('この区域に、削除した建物はありません。', 2500); return; }
      var rows = gone.map(function (b, i) { return '<label class="chk" style="display:flex;align-items:center;gap:8px;padding:5px 0"><input type="checkbox" data-rs="' + esc(b.buildingId) + '" checked><span>' + esc(b.buildingName || '(名前なし)') + '</span></label>'; }).join('');
      modal('削除した建物を戻す', '<div class="note">戻す建物にチェックを入れてください(' + gone.length + '件)。部屋もいっしょに戻ります。</div><div style="max-height:44vh;overflow:auto">' + rows + '</div>', '戻す', function () {
        var ids = [].slice.call(document.querySelectorAll('[data-rs]')).filter(function (e) { return e.checked; }).map(function (e) { return e.getAttribute('data-rs'); });
        if (!ids.length) throw new Error('戻す建物を選んでください。');
        return api('setActiveMany', { kind: 'building', ids: ids, active: true }).then(function () { toast(ids.length + '件の建物を戻しました。'); return SADO.reloadCur().then(function () { paint(); }, fail); });
      });
    }, function (e) { toast('', 1); fail(e); });
  }
  function delSel() {
    var ids = selIds(); if (!ids.length) return;
    var d = S.data[S.cur], names = ids.map(function (id) { var b = d.buildings.filter(function (x) { return x.buildingId === id; })[0]; return b ? (b.buildingName || '(名前なし)') : ''; }).filter(Boolean);
    modal('選んだ建物を削除', '<div>' + ids.length + '件の建物を削除します。地図と一覧に表示されなくなります(中の部屋もまとめて非表示になります)。あとから「削除済みを戻す」で元に戻せます。</div><div class="note" style="margin-top:6px;max-height:30vh;overflow:auto">' + names.slice(0, 30).map(esc).join('、') + (names.length > 30 ? ' ほか' + (names.length - 30) + '件' : '') + '</div>', '削除する', function () {
      return api('setActiveMany', { kind: 'building', ids: ids, active: false }).then(function (n) {
        var gone = {}; ids.forEach(function (id) { gone[id] = 1; delete E.pend[id]; });
        d.buildings = d.buildings.filter(function (x) { return !gone[x.buildingId]; }); d.rooms = d.rooms.filter(function (x) { return !gone[x.buildingId]; });
        E.undo = E.undo.filter(function (u) { return !gone[u.bid]; }); E.sel = {}; stash(); toast(ids.length + '件の建物を削除しました。'); redraw(); paint();
      });
    }, true);
  }

  SADO.onEditClick = function (act, t, v) {
    if (act.indexOf('ed:') !== 0) return;
    switch (act.slice(3)) {
      case 'toggle': toggle(); break;
      case 'addB': setMode('apt'); break;
      case 'addH': setMode('house'); break;
      case 'addP': setMode('area', 'P'); break;
      case 'addK': setMode('area', 'K'); break;
      case 'addAA': setMode('area', 'A'); break;
      case 'bound': setMode('bound'); break;
      case 'multi': setMode('multi'); break;
      case 'box': boxToggle(); break;
      case 'selAll': selAll(); break;
      case 'selNone': selNone(); break;
      case 'delSel': delSel(); break;
      case 'restore': restoreDialog(); break;
      case 'toolOk': if (E.mode === 'house') houseDialog(); else if (E.mode === 'area') areaDialog(); else if (E.mode === 'bound') saveBound(); break;
      case 'undo': undo(); break;
      case 'save': save(); break;
      case 'saveQuit': save(true); break;
      case 'addRooms': addRoomsDialog(v); break;
      case 'roomOrder': roomOrderDialog(v); break;
      case 'delRoom':
        var r = S.data[S.cur].rooms.filter(function (x) { return x.roomId === v; })[0];
        if (r && window.confirm('部屋「' + r.roomName + '」を削除しますか？\n(入力済みの訪問状況も表示されなくなります)')) api('setActive', { kind: 'room', id: v, active: false }).then(function () { var d = S.data[S.cur]; d.rooms = d.rooms.filter(function (x) { return x.roomId !== v; }); stash(); toast('部屋を削除しました。'); redraw(); }, fail);
        break;
      case 'delB':
        var b = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === v; })[0];
        if (b && window.confirm('建物「' + b.buildingName + '」を削除しますか？\n地図と一覧に表示されなくなります。') && window.confirm('本当に削除しますか？(あとからスプレッドシートで元に戻すことはできます)'))
          api('setActive', { kind: 'building', id: v, active: false }).then(function () { var d = S.data[S.cur]; d.buildings = d.buildings.filter(function (x) { return x.buildingId !== v; }); d.rooms = d.rooms.filter(function (x) { return x.buildingId !== v; }); stash(); SADO.closeSheet(); toast('建物を削除しました。'); redraw(); }, fail);
        break;
      case 'moveB':
        var to = $('#bArea').value; if (!to || to === S.cur) { toast('別の区域を選んでください。'); break; }
        api('setBuildingArea', { buildingId: v, areaId: to }).then(function () { var d = S.data[S.cur]; d.buildings = d.buildings.filter(function (x) { return x.buildingId !== v; }); d.rooms = d.rooms.filter(function (x) { return x.buildingId !== v; }); stash(); SADO.closeSheet(); toast('区域を変更しました。'); redraw(); }, fail);
        break;
    }
  };
  paint();
})();
