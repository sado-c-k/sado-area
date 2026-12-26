/* 佐渡住宅GAS: 編集モード(区域係だけ)。地図の上で、建物の追加(集合住宅・一軒家)・ピンの移動・部屋の追加と削除・建物の削除・区域の変更、
   新しい区域の追加と、区域の境界線の変更ができる。
   佐渡アパートGASの「管理者モード→編集モード」と同じ流れ: ✐で入る → 変更は「保存」で反映 → 「戻す」で1つずつ取り消し → 「終了」 */
(function () {
  'use strict';
  var SADO = window.SADO, esc = SADO.esc, $ = SADO.$, api = SADO.api, toast = SADO.toast, S = SADO.S;
  // mode: null / 'apt'(集合住宅の位置を選ぶ) / 'house'(一軒家を何軒か置く) / 'area'(新しい区域の枠を描く) / 'bound'(枠の形を直す)
  var E = { on: false, pend: {}, undo: [], mode: null, areaKind: '', tmp: null, pts: [], av: [], avLayers: [], bd: null, sel: {}, box: false, mk: {}, sh: null, rd: null, rdHw: 'path', dels: [], wait: 0 }; // dels: 削除・灰色にしたもの(戻すための控え) [{ t: 時刻, k: b 建物 / g 灰色 / r 部屋 / rd 道路, area, items }]

  function map() { return SADO.map; }
  function isAdmin() { return !!(S.user && S.user.role === 'admin'); }
  function canEdit() { return !!(S.user && (S.user.role === 'admin' || S.user.role === 'maintainer')); } // 編集者は、区域の追加・境界線の変更はできない
  function fail(e) { toast(e && e.message ? e.message : String(e), 6000); }
  function count() { return Object.keys(E.pend).length; }
  // 保存したあと、地図への反映に数秒かかるので、終わるまで「反映中」を出す
  // 保存したあとの地図は、サーバーから読み直さず、手元のデータを書き換えてすぐ反映する(アクセスを増やさない)
  function stash() { S.editedAt = Date.now(); try { if (S.cur && S.data[S.cur]) SADO.idb.set('area', S.cur, S.data[S.cur]); } catch (e) {} }
  function localAdd(areaId, nb, rooms) {
    var d = S.data[areaId]; if (!d) return; var bo = { buildingId: nb.buildingId, buildingName: nb.buildingName || '', lat: nb.lat, lng: nb.lng, buildingMemo: '' }; if (nb.sh) bo.sh = nb.sh; d.buildings.push(bo);
    var rl = (rooms && rooms.length) ? rooms : [{ roomName: '（建物）', floor: '' }];
    rl.forEach(function (r, i) { d.rooms.push({ roomId: r.roomId || nb.buildingId + '-' + (i + 1), buildingId: nb.buildingId, roomName: r.roomName, tenant: '', floor: r.floor || '', sortOrder: i + 1, mark: '', status: 'unvisited', memo: '', updatedAt: '', updatedBy: '' }); });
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
  function areasAt(lat, lng, shownOnly) { // その場所にある区域(親区域は除く)。shownOnly: 右下のスイッチで消した区分の区域は選ばない(重なった枠から選びやすくする)
    return (SADO.frameFeatures ? SADO.frameFeatures() : []).filter(function (f) { var a = SADO.areaById(f.areaId); return a && !a.isParent && (!shownOnly || !SADO.frameShown || SADO.frameShown(a)) && inGeom(lat, lng, f.geometry); }).map(function (f) { return f.areaId; });
  }
  function areaAt(lat, lng, shownOnly) { return areasAt(lat, lng, shownOnly)[0] || ''; }
  function parOf(id) { var a = id && SADO.areaById(id), p = a && a.parentId && SADO.areaById(a.parentId); return p && p.isParent ? p.areaId : ''; } // 子区域 → その親区域
  function parentAt(lat, lng, pref) { // その場所にある親区域。pref: 重なっているときに優先する親区域
    var l = SADO.parentFrames().filter(function (f) { var a = SADO.areaById(f.areaId); return a && (!SADO.frameShown || SADO.frameShown(a)) && inGeom(lat, lng, f.geometry); }).map(function (f) { return f.areaId; }); return l.indexOf(pref) >= 0 ? pref : l[0] || '';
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
    multi: '建物をタップで選ぶ・外す。\n「四角で選ぶ」で、範囲をまとめて選べます。',
    draw: '建物の角を、地図で順番にタップ(3点以上)。\n1か所だけタップして「四角を置く」を押すと、標準の大きさの四角になります。',
    shape: '白い点 → ドラッグで角を動かす・タップで角を消す / 小さい点 → タップで角を増やす\n青い丸 → 建物ごと動かす / 緑の丸 → 回す',
    gray: 'だいだい色の建物をタップで選ぶ・外す。\n「四角で選ぶ」で、範囲をまとめて選べます。',
    road: '直したい道路を、地図でタップしてください。\n新しい道路は「＋道路を描く」を押します。',
    roadDraw: '道路の通り道を、地図で順番にタップ。ほかの道路の近くをタップすると、そこにつながります。\n種類を選んで「確定」を押します。',
    roadEdit: '白い点 → ドラッグで動かす・タップで消す / 小さい点 → タップで点を増やす\n「先へ延ばす」→ 地図をタップすると、近いほうの端から延びます。',
    bound: '点をドラッグ → 角を動かす / タップ → 角を消す / 小さい点をタップ → 角を増やす'
  };
  var TIGHT = '\n短い辺の小さい点は、地図を拡大すると出ます。';
  function curCat() { var a = S.cur && SADO.areaById(S.cur); return a ? SADO.catName(a) : ''; }
  function aptCats() { return SADO.cats().filter(function (c) { return c.kind === 'A'; }); }
  function kCats() { return SADO.cats().filter(function (c) { return c.kind !== 'A'; }); }
  function boundHint() {
    var l = bdMoved(), n = l.length; return HINT.bound + (n ? '\n★ つながっている枠 ' + n + '個も一緒に変わります(青い線): ' + l.slice(0, 3).map(function (f) { return f.name; }).join('、') + (n > 3 ? ' ほか' : '') : topoOn() ? '\n青いふちの点は、となりの枠とつながっています(一緒に動きます)。' : '') + (E.bd && E.bd.tight ? '\n小さい点は、地図を拡大すると出ます。' : '');
  }
  function paint() {
    var adm = isAdmin(); $('#edRow1').classList.toggle('hidden', !adm || !!(S.cur && E.mode !== 'area'));
    var par = !S.cur && S.ePar && SADO.areaById(S.ePar) ? S.ePar : ''; // 親区域だけを選んでいるとき: 1行目は「＋子区域」「境界変更」
    $('#editFrame').classList.toggle('hidden', !E.on);
    $('#editBar').classList.toggle('hidden', !E.on);
    $('#editBar').classList.toggle('adding', !!E.mode); document.body.classList.toggle('editing', E.on);
    // 2行目: 国仲・遠方の区域を選んでいるとき「一軒家」「集合住宅」/ アパートの区域を選んでいるとき「アパート」
    var cat = curCat(), apt = SADO.isAptName(cat), r2 = !!(S.cur && cat);
    $('#edRow2').classList.toggle('hidden', !r2); $('#edHouseBtn').classList.toggle('hidden', apt); $('#edAddBtn').textContent = apt ? '＋' + cat : '＋集合住宅';
    var ac = aptCats(); $('#edAptAreaBtn').textContent = '＋' + (ac.length === 1 ? ac[0].name : 'アパート') + '区域'; $('#edAptAreaBtn').classList.toggle('hidden', !ac.length || !!par); $('#edParBtn').classList.toggle('hidden', !kCats().length || !!par); $('#edPBoundBtn').classList.toggle('hidden', !par); $('#edPBoundBtn').classList.toggle('on', E.mode === 'bound'); $('#edKidBtn').classList.toggle('hidden', !kCats().length);
    $('#edBoundBtn').classList.toggle('hidden', !adm); $('#edMultiBtn').classList.toggle('on', E.mode === 'multi'); $('#edMultiRow').classList.toggle('hidden', E.mode !== 'multi'); if (E.mode === 'multi') { var sn = selIds().length; $('#edMultiInfo').textContent = '選択 ' + sn + '件'; $('#edDelSelBtn').disabled = !sn; $('#edDelSelBtn').textContent = '削除' + (sn ? '(' + sn + ')' : ''); $('#edGraySelBtn').classList.toggle('hidden', !(SADO.shapeMode && SADO.shapeMode())); $('#edGraySelBtn').disabled = !sn; $('#edBoxBtn').classList.toggle('on', E.box); $('#edBoxBtn').textContent = E.box ? '四角で選ぶ:オン' : '四角で選ぶ'; } $('#edAddBtn').classList.toggle('on', E.mode === 'apt' || (E.mode === 'shape' && !E.sh.bid && E.sh.kind === 'apt')); $('#edHouseBtn').classList.toggle('on', E.mode === 'house' || (E.mode === 'shape' && !E.sh.bid && E.sh.kind === 'house')); $('#edBoundBtn').classList.toggle('on', E.mode === 'bound');
    $('#edParBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'P'); $('#edKidBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'K'); $('#edAptAreaBtn').classList.toggle('on', E.mode === 'area' && E.areaKind === 'A');
    var gOk = !!(r2 && SADO.shapeMode && SADO.shapeMode() && S.settings && S.settings.showOtherBuildings), gN = gsList().length; $('#edGrayBtn').classList.toggle('hidden', !gOk); $('#edGrayBtn').classList.toggle('on', E.mode === 'gray'); $('#edGrayRow').classList.toggle('hidden', E.mode !== 'gray'); if (E.mode === 'gray') { $('#edGrayInfo').textContent = '選択 ' + gN + '軒' + (E.gsN ? '(灰色の建物 ' + E.gsN + '軒)' : ''); $('#edGrayOk').disabled = !gN; $('#edGrayOk').textContent = '記録する建物にする' + (gN ? '(' + gN + ')' : ''); $('#edGBoxBtn').classList.toggle('on', E.box); $('#edGBoxBtn').textContent = E.box ? '四角で選ぶ:オン' : '四角で選ぶ'; }
    var tool = $('#edToolRow'), n;
    paintRd(r2); tool.classList.toggle('hidden', !(E.mode === 'house' || E.mode === 'area' || E.mode === 'bound' || E.mode === 'shape')); $('#edSqBtn').classList.toggle('hidden', !(E.mode === 'shape' && shN() >= 4));
    [['#edSnapBtn', snKind(), E.mode === 'area' || E.mode === 'bound' || E.mode === 'shape'], ['#edTopoBtn', 't', E.mode === 'bound' && topoCan()], ['#edRdSnapBtn', 'r', true]].forEach(function (x) { var b = $(x[0]); b.classList.toggle('hidden', !x[2]); b.classList.toggle('on', !!TOOL[x[1]]); b.setAttribute('aria-pressed', TOOL[x[1]] ? 'true' : 'false'); });
    if (E.mode === 'house') { n = E.pts.length; $('#edToolInfo').textContent = '一軒家 ' + n + '軒'; $('#edToolOk').textContent = '確定'; $('#edToolOk').disabled = !n; }
    else if (E.mode === 'area') { n = E.av.length; $('#edToolInfo').textContent = '角 ' + n + '点'; $('#edToolOk').textContent = '確定'; $('#edToolOk').disabled = n < 3; }
    else if (E.mode === 'bound') { $('#edToolInfo').textContent = E.bd ? '「' + E.bd.name + '」の枠' : ''; $('#edToolOk').textContent = '枠を保存'; $('#edToolOk').disabled = !(E.bd && E.bd.undo.length); }
    else if (E.mode === 'shape') { n = shN(); $('#edToolInfo').textContent = E.sh.bid ? '「' + (E.sh.name || '名前なし') + '」の形' : (E.sh.kind === 'apt' ? '集合住宅' : '一軒家') + ' 角 ' + n + '点'; $('#edToolOk').textContent = E.sh.bid ? '形を保存' : n === 1 ? '四角を置く' : '確定'; $('#edToolOk').disabled = E.sh.bid ? !E.sh.undo.length : !(n === 1 || n >= 3); }
    var canUndo = E.mode === 'road' ? rdDirty() : E.mode === 'shape' ? E.sh.undo.length : E.mode === 'house' ? E.pts.length : E.mode === 'area' ? E.av.length : E.mode === 'bound' ? (E.bd && E.bd.undo.length) : E.undo.length;
    $('#edUndoBtn').disabled = !(canUndo || E.dels.length) || !!E.wait;
    var dirty = !!(count() || E.pts.length || E.av.length || (E.bd && E.bd.undo.length) || shDirty() || rdDirty()); // 何も編集していないときは「終了」だけ
    $('#edSaveBtn').classList.toggle('hidden', !dirty); $('#edQuitBtn').textContent = dirty ? '保存せずに終了' : '終了';
    $('#edSaveBtn').textContent = '保存して終了' + (count() ? '（' + count() + '）' : '');
    var hint = (E.mode === 'area' ? ({ P: '親区域(大きな区域)の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。', K: '子区域(小さな区域)の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。', A: (aptCats().length === 1 ? aptCats()[0].name : 'アパート') + '区域の枠の角を、地図で順番にタップ(3点以上)。\n置き終わったら「確定」を押します。' }[E.areaKind]) : '') || (E.mode === 'shape' && E.sh.draw && shN() < 3 ? HINT.draw : '') || (E.mode === 'shape' && E.sh.draw ? '地図をタップ → 角を足す。できたら「確定」\n' + HINT.shape + (E.sh.tight ? TIGHT : '') : E.mode === 'shape' && E.sh.tight ? HINT.shape + TIGHT : '') || (E.mode === 'road' && E.rd ? (E.rd.id ? HINT.roadEdit : HINT.roadDraw) + (E.rd.many ? '\n地図を拡大すると、点が出ます。' : '') : '') || (E.mode === 'bound' ? boundHint() : '') || HINT[E.mode || 'none'] || (E.on && !E.mode && S.cur && SADO.shapeMode && SADO.shapeMode() ? '建物をタップすると、名前・メモ・部屋・形を直せます。灰色の建物は、タップして記録する建物にできます。' : '') || (E.on && !E.mode && par ? '親区域を選んでいます。枠の中をもう一度タップすると、子区域を選べます。' + (adm ? '\n「境界変更」で、親区域の枠を直せます。' : '') : '') || (E.on && !E.mode && !S.cur ? '地図の枠の中をタップすると、親区域を選べます。\nもう一度タップすると、その中の子区域を選べます。' : ''); if (E.dels.length) { var dl = dLists(E.dels), dt = dText(dl); hint = '★ ' + (dt ? '削除した' + dt : '') + (dl.g.length ? (dt ? 'と、' : '') + '灰色にした建物 ' + dl.g.length + '軒の訪問の記録' : '') + 'は、「終了」すると完全に消えます。「戻す」で取り消せます。' + (hint && (E.mode || !S.cur) ? '\n' + hint : ''); } $('#editHint').textContent = hint; $('#editHint').classList.toggle('hidden', !hint);
  }
  function redraw() { SADO.drawFrames(); if (S.cur) { SADO.drawBuildings(false); SADO.renderSheet(); } }
  SADO.hideFrame = function (id) { return !!(E.bd && (E.bd.areaId === id || E.bd.ch[id])); };

  // ---------- 入る・終了する ----------
  function toggle(force) {
    if (!E.on) {
      if (!canEdit()) return;
      if (!S.online) { toast('編集モードは、電波のあるところで使います。'); return; }
      S.ePar = ''; SADO.clearArea(); // 編集モードに入るときは、選ばれていた区域をいったん解除する(地図の表示は変えない)
      E.on = true; S.edit = true; try { if (SADO.MapRot) SADO.MapRot.syncEditLock(); } catch (x) {} map().on('click', onMap); map().on('zoomend', zoomSh); map().on('moveend', viewRd); map().on('moveend', viewBd); /* 回す丸の位置を、拡大率に合わせる */ paint(); redraw(); toast('編集モードにしました。', 1500); return;
    }
    if (!force && (count() || E.pts.length || E.av.length || (E.bd && E.bd.undo.length) || shDirty() || rdDirty()) && !window.confirm('保存していない変更があります。捨てて終了しますか？')) return;
    endMode(); map().off('click', onMap); map().off('zoomend', zoomSh); map().off('moveend', viewRd); map().off('moveend', viewBd); E.on = false; S.edit = false; S.ePar = ''; try { if (SADO.MapRot) SADO.MapRot.syncEditLock(); } catch (x) {} E.pend = {}; E.undo = [];
    paint(); redraw();
    finishDels(); // 削除・灰色にした分を、本当に片づける
    SADO.clearArea(); paint(); // 編集を終えたら、選ばれていた区域を解除する(保存していない動かし方は、次に区域を開いたとき元の位置で読み直される)
  }
  SADO.editToggle = function () { toggle(); };
  SADO.editBeforeClear = function () { // 編集中でも、左上の矢印で区域の選択を解除できるようにする
    if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); return false; }
    if ((E.pts.length || E.av.length || (E.bd && E.bd.undo.length) || shDirty() || rdDirty()) && !window.confirm('作業中の追加・枠や形の変更は保存されません。区域の選択を解除しますか？')) return false;
    endMode(); paint(); return true;
  };
  SADO.onAreaShown = function () { if (!E.on) return; if (S.cur) S.ePar = parOf(S.cur); paint(); };
  // ---------- 区域の選び方: 親区域 → 子区域 ----------
  // S.ePar: 編集モードで選んでいる親区域(子区域を選んでいるときは、その親区域)。親区域だけを選んでいるときは、S.cur は空のまま(建物は出さない)
  function setPar(pid) {
    var a = SADO.areaById(pid), kids = S.areas.filter(function (x) { return x.parentId === pid; }), f; if (!a) return; E.pend = {}; E.undo = []; endMode(); S.ePar = pid; SADO.clearArea();
    if (kids.length) SADO.fitArea(kids.map(function (k) { return k.areaId; })); else { f = SADO.parentFrames().filter(function (x) { return x.areaId === pid; })[0]; if (f) try { map().fitBounds(L.latLngBounds([].concat.apply([], ringsOf(f.geometry)).map(function (p) { return [p.lat, p.lng]; })), { padding: [20, 20] }); } catch (x) {} }
    toast('親区域「' + a.areaName + '」を選びました。' + (kids.length ? 'もう一度、枠の中をタップすると、子区域を選べます。' : 'この中に、子区域はまだありません。'), 3000);
  }
  SADO.editBack = function () { var p = S.cur ? parOf(S.cur) : ''; if (p) setPar(p); else { S.ePar = ''; SADO.clearArea(); } }; // 左上の矢印: 子区域 → 親区域 → 選択なし
  SADO.editPick = function (pid) { if (!SADO.editBeforeClear()) return; SADO.closePanels(); setPar(pid); }; // 一覧・検索から親区域を選んだとき
  function tapArea(ll) { // 何も選んでいないとき: 1回目のタップで親区域、2回目で子区域を選ぶ(アパート区域のように親区域がないものは、すぐ選ぶ)。同じ親区域の中なら、別の子区域へそのまま切り替えられる
    var hs = areasAt(ll.lat, ll.lng, true), cp = S.cur ? parOf(S.cur) : S.ePar || '', id = S.cur && cp && hs.indexOf(S.cur) >= 0 ? S.cur : (cp && hs.filter(function (h) { return parOf(h) === cp; })[0]) || hs[0] || '';
    if (S.cur && (!id || id === S.cur || SADO.isAptName(curCat())) && SADO.shapeMode && SADO.shapeMode()) { if (SADO.bldAt(ll.lat, ll.lng)) return; var gr = SADO.grayAt(ll.lat, ll.lng); if (gr) { grayDialog(gr); return; } }
    if (id && id === S.cur) return; var pid = id ? parOf(id) : parentAt(ll.lat, ll.lng, cp); if (!id && (!pid || pid === cp)) return;
    if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); return; }
    if (!pid || pid === cp) SADO.selectArea(id).then(paint); else setPar(pid);
  }
  SADO.onAreaChange = function () { if (E.on) { E.pend = {}; E.undo = []; endMode(); paint(); } };

  // ---------- ピン(点の建物)をドラッグで動かす ----------
  var GLYPH_H = '<svg viewBox="0 0 24 24" width="16" height="16" fill="#fff"><path d="M12 3 2 12h3v8h5v-5h4v5h5v-8h3z"/></svg>', GLYPH_A = '<svg viewBox="0 0 24 24" width="16" height="16" fill="#fff"><path d="M4 21V3h11v6h5v12h-6v-4h-3v4zM7 6v2h2V6zm0 4v2h2v-2zm0 4v2h2v-2zm9 1v2h2v-2zm0-4v2h2v-2z"/></svg>';
  SADO.editMarker = function (b) { // 集合住宅(青い四角+ビル)と一軒家(オレンジの丸+家)で、形と色を変える。名前があれば、下に出す
    var apt = SADO.isApt ? SADO.isApt(b) : false, nm = String(b.buildingName || '').trim();
    var m = L.marker([b.lat, b.lng], { draggable: E.mode !== 'multi', icon: L.divIcon({ className: '', html: '<div class="edpin2 ' + (apt ? 'apt' : 'house') + (E.sel[b.buildingId] ? ' sel' : '') + '">' + (apt ? GLYPH_A : GLYPH_H) + '</div>', iconSize: [28, 28], iconAnchor: [14, 14] }) });
    if (nm) m.bindTooltip(esc(nm), { permanent: true, direction: 'bottom', offset: [0, 12], className: 'edlabel' });
    E.mk[b.buildingId] = m;
    m.on('dragend', function (e) {
      var p = e.target.getLatLng(), cur = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === b.buildingId; })[0]; if (!cur) return;
      E.undo.push({ bid: b.buildingId, prev: { lat: cur.lat, lng: cur.lng }, had: !!E.pend[b.buildingId], name: cur.buildingName, t: Date.now() });
      S.editedAt = Date.now(); cur.lat = p.lat; cur.lng = p.lng; E.pend[b.buildingId] = { lat: p.lat, lng: p.lng };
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
  function save(thenQuit) { // 位置の変更と、枠・形の変更を、まとめて保存する
    if (E.pts.length || E.av.length || (shDirty() && !E.sh.bid)) { toast('追加の途中です。「確定」を押して完了するか、「戻す」で取り消してください。', 3500); return; }
    var ids = Object.keys(E.pend), hasB = !!(E.bd && E.bd.undo.length), hasR = rdDirty(); if (hasR && rdPts() < 2) { toast('道路を描いている途中です。2点以上タップするか、「戻す」で取り消してください。', 3500); return; }
    var hasS = shDirty(); if (!ids.length && !hasB && !hasS && !hasR) { if (thenQuit) toggle(true); return; }
    $('#edSaveBtn').disabled = true;
    var p = Promise.resolve();
    if (ids.length) p = api('updateBuildingPositions', { items: ids.map(function (id) { return { buildingId: id, lat: E.pend[id].lat, lng: E.pend[id].lng }; }) }) // 動かした建物は、1回の通信でまとめて保存する
      .then(function (r) {
        var mv = r && r.to ? Object.keys(r.to) : []; toast(ids.length + '件の位置を保存しました。' + (mv.length ? mv.length + '件は、入った枠にあわせて区域を自動で変えました。' : ''), mv.length ? 3500 : 2000);
        stash(); E.pend = {}; E.undo = [];
        if (mv.length && S.cur) return SADO.refreshBootstrap().then(function () { return SADO.reloadCur(); });
      });
    if (hasB) p = p.then(function () { return saveBoundCore(); }); if (hasS) p = p.then(function () { return saveShapeCore(); }); if (hasR) p = p.then(function () { return saveRdCore(); });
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
      if (E.tmp) rm(E.tmp); E.pts.forEach(function (p) { rm(p.m); }); clearAv(); clearBd(); clearSh(); clearRd(); clearGs();
    }
    E.tmp = null; E.pts = []; E.av = []; E.bd = null; E.sh = null; E.rd = null; E.mode = null; E.areaKind = ''; E.sel = {}; boxOff(); E.box = false;
  }
  function setMode(m, kind) {
    if (rdDirty()) { if (!window.confirm('描いている道路を捨てて、切り替えますか？')) return; E.rd.undo = []; }
    if ((m === 'house' || m === 'apt') && SADO.shapeMode && SADO.shapeMode()) { // 「建物の形」で表示しているとき: 形を描いて追加する
      var again = E.mode === 'shape' && !E.sh.bid && E.sh.kind === m; if (shDirty() && !window.confirm('今の作業を捨てて、' + (again ? '閉じますか？' : '切り替えますか？'))) return; if (!again && !leaveOk()) return;
      endMode(); if (!again) startShape(null, m); paint(); redraw(); return;
    }
    if (shDirty() && !window.confirm('今の作業を捨てて、切り替えますか？')) return;
    if (E.mode === m && (m !== 'area' || E.areaKind === kind)) { if (((m === 'house' && E.pts.length) || (m === 'area' && E.av.length) || (m === 'bound' && E.bd && E.bd.undo.length)) && !window.confirm('今の作業を捨てて、閉じますか？')) return; endMode(); paint(); redraw(); return; }
    if (E.mode && ((E.mode === 'house' && E.pts.length) || (E.mode === 'area' && E.av.length) || (E.mode === 'bound' && E.bd && E.bd.undo.length)) && !window.confirm('今の作業を捨てて、切り替えますか？')) return;
    endMode(); E.mode = m; E.areaKind = m === 'area' ? kind : ''; paint(); redraw();
    if (m === 'bound') { try { startBound(S.cur || S.ePar); } catch (e) { endMode(); paint(); redraw(); fail(e); } }
  }
  function leaveOk() { return !((E.mode === 'house' && E.pts.length) || (E.mode === 'area' && E.av.length) || (E.mode === 'bound' && E.bd && E.bd.undo.length)) || window.confirm('今の作業を捨てて、切り替えますか？'); }
  SADO.editPins = function () { return E.mode === 'multi'; };
  SADO.editBusy = function () { return E.on && !!E.mode && E.mode !== 'multi'; };
  SADO.hideShape = function (bid) { return !!(E.sh && E.sh.bid === bid); };
  function onMap(ev) {
    var ll = ev.latlng; if (!ll) return;
    if (E.mode === 'road') { tapRd(ll); return; } if (E.mode === 'gray') { tapGray(ll); return; }
    if (E.mode === 'shape') { if (E.sh.draw) { var sp = snapper('s', bldLines).at(ll, true); shPush(function () { E.sh.polys[0][0].push(sp); }); } return; }
    if (E.mode === 'apt') {
      E.mode = null; paint(); if (E.tmp) rm(E.tmp); E.tmp = L.marker(ll, { opacity: 0.6 }).addTo(map()); aptDialog(ll.lat, ll.lng);
    } else if (E.mode === 'house') addHousePoint(ll.lat, ll.lng);
    else if (E.mode === 'area') { var q = snapper('f', frameLines).at(ll, true); E.av.push({ lat: q[0], lng: q[1] }); drawAv(); paint(); }
    else if (!E.mode) tapArea(ll);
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
  function aptDialog(lat, lng, enc) { // enc: 描いた形(「建物の形」で表示しているとき)
    var auto = areaAt(lat, lng), def = S.cur || auto || '';
    modal('集合住宅を追加',
      '<label>建物名</label><input id="nbN" maxlength="60" placeholder="例：コーポ山田"><label>区域</label><select id="nbA">' + (def ? '' : '<option value="">区域を選んでください</option>') + areaOptions(def) + '</select><div class="note">現在選択中の区域に追加します。ほかの区域に追加したい場合は、区域を変更してください。</div>' +
      '<label>部屋をまとめて作成</label><div class="gen"><div><label>階数</label><input id="nbF" type="number" value="2"></div><div><label>1階の部屋数</label><input id="nbP" type="number" value="4"></div><div><label>開始番号</label><input id="nbS" type="number" value="1"></div></div><div class="prev" id="nbPrev"></div>' +
      '<div class="note">部屋はあとから「部屋を追加」でも足せます。部屋なしで作る場合は、階数を0にしてください。</div>', '追加する', function () {
        var name = ($('#nbN').value || '').trim(), area = $('#nbA').value; if (!name) throw new Error('建物名を入力してください。'); if (!area) throw new Error('区域を選んでください。');
        var rooms = genRooms(num('nbF', 0, 0, 30), num('nbP', 0, 0, 30), num('nbS', 1, 0, 99));
        return api('createBuilding', { areaId: area, buildingName: name, lat: lat, lng: lng, rooms: rooms, shape: enc || '' }).then(function (r) {
          if (E.tmp) { rm(E.tmp); E.tmp = null; }
          if (enc) endMode(), paint();
          if (area !== S.cur && S.cur) { toast('建物を追加しました(「' + areaName(area) + '」)。'); return; }
          localAdd(area, { buildingId: r.buildingId, buildingName: name, lat: lat, lng: lng, sh: enc || '' }, r.rooms || rooms);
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
      var sn = snapper('f', frameLines), go = function (e) { var q = sn.at(e.target.getLatLng()); p.lat = q[0]; p.lng = q[1]; drawAvLine(); };
      m.on('drag', go); m.on('dragend', function (e) { go(e); sn.end(); m.setLatLng([p.lat, p.lng]); });
      E.avLayers.push(m);
    });
  }
  function drawAvLine() { var keep = E.avLayers.filter(function (l) { return l.kind === 'marker'; }); E.avLayers.filter(function (l) { return l.kind !== 'marker'; }).forEach(rm); E.avLayers = keep; if (E.av.length >= 2) E.avLayers.push(L.polygon(E.av.map(function (p) { return [p.lat, p.lng]; }), { color: '#ef6c00', weight: 3, fillOpacity: 0.12 }).addTo(map())); }
  function ringGeom(pts) { var r = pts.map(function (p) { return [p.lng, p.lat]; }); r.push(r[0].slice()); return { type: 'Polygon', coordinates: [r] }; }
  function areaDialog() {
    if (E.av.length < 3) { toast('3点以上置いてください。'); return; }
    var kind = E.areaKind || 'K', ac = aptCats(), ttl = { P: '親区域を追加', K: '子区域を追加', A: (ac.length === 1 ? ac[0].name : 'アパート') + '区域を追加' }[kind], CN = SADO.catNames(), pars = parentsList().slice().sort(function (a, b) { return (CN.indexOf(SADO.catName(a)) - CN.indexOf(SADO.catName(b))) || nat(a.areaName, b.areaName); }), h = '<label>区域名</label><input id="naN" maxlength="30" placeholder="' + (kind === 'P' ? '例: 007 羽吉' : kind === 'K' ? '例: 007-1' : '例: A01 両津') + '">';
    if (kind === 'P') h += '<label>区分</label><select id="naC">' + kCats().map(function (c) { return '<option value="' + esc(c.name) + '">' + esc(c.name) + '</option>'; }).join('') + '</select>';
    else if (kind === 'K') h += '<label>所属する親区域</label><select id="naP"><option value="">親区域を選んでください</option>' + pars.filter(function (p) { return !SADO.isAptName(SADO.catName(p)); }).map(function (p) { return '<option value="' + esc(p.areaId) + '"' + (p.areaId === S.ePar ? ' selected' : '') + '>' + esc(SADO.catName(p)) + ' / ' + esc(p.areaName) + '</option>'; }).join('') + '</select><div class="note">区分は、親区域と同じになります。</div>';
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

  // ---------- スナップ(磁石): ほかの枠・建物・道路の、角や線に合わせる ----------
  // TOOL: 切り替えの状態(端末ごとに覚える)。f = 枠のスナップ、r = 道路のスナップ、s = 建物の形のスナップ、t = トポロジ
  var TK = 'sadoEditTools', TOOL = (function () { var d = { f: 1, r: 1, s: 0, t: 1 }; try { var o = JSON.parse(localStorage.getItem(TK) || '{}'); Object.keys(d).forEach(function (k) { if (o[k] === 0 || o[k] === 1) d[k] = o[k]; }); } catch (e) {} return d; })(), snM = null;
  function snKind() { return E.mode === 'shape' ? 's' : E.mode === 'road' ? 'r' : 'f'; }
  function toolSw(k) {
    TOOL[k] = TOOL[k] ? 0 : 1; try { localStorage.setItem(TK, JSON.stringify(TOOL)); } catch (e) {} if (E.bd) drawBd(); paint();
    toast(k === 't' ? (TOOL.t ? 'トポロジ: オン。つながっている角を動かすと、となりの枠も一緒に動きます。' : 'トポロジ: オフ。この枠だけを動かします。') : TOOL[k] ? 'スナップ: オン。' + { f: 'ほかの枠', r: 'ほかの道路', s: 'ほかの建物' }[k] + 'の近くに置くと、ぴったり合います。' : 'スナップ: オフ。', 2500);
  }
  function rd6(v) { return Math.round(v * 1e6) / 1e6; } // 枠の座標は、サーバーと同じ小数6桁(約10cm)にそろえる
  function snapMark(n) { // 合わせた場所の印: 四角 = 角、丸 = 線の上
    if (!n) { if (snM) rm(snM); snM = null; return; } var c = n.v ? 'v' : 'e'; if (snM && snM._c === c) { snM.setLatLng(n.p); return; } if (snM) rm(snM);
    snM = L.marker(n.p, { interactive: false, keyboard: false, pane: map().getPane && map().getPane('sadoEdit') ? 'sadoEdit' : 'markerPane', zIndexOffset: 3000, icon: L.divIcon({ className: '', html: '<div class="edsnap ' + c + '"></div>', iconSize: [26, 26], iconAnchor: [13, 13] }) }).addTo(map()); snM._c = c;
  }
  // lines: [{ p: [[緯度,経度]…], closed: 輪かどうか, skip: 合わせない角の番号 }] → 画面の近くにある角と辺を、画面の位置にして控える(ドラッグの間は地図が動かないので使い回せる)
  function snapSet(lines) {
    var V = [], G = [], s = map().getSize(), M = 40; lines.forEach(function (l) {
      var n = l.p.length, q = l.p.map(pxOf), i, j, a, b; for (i = 0; i < n; i++) { a = q[i]; if (i !== l.skip && a[0] > -M && a[1] > -M && a[0] < s.x + M && a[1] < s.y + M) V.push([a[0], a[1], l.p[i]]); }
      for (i = 0; i < (l.closed ? n : n - 1); i++) { j = (i + 1) % n; a = q[i]; b = q[j]; if (i === l.skip || j === l.skip || Math.max(a[0], b[0]) < -M || Math.max(a[1], b[1]) < -M || Math.min(a[0], b[0]) > s.x + M || Math.min(a[1], b[1]) > s.y + M) continue; G.push([a, b, l.p[i], l.p[j]]); }
    }); return { V: V, G: G };
  }
  function snapNear(o, p) { // 角は14ピクセル、線は10ピクセルまで。角を優先する
    var t = pxOf(p), b = null, d = 14 * 14; o.V.forEach(function (v) { var x = v[0] - t[0], y = v[1] - t[1], e = x * x + y * y; if (e <= d) { d = e; b = v[2]; } }); if (b) return { p: [b[0], b[1]], v: true };
    d = 10 * 10; o.G.forEach(function (g) { var a = g[0], dx = g[1][0] - a[0], dy = g[1][1] - a[1], q = dx * dx + dy * dy, k = q ? ((t[0] - a[0]) * dx + (t[1] - a[1]) * dy) / q : 0; if (k <= 0 || k >= 1) return; var x = a[0] + dx * k - t[0], y = a[1] + dy * k - t[1], e = x * x + y * y; if (e <= d) { d = e; b = [g[2][0] + (g[3][0] - g[2][0]) * k, g[2][1] + (g[3][1] - g[2][1]) * k]; } }); return b ? { p: b, v: false } : null;
  }
  // 1つの点のドラッグ(またはタップ)の間、合わせた場所を返す。kind: TOOL の種類、lines: 合わせる相手の線を返す関数
  function snapper(kind, lines) {
    var o = null; return { at: function (ll, tap) { var p = [ll.lat, ll.lng]; if (!TOOL[kind]) return p; if (!o) o = snapSet(lines()); var n = snapNear(o, p); if (!tap) snapMark(n); return n ? n.p : p; }, end: function () { o = null; snapMark(null); } };
  }
  function roadLines() { var out = []; SADO.roadsHere().forEach(function (o) { if (!E.rd || o.id !== E.rd.id) o.ll.forEach(function (l) { out.push({ p: l, closed: false, skip: -1 }); }); }); return out; }
  function bldLines() {
    var out = [], add = function (ps) { ps.forEach(function (p) { p.forEach(function (r) { out.push({ p: r, closed: true, skip: -1 }); }); }); };
    ((S.data[S.cur] || {}).buildings || []).forEach(function (b) { if (E.sh && b.buildingId === E.sh.bid) return; var l = SADO.bldLL(b.areaId || S.cur, b); if (l) add(l); }); (SADO.graysHere ? SADO.graysHere() : []).forEach(function (o) { add(o.ll); }); return out;
  }

  // ---------- 枠の表と、つながり(トポロジ) ----------
  function polysOf(g) { return g.type === 'Polygon' ? [g.coordinates] : g.coordinates; }
  function ringsOf(g) { return polysOf(g).map(function (p) { var r = p[0].map(function (c) { return { lat: c[1], lng: c[0] }; }); r.pop(); return r; }); } // 外側の輪だけ(中の穴は、そのまま残す)
  function geomWith(g, rings) { var o = JSON.parse(JSON.stringify(g)), ps = polysOf(o); rings.forEach(function (ring, k) { var r = ring.map(function (p) { return [p.lng, p.lat]; }); r.push(r[0].slice()); ps[k][0] = r; }); return o; }
  function boxOf(rings) { var b = [90, 180, -90, -180]; rings.forEach(function (r) { r.forEach(function (p) { b[0] = Math.min(b[0], p.lat); b[1] = Math.min(b[1], p.lng); b[2] = Math.max(b[2], p.lat); b[3] = Math.max(b[3], p.lng); }); }); return b; }
  function allFrames(skip) { // 直している枠のほかの、全部の枠 [{ id, name, apt, geom, rings, box }]
    var seen = {}, out = [], add = function (par) { return function (f) { var a = SADO.areaById(f.areaId), r; if (!a || seen[f.areaId] || f.areaId === skip || !!a.isParent !== par) return; try { r = ringsOf(f.geometry); } catch (e) { return; } seen[f.areaId] = 1; out.push({ id: f.areaId, name: a.areaName, apt: SADO.isAptName(SADO.catName(a)), a: a, geom: f.geometry, rings: r, box: boxOf(r) }); }; };
    SADO.frameFeatures().forEach(add(false)); SADO.parentFrames().forEach(add(true)); return out;
  }
  function bdAll() { return E.bd.all || (E.bd.all = allFrames(E.bd.areaId)); }
  function topoCan() { var a = E.bd && SADO.areaById(E.bd.areaId); return !!(a && !SADO.isAptName(SADO.catName(a))); } // アパート区域の枠は、ほかの枠とつなげない
  function topoOn() { return !!TOOL.t && topoCan(); }
  function bdMoved() { return E.bd ? bdAll().filter(function (f) { return E.bd.ch[f.id]; }) : []; } // 一緒に変わる枠
  function frameLines(pl) { // スナップの相手: 画面に出ている枠。pl: 動かしている角の計画(一緒に動く角とその辺には合わせない)
    var vb = map().getBounds(), sw = vb.getSouthWest(), ne = vb.getNorthEast(), my = (ne.lat - sw.lat) * 0.1, mx = (ne.lng - sw.lng) * 0.1, out = [];
    (E.bd ? bdAll() : allFrames('')).forEach(function (f) {
      var now = pl && pl.ch[f.id] || E.bd && E.bd.ch[f.id] || f.rings, b = now === f.rings ? f.box : boxOf(now); if (b[2] < sw.lat - my || b[0] > ne.lat + my || b[3] < sw.lng - mx || b[1] > ne.lng + mx || (SADO.frameShown && !SADO.frameShown(f.a))) return;
      now.forEach(function (r) { var k = -1; if (pl) pl.refs.forEach(function (x) { if (x[0] === r) k = x[1]; }); out.push({ p: r.map(function (p) { return [p.lat, p.lng]; }), closed: true, skip: k }); });
    }); return out;
  }
  var TOL = 1; // 同じ場所とみなす距離(m)。QGISの枠は、つながっている角どうしが、ほとんど同じ座標で入っている(一部は数十cmずれているので、それも同じ角として扱う)
  function dM(p, q) { var m = toM([p.lat, p.lng], [q.lat, q.lng]); return Math.sqrt(m[0] * m[0] + m[1] * m[1]); }
  function segM(p, a, b) { var o = [p.lat, p.lng], u = toM([a.lat, a.lng], o), v = toM([b.lat, b.lng], o), dx = v[0] - u[0], dy = v[1] - u[1], q = dx * dx + dy * dy, k = q ? Math.max(0, Math.min(1, -(u[0] * dx + u[1] * dy) / q)) : 0, x = u[0] + dx * k, y = u[1] + dy * k; return Math.sqrt(x * x + y * y); } // 点 p から、辺 a-b までの距離(m)
  function nearBox(b, p) { var y = 0.00001, x = 0.000013; return p.lat >= b[0] - y && p.lat <= b[2] + y && p.lng >= b[1] - x && p.lng <= b[3] + x; }
  // 点 p の場所につながっている枠 [{ f, k: 輪の番号, i: 角の番号, on: 角はなく、辺 i の上にある }]
  function joints(p) {
    var out = []; bdAll().forEach(function (f) {
      if (f.apt) return; var now = E.bd.ch[f.id]; if (!nearBox(now ? boxOf(now) : f.box, p)) return;
      (now || f.rings).forEach(function (r, k) {
        var d = TOL, i = -1, on = false; r.forEach(function (c, n) { var e = dM(c, p); if (e <= d) { d = e; i = n; } });
        if (i < 0) r.forEach(function (c, n) { var e = segM(p, c, r[(n + 1) % r.length]); if (e <= d) { d = e; i = n; on = true; } }); if (i >= 0) out.push({ f: f, k: k, i: i, on: on });
      });
    }); return out;
  }
  // 角 r[i] から出る2本の辺の上に、ほかの枠の角(cand)があれば、いちばん近いものを r にも足す(動かしたとき、線がずれないように)。角の新しい番号を返す
  function nodeRing(r, i, cand) {
    var p = r[i], n = r.length, near = function (u) { var b = null, d = 1e9; cand.forEach(function (c) { var e = dM(c, p); if (e > TOL && e < d && dM(c, u) > TOL && segM(c, p, u) <= TOL) { d = e; b = c; } }); return b && { lat: b.lat, lng: b.lng }; }, b = near(r[(i + 1) % n]), a = near(r[(i - 1 + n) % n]);
    if (b) r.splice(i + 1, 0, b); if (a) { r.splice(i, 0, a); i++; } return i;
  }
  // 角(輪 k の i 番目)を動かす・消す準備。{ rings: 直している枠の写し, ch: 一緒に変わる枠の写し, refs: [[輪, 番号]] = 一緒に動く角。先頭は直している枠の角 }
  function plan(k, i) {
    var cp = function (x) { return JSON.parse(JSON.stringify(x)); }, o = { rings: cp(E.bd.rings), ch: {}, refs: [] }, p = E.bd.rings[k][i], on = topoOn(), js = on ? joints(p) : []; o.refs.push([o.rings[k], i, null]); if (!on) return o;
    js.forEach(function (j) { var c = o.ch[j.f.id] || (o.ch[j.f.id] = cp(E.bd.ch[j.f.id] || j.f.rings)), r = c[j.k], n = j.i; if (j.on) { n = j.i + 1; r.splice(n, 0, { lat: p.lat, lng: p.lng }); } o.refs.push([r, n, j.f]); });
    var b = boxOf([[].concat.apply([p], o.refs.map(function (x) { var r = x[0], n = r.length; return [r[(x[1] + 1) % n], r[(x[1] - 1 + n) % n]]; }))]), cand = [], inB = function (c) { return nearBox(b, c); }; E.bd.rings.forEach(function (r) { cand = cand.concat(r.filter(inB)); });
    bdAll().forEach(function (f) { if (f.apt) return; var now = E.bd.ch[f.id] || f.rings, x = now === f.rings ? f.box : boxOf(now); if (x[2] < b[0] || x[0] > b[2] || x[3] < b[1] || x[1] > b[3]) return; now.forEach(function (r) { cand = cand.concat(r.filter(inB)); }); });
    o.refs.forEach(function (x) { x[1] = nodeRing(x[0], x[1], cand); }); return o;
  }
  function planTo(o, p) { o.refs.forEach(function (x) { x[0][x[1]] = { lat: rd6(p[0]), lng: rd6(p[1]) }; }); }
  function planDone(o) { // 計画を本当の枠にする。となりの角とぴったり重なった角は、1つにまとめる
    o.refs.forEach(function (x) { var r = x[0]; for (var n = r.length - 1; n >= 0 && r.length > 3; n--) { var q = r[(n + 1) % r.length]; if (r[n].lat === q.lat && r[n].lng === q.lng) r.splice(n, 1); } });
    E.bd.rings = o.rings; Object.keys(o.ch).forEach(function (id) { E.bd.ch[id] = o.ch[id]; }); E.bd.undo.push(E.bd.last); E.bd.last = bdState(); syncBd();
  }

  // ---------- 境界線を直す ----------
  // E.bd = { areaId, name, geom: 元の形, rings: [[{ lat, lng }…]…], ch: { 区域ID: 一緒に変わる枠の輪 }, undo: [前の状態], last: 今の状態, layers, all: ほかの枠の表, tight: 小さい点を省いたか }
  SADO._bd = function () { return E.bd; }; // 動作確認用
  function clearBd() { snapMark(null); if (E.bd) { (E.bd.layers || []).forEach(rm); E.bd.layers = []; } }
  function bdState() { return JSON.stringify([E.bd.rings, E.bd.ch]); }
  function startBound(areaId) {
    var a = areaId && SADO.areaById(areaId); if (!a) throw new Error('先に区域を選んでください。');
    var f = (a.isParent ? SADO.parentFrames() : SADO.frameFeatures()).filter(function (x) { return x.areaId === areaId; })[0], geom = f && f.geometry, made = !geom;
    if (made) { // まだ枠がない区域: 建物の位置(親区域は、中の子区域の枠)のまわりに四角い枠を置いて、そこから直す
      var pts = [], c = map().getCenter(), m = 0.0004; if (a.isParent) { SADO.frameFeatures().forEach(function (x) { if (parOf(x.areaId) === areaId) ringsOf(x.geometry).forEach(function (r) { pts = pts.concat(r); }); }); if (pts.length) m = 0; } else pts = ((S.data[areaId] || {}).buildings || []).filter(function (b) { return b.lat !== '' && b.lat != null && isFinite(b.lat) && isFinite(b.lng); }).map(function (b) { return { lat: +b.lat, lng: +b.lng }; });
      var b = boxOf([pts.length ? pts : [{ lat: c.lat, lng: c.lng }]]), y0 = b[0] - m, y1 = b[2] + m, x0 = b[1] - m, x1 = b[3] + m; geom = { type: 'Polygon', coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]] };
    }
    var rings = ringsOf(geom); E.bd = { areaId: areaId, name: a.areaName, geom: geom, rings: rings, ch: {}, undo: [], layers: [], hk: '' }; E.bd.last = bdState(); if (made) { E.bd.undo.push(E.bd.last); toast('まだ枠がないので、' + (a.isParent ? '子区域を囲む' : '') + '四角い枠を置きました。形を直して「枠を保存」を押してください。', 4000); }
    SADO.drawFrames(); drawBd(); paint();
    try { map().fitBounds(L.latLngBounds([].concat.apply([], rings).map(function (p) { return [p.lat, p.lng]; })), barPad()); } catch (e) {}
  }
  function barPad() { // 枠の全体を、編集の道具(上)とメニュー(下)に隠れないように出すための余白。残りが狭すぎる小さな画面では、まわりを同じだけあける
    var m = map().getContainer().getBoundingClientRect(), t = $('#editBar').getBoundingClientRect().bottom - m.top + 24, n = $('#nav'), b = n && n.offsetHeight ? Math.max(24, m.bottom - n.getBoundingClientRect().top + 24) : 24; return m.height - t - b < 120 ? { padding: [40, 40] } : { paddingTopLeft: [24, t], paddingBottomRight: [24, b] };
  }
  function syncBd() { var k = Object.keys(E.bd.ch).sort().join(); if (k !== E.bd.hk) { E.bd.hk = k; SADO.drawFrames(); } drawBd(); paint(); } // 一緒に変わる枠が増えた・減ったときは、元の線を隠す・戻す
  function viewBd() { if (!E.bd) return; var t = E.bd.tight; drawBd(); if (E.bd.tight !== t) paint(); } // 地図を動かしたら、見えている範囲の点を出し直す
  function addPt(k, i, p) { var o = { rings: JSON.parse(JSON.stringify(E.bd.rings)), ch: {}, refs: [] }; o.rings[k].splice(i, 0, { lat: rd6(p.lat), lng: rd6(p.lng) }); planDone(o); }
  function delPt(k, i) {
    if (E.bd.rings[k].length <= 3) { toast('これ以上、点を減らせません(3点まで)。'); return; }
    var o = plan(k, i), r0 = o.refs[0][0], n0 = o.refs[0][1], side = function (r, n) { return [r[(n - 1 + r.length) % r.length], r[(n + 1) % r.length]]; }, s = side(r0, n0), flat = segM(r0[n0], s[0], s[1]) <= TOL, bad = null, go = [o.refs[0]];
    o.refs.slice(1).forEach(function (x) { // 両どなりの角も同じ枠だけ、一緒に消せる。片側だけのときは、3つ以上の枠が集まる角
      var q = side(x[0], x[1]), same = (dM(q[0], s[0]) <= TOL && dM(q[1], s[1]) <= TOL) || (dM(q[0], s[1]) <= TOL && dM(q[1], s[0]) <= TOL); if (same && x[0].length > 3) go.push(x); else if (!flat) bad = x[2];
    });
    if (bad) { toast('この角には「' + bad.name + '」の枠の境目も集まっているので、消すとすき間ができます。それでも消すときは、「トポロジ」をオフにしてください。', 5000); return; }
    Object.keys(o.ch).forEach(function (id) { if (!go.some(function (x) { return x[2] && x[2].id === id; })) delete o.ch[id]; }); // 角を消さない枠は、そのまま
    go.forEach(function (x) { x[0].splice(x[1], 1); }); planDone(o); toast('角を1つ削除しました。「戻す」で取り消せます。', 1500);
  }
  function drawBd() {
    if (!E.bd || !map()) return; clearBd(); var LY = E.bd.layers, vb = map().getBounds(), topo = topoOn(), nb = {}, ll = function (rs) { return rs.map(function (r) { return [r.map(function (p) { return [p.lat, p.lng]; })]; }); };
    var line = function (id, rs) { if (nb[id]) { nb[id].setLatLngs(ll(rs)); return; } nb[id] = L.polygon(ll(rs), { color: '#1a73e8', weight: 3, fill: false, interactive: false }).addTo(map()); nb[id]._nbd = id; LY.push(nb[id]); }; Object.keys(E.bd.ch).forEach(function (id) { line(id, E.bd.ch[id]); });
    var body = L.polygon(ll(E.bd.rings), { color: '#ef6c00', weight: 3, fillOpacity: 0.1, interactive: false }).addTo(map()); body._bd = true; LY.push(body); E.bd.tight = false;
    var pin = function (p, cls, sz) { var v = L.marker([p.lat, p.lng], { draggable: cls !== 'edm', pane: map().getPane && map().getPane('sadoEdit') ? 'sadoEdit' : 'markerPane', zIndexOffset: cls === 'edm' ? 1000 : 2000, icon: L.divIcon({ className: '', html: '<div class="edhit"><div class="' + cls + '"></div></div>', iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }) }).addTo(map()); LY.push(v); return v; };
    E.bd.rings.forEach(function (ring, k) {
      ring.forEach(function (p, i) {
        if (vb.contains([p.lat, p.lng])) {
          var tied = topo && joints(p).length > 0, v = pin(p, 'edv' + (tied ? ' tp' : ''), 30), o = null, sn = snapper('f', function () { return frameLines(o); }); v._bdv = [k, i]; v._tied = tied;
          var go = function (e) { if (!o) o = plan(k, i); planTo(o, sn.at(e.target.getLatLng())); body.setLatLngs(ll(o.rings)); Object.keys(o.ch).forEach(function (id) { line(id, o.ch[id]); }); };
          v.on('drag', go); v.on('dragend', function (e) { go(e); sn.end(); planDone(o); }); v.on('click', function () { delPt(k, i); });
        }
        var q = ring[(i + 1) % ring.length], mid = { lat: (p.lat + q.lat) / 2, lng: (p.lng + q.lng) / 2 }, a = pxOf([p.lat, p.lng]), b = pxOf([q.lat, q.lng]); if (!vb.contains([mid.lat, mid.lng])) return;
        if ((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) < 1296) { E.bd.tight = true; return; } var mm = pin(mid, 'edm', 22); mm._bdm = [k, i]; mm.on('click', function () { addPt(k, i + 1, mid); }); // 短い辺では、角の点と重なるので出さない
      });
    });
  }
  function saveBoundCore() { // 枠の保存(通信)。一緒に変わった枠も、1回でまとめて送る。成功したら、枠の編集を終えて地図を描き直す
    var nm = E.bd.name, nb = bdMoved(), items = [{ areaId: E.bd.areaId, geometry: geomWith(E.bd.geom, E.bd.rings) }].concat(nb.map(function (f) { return { areaId: f.id, geometry: geomWith(f.geom, E.bd.ch[f.id]) }; }));
    return api('saveAreaBoundaries', { items: items }).then(function (r) {
      var mv = r && r.moved || 0; endMode();
      toast('「' + nm + '」の境界線を保存しました。' + (nb.length ? 'つながっている枠 ' + nb.length + '個も、一緒に直しました。' : '') + (mv ? mv + '件の建物の区域を、枠にあわせて自動で変えました。' : ''), mv || nb.length ? 4000 : 2000);
      return SADO.refreshBootstrap().then(function () { return mv && S.cur ? SADO.reloadCur() : 0; });
    });
  }
  function saveBound() {
    if (!E.bd || !E.bd.undo.length) return;
    $('#edToolOk').disabled = true;
    saveBoundCore().then(function () { paint(); redraw(); }, function (e) { paint(); fail(e); });
  }

  // ---------- 建物の形を描く・直す ----------
  // E.sh = { bid: 直す建物(新しく描くときは null), kind: house/apt, name, draw: 地図のタップで角を足すか, polys: [[輪 [[緯度,経度]…], 穴…]…], undo: [前の形], layers }
  function shN() { return E.sh ? E.sh.polys[0][0].length : 0; }
  function shDirty() { return !!(E.sh && E.sh.undo.length); }
  function clearSh() { if (E.sh) { E.sh.layers.forEach(rm); E.sh.layers = []; } }
  function shPush(f) { E.sh.undo.push(JSON.stringify([E.sh.polys, E.sh.draw])); f(); drawSh(); paint(); }
  var MX = 111320;
  function toM(p, o) { return [(p[1] - o[1]) * MX * Math.cos(o[0] * Math.PI / 180), (p[0] - o[0]) * MX]; } // 点 o からの距離(m)。[東, 北]
  function toLL(m, o) { return [o[0] + m[1] / MX, o[1] + m[0] / (MX * Math.cos(o[0] * Math.PI / 180))]; }
  function mainAngle(r) { var o = r[0], best = 0, a = 0; r.forEach(function (p, i) { var q = toM(r[(i + 1) % r.length], o), m = toM(p, o), dx = q[0] - m[0], dy = q[1] - m[1], l = dx * dx + dy * dy; if (l > best) { best = l; a = Math.atan2(dy, dx); } }); return a; } // いちばん長い辺の向き
  function rectAt(lat, lng) { // 標準の大きさ(10m×8m)の四角。いちばん近い建物と同じ向きにそろえる
    var o = [lat, lng], a = 0, best = 1e9; ((S.data[S.cur] || {}).buildings || []).forEach(function (b) { if (b.lat == null || (E.sh && b.buildingId === E.sh.bid)) return; var m = toM([+b.lat, +b.lng], o), d = m[0] * m[0] + m[1] * m[1]; if (d >= best) return; var l = SADO.bldLL(b.areaId || S.cur, b); if (l) { best = d; a = mainAngle(l[0][0]); } });
    return [[-5, -4], [5, -4], [5, 4], [-5, 4]].map(function (m) { return toLL([m[0] * Math.cos(a) - m[1] * Math.sin(a), m[0] * Math.sin(a) + m[1] * Math.cos(a)], o); });
  }
  function startShape(b, kind) {
    var ps = b ? SADO.bldLL(b.areaId || S.cur, b) : null; E.mode = 'shape';
    E.sh = { bid: b ? b.buildingId : null, kind: kind, name: b ? String(b.buildingName || '') : '', draw: !b, polys: ps ? JSON.parse(JSON.stringify(ps)) : [[[]]], undo: [], layers: [] };
    if (b && !ps) { if (b.lat == null) { endMode(); throw new Error('この建物には位置がありません。'); } E.sh.undo.push(JSON.stringify([[[[]]], false])); E.sh.polys = [[rectAt(+b.lat, +b.lng)]]; } // 形のない建物: 今の位置に四角を置いて、そこから直す
    drawSh();
  }
  function zoomSh() { if (!E.sh) return; var t = E.sh.tight; drawSh(); if (E.sh.tight !== t) paint(); } // 拡大・縮小したら、丸や点の位置と、案内の文を合わせる
  function shZoom() { // 角の点を押しやすい大きさ(短いほうが画面で約90px)に見える拡大率
    if (!E.sh || shN() < 3) return 0; var r = E.sh.polys[0][0].map(function (p) { return toM(p, E.sh.polys[0][0][0]); }), sp = function (k) { var v = r.map(function (m) { return m[k]; }); return Math.max.apply(null, v) - Math.min.apply(null, v); }, m = Math.max(1, Math.min(sp(0), sp(1))), z = Math.ceil(Math.log(90 * 156543 * Math.cos(E.sh.polys[0][0][0][0] * Math.PI / 180) / m) / Math.LN2 - 0.2);
    return Math.min(z, map().getMaxZoom ? Math.min(21, map().getMaxZoom()) : 21);
  }
  function shMap(f) { E.sh.polys = E.sh.polys.map(function (p) { return p.map(function (r) { return r.map(f); }); }); }
  function drawSh() {
    if (!E.sh || !map()) return; clearSh(); var LY = E.sh.layers, col = E.sh.kind === 'apt' ? '#1a73e8' : '#ef6c00', n = shN(), st = { color: col, weight: 3, fillColor: col, fillOpacity: 0.25, interactive: false };
    if (!n) return;
    var body = n >= 3 ? L.polygon(E.sh.polys, st).addTo(map()) : n === 2 ? L.polyline(E.sh.polys[0][0], st).addTo(map()) : null; if (body) LY.push(body);
    var pin = function (p, cls, sz, html) { var m = L.marker(p, { draggable: cls !== 'edm', pane: map().getPane && map().getPane('sadoEdit') ? 'sadoEdit' : 'markerPane', zIndexOffset: cls === 'edv' ? 2000 : cls === 'edm' ? 1000 : 0, icon: L.divIcon({ className: '', html: '<div class="edhit"><div class="' + cls + '">' + (html || '') + '</div></div>', iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }) }).addTo(map()); LY.push(m); return m; }; // sz は押せる範囲(見た目より広い)
    var px = function (a, b) { try { var u = map().latLngToContainerPoint(a), v = map().latLngToContainerPoint(b); return Math.sqrt((u.x - v.x) * (u.x - v.x) + (u.y - v.y) * (u.y - v.y)); } catch (x) { return 999; } }; E.sh.tight = false;
    var show = function (ps) { if (body && body.setLatLngs) body.setLatLngs(n >= 3 ? ps : ps[0][0]); };
    E.sh.polys.forEach(function (p, pi) {
      var r = p[0]; r.forEach(function (c, i) {
        var v = pin(c, 'edv', 30), sn = snapper('s', bldLines), live = function (e) { var ps = JSON.parse(JSON.stringify(E.sh.polys)); ps[pi][0][i] = sn.at(e.target.getLatLng()); return ps; }; v._shv = [pi, i];
        v.on('drag', function (e) { show(live(e)); }); v.on('dragend', function (e) { var ps = live(e); sn.end(); shPush(function () { E.sh.polys = ps; }); });
        v.on('click', function () { if (r.length <= 3 && !E.sh.draw) { toast('これ以上、点を減らせません(3点まで)。'); return; } shPush(function () { r.splice(i, 1); }); });
        if (r.length < 3) return; var q = r[(i + 1) % r.length]; if (px(c, q) < 32) { E.sh.tight = true; return; } var mm = pin([(c[0] + q[0]) / 2, (c[1] + q[1]) / 2], 'edm', 22); mm._shm = [pi, i]; // 短い辺では、角の点と重なるので出さない
        mm.on('click', function () { shPush(function () { r.splice(i + 1, 0, [(c[0] + q[0]) / 2, (c[1] + q[1]) / 2]); }); });
      });
    });
    if (n < 3) return;
    // 建物ごと動かす(青)・回す(緑)。回す丸は、画面で建物の上に少し離して出す
    var all = [].concat.apply([], E.sh.polys.map(function (p) { return p[0]; })), la = all.map(function (p) { return p[0]; }), ln = all.map(function (p) { return p[1]; }), mx = Math.max.apply(null, la), ce = [(Math.min.apply(null, la) + mx) / 2, (Math.min.apply(null, ln) + Math.max.apply(null, ln)) / 2], base = JSON.stringify(E.sh.polys);
    var each = function (f) { return JSON.parse(base).map(function (p) { return p.map(function (r) { return r.map(f); }); }); };
    var mn = Math.min.apply(null, la), wd = px([mx, Math.min.apply(null, ln)], [mx, Math.max.apply(null, ln)]), ht = px([mx, ce[1]], [mn, ce[1]]), off = function (la0, dy, sg) { var g = 0.00006; try { var c0 = map().latLngToContainerPoint([la0, ce[1]]); return (function (q) { return [q.lat, q.lng]; })(map().containerPointToLatLng([c0.x, c0.y + dy])); } catch (x) {} return [la0 + sg * g, ce[1]]; };
    // 小さく見えているときは、動かす丸が角の点を隠さないよう、建物の下に出す
    var s0 = Math.min(wd, ht) < 90 ? off(ht < 1 ? ce[0] : mn, 36, -1) : ce, mv = pin(s0, 'edmv', 34, '✥'), mvd = function (e) { var q = e.target.getLatLng(); return each(function (p) { return [p[0] + q.lat - s0[0], p[1] + q.lng - s0[1]]; }); }; mv._shMove = true;
    mv.on('drag', function (e) { show(mvd(e)); }); mv.on('dragend', function (e) { var ps = mvd(e); shPush(function () { E.sh.polys = ps; }); });
    var r0 = off(mx, -36, 1), ro = pin(r0, 'edro', 34, '↻'), m0 = toM(r0, ce), a0 = Math.atan2(m0[1], m0[0]), rot = function (e) { var q = e.target.getLatLng(), m = toM([q.lat, q.lng], ce), a = Math.atan2(m[1], m[0]) - a0, cs = Math.cos(a), sn = Math.sin(a); return each(function (p) { var w = toM(p, ce); return toLL([w[0] * cs - w[1] * sn, w[0] * sn + w[1] * cs], ce); }); }; ro._shRot = true;
    ro.on('drag', function (e) { show(rot(e)); }); ro.on('dragend', function (e) { var ps = rot(e); shPush(function () { E.sh.polys = ps; }); });
  }
  // 角を直角にそろえる: いちばん長い辺を基準に、各辺を「平行」か「直角」にして、交わる点を新しい角にする
  function squareRing(r) {
    var o = r[0], a = mainAngle(r), cs = Math.cos(-a), sn = Math.sin(-a), m = r.map(function (p) { var w = toM(p, o); return [w[0] * cs - w[1] * sn, w[0] * sn + w[1] * cs]; }), es = [];
    m.forEach(function (p, i) { var q = m[(i + 1) % m.length], dx = q[0] - p[0], dy = q[1] - p[1], len = Math.sqrt(dx * dx + dy * dy); if (len < 0.05) return; var h = Math.abs(dx) >= Math.abs(dy); es.push({ h: h, v: h ? (p[1] + q[1]) / 2 : (p[0] + q[0]) / 2, l: len }); });
    var g = []; es.forEach(function (e) { var z = g[g.length - 1]; if (z && z.h === e.h) { z.v = (z.v * z.l + e.v * e.l) / (z.l + e.l); z.l += e.l; } else g.push({ h: e.h, v: e.v, l: e.l }); });
    if (g.length > 1 && g[0].h === g[g.length - 1].h) { var y = g.pop(); g[0].v = (g[0].v * g[0].l + y.v * y.l) / (g[0].l + y.l); g[0].l += y.l; }
    if (g.length < 4) return null; cs = Math.cos(a); sn = Math.sin(a);
    return g.map(function (e, i) { var f = g[(i + 1) % g.length], x = e.h ? f.v : e.v, w = e.h ? e.v : f.v; return toLL([x * cs - w * sn, x * sn + w * cs], o); });
  }
  SADO._squareRing = squareRing; // 動作確認用
  function squareSh() { if (!E.sh || shN() < 4) return; var bad = false, ps = E.sh.polys.map(function (p) { var q = squareRing(p[0]); if (!q) { bad = true; return p; } return [q].concat(p.slice(1)); }); if (bad) { toast('この形は、直角にそろえられません。'); return; } shPush(function () { E.sh.polys = ps; }); toast('角を直角にそろえました。「戻す」で取り消せます。', 1800); }
  function shOut() { // 保存する形: { enc, lat, lng }
    var r = E.sh.polys[0][0]; if (r.length < 3) throw new Error('角を3点以上置いてください。'); var p = SADO.innerPt(r), a = 0; r.forEach(function (c, i) { var u = toM(c, r[0]), v = toM(r[(i + 1) % r.length], r[0]); a += u[0] * v[1] - v[0] * u[1]; }); if (Math.abs(a) / 2 < 1) throw new Error('形が小さすぎるか、つぶれています。');
    return { enc: SADO.shpEnc(E.sh.polys), lat: p[0], lng: p[1] };
  }
  function saveShapeCore() {
    var o = shOut(), bid = E.sh.bid, nm = E.sh.name;
    return api('saveBuildingShape', { buildingId: bid, shape: o.enc, lat: o.lat, lng: o.lng }).then(function (r) { return shSaved(bid, o, r, '「' + (nm || '建物') + '」の形を保存しました。'); });
  }
  function shSaved(bid, o, r, msg) {
    var b = S.data[S.cur] && S.data[S.cur].buildings.filter(function (x) { return x.buildingId === bid; })[0], to = r && r.to && r.to[bid]; if (b) { if (o.enc) b.sh = o.enc; else delete b.sh; b.lat = o.lat; b.lng = o.lng; }
    stash(); if (E.sh && E.sh.bid === bid) endMode(); toast(msg + (to ? '入った枠にあわせて、区域を「' + areaName(to) + '」に変えました。' : ''), to ? 4000 : 2000); if (to) return SADO.refreshBootstrap().then(function () { return SADO.reloadCur(); });
  }
  function shapeOk() {
    if (!E.sh) return;
    if (E.sh.bid) { if (!shDirty()) return; $('#edToolOk').disabled = true; Promise.resolve().then(saveShapeCore).then(function () { paint(); redraw(); }, function (e) { paint(); fail(e); }); return; }
    if (shN() === 1) { var c = E.sh.polys[0][0][0]; shPush(function () { E.sh.polys = [[rectAt(c[0], c[1])]]; E.sh.draw = false; }); return; }
    var o; try { o = shOut(); } catch (e) { fail(e); return; }
    if (E.sh.kind === 'apt') aptDialog(o.lat, o.lng, o.enc); else houseShapeDialog(o);
  }
  function drawNext(kind) { endMode(); startShape(null, kind); paint(); redraw(); } // 1軒追加したら、そのまま次を描ける
  function houseShapeDialog(o) {
    var a = S.cur || areaAt(o.lat, o.lng) || '';
    modal('一軒家を追加', '<label>名前(空のままでもOK)</label><input id="nhN" maxlength="60"><label>区域</label><select id="nhA">' + (a ? '' : '<option value="">区域を選んでください</option>') + areaOptions(a) + '</select><div class="note">訪問の記録を付ける建物として追加します。</div>', '追加する', function () {
      var nm = ($('#nhN').value || '').trim(), ar = $('#nhA').value; if (!ar) throw new Error('区域を選んでください。');
      return api('createBuildings', { items: [{ areaId: ar, buildingName: nm, lat: o.lat, lng: o.lng, shape: o.enc }] }).then(function (r) { if (r && r.buildingIds) localAdd(ar, { buildingId: r.buildingIds[0], buildingName: nm, lat: o.lat, lng: o.lng, sh: o.enc }, []); drawNext('house'); toast('建物を追加しました。続けて描けます。終わるときは「＋一軒家」をもう一度押してください。', 3500); });
    });
  }
  // ---------- 道路を描く・直す ----------
  // E.rd = { id: 直す道路(新しく描くときは null), hw: 種類, draw: 地図のタップで点を足すか, lines: [[[緯度,経度]…]…], undo: [前の形], was: 保存されている種類と形, st: 状態, layers }
  function rdDirty() { return !!(E.rd && E.rd.undo.length); }
  function rdPts() { return E.rd ? E.rd.lines.reduce(function (n, l) { return Math.max(n, l.length); }, 0) : 0; }
  function clearRd() { if (E.rd) { E.rd.layers.forEach(rm); E.rd.layers = []; } }
  function rdPush(f) { E.rd.undo.push(JSON.stringify([E.rd.lines, E.rd.hw])); f(); drawRd(); paint(); }
  function rdLen() { var t = 0; E.rd.lines.forEach(function (l) { for (var i = 0; i + 1 < l.length; i++) { var m = toM(l[i + 1], l[i]); t += Math.sqrt(m[0] * m[0] + m[1] * m[1]); } }); return Math.round(t); }
  SADO.hideRoad = function (id) { return !!(E.rd && E.rd.id === id); };
  function paintRd(sel) {
    var can = !!(sel && SADO.shapeMode && SADO.shapeMode()), on = E.mode === 'road', r = E.rd; $('#edRoadBtn').classList.toggle('hidden', !can); $('#edRoadBtn').classList.toggle('on', on); $('#edRow2').classList.toggle('five', [].filter.call($('#edRow2').children, function (b) { return !b.classList.contains('hidden') && b.id !== 'edRoadBtn'; }).length + (can ? 1 : 0) >= 5); $('#edRoadRow').classList.toggle('hidden', !on); if (!on) return;
    $('#edRoadInfo').textContent = !r ? '道路' : (r.id ? '道路を直す' : '新しい道路') + (rdPts() > 1 ? ' ' + rdLen() + 'm' : ''); $('#edRdNew').classList.toggle('hidden', !!r);
    ['#edRdTypes', '#edRdOk'].forEach(function (q) { $(q).classList.toggle('hidden', !r); }); ['#edRdExt', '#edRdDel'].forEach(function (q) { $(q).classList.toggle('hidden', !(r && r.id)); }); $('#edRdReset').classList.toggle('hidden', !(r && r.id && r.st === 'edit' && !r.undo.length)); if (!r) return;
    [].forEach.call(document.querySelectorAll('#edRdTypes .btn'), function (b) { b.classList.toggle('on', b.getAttribute('data-v') === r.hw); }); $('#edRdExt').classList.toggle('on', r.draw); $('#edRdOk').textContent = r.id ? '道路を保存' : '確定'; $('#edRdOk').disabled = !(r.undo.length && rdPts() >= 2);
  }
  function pxOf(p) { try { var q = map().latLngToContainerPoint(p); return [q.x, q.y]; } catch (e) { return [1e6, 1e6]; } }
  // 点 t(画面の位置)にいちばん近い、線の上の場所。d: 画面での距離、p: 緯度経度、v: 角の点かどうか
  function nearOn(lines, t) {
    var best = { d: 1e9 }; lines.forEach(function (l) {
      var pp = l.map(pxOf); pp.forEach(function (a, i) {
        var d = Math.sqrt((a[0] - t[0]) * (a[0] - t[0]) + (a[1] - t[1]) * (a[1] - t[1])); if (d - 4 < best.d && !(best.v && d >= best.d)) best = { d: d, p: l[i], v: true }; var b = pp[i + 1]; if (!b) return;
        var dx = b[0] - a[0], dy = b[1] - a[1], q = dx * dx + dy * dy, k = q ? ((t[0] - a[0]) * dx + (t[1] - a[1]) * dy) / q : 0; if (k <= 0 || k >= 1) return; var x = a[0] + dx * k - t[0], y = a[1] + dy * k - t[1], e = Math.sqrt(x * x + y * y); if (e < best.d - (best.v ? 4 : 0)) best = { d: e, p: [l[i][0] + (l[i + 1][0] - l[i][0]) * k, l[i][1] + (l[i + 1][1] - l[i][1]) * k] };
      });
    }); return best;
  }
  function startRd(o) {
    clearRd(); E.mode = 'road'; E.rd = { id: o ? o.id : null, hw: o ? o.hw : E.rdHw, st: o ? o.st : '', draw: !o, lines: o ? JSON.parse(JSON.stringify(o.ll)) : [[]], undo: [], was: o ? o.hw + ' ' + o.enc : '', layers: [] }; redraw(); drawRd(); paint();
  }
  function tapRd(ll) {
    if (E.rd && E.rd.draw) {
      var p = snapper('r', roadLines).at(ll, true); if (!E.rd.id) { rdPush(function () { E.rd.lines[0].push(p); }); return; }
      var t = pxOf([ll.lat, ll.lng]), b = null; E.rd.lines.forEach(function (l, i) { [0, l.length - 1].forEach(function (k) { var a = pxOf(l[k]), d = (a[0] - t[0]) * (a[0] - t[0]) + (a[1] - t[1]) * (a[1] - t[1]); if (!b || d < b.d) b = { d: d, i: i, end: k > 0 }; }); }); if (b) rdPush(function () { if (b.end) E.rd.lines[b.i].push(p); else E.rd.lines[b.i].unshift(p); }); return;
    }
    var q = pxOf([ll.lat, ll.lng]), hit = null; SADO.roadsHere().forEach(function (o) { var n = nearOn(o.ll, q); if (n.d <= 20 && (!hit || n.d < hit.d)) hit = { d: n.d, o: o }; });
    if (E.rd && (!hit || hit.o.id === E.rd.id)) return; if (!hit) { toast('道路の線の近くをタップしてください。', 1500); return; }
    if (rdDirty()) { toast('先に「道路を保存」か「戻す」で、いまの変更を片づけてください。', 3000); return; } startRd(hit.o);
  }
  function viewRd() { if (E.rd && E.rd.lines.some(function (l) { return l.length > 1; })) { var m = E.rd.many; drawRd(); if (E.rd.many !== m) paint(); } } // 地図を動かしたら、見えている範囲の点を出し直す
  function drawRd() {
    if (!E.rd || !map()) return; clearRd(); var LY = E.rd.layers, vb = map().getBounds(), body = E.rd.lines.map(function (l) { if (l.length < 2) return null; var y = L.polyline(l, { color: '#1a73e8', weight: 5, opacity: 0.85, interactive: false }).addTo(map()); LY.push(y); return y; }), vis = 0; E.rd.lines.forEach(function (l) { l.forEach(function (p) { if (vb.contains(p)) vis++; }); });
    var pin = function (p, cls, sz) { var m = L.marker(p, { draggable: cls === 'edrv', pane: map().getPane && map().getPane('sadoEdit') ? 'sadoEdit' : 'markerPane', zIndexOffset: cls === 'edrv' ? 2000 : 1000, icon: L.divIcon({ className: '', html: '<div class="edhit"><div class="' + cls + '"></div></div>', iconSize: [sz, sz], iconAnchor: [sz / 2, sz / 2] }) }).addTo(map()); LY.push(m); return m; };
    E.rd.many = vis > 120; E.rd.lines.forEach(function (l, li) {
      l.forEach(function (c, i) {
        if (!vb.contains(c) || (E.rd.many && i && i < l.length - 1)) return; var v = pin(c, 'edrv', 30); v._rdv = [li, i];
        var sn = snapper('r', roadLines); v.on('drag', function (e) { var t = l.slice(); t[i] = sn.at(e.target.getLatLng()); if (body[li]) body[li].setLatLngs(t); });
        v.on('dragend', function (e) { var q = sn.at(e.target.getLatLng()); sn.end(); rdPush(function () { l[i] = q; }); });
        v.on('click', function () { if (E.rd.id && l.length <= 2) { toast('これ以上、点を減らせません。道路ごと消すときは「削除」を押してください。', 2500); return; } rdPush(function () { l.splice(i, 1); }); });
        var n = l[i + 1]; if (!n || E.rd.many) return; var a = pxOf(c), b = pxOf(n); if ((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) < 1600) return; var mp = [(c[0] + n[0]) / 2, (c[1] + n[1]) / 2], k = pin(mp, 'edrm', 22); k._rdm = [li, i];
        k.on('click', function () { rdPush(function () { l.splice(i + 1, 0, mp); }); });
      });
    });
  }
  function saveRdCore() {
    var r = E.rd, ls = r.lines.filter(function (l) { return l.length >= 2; }); if (!ls.length) throw new Error('2点以上タップしてください。'); if (rdLen() < 1) throw new Error('道路が短すぎます。');
    var b = { areaId: S.cur, hw: r.hw, shape: SADO.shpEnc(ls.map(function (l) { return [l]; })) }; if (r.id) { b.id = r.id; b.was = r.was; }
    return api('saveRoad', b).then(function (x) { SADO.roadLocal(x.id, x.hw, x.enc, x.ver, x.st); S.editedAt = Date.now(); clearRd(); E.rd = null; return x; });
  }
  function okRd() {
    if (!E.rd || !rdDirty()) return; var nw = !E.rd.id; $('#edRdOk').disabled = true;
    Promise.resolve().then(saveRdCore).then(function () { toast(nw ? '道路を追加しました。続けて描けます。' : '道路を保存しました。', 2000); if (nw && E.mode === 'road') startRd(null); else { paint(); redraw(); } }, function (e) { paint(); fail(e); });
  }
  function delRd() {
    var r = E.rd; if (!r || !r.id || !window.confirm('この道路を削除しますか？\n編集モードを終了すると、完全に削除されます。終了するまでは「戻す」で取り消せます。\n(QGISへ書き出すと、QGISの道路レイヤからも外れます)')) return;
    api('saveRoad', { areaId: S.cur, id: r.id, del: true, was: r.was }).then(function (x) { SADO.roadLocal(x.id, x.hw, '', x.ver); E.dels.push({ t: Date.now(), k: 'rd', area: S.cur, items: [{ id: x.id }] }); keepDels(); clearRd(); E.rd = null; toast('道路を削除しました。「戻す」で取り消せます。', 2500); paint(); redraw(); }, fail);
  }
  function resetRd() {
    var r = E.rd; if (!r || !r.id || !window.confirm('アプリで直した内容をやめて、QGISから取り込んだ道路に戻しますか？')) return;
    api('saveRoad', { areaId: S.cur, id: r.id, reset: true, was: r.was }).then(function (x) { SADO.roadLocal(x.id, x.hw, x.enc, x.ver, x.st); clearRd(); E.rd = null; toast('元の道路に戻しました。'); paint(); redraw(); }, fail);
  }
  // ---------- 灰色の建物を選んで、まとめて「記録する建物」にする ----------
  function gsList() { return Object.keys(E.gs || {}).map(function (k) { return E.gs[k]; }); }
  function clearGs() { (E.gsL || []).forEach(rm); E.gsL = []; gsList().forEach(function (o) { rm(o.ly); }); E.gs = {}; }
  function drawGs() { // 選べる建物は、だいだい色の点線で囲む
    (E.gsL || []).forEach(rm); E.gsL = []; if (E.mode !== 'gray') return; var l = SADO.graysHere(), ps = []; l.forEach(function (o) { o.ll.forEach(function (p) { ps.push(p); }); }); if (ps.length) E.gsL.push(L.polygon(ps, { color: '#ef6c00', weight: 1.5, dashArray: '4 3', fillColor: '#ef6c00', fillOpacity: 0.1, interactive: false }).addTo(map())); E.gsN = l.length;
  }
  function pickG(o, on) { var k = o.enc; if (E.gs[k]) { if (on) return false; rm(E.gs[k].ly); delete E.gs[k]; return true; } E.gs[k] = { enc: k, name: o.name, pt: o.pt, ly: L.polygon(o.ll, { color: '#ef6c00', weight: 3, fillColor: '#ef6c00', fillOpacity: 0.55, interactive: false }).addTo(map()) }; return true; }
  function tapGray(ll) {
    var hit = SADO.graysHere().filter(function (o) { return SADO.inLL(o.ll, ll.lat, ll.lng); })[0]; if (hit) { pickG(hit); paint(); return; }
    toast(SADO.bldAt(ll.lat, ll.lng) ? 'この建物は、もう記録する建物です。' : '灰色の建物をタップしてください。', 1500);
  }
  function grayOk() {
    var l = gsList(), ar = S.cur; if (!l.length) return; if (l.length > 100) { toast('一度にできるのは100軒までです。', 2500); return; } if (l.length === 1) { grayDialog(l[0]); return; }
    modal('記録する建物にする', '<div>選んだ ' + l.length + '軒を、「' + esc(areaName(ar)) + '」の、訪問の記録を付ける建物にします。</div><div class="note">一軒家として追加します。名前や部屋は、追加したあとに建物をタップして直せます。</div>', l.length + '軒を記録する建物にする', function () {
      return api('promoteGrays', { areaId: ar, items: l.map(function (o) { return { enc: o.enc, lat: o.pt[0], lng: o.pt[1] }; }) }).then(function (r) { grayDone(ar, r.list, l); toast(r.list.length + '軒を、記録する建物にしました。' + (r.miss ? '(' + r.miss + '軒は、できませんでした)' : ''), 2500); });
    });
  }
  function grayDone(ar, list, l) {
    var by = {}; l.forEach(function (o) { by[o.enc] = o; }); list.forEach(function (x) { var o = by[x.enc]; if (!o) return; localAdd(ar, { buildingId: x.buildingId, buildingName: x.buildingName, lat: o.pt[0], lng: o.pt[1] }, []); SADO.grayToBld(ar, x.enc, x.buildingId); if (E.gs && E.gs[x.enc]) { rm(E.gs[x.enc].ly); delete E.gs[x.enc]; } }); redraw(); drawGs(); paint();
  }
  // 記録しない建物(灰色)をタップしたとき
  function grayDialog(g) {
    modal('記録しない建物', '<div>この建物を、訪問の記録を付ける建物にしますか？</div><label>名前(空のままでもOK)</label><input id="gyN" maxlength="60" value="' + esc(g.name) + '"><div class="note">「' + esc(areaName(S.cur)) + '」に一軒家として追加します。部屋や形は、追加したあとに建物をタップして直せます。</div>', '記録する建物にする', function () {
      var ar = S.cur, nm = ($('#gyN').value || '').trim();
      return api('promoteGray', { areaId: ar, enc: g.enc, lat: g.pt[0], lng: g.pt[1], name: nm }).then(function (r) { grayDone(ar, [{ buildingId: r.buildingId, buildingName: nm, enc: g.enc }], [g]); toast('記録する建物にしました。', 2000); });
    });
  }

  // ---------- 削除と、灰色にする。「戻す」と、本当の削除 ----------
  // 削除・灰色にするは、その場で全員の地図に反映するが、サーバーではまだ「削除済み」の印だけ。編集モードを終了するまでは「戻す」で元に戻せる。
  // 終了したときに finishEdits で、記録ごと本当に削除する。途中でブラウザを閉じたときのために端末にも控え、次に開いたとき(1分以上たっていれば)に続きを片づける
  var DK = 'sadoEditDels:', DID = DK + Math.random().toString(36).slice(2, 10), LEFT = null, PRE = null, fin = null; // LEFT: 終了したのに、まだ送れていない削除。PRE: いま送っている削除(返事が届く前に画面を閉じても、続きを片づけられるように、送る前に控える)
  var DEL_NOTE = '編集モードを終了すると、部屋と訪問の記録も一緒に完全に削除され、元に戻せなくなります。終了するまでは「戻す」で取り消せます。';
  function dLists(l, base) { var o = { b: [], g: [], r: [], rd: [] }; if (base) Object.keys(o).forEach(function (k) { o[k] = (base[k] || []).slice(); }); l.forEach(function (e) { e.items.forEach(function (x) { if (o[e.k].indexOf(x.id) < 0) o[e.k].push(x.id); }); }); return o; }
  function dN(o) { return o ? o.b.length + o.g.length + o.r.length + o.rd.length : 0; }
  function dText(o) { return [['b', '建物', '軒'], ['r', '部屋', '室'], ['rd', '道路', '本']].filter(function (t) { return o[t[0]].length; }).map(function (t) { return t[1] + ' ' + o[t[0]].length + t[2]; }).join('・'); }
  function keepDels() { try { var o = dLists(PRE ? E.dels.concat([PRE]) : E.dels, LEFT); if (!dN(o)) { localStorage.removeItem(DID); return; } o.u = String((S.user && S.user.loginId) || ''); o.t = Date.now(); localStorage.setItem(DID, JSON.stringify(o)); } catch (e) {} }
  function pre(k, ids, p) { PRE = { k: k, items: ids.map(function (i) { return { id: i }; }) }; keepDels(); var off = function () { PRE = null; keepDels(); }; return p().then(function (r) { off(); return r; }, function (e) { off(); throw e; }); }
  // 手元のデータから外し、戻すための控えを作る。k: b = 削除 / g = 灰色
  function takeOut(k, ids) {
    var d = S.data[S.cur], w = {}, it; ids.forEach(function (i) { w[i] = 1; var u = E.undo.filter(function (x) { return x.bid === i; })[0], b = u && d.buildings.filter(function (x) { return x.buildingId === i; })[0]; if (b) { b.lat = u.prev.lat; b.lng = u.prev.lng; } delete E.pend[i]; }); // まだ保存していない移動は、なかったことにする
    it = d.buildings.filter(function (b) { return w[b.buildingId]; }).map(function (b) { return { id: b.buildingId, b: b, rs: d.rooms.filter(function (r) { return r.buildingId === b.buildingId; }) }; });
    d.buildings = d.buildings.filter(function (b) { return !w[b.buildingId]; }); d.rooms = d.rooms.filter(function (r) { return !w[r.buildingId]; }); E.undo = E.undo.filter(function (u) { return !w[u.bid]; }); E.sel = {}; stash();
    E.dels.push({ t: Date.now(), k: k, area: S.cur, items: it }); keepDels(); return it;
  }
  function delBlds(ids) { return pre('b', ids, function () { return api('setActiveMany', { kind: 'building', ids: ids, active: false }).then(function () { takeOut('b', ids); SADO.closeSheet(true); redraw(); paint(); }); }); }
  function grayBlds(ids) {
    return pre('g', ids, function () { return api('grayBuildings', { ids: ids }).then(function (r) { var it = takeOut('g', r.ids); it.forEach(function (o) { SADO.bldToGray(S.cur, o.b); }); SADO.closeSheet(true); redraw(); paint(); toast(it.length + '軒を、灰色の建物にしました。' + (r.skip ? '形のない建物 ' + r.skip + '軒は、そのままです。' : ''), 2500); }); });
  }
  function hasSh(id) { var b = ((S.data[S.cur] || {}).buildings || []).filter(function (x) { return x.buildingId === id; })[0]; return !!(b && SADO.bldLL(b.areaId || S.cur, b)); }
  function undoDel() {
    var e = E.dels[E.dels.length - 1]; if (!e || E.wait) return; E.wait = 1; $('#edUndoBtn').disabled = true;
    var p = e.k === 'rd' ? api('saveRoad', { areaId: e.area, id: e.items[0].id, undel: true }).then(function (x) { SADO.roadLocal(x.id, x.hw, x.enc, x.ver, x.st); })
      : api('restoreEdits', e.k === 'r' ? { r: e.items.map(function (o) { return o.id; }) } : { b: e.items.map(function (o) { return { id: o.id, rooms: o.rs.map(function (r) { return r.roomId; }) }; }) }).then(function () {
        var d = S.data[e.area]; if (!d) return; e.items.forEach(function (o) { if (e.k === 'r') { if (!d.rooms.some(function (r) { return r.roomId === o.id; })) d.rooms.push(o.r); return; } if (d.buildings.some(function (b) { return b.buildingId === o.id; })) return; d.buildings.push(o.b); d.rooms = d.rooms.concat(o.rs); if (e.k === 'g') SADO.bldBack(e.area, o.b); });
        S.editedAt = Date.now(); try { SADO.idb.set('area', e.area, d); } catch (x) {}
      });
    p.then(function () { var a = e.area !== S.cur && areaName(e.area), n = e.items.length, f = e.items[0]; toast((a ? '「' + a + '」の' : '') + (e.k === 'rd' ? '道路の削除を取り消しました。' : e.k === 'r' ? '部屋「' + (f.r.roomName || '') + '」の削除を取り消しました。' : (n > 1 ? n + '軒' : '「' + (f.b.buildingName || '名前なし') + '」') + (e.k === 'g' ? 'を、記録する建物に戻しました。' : 'の削除を取り消しました。')), 2500); }, function (x) { fail(x); if (!/完全に削除/.test(String(x && x.message))) throw x; })
      .then(function () { E.dels = E.dels.filter(function (x) { return x !== e; }); keepDels(); }, function () {}).then(function () { E.wait = 0; paint(); redraw(); if (E.mode === 'gray') { drawGs(); paint(); } });
  }
  // 編集モードを終了したとき・前の続き: 本当に削除する(40件ずつ)
  function finishDels(o, done) {
    LEFT = dLists([], dLists(E.dels, LEFT)); E.dels = []; if (o) LEFT = dLists([], { b: LEFT.b.concat(o.b), g: LEFT.g.concat(o.g), r: LEFT.r.concat(o.r), rd: LEFT.rd.concat(o.rd) }); keepDels(); if (!dN(LEFT) || fin) return fin || Promise.resolve();
    var all = dLists([], LEFT); fin = (function next() {
      if (!dN(LEFT)) return Promise.resolve(); var q = {}, n = 0; ['b', 'g', 'r', 'rd'].forEach(function (k) { q[k] = LEFT[k].slice(0, 40 - n); n += q[k].length; });
      return api('finishEdits', q).then(function (r) { Object.keys(q).forEach(function (k) { LEFT[k] = LEFT[k].filter(function (i) { return q[k].indexOf(i) < 0; }); }); keepDels(); if (r && r.mv && S.settings) S.settings.mapVer = r.mv; return next(); });
    })().then(function () { fin = null; LEFT = null; keepDels(); if (done) done(); toast(dText(all) ? dText(all) + 'を、完全に削除しました。' : '灰色にした建物の、訪問の記録を削除しました。', 2500); }, function (e) { fin = null; if (e && e.server) { toast('削除を最後まで終えられませんでした。次にアプリを開いたときに、続きを行います。\n' + e.message, 6000); } }); return fin;
  }
  function resumeDels() { // 途中で閉じた編集の続き・電波がなくて送れなかった分
    if (E.on || fin || !S.online || !S.token || !canEdit()) return; if (LEFT && dN(LEFT)) { finishDels(); return; }
    try { for (var i = localStorage.length - 1; i >= 0; i--) { var k = localStorage.key(i), o; if (!k || k.indexOf(DK) !== 0 || k === DID) continue; o = JSON.parse(localStorage.getItem(k) || 'null'); if (!o || !o.b) { localStorage.removeItem(k); continue; } if (o.u !== String(S.user.loginId) || Date.now() - o.t < 60000) continue; finishDels(o, (function (key) { return function () { try { localStorage.removeItem(key); } catch (e) {} }; })(k)); return; } } catch (e) {}
  }
  SADO._resumeDels = resumeDels; SADO.editMode = function () { return E.on ? E.mode : null; }; // editMode: 作業中の種類(道路・灰色の建物など)
  setInterval(function () { if (E.on && E.dels.length) keepDels(); else resumeDels(); }, 20000); setTimeout(resumeDels, 5000); window.addEventListener('online', function () { setTimeout(resumeDels, 3000); });

  // ---------- 戻す・確定 ----------
  function undo() {
    if (E.mode === 'road' && rdDirty()) { var y = JSON.parse(E.rd.undo.pop()); E.rd.lines = y[0]; E.rd.hw = y[1]; drawRd(); paint(); return; }
    if (E.mode === 'shape' && shDirty()) { var z = JSON.parse(E.sh.undo.pop()); if (E.sh.bid && !z[0][0][0].length) { endMode(); paint(); redraw(); return; } E.sh.polys = z[0]; E.sh.draw = z[1]; drawSh(); paint(); return; }
    var lm = E.undo.length && !E.mode ? E.undo[E.undo.length - 1].t || 1 : 0, ld = E.dels.length ? E.dels[E.dels.length - 1].t : 0;
    if (E.mode === 'house' && E.pts.length) { var p = E.pts.pop(); if (p) rm(p.m); paint(); }
    else if (E.mode === 'area' && E.av.length) { E.av.pop(); drawAv(); paint(); }
    else if (ld && ld > lm && !(E.mode === 'bound' && E.bd && E.bd.undo.length)) undoDel(); // 削除・灰色にするを、なかったことにする
    else if (E.mode === 'bound') { if (!E.bd || !E.bd.undo.length) return; E.bd.last = E.bd.undo.pop(); var bs = JSON.parse(E.bd.last); E.bd.rings = bs[0]; E.bd.ch = bs[1]; syncBd(); }
    else if (!E.mode) undoMove();
  }

  // ---------- 建物のシートの下に出す道具 ----------
  SADO.editRoom = function (roomId, patch) { // 編集者・区域係: 部屋名・階数の変更
    if (patch.roomName !== undefined && !patch.roomName) { toast('部屋名は空にできません。'); return; }
    var p = { roomId: roomId }; for (var k in patch) p[k] = patch[k];
    api('updateRoom', p).then(function () { toast('保存しました。', 1200); return SADO.reloadCur(); }, fail);
  };
  SADO.sheetTools = function (b) {
    var nr = SADO.roomsOf ? SADO.roomsOf(b.areaId || S.cur, b.buildingId).length : 0;
    var sm = SADO.shapeMode && SADO.shapeMode(), hs = sm && SADO.bldLL(b.areaId || S.cur, b);
    return '<div class="tools edtools"><div class="flabel">この建物を編集</div><div class="row">' + (sm ? '<button class="btn small primary" data-act="ed:shape" data-v="' + esc(b.buildingId) + '">' + (hs ? '形を直す' : '形を描く') + '</button>' + (b.sh && SADO.shapeOf(b.areaId || S.cur, b.buildingId) ? '<button class="btn small" data-act="ed:shapeReset" data-v="' + esc(b.buildingId) + '">元の形に戻す</button>' : '') : '') + '<button class="btn small primary" data-act="ed:addRooms" data-v="' + esc(b.buildingId) + '">＋ 部屋を追加</button>' + (nr >= 2 ? '<button class="btn small" data-act="ed:roomOrder" data-v="' + esc(b.buildingId) + '">部屋の並び順</button>' : '') + '<button class="btn small danger" data-act="ed:delB" data-v="' + esc(b.buildingId) + '">この建物を削除</button>' + (hs ? '<button class="btn small" data-act="ed:toGray" data-v="' + esc(b.buildingId) + '">灰色の建物にする</button>' : '') + '</div>' +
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
    if (!E.box || (E.mode !== 'multi' && E.mode !== 'gray') || (ev.button !== undefined && ev.button > 0)) return;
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
    if (E.mode === 'gray') { SADO.graysHere().forEach(function (o) { var p = map().latLngToContainerPoint(o.pt); if (p.x >= l && p.x <= r && p.y >= t && p.y <= btm && pickG(o, true)) n++; }); paint(); toast(n ? n + '軒を選択に加えました。' : '囲んだ範囲に、新しく選べる灰色の建物はありません。', 1500); return; }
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
  function delSel(gray) { // gray: 削除ではなく、灰色の建物にする
    var ids = selIds(); if (!ids.length) return;
    var d = S.data[S.cur], names = ids.map(function (id) { var b = d.buildings.filter(function (x) { return x.buildingId === id; })[0]; return b ? (b.buildingName || '(名前なし)') : ''; }).filter(Boolean);
    var list = '<div class="note" style="margin-top:6px;max-height:30vh;overflow:auto">' + names.slice(0, 30).map(esc).join('、') + (names.length > 30 ? ' ほか' + (names.length - 30) + '件' : '') + '</div>';
    if (gray) {
      var no = ids.filter(function (i) { return !hasSh(i); }).length; if (no === ids.length) { toast('形のない建物は、灰色の建物にできません。', 3000); return; }
      modal('灰色の建物にする', '<div>選んだ ' + (ids.length - no) + '件を、訪問の記録を付けない、灰色の建物にします。</div><div class="note" style="margin-top:6px">訪問の記録と、拒否・注意の印は削除されます(編集モードを終了するまでは「戻す」で取り消せます)。' + (no ? '形のない建物 ' + no + '件は、そのままです。' : '') + '</div>' + list, '灰色にする', function () { return grayBlds(ids.filter(hasSh)); }, true); return;
    }
    modal('選んだ建物を削除', '<div>' + ids.length + '件の建物を削除します。地図と一覧から消えます。</div><div class="note" style="margin-top:6px">' + DEL_NOTE + '</div>' + list, '削除する', function () {
      return delBlds(ids).then(function () { toast(ids.length + '件の建物を削除しました。「戻す」で取り消せます。', 2500); });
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
      case 'road': if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); break; } SADO.closeSheet(); setMode('road'); break;
      case 'gray': if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); break; } SADO.closeSheet(); E.gs = E.gs || {}; setMode('gray'); if (E.mode === 'gray') { drawGs(); paint(); if (!E.gsN) toast('この区域に、灰色の建物はありません。', 2000); } break;
      case 'grayOk': grayOk(); break;
      case 'grayNone': gsList().forEach(function (o) { rm(o.ly); }); E.gs = {}; paint(); break;
      case 'rdNew': startRd(null); break;
      case 'rdType': if (E.rd && E.rd.hw !== v) { rdPush(function () { E.rd.hw = v; }); if (!E.rd.id) E.rdHw = v; } break;
      case 'rdExt': if (E.rd) { E.rd.draw = !E.rd.draw; paint(); } break;
      case 'rdOk': okRd(); break;
      case 'rdDel': delRd(); break;
      case 'rdReset': resetRd(); break;
      case 'box': boxToggle(); break;
      case 'selAll': selAll(); break;
      case 'selNone': selNone(); break;
      case 'delSel': delSel(); break;
      case 'graySel': delSel(true); break;
      case 'restore': restoreDialog(); break;
      case 'square': squareSh(); break;
      case 'snap': toolSw(snKind()); break;
      case 'topo': toolSw('t'); break;
      case 'shape':
        var sb = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === v; })[0]; if (!sb) break; if (count()) { toast('先に「保存して終了」か「戻す」で、いまの変更を片づけてください。', 3000); break; }
        SADO.closeSheet(); endMode(); try { startShape(sb, SADO.isApt && SADO.isApt(sb) ? 'apt' : 'house'); } catch (e) { fail(e); } paint(); redraw(); try { map().setView([sb.lat, sb.lng], Math.max(map().getZoom(), 19, shZoom())); drawSh(); paint(); } catch (e) {}
        break;
      case 'shapeReset':
        var rb = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === v; })[0], ol = rb && SADO.shapeOf(rb.areaId || S.cur, v); if (!ol || !window.confirm('アプリで直した形をやめて、QGISから取り込んだ形に戻しますか？')) break; var op = SADO.innerPt(ol[0][0]);
        api('saveBuildingShape', { buildingId: v, shape: '', lat: op[0], lng: op[1] }).then(function (r) { return shSaved(v, { enc: '', lat: op[0], lng: op[1] }, r, '元の形に戻しました。'); }).then(function () { redraw(); }, fail);
        break;
      case 'toolOk': if (E.mode === 'shape') shapeOk(); else if (E.mode === 'house') houseDialog(); else if (E.mode === 'area') areaDialog(); else if (E.mode === 'bound') saveBound(); break;
      case 'undo': undo(); break;
      case 'save': save(); break;
      case 'saveQuit': save(true); break;
      case 'addRooms': addRoomsDialog(v); break;
      case 'roomOrder': roomOrderDialog(v); break;
      case 'delRoom':
        var r = S.data[S.cur].rooms.filter(function (x) { return x.roomId === v; })[0];
        if (r && window.confirm('部屋「' + r.roomName + '」を削除しますか？\n編集モードを終了すると、訪問の記録も一緒に完全に削除されます。終了するまでは「戻す」で取り消せます。')) pre('r', [v], function () { return api('setActive', { kind: 'room', id: v, active: false }).then(function () { var d = S.data[S.cur]; d.rooms = d.rooms.filter(function (x) { return x.roomId !== v; }); stash(); E.dels.push({ t: Date.now(), k: 'r', area: S.cur, items: [{ id: v, r: r }] }); keepDels(); toast('部屋を削除しました。「戻す」で取り消せます。', 2500); redraw(); paint(); }); })['catch'](fail);
        break;
      case 'delB':
        var b = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === v; })[0];
        if (b && window.confirm('建物「' + (b.buildingName || '名前なし') + '」を削除しますか？\n' + DEL_NOTE)) delBlds([v]).then(function () { toast('建物を削除しました。「戻す」で取り消せます。', 2500); }, fail);
        break;
      case 'toGray':
        var gb = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === v; })[0];
        if (gb && window.confirm('建物「' + (gb.buildingName || '名前なし') + '」を、訪問の記録を付けない、灰色の建物にしますか？\n訪問の記録と、拒否・注意の印は削除されます(編集モードを終了するまでは「戻す」で取り消せます)。')) grayBlds([v])['catch'](fail);
        break;
      case 'moveB':
        var to = $('#bArea').value; if (!to || to === S.cur) { toast('別の区域を選んでください。'); break; }
        api('setBuildingArea', { buildingId: v, areaId: to }).then(function () { var d = S.data[S.cur]; d.buildings = d.buildings.filter(function (x) { return x.buildingId !== v; }); d.rooms = d.rooms.filter(function (x) { return x.buildingId !== v; }); stash(); SADO.closeSheet(); toast('区域を変更しました。'); redraw(); }, fail);
        break;
    }
  };
  paint();
})();
