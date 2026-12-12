/* 佐渡住宅GAS: 管理者画面(管理・データ編集・報告・履歴・一括クリア・アカウント・動作設定・分析・取込書出) */
(function () {
  'use strict';
  var SADO = window.SADO, esc = SADO.esc, $ = SADO.$, toast = SADO.toast;
  var TABS = [['areas', '区域管理'], ['bulk', '一括クリア'], ['reports', '報告一覧'], ['edit', '区域編集'], ['accounts', 'アカウント'], ['settings', '動作設定'], ['logs', '履歴・ログ'], ['record', '記録'], ['analysis', '分析'], ['io', '取込・書出'], ['guide', '利用ガイド']];
  var MODE = 'admin'; // 'admin'=管理メニュー(区域編集を除く) / 'edit'=編集メニュー(区域編集だけ)
  function isMaint() { return !!(SADO.S && SADO.S.user && SADO.S.user.role === 'maintainer'); }
  function RN(r) { return SADO.roleName ? SADO.roleName(r) : r; } // 権限の表示名(動作設定で変えられる)
  function roleOpts(sel) { return (SADO.roleIds || ['editor', 'editorPlus', 'maintainer', 'admin']).map(function (r) { return '<option value="' + r + '"' + (sel === r ? ' selected' : '') + '>' + esc(RN(r)) + '</option>'; }).join(''); }
  function anOn() { return !(SADO.S && SADO.S.settings && SADO.S.settings.analysisEnabled === false); } // 動作設定の「分析機能」
  function tabsNow() { return MODE === 'edit' ? TABS.filter(function (t) { return t[0] === 'edit'; }) : TABS.filter(function (t) { return t[0] !== 'edit' && (t[0] !== 'analysis' || anOn()); }); }
  var tab = 'areas', C = { ad: null, editArea: '', showHidden: false, filter: '', seq: 0, cat: '', q: '', exp: {} };
  function CN() { return SADO.catNames(); } // 区域の分類名(動作設定の「区域の分類と色と透過」)
  function isAptC(n) { return SADO.isAptName(n); }
  function okCat(c) { return CN().indexOf(c) >= 0 ? c : CN()[0]; }
  // データを読み込む呼び出し(get〜)は、読み込み中に別のタブへ切り替えたら結果を捨てる(古いタブの内容で画面が上書きされて、切り替わらなく見えるのを防ぐ)
  var CACHE = {}, REV = 0, QUIET_ = true;
  function ckey(a, p) { return a + '|' + JSON.stringify(p || {}); }
  function clone(o) { return o === undefined ? o : JSON.parse(JSON.stringify(o)); }
  // 書き込みのあとは、覚えていたデータをすべて捨てる(古いデータが出ないように)。区域メニューなど、ほかの画面も裏で最新にする
  function invalidate() { CACHE = {}; REV++; }
  SADO.adminInvalidate = invalidate;
  function typing() { var e = document.activeElement, b = $('#adBody'); return !!(e && b && b.contains(e) && /INPUT|TEXTAREA|SELECT/.test(e.tagName)); }
  function api(a, p) { return SADO.bg ? SADO.bg(api0(a, p)) : api0(a, p); } // 通信のあいだ、右上に「処理中…」
  function api0(a, p) {
    var my = C.seq;
    if (a.indexOf('get') !== 0) {
      invalidate();
      var w = SADO.api(a, p, QUIET_);
      w.then(function () { invalidate(); if (SADO.refreshBootstrap) SADO.refreshBootstrap(); }, function () {});
      return w;
    }
    var key = ckey(a, p), hit = CACHE[key], rev = REV;
    var f = fetchGet(a, p, hit).then(function (r) { if (rev === REV) CACHE[key] = r; return r; });
    if (hit !== undefined && SADO.bg) SADO.bg(f); // すでに出した中身を裏で取り直しているあいだも「処理中…」
    if (hit !== undefined) { // すでに持っているものは、すぐ出す。裏で取り直して、変わっていたら描き直す
      f.then(function (r) { if (rev === REV && my === C.seq && JSON.stringify(r) !== JSON.stringify(hit) && !typing() && !document.getElementById('modal')) go(tab); }, function () {});
      return new Promise(function (res) { res(clone(hit)); }).then(function (r) { if (my !== C.seq) return new Promise(function () {}); return r; });
    }
    return new Promise(function (res, rej) { f.then(function (r) { if (my === C.seq) res(clone(r)); }, function (e) { if (my === C.seq) rej(e); }); });
  }
  var preAt = 0, BUNDLE_ = ['getAdminAreas', 'getUsers', 'getReports', 'getSettings'], VER_ = {};
  // 区域一覧・アカウント・報告・動作設定は、持っている版を送って「変わった?」だけ確かめる(同じなら中身を受け取らない。以前は開くたびに全部受け取っていた)
  function fetchGet(a, p, hit) {
    if (BUNDLE_.indexOf(a) < 0 || Object.keys(p || {}).length) return SADO.api(a, p, QUIET_);
    var v = hit !== undefined ? VER_[a] || '' : '', me = SADO.S.user && SADO.S.user.loginId;
    return SADO.api('getAdminBundle', { items: [{ action: a, ifVer: v }] }, QUIET_).then(function (r) {
      var x = r && r.results && r.results[a]; if (!x) throw new Error('読み込めませんでした。'); if (x.error) throw new Error(x.error);
      if (x.same && hit !== undefined) return hit;
      VER_[a] = x.ver; SADO.idb.set('kv', 'adm:' + a, { loginId: me, ver: x.ver, data: x.data }); return x.data;
    });
  }
  SADO.prefetchAdmin = function () { // 管理メニューのデータを、先に取っておく(開いたときに、待たずに出る)
    if (preAt && Date.now() - preAt < 60000) return; preAt = Date.now(); // 起動のときに2か所から呼ばれても、1回だけ読む(以前は同じ5つを2回ずつ読んでいた)
    var rev = REV, idb = SADO.idb, me = SADO.S.user && SADO.S.user.loginId, put = function (a, r, v) { CACHE[ckey(a, {})] = r; if (v) VER_[a] = v; if (a === 'getAdminAreas') { C.ad = r; C.adT = Date.now(); } if (a === 'getProgress') C.prog = r; };
    // 4種類を1回の通信で。端末に保存した版を送り、変わっていないものは「同じ」だけ返る(以前は4回の通信で、毎回すべて受け取っていた)
    Promise.all(BUNDLE_.map(function (a) { return idb.get('kv', 'adm:' + a).then(function (x) { return x && x.loginId === me ? x : null; }, function () { return null; }); })).then(function (saved) {
      return SADO.api('getAdminBundle', { items: BUNDLE_.map(function (a, i) { return { action: a, ifVer: saved[i] ? saved[i].ver : '' }; }) }, true).then(function (r) {
        if (rev !== REV) return;
        BUNDLE_.forEach(function (a, i) {
          var x = r && r.results && r.results[a]; if (!x || x.error) return;
          var d = x.same ? (saved[i] && saved[i].data) : x.data; if (d === undefined || d === null) return;
          put(a, d, x.ver); if (!x.same) idb.set('kv', 'adm:' + a, { loginId: me, ver: x.ver, data: d });
        });
      });
    }).then(null, function () {});
    if (SADO.loadProg) SADO.loadProg().then(function () { if (rev === REV && SADO.S.prog) put('getProgress', SADO.S.prog); }); // 進み具合は、画面側が読んだものを使う(同じ内容を2回読まない)
  };
  // 読み込み中・処理中は、画面をグレーにして、くるくるを出す
  // 処理のあいだ、その画面を操作できないようにする覆い。0.25秒より長くかかるときは、くるくる(ロゴ)と「処理中…」を出す(タブの切り替えはできる)
  function busy(on, label) {
    var m = document.getElementById('adMask'), a = $('#admin'), b = $('#adBody');
    if (!on) { if (m && m.parentNode) { clearTimeout(m._t); m.parentNode.removeChild(m); } return; }
    if (m) { var nt = m.querySelector('.note'); if (nt && label) nt.textContent = label; return; }
    if (!a || !b) return;
    var gl = document.getElementById('loading'); if (gl) gl.classList.add('hidden');
    m = document.createElement('div'); m.id = 'adMask';
    m.innerHTML = '<div class="loadbox"><div class="spin"></div><div class="note">' + esc(label || '読み込み中…') + '</div></div>';
    if (SADO.applyLogo) SADO.applyLogo(m.querySelector('.spin'));
    m._t = setTimeout(function () { m.classList.add('show'); }, 250);
    m.style.top = Math.max(0, b.getBoundingClientRect().top) + 'px'; a.appendChild(m);
  }
  function body(h) { var b = $('#adBody'); if (b) b.innerHTML = h; busy(false); }
  // 項目名と配置だけ先に出す(中身は読み込めたら入る)
  var SKEL = { areas: 2, bulk: 2, reports: 1, edit: 2, accounts: 2, settings: 2, logs: 2, record: 1, analysis: 1, io: 4, guide: 6 }; // 見出しの文字は出さない(実際の画面と食い違わないように)。枠の数だけ先に出す
  function skeleton(t) { var n = SKEL[t] || 1, h = ''; for (var k = 0; k < n; k++) h += '<div class="card"><div class="sk short" style="height:18px;width:38%;margin-bottom:12px"></div><div class="sk"></div><div class="sk"></div><div class="sk short"></div></div>'; return h; }
  function val(id) { var e = document.getElementById(id); return e ? e.value : ''; }
  function fail(e) { busy(false); toast(e.message || String(e), 6000); }
  function opts(list, valKey, labKey, sel, blank) { return (blank ? '<option value="">' + esc(blank) + '</option>' : '') + list.map(function (x) { return '<option value="' + esc(x[valKey]) + '"' + (String(x[valKey]) === String(sel) ? ' selected' : '') + '>' + esc(x[labKey]) + '</option>'; }).join(''); }
  // 小さな区域の選択肢を、大きな区域ごとにまとめて出す(親区域そのものは含めない)
  function areaOpts(list, sel, blank, withPar) {
    var kids = list.filter(function (a) { return !a.isParent; }), pn = {}; list.forEach(function (a) { if (a.isParent) pn[a.areaId] = a.areaName; });
    var by = {}, order = [], loose = [];
    kids.forEach(function (a) { if (a.parentId && pn[a.parentId]) { if (!by[a.parentId]) { by[a.parentId] = []; order.push(a.parentId); } by[a.parentId].push(a); } else loose.push(a); });
    var o = function (a) { return '<option value="' + esc(a.areaId) + '"' + (String(a.areaId) === String(sel) ? ' selected' : '') + '>' + esc(a.areaName) + '</option>'; };
    if (withPar) { // 区域編集用: 親区域そのものも選べる(子区域がなくなった親も出す)
      var po = function (a) { return '<option value="' + esc(a.areaId) + '"' + (String(a.areaId) === String(sel) ? ' selected' : '') + '>' + esc(a.areaName) + '(親区域)</option>'; };
      return (blank ? '<option value="">' + esc(blank) + '</option>' : '') + loose.map(o).join('') + list.filter(function (a) { return a.isParent; }).map(function (p) { return po(p) + (by[p.areaId] || []).map(function (k) { return o(k).replace('>', '>　'); }).join(''); }).join('');
    }
    return (blank ? '<option value="">' + esc(blank) + '</option>' : '') + loose.map(o).join('') + order.map(function (id) { return '<optgroup label="' + esc(pn[id]) + '">' + by[id].map(o).join('') + '</optgroup>'; }).join('');
  }
  function isOff(v) { return v === false || String(v).toLowerCase() === 'false'; }

  function open(mode) {
    MODE = mode === 'edit' ? 'edit' : 'admin'; tab = MODE === 'edit' ? 'edit' : (tab === 'edit' || (tab === 'analysis' && !anOn()) ? 'areas' : tab);
    var a = $('#admin'), u = SADO.S && SADO.S.user; a.classList.remove('hidden');
    a.innerHTML = '<div class="mhead"><button class="menu-back" data-act="menuHome">‹ メニュー</button><div class="t">' + (SADO.S.settings && SADO.S.settings.menuTitleEnabled === false ? '' : esc(MODE === 'edit' ? '編集' : ((SADO.S.settings && SADO.S.settings.appTitle) || '佐渡住宅GAS'))) + '</div>' + SADO.userInline() + '<button data-act="ad:close" aria-label="閉じる">✕</button></div>' +
      
      (MODE === 'edit' ? '' : '<div class="tabs grid">' + tabsNow().map(function (t) { return '<button class="tab" data-act="ad:tab" data-v="' + t[0] + '" id="adt-' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>') + '<div class="mbody" id="adBody"></div>';
    go(tab);
  }
  function close() { $('#admin').classList.add('hidden'); if (SADO.activeNav) SADO.activeNav('map'); SADO.refreshBootstrap(); }
  // ---------- 記録(記録シート = スプレッドシートの「使用記録」と、記録用ドキュメント) ----------
  // 区域の使用の開始・終了は、まず記録シートに書く。「ドキュメントに記入する」を押したとき、ドキュメントと照らし合わせて、まだ書いていないものだけを書く
  var REC_Y = '';
  function recDate(d) { var p = String(d || '').split('-'); return p.length === 3 ? Number(p[0]) + '/' + Number(p[1]) + '/' + Number(p[2]) : ''; }
  function loadRecord() {
    var my = C.seq; busy(true);
    SADO.api('getRecords', REC_Y ? { year: REC_Y } : {}, true).then(function (d) {
      if (my !== C.seq) return; busy(false);
      var doc = d.doc || {}, rows = d.rows || [], cur = d.year === d.cur;
      var setRow = function (lbl) { return '<div class="row" style="margin-top:8px"><input id="docUrl" placeholder="Google ドキュメントの URL" style="flex:1;min-width:200px"><button class="btn small primary" data-act="ad:docSet">' + lbl + '</button></div>'; };
      var st = function (r) { return r.skip ? '<span class="note" style="margin:0" title="' + (r.skip === 'notKid' ? '子区域ではない区域(記録用紙には子区域の行だけ)' : '区域がない(消した・使わない区域)') + 'なので、ドキュメントには書きません">対象外</span>' : r.docStart && (!r.end || r.docEnd) ? '<span style="color:var(--ok,#1e8e3e)">済</span>' : (r.docStart ? '完了日まだ' : '<b>まだ</b>'); };
      var unit = function (u) { return { '親区域': '親', '子区域': '子' }[u] || ''; };
      var dh;
      if (!doc.set) dh = '<div class="note"><b>まだ指定していません。</b>記録を書く Google ドキュメントの URL を貼って「指定する」を押します(このアプリを動かしているアカウントが編集できるドキュメントにしてください)。</div>' + setRow('指定する');
      else {
        dh = '<div class="bcr"><span>ドキュメント</span><b id="docTitle"><a href="' + esc(doc.url) + '" target="_blank" rel="noopener">(名前を確かめています…)</a></b></div>' + (doc.blocks >= 0 ? '<div class="bcr"><span>区域の行</span><b>' + (doc.blocks ? doc.blocks + '組(前回の記入のとき)' : 'まだありません(記入するとき、番号順の表を作ります)') + '</b></div>' : '') +
          '<div class="row" style="margin-top:8px"><label style="margin:0;white-space:nowrap">担当が「会衆」のときに書く名前</label><input id="docKaishu" value="' + esc(d.kaishu || '') + '" placeholder="(空なら「会衆」)" maxlength="20" style="flex:1;min-width:120px"><button class="btn small" data-act="ad:docKaishu">保存</button></div>' +
          '<div class="row" style="margin-top:10px"><button class="btn primary" data-act="ad:docSync" id="docSyncBtn">ドキュメントに記入する</button><button class="btn" data-act="ad:docPdf">PDFでダウンロード</button><span class="note" style="margin:0">' + esc(d.cur) + '年度で、まだ書いていない記録: <b>' + (cur ? d.pending : d.curPending) + '件</b></span></div>' +
          '<details style="margin-top:10px"><summary>新しい奉仕年度になったとき</summary><div class="note">9月に新しい奉仕年度になったら「' + esc(d.cur) + '年度の記録用紙を作る」を押します。今の記録用紙を同じフォルダ(アプリを動かしている Google アカウントのドライブ)にコピーして、名前・日付の記入を消し、奉仕年度と「前回完了した日付」を入れて、記録用に指定し直します。自分で用意したドキュメントを指定し直すこともできます。</div>' +
          '<button class="btn small" data-act="ad:newRecDoc">' + esc(d.cur) + '年度の記録用紙を作る</button>' + setRow('指定し直す') + '</details>';
        // ドキュメントを開くのは時間がかかるので、表を出したあとで名前を確かめる
        (SADO.bg || function (x) { return x; })(SADO.api('getDocInfo', {}, true)).then(function (inf) {
          var e = document.getElementById('docTitle'); if (!e || my !== C.seq) return;
          if (!inf.ok) { e.parentNode.outerHTML = '<div class="note" style="color:var(--danger)">' + esc(inf.error || '開けません') + '</div>'; return; }
          e.innerHTML = '<a href="' + esc(inf.url) + '" target="_blank" rel="noopener">' + esc(inf.title) + '</a>';
        }, function () {});
      }
      var how = '<div class="note">「ドキュメントに記入する」を押すと、この奉仕年度の記録をドキュメントと照らし合わせて、まだ書いていないもの(担当・割り当てた日付・完了した日付)だけを区域の行に書きます。親区域で使った記録は、その子区域それぞれの行に書きます。日付は「240707」の形です。子区域の行がなければ番号順の位置に足し、空いている「前回完了した日付」も入れます。スプレッドシートの「訪問管理」メニューの「記録用ドキュメントに記入する」でも同じことができます。</div>';
      var ysel = '<select id="recYear" style="width:auto">' + d.years.map(function (y) { return '<option value="' + esc(y) + '"' + (y === d.year ? ' selected' : '') + '>' + esc(y) + '年度</option>'; }).join('') + '</select>';
      var tbl = rows.length ? '<div style="overflow-x:auto"><table class="t" id="recTbl" style="margin-top:6px"><tr><th>区域</th><th>単位</th><th>担当</th><th>割り当て</th><th>完了</th><th>記入</th></tr>' + rows.map(function (r) {
          return '<tr><td>' + esc(r.areaName) + '</td><td>' + unit(r.unit) + '</td><td>' + esc(r.name) + '</td><td>' + recDate(r.start) + '</td><td>' + (r.end ? recDate(r.end) : '<span class="note" style="margin:0">使用中</span>') + '</td><td>' + st(r) + '</td></tr>'; }).join('') + '</table></div>'
        : '<div class="note">この年度の記録はまだありません。</div>';
      var defUntil = (Number(d.cur)) + '-08-31'; // 前の奉仕年度の終わり(9月始まり)
      var tidy = '<div class="card"><h3>記録シートの整理</h3><div class="note">ドキュメントに書き終えた記録(割り当てた日付・完了した日付とも)のうち、完了した日が指定した日までのものを、記録シートから消します。使用中の記録・まだ書いていない記録は消しません。区域ごとに一番新しい記録は、「開始をなかったことにする」で前の担当・日付に戻すときに使うので残します。</div>' +
        '<div class="row" style="margin-top:6px"><label style="margin:0">完了した日が</label><input type="date" id="recUntil" value="' + esc(defUntil) + '" style="width:auto"><label style="margin:0">まで</label></div>' +
        '<label class="row" style="margin-top:6px;gap:6px"><input type="checkbox" id="recSkip" style="width:auto">「対象外」の記録(消した区域・子区域ではない区域)も消す</label>' +
        '<button class="btn small danger" data-act="ad:recDel" style="margin-top:8px">消す記録を数える</button></div>';
      body('<div class="card"><h3>記録用ドキュメント</h3>' + how + dh + '</div>' +
        '<div class="card"><h3>記録シート</h3><div class="row" style="margin:0 0 4px">' + ysel + '<span class="note" style="margin:0">' + rows.length + '件(区域の番号順)</span></div><div class="note">区域の使用を始めたとき・終えたときに、スプレッドシートの「使用記録」シートに書かれます。「記入」は、ドキュメントに書いたかどうかです。記録用紙には子区域の行だけなので、親区域で使った記録は子区域それぞれの行に書き、子区域ではない区域は「対象外」です。</div>' + tbl + '</div>' + tidy);
    }, function (er) { busy(false); body('<div class="card"><div class="note">' + esc(er.message) + '</div></div>'); });
  }
  function go(t) {
    tab = t; TABS.forEach(function (x) { var b = $('#adt-' + x[0]); if (b) b.classList.toggle('on', x[0] === t); });
    C.seq++; var warm = Object.keys(CACHE).some(function (k) { return /^(getAdminAreas|getReports|getUsers|getSettings)\|/.test(k) && ({ areas: 'getAdminAreas', edit: 'getAdminAreas', reports: 'getReports', accounts: 'getUsers', settings: 'getSettings' }[t] === k.split('|')[0]); });
    if (!warm) { body(skeleton(t)); busy(true); }
    var f = { areas: loadAreas, edit: loadEdit, reports: loadReports, logs: loadLogs, bulk: loadBulk, accounts: loadAccounts, settings: loadSettings, record: loadRecord, analysis: loadAnalysis, io: loadIO, guide: loadGuide }[t];
    f();
  }
  // 区域の一覧は、直前に読んだものがあれば、そのまま使う(1分以内。変更したときは作り直す)
  function loadAd() {
    return api('getAdminAreas').then(function (d) { C.ad = d; C.adT = Date.now(); return d; });
  }

  // ---------- 区域の並び替え(区域管理の「並び替え」) ----------
  // 親区域どうし(区分ごと)と、同じ親区域の子区域どうしを、↑↓で並べ替える。保存すると、区域メニュー・区域管理・報告などの並びに反映される
  var SO = null; // { cat, pid(子区域を並べている親区域。空=親区域の並び), lists: { key: [areaId…] }, dirty: { key: true } }
  function soKey(pid) { return pid ? 'p:' + pid : 'c:' + SO.cat; }
  function soBase(pid) {
    var all = C.ad.areas.filter(function (a) { return a.active; });
    if (pid) return all.filter(function (a) { return !a.isParent && a.parentId === pid; });
    var hasPar = all.some(function (a) { return a.isParent; }); // 親区域がないときは、区分のタブも出ない(区域管理の一覧と同じく、すべてを1つの並びにする)
    return all.filter(function (a) { return (!hasPar || okCat(a.category) === SO.cat) && (a.isParent || !a.parentId); });
  }
  function soList(pid) { var k = soKey(pid); if (!SO.lists[k]) SO.lists[k] = soBase(pid).map(function (a) { return a.areaId; }); return SO.lists[k]; }
  function soDraw() {
    var el = document.getElementById('apList'); if (!el || !SO) return;
    var by = {}; C.ad.areas.forEach(function (a) { by[a.areaId] = a; });
    var ids = soList(SO.pid), par = SO.pid && by[SO.pid], nDirty = Object.keys(SO.dirty).length;
    var h = '<div class="so-head">' + (par ? '<button class="btn small" data-act="ad:sortBack">‹ 戻る</button><b>' + esc(par.areaName) + ' の子区域</b>' : '<b>' + (document.querySelector('#apCats .chip') ? esc(SO.cat) + ' の並び' : '区域の並び') + '</b>') + '</div>' +
      '<div class="note">↑↓で順番を入れ替えます。' + (par ? '' : '「子区域 ›」で、その中の子区域を並べ替えます。') + '「保存」を押すまで、ほかの人の画面には反映されません。</div>' +
      '<div class="row"><button class="btn small" data-act="ad:sortNat">番号順にそろえる</button></div><div class="so-list">';
    h += ids.map(function (id, i) {
      var a = by[id] || { areaName: id }, kids = a.isParent ? soBase(id).length : 0;
      return '<div class="so-row' + (SO.flash === id ? ' flash' : '') + '"><span class="so-n">' + (i + 1) + '</span><span class="so-name">' + esc(a.areaName) + (a.inUse ? ' <span class="badge use">使用中</span>' : '') + '</span>' +
        (kids ? '<button class="btn small" data-act="ad:sortKids" data-v="' + esc(id) + '">子区域 ' + kids + ' ›</button>' : '') +
        '<button class="btn small" data-act="ad:sortMv" data-v="' + i + '" data-d="-1"' + (i ? '' : ' disabled') + ' aria-label="上へ">↑</button><button class="btn small" data-act="ad:sortMv" data-v="' + i + '" data-d="1"' + (i < ids.length - 1 ? '' : ' disabled') + ' aria-label="下へ">↓</button></div>';
    }).join('') + '</div>';
    h += '<div class="row so-foot"><button class="btn" data-act="ad:sortCancel">キャンセル</button><button class="btn primary" data-act="ad:sortSave"' + (nDirty ? '' : ' disabled') + '>保存' + (nDirty ? '(' + nDirty + 'か所)' : '') + '</button></div>';
    el.innerHTML = h;
    var cc = document.getElementById('apCats'); if (cc) [].forEach.call(cc.querySelectorAll('button'), function (b) { b.disabled = !!SO.pid; });
  }
  function soOpen() { if (!C.ad) return; SO = { cat: okCat(C.cat), pid: '', lists: {}, dirty: {} }; var r = document.querySelector('.arOnlyRow'); if (r) r.classList.add('hidden'); var q = document.getElementById('arQ'); if (q) q.classList.add('hidden'); soDraw(); }
  function soClose() { SO = null; var r = document.querySelector('.arOnlyRow'); if (r) r.classList.remove('hidden'); var q = document.getElementById('arQ'); if (q) q.classList.remove('hidden'); var cc = document.getElementById('apCats'); if (cc) [].forEach.call(cc.querySelectorAll('button'), function (b) { b.disabled = false; }); drawAreaList(); }
  function soMove(i, d) { var l = soList(SO.pid), j = i + d; if (j < 0 || j >= l.length) return; var x = l[i]; l[i] = l[j]; l[j] = x; SO.dirty[soKey(SO.pid)] = true; SO.flash = x; soDraw(); }
  function soNat() { var by = {}; C.ad.areas.forEach(function (a) { by[a.areaId] = a; }); var l = soList(SO.pid); l.sort(function (x, y) { return String(by[x].areaName).localeCompare(String(by[y].areaName), 'ja', { numeric: true }); }); SO.dirty[soKey(SO.pid)] = true; SO.flash = ''; soDraw(); }
  function soSave() {
    var groups = Object.keys(SO.dirty).map(function (k) { return SO.lists[k]; }); if (!groups.length) return;
    busy(true, '保存中…');
    api('saveAreaOrder', { groups: groups }).then(function () {
      var pos = {}; groups.forEach(function (g) { g.forEach(function (id, i) { pos[id] = i + 1; }); });
      C.ad.areas.forEach(function (a) { if (pos[a.areaId] !== undefined) a.sortOrder = pos[a.areaId]; });
      C.ad.areas.sort(function (x, y) { return (Number(x.sortOrder) || 0) - (Number(y.sortOrder) || 0) || String(x.areaName).localeCompare(String(y.areaName), 'ja', { numeric: true }); });
      busy(false); toast('並び順を保存しました。'); SADO.adminInvalidate && SADO.adminInvalidate(); SADO.refreshBootstrap(); soClose();
    }, fail);
  }

  // ---------- 管理(区域の使用・担当) ----------
  function loadAreas(openId) {
    SO = null;
    C.openArea = '';
    loadAd().then(function (d) {
      var only = true; try { var sv = localStorage.getItem('adOnlyInUse'); only = sv === null ? true : sv === '1'; } catch (e) {}
      C.only = only;
      var h = '<div class="card"><h3>区域管理</h3>' + SADO.progLegend() +
        '<div id="apCats"></div><input type="search" id="arQ" class="homeq" placeholder="区域名で探す" value="' + esc(C.q || '') + '"><div class="arOnlyRow"><label><input type="checkbox" id="adOnly"' + (only ? ' checked' : '') + '> 使用中の区域のみ表示</label><button class="btn small" data-act="ad:sortOpen">並び替え</button></div><div id="apList" class="ptree"></div></div>' +
        '<details class="card" id="arMore"><summary><b>その他の操作</b></summary>' +
        '<div class="note" style="margin-top:10px">期限(終了日、または開始日から○か月)が来た区域は、自動で使用が終わり、記録ドキュメントに完了日が書かれます。</div>' +
        '<div class="row"><button class="btn small" data-act="ad:autoEnd">今すぐ期限を確認する</button></div></details>';
      body('<div id="arIndex">' + h + '</div><div id="arDetail" class="hidden"></div>');
      drawAreaList(); if (typeof openId === 'string' && openId) renderAreaDetail(openId);
      SADO.api('getProgress', {}, true).then(function (p) { C.prog = p; drawAreaList(); }, function () { var e = document.getElementById('apSum'); if (e) e.textContent = ''; });
    }, fail);
  }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
  // 区域管理の一覧: 区分 → 大きな区域(親) → 小さな区域(子)。大きな区域の右の▸で、中の小さな区域を開く
  function kidsOf(pid) { return C.ad.areas.filter(function (x) { return x.active && x.parentId === pid && !x.isParent; }); }
  function sumProg(list) { var P = C.prog || {}, t = { total: 0, visited: 0, buildings: 0, doneBuildings: 0, c: {} }; list.forEach(function (k) { var p = P[k.areaId]; if (p) { t.total += p.total; t.visited += p.visited; t.buildings += p.buildings; t.doneBuildings += p.doneBuildings; for (var q in (p.c || {})) t.c[q] = (t.c[q] || 0) + p.c[q]; } }); return t; }
  function progRow(a, p, extra, cls, kids, open) {
    return '<div class="pgrp"><button type="button" class="prow grow' + (a.inUse ? ' use' : '') + (cls || '') + '" data-act="ad:areaOpen" data-v="' + esc(a.areaId) + '"><div class="ph"><div class="pn">' + esc(a.areaName) + (a.inUse ? '<span class="badge use">使用中</span>' : (a.expired ? '<span class="badge off">期限切れ</span>' : '')) + (kids ? '<span class="badge mine">子区域 ' + kids + '件</span>' : '') + '</div><div class="pp">' + pct(p.visited, p.total) + '%</div></div>' +
      SADO.progBar(p) + '<div class="pm"><span>訪問済み ' + p.visited + ' / ' + p.total + '件' + (isAptC(a.category) ? ' ・ 完了 ' + p.doneBuildings + ' / ' + p.buildings + '棟' : '') + '</span><span>' + (a.inUse ? esc(SADO.fmtJa(a.useStartDate)) + '〜' + esc(SADO.fmtJa(a.expiry)) : (a.lastDoneDate ? '前回完了 ' + esc(a.lastDoneDate) : '')) + '</span></div>' +
      (a.inUse ? '<div class="pm"><span>' + (a.autoEnd ? '自動終了：オン' : '自動終了：オフ') + '</span><span>担当：' + esc(a.assigneeName) + '</span></div>' : '') + (extra || '') + '</button>' + (kids ? '<button type="button" class="btn small pexp" data-act="ad:parExp" data-v="' + esc(a.areaId) + '" aria-label="開閉">' + (open ? '▾' : '▸') + '</button>' : '') + '</div>';
  }
  function drawAreaList() {
    var el = document.getElementById('apList'); if (!el || !C.ad) return;
    var all = C.ad.areas.filter(function (a) { return a.active; }), hasPar = all.some(function (a) { return a.isParent; });
    var cats = CN(), cc = document.getElementById('apCats'); C.cat = okCat(C.cat);
    if (cc) cc.innerHTML = !hasPar ? '' : '<div class="seg">' + cats.map(function (c) { return '<button class="chip' + (C.cat === c ? ' on' : '') + '" data-act="ad:catTab" data-v="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div>';
    if (SO) { if (!SO.pid) SO.cat = C.cat; return soDraw(); }
    var q = (C.q || '').replace(/[\s　]/g, '').toLowerCase(), hit = function (a) { return !q || a.areaName.replace(/[\s　]/g, '').toLowerCase().indexOf(q) >= 0; };
    var P = C.prog || {}, empty = { total: 0, visited: 0, buildings: 0, doneBuildings: 0, c: {} }, h = '', n = 0;
    var inCatA = function (a) { return !hasPar || a.category === C.cat; };
    var parents = all.filter(function (a) { return a.isParent && inCatA(a); }), loose = all.filter(function (a) { return !a.isParent && !a.parentId && inCatA(a); });
    parents.forEach(function (pa) {
      var ks = kidsOf(pa.areaId), shown = ks.filter(function (k) { return hit(k) && (!C.only || k.inUse); });
      var self = hit(pa) && (!C.only || pa.inUse || ks.some(function (k) { return k.inUse; }));
      if (!(self && (!q || hit(pa))) && !shown.length) return;
      if (C.only && !pa.inUse && !shown.length) return;
      n++;
      var open = !!C.exp[pa.areaId] || (!!q && shown.length && !hit(pa)), p = sumProg(ks);
      if (open) h += '<div class="pgroup">' + progRow(pa, p, '', '', ks.length, open) + '<div class="pkids">' + shown.map(function (k) { return progRow(k, P[k.areaId] || empty, '', ' child', 0); }).join('') + '</div></div>';
      else h += progRow(pa, p, '', '', ks.length, open);
    });
    loose.filter(function (a) { return hit(a) && (!C.only || a.inUse); }).forEach(function (a) { n++; h += progRow(a, P[a.areaId] || empty, '', '', 0); });
    el.innerHTML = h || '<div class="note">表示する区域がありません。</div>';
    var tp = sumProg(all.filter(function (a) { return !a.isParent; })), s = document.getElementById('apSum');
    if (s) s.textContent = C.prog ? '全体: 訪問済み ' + tp.visited + ' / ' + tp.total + '件(' + pct(tp.visited, tp.total) + '%)。大きな区域を押すと、グループ担当などの設定を開きます。右の ▸ で、中の小さな区域を開きます。' : '進み具合を計算中…';
  }
  function renderAreaDetail(id) {
    var a = C.ad.areas.filter(function (x) { return x.areaId === id; })[0], ix = document.getElementById('arIndex'), dv = document.getElementById('arDetail'); if (!a || !dv) return;
    C.openArea = id; ix.classList.add('hidden'); dv.classList.remove('hidden');
    var cur = {}; C.ad.assigns.forEach(function (x) { if (x.areaId === id) cur[x.targetType + ':' + x.targetId] = true; });
    var hasUser = C.ad.users.some(function (u) { return cur['user:' + u.loginId]; }), hasAll = !!cur['group:all'], hasGrp = C.ad.groups.some(function (g) { return !g.builtin && cur['group:' + g.groupId]; });
    var mode = hasUser ? 'user' : (hasAll && !hasGrp ? 'all' : (a.isParent || hasGrp ? 'group' : 'user')), on = !!a.storedInUse, modes = [['user', '個人'], ['group', 'グループ'], ['all', '会衆']];
    var par = a.isParent ? null : (a.parentId ? C.ad.areas.filter(function (x) { return x.areaId === a.parentId; })[0] : null), nKids = a.isParent ? kidsOf(a.areaId).length : 0;
    C.arOn0 = on;
    dv.innerHTML = '<div class="card"><div class="row dh"><button class="btn small" data-act="ad:areaBack">← 一覧へ</button><b class="grow" style="font-size:1.1em">' + esc(a.areaName) + '</b><span class="badge mine">' + esc(a.category) + '</span></div>' +
      (a.isParent ? '<div class="note">大きな区域です。使用を開始すると、中の小さな区域 ' + nKids + '件がすべて対象になります(グループ・会衆・個人のどれでも担当を決められます)。小さな区域ごとに別の人が担当する場合は、小さな区域を個別に設定してください。</div>' : (par ? '<div class="note">大きな区域「' + esc(par.areaName) + '」' + (par.inUse ? 'が使用中のため、この区域も使用中です(担当: ' + esc(par.assigneeName) + ')。個別の設定は、大きな区域の使用が終わったあと、または個人担当にしたいときに使います。' : 'に所属しています。') + '</div>' : '')) +
      '<div class="fxg"><label class="fxsw"><span><b>使用中</b><small>オンにすると、この区域に訪問状況を入力できます</small></span><input type="checkbox" class="sw" id="arIn"' + (on ? ' checked' : '') + '></label>' +
      (a.expired ? '<div class="note" style="color:var(--danger)">使用期間が終わっています。「保存」を押すか、日付を変えてください。</div>' : '') + '</div>' +
      '<div id="arOn"' + (on ? '' : ' class="hidden"') + '>' +
        '<div class="fxg"><div class="gt">担当<small style="display:inline;margin-left:6px">チェックした人(グループ)だけが編集できます</small></div>' +
          '<div class="bseg">' + modes.map(function (m) { return '<button data-act="ad:asgMode" data-v="' + m[0] + '" id="asg-' + m[0] + '" class="' + (mode === m[0] ? 'on' : '') + '">' + m[1] + '</button>'; }).join('') + '</div>' +
          '<div id="asgGroup"' + (mode === 'group' ? '' : ' class="hidden"') + '>' + C.ad.groups.filter(function (g) { return !g.builtin; }).map(function (g) { return '<label class="asg"><input type="checkbox" data-asg="group:' + esc(g.groupId) + '"' + (cur['group:' + g.groupId] ? ' checked' : '') + '> ' + esc(g.groupName) + '</label>'; }).join('') + '</div>' +
          '<div id="asgUser"' + (mode === 'user' ? '' : ' class="hidden"') + '><input type="search" id="asgQ" placeholder="名前で探す" style="width:100%;margin-bottom:4px">' + C.ad.users.filter(function (u) { return u.active; }).map(function (u) { return '<label class="asg" data-name="' + esc((u.displayName + ' ' + u.loginId).toLowerCase()) + '"><input type="checkbox" data-asg="user:' + esc(u.loginId) + '"' + (cur['user:' + u.loginId] ? ' checked' : '') + '> ' + esc(u.displayName) + '</label>'; }).join('') + '</div>' +
          '<div id="asgAll"' + (mode === 'all' ? '' : ' class="hidden"') + '><div class="note">会衆: ログインした全員が編集できます。</div></div>' +
          '<small>' + (isAptC(a.category) ? '「' + esc(a.category) + '」の区域は、誰も選ばなくても全員が編集できます。' : '選ばないと、使用を開始できません。') + '</small></div>' +
        '<div class="fxg"><div class="gt">使用期間</div><div class="fxgrid"><div><label>開始日</label><input type="date" id="arStart" value="' + esc(a.useStartDate || (on ? '' : SADO.today())) + '"></div><div><label>終了日</label><input type="date" id="arEnd" value="' + esc(a.useEndDate) + '"></div></div><button class="btn small" data-act="ad:clearEnd">終了日をクリア</button>' +
          '<label class="fxsw" style="margin-top:12px"><span><b>終了日で自動的に使用を終える</b><small>オンにすると、終了日の翌日(終了日が空なら、開始日から「動作設定」の月数が過ぎたとき)に、自動で使用が終わります</small></span><input type="checkbox" class="sw" id="arAuto"' + (a.autoEnd ? ' checked' : '') + '></label></div>' +
      '</div>' +
      '<div id="arOff"' + (on ? ' class="hidden"' : '') + '><div class="fxg" id="arEndRow" class="hidden"></div></div>' +
      '<div class="fxg"><div class="gt">メモ</div><textarea id="arNote" rows="3" placeholder="任意">' + esc(a.note) + '</textarea></div>' +
      '<div class="fxact"><button class="btn" data-act="ad:areaBack">キャンセル</button><button class="btn primary" data-act="ad:areaSave" data-v="' + esc(id) + '">保存</button></div></div>';
  }
  function areaSave(id) {
    var inUse = $('#arIn').checked, targets = [], md = document.querySelector('#arOn .bseg button.on'), mode = md ? md.getAttribute('data-v') : 'group';
    // 今開いている担当の方法(個人・グループ・会衆)の分だけを送る(隠れているほうのチェックは無視する)
    if (mode === 'all') targets.push({ type: 'group', id: 'all' });
    else {
      var cbs = document.querySelectorAll('#' + (mode === 'user' ? 'asgUser' : 'asgGroup') + ' [data-asg]');
      for (var i = 0; i < cbs.length; i++) if (cbs[i].checked) { var p = cbs[i].getAttribute('data-asg').split(':'); targets.push({ type: p[0], id: p.slice(1).join(':') }); }
    }
    var payload = { areaId: id, inUse: inUse, note: val('arNote') };
    if (inUse) { payload.targets = targets; payload.useStartDate = val('arStart'); payload.useEndDate = val('arEnd'); payload.autoEnd = $('#arAuto').checked; }
    var go1 = function (extra) {
      for (var k in extra) payload[k] = extra[k];
      opt(function () { return api('saveAreaOps', payload); }, function (r) { if (payload.cancelStart) setTimeout(refreshAreas, 0); /* 前回の使用の日付・担当に戻るので、読み直して出す */ return r && r.warning ? (payload.cancelStart ? '開始を取り消しました。' : '保存しました。') + '\n(注意) ' + r.warning : (payload.cancelStart ? '開始を取り消しました。' : '保存しました。'); }, function () {
        patchById(C.ad.areas, 'areaId', id, function (a) {
          a.note = payload.note; a.inUse = a.storedInUse = !!payload.inUse; a.expired = false;
          if (payload.inUse) {
            a.useStartDate = payload.useStartDate || a.useStartDate || SADO.today(); a.useEndDate = payload.useEndDate || ''; a.expiry = a.useEndDate || a.expiry; a.autoEnd = !!payload.autoEnd;
            var names = (payload.targets || []).map(function (t) { var o = t.type === 'group' ? C.ad.groups.filter(function (g) { return g.groupId === t.id; })[0] : C.ad.users.filter(function (u) { return u.loginId === t.id; })[0]; return o ? (o.groupName || o.displayName) : ''; }).filter(Boolean);
            if (payload.targets) { a.assigneeName = names.join('、'); C.ad.assigns = C.ad.assigns.filter(function (x) { return x.areaId !== id; }).concat(payload.targets.map(function (t) { return { areaId: id, targetType: t.type, targetId: t.id }; })); }
          } else if (payload.endDate) a.lastDoneDate = payload.endDate;
        });
      }, showAreaList);
    };
    if (!inUse && C.arOn0) {
      var a = C.ad.areas.filter(function (x) { return x.areaId === id; })[0];
      modal('使用を終了する', '<div class="note">「' + esc(a.areaName) + '」の使用を終了し、記録ドキュメントに完了日を書き込みます。</div><label id="arDoneRow" style="display:block;margin-top:8px">完了した日 <input type="date" id="arDone" value="' + SADO.today() + '"></label>' +
        '<label class="asg" style="display:block;margin-top:12px"><input type="checkbox" id="arCancel"> 開始をなかったことにする(間違えて使用を始めたとき)</label>' +
        '<div class="note hidden" id="arCancelNote">今回の開始を取り消します。記録シートから今回の開始を消し(ドキュメントに書いてあれば、その記入も消します)、開始日・終了日・担当を前回の使用のときに戻します。最後に使った日は変わりません。訪問の記録は消えません。</div>',
        '終了する', function () { if ($('#arCancel').checked) go1({ cancelStart: true }); else go1({ endDate: val('arDone') }); }, 'primary');
      var cb = document.getElementById('arCancel'); cb.onchange = function () { document.getElementById('arDoneRow').classList.toggle('hidden', cb.checked); document.getElementById('arCancelNote').classList.toggle('hidden', !cb.checked); document.getElementById('mdOk').textContent = cb.checked ? '開始を取り消す' : '終了する'; };
    } else go1({});
  }
  function refreshAreas() { C.ad = null; var o = C.openArea; if (o) loadAreas(o); else go('areas'); }
  function areaName(id) { var a = C.ad.areas.filter(function (x) { return x.areaId === id; })[0]; return a ? a.areaName : ''; }
  function slot(id) { return document.getElementById('af-' + id); }

  // ---------- 区域編集 ----------
  function catOf(d, a) { if (a.category) return a.category; var p = a.parentId && d.areas.filter(function (x) { return x.areaId === a.parentId; })[0]; return p ? (p.category || '') : ''; }
  function loadEdit() {
    (C.ad ? Promise.resolve(C.ad) : loadAd()).then(function (d) {
      var cats = CN(), cur = C.editArea && d.areas.filter(function (x) { return x.areaId === C.editArea; })[0];
      if (!C.editCat || cats.indexOf(C.editCat) < 0) C.editCat = cur ? okCat(catOf(d, cur)) : cats[0];
      var list = d.areas.filter(function (a) { return okCat(catOf(d, a)) === C.editCat; });
      if (C.editArea && !list.filter(function (x) { return x.areaId === C.editArea; })[0]) C.editArea = '';
      // 編集者も、区域係と同じ区域の一覧から選べる(v76〜: 親区域以外のすべての区域の建物・部屋を編集できる。担当や使用中は問わない。サーバーも同じ決まり)
      var ed = SADO.editOn && SADO.editOn(), h = '<div class="card"><h3>地図で編集する</h3><div class="note">区域の追加・枠の修正、建物の追加・移動・名前やメモの変更、部屋の追加などは、地図の編集モードで行います。編集モードにしてから、地図の区域の枠をタップして区域を選べます。</div><div class="row"><button class="btn primary" data-act="ad:editMode">' + (ed ? '編集モードを終了する' : '編集モードにする(地図へ)') + '</button></div></div><div class="card"><h3>メニュー内で編集する</h3><div class="note">区域の名前・区分の変更、非表示・削除、建物や部屋の非表示・削除、建物のまとめて移動をここで行います。区分を選び、区域を選んでください。</div>' +
        '<div class="seg" id="edCats">' + cats.map(function (c) { return '<button class="chip' + (C.editCat === c ? ' on' : '') + '" data-act="ad:edCat" data-v="' + c + '">' + c + '</button>'; }).join('') + '</div>' +
        '<div class="row"><select id="edArea" class="grow">' + areaOpts(list, C.editArea, '区域を選んでください', !isMaint()) + '</select><label><input type="checkbox" id="edHidden"' + (C.showHidden ? ' checked' : '') + '> 非表示も表示</label></div><div id="edBody"></div></div>';
      body(h); if (C.editArea) loadEditBody();
    }, fail);
  }
  function loadEditBody() {
    var eb = document.getElementById('edBody'); if (eb) { eb.innerHTML = '<div class="loadbox"><div class="spin"></div><div class="note">読み込み中...</div></div>'; var lg = eb.querySelector('.spin'); if (lg && SADO.applyLogo) SADO.applyLogo(lg); }
    api('getDataEdit', { areaId: C.editArea }).then(function (d) { C.edit = d; busy(false); renderEdit(); }, fail);
  }
  function renderEdit() {
    var d = C.edit, el = document.getElementById('edBody'); if (!el) return;
    var ar = C.ad && C.ad.areas.filter(function (x) { return x.areaId === C.editArea; })[0], h = '';
    if (ar && !isMaint()) h += '<div class="sub"><h4>区域の設定</h4><div class="row"><span class="note">区分</span><select data-cat="' + esc(ar.areaId) + '">' + CN().map(function (c) { return '<option value="' + esc(c) + '"' + (okCat(ar.category) === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select><button class="btn small" data-act="ad:rename" data-v="' + esc(ar.areaId) + '">名前を変更</button><button class="btn small" data-act="ad:toggleArea" data-v="' + esc(ar.areaId) + '" data-on="' + (ar.active ? '0' : '1') + '">' + (ar.active ? '非表示にする' : '再表示する') + '</button>' + '<button class="btn small danger" data-act="ad:purgeA" data-v="' + esc(ar.areaId) + '">この区域を削除</button></div><div class="note">区分は基本的に変更しません(使用の開始・終了や担当は「区域管理」で行います)。<br>「非表示」は、あとで戻せます。「この区域を削除」は、区域と中の建物・部屋・記録をすべて消して、元に戻せません(親区域は、中の子区域もすべて)。</div></div>';
    var h0 = h;
    if (!isMaint()) h += '<div class="sub"><details id="mvBox"' + (C.mvOpen ? ' open' : '') + '><summary><b>建物をまとめて別の区域へ移す</b></summary><div class="note">' + esc((SADO.cats().filter(function (c) { return c.kind === 'A'; })[0] || { name: 'アパート' }).name) + 'の区域づくりなどに使います。移したい建物にチェックを入れ、移す先の区域を選びます。(絞り込みも使えます)</div>' +
      '<div id="mvList"></div><div class="row"><select id="mvTo" class="grow">' + areaOpts(C.ad.areas.filter(function (x) { return x.areaId !== C.editArea; }), '', '移す先の区域を選んでください') + '</select><button class="btn small primary" data-act="ad:mvGo">チェックした建物を移す</button></div></details></div>' +
      '<div class="sub"><div class="row"><input id="edFilter" class="grow" placeholder="建物名で絞り込み" value="' + esc(C.filter) + '"></div></div>';
    var bs = d.buildings.filter(function (b) { return (C.showHidden || !isOff(b.active)) && (!C.filter || String(b.buildingName).indexOf(C.filter) >= 0); });
    bs.sort(function (a, b) { return String(a.buildingName) > String(b.buildingName) ? 1 : -1; });
    h += '<div class="note">' + bs.length + '件' + (bs.length > 300 ? '(先頭の300件を表示。絞り込みを使ってください)' : '') + '</div>';
    var mvHtml = '<div class="row"><label><input type="checkbox" id="mvAll"> 表示中の ' + Math.min(bs.length, 300) + ' 件をすべて選ぶ</label></div><div style="max-height:30vh;overflow:auto">' + bs.slice(0, 300).map(function (b) { return '<label class="asg"><input type="checkbox" data-mv="' + esc(b.buildingId) + '"> ' + esc(b.buildingName || '(名前なし)') + '</label>'; }).join('') + '</div>';
    bs.slice(0, 300).forEach(function (b) {
      var rs = d.rooms.filter(function (r) { return r.buildingId === b.buildingId && (C.showHidden || !isOff(r.active)); }).sort(function (a, b) { return a.sortOrder - b.sortOrder; });
      var off = isOff(b.active);
      h += '<details class="bd"><summary>' + esc(b.buildingName) + (off ? '<span class="badge off">非表示</span>' : '') + '<span class="note">　部屋 ' + rs.length + '</span></summary><div class="in">' +
        (b.buildingMemo ? '<div class="note">メモ: ' + esc(b.buildingMemo) + '</div>' : '') +
        '<div class="row">' +
        '<button class="btn small" data-act="ad:activeB" data-v="' + esc(b.buildingId) + '" data-on="' + (off ? '1' : '0') + '">' + (off ? '元に戻す' : '非表示') + '</button>' +
        (off && !isMaint() ? '<button class="btn small danger" data-act="ad:purgeB" data-v="' + esc(b.buildingId) + '">完全に削除</button>' : '') + '</div><div class="note">ID: ' + esc(b.buildingId) + '</div>';
      rs.forEach(function (r) {
        var roff = isOff(r.active);
        h += '<div class="row"><span class="grow">' + esc(r.roomName) + (r.floor ? '<span class="note">　' + esc(r.floor) + '階</span>' : '') + (r.mark ? '<span class="badge off">' + (r.mark === 'reject' ? '拒否' : '注意') + '</span>' : '') + '</span>' +
          '<button class="btn small" data-act="ad:activeR" data-v="' + esc(r.roomId) + '" data-on="' + (roff ? '1' : '0') + '">' + (roff ? '戻す' : '非表示') + '</button>' + (roff && !isMaint() ? '<button class="btn small danger" data-act="ad:purgeR" data-v="' + esc(r.roomId) + '">削除</button>' : '') + '</div>';
      });
      h += '</div></details>';
    });
    if (ar && ar.isParent) h = h0 + '<div class="note">親区域には建物はありません。建物は、中の子区域で編集します。</div>';
    el.innerHTML = h; var mv = document.getElementById('mvList'); if (mv) mv.innerHTML = mvHtml;
  }
  function fields(attr, id) { var o = {}, els = document.querySelectorAll('[data-' + attr + '="' + id + '"]'); for (var i = 0; i < els.length; i++) o[els[i].getAttribute('data-f')] = els[i].value; return o; }

  // ---------- 報告・履歴 ----------
  function loadReports() {
    api('getReports').then(function (rs) {
      body('<div class="card"><h3>届いた報告<span class="cnt">' + rs.length + '</span></h3>' + (rs.length ? rs.map(function (r) { return '<div class="fxg"><div class="row"><b class="grow">' + esc(r.areaName) + ' ' + esc(r.roomName) + '</b><button class="btn small" data-act="ad:delReport" data-v="' + esc(r.reportId) + '">削除</button></div><div style="white-space:pre-wrap">' + esc(r.reportText) + '</div><div class="note">' + esc(r.createdBy) + '　' + esc(String(r.createdAt).slice(0, 16).replace('T', ' ')) + '</div></div>'; }).join('') : '<div class="note">報告はありません。</div>') + '</div>');
    }, fail);
  }
  function loadLogs() {
    api('getLogs').then(function (d) {
      var h = '<div class="card"><h3>区域の使用記録</h3><table class="t"><tr><th>区域</th><th>担当</th><th>開始</th><th>終了</th><th>理由</th></tr>' + d.useLogs.map(function (l) { return '<tr><td>' + esc(l.areaName) + '</td><td>' + esc(l.assigneeName) + '</td><td>' + esc(l.startDate) + '</td><td>' + esc(l.endDate) + '</td><td>' + esc(l.endReason) + '</td></tr>'; }).join('') + '</table></div>';
      h += '<div class="card"><h3>更新履歴(新しい順・最大300件)</h3><table class="t"><tr><th>日時</th><th>誰が</th><th>対象</th><th>項目</th><th>変更</th></tr>' + d.history.map(function (l) { return '<tr><td>' + esc(String(l.updatedAt).slice(5, 16).replace('T', ' ')) + '</td><td>' + esc(l.updatedBy) + '</td><td>' + esc(l.targetType) + '</td><td>' + esc(l.fieldName) + '</td><td>' + esc(l.oldValue) + ' → ' + esc(l.newValue) + '</td></tr>'; }).join('') + '</table></div>';
      body(h);
    }, fail);
  }

  // ---------- 一括クリア ----------
  var B = { cat: '', scope: 'area', area: '', id: '', st: false, memo: false, hand: false, vac: 'keep', flag: 'keep' };
  function bkWhat(st, memo, hand) { var a = []; if (st) a.push('訪問'); if (memo) a.push('メモ'); if (hand) a.push('手書きメモ'); return a.join('・'); } // 消す項目の名前(例: 訪問・メモ・手書きメモ)
  function loadBulk() {
    Promise.all([C.ad ? C.ad : loadAd(), api('getLastBulk')]).then(function (r) { C.last = r[1]; drawBulk(); }, fail);
  }
  function bulkTarget() {
    B.cat = okCat(B.cat); var d = { areas: C.ad.areas.filter(function (a) { return okCat(a.category) === B.cat; }) }, h = '';
    if (B.scope === 'area') { var ps = d.areas.filter(function (a) { return a.isParent; }), po = ps.length ? '<optgroup label="親区域(中の子区域すべて)">' + ps.map(function (a) { return '<option value="p:' + esc(a.areaId) + '"' + ('p:' + a.areaId === String(B.id) ? ' selected' : '') + '>' + esc(a.areaName) + '(すべての子区域)</option>'; }).join('') + '</optgroup>' : '', ao = areaOpts(d.areas, B.id, '区域を選んでください'), i0 = ao.indexOf('</option>') + 9; return '<div class="fxgrid"><div><label>対象区域(親区域を選ぶと、中の子区域すべてが対象)</label><select id="bkId">' + ao.slice(0, i0) + po + ao.slice(i0) + '</select></div></div>'; }
    h = '<div class="fxgrid"><div><label>区域</label><select id="bkArea">' + areaOpts(d.areas, B.area, '区域を選んでください') + '</select></div><div><label>対象の建物</label><select id="bkId">' + (C.bkB ? opts(C.bkB, 'buildingId', 'buildingName', B.id, '建物を選んでください') : '<option value="">(先に区域を選ぶ)</option>') + '</select></div></div>';
    return h;
  }
  function choice(name, v, cur, t, sub, type) { return '<label class="' + (cur ? 'on' : '') + '"><input type="' + type + '" name="' + name + '" value="' + v + '"' + (cur ? ' checked' : '') + '><b style="display:inline">' + t + '</b><br><small>' + sub + '</small></label>'; }
  function bulkSummary() {
    var nm = ''; var el = document.getElementById('bkId');
    if (el && el.value) nm = el.options[el.selectedIndex].text;
    if (!B.id || !nm) return '<div class="bsum muted">対象を選んでください。</div>';
    var hd = B.hand && B.scope === 'area';
    if (!B.st && !B.memo && !hd) return '<div class="bsum muted">クリアする項目を選んでください。</div>';
    return '<div class="bsum"><b>' + (/^p:/.test(String(B.id)) ? '親区域' : (B.scope === 'area' ? '区域' : '建物')) + '「' + esc(nm) + '」</b> の <b>' + bkWhat(B.st, B.memo, hd) + '</b> を消します。<br><small>' + (B.st ? (B.vac === 'keep' ? '空室の部屋はそのまま残します。' : '空室の部屋も含めて消します。') : '') + (B.memo ? (B.flag === 'keep' ? '「注意」「拒否」の部屋のメモは残します。' : '「注意」「拒否」の部屋のメモも消します。') : '') + '</small></div>';
  }
  function drawBulk() {
    var l = C.last, d = C.ad;
    body('<div class="card"><h3>一括クリア</h3><div class="note">新しく回り始めるときなどに、訪問・メモ・手書きメモの記録をまとめて消せます。直前の1回分は下の「元に戻す」で復元できます。</div>' +
      '<div class="bstep">対象範囲</div><div class="bseg">' + CN().map(function (c) { return '<button data-act="ad:bkCat" data-v="' + esc(c) + '" class="' + (okCat(B.cat) === c ? 'on' : '') + '">' + esc(c) + '</button>'; }).join('') + '</div>' + (isAptC(okCat(B.cat)) ? '<div class="bseg" style="margin-top:6px"><button data-act="ad:bkScope" data-v="area" class="' + (B.scope === 'area' ? 'on' : '') + '">区域単位</button><button data-act="ad:bkScope" data-v="building" class="' + (B.scope === 'building' ? 'on' : '') + '">建物単位</button></div>' : '') + bulkTarget() +
      '<div class="bstep">クリアする項目<em>必須</em></div><div class="bchoice">' + choice('bkWhat', 'st', B.st, '訪問', '訪問済み・留守などの記録', 'checkbox') + choice('bkWhat', 'memo', B.memo, 'メモ', '部屋ごとのメモ', 'checkbox') + (B.scope === 'area' ? choice('bkWhat', 'hand', B.hand, '手書きメモ', '地図に書いた手書きの線', 'checkbox') : '') + '</div>' +
      '<div class="bstep">空室の部屋</div><div class="bchoice">' + choice('bkVac', 'keep', B.vac === 'keep', '残す', '空室の記録はそのまま', 'radio') + choice('bkVac', 'clear', B.vac === 'clear', '消す', '空室の部屋もクリア', 'radio') + '</div>' +
      '<div class="bstep">「注意」「拒否」の部屋のメモ</div><div class="bchoice">' + choice('bkFlag', 'keep', B.flag === 'keep', '残す', '次の期にも引き継ぐ', 'radio') + choice('bkFlag', 'clear', B.flag === 'clear', '消す', 'メモもクリア', 'radio') + '</div>' +
      '<div id="bkSum">' + bulkSummary() + '</div><button class="btn danger block" data-act="ad:bulk">一括クリアを実行</button></div>' +
      '<div class="card"><h3>元に戻す</h3>' + (l ? '<div class="bcr"><span>実行日時</span><b>' + esc(String(l.executedAt).slice(5, 16).replace('T', ' ')) + '</b></div><div class="bcr"><span>対象</span><b>' + (l.scopeType === 'building' ? '建物' : '区域') + ' ' + esc(l.scopeType === 'building' ? (l.scopeId) : (areaName(l.scopeId) || l.scopeId)) + '</b></div><div class="bcr"><span>消した項目</span><b>' + bkWhat(l.clearStatus, l.clearMemo, l.clearHand) + '</b></div><div class="bcr"><span>件数</span><b>' + l.count + '件' + (l.clearHand ? '・手書きメモ' + (l.handCount || 0) + '本' : '') + '</b></div><div class="bcr"><span>実行した人</span><b>' + esc(l.executedBy) + '</b></div><button class="btn block" data-act="ad:undoBulk">直前の一括クリアを元に戻す</button>' : '<div class="note">元に戻せる一括クリアはありません。</div>') + '</div>');
    var ar = document.getElementById('bkArea');
    if (ar) ar.onchange = function () { B.area = ar.value; B.id = ''; C.bkB = null; if (!B.area) return drawBulk(); api('getDataEdit', { areaId: B.area }).then(function (r) { C.bkB = r.buildings.filter(function (x) { return !isOff(x.active); }); drawBulk(); }, fail); };
    var id = document.getElementById('bkId'); if (id) id.onchange = function () { B.id = id.value; drawBulk(); };
    ['bkWhat', 'bkVac', 'bkFlag'].forEach(function (n) { var es = document.getElementsByName(n); for (var i = 0; i < es.length; i++) es[i].onchange = function () { B.st = document.querySelector('[name=bkWhat][value=st]').checked; B.memo = document.querySelector('[name=bkWhat][value=memo]').checked; var hq = document.querySelector('[name=bkWhat][value=hand]'); B.hand = !!(hq && hq.checked); B.vac = document.querySelector('[name=bkVac]:checked').value; B.flag = document.querySelector('[name=bkFlag]:checked').value; drawBulk(); }; });
  }
  function modal(title, html, okText, ok, cls) {
    var m = document.getElementById('modal'); if (m) m.parentNode.removeChild(m);
    m = document.createElement('div'); m.id = 'modal'; m.innerHTML = '<div class="mb"><h3>' + esc(title) + '</h3>' + html + '<div class="fxact"><button class="btn" id="mdNo">キャンセル</button><button class="btn ' + (cls || 'danger') + '" id="mdOk">' + esc(okText) + '</button></div></div>';
    document.body.appendChild(m);
    document.getElementById('mdNo').onclick = function () { m.parentNode.removeChild(m); };
    document.getElementById('mdOk').onclick = function () { try { ok(); } finally { if (m.parentNode) m.parentNode.removeChild(m); } }; // 入力欄を読んでから閉じる(以前は先に閉じていたため、「完了した日」がいつも今日になっていた)
  }
  function bulkRun() {
    if (!B.id) { toast('対象を選んでください。'); return; }
    var hd = B.hand && B.scope === 'area';
    if (!B.st && !B.memo && !hd) { toast('訪問・メモ・手書きメモのどれかを選んでください。'); return; }
    var el = document.getElementById('bkId'), nm = el.options[el.selectedIndex].text;
    modal('一括クリアの確認', '<div class="bcr"><span>対象</span><b>' + (B.scope === 'area' ? '区域' : '建物') + '「' + esc(nm) + '」</b></div><div class="bcr"><span>消す項目</span><b>' + bkWhat(B.st, B.memo, hd) + '</b></div>' + (B.st ? '<div class="bcr"><span>空室の部屋</span><b>' + (B.vac === 'keep' ? '残す' : '消す') + '</b></div>' : '') + (B.memo ? '<div class="bcr"><span>注意・拒否のメモ</span><b>' + (B.flag === 'keep' ? '残す' : '消す') + '</b></div>' : '') + '<div class="note">直前の1回分は「元に戻す」で復元できます。</div>', 'クリアする', function () {
      after(api('bulkClear', { scopeType: /^p:/.test(String(B.id)) ? 'parent' : B.scope, scopeId: String(B.id).replace(/^p:/, ''), clearStatus: B.st, clearMemo: B.memo, clearHand: hd, keepVacantStatus: B.vac === 'keep', keepFlaggedMemo: B.flag === 'keep' }), function (r) { return r.count + '件' + (hd ? '・手書きメモ' + (r.handCount || 0) + '本' : '') + 'をクリアしました(元に戻せます)。'; }, function () { C.prog = null; if (SADO.forgetAreas) SADO.forgetAreas(); loadBulk(); });
    });
  }
  // ---------- アカウント(ユーザー・グループ) ----------
  // 「編集」を押すと、その一覧の各項目が書き換えられるようになり、「保存」で変更をまとめて確認して保存する
  var A = { us: [], editU: false, editG: false, ud: {}, gd: {}, q: '', fg: '', fr: '', gt: 'all' };
  function loadAccounts(keep) {
    Promise.all([loadAd(), api('getUsers')]).then(function (r) {
      A.us = r[1]; if (keep !== true) { A.editU = false; A.editG = false; A.ud = {}; A.gd = {}; }
      drawAccounts();
    }, fail);
  }
  function realGroups() { return C.ad.groups.filter(function (g) { return !g.builtin; }); }
  function groupName(id) { var g = C.ad.groups.filter(function (x) { return x.groupId === id; })[0]; return g ? g.groupName : ''; }
  function acTabs() {
    var gs = realGroups();
    if (A.gt !== 'all' && A.gt !== '+' && !gs.filter(function (g) { return g.groupId === A.gt; })[0]) A.gt = 'all';
    return '<div class="tabs fill" id="acTabs"><button class="tab' + (A.gt === 'all' ? ' on' : '') + '" data-act="ad:acTab" data-v="all">会衆</button>' + gs.map(function (g) { return '<button class="tab' + (A.gt === g.groupId ? ' on' : '') + '" data-act="ad:acTab" data-v="' + esc(g.groupId) + '">' + esc(g.groupName) + '</button>'; }).join('') + '<button class="tab' + (A.gt === '+' ? ' on' : '') + '" data-act="ad:acTab" data-v="+" aria-label="グループの管理">＋</button></div>';
  }
  function drawAccounts() {
    var gm = A.gt === '+';
    A.fg = (A.gt === 'all' || gm) ? '' : A.gt;
    if (gm) {
      body(acTabs() + '<div class="card"><h3>グループの管理</h3><div class="note">グループの追加・名前の変更・削除ができます。「会衆」は全員が入っている特別なグループです(区域の担当を「会衆」にすると、ログインした全員が編集できます)。責任者は、そのグループに所属しているアカウントから選びます(会衆だけは全アカウントから選べます)。</div><div class="tbar" id="grBtns"></div><div id="grAdd"></div><div id="grList"></div></div>');
      drawGroups(); return;
    }
    body(acTabs() + '<div class="card"><h3>' + (A.gt === 'all' ? '会衆のアカウント' : esc(groupName(A.gt)) + 'のアカウント') + '<span class="cnt" id="usCnt"></span></h3><div class="tbar"><input type="search" id="usQ" placeholder="ID・名前で探す" value="' + esc(A.q) + '"><select id="usFr"><option value="">すべての権限</option>' + ['admin', 'maintainer', 'editorPlus', 'editor'].map(function (r) { return '<option value="' + r + '">' + esc(RN(r)) + '</option>'; }).join('') + '</select></div>' +
      '<div class="tbar" id="usBtns"></div><div id="usAdd"></div><div id="usList"></div></div>');
    $('#usFr').value = A.fr; drawUsers();
  }
  function btns(edit, kind) {
    return edit ? '<button class="btn small primary" data-act="ad:' + kind + 'Save">保存</button><button class="btn small" data-act="ad:' + kind + 'Cancel">キャンセル</button><span class="cnts">各項目を書き換えて「保存」を押してください</span>' : '<button class="btn small" data-act="ad:' + kind + 'Edit">編集</button>';
  }
  function uval(u, f) { var x = A.ud[u.loginId]; return x && x[f] !== undefined ? x[f] : u[f]; }
  function drawUsers() {
    if (!$('#usList')) return;
    var q = A.q.trim().toLowerCase(), n = 0, h = '';
    A.us.forEach(function (u) {
      var grp = String(uval(u, 'groupId') || '');
      if (q && (String(u.loginId) + ' ' + String(uval(u, 'displayName'))).toLowerCase().indexOf(q) < 0) return;
      if (A.fg && (A.fg === '-' ? grp : grp !== A.fg)) return;
      if (A.fr && uval(u, 'role') !== A.fr) return;
      n++;
      var chg = !!A.ud[u.loginId], id = esc(u.loginId);
      if (A.editU) {
        h += '<div class="urow' + (chg ? ' chg' : '') + '"><div class="un"><b>' + id + '</b>' + (u.locked ? '<span class="badge rej">ロック中</span>' : '') + '<input data-ue="' + id + '" data-f="displayName" value="' + esc(uval(u, 'displayName')) + '" placeholder="表示名"></div>' +
          '<select data-ue="' + id + '" data-f="groupId">' + opts(realGroups(), 'groupId', 'groupName', grp, 'グループなし') + '</select><select data-ue="' + id + '" data-f="role">' + roleOpts(uval(u, 'role')) + '</select>' +
          '<label><input type="checkbox" data-ue="' + id + '" data-f="active"' + (uval(u, 'active') ? ' checked' : '') + '> 有効</label><div class="row"><button class="btn small" data-act="ad:userPw" data-v="' + id + '">パスワード再設定</button>' + (u.locked ? '<button class="btn small" data-act="ad:userUnlock" data-v="' + id + '">ロック解除</button>' : '') + '<button class="btn small danger" data-act="ad:userDel" data-v="' + id + '">削除</button></div></div>';
      } else {
        h += '<div class="urow"><div class="un"><b>' + esc(u.displayName) + (u.active ? '' : '<span class="badge off">無効</span>') + (u.locked ? '<span class="badge rej">ロック中</span>' : '') + '</b><small>' + id + '</small></div><div class="ug">' + esc(groupName(u.groupId) || '―') + '</div><span class="badge ' + (u.role === 'admin' ? 'mine' : 'off') + '">' + esc(RN(u.role)) + '</span>' +
          '</div>';
      }
    });
    $('#usList').innerHTML = h || '<div class="note">該当するユーザーがいません。</div>';
    $('#usCnt').textContent = n + ' / ' + A.us.length; $('#usBtns').innerHTML = btns(A.editU, 'u');
    $('#usAdd').innerHTML = A.editU ? '<div class="addbox"><b>ユーザーを追加</b><div class="row"><input id="nuId" placeholder="ID(半角英数字)" size="11"><input id="nuPw" placeholder="パスワード(6文字以上)" size="13"><input id="nuName" placeholder="表示名" size="10"><select id="nuGroup"' + (A.fg ? ' disabled' : '') + '>' + opts(realGroups(), 'groupId', 'groupName', A.fg, 'グループなし') + '</select><select id="nuRole">' + roleOpts('editor') + '</select><button class="btn primary small" data-act="ad:userAdd">追加</button></div><div class="note">追加・削除はすぐに反映されます。書き換え中の内容はそのまま残ります。</div></div>' : '';
  }
  function gval(g, f) { var x = A.gd[g.groupId]; return x && x[f] !== undefined ? x[f] : g[f]; }
  function drawGroups() {
    if (!$('#grList')) return;
    var h = '';
    C.ad.groups.forEach(function (g) {
      var id = esc(g.groupId), active = A.us.filter(function (u) { return u.active; });
      var cands = g.builtin ? active : active.filter(function (u) { return String(u.groupId) === String(g.groupId); });
      if (A.editG) {
        h += '<div class="urow' + (A.gd[g.groupId] ? ' chg' : '') + '"><div class="un">' + (g.builtin ? '<b>会衆</b><small>名前は変えられません</small>' : '<input data-ge="' + id + '" data-f="groupName" value="' + esc(gval(g, 'groupName')) + '">') + '</div><select data-ge="' + id + '" data-f="leaderLoginId">' + opts(cands, 'loginId', 'displayName', gval(g, 'leaderLoginId'), cands.length ? '責任者なし' : '(所属アカウントなし)') + '</select>' + (g.builtin ? '' : '<button class="btn small danger" data-act="ad:groupDel" data-v="' + id + '">削除</button>') + '</div>';
      } else {
        var ld = A.us.filter(function (u) { return u.loginId === g.leaderLoginId; })[0];
        h += '<div class="urow"><div class="un"><b>' + esc(g.groupName) + '</b><small>' + (g.builtin ? '全員が入る特別なグループ' : '所属 ' + A.us.filter(function (u) { return String(u.groupId) === String(g.groupId); }).length + '人') + '</small></div><div class="ug">責任者: ' + esc(ld ? ld.displayName : '―') + '</div>' + '</div>';
      }
    });
    $('#grList').innerHTML = h; $('#grBtns').innerHTML = btns(A.editG, 'g');
    $('#grAdd').innerHTML = A.editG ? '<div class="addbox"><b>グループを追加</b><div class="row"><input id="ngName" class="grow" placeholder="新しいグループ名"><button class="btn primary small" data-act="ad:groupAdd">追加</button></div></div>' : '';
  }
  var USER_LABEL = { displayName: '表示名', groupId: 'グループ', role: '権限', active: '有効' };
  function showVal(f, v) { return f === 'groupId' ? (groupName(v) || 'グループなし') : (f === 'role' ? RN(v) : (f === 'active' ? (v ? '有効' : '無効') : String(v))); }
  function userChanges() {
    var out = [];
    A.us.forEach(function (u) {
      var d = A.ud[u.loginId]; if (!d) return; var ch = {}, lines = [];
      Object.keys(d).forEach(function (f) { var a = f === 'active' ? !!u.active : (u[f] || ''), b = d[f]; if (String(a) !== String(b)) { ch[f] = b; lines.push(USER_LABEL[f] + ': ' + showVal(f, a) + ' → ' + showVal(f, b)); } });
      if (lines.length) out.push({ key: u.loginId, title: u.displayName + '(' + u.loginId + ')', lines: lines, payload: Object.assign({ loginId: u.loginId }, ch) });
    });
    return out;
  }
  function groupChanges() {
    var out = [];
    C.ad.groups.forEach(function (g) {
      var d = A.gd[g.groupId]; if (!d) return; var ch = {}, lines = [];
      if (d.groupName !== undefined && d.groupName !== g.groupName) { ch.groupName = d.groupName; lines.push('名前: ' + g.groupName + ' → ' + d.groupName); }
      if (d.leaderLoginId !== undefined && String(d.leaderLoginId) !== String(g.leaderLoginId || '')) {
        var nm = function (id) { var u = A.us.filter(function (x) { return x.loginId === id; })[0]; return u ? u.displayName : '責任者なし'; };
        ch.leaderLoginId = d.leaderLoginId; lines.push('責任者: ' + nm(g.leaderLoginId) + ' → ' + nm(d.leaderLoginId));
      }
      if (lines.length) out.push({ key: g.groupId, title: g.groupName, lines: lines, payload: Object.assign({ groupId: g.groupId }, ch), builtin: g.builtin });
    });
    return out;
  }
  function confirmSave(kind) {
    var list = kind === 'u' ? userChanges() : groupChanges();
    if (!list.length) { toast('変更はありません。'); if (kind === 'u') { A.editU = false; A.ud = {}; drawUsers(); } else { A.editG = false; A.gd = {}; drawGroups(); } return; }
    modal((kind === 'u' ? 'ユーザー' : 'グループ') + 'の保存の確認', '<div class="note">次の ' + list.length + ' 件を保存します。内容を確認してください。</div><div style="max-height:50vh;overflow:auto">' +
      list.map(function (c) { return '<div class="chgrow"><b>' + esc(c.title) + '</b>' + c.lines.map(function (l) { return '<span>' + esc(l) + '</span><br>'; }).join('') + '</div>'; }).join('') + '</div>', '保存する', function () {
        var calls = kind === 'u' ? [api('updateUsers', { changes: list.map(function (c) { return c.payload; }) })] : [];
        if (kind === 'g') {
          var norm = list.filter(function (c) { return !c.builtin; }), kai = list.filter(function (c) { return c.builtin; })[0];
          if (norm.length) calls.push(api('saveGroups', { changes: norm.map(function (c) { return c.payload; }) }));
          if (kai && kai.payload.leaderLoginId !== undefined) calls.push(api('setKaishuLeader', { leaderLoginId: kai.payload.leaderLoginId }));
        }
        var done = function () {
          if (kind === 'u') { list.forEach(function (c) { patchById(A.us, 'loginId', c.payload.loginId, function (u) { for (var k in c.payload) if (k !== 'loginId' && k !== 'password') u[k] = c.payload[k]; }); }); A.editU = false; A.ud = {}; }
          else { list.forEach(function (c) { if (c.builtin) { if (c.payload.leaderLoginId !== undefined) patchById(C.ad.groups, 'groupId', c.payload.groupId, function (g) { g.leaderLoginId = c.payload.leaderLoginId; }); } else patchById(C.ad.groups, 'groupId', c.payload.groupId, function (g) { for (var k in c.payload) if (k !== 'groupId') g[k] = c.payload[k]; }); }); A.editG = false; A.gd = {}; }
        };
        opt(function () { return Promise.all(calls); }, list.length + '件を保存しました。', done, drawAccounts);
      }, 'primary');
  }

  // ---------- 動作設定 ----------
  var ST = {}, VS = [], CT = [], CT0 = '';
  var DEF_VS = [{ id: 'unvisited', label: '未訪問', visited: false, done: false, color: '#9aa0a6' }, { id: 'met', label: '会えた', visited: true, done: true, color: '#188038' }, { id: 'absent1', label: '留守1', visited: true, done: false, color: '#ef6c00' }, { id: 'absent2', label: '留守2', visited: true, done: false, color: '#c2410c' }, { id: 'vacant', label: '空室', visited: true, done: true, color: '#6b7280' }];
  var COL_BY = { unvisited: '#9aa0a6', met: '#188038', absent1: '#ef6c00', absent2: '#c2410c', vacant: '#6b7280' };
  var TXT = [['appTitle', 'アプリのタイトル', 'ログイン画面・上のバー・ブラウザのタブ名に表示されます。'], ['mapLat', '地図の最初の位置(緯度)', '※最初の表示は佐渡全域が入る位置に自動で合わせるため、この値は使われません'], ['mapLng', '地図の最初の位置(経度)', '(同上)'], ['mapZoom', '地図の最初の拡大率', '(同上)'], ['autoEndMonths', '開始日から自動で終了するまでの月数', ''], ['fiscalStartMonth', '年度のはじまりの月', ''], ['logDocId', '記録用GoogleドキュメントのID', ''], ['downloadFolderId', '印刷用PDF・PNGを入れたフォルダのID', '']];
  function isOn(v) { return v === true || String(v) === 'true'; }
  function stSeg(k, list) { return '<div class="segrow">' + list.map(function (x) { return '<button type="button" class="' + (String(ST[k]) === x[0] ? 'on' : '') + '" data-act="ad:seg" data-k="' + k + '" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'; }
  function stSw(k, title, desc) { return '<div class="swrow"><div class="tx"><div class="tt" style="font-weight:800">' + title + '</div><div class="ds" style="font-size:.82em;color:var(--text-3)">' + desc + '</div></div><label class="switch"><input type="checkbox" id="sw-' + k + '"' + (isOn(ST[k]) ? ' checked' : '') + '><i></i></label></div>'; }
  function stRow(title, desc, inner) { return '<div class="setrow"><div class="tt">' + title + '</div>' + (desc ? '<div class="ds">' + desc + '</div>' : '') + inner + '</div>'; }
  function vsSync() {
    var rows = document.querySelectorAll('.vsrow'); if (!rows.length) return;
    VS = [].slice.call(rows).map(function (r) { var i = +r.getAttribute('data-i'), o = VS[i] || {}; return { id: o.id, label: r.querySelector('.vl').value, color: r.querySelector('.vc').value, visited: r.querySelector('.vv').checked, done: r.querySelector('.vd').checked }; });
  }
  // 区域の分類(区分): 名前・種類・枠の色・濃さ。old は元の名前(名前を変えたとき、区域の区分もまとめて書き換えるため)
  function ctSync() {
    var rows = document.querySelectorAll('.ctrow'); if (!rows.length) return;
    CT = [].slice.call(rows).map(function (r) { var i = +r.getAttribute('data-i'), o = CT[i] || {}; return { name: r.querySelector('.cn').value.trim(), old: o.old || '', kind: o.kind, color: r.querySelector('.cc').value, fill: r.querySelector('.cf').value }; });
  }
  function ctList() { return CT.map(function (c) { var f = Number(c.fill); return { name: String(c.name || '').trim(), old: c.old || '', kind: c.kind === 'A' ? 'A' : 'K', color: String(c.color || '').toLowerCase(), fill: isFinite(f) ? f : 4 }; }); }
  function ctDraw() { // 国仲・遠方の仲間(親区域・子区域)を上に、アパートの仲間(建物の一覧を開く)を下に、間をあけて並べる
    var box = document.getElementById('ctBox'); if (!box) return;
    var cnt = {}; ((SADO.S && SADO.S.areas) || []).forEach(function (a) { var n = SADO.catName(a); cnt[n] = (cnt[n] || 0) + 1; });
    var row = function (x, i) {
      var same = function (j) { return CT[j] && (CT[j].kind === 'A') === (x.kind === 'A'); };
      return '<div class="ctrow" data-i="' + i + '"><input class="cn" type="text" maxlength="20" placeholder="区分名" value="' + esc(x.name) + '"><span class="ctcol"><input class="cc" type="color" value="' + esc(x.color || '#1a73e8') + '"><span class="note">濃さ</span><input class="cf" type="number" min="0" max="60" style="width:64px" value="' + esc(x.fill) + '"><span class="note">%</span></span>' +
        '<button type="button" class="btn small" data-act="ad:ctUp" data-v="' + i + '"' + (same(i - 1) ? '' : ' disabled') + '>↑</button><button type="button" class="btn small" data-act="ad:ctDn" data-v="' + i + '"' + (same(i + 1) ? '' : ' disabled') + '>↓</button>' +
        '<button type="button" class="btn small danger" data-act="ad:ctDel" data-v="' + i + '"' + (CT.length > 1 ? '' : ' disabled') + '>削除</button>' + (x.old && cnt[x.old] ? '<span class="note">区域 ' + cnt[x.old] + '件</span>' : '') + '</div>';
    };
    var hk = '', ha = '';
    CT.forEach(function (x, i) { if (x.kind === 'A') ha += row(x, i); else hk += row(x, i); });
    box.innerHTML = hk + '<div class="row"><button type="button" class="btn small" data-act="ad:ctAdd" data-v="K">＋ 区分を追加</button></div>' +
      '<div class="ctgap"><div class="note">以下は、全体の区分の区域から選択された建物の区分です</div></div>' + ha + '<div class="row"><button type="button" class="btn small" data-act="ad:ctAdd" data-v="A">＋ 区分を追加</button></div>';
  }
  function vsDraw() {
    var box = document.getElementById('vsBox'); if (!box) return;
    box.innerHTML = VS.map(function (x, i) {
      return '<div class="vsrow" data-i="' + i + '"><input class="vl" type="text" maxlength="12" value="' + esc(x.label) + '"><input class="vc" type="color" value="' + esc(x.color || COL_BY[x.id] || '#6b7280') + '"><label><input class="vv" type="checkbox"' + (x.visited ? ' checked' : '') + '> 訪問した扱い</label><label><input class="vd" type="checkbox"' + (x.done ? ' checked' : '') + '> 完了扱い</label>' +
        '<button type="button" class="btn small" data-act="ad:vsUp" data-v="' + i + '"' + (i ? '' : ' disabled') + '>↑</button><button type="button" class="btn small" data-act="ad:vsDn" data-v="' + i + '"' + (i < VS.length - 1 ? '' : ' disabled') + '>↓</button>' +
        (x.id === 'unvisited' ? '' : '<button type="button" class="btn small danger" data-act="ad:vsDel" data-v="' + i + '">削除</button>') + '</div>';
    }).join('');
  }
  function loadSettings() {
    api('getSettings').then(function (s) {
      var DF = { areaProgressView: 'graph', mapProgressMode: 'simple', pinDoneThreshold: '100', pinRejectCautionDone: 'true', houseTapMode: 'direct', statusSaveMode: 'inline', autoRefreshEnabled: 'true', veilOpacity: '60', roleNameAdmin: '区域係', roleNameMaintainer: '編集者', roleNameEditorPlus: '奉仕者α', roleNameEditor: '奉仕者', showRejectMemo: 'false', showCautionMemo: 'false', analysisEnabled: 'true', frameColorK: '#1a73e8', frameFillK: '4', frameColorA: '#8e24aa', frameFillA: '6', frameColorUse: '#188038', frameFillUse: '12', autoRefreshIntervalSec: '15', mapRotationEnabled: 'true', menuTitleEnabled: 'true', pinShadowEnabled: 'true', onboardingHelpEnabled: 'false', inputTheme: '3', logoMode: 'default', logoImage: '', mapTileSource: 'gsipale', mapInitMode: 'all', mapTileUrl: '', mapTileAttribution: '' };
      for (var dk in DF) if (s[dk] === undefined || s[dk] === null || s[dk] === '' && dk !== 'logoImage' && dk !== 'mapTileUrl' && dk !== 'mapTileAttribution') s[dk] = DF[dk];
      ['pinRejectCautionDone', 'autoRefreshEnabled', 'mapRotationEnabled', 'menuTitleEnabled', 'pinShadowEnabled', 'onboardingHelpEnabled', 'showRejectMemo', 'showCautionMemo', 'analysisEnabled'].forEach(function (k) { s[k] = String(s[k]); });
      CT = JSON.parse(JSON.stringify(SADO.cats())).map(function (c) { c.old = c.name; return c; }); CT = CT.filter(function (c) { return c.kind !== 'A'; }).concat(CT.filter(function (c) { return c.kind === 'A'; })); CT0 = JSON.stringify(ctList());
      ST = s; try { VS = JSON.parse(s.visitStatusList); } catch (e) { VS = DEF_VS.slice(); } if (!VS || !VS.length) VS = DEF_VS.slice();
      VS = VS.map(function (x) { x.color = x.color || COL_BY[x.id] || '#6b7280'; return x; });
      var sel = function (k, list) { return '<select id="st-' + k + '">' + list.map(function (o) { return '<option value="' + o[0] + '"' + (String(s[k]) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; };
      var h = '<div class="card"><h3>動作設定</h3><div class="note">ここでの設定は、全員の画面に反映されます。</div>' +
        TXT.slice(0, 1).map(function (f) { return stRow(f[1], f[2], '<input style="width:100%" id="st-' + f[0] + '" value="' + esc(s[f[0]]) + '">'); }).join('') +
        stRow('読み込み中のロゴ', '読み込み中に出る、くるくる回る印です。「カスタム」では、好きな画像を使えます(自動で小さくします)。回転しても見た目のよい、正方形に近い画像がおすすめです。「設定を保存」で反映されます。', stSeg('logoMode', [['default', 'デフォルト(○)'], ['custom', 'カスタム']]) + '<div style="margin-top:8px"><img id="logoPrev" alt="" style="width:64px;height:64px;object-fit:contain;border:1px solid var(--border);border-radius:12px;background:#fff;' + (s.logoImage ? '' : 'display:none') + '"' + (s.logoImage ? ' src="' + esc(s.logoImage) + '"' : '') + '><input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/gif" style="display:block;margin-top:6px"></div>') +
        stRow('デフォルトのマップ取得先', '地図を開いたときに最初に使う背景です。「設定を保存」でその場で切り替わります。(OpenStreetMapと航空写真は、「地図を端末に保存」の対象外です)', sel('mapTileSource', [['gsipale', '国土地理院'], ['gsiphoto', '国土地理院(航空写真)'], ['osm', 'OpenStreetMap'], ['custom', '自分で指定']]) +
          '<div style="margin-top:6px"><div class="note">「自分で指定」のときだけ使います。画像のアドレス(https:// で始まり、{z}・{x}・{y} を含む)</div><input style="width:100%" id="st-mapTileUrl" value="' + esc(s.mapTileUrl) + '" placeholder="https://example.com/{z}/{x}/{y}.png"><div class="note" style="margin-top:4px">出典の表記(利用する地図サービスの規約に合わせて)</div><input style="width:100%" id="st-mapTileAttribution" maxlength="200" value="' + esc(s.mapTileAttribution) + '"></div>') +
        stRow('地図の最初の表示', '全区域: すべての区域が画面に入る位置と縮尺で始まります。<br>指定する: 下の緯度・経度・拡大率で始まります(例: 緯度38.05、経度138.38、拡大率10)。', stSeg('mapInitMode', [['all', '全区域が入る位置'], ['custom', '指定する']]) +
          '<div class="row" style="margin-top:8px"><label for="st-mapLat">緯度　</label><input style="width:110px" id="st-mapLat" inputmode="decimal" value="' + esc(s.mapLat) + '"></div><div class="row" style="margin-top:6px"><label for="st-mapLng">経度　</label><input style="width:110px" id="st-mapLng" inputmode="decimal" value="' + esc(s.mapLng) + '"></div><div class="row" style="margin-top:6px"><label for="st-mapZoom">拡大率　</label><input style="width:110px" id="st-mapZoom" inputmode="numeric" value="' + esc(s.mapZoom) + '"></div>') +
        stRow('デフォルトの入力スタイル', '建物の詳細で、訪問状況を選ぶ形です。各端末の「表示設定」で、端末ごとに変えることもできます。', stSeg('inputTheme', [['3', 'ボタン一覧'], ['2', 'ボタン'], ['1', 'プルダウン']])) +
        stRow('区域メニューの進捗表示', '', stSeg('areaProgressView', [['graph', 'グラフ'], ['chips', '文字']])) +
        stRow('マップ上で進捗を表示', 'ピン(シンプル): 未訪問・途中・完了でピンを色分けします。<br>サークル: 輪の色が部屋の状況の割合、中央の数字が残りの部屋の数です。<br>オフ: 色分けしません。', stSeg('mapProgressMode', [['simple', 'ピン(シンプル)'], ['circle', 'サークル'], ['off', 'オフ']])) +
        stRow('訪問状況の選択肢', '建物の詳細・地図の丸をタップしたときの切り替え・地図の丸の色・右下の凡例・進捗表示など、アプリ全体の「訪問状況」に反映されます。上から順に表示・切り替わります。「訪問した扱い」と「完了扱い」で、進み具合の数え方が変わります。「未訪問」は消せません。', '<div id="vsBox"></div><div class="row"><button type="button" class="btn small" data-act="ad:vsAdd">選択肢を追加</button><button type="button" class="btn small" data-act="ad:vsReset">標準に戻す</button></div>') +
        stRow('ピンの色の決まり', '建物ごとに、各部屋の訪問状況から色を決めます。色は上の「訪問状況の選択肢」の色です。完了: 完了扱いの部屋が下の割合以上(いちばん多い完了扱いの状況の色)／途中: 訪問した部屋がある(いちばん多い状況の色)／未訪問: それ以外(未訪問の色)。', '<div class="row"><label for="st-pinDoneThreshold">完了にする割合　</label>' + sel('pinDoneThreshold', [['100', '全部屋(100%)'], ['90', '90%以上'], ['80', '80%以上'], ['70', '70%以上'], ['60', '60%以上'], ['50', '50%以上']]) + '</div>' +
          stSw('pinRejectCautionDone', '「注意」「拒否」の部屋を完了扱いにする', 'オンなら、注意・拒否の部屋は訪問していなくても完了扱いです。')) +
        stRow('訪問状況の保存方法', 'すぐに保存: 訪問状況を変えた瞬間に保存します。(おすすめ)<br>まとめて保存: 詳細ウィンドウの「保存」ボタンを押すまで保存しません。', stSeg('statusSaveMode', [['inline', 'すぐに保存'], ['manual', 'まとめて保存']])) +
        stSw('autoRefreshEnabled', '地図の自動更新', '区域を開いている間、ほかの人の入力(訪問記録・手書きメモ)を自動で地図に反映します。建物の詳細を開いていなくても動きます(メニューを開いているときと、手書きメモを書いているときは休みます)。') +
        stRow('更新の間隔', '間隔を短くするほど、アクセスが増えて重くなります。人数が多いときは15秒以上をおすすめします。', sel('autoRefreshIntervalSec', [['5', '5秒'], ['10', '10秒'], ['15', '15秒'], ['30', '30秒'], ['60', '60秒']])) +
        stSw('onboardingHelpEnabled', 'サイトを開いたときにヘルプを表示', 'はじめて開いた端末に、ヘルプ(使い方)を表示します。') +
        stSw('showRejectMemo', '拒否のメモを全員に表示', 'オフのときは、「拒否」の部屋のメモは' + esc(RN('admin')) + 'だけが見られます。オンにすると、' + esc(RN('editor')) + '・' + esc(RN('maintainer')) + 'にも表示します(編集は' + esc(RN('admin')) + 'だけです)。' + esc(RN('editorPlus')) + 'は、使用中の区域ではこの設定に関係なく見られ、編集もできます。') +
        stSw('showCautionMemo', '注意のメモを全員に表示', 'オフのときは、「注意」の部屋のメモは' + esc(RN('admin')) + 'だけが見られます。オンにすると、' + esc(RN('editor')) + '・' + esc(RN('maintainer')) + 'にも表示します(編集は' + esc(RN('admin')) + 'だけです)。' + esc(RN('editorPlus')) + 'は、使用中の区域ではこの設定に関係なく見られ、編集もできます。') +
        stRow('区域の分類と色と透過', '区域の区分の名称と、枠の色・枠の中の色の濃さ(0〜60%)の変更ができます。区分は追加・並べ替え・削除ができますが、区域が残っている分類は削除できません。', '<div id="ctBox"></div>' + [['Use', '使用中の区域']].map(function (f) { return '<div class="row" style="margin-top:6px"><span style="min-width:6.5em">' + f[1] + '</span><input type="color" id="st-frameColor' + f[0] + '" value="' + esc(s['frameColor' + f[0]]) + '"> <span class="note">濃さ</span><input type="number" min="0" max="60" style="width:64px" id="st-frameFill' + f[0] + '" value="' + esc(s['frameFill' + f[0]]) + '"><span class="note">%</span></div>'; }).join('')) +
        stRow('選んだ区域の外の覆いの濃さ', '区域を選んだとき、区域の外側を白く(ダーク・航空写真では暗く)覆う濃さです。0%にすると覆いません。ダーク・航空写真では、ここで選んだ濃さより少し薄くなります。「設定を保存」でその場で変わります。', sel('veilOpacity', [['0', '0%(覆わない)'], ['10', '10%'], ['20', '20%'], ['30', '30%'], ['40', '40%'], ['50', '50%'], ['60', '60%(標準)'], ['70', '70%'], ['80', '80%'], ['90', '90%']])) +
        stRow('権限の表示名', 'アカウントの権限の名前です。メニュー・アカウントの一覧・履歴などに出ます(権限でできることは変わりません)。空にすると元の名前に戻ります。12文字まで。',
          [['roleNameAdmin', '区域係', 'すべての操作'], ['roleNameMaintainer', '編集者', '奉仕者の権限+建物・部屋の編集'], ['roleNameEditorPlus', '奉仕者α', '奉仕者の権限+使用中の区域の拒否・注意のメモをいつも見られて、印とメモを編集できる'], ['roleNameEditor', '奉仕者', '担当で使用中の区域の訪問記録']].map(function (x) {
            return '<div class="row" style="margin-top:6px"><input id="st-' + x[0] + '" maxlength="12" style="width:9em" placeholder="' + x[1] + '" value="' + esc(s[x[0]] || x[1]) + '"><span class="note" style="margin:0">' + x[2] + '</span></div>'; }).join('')) +
        stSw('menuTitleEnabled', 'メニューのタイトル', '各メニューの上に、アプリの名前(例: 佐渡区域)を表示します。オフにすると表示しません。') +
        stSw('mapRotationEnabled', 'マップの回転', '2本指で地図を回したり、現在地の向きに合わせて地図を回したりする機能です。') +
        stSw('pinShadowEnabled', 'ピンの影', '地図のピンに影をつけます。オフにすると、地図の拡大・縮小が軽くなります。') +
        stSw('analysisEnabled', '分析機能', '管理メニューに「分析」タブを表示します。オフにすると、タブが消えます(訪問の記録はオフの間も残るので、あとでオンにすると、その間の分も分析できます)。') +
        '</div><div class="card"><h3>運用の設定</h3>' + TXT.slice(4).map(function (f) { return stRow(f[1], f[2], '<input style="width:100%" id="st-' + f[0] + '" value="' + esc(s[f[0]]) + '">'); }).join('') + '</div>' +
        '<button class="btn primary block" data-act="ad:saveSettings">設定を保存</button><div class="note" style="margin-top:8px">ログインを必須にする設定は、このアプリでは常にオンです。電波が弱いときの一時保存と自動送信も、常にオンです。</div>';
      body(h); vsDraw(); ctDraw();
    }, fail);
  }
  function saveSettingsNow() {
    vsSync(); ctSync();
    var cl = ctList(), cDirty = JSON.stringify(cl) !== CT0;
    if (cDirty) {
      if (cl.some(function (c) { return !c.name; })) { toast('分類名が空の行があります。名前を入れるか、その行を削除してください。', 5000); return; }
      var rn = cl.filter(function (c) { return c.old && c.old !== c.name; }).map(function (c) { return '「' + c.old + '」→「' + c.name + '」'; }), keptOld = cl.map(function (c) { return c.old; }), del = JSON.parse(CT0).filter(function (c) { return keptOld.indexOf(c.old) < 0; }).map(function (c) { return '「' + c.old + '」'; });
      if ((rn.length || del.length) && !window.confirm((rn.length ? '分類名を変えます: ' + rn.join('、') + '\nその分類の区域の区分も、まとめて書き換えます。\n' : '') + (del.length ? '分類を削除します: ' + del.join('、') + '\n' : '') + 'よろしいですか?')) return;
    }
    var vals = {}, ids = ['appTitle', 'mapTileSource', 'mapTileUrl', 'mapTileAttribution', 'mapLat', 'mapLng', 'mapZoom', 'autoEndMonths', 'fiscalStartMonth', 'logDocId', 'downloadFolderId', 'pinDoneThreshold', 'autoRefreshIntervalSec', 'veilOpacity', 'roleNameAdmin', 'roleNameMaintainer', 'roleNameEditorPlus', 'roleNameEditor', 'frameColorUse', 'frameFillUse'];
    ids.forEach(function (k) { vals[k] = val('st-' + k); });
    vals.logoImage = ST.logoImage || '';
    ['logoMode', 'mapInitMode', 'inputTheme', 'areaProgressView', 'mapProgressMode', 'statusSaveMode'].forEach(function (k) { vals[k] = String(ST[k]); });
    ['pinRejectCautionDone', 'autoRefreshEnabled', 'onboardingHelpEnabled', 'showRejectMemo', 'showCautionMemo', 'mapRotationEnabled', 'menuTitleEnabled', 'pinShadowEnabled', 'analysisEnabled'].forEach(function (k) { var e = document.getElementById('sw-' + k); vals[k] = e && e.checked ? 'true' : 'false'; });
    vals.visitStatusList = JSON.stringify(VS.map(function (x) { return { id: x.id, label: x.label, visited: !!x.visited, done: !!x.done, color: x.color }; }));
    toast('保存しました。');
    api('saveSettings', { values: vals }).then(function () {
      var gs = SADO.S && SADO.S.settings; if (gs) { gs.veilOpacity = Number(vals.veilOpacity); ['roleNameAdmin', 'roleNameMaintainer', 'roleNameEditorPlus', 'roleNameEditor'].forEach(function (k) { gs[k] = String(vals[k] || '').trim(); }); if (SADO.applySettingsNow) SADO.applySettingsNow(); } // 区域の外の覆いの濃さ・権限の表示名は、その場で変える
      if (!cDirty) return;
      return api('saveCategories', { list: cl }).then(function (r) {
        toast('区域の分類を保存しました。' + (r && r.renamed ? '(区域 ' + r.renamed + '件の区分を書き換えました)' : ''), 3500);
        C.ad = null; if (SADO.adminInvalidate) SADO.adminInvalidate();
        return SADO.refreshBootstrap().then(function () { if (SADO.drawFrames) SADO.drawFrames(); if (tab === 'settings') loadSettings(); });
      });
    }).then(function () {}, function (e) { toast((e && e.message || String(e)) + '\n(保存できませんでした)', 6000); if (cDirty) loadSettings(); });
  }


  // ---------- 分析 ----------
  // 訪問ログから、時間帯・曜日ごとの訪問数と「会えた」割合などを、グラフと表で見る。グラフは手書きのHTML(外部のライブラリは使わない)
  var AN = { days: 0, cat: '', view: 'chart' };
  var WD = ['日', '月', '火', '水', '木', '金', '土'], WD_ORDER = [1, 2, 3, 4, 5, 6, 0];
  function pct(a, b) { return b ? Math.round(a / b * 100) : null; }
  function sum(a) { var t = 0; for (var i = 0; i < a.length; i++) t += a[i]; return t; }
  function anStacked(rows, st, label) { // rows: [[ラベル, [状況ごとの件数]]]。縦の積み上げ棒(状況の色)
    var mx = Math.max.apply(null, rows.map(function (r) { return sum(r[1]); }).concat([1]));
    return '<div class="an-bars">' + rows.map(function (r) {
      var n = sum(r[1]), tip = label(r[0]) + ': ' + n + '件' + st.map(function (x, i) { return r[1][i] ? '\n' + x.label + ' ' + r[1][i] + '件' : ''; }).join('');
      return '<div class="an-col" title="' + esc(tip) + '"><div class="an-stack" style="height:' + (n / mx * 100) + '%">' + st.map(function (x, i) { return r[1][i] ? '<i style="flex:' + r[1][i] + ';background:' + esc(x.color) + '"></i>' : ''; }).join('') + '</div><span class="an-x">' + esc(r[0]) + '</span></div>';
    }).join('') + '</div>';
  }
  function anRate(rows, label) { // rows: [[ラベル, 会えた数, 訪問数]]。会えた割合の棒(1色)
    return '<div class="an-bars an-rate">' + rows.map(function (r) {
      var p = pct(r[1], r[2]);
      return '<div class="an-col" title="' + esc(label(r[0]) + ': ' + (p == null ? '記録なし' : '会えた ' + r[1] + ' / 訪問 ' + r[2] + '件(' + p + '%)')) + '"><div class="an-one" style="height:' + (p || 0) + '%"></div><span class="an-v">' + (p == null ? '' : p) + '</span><span class="an-x">' + esc(r[0]) + '</span></div>';
    }).join('') + '</div>';
  }
  function anTable(head, rows) { return '<div class="an-tbl"><table class="t"><tr>' + head.map(function (h) { return '<th>' + esc(h) + '</th>'; }).join('') + '</tr>' + rows.map(function (r) { return '<tr>' + r.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') + '</table></div>'; }
  function loadAnalysis() {
    busy(true);
    Promise.all([api('getVisitStats', { days: AN.days, cat: AN.cat }), api('getAnalysis')]).then(function (rr) { AN.last = rr; drawAnalysis(rr[0], rr[1]); }, fail);
  }
  function drawAnalysis(v, r) {
    var st = v.statuses, mi = st.map(function (x) { return x.id; }).indexOf(v.metId), metL = mi >= 0 ? st[mi].label : '会えた', vis = st.filter(function (x) { return x.visited; });
    var visIdx = st.map(function (x, i) { return x.visited ? i : -1; }).filter(function (i) { return i >= 0; }), pick = function (a) { return visIdx.map(function (i) { return a[i]; }); };
    var met = function (a) { return mi >= 0 ? a[mi] : 0; };
    // 時間帯: 記録のある時間の前後をふくめ、最低でも 8時〜20時を出す
    var hs = []; for (var h = 0; h < 24; h++) if (sum(v.hour[h])) hs.push(h);
    var h0 = Math.min(8, hs.length ? hs[0] : 8), h1 = Math.max(20, hs.length ? hs[hs.length - 1] : 20), HR = []; for (h = h0; h <= h1; h++) HR.push(h);
    var tot = v.total, metAll = sum(v.hour.map(met));
    var tabs = [[0, '全期間'], [365, '1年'], [90, '90日'], [30, '30日']];
    var h = '<div class="card"><h3>訪問の分析</h3><div class="an-filter"><div class="seg">' + tabs.map(function (t) { return '<button class="' + (AN.days === t[0] ? 'on' : '') + '" data-act="ad:anDays" data-v="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div>' +
      '<select id="anCat"><option value="">すべての区分</option>' + v.cats.map(function (c) { return '<option value="' + esc(c) + '"' + (AN.cat === c ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>' +
      '<div class="seg"><button class="' + (AN.view === 'chart' ? 'on' : '') + '" data-act="ad:anView" data-v="chart">グラフ</button><button class="' + (AN.view === 'table' ? 'on' : '') + '" data-act="ad:anView" data-v="table">表</button></div></div>' +
      '<div class="an-tiles"><div class="an-tile"><b>' + tot + '</b><span>訪問の記録</span></div><div class="an-tile"><b>' + (pct(metAll, tot) == null ? '—' : pct(metAll, tot) + '%') + '</b><span>' + esc(metL) + 'の割合</span></div>' +
      '<div class="an-tile"><b>' + (pct(v.revisit.met, v.revisit.tries) == null ? '—' : pct(v.revisit.met, v.revisit.tries) + '%') + '</b><span>再訪で' + esc(metL) + '(' + v.revisit.met + '/' + v.revisit.tries + ')</span></div><div class="an-tile"><b>' + v.people + '</b><span>記録した人</span></div></div>' +
      '<div class="note">訪問の記録は、訪問状況を「' + esc(vis.map(function (x) { return x.label; }).join('・')) + '」にした回数です(未訪問に戻した操作は数えません)。時刻は、端末で入力した時刻です。' + (v.logFrom ? '訪問ログは ' + esc(String(v.logFrom).slice(0, 10)) + ' から記録しています。' : '訪問ログは、これからの入力で記録されます。') + (v.legacy ? 'それより前の分は、部屋ごとの最後の1回(' + v.legacy + '件)だけを数えています。' : '') + '</div></div>';
    if (!tot) { body(h + '<div class="card"><div class="note">この条件の訪問の記録は、まだありません。</div></div>' + anNext(r)); return; }
    var legend = '<div class="an-legend">' + vis.map(function (x) { return '<span><i style="background:' + esc(x.color) + '"></i>' + esc(x.label) + '</span>'; }).join('') + '</div>';
    var hl = function (x) { return x + '時台'; }, wl = function (x) { return x + '曜日'; };
    var hourRows = HR.map(function (x) { return [String(x), v.hour[x]]; }), wdRows = WD_ORDER.map(function (d) { return [WD[d], v.wd[d]]; });
    if (AN.view === 'table') {
      var head = ['', '訪問'].concat(vis.map(function (x) { return x.label; })).concat([metL + 'の割合']);
      var tr = function (lab, a) { var n = sum(a), p = pct(met(a), n); return [lab, n].concat(pick(a)).concat([p == null ? '—' : p + '%']); };
      h += '<div class="card"><h3>時間帯ごと</h3>' + anTable(head, HR.map(function (x) { return tr(x + '時台', v.hour[x]); })) + '</div>';
      h += '<div class="card"><h3>曜日ごと</h3>' + anTable(head, WD_ORDER.map(function (d) { return tr(WD[d], v.wd[d]); })) + '</div>';
      h += '<div class="card"><h3>週ごとの訪問数</h3>' + anTable(['週(月曜から)', '訪問'], v.weeks.slice().reverse().map(function (w) { return [w[0], w[1]]; })) + '</div>';
      h += '<div class="card"><h3>区分ごと</h3>' + anTable(head, Object.keys(v.byCat).map(function (c) { return tr(c, v.byCat[c]); })) + '</div>';
      body(h + anNext(r)); return;
    }
    h += '<div class="card"><h3>時間帯ごとの訪問</h3><div class="note">何時ごろに訪問していて、どの時間帯に' + esc(metL) + '割合が高いかがわかります。棒に指を置く(マウスを乗せる)と件数が出ます。</div>' + legend + anStacked(hourRows, st, hl) +
      '<h4>' + esc(metL) + '割合(%)</h4>' + anRate(HR.map(function (x) { return [String(x), met(v.hour[x]), sum(v.hour[x])]; }), hl) + '</div>';
    h += '<div class="card"><h3>曜日ごとの訪問</h3>' + legend + anStacked(wdRows, st, wl) + '<h4>' + esc(metL) + '割合(%)</h4>' + anRate(WD_ORDER.map(function (d) { return [WD[d], met(v.wd[d]), sum(v.wd[d])]; }), wl) + '</div>';
    // 曜日×時間帯: 色の濃さ=会えた割合、数字=訪問数
    var hm = '<div class="an-heat" style="grid-template-columns:2.2em repeat(' + HR.length + ',1fr)"><span></span>' + HR.map(function (x) { return '<span class="an-hx">' + x + '</span>'; }).join('');
    WD_ORDER.forEach(function (d) {
      hm += '<span class="an-hy">' + WD[d] + '</span>' + HR.map(function (x) {
        var n = v.heat[d][x], m = v.heatMet[d][x], p = pct(m, n), al = p == null ? 0 : 0.12 + p / 100 * 0.78;
        return '<span class="an-cell' + (p != null && p >= 55 ? ' dark' : '') + '" style="' + (n ? 'background:rgba(26,115,232,' + al.toFixed(2) + ')' : '') + '" title="' + esc(WD[d] + '曜日 ' + x + '時台: ' + (n ? '訪問 ' + n + '件・' + metL + ' ' + m + '件(' + p + '%)' : '記録なし')) + '">' + (n || '') + '</span>';
      }).join('');
    });
    hm += '</div>';
    h += '<div class="card"><h3>曜日と時間帯の組み合わせ</h3><div class="note">数字は訪問数、色の濃さは' + esc(metL) + '割合です(濃いほど会えています)。訪問数が少ないマスの割合は、ぶれやすいので参考程度に見てください。</div>' + hm + '<div class="an-scale"><span>' + esc(metL) + '割合 0%</span><i></i><span>100%</span></div></div>';
    var wmx = Math.max.apply(null, v.weeks.map(function (w) { return w[1]; }).concat([1]));
    h += '<div class="card"><h3>週ごとの訪問数</h3><div class="note">直近26週(今週まで)。週は月曜から日曜です。</div><div class="an-bars an-week">' + v.weeks.map(function (w, wi) { return '<div class="an-col" title="' + esc(w[0] + ' の週: ' + w[1] + '件') + '"><div class="an-one" style="height:' + (w[1] / wmx * 100) + '%"></div><span class="an-x">' + (wi % 4 === 1 || wi === v.weeks.length - 1 ? esc(w[0].slice(5).replace('-', '/')) : '') + '</span></div>'; }).join('') + '</div></div>';
    var cs = Object.keys(v.byCat);
    h += '<div class="card"><h3>区分ごとの訪問</h3>' + legend + cs.map(function (c) { var a = v.byCat[c], n = sum(a), p = pct(met(a), n); return '<div class="an-hrow" title="' + esc(c + ': ' + n + '件' + st.map(function (x, i) { return a[i] ? '\n' + x.label + ' ' + a[i] + '件' : ''; }).join('')) + '"><span class="an-hl">' + esc(c) + '</span><div class="an-hbar">' + st.map(function (x, i) { return a[i] ? '<i style="flex:' + a[i] + ';background:' + esc(x.color) + '"></i>' : ''; }).join('') + '</div><span class="an-hn">' + n + '件' + (p == null ? '' : '・' + p + '%') + '</span></div>'; }).join('') + '</div>';
    body(h + anNext(r));
  }
  function anNext(r) {
    return '<div class="card"><h3>次に訪問する区域の目安</h3><div class="note">「おすすめ度」は、まだ終わっていない部屋の割合と、前回完了からの日数をもとにした点数です(高いほど優先)。「再訪候補」は、留守などで再訪すると会えそうな部屋の数です(拒否の部屋は除く)。</div><table class="t"><tr><th>区域</th><th>おすすめ度</th><th>進み具合</th><th>残り</th><th>再訪候補</th><th>拒否/注意</th><th>前回完了</th></tr>' +
        r.map(function (a) { return '<tr><td>' + esc(a.areaName) + (a.inUse ? '<span class="badge use">使用中</span>' : '') + '</td><td><b>' + a.score + '</b></td><td><div class="bar"><i style="width:' + Math.round(a.rate * 100) + '%"></i></div>' + Math.round(a.rate * 100) + '% (' + a.done + '/' + a.total + ')</td><td>' + a.remaining + '</td><td>' + a.revisit + '</td><td>' + a.reject + '/' + a.caution + '</td><td>' + esc(a.lastDoneDate || '—') + (a.daysSince != null ? '<div class="note">' + a.daysSince + '日前</div>' : '') + '</td></tr>'; }).join('') + '</table></div>';
  }

  // ---------- 利用ガイド(中身は guide.js。画面下の「設定」→「利用ガイド」と同じもの) ----------
  function loadGuide() {
    var my = C.seq; busy(true);
    SADO.loadGuideJs().then(function () { if (my !== C.seq) return; busy(false); body(SADO.guideHtml(SADO.guideInfo())); }, function (e) { busy(false); body('<div class="card"><div class="note">' + esc(e.message) + '</div></div>'); });
  }

  // ---------- 取込・書出 ----------
  function parseCsv(t) {
    var rows = [], row = [], f = '', q = false, i; t = t.replace(/^﻿/, '');
    for (i = 0; i < t.length; i++) { var c = t[i]; if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f); rows.push(row); row = []; f = ''; } else if (c !== '\r') f += c; }
    if (f !== '' || row.length) { row.push(f); rows.push(row); }
    var h = rows.shift() || [];
    return rows.filter(function (r) { return r.length > 1 || (r[0] || '') !== ''; }).map(function (r) { var o = {}; h.forEach(function (k, j) { o[k.trim()] = r[j] === undefined ? '' : r[j]; }); return o; });
  }
  var IMPORTS = [['area', '区域', 'areaId, areaName, sortOrder, category({CATS}), …'], ['group', 'グループ', 'groupId, groupName, leaderLoginId(責任者のアカウントID), …'], ['building', '建物', 'buildingId(=uuid2), buildingName, areaId, lat, lng, buildingMemo'], ['room', '部屋', 'roomId, buildingId, areaId, roomName, floor, sortOrder, mark, tenant(テナント名)']];
  function loadIO() {
    body('<div class="card"><h3>区域の表を取り込む(QGIS・大きな区域と小さな区域)</h3><div class="note">QGISで書き出した区域のCSVを選びます。列名は、QGISの名前(name・boundary_detail_uuid・parent_name・parent_boundary_uuid・category)でも、アプリの名前(areaName・areaId・parentName・parentId・category)でも読めます。大きな区域は、この表から自動で作られます。すでにある区域は、名前・所属・区分だけが更新され、使用中などの記録は消えません。1行でも問題があれば、どれも取り込みません。</div>' +
      '<div class="row"><input type="file" accept=".csv,text/csv" id="imp-tree"><button class="btn small primary" data-act="ad:importTree">取り込む</button></div><div class="note" id="impTreeMsg"></div></div>' +
      '<div class="card"><h3>建物の区域を、CSVでまとめて決める</h3><div class="note">列は「buildingId, areaId」。先に、区域の表の取り込みで、移す先の区域を作っておいてください。建物と部屋、入力データの区域が、まとめて移ります。</div><div class="row"><input type="file" accept=".csv,text/csv" id="imp-asg"><button class="btn small primary" data-act="ad:importAsg">取り込む</button></div><div class="note" id="impAsgMsg"></div></div>' +
      '<div class="card"><h3>CSVから取り込む(QGISなどで作ったデータ)</h3><div class="note">同じIDの行は上書き、新しいIDの行は追加されます。順番は、区域 → グループ → 担当者 → 建物 → 部屋 です。</div>' +
      IMPORTS.map(function (x) { x = [x[0], x[1], String(x[2]).replace('{CATS}', CN().join('/'))]; return '<div class="row"><b style="min-width:5em">' + x[1] + '</b><input type="file" accept=".csv,text/csv" id="imp-' + x[0] + '"><button class="btn small primary" data-act="ad:import" data-v="' + x[0] + '">取り込む</button></div><div class="note">列: ' + x[2] + '</div>'; }).join('') + '<div class="note" id="impMsg"></div></div>' +
      '<div class="card"><h3>CSVに書き出す(QGISに戻す用)</h3><div class="note">建物は「uuid2・建物名・メモ」、部屋は「部屋ID・uuid2・部屋名・階・テナント・印・訪問状況・メモ」です。QGISでuuid2を目印に結合してください。</div><button class="btn small" data-act="ad:export" data-v="buildings">建物のCSV</button><button class="btn small" data-act="ad:export" data-v="rooms">部屋のCSV</button></div>');
  }
  var TREE_COLS = { areaId: ['areaId', 'boundary_detail_uuid'], areaName: ['areaName', 'name'], parentId: ['parentId', 'parent_boundary_uuid'], parentName: ['parentName', 'parent_name'], category: ['category'] };
  function doImportAsg() {
    var f = document.getElementById('imp-asg').files[0], msg = document.getElementById('impAsgMsg'); if (!f) { toast('CSVファイルを選んでください。'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      var raw = parseCsv(String(rd.result)), by = {}, order = [], total = 0;
      raw.forEach(function (r) { var b = String(r.buildingId || '').trim(), a = String(r.areaId || '').trim(); if (!b || !a) return; if (!by[a]) { by[a] = []; order.push(a); } by[a].push(b); total++; });
      if (!total) { msg.textContent = '必要な列(buildingId, areaId)と、データの行がありません。'; return; }
      var jobs = []; order.forEach(function (a) { for (var i = 0; i < by[a].length; i += 500) jobs.push({ areaId: a, ids: by[a].slice(i, i + 500) }); });
      var done = 0, moved = 0, k = 0; busy(true, '処理中…');
      (function next() {
        if (k >= jobs.length) { busy(false); C.ad = null; C.prog = null; msg.textContent = '完了: ' + order.length + '区域、' + total + '件を指定し、' + moved + '件を移しました(すでにその区域にあるものは数えません)。'; toast('建物の区域を取り込みました。'); return; }
        var j = jobs[k++]; msg.textContent = (done) + ' / ' + total + ' 件…';
        api('moveBuildings', { buildingIds: j.ids, areaId: j.areaId }).then(function (r) { done += j.ids.length; moved += r.moved; next(); }, function (e) { busy(false); msg.textContent = done + '件まで移して、区域「' + j.areaId + '」で止まりました: ' + e.message; msg.style.whiteSpace = 'pre-line'; });
      })();
    };
    rd.readAsText(f, 'utf-8');
  }
  function doImportTree() {
    var f = document.getElementById('imp-tree').files[0], msg = document.getElementById('impTreeMsg'); if (!f) { toast('CSVファイルを選んでください。'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      var raw = parseCsv(String(rd.result)); if (!raw.length) { toast('データの行がありません。'); return; }
      var rows = raw.map(function (r) { var o = {}; Object.keys(TREE_COLS).forEach(function (k) { TREE_COLS[k].forEach(function (c) { if (o[k] === undefined && r[c] !== undefined) o[k] = r[c]; }); }); return o; });
      var miss = Object.keys(TREE_COLS).filter(function (k) { return rows[0][k] === undefined; });
      if (miss.length) { msg.textContent = '必要な列がありません: ' + miss.map(function (k) { return TREE_COLS[k].join(' または '); }).join(' / '); return; }
      msg.textContent = rows.length + '件を取り込み中…'; busy(true, '取り込み中…');
      api('importAreaTree', { rows: rows }).then(function (r) { busy(false); C.ad = null; C.prog = null; msg.textContent = '完了: 大きな区域 ' + r.parents + '件、小さな区域 ' + r.children + '件(新しく作成 ' + r.added + '件、更新 ' + r.updated + '件)'; toast('区域の表を取り込みました。'); }, function (e) { busy(false); msg.textContent = '取り込めませんでした:\n' + e.message; msg.style.whiteSpace = 'pre-line'; });
    };
    rd.readAsText(f, 'utf-8');
  }
  function doImport(kind) {
    var f = document.getElementById('imp-' + kind).files[0]; if (!f) { toast('CSVファイルを選んでください。'); return; }
    var rd = new FileReader();
    rd.onload = function () {
      var rows = parseCsv(String(rd.result)), n = 0, added = 0, upd = 0, msg = document.getElementById('impMsg'), size = 800;
      function next() {
        if (n >= rows.length) { msg.textContent = '完了: 追加 ' + added + '件、上書き ' + upd + '件'; toast('取り込みが終わりました。'); C.ad = null; return; }
        msg.textContent = n + ' / ' + rows.length + ' 件…';
        api('importRows', { kind: kind, rows: rows.slice(n, n + size) }).then(function (r) { added += r.added; upd += r.updated; n += size; next(); }, function (e) { msg.textContent = n + '件目あたりで失敗: ' + e.message; });
      }
      if (!rows.length) { toast('データの行がありません。'); return; } next();
    };
    rd.readAsText(f, 'utf-8');
  }

  // ---------- クリックの処理 ----------
  function bump() { C.ad = null; }
  // 画面を先に書き換え、保存は裏で行う。失敗したら、サーバーの内容を読み直して元に戻す
  function opt(call, msg, patch, draw) {
    try { patch(); draw(); } catch (e) { console.error(e); }
    var tb = tab;
    call().then(function (r) { if (msg) toast(typeof msg === 'function' ? msg(r) : msg); },
      function (e) { toast((e && e.message || String(e)) + '\n(画面を元に戻します)', 6000); C.ad = null; C.edit = null; if (tab === tb) go(tb); });
  }
  function showAreaList() {
    C.openArea = ''; var ix = document.getElementById('arIndex'), dv = document.getElementById('arDetail');
    if (ix && dv) { ix.classList.remove('hidden'); dv.classList.add('hidden'); drawAreaList(); } else go('areas');
  }
  function patchById(list, key, id, f) { for (var i = 0; i < list.length; i++) if (String(list[i][key]) === String(id)) { f(list[i]); return list[i]; } }
  function after(p, msg, reload) { busy(true, '処理中…'); p.then(function (r) { if (msg) toast(typeof msg === 'function' ? msg(r) : msg); if (reload) reload(); else busy(false); }, fail); }
  SADO.onAdminClick = function (act, t, v) {
    if (act.indexOf('ad:') !== 0) return;
    var a = act.slice(3), on = t.getAttribute('data-on'), f;
    switch (a) {
      case 'close': close(); break;
      case 'sortOpen': soOpen(); break;
      case 'sortCancel': if (SO && Object.keys(SO.dirty).length && !window.confirm('並べ替えを保存せずに戻りますか?')) break; soClose(); break;
      case 'sortSave': soSave(); break;
      case 'sortNat': soNat(); break;
      case 'sortKids': SO.pid = v; SO.flash = ''; soDraw(); break;
      case 'sortBack': SO.pid = ''; SO.flash = ''; soDraw(); break;
      case 'sortMv': soMove(+v, +t.getAttribute('data-d')); break;
      case 'anDays': AN.days = Number(v) || 0; loadAnalysis(); break;
      case 'anView': AN.view = v; if (AN.last) drawAnalysis(AN.last[0], AN.last[1]); else loadAnalysis(); break;
      case 'editMode': close(); if (SADO.editToggle) SADO.editToggle(); break;
      case 'bkCat': B.cat = v; if (!isAptC(v)) B.scope = 'area'; B.id = ''; B.area = ''; C.bkB = null; drawBulk(); break;
      case 'tab': if (v === 'edit' && MODE !== 'edit') open('edit'); else go(v); break;
      case 'addArea': (function () { var cat = tab === 'edit' ? okCat(C.editCat) : val('newAreaCat'); C.cat = cat; after(api('addArea', { areaName: val('newAreaName'), category: cat }), '区域を追加しました。', function () { if (tab === 'edit') { C.ad = null; loadEdit(); } else refreshAreas(); }); })(); break;
      case 'importTree': doImportTree(); break;
      case 'importAsg': doImportAsg(); break;
      case 'mvGo':
        var mids = [].slice.call(document.querySelectorAll('[data-mv]')).filter(function (x) { return x.checked; }).map(function (x) { return x.getAttribute('data-mv'); }), to = val('mvTo');
        if (!mids.length) { toast('移す建物にチェックを入れてください。'); break; } if (!to) { toast('移す先の区域を選んでください。'); break; }
        C.mvOpen = true; after(api('moveBuildings', { buildingIds: mids, areaId: to }), function (r) { return r.moved + '件を「' + areaName(to) + '」へ移しました。'; }, loadEditBody); break;
      case 'areaOpen': renderAreaDetail(v); break;
      case 'parExp': C.exp[v] = !C.exp[v]; drawAreaList(); break;
      case 'edCat': C.editCat = v; C.editArea = ''; loadEdit(); break;
      case 'catTab': C.cat = v; drawAreaList(); break;
      case 'areaBack': C.openArea = ''; loadAreas(); break;
      case 'clearEnd': if ($('#arEnd')) $('#arEnd').value = ''; break;
      case 'areaSave': areaSave(v); break;
      case 'rename': var nm = window.prompt('新しい区域名', areaName(v)); if (nm) after(api('renameArea', { areaId: v, areaName: nm }), '変更しました。', function () { bump(); go('edit'); }); break;
      case 'toggleArea': after(api('setActive', { kind: 'area', id: v, active: on === '1' }), '変更しました。', function () { bump(); go('edit'); }); break;
      case 'asgMode': ['group', 'user', 'all'].forEach(function (m) { $('#asg' + m.charAt(0).toUpperCase() + m.slice(1)).classList.toggle('hidden', m !== v); $('#asg-' + m).classList.toggle('on', m === v); }); break;
      case 'autoEnd': after(api('runAutoEnd'), function (r) { return r.ended.length ? '自動で終了: ' + r.ended.join('、') + (r.warnings.length ? '\n(注意) ' + r.warnings[0] : '') : '期限が来た区域はありません。'; }, refreshAreas); break;
      case 'docSet': var du = (val('docUrl') || '').trim(), dm = du.match(/\/d\/([A-Za-z0-9_-]{20,})/), did = dm ? dm[1] : du;
        if (!/^[A-Za-z0-9_-]{20,}$/.test(did)) { toast('Google ドキュメントの URL を貼ってください。'); break; }
        after(api('saveSettings', { values: { logDocId: did } }), '記録用ドキュメントを指定しました。', loadRecord); break;
      case 'docPdf': // 記録用ドキュメントを PDF にしてダウンロード(大きい用紙は少し時間がかかる)
        busy(true, 'PDF を作っています…'); SADO.bg(SADO.api('exportRecordPdf', {}, true)).then(function (r) { busy(false); SADO.saveBlob(SADO.b64Blob(r.base64, r.mime), r.name); toast('「' + r.name + '」をダウンロードしました(' + Math.max(1, Math.round(r.size / 1024)) + 'KB)。'); }, fail); break;
      case 'docKaishu': after(api('saveSettings', { values: { docKaishuName: val('docKaishu') } }), '会衆のときに書く名前を保存しました。', loadRecord); break;
      case 'newRecDoc': modal('新しい奉仕年度の記録用紙を作る', '<div class="note">今の記録用紙を、同じフォルダにコピーして作ります(アプリを動かしている Google アカウントのドライブ)。<br>・名前と日付の記入を消します(4回を超えて足した2組目の行も消します)<br>・奉仕年度を書き換えます<br>・「前回完了した日付」に、各区域が前の奉仕年度までに最後に完了した日を入れます(アプリの記録と、今の用紙の記入のうち新しいほう)<br>・できた用紙を記録用に指定し直します(今の用紙はそのまま残ります)<br><br><b>9月に新しい奉仕年度になってから押してください。</b>今の記録用紙がすでにこの奉仕年度のものなら、押さないでください。数分かかることがあります。</div>', '作る', function () {
          after(api('createRecordDoc'), function (r) { return '「' + r.title + '」を作りました(フォルダ: ' + r.folder + ')。記入を消した欄 ' + r.cleared + '・前回完了した日付 ' + r.last + '区域。'; }, loadRecord); }, 'primary'); break;
      case 'recDel': (function () {
          var until = (document.getElementById('recUntil') || {}).value, sk = !!(document.getElementById('recSkip') || {}).checked;
          if (!until) { toast('日付を指定してください。'); return; }
          busy(true, '数えています…'); api('deleteRecords', { until: until, skip: sk, dry: true }).then(function (n) {
            busy(false);
            if (!n.count) { toast('消せる記録はありません' + (n.kept ? '(区域ごとに一番新しい記録 ' + n.kept + '件は残します)' : '') + '。'); return; }
            modal('記録シートから消す', '<div class="note">完了した日が ' + esc(until.replace(/-/g, '/')) + ' までの記録 <b>' + n.count + '件</b>を、記録シート(使用記録)から消します' + (n.skip ? '(そのうち「対象外」' + n.skip + '件)' : '') + '。<br>期間: ' + esc(String(n.from).replace(/-/g, '/')) + ' 〜 ' + esc(String(n.to).replace(/-/g, '/')) + (n.kept ? '<br>区域ごとに一番新しい記録 ' + n.kept + '件は残します。' : '') + '<br>ドキュメントの記入は消えません。消した記録は元に戻せません。</div>', '消す', function () {
              after(api('deleteRecords', { until: until, skip: sk }), function (r) { return '記録シートから ' + r.count + '件を消しました。'; }, loadRecord); });
          }, fail); })(); break;
      case 'docSync': modal('ドキュメントに記入する', '<div class="note">この奉仕年度の記録を、記録用ドキュメントと照らし合わせて、まだ書いていないものだけを書きます。空いている「前回完了した日付」も入れます。ドキュメントが大きいと、1分ほどかかることがあります。</div>', '記入する', function () {
          after(api('docSync'), function (r) { return '記入しました(割り当てた日付 ' + r.starts + '件・完了した日付 ' + r.ends + '件' + (r.added ? '・足した区域の行 ' + r.added + '組' : '') + (r.last ? '・前回完了した日付 ' + r.last + '区域' : '') + ')。'; }, loadRecord); }, 'primary'); break;
      // データ編集
      case 'posMap': { var m = SADO.map; if (!m) { toast('地図が開かれていません。'); break; } var c = m.getCenter(); $('#nbLat').value = c.lat.toFixed(6); $('#nbLng').value = c.lng.toFixed(6); toast('地図の中心の位置を入れました。(管理画面を閉じて地図を動かし、もう一度開いて入れ直せます)'); break; }
      case 'posGps': { if (!navigator.geolocation) { toast('位置情報が使えません。'); break; } navigator.geolocation.getCurrentPosition(function (p) { $('#nbLat').value = p.coords.latitude.toFixed(6); $('#nbLng').value = p.coords.longitude.toFixed(6); }, function () { toast('位置を取得できませんでした。'); }, { enableHighAccuracy: true, timeout: 15000 }); break; }
      case 'addB': after(api('createBuilding', { areaId: C.editArea, buildingName: val('nbName'), lat: val('nbLat'), lng: val('nbLng'), rooms: val('nbRooms').split('\n') }), '建物を追加しました。', loadEditBody); break;
      case 'saveB': f = fields('b', v); opt(function () { return api('updateBuilding', { buildingId: v, buildingName: f.buildingName, buildingMemo: f.buildingMemo, lat: f.lat, lng: f.lng }); }, '保存しました。', function () { patchById(C.edit.buildings, 'buildingId', v, function (b) { b.buildingName = f.buildingName; b.buildingMemo = f.buildingMemo; b.lat = f.lat; b.lng = f.lng; }); }, renderEdit); break;
      case 'activeB': opt(function () { return api('setActive', { kind: 'building', id: v, active: on === '1' }); }, '変更しました。', function () { patchById(C.edit.buildings, 'buildingId', v, function (b) { b.active = on === '1'; }); }, renderEdit); break;
      case 'purgeA': if (window.prompt('区域「' + areaName(v) + '」と、その中の建物・部屋・入力データをすべて完全に削除します(親区域のときは、中の子区域もすべて)。取り消せません。続けるには「削除」と入力してください。') === '削除') after(api('purgeItem', { kind: 'area', id: v }), '削除しました。', function () { bump(); C.editArea = ''; go('edit'); }); break;
      case 'purgeB': if (window.prompt('建物と、その部屋・入力データをすべて完全に削除します。取り消せません。続けるには「削除」と入力してください。') === '削除') after(api('purgeItem', { kind: 'building', id: v }), '削除しました。', loadEditBody); break;
      case 'saveR': f = fields('r', v); opt(function () { return api('updateRoom', { roomId: v, roomName: f.roomName, floor: f.floor, mark: f.mark }); }, '保存しました。', function () { patchById(C.edit.rooms, 'roomId', v, function (r) { r.roomName = f.roomName; r.floor = f.floor; r.mark = f.mark; }); }, renderEdit); break;
      case 'activeR': opt(function () { return api('setActive', { kind: 'room', id: v, active: on === '1' }); }, '変更しました。', function () { patchById(C.edit.rooms, 'roomId', v, function (r) { r.active = on === '1'; }); }, renderEdit); break;
      case 'purgeR': if (window.prompt('部屋と入力データを完全に削除します。続けるには「削除」と入力してください。') === '削除') after(api('purgeItem', { kind: 'room', id: v }), '削除しました。', loadEditBody); break;
      case 'addRooms': after(api('addRooms', { buildingId: v, rooms: val('ar-' + v).split('\n') }), '部屋を追加しました。', loadEditBody); break;
      case 'delReport': opt(function () { return api('deleteReport', { reportId: v }); }, null, function () {}, function () { var el = document.querySelector('[data-act="ad:delReport"][data-v="' + v + '"]'); var row = el && el.closest('.fxg'); if (row) { var cnt = document.querySelector('#adBody .cnt'); row.remove(); if (cnt) cnt.textContent = Math.max(0, (+cnt.textContent || 1) - 1); } }); break;
      case 'bulk': bulkRun(); break;
      case 'bkScope': B.scope = v; B.id = ''; B.area = ''; C.bkB = null; drawBulk(); break;
      case 'undoBulk': modal('元に戻す', '<div class="note">直前の一括クリアで消した記録を元に戻します。</div>', '元に戻す', function () { after(api('undoBulk'), function (r) { return r.count + '件' + (r.handCount ? '・手書きメモ' + r.handCount + '本' : '') + 'を元に戻しました。'; }, function () { C.prog = null; if (SADO.forgetAreas) SADO.forgetAreas(); loadBulk(); }); }); break;
      // アカウント
      case 'uEdit': A.editU = true; A.ud = {}; drawUsers(); break;
      case 'uCancel': A.editU = false; A.ud = {}; drawUsers(); break;
      case 'uSave': confirmSave('u'); break;
      case 'gEdit': A.editG = true; A.gd = {}; drawGroups(); break;
      case 'gCancel': A.editG = false; A.gd = {}; drawGroups(); break;
      case 'gSave': confirmSave('g'); break;
      case 'acTab': A.gt = v; A.editU = false; A.editG = false; A.ud = {}; A.gd = {}; A.q = ''; drawAccounts(); break;
      case 'userAdd': after(api('addUser', { loginId: val('nuId'), password: val('nuPw'), displayName: val('nuName'), groupId: val('nuGroup'), role: val('nuRole') }), 'ユーザーを追加しました。', function () { bump(); loadAccounts(true); }); break;
      case 'userUnlock': after(api('updateUser', { loginId: v, unlock: true }), 'ロックを解除しました。', function () { loadAccounts(true); }); break;
      case 'userPw': var pw = window.prompt('新しいパスワード(6文字以上)'); if (pw) after(api('updateUser', { loginId: v, password: pw }), 'パスワードを変更しました。', null); break;
      case 'userDel': if (window.confirm('ユーザー「' + v + '」を削除します。よろしいですか？')) after(api('deleteUser', { loginId: v }), '削除しました。', function () { loadAccounts(true); }); break;
      case 'groupAdd': after(api('saveGroup', { groupName: val('ngName') }), '追加しました。', function () { bump(); loadAccounts(true); }); break;
      case 'groupDel': if (window.confirm('このグループを削除します。よろしいですか？')) after(api('deleteGroup', { groupId: v }), '削除しました。', function () { bump(); loadAccounts(true); }); break;
      case 'saveSettings': saveSettingsNow(); break;
      case 'seg': ST[t.getAttribute('data-k')] = v; [].slice.call(t.parentNode.children).forEach(function (x) { x.classList.toggle('on', x === t); }); break;
      case 'ctUp': ctSync(); f = +v; if (f > 0 && (CT[f - 1].kind === 'A') === (CT[f].kind === 'A')) { var ct1 = CT[f - 1]; CT[f - 1] = CT[f]; CT[f] = ct1; } ctDraw(); break;
      case 'ctDn': ctSync(); f = +v; if (f < CT.length - 1 && (CT[f + 1].kind === 'A') === (CT[f].kind === 'A')) { var ct2 = CT[f + 1]; CT[f + 1] = CT[f]; CT[f] = ct2; } ctDraw(); break;
      case 'ctDel': ctSync(); if (CT.length > 1) CT.splice(+v, 1); ctDraw(); break;
      case 'ctAdd': ctSync(); if (CT.length >= 12) { toast('区分は12個までです。'); break; } (function () { var ka = v === 'A', nx = { name: '', old: '', kind: ka ? 'A' : 'K', color: ka ? '#c2185b' : '#0b8043', fill: ka ? 6 : 4 }, at = ka ? CT.length : CT.filter(function (c) { return c.kind !== 'A'; }).length; CT.splice(at, 0, nx); ctDraw(); var r = document.querySelector('.ctrow[data-i="' + at + '"] .cn'); if (r) r.focus(); })(); break;
      case 'vsUp': vsSync(); f = +v; if (f > 0) { var tmp = VS[f - 1]; VS[f - 1] = VS[f]; VS[f] = tmp; } vsDraw(); break;
      case 'vsDn': vsSync(); f = +v; if (f < VS.length - 1) { var tm2 = VS[f + 1]; VS[f + 1] = VS[f]; VS[f] = tm2; } vsDraw(); break;
      case 'vsDel': vsSync(); VS.splice(+v, 1); vsDraw(); break;
      case 'vsAdd': vsSync(); if (VS.length >= 12) { toast('選択肢は12個までです。'); break; } VS.push({ id: 's' + Date.now().toString(36), label: '新しい状況', visited: true, done: false, color: '#0284c7' }); vsDraw(); break;
      case 'vsReset': if (window.confirm('訪問状況の選択肢を標準に戻します。(保存するまで反映されません)')) { VS = JSON.parse(JSON.stringify(DEF_VS)); vsDraw(); } break;
      case 'import': doImport(v); break;
      case 'export': api('exportCsv', { kind: v }).then(function (r) { SADO.saveBlob(new Blob([r.csv], { type: 'text/csv;charset=utf-8' }), r.filename); }, fail); break;
    }
  };
  document.addEventListener('input', function (ev) { var t = ev.target; if (t.id === 'gdQ' && t.closest('#adBody')) { SADO.guideFilter(document.getElementById('adBody'), t.value); return; } if (t.id === 'asgQ') { var q = t.value.trim().toLowerCase(), ls = document.querySelectorAll('#asgUser .asg'); for (var i = 0; i < ls.length; i++) ls[i].classList.toggle('hidden', !!q && ls[i].getAttribute('data-name').indexOf(q) < 0); } else if (t.id === 'usQ') { A.q = t.value; drawUsers(); } else if (t.id === 'arQ') { C.q = t.value; drawAreaList(); } else if (t.getAttribute && t.getAttribute('data-ue') && t.getAttribute('data-f') === 'displayName') { var k = t.getAttribute('data-ue'); (A.ud[k] = A.ud[k] || {}).displayName = t.value; t.closest('.urow').classList.add('chg'); } });
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.id === 'recYear') { REC_Y = t.value; loadRecord(); return; }
    if (t.getAttribute && t.getAttribute('data-cat')) { api('setAreaCategory', { areaId: t.getAttribute('data-cat'), category: t.value }).then(function () { toast('区分を「' + t.value + '」にしました。'); if (C.ad) C.ad.areas.forEach(function (a) { if (a.areaId === t.getAttribute('data-cat')) a.category = t.value; }); }, fail); return; }
    if (t.getAttribute && t.getAttribute('data-ue')) { var k = t.getAttribute('data-ue'), f = t.getAttribute('data-f'); (A.ud[k] = A.ud[k] || {})[f] = f === 'active' ? t.checked : t.value; t.closest('.urow').classList.add('chg'); return; }
    if (t.getAttribute && t.getAttribute('data-ge')) { var gk = t.getAttribute('data-ge'); (A.gd[gk] = A.gd[gk] || {})[t.getAttribute('data-f')] = t.value; t.closest('.urow').classList.add('chg'); return; }
    if (t.id === 'logoFile') {
      var fl = t.files && t.files[0]; if (!fl) return;
      var rd = new FileReader(); rd.onload = function () {
        var im = new Image(); im.onload = function () {
          var n = 128, cv = document.createElement('canvas'), r = Math.min(n / im.width, n / im.height, 1); cv.width = Math.round(im.width * r); cv.height = Math.round(im.height * r); cv.getContext('2d').drawImage(im, 0, 0, cv.width, cv.height);
          var u = cv.toDataURL('image/webp', 0.85); if (u.indexOf('data:image/webp') !== 0) u = cv.toDataURL('image/png');
          if (u.length > 44000) { toast('画像が大きすぎます。もっと単純な画像を選んでください。'); return; }
          ST.logoImage = u; ST.logoMode = 'custom'; var pv = document.getElementById('logoPrev'); pv.src = u; pv.style.display = '';
          var seg = document.querySelector('[data-k=logoMode]'); if (seg) [].slice.call(seg.parentNode.children).forEach(function (x) { x.classList.toggle('on', x.getAttribute('data-v') === 'custom'); });
        }; im.onerror = function () { toast('画像を読み込めませんでした。'); }; im.src = rd.result;
      }; rd.readAsDataURL(fl); return;
    }
    if (t.id === 'arIn') { $('#arOn').classList.toggle('hidden', !t.checked); return; }
    if (t.id === 'usFg') { A.fg = t.value; drawUsers(); return; }
    if (t.id === 'usFr') { A.fr = t.value; drawUsers(); return; }
    if (t.id === 'mvAll') { [].slice.call(document.querySelectorAll('[data-mv]')).forEach(function (x) { x.checked = t.checked; }); return; }
    if (t.id === 'arQ') { C.q = t.value; drawAreaList(); return; }
    if (t.id === 'adOnly') { C.only = t.checked; try { localStorage.setItem('adOnlyInUse', t.checked ? '1' : '0'); } catch (e) {} drawAreaList(); return; }
    if (t.id === 'anCat') { AN.cat = t.value; loadAnalysis(); return; }
    if (t.id === 'edArea') { C.editArea = t.value; if (C.editArea) loadEditBody(); else document.getElementById('edBody').innerHTML = ''; }
    else if (t.id === 'edHidden') { C.showHidden = t.checked; if (C.edit) renderEdit(); }
    else if (t.id === 'edFilter') { C.filter = t.value; renderEdit(); var e = document.getElementById('edFilter'); if (e) e.focus(); }
  });
  // 管理を開く前に、区域の一覧と進み具合を裏で読んでおく(開いたとき、すぐ表示できる)
  SADO.openAdmin = open; SADO.closeAdmin = function () { close(); };
})();
