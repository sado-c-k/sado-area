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
  // 通信のあいだ、右上に「処理中…」を出す。数えるのは通信そのもの(画面に渡すほうの約束は、タブを切り替えると終わらないまま捨てるので、それを数えると表示が残り続ける)
  function bg(f) { if (SADO.bg) SADO.bg(f); return f; }
  function api(a, p) {
    var my = C.seq;
    if (a.indexOf('get') !== 0) {
      invalidate();
      var w = bg(SADO.api(a, p, QUIET_));
      w.then(function () { invalidate(); if (SADO.refreshBootstrap) SADO.refreshBootstrap(); }, function () {});
      return w;
    }
    if (/^get(LayerState|ShapeInfo|RoadInfo|RoadState|RoomState|Shapeless|Orig|OrigInfo)$/.test(a)) return new Promise(function (res, rej) { bg(SADO.api(a, p, QUIET_)).then(function (r) { if (my === C.seq) res(r); }, function (e) { if (my === C.seq) rej(e); }); }); // 取り込み・書き出しで照らし合わせる内容は、控えを使わず、いつも最新を読む(地図で編集した直後でも古い内容にならないように。画面の描き直しで、選んだファイルが消えることもない)
    var key = ckey(a, p), hit = CACHE[key], rev = REV;
    var f = bg(fetchGet(a, p, hit).then(function (r) { if (rev === REV) CACHE[key] = r; return r; })); // すでに出した中身を裏で取り直しているあいだも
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
        '<div class="fxg"><div class="gt">使用期間</div><div class="fxgrid"><div><label>開始日</label><input type="date" id="arStart" value="' + esc(on ? a.useStartDate : SADO.today()) + '"></div><div><label>終了日</label><input type="date" id="arEnd" value="' + esc(on ? a.useEndDate : '') + '"></div></div><button class="btn small" data-act="ad:clearEnd">終了日をクリア</button>' +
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
      var ed = SADO.editOn && SADO.editOn(), h = '<div class="card"><h3>地図で編集する</h3><div class="note">区域の追加・枠の修正、建物の追加・移動・名前やメモの変更、部屋の追加などは、地図の編集モードで行います。編集モードにしてから、地図の枠の中をタップすると親区域、もう一度タップすると子区域を選べます。</div><div class="row"><button class="btn primary" data-act="ad:editMode">' + (ed ? '編集モードを終了する' : '編集モードにする(地図へ)') + '</button></div></div><div class="card"><h3>メニュー内で編集する</h3><div class="note">区域の名前・区分の変更、非表示・削除、建物や部屋の非表示・削除、建物のまとめて移動をここで行います。区分を選び、区域を選んでください。</div>' +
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
      C.reports = {}; rs.forEach(function (r) { C.reports[r.reportId] = r; });
      body('<div class="card"><h3>届いた報告<span class="cnt">' + rs.length + '</span></h3>' + (rs.length ? rs.map(function (r) {
        var d = SADO.S.data[r.areaId], b = r.buildingId && d && d.buildings.filter(function (x) { return x.buildingId === r.buildingId; })[0], nm = String(r.roomName || '').trim() || (b && String(b.buildingName || '').trim()) || (r.buildingId ? '名前のない建物' : ''), pl = r.place || (b ? SADO.placeOf(d, b) : ''); // 目印のない古い報告は、その区域を読み込み済みなら、ここで目印を作る
        return '<div class="fxg"><div><b>' + esc(r.areaName) + (nm ? '　' + esc(nm) : '') + '</b></div>' + (pl ? '<div class="note">場所: ' + esc(pl) + '</div>' : r.buildingId || !r.areaId ? '' : '<div class="note">建物の指定なし</div>') + '<div style="white-space:pre-wrap;margin:6px 0">' + esc(r.reportText) + '</div><div class="row"><span class="note grow">' + esc(r.createdBy) + '　' + esc(SADO.fmtLocal(r.createdAt)) + '</span>' + (r.areaId ? '<button class="btn small primary" data-act="ad:repGo" data-v="' + esc(r.reportId) + '">' + (r.buildingId ? '地図で見る' : '区域を開く') + '</button>' : '') + '<button class="btn small" data-act="ad:delReport" data-v="' + esc(r.reportId) + '">削除</button></div></div>';
      }).join('') : '<div class="note">報告はありません。</div>') + '</div>');
    }, fail);
  }
  function loadLogs() {
    api('getLogs').then(function (d) {
      var h = '<div class="card"><h3>区域の使用記録</h3><table class="t"><tr><th>区域</th><th>担当</th><th>開始</th><th>終了</th><th>理由</th></tr>' + d.useLogs.map(function (l) { return '<tr><td>' + esc(l.areaName) + '</td><td>' + esc(l.assigneeName) + '</td><td>' + esc(l.startDate) + '</td><td>' + esc(l.endDate) + '</td><td>' + esc(l.endReason) + '</td></tr>'; }).join('') + '</table></div>';
      h += '<div class="card"><h3>更新履歴(新しい順・最大300件)</h3><table class="t"><tr><th>日時</th><th>誰が</th><th>対象</th><th>項目</th><th>変更</th></tr>' + d.history.map(function (l) { return '<tr><td>' + esc(SADO.fmtLocal(l.updatedAt).slice(5)) + '</td><td>' + esc(l.updatedBy) + '</td><td>' + esc(l.targetType) + '</td><td>' + esc(l.fieldName) + '</td><td>' + esc(l.oldValue) + ' → ' + esc(l.newValue) + '</td></tr>'; }).join('') + '</table></div>';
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
      '<div class="card"><h3>元に戻す</h3>' + (l ? '<div class="bcr"><span>実行日時</span><b>' + esc(SADO.fmtLocal(l.executedAt).slice(5)) + '</b></div><div class="bcr"><span>対象</span><b>' + (l.scopeType === 'building' ? '建物' : '区域') + ' ' + esc(l.scopeType === 'building' ? (l.scopeId) : (areaName(l.scopeId) || l.scopeId)) + '</b></div><div class="bcr"><span>消した項目</span><b>' + bkWhat(l.clearStatus, l.clearMemo, l.clearHand) + '</b></div><div class="bcr"><span>件数</span><b>' + l.count + '件' + (l.clearHand ? '・手書きメモ' + (l.handCount || 0) + '本' : '') + '</b></div><div class="bcr"><span>実行した人</span><b>' + esc(l.executedBy) + '</b></div><button class="btn block" data-act="ad:undoBulk">直前の一括クリアを元に戻す</button>' : '<div class="note">元に戻せる一括クリアはありません。</div>') + '</div>');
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
      after(api('bulkClear', { scopeType: /^p:/.test(String(B.id)) ? 'parent' : B.scope, scopeId: String(B.id).replace(/^p:/, ''), clearStatus: B.st, clearMemo: B.memo, clearHand: hd, keepVacantStatus: B.vac === 'keep', keepFlaggedMemo: B.flag === 'keep' }), function (r) { return !r.count && !r.handCount ? '消す記録はありませんでした。' : r.count + '件' + (hd ? '・手書きメモ' + (r.handCount || 0) + '本' : '') + 'をクリアしました(元に戻せます)。'; }, function () { C.prog = null; if (SADO.forgetAreas) SADO.forgetAreas(); loadBulk(); });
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
      var DF = { showOtherBuildings: 'true', showAllBuildings: 'true', hideBaseBuildings: 'true', mapBuildingStyle: 'circle', areaProgressView: 'graph', mapProgressMode: 'simple', pinDoneThreshold: '100', pinRejectCautionDone: 'true', houseTapMode: 'direct', statusSaveMode: 'inline', autoRefreshEnabled: 'true', veilOpacity: '60', roleNameAdmin: '区域係', roleNameMaintainer: '編集者', roleNameEditorPlus: '奉仕者α', roleNameEditor: '奉仕者', showRejectMemo: 'false', showCautionMemo: 'false', analysisEnabled: 'true', frameColorK: '#1a73e8', frameFillK: '4', frameColorA: '#8e24aa', frameFillA: '6', frameColorUse: '#188038', frameFillUse: '12', aptHatchColor: '#795548', aptFrameColor: '#795548', aptNote: 'この建物はアパート区域に取り分けられています', autoRefreshIntervalSec: '15', mapRotationEnabled: 'true', menuTitleEnabled: 'true', pinShadowEnabled: 'true', onboardingHelpEnabled: 'false', inputTheme: '3', logoMode: 'default', logoImage: '', mapTileSource: 'gsipale', mapInitMode: 'all', mapTileUrl: '', mapTileAttribution: '' };
      for (var dk in DF) if (s[dk] === undefined || s[dk] === null || s[dk] === '' && dk !== 'logoImage' && dk !== 'mapTileUrl' && dk !== 'mapTileAttribution') s[dk] = DF[dk];
      ['showOtherBuildings', 'showAllBuildings', 'hideBaseBuildings', 'pinRejectCautionDone', 'autoRefreshEnabled', 'mapRotationEnabled', 'menuTitleEnabled', 'pinShadowEnabled', 'onboardingHelpEnabled', 'showRejectMemo', 'showCautionMemo', 'analysisEnabled'].forEach(function (k) { s[k] = String(s[k]); });
      CT = JSON.parse(JSON.stringify(SADO.cats())).map(function (c) { c.old = c.name; return c; }); CT = CT.filter(function (c) { return c.kind !== 'A'; }).concat(CT.filter(function (c) { return c.kind === 'A'; })); CT0 = JSON.stringify(ctList());
      ST = s; styleWas = String(s.mapBuildingStyle) + String(s.showOtherBuildings) + String(s.showAllBuildings) + String(s.hideBaseBuildings); try { VS = JSON.parse(s.visitStatusList); } catch (e) { VS = DEF_VS.slice(); } if (!VS || !VS.length) VS = DEF_VS.slice();
      VS = VS.map(function (x) { x.color = x.color || COL_BY[x.id] || '#6b7280'; return x; });
      var sel = function (k, list) { return '<select id="st-' + k + '">' + list.map(function (o) { return '<option value="' + o[0] + '"' + (String(s[k]) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>'; };
      var tx = function (k) { var f = TXT.filter(function (x) { return x[0] === k; })[0]; return stRow(f[1], f[2], '<input style="width:100%" id="st-' + k + '" value="' + esc(s[k]) + '">'); };
      // 似た項目ごとに、まとまり(カード)に分ける: [目印, 見出し, 説明, 中身]
      var G = [
        ['app', 'アプリの基本', '',
          tx('appTitle') +
          stSw('menuTitleEnabled', 'メニューのタイトル', '各メニューの上に、アプリの名前(例: 佐渡区域)を表示します。オフにすると表示しません。') +
          stRow('読み込み中のロゴ', '読み込み中に出る、くるくる回る印です。「カスタム」では、好きな画像を使えます(自動で小さくします)。回転しても見た目のよい、正方形に近い画像がおすすめです。「設定を保存」で反映されます。', stSeg('logoMode', [['default', 'デフォルト(○)'], ['custom', 'カスタム']]) + '<div style="margin-top:8px"><img id="logoPrev" alt="" style="width:64px;height:64px;object-fit:contain;border:1px solid var(--border);border-radius:12px;background:#fff;' + (s.logoImage ? '' : 'display:none') + '"' + (s.logoImage ? ' src="' + esc(s.logoImage) + '"' : '') + '><input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/gif" style="display:block;margin-top:6px"></div>') +
          stSw('onboardingHelpEnabled', 'サイトを開いたときにヘルプを表示', 'はじめて開いた端末に、ヘルプ(使い方)を表示します。')],
        ['map', '地図', '',
          stRow('デフォルトのマップ取得先', '地図を開いたときに最初に使う背景です。「設定を保存」でその場で切り替わります。(OpenStreetMapと航空写真は、「地図を端末に保存」の対象外です)', sel('mapTileSource', [['gsipale', '国土地理院'], ['gsiphoto', '国土地理院(航空写真)'], ['osm', 'OpenStreetMap'], ['custom', '自分で指定']]) +
          '<div style="margin-top:6px"><div class="note">「自分で指定」のときだけ使います。画像のアドレス(https:// で始まり、{z}・{x}・{y} を含む)</div><input style="width:100%" id="st-mapTileUrl" value="' + esc(s.mapTileUrl) + '" placeholder="https://example.com/{z}/{x}/{y}.png"><div class="note" style="margin-top:4px">出典の表記(利用する地図サービスの規約に合わせて)</div><input style="width:100%" id="st-mapTileAttribution" maxlength="200" value="' + esc(s.mapTileAttribution) + '"></div>') +
          stRow('地図の最初の表示', '全区域: すべての区域が画面に入る位置と縮尺で始まります。<br>指定する: 下の緯度・経度・拡大率で始まります(例: 緯度38.05、経度138.38、拡大率10)。', stSeg('mapInitMode', [['all', '全区域が入る位置'], ['custom', '指定する']]) +
          '<div class="row" style="margin-top:8px"><label for="st-mapLat">緯度　</label><input style="width:110px" id="st-mapLat" inputmode="decimal" value="' + esc(s.mapLat) + '"></div><div class="row" style="margin-top:6px"><label for="st-mapLng">経度　</label><input style="width:110px" id="st-mapLng" inputmode="decimal" value="' + esc(s.mapLng) + '"></div><div class="row" style="margin-top:6px"><label for="st-mapZoom">拡大率　</label><input style="width:110px" id="st-mapZoom" inputmode="numeric" value="' + esc(s.mapZoom) + '"></div>') +
          stSw('mapRotationEnabled', 'マップの回転', '2本指で地図を回したり、現在地の向きに合わせて地図を回したりする機能です。') +
          stSw('autoRefreshEnabled', '地図の自動更新', '区域を開いている間、ほかの人の入力(訪問記録・手書きメモ)を自動で地図に反映します。建物の詳細を開いていなくても動きます(メニューを開いているときと、手書きメモを書いているときは休みます)。') +
          stRow('更新の間隔', '間隔を短くするほど、アクセスが増えて重くなります。人数が多いときは15秒以上をおすすめします。', sel('autoRefreshIntervalSec', [['5', '5秒'], ['10', '10秒'], ['15', '15秒'], ['30', '30秒'], ['60', '60秒']]))],
        ['bld', '地図の建物', '建物をどう描くかを決めます。「建物の表示」が「丸」のときは、その下の3つの切り替えは効きません。',
          stRow('建物の表示', '丸: 建物1つを丸で表します。<br>建物の形: QGISから取り込んだ建物の形で表します。形のない建物は丸のままです。集合住宅は、形の上にピンも出ます。<br>先に「取込・書出」で、建物の形を取り込んでください。', stSeg('mapBuildingStyle', [['circle', '丸'], ['shape', '建物の形']]) + (s.shapeVer ? '' : '<div class="note" style="margin-top:6px">まだ形を取り込んでいないので、「建物の形」を選んでも丸のままです。</div>')) +
          stSw('showAllBuildings', '選んでいない区域の建物も表示', '「建物の形」のときに、地図を大きく拡大すると、選んでいない区域の建物も薄い形でいつも出します(訪問状況の色は付きません)。区域を選んでいないときに建物を押すと、その区域が開きます。オフにすると、選んだ区域の建物だけを出します。地図の動きが重い端末だけ消したいときは、その端末の「設定」で切り替えられます。') +
          stSw('showOtherBuildings', '記録しない建物も表示', '「建物の形」のときに、納屋・車庫など記録しない建物を、薄い灰色で表示します。押しても何も起きず、進み具合にも数えません。神社・消防庫など名前のある建物は、拡大すると名前も出ます。') +
          stSw('hideBaseBuildings', '背景の地図の建物を消す', '「建物の形」のときに、背景の地図(国土地理院・OpenStreetMap)に描かれている建物を消して、二重に見えないようにします。消すのは、アプリの建物を出している場所だけで、ほかの場所は地図の建物がそのまま見えます。航空写真は変わりません。編集モードの間は、位置合わせの目安になるよう消しません。') +
          stRow('アパート区域の建物(国仲・遠方の区域を開いているとき)', '国仲・遠方の区域を開いているとき、その中にあるアパート区域の建物は、斜線の入った形で出ます(見るだけ。記録は、アパート区域を開いて付けます)。斜線の色・枠の色と、建物を押したときに出る文章を決めます。', '<div class="row"><span style="min-width:4.5em">斜線の色</span><input type="color" id="st-aptHatchColor" value="' + esc(s.aptHatchColor) + '"><span style="min-width:4em;margin-left:14px">枠の色</span><input type="color" id="st-aptFrameColor" value="' + esc(s.aptFrameColor) + '"></div><div class="note" style="margin-top:8px">建物の詳細に出す文章(100文字まで。空にすると標準の文章に戻ります)</div><input style="width:100%" id="st-aptNote" maxlength="100" value="' + esc(s.aptNote) + '">')],
        ['area', '区域の枠と色', '',
          stRow('区域の分類と色と透過', '区域の区分の名称と、枠の色・枠の中の色の濃さ(0〜60%)の変更ができます。区分は追加・並べ替え・削除ができますが、区域が残っている分類は削除できません。', '<div id="ctBox"></div>' + [['Use', '使用中の区域']].map(function (f) { return '<div class="row" style="margin-top:6px"><span style="min-width:6.5em">' + f[1] + '</span><input type="color" id="st-frameColor' + f[0] + '" value="' + esc(s['frameColor' + f[0]]) + '"> <span class="note">濃さ</span><input type="number" min="0" max="60" style="width:64px" id="st-frameFill' + f[0] + '" value="' + esc(s['frameFill' + f[0]]) + '"><span class="note">%</span></div>'; }).join('')) +
          stRow('選んだ区域の外の覆いの濃さ', '区域を選んだとき、区域の外側を白く(ダーク・航空写真では暗く)覆う濃さです。0%にすると覆いません。ダーク・航空写真では、ここで選んだ濃さより少し薄くなります。「設定を保存」でその場で変わります。', sel('veilOpacity', [['0', '0%(覆わない)'], ['10', '10%'], ['20', '20%'], ['30', '30%'], ['40', '40%'], ['50', '50%'], ['60', '60%(標準)'], ['70', '70%'], ['80', '80%'], ['90', '90%']]))],
        ['rec', '訪問の記録', '',
          stRow('訪問状況の選択肢', '建物の詳細・地図の丸をタップしたときの切り替え・地図の丸の色・右下の凡例・進捗表示など、アプリ全体の「訪問状況」に反映されます。上から順に表示・切り替わります。「訪問した扱い」と「完了扱い」で、進み具合の数え方が変わります。「未訪問」は消せません。', '<div id="vsBox"></div><div class="row"><button type="button" class="btn small" data-act="ad:vsAdd">選択肢を追加</button><button type="button" class="btn small" data-act="ad:vsReset">標準に戻す</button></div>') +
          stRow('訪問状況の保存方法', 'すぐに保存: 訪問状況を変えた瞬間に保存します。(おすすめ)<br>まとめて保存: 詳細ウィンドウの「保存」ボタンを押すまで保存しません。', stSeg('statusSaveMode', [['inline', 'すぐに保存'], ['manual', 'まとめて保存']])) +
          stRow('デフォルトの入力スタイル', '建物の詳細で、訪問状況を選ぶ形です。各端末の「表示設定」で、端末ごとに変えることもできます。', stSeg('inputTheme', [['3', 'ボタン一覧'], ['2', 'ボタン'], ['1', 'プルダウン']])) +
          stSw('showRejectMemo', '拒否のメモを全員に表示', 'オフのときは、「拒否」の部屋のメモは' + esc(RN('admin')) + 'だけが見られます。オンにすると、' + esc(RN('editor')) + '・' + esc(RN('maintainer')) + 'にも表示します(編集は' + esc(RN('admin')) + 'だけです)。' + esc(RN('editorPlus')) + 'は、使用中の区域ではこの設定に関係なく見られ、編集もできます。') +
          stSw('showCautionMemo', '注意のメモを全員に表示', 'オフのときは、「注意」の部屋のメモは' + esc(RN('admin')) + 'だけが見られます。オンにすると、' + esc(RN('editor')) + '・' + esc(RN('maintainer')) + 'にも表示します(編集は' + esc(RN('admin')) + 'だけです)。' + esc(RN('editorPlus')) + 'は、使用中の区域ではこの設定に関係なく見られ、編集もできます。')],
        ['prog', '進み具合の見せ方', '',
          stRow('マップ上で進捗を表示', 'ピン(シンプル): 未訪問・途中・完了でピンを色分けします。<br>サークル: 輪の色が部屋の状況の割合、中央の数字が残りの部屋の数です。<br>オフ: 色分けしません。', stSeg('mapProgressMode', [['simple', 'ピン(シンプル)'], ['circle', 'サークル'], ['off', 'オフ']])) +
          stRow('ピンの色の決まり', '建物ごとに、各部屋の訪問状況から色を決めます。色は上の「訪問状況の選択肢」の色です。完了: 完了扱いの部屋が下の割合以上(いちばん多い完了扱いの状況の色)／途中: 訪問した部屋がある(いちばん多い状況の色)／未訪問: それ以外(未訪問の色)。', '<div class="row"><label for="st-pinDoneThreshold">完了にする割合　</label>' + sel('pinDoneThreshold', [['100', '全部屋(100%)'], ['90', '90%以上'], ['80', '80%以上'], ['70', '70%以上'], ['60', '60%以上'], ['50', '50%以上']]) + '</div>' +
          stSw('pinRejectCautionDone', '「注意」「拒否」の部屋を完了扱いにする', 'オンなら、注意・拒否の部屋は訪問していなくても完了扱いです。')) +
          stSw('pinShadowEnabled', 'ピンの影', '地図のピンに影をつけます。オフにすると、地図の拡大・縮小が軽くなります。') +
          stRow('区域メニューの進捗表示', '', stSeg('areaProgressView', [['graph', 'グラフ'], ['chips', '文字']]))],
        ['ops', '運用と管理', '',
          stRow('権限の表示名', 'アカウントの権限の名前です。メニュー・アカウントの一覧・履歴などに出ます(権限でできることは変わりません)。空にすると元の名前に戻ります。12文字まで。',
          [['roleNameAdmin', '区域係', 'すべての操作'], ['roleNameMaintainer', '編集者', '奉仕者の権限+建物・部屋の編集'], ['roleNameEditorPlus', '奉仕者α', '奉仕者の権限+使用中の区域の拒否・注意のメモをいつも見られて、印とメモを編集できる'], ['roleNameEditor', '奉仕者', '担当で使用中の区域の訪問記録']].map(function (x) {
            return '<div class="row" style="margin-top:6px"><input id="st-' + x[0] + '" maxlength="12" style="width:9em" placeholder="' + x[1] + '" value="' + esc(s[x[0]] || x[1]) + '"><span class="note" style="margin:0">' + x[2] + '</span></div>'; }).join('')) +
          tx('autoEndMonths') +
          tx('fiscalStartMonth') +
          stSw('analysisEnabled', '分析機能', '管理メニューに「分析」タブを表示します。オフにすると、タブが消えます(訪問の記録はオフの間も残るので、あとでオンにすると、その間の分も分析できます)。') +
          tx('logDocId') +
          tx('downloadFolderId')]
      ];
      var h = '<div class="card"><h3>動作設定</h3><div class="note">ここでの設定は、全員の画面に反映されます。変えたら「設定を保存」を押します。</div><div class="stidx">' + G.map(function (g) { return '<button type="button" class="btn secondary small" data-act="ad:stGo" data-v="' + g[0] + '">' + g[1] + '</button>'; }).join('') + '</div></div>' +
        G.map(function (g) { return '<div class="card stgrp" id="stg-' + g[0] + '"><h3>' + g[1] + '</h3>' + (g[2] ? '<div class="note">' + g[2] + '</div>' : '') + g[3] + '</div>'; }).join('') +
        '<div class="note">ログインを必須にする設定は、このアプリでは常にオンです。電波が弱いときの一時保存と自動送信も、常にオンです。</div><div class="stsave"><button class="btn primary block" data-act="ad:saveSettings">設定を保存</button></div>';
      body(h); vsDraw(); ctDraw();
    }, fail);
  }
  var styleWas = 'circle';
  function saveSettingsNow() {
    vsSync(); ctSync();
    var cl = ctList(), cDirty = JSON.stringify(cl) !== CT0;
    if (cDirty) {
      if (cl.some(function (c) { return !c.name; })) { toast('分類名が空の行があります。名前を入れるか、その行を削除してください。', 5000); return; }
      var rn = cl.filter(function (c) { return c.old && c.old !== c.name; }).map(function (c) { return '「' + c.old + '」→「' + c.name + '」'; }), keptOld = cl.map(function (c) { return c.old; }), del = JSON.parse(CT0).filter(function (c) { return keptOld.indexOf(c.old) < 0; }).map(function (c) { return '「' + c.old + '」'; });
      if ((rn.length || del.length) && !window.confirm((rn.length ? '分類名を変えます: ' + rn.join('、') + '\nその分類の区域の区分も、まとめて書き換えます。\n' : '') + (del.length ? '分類を削除します: ' + del.join('、') + '\n' : '') + 'よろしいですか?')) return;
    }
    var vals = {}, ids = ['appTitle', 'mapTileSource', 'mapTileUrl', 'mapTileAttribution', 'mapLat', 'mapLng', 'mapZoom', 'autoEndMonths', 'fiscalStartMonth', 'logDocId', 'downloadFolderId', 'pinDoneThreshold', 'autoRefreshIntervalSec', 'veilOpacity', 'roleNameAdmin', 'roleNameMaintainer', 'roleNameEditorPlus', 'roleNameEditor', 'frameColorUse', 'frameFillUse', 'aptHatchColor', 'aptFrameColor', 'aptNote'];
    ids.forEach(function (k) { vals[k] = val('st-' + k); });
    vals.logoImage = ST.logoImage || '';
    ['logoMode', 'mapInitMode', 'inputTheme', 'areaProgressView', 'mapBuildingStyle', 'mapProgressMode', 'statusSaveMode'].forEach(function (k) { vals[k] = String(ST[k]); });
    ['showOtherBuildings', 'showAllBuildings', 'hideBaseBuildings', 'pinRejectCautionDone', 'autoRefreshEnabled', 'onboardingHelpEnabled', 'showRejectMemo', 'showCautionMemo', 'mapRotationEnabled', 'menuTitleEnabled', 'pinShadowEnabled', 'analysisEnabled'].forEach(function (k) { var e = document.getElementById('sw-' + k); vals[k] = e && e.checked ? 'true' : 'false'; });
    vals.visitStatusList = JSON.stringify(VS.map(function (x) { return { id: x.id, label: x.label, visited: !!x.visited, done: !!x.done, color: x.color }; }));
    toast('保存しました。');
    api('saveSettings', { values: vals }).then(function () {
      var gs = SADO.S && SADO.S.settings; if (gs) { gs.veilOpacity = Number(vals.veilOpacity); gs.aptHatchColor = vals.aptHatchColor; gs.aptFrameColor = vals.aptFrameColor; gs.aptNote = String(vals.aptNote || '').trim(); if (SADO.S.cur && SADO.drawBuildings) SADO.drawBuildings(false); ['roleNameAdmin', 'roleNameMaintainer', 'roleNameEditorPlus', 'roleNameEditor'].forEach(function (k) { gs[k] = String(vals[k] || '').trim(); }); if (SADO.applySettingsNow) SADO.applySettingsNow(); } // 区域の外の覆いの濃さ・権限の表示名は、その場で変える
      if (!cDirty) { var sty = vals.mapBuildingStyle + vals.showOtherBuildings + vals.showAllBuildings + vals.hideBaseBuildings; if (sty !== styleWas) { styleWas = sty; return SADO.refreshBootstrap(); } return; } // 建物の表示を変えたら、地図にすぐ出す
      styleWas = vals.mapBuildingStyle + vals.showOtherBuildings + vals.showAllBuildings + vals.hideBaseBuildings; return api('saveCategories', { list: cl }).then(function (r) {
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
    if (!tot) { body(h + '<div class="card"><div class="note">この条件の訪問の記録は、まだありません。</div></div>' + anNext(r) + anSkip(v)); return; }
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
      body(h + anNext(r) + anSkip(v)); return;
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
    body(h + anNext(r) + anSkip(v));
  }
  function anNext(r) {
    return '<div class="card"><h3>次に訪問する区域の目安</h3><div class="note">「おすすめ度」は、まだ終わっていない部屋の割合と、前回完了からの日数をもとにした点数です(高いほど優先)。「再訪候補」は、留守などで再訪すると会えそうな部屋の数です(拒否の部屋は除く)。</div><table class="t"><tr><th>区域</th><th>おすすめ度</th><th>進み具合</th><th>残り</th><th>再訪候補</th><th>拒否/注意</th><th>前回完了</th></tr>' +
        r.map(function (a) { return '<tr><td>' + esc(a.areaName) + (a.inUse ? '<span class="badge use">使用中</span>' : '') + '</td><td><b>' + a.score + '</b></td><td><div class="bar"><i style="width:' + Math.round(a.rate * 100) + '%"></i></div>' + Math.round(a.rate * 100) + '% (' + a.done + '/' + a.total + ')</td><td>' + a.remaining + '</td><td>' + a.revisit + '</td><td>' + a.reject + '/' + a.caution + '</td><td>' + esc(a.lastDoneDate || '—') + (a.daysSince != null ? '<div class="note">' + a.daysSince + '日前</div>' : '') + '</td></tr>'; }).join('') + '</table></div>';
  }

  // 分析に数えない区域(練習用など)。大きな区域を選ぶと、中の小さな区域も数えない
  function anSkip(v) {
    if (!v.skip) return ''; // 前の版のGASのとき
    var on = {}; v.skip.forEach(function (x) { on[x.areaId] = 1; });
    var l = SADO.S.areas.filter(function (a) { return !on[a.areaId] && !(a.parentId && on[a.parentId]); }).sort(function (x, y) { return (y.isParent ? 1 : 0) - (x.isParent ? 1 : 0) || String(x.areaName).localeCompare(String(y.areaName), 'ja', { numeric: true }); });
    return '<div class="card" id="anSkipCard"><h3>分析に数えない区域</h3><div class="note">練習用の区域などを、上のすべての数字と「次に訪問する区域の目安」から外せます。大きな区域を選ぶと、その中の小さな区域も外れます。記録は消えないので、「戻す」を押せば、また数えます。</div>' +
      (v.skip.length ? v.skip.map(function (x) { return '<div class="row"><b style="flex:1;min-width:0">' + esc(x.areaName) + '</b><button class="btn small" data-act="ad:anSkipOff" data-v="' + esc(x.areaId) + '">戻す</button></div>'; }).join('') : '<div class="note">今はありません(すべての区域を数えています)。</div>') +
      '<div class="row"><select id="anSkipSel" style="flex:1;min-width:0"><option value="">区域を選ぶ…</option>' + l.map(function (a) { return '<option value="' + esc(a.areaId) + '">' + esc(a.areaName) + (a.isParent ? '(大きな区域)' : '') + '</option>'; }).join('') + '</select><button class="btn small primary" data-act="ad:anSkipOn">外す</button></div></div>';
  }

  // ---------- 利用ガイド(中身は guide.js。画面下の「設定」→「利用ガイド」と同じもの) ----------
  function loadGuide() {
    var my = C.seq; busy(true);
    SADO.loadGuideJs().then(function () { if (my !== C.seq) return; busy(false); body(SADO.guideHtml(SADO.guideInfo())); }, function (e) { busy(false); body('<div class="card"><div class="note">' + esc(e.message) + '</div></div>'); });
  }

  // ---------- 取込・書出 ----------
  // 3つのまとまり: ①QGISから取り込む(建物 → アパート情報 → 道路) ②QGISに書き出す ③そのほか(たまに使うもの。ふだんは閉じておく)
  function loadIO() {
    var GJ = '.geojson,.json,application/geo+json,application/json';
    var sec = function (no, name, info, inp, act, msg, more) { return '<div style="border-top:1px solid var(--border);margin-top:12px;padding-top:12px"><b>' + no + '. ' + name + '</b>' + info + '<div class="row"><input type="file" accept="' + GJ + '" id="' + inp + '" aria-label="' + name + 'のファイル"><button class="btn small primary" data-act="ad:' + act + '">ファイルを調べる</button></div><div class="note" id="' + msg + '" style="white-space:pre-line"></div><details><summary>くわしい説明</summary><div class="note">' + more + '</div></details></div>'; };
    var fold = function (name, html) { return '<details style="border-top:1px solid var(--border);padding:10px 0"><summary>' + name + '</summary>' + html + '</details>'; };
    body('<div class="card" id="ioIn"><h3>QGISから取り込む</h3><div class="note">QGISのレイヤを、GeoJSON(座標参照系 EPSG:4326、すべての項目)で書き出したファイルを、そのまま選びます。<b>上から順に</b>取り込んでください。「ファイルを調べる」で内容を確かめてから、取り込みます。何度でも取り込み直せます。<br><b>アプリの枠・建物・部屋・道路は、ファイルの内容に置き換わります。</b>ファイルにないものは消え(区域は残ります)、訪問の記録と、アプリで付けた拒否・注意は残ります。アプリで足した・直したものを残したいときは、先に「QGISに書き出す」で書き出して、QGISに入れてください。ファイルが大きいので、パソコンの新しい Chrome か Edge で行います。</div>' +
      sec(1, '区域の枠レイヤ(子区域・親区域)', '<div class="note" id="frInInfo">今の状態を確認中…</div>', 'imp-frame', 'importFrame', 'impFrameMsg', '区域の境界線のレイヤです。<b>子区域と親区域を、1つずつ</b>取り込みます(どちらのファイルかは自動で見分けます。両方あるときは、親区域を先に)。<b>区域のID</b>(boundary_detail_uuid・boundary_uuid)で照らし合わせ、枠と区域名をQGISにそろえます。アプリにない区域は、新しく足します。ファイルにない区域は、そのまま残します。枠が変わって別の枠に入った建物は、自動でその区域に移ります。<b>枠を変えていないときは、取り込まなくてかまいません。</b>') +
      sec(2, '建物レイヤ', '<div class="note" id="shpInfo">今の状態を確認中…</div>', 'imp-shape', 'importShape', 'impShapeMsg', 'uuid2 を目印に、アプリの建物と照らし合わせます。<br>・<b>color_type が 1〜6</b>: 記録する建物。アプリになければ自動で追加します。<b>3(アパート区域)</b>はアパート区域に入れます(まだどこにも入っていない建物は「未割り当て」へ)。<b>6(アパート・ビル)と、そのほか</b>は、枠を見て国仲・遠方の区域に入れます。<br>・<b>それ以外(未記入・0)</b>: 納屋などの記録しない建物。形だけを薄い灰色で表示します。<br>名前・メモ・形・拒否/注意は、QGISの内容になります。QGISで「それ以外」に変えた建物は、灰色に変わります。「分析に数えない区域」(練習用)で足した建物は、消さずに残します。形は公開されず、データベースとは別のスプレッドシートに入ります。') +
      sec(3, 'アパート情報レイヤ', '<div class="note" data-org="room" data-im="1">今の状態を確認中…</div>', 'imp-apt', 'importApt', 'impAptMsg', '部屋の表です(room_nm・建物uuid2・apartment_uuid などの項目)。<b>建物uuid2</b> で建物に、<b>apartment_uuid</b> で部屋につなぎ、部屋名・テナント・拒否/注意をQGISにそろえます。つながる建物がアプリにない部屋は入らないので、先に建物レイヤを取り込みます。') +
      sec(4, '道路レイヤ', '<div class="note" id="roadInfo">今の状態を確認中…</div>', 'imp-road', 'importRoad', 'impRoadMsg', '<b>全部の道路</b>を、元データとして保管します。<b>地図に出すのは</b>、項目 highway が <b>path・1(追加道路・細)・2(追加道路・中)</b> の道路だけで、建物の表示が「建物の形」のときに出ます。') + '</div>' +
      '<div class="card" id="ioOut"><h3>QGISに書き出す</h3><div class="note">取り込んだ元のファイルに、アプリでの変更を書き込んで返します。全部の行と全部の項目が、元と同じ並びで入るので、元のレイヤと置き換えられます。<br><b>取り込んだあとにQGISでも編集したとき</b>は、先に最新のレイヤを取り込み直してから書き出してください。「分析に数えない区域」(練習用)で足したものは入りません。</div>' +
      ['kid', 'par', 'building', 'room', 'road'].map(function (k) { return '<div class="row"><button class="btn small primary" data-act="ad:fullOut" data-v="' + k + '" disabled style="min-width:11em">' + ORG_NM[k] + '</button><span class="note" style="margin:0;flex:1;min-width:180px" data-org="' + k + '">今の状態を確認中…</span></div>'; }).join('') + '<div class="note" id="fullOutMsg" style="white-space:pre-line"></div>' +
      '</div>' +
      '<div class="card" id="ioEtc"><h3>そのほか</h3><div class="note">たまに使う道具です。押すと開きます。</div>' +
      fold('形のない建物を探す', '<div class="note">形がなく、丸・ピンのままの建物を探します。同じ場所にQGISの建物があれば、<b>名前・部屋・訪問の記録はそのまま</b>で、QGISの建物(uuid2)に結び付けられます。いらない建物は、まとめて削除済みにできます。</div><div class="row"><button class="btn small primary" data-act="ad:shapeless">形のない建物を探す</button></div><div id="shapelessBox"></div>') +
      fold('変わった建物だけを書き出す', '<div class="note">最新の建物レイヤのファイルを選ぶと、アプリで変えた名前・メモ・拒否/注意・形と、新しく描いた建物を書き込んで返します。QGISとアプリの両方で変えた建物は、QGIS側の値を残して一覧で出します。</div><div class="row"><input type="file" accept="' + GJ + '" id="exp-layer" aria-label="最新の建物レイヤのファイル"></div><div class="row"><button class="btn small primary" data-act="ad:layerOut" data-v="diff">変わった建物だけ</button><button class="btn small" data-act="ad:layerOut" data-v="all">全部の建物</button></div><div class="note" id="expLayerMsg" style="white-space:pre-line"></div>') +
      fold('変わった道路だけを書き出す', '<div class="note">最新の道路レイヤのファイルを選ぶと、アプリで描いた・直した・消した道路を書き込んで返します。QGISとアプリの両方で変えた道路は、QGIS側を残して一覧で出します。</div><div class="row"><input type="file" accept="' + GJ + '" id="exp-road" aria-label="最新の道路レイヤのファイル"></div><div class="row"><button class="btn small primary" data-act="ad:roadOut" data-v="diff">変わった道路だけ</button><button class="btn small" data-act="ad:roadOut" data-v="all">全部の道路</button></div><div class="note" id="expRoadMsg" style="white-space:pre-line"></div>') +
      fold('区域の枠を、選んだファイルに書き込む・全部書き出す', '<div class="note" id="frOutInfo"></div><div class="note">最新の子区域か親区域のレイヤのファイルを選ぶと、アプリで直した枠・変えた区域名・足した区域だけを書き込んで返します。QGISとアプリの両方で変えた枠は、QGIS側を残して一覧で出します。</div><div class="row"><input type="file" accept="' + GJ + '" id="exp-area" aria-label="QGISの区域レイヤのファイル"><button class="btn small primary" data-act="ad:frameFile">選んだファイルに書き込む</button></div><div class="note">ファイルを選ばずに、今のアプリの枠を全部、新しいファイルにすることもできます(項目は、区域名・ID・親区域・区分・アプリで直したかどうか だけ)。</div><div class="row"><button class="btn small" data-act="ad:frameOut" data-v="kid">子区域の枠</button><button class="btn small" data-act="ad:frameOut" data-v="par">親区域の枠</button><button class="btn small" data-act="ad:frameOut" data-v="apt">アパート区域の枠</button></div><div class="note" id="frOutMsg" style="white-space:pre-line"></div>') +
      fold('CSV(表)で書き出す', '<div class="note">Excel などで見るための表です。建物は「uuid2・建物名・メモ」、部屋は「部屋ID・uuid2・部屋名・階・テナント・印・訪問状況・メモ」です。</div><div class="row"><button class="btn small" data-act="ad:export" data-v="buildings">建物のCSV</button><button class="btn small" data-act="ad:export" data-v="rooms">部屋のCSV</button></div>') + '</div>');
    shapeInfo(); roadInfo(); origInfo(); frInfo();
  }
  // ---------- 建物の形の取り込み ----------
  function shapeInfo(r) {
    var show = function (r) { var e = document.getElementById('shpInfo'); if (!e) return; e.innerHTML = r.set ? '今入っている形: 記録する建物 <b>' + Number(r.count).toLocaleString() + '件</b>' + (r.gray ? '、記録しない建物 ' + Number(r.gray).toLocaleString() + '件' : '') + '(' + esc(r.at) + ' ' + esc(r.by) + ')　地図の表示: ' + (r.style === 'shape' ? '建物の形' : '丸(「動作設定」→「建物の表示」で切り替え)') + (r.url ? '　<a href="' + esc(r.url) + '" target="_blank" rel="noopener">形のファイルを開く</a>' : '') : 'まだ取り込んでいません。'; };
    if (r) { show(r); return; } api('getShapeInfo').then(show, function (e) { var x = document.getElementById('shpInfo'); if (x) x.textContent = /不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message; });
  }
  // 500m四方のマスの名前(サーバーの shpKey_ と同じ)
  function shpKey(la, ln) { return 'm' + Math.floor(la / 0.005 + 1e-9) + '_' + Math.floor(ln / 0.00625 + 1e-9); }
  var REC_CT = { '1': 1, '2': 1, '3': 1, '4': 1, '5': 1, '6': 1 }, CT_NM = { '': '未記入', '0': '0(施設など)', '1': '1 住宅・店', '2': '2 拒否', '3': '3 アパート区域', '4': '4 注意', '5': '5 要確認', '6': '6 アパート・ビル' };
  function tx(v) { return v === null || v === undefined ? '' : String(v).trim(); }
  function num(v) { return Number(v).toLocaleString(); }
  // GeoJSON を読む。d: { 建物ID: 形の文字 }、pt: { 建物ID: 中の1点 }、pr: { 建物ID: [名前, メモ, color_type] }
  function readShapes(g) {
    var out = {}, pt = {}, pr = {}, st = { n: 0, noId: 0, empty: 0, dup: 0, ct: false, by: {} }; if (!g || !Array.isArray(g.features)) throw new Error('GeoJSONの建物データではありません。');
    g.features.forEach(function (f) {
      st.n++; var p = f.properties || {}, id = tx(p.uuid2 || p.buildingId), gm = f.geometry; if (!id || /\s/.test(id)) { st.noId++; return; }
      if (p.color_type !== undefined) st.ct = true; var ct = tx(p.color_type); pr[id] = [tx(p.name), tx(p.memo), ct];
      var polys = !gm ? [] : gm.type === 'Polygon' ? [gm.coordinates] : gm.type === 'MultiPolygon' ? gm.coordinates : [];
      polys = polys.filter(function (pl) { return pl && pl[0] && pl[0].length >= 4; }).map(function (pl) { return pl.map(function (r) { var q = r.map(function (c) { return [Number(c[1]), Number(c[0])]; }), z = q[q.length - 1]; if (q.length > 1 && q[0][0] === z[0] && q[0][1] === z[1]) q.pop(); return q; }).filter(function (r) { return r.length >= 3; }); }).filter(function (pl) { return pl.length; });
      if (!polys.length) { st.empty++; return; }
      var a = polys[0][0][0]; if (!(a[0] > 20 && a[0] < 50 && a[1] > 120 && a[1] < 155)) throw new Error('座標が緯度・経度ではありません。QGISの書き出しで、座標参照系(CRS)を EPSG:4326 にしてください。');
      if (out[id]) st.dup++; out[id] = SADO.shpEnc(polys); pt[id] = SADO.innerPt(polys[0][0]); st.by[ct] = (st.by[ct] || 0) + 1;
    });
    if (st.noId === st.n) throw new Error('項目 uuid2 がありません。QGISの書き出しで、項目 uuid2 にチェックを入れてください。');
    return { d: out, pt: pt, pr: pr, st: st };
  }
  SADO.readShapes = readShapes;
  // 位置から、その場所の小さな区域を探す道具(アパートの区域・大きな区域は除く)
  function areaFinder() {
    var l = []; SADO.frameFeatures().forEach(function (f) { var a = SADO.areaById(f.areaId); if (!a || a.isParent || SADO.isAptName(SADO.catName(a))) return; var b = [90, 180, -90, -180]; SADO.geoPolys(f.geometry).forEach(function (p) { (p[0] || []).forEach(function (c) { b[0] = Math.min(b[0], c[1]); b[1] = Math.min(b[1], c[0]); b[2] = Math.max(b[2], c[1]); b[3] = Math.max(b[3], c[0]); }); }); l.push({ id: f.areaId, b: b, g: f.geometry }); });
    return { n: l.length, find: function (p) { for (var i = 0; i < l.length; i++) { var b = l[i].b; if (p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3] && SADO.inGeo(l[i].g, p[0], p[1])) return l[i].id; } return ''; } };
  }
  function pickFile(inp, msg, then) {
    var f = document.getElementById(inp).files[0]; msg = document.getElementById(msg); if (!f) { toast('GeoJSONファイルを選んでください。'); return; }
    msg.textContent = ''; busy(true, 'ファイルを調べています…');
    var bad = function (e) { busy(false); msg.textContent = (e && e.message) || String(e); if (/不明な操作/.test(msg.textContent)) msg.textContent = 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。'; };
    var rd = new FileReader(); rd.onerror = function () { bad(new Error('ファイルを読めませんでした。')); };
    rd.onload = function () { setTimeout(function () { try { var g; try { g = JSON.parse(String(rd.result)); } catch (e) { throw new Error('ファイルの中身が GeoJSON ではありません。'); } then(g, msg, bad, f); } catch (e) { bad(e); } }, 50); };
    rd.readAsText(f, 'utf-8');
  }
  // アプリの印から決まる color_type(拒否=2・注意=4)。部屋が2つ以上の建物は、レイヤの値のまま
  function wantCt(mark, base) { return mark === 'reject' ? '2' : mark === 'caution' ? '4' : mark === '*' ? base : base === '2' || base === '4' ? '1' : base; }
  // 灰色の建物を、アプリで「記録する建物」にしたとき、レイヤに書く color_type(取り込み時の控えの color_type は '+')
  function recCt(r) { return r[6] === 'reject' ? 2 : r[6] === 'caution' ? 4 : r[11] ? 3 : r[10] > 1 ? 6 : 1; }
  function doImportShape() {
    pickFile('imp-shape', 'impShapeMsg', function (g, msg, bad, file) {
      var x = readShapes(g), nAll = g.features.length, mkOf = function (c) { return c === '2' ? 'reject' : c === '4' ? 'caution' : ''; }; g = null; busy(true, 'アプリの建物と照らし合わせています…');
      Promise.all([api('getLayerState'), api('getOrigInfo')]).then(function (ro) { try {
        var rows = ro[0].rows, first = !ro[1].building, fd = x.st.ct ? areaFinder() : null; if (fd && !fd.n) throw new Error('区域の枠をまだ読み込めていません。地図を一度表示してから、もう一度お試しください。');
        var tiles = {}, rec = 0, gray = 0, uu = 0, hit = 0, miss = 0, prac = 0, have = {}, adds = [], noArea = [], upd = [], toGray = [], turned = [], gone = [], base = [], oldBase = [], back = [], nm = [], mm = 0, mk = 0, keepMk = 0, lost = { add: [], shape: [], name: [], pro: [], del: [], gray: [], area: [] }, offG = [], al = !!ro[0].al, ct3 = 0, pool = [], toK = [], stay = [], POOL = '$pool'; // POOL: 「未割り当て」の区域(保存を始めるときに用意する) // uu・hit: 全島分のファイルかどうかを見分ける(はじめは uuid2 の形のIDの建物、2回目からは前に取り込んだ建物が、どれだけ入っているか)
        var put = function (la, ln, id, gr) { var k = shpKey(la, ln), n0 = gr && x.pr[id][0] ? '#' + encodeURIComponent(x.pr[id][0].slice(0, 40)) : ''; (tiles[k] = tiles[k] || []).push([id, x.d[id] + n0]); }, asGray = function (id) { gray++; put(x.pt[id][0], x.pt[id][1], id, 1); }; // 記録しない建物は、名前も形の後ろに付ける(#名前)
        rows.forEach(function (b) {
          var id = b[0], e = x.d[id], p = x.pr[id], on = !!b[3], B = b[7]; have[id] = 1; if (on && !b[13] && (first ? /^[0-9a-f]{8}-/.test(id) : B)) { uu++; if (p) hit++; }
          if (!p) { if (on && b[13]) prac++; else if (on) { gone.push(b); if (B) oldBase.push([id].concat(B)); } else if (b[15] === 2 && !b[13]) offG.push(id); return; } // 練習用の区域で足した建物は、そのまま残す
          if (x.st.ct && !REC_CT[p[2]]) { if (e) asGray(id); if (on) { toGray.push(id); (B && B[2] !== '+' ? turned : lost.pro).push(id); } else { if (b[15] !== 1) toGray.push(id); if (b[16]) lost.del.push(id); } return; } // QGISでは記録しない建物: 灰色にする
          if (!x.st.ct && !on) { if (e) asGray(id); return; }
          var u = {}, ch = false, la = b[1], ln = b[2], ar = SADO.areaById(b[14]);
          var c3 = x.st.ct && p[2] === '3', isA = !!(ar && !ar.isParent && b[11]), nrm = x.st.ct && p[2] === '6'; // color_type 3 はアパート区域、6 は国仲・遠方の区域に入れる(1・2・4・5 は、今の区域のまま。アプリで移した建物も動かさない)
          var mvd = on && al && B && p[2] === B[2]; // mvd: 区域がちがえば、アプリで移したもの
          if (c3) ct3++; if (c3 && !isA) { u.a = POOL; ch = true; pool.push(id); if (mvd) lost.area.push(id); } else if (nrm && isA) { var ka = fd.find(x.pt[id]); if (ka) { u.a = ka; ch = true; toK.push(id); if (mvd) lost.area.push(id); } else stay.push(id); }
          if (!on) { if (!e) return; if (!u.a && (!ar || ar.isParent)) { var a = fd.find(x.pt[id]); if (!a) { asGray(id); noArea.push(id); if (b[15] !== 1) toGray.push(id); return; } u.a = a; } u.on = 1; ch = true; back.push(id); if (b[16]) lost.del.push(id); else if (b[15] === 2) lost.gray.push(id); }
          if (e && (la === '' || ln === '' || edgeM([la, ln], SADO.shpDec(e)) > 0)) { la = u.la = x.pt[id][0]; ln = u.ln = x.pt[id][1]; ch = true; } // 点が形の外にある(QGISで動かした)ときは、形の中に移す
          if (x.st.ct) {
            var A = [tx(b[4]), tx(b[5])]; if (p[0] !== A[0]) { u.n = p[0]; ch = true; nm.push([p[0], A[0]]); if (B && A[0] !== B[0] && p[0] === B[0]) lost.name.push('「' + A[0] + '」→「' + (p[0] || '空') + '」'); } if (p[1] !== A[1]) { u.m = p[1]; ch = true; mm++; }
            if (b[6] !== '*' || !on) { var F = mkOf(p[2]), M = on ? b[6] : '', Bm = B && B[2] !== '+' ? mkOf(B[2]) : null; if (M !== F) { if (on && (Bm !== null ? M !== Bm && F === Bm : M && !F)) keepMk++; else { u.k = F; ch = true; if (on) mk++; } } } // 拒否・注意: アプリで付けた・外したものは、訪問の記録と同じように残す
            base.push([id].concat(p));
          } else if (B) base.push([id].concat(B));
          if (b[8]) { ch = true; if (e && !sameShape(SADO.shpDec(b[8]), SADO.shpDec(e))) lost.shape.push(id); } if (ch) upd.push([id, u]);
          if (!e) { miss++; return; } rec++; put(la, ln, id);
        });
        Object.keys(x.d).forEach(function (id) {
          if (have[id]) return; var p = x.pr[id], q = x.pt[id], ok = x.st.ct && REC_CT[p[2]], a = !ok ? '' : p[2] === '3' ? POOL : fd.find(q); if (!ok || !a) { asGray(id); if (ok) noArea.push(id); return; }
          if (a === POOL) { ct3++; pool.push(id); } rec++; put(q[0], q[1], id); adds.push({ id: id, areaId: a, name: p[0], lat: q[0], lng: q[1], mark: mkOf(p[2]) }); base.push([id].concat(p)); if (p[1]) upd.push([id, { m: p[1] }]);
        });
        busy(false); var full = x.st.ct && (!uu || hit >= uu * (first ? 0.95 : 0.8)), off = [], nmA = {}, usedN = 0; rows.forEach(function (b) { nmA[b[0]] = tx(b[4]); });
        if (full) gone.forEach(function (b) { off.push(b[0]); if (b[12]) usedN++; if (!b[7]) lost.add.push(b[0]); }), off = off.concat(offG); else base = base.concat(oldBase); // 一部だけのファイルでは、ファイルにない建物を消さない
        var ls = function (l, n) { return l.slice(0, n || 15).map(function (t) { return '\n　・' + t; }).join('') + (l.length > (n || 15) ? '\n　…ほか ' + num(l.length - (n || 15)) + '件' : ''); }, wh = function (id) { var a = fd && fd.find(x.pt[id] || [0, 0]), ar = a && SADO.areaById(a), n = (x.pr[id] && x.pr[id][0]) || nmA[id]; return (ar ? ar.areaName : '区域の外') + (n ? ' ' + n : ''); }, lsI = function (ids) { return ls(ids.map(wh)); };
        var nl = lost.add.length + lost.shape.length + lost.name.length + lost.pro.length + lost.del.length + lost.gray.length + lost.area.length, sum = 'ファイルの建物: ' + num(x.st.n) + '件' + (x.st.ct ? '\n　' + Object.keys(x.st.by).sort().map(function (k) { return (CT_NM[k] || k) + ': ' + num(x.st.by[k]); }).join(' / ') : '\n(color_type の項目がないので、形だけを取り込みます)') +
          '\n\n記録する建物の形: ' + num(rec) + '件' + (x.st.ct ? '\n　うち、新しくアプリに追加: ' + num(adds.length) + '件' + lsI(adds.map(function (a) { return a.id; })) : '') + (back.length ? '\n　うち、アプリで削除済みだったので戻す: ' + num(back.length) + '件' + lsI(back) : '') + '\n記録しない建物の形(灰色): ' + num(gray) + '件' + (turned.length ? '\n　うち、記録する建物から灰色に変わる: ' + num(turned.length) + '件' + lsI(turned) : '') +
          (x.st.ct && (ct3 || toK.length + stay.length) ? '\n\nアパート区域の建物(color_type 3): ' + num(ct3) + '件' + (pool.length ? '\n　うち、まだどのアパート区域にも入っていないので「未割り当て」に入れる: ' + num(pool.length) + '件' + lsI(pool) : '') + (toK.length ? '\nアパート区域から、国仲・遠方の区域に移す(color_type 6): ' + num(toK.length) + '件' + lsI(toK) : '') + (stay.length ? '\n国仲・遠方の枠の外なので、アパート区域のままにする(color_type 6): ' + num(stay.length) + '件' + lsI(stay) : '') : '') +
          (noArea.length ? '\n\nどの区域の枠にも入っていないので追加できない建物: ' + num(noArea.length) + '件(灰色で保存)' : '') + (nm.length + mm + mk ? '\n\nQGISの内容に変える: 名前 ' + num(nm.length) + ' / メモ ' + num(mm) + ' / 拒否・注意 ' + num(mk) + ls(nm.map(function (t) { return '「' + (t[1] || '空') + '」→「' + (t[0] || '空') + '」'; })) : '') + (keepMk ? '\nアプリで付けた・外した拒否/注意を残す: ' + num(keepMk) + '件' : '') +
          (off.length ? '\n\nファイルにないので、アプリから消す建物: ' + num(off.length) + '件' + (usedN ? '(うち、訪問の記録や印がある建物 ' + num(usedN) + '件)' : '') + ls(gone.map(function (b) { var ar = SADO.areaById(b[14]); return (ar ? ar.areaName : '') + ' ' + (tx(b[4]) || '名前なし') + (b[12] ? '(記録・印あり)' : ''); })) : '') + (prac ? '\n\n練習用の区域の建物 ' + num(prac) + '件は、そのまま残します。' : '') + (miss ? '\n\n形が空の建物: ' + num(miss) + '件(丸・ピンのまま)' : '') + (x.st.empty + x.st.noId ? '\n形が空・uuid2なし: ' + num(x.st.empty + x.st.noId) + '件' : '') + (x.st.dup ? '\nuuid2の重複: ' + num(x.st.dup) + '件(後のものを使用)' : '') +
          (nl ? '\n\n★ アプリで変えて、まだQGISに入っていないもの(取り込むと消えます)' + (lost.add.length ? '\n　足した建物: ' + num(lost.add.length) + '件' + ls(lost.add.map(function (i) { return nmA[i] || '名前なし'; })) : '') + (lost.pro.length ? '\n　灰色から記録する建物にした: ' + num(lost.pro.length) + '件' + lsI(lost.pro) : '') + (lost.gray.length ? '\n　灰色にした建物(記録する建物に戻ります): ' + num(lost.gray.length) + '件' + lsI(lost.gray) : '') + (lost.area.length ? '\n　アパート区域と国仲・遠方の間で移した建物(元に戻ります): ' + num(lost.area.length) + '件' + lsI(lost.area) : '') + (lost.del.length ? '\n　削除した建物(また出てきます): ' + num(lost.del.length) + '件' + lsI(lost.del) : '') + (lost.shape.length ? '\n　直した形: ' + num(lost.shape.length) + '件' + lsI(lost.shape) : '') + (lost.name.length ? '\n　変えた名前: ' + num(lost.name.length) + '件' + ls(lost.name) : '') : '') +
          '\n\n' + (full ? '全島分のファイルとして、アプリの建物をこのファイルの内容に置き換えます。訪問の記録は残ります。' : '一部の建物だけのファイルとして、ある分だけ取り込みます(ほかの建物は消しません。元データは入れ替えません)。');
        msg.textContent = sum; if (!rec && !gray) { msg.textContent += '\n\n取り込める建物がありません。'; return; }
        modal('建物レイヤを取り込みますか?', '<div class="note" style="white-space:pre-line;max-height:55vh;overflow:auto">' + esc(sum) + '</div>' + (nl ? LOST_NOTE : '') + '<div class="note">終わるまで、この画面を閉じないでください。</div>', '取り込む', function () { putShapes({ tiles: tiles, rec: rec, gray: gray, adds: adds, base: base, full: full, upd: upd, toGray: toGray, off: off, file: full ? file : null, all: nAll, pool: pool.length ? POOL : '', al: full && x.st.ct ? 1 : 0 }, sum, msg); }, 'primary');
      } catch (e) { bad(e); } }, bad);
    });
  }
  var LOST_NOTE = '<div class="note" style="color:var(--danger);font-weight:700">★ アプリで変えて、まだQGISに入っていないものがあります。残したいときは「キャンセル」を押し、先に「QGISに書き出す」で書き出して、QGISに入れてください。</div>';
  function putShapes(o, sum, msg) {
    var keys = Object.keys(o.tiles).sort(), jobs = [], cur = [], sz = 0, done = 0, all = o.rec + o.gray, added = 0, job = '', org = null, lb = [];
    keys.forEach(function (k) { var len = o.tiles[k].reduce(function (t, r) { return t + r[0].length + r[1].length + 8; }, 0); if (cur.length && (sz + len > 400000 || cur.length >= 120)) { jobs.push(cur); cur = []; sz = 0; } cur.push({ k: k, rows: o.tiles[k] }); sz += len; }); if (cur.length) jobs.push(cur);
    [['upd', o.upd], ['gray', o.toGray], ['off', o.off]].forEach(function (t) { for (var i = 0; i < t[1].length; i += 2500) { var q = {}; q[t[0]] = t[1].slice(i, i + 2500); lb.push(q); } });
    var each = function (n, step, f) { var i = 0; return (function next() { if (i >= n) return Promise.resolve(); var at = i; i += step; return f(at).then(next); })(); };
    (o.file ? stageOrig('building', o.file) : Promise.resolve(null)).then(function (q) { org = q; busy(true, '保存する場所を用意しています…'); return api('shapeBegin'); }).then(function (b) { job = b.job; if (!o.pool) return; busy(true, '「未割り当て」の区域を用意しています…'); return api('aptPool').then(function (r) { o.adds.forEach(function (t) { if (t.areaId === o.pool) t.areaId = r.areaId; }); o.upd.forEach(function (t) { if (t[1].a === o.pool) t[1].a = r.areaId; }); }); }).then(function () { return each(o.adds.length, 200, function (at) { busy(true, '建物を追加しています… ' + num(at) + ' / ' + num(o.adds.length) + '件'); return api('addLayerBuildings', { items: o.adds.slice(at, at + 200) }).then(function (r) { added += r.added; }); }); })
      .then(function () { return each(lb.length, 1, function (i) { busy(true, '建物の内容をそろえています… ' + (i + 1) + ' / ' + lb.length); return api('putLayerBuildings', lb[i]); }); })
      .then(function () { return each(jobs.length, 1, function (i) { busy(true, '形を保存しています… ' + Math.round(i / jobs.length * 100) + '%(' + num(done) + ' / ' + num(all) + '件)'); return api('shapePut', { job: job, tiles: jobs[i], full: o.full ? 1 : 0 }).then(function (r) { done += r.saved + r.kept; }); }); })
      .then(function () { return each(o.base.length, 6000, function (at) { busy(true, '仕上げています…(' + num(at) + ' / ' + num(o.base.length) + '件)'); return api('shapeBase', { job: job, at: at, rows: o.base.slice(at, at + 6000) }); }); })
      .then(function () { busy(true, '仕上げています…'); return api('shapeEnd', { job: job, count: o.rec, gray: o.gray, added: added, full: o.full ? 1 : 0, keys: o.full ? keys : [], al: o.al }); })
      .then(function (r) { return endOrig(org, o.all).then(function () { return r; }); })
      .then(function (r) { busy(false); C.ad = null; C.prog = null; msg.textContent = sum + '\n\n完了しました。' + (added ? '建物を ' + num(added) + '件追加しました。' : ''); shapeInfo(r); toast('建物レイヤを取り込みました。', 4000); return SADO.refreshBootstrap(); })
      .then(null, function (e) { busy(false); msg.textContent = sum + '\n\n途中で止まりました(' + num(done) + '件まで保存)。もう一度取り込めば、はじめからやり直せます。\n' + ((e && e.message) || e); });
  }
  // ---------- 建物レイヤに戻す ----------
  // アプリの値 A・取り込み時の値 B・今のレイヤの値 F を比べる。A が B と違えばアプリで変えた → F に書く。F も B と違えば両方で変えた → F を残して一覧に出す。アプリ側が空なら、レイヤの値は消さない
  // 2つの形が同じか(角の数が同じで、どの角も約4cm以内に相手の角がある。QGISで書き出し直すと、点の順番や最後の桁が変わることがあるため)
  function sameShape(a, b) {
    var fl = function (p) { return [].concat.apply([], [].concat.apply([], p)); }, x = fl(a), y = fl(b); if (x.length !== y.length) return false;
    return x.every(function (p) { return y.some(function (q) { return Math.abs(p[0] - q[0]) < 4e-7 && Math.abs(p[1] - q[1]) < 4e-7; }); });
  }
  function geoLL(g) { return SADO.geoPolys(g).map(function (p) { return p.map(function (r) { return r.slice(0, -1).map(function (c) { return [Number(c[1]), Number(c[0])]; }); }); }); }
  function llGeo(ps) { return { type: 'MultiPolygon', coordinates: ps.map(function (p) { return p.map(function (r) { var o = r.map(function (c) { return [Math.round(c[1] * 1e7) / 1e7, Math.round(c[0] * 1e7) / 1e7]; }); o.push(o[0].slice()); return o; }); }) }; }
  function mergeLayer(g, rows, al) { // al: color_type で区域を分ける取り込みを、もう行った(行う前は、区域のちがいを書き出さない)
    var fd = al ? areaFinder() : null;
    var by = {}, st = { name: 0, memo: 0, ct: 0, geom: 0, add: 0, pro: 0, n: 0, noBase: 0, bad: [], del: [], gray: 0, area: 0 }, hit = [], F = ['name', 'memo', 'color_type'], seen = {}, only = 0, gy = {}, dl = {}; rows.forEach(function (r) { if (r[3]) by[r[0]] = r; else if (r[15] === 2) gy[r[0]] = r; else if (r[16]) dl[r[0]] = 1; }); // gy: アプリで灰色にした建物、dl: アプリで削除した建物
    var p0 = (g.features[0] || {}).properties || {}; if (p0.uuid2 === undefined || F.some(function (k) { return p0[k] === undefined; })) throw new Error('建物レイヤの項目(uuid2・name・memo・color_type)がそろっていません。QGISの書き出しで、すべての項目にチェックを入れてください。');
    g.features = g.features.filter(function (f) { var u = tx((f.properties || {}).uuid2); if (!u || !dl[u]) return true; st.del.push((tx(f.properties.name) || '名前なし') + '(uuid2 ' + u + ')'); return false; });
    g.features.forEach(function (f) {
      var p = f.properties, r = by[tx(p.uuid2)], ch = false; if (!r) { if (gy[tx(p.uuid2)]) { seen[tx(p.uuid2)] = 1; if (REC_CT[tx(p.color_type)]) { p.color_type = 0; st.gray++; st.n++; hit.push(f); } } return; } seen[r[0]] = 1;
      if (r[8]) { var A = SADO.shpDec(r[8]), Fg = geoLL(f.geometry); if (!sameShape(A, Fg)) { if (r[9] && !sameShape(SADO.shpDec(r[9]), Fg)) st.bad.push('形: QGISでも形が変わっています(uuid2 ' + r[0] + ')'); else { f.geometry = llGeo(A); st.geom++; ch = true; } } }
      var B = r[7], up = !REC_CT[tx(p.color_type)] && (!B || B[2] === '+'); if (up) { p.color_type = recCt(r); st.pro++; ch = true; } // アプリで「記録する建物」にした建物
      if (!B) {
        [0, 1].forEach(function (i) { var a = tx(r[4 + i]), now = tx(p[F[i]]); if (a === '' || a === now) return; if (now !== '') { st.bad.push(['名前', 'メモ'][i] + ': QGIS「' + now + '」/ アプリ「' + a + '」(uuid2 ' + r[0] + ')'); return; } p[F[i]] = a; st[['name', 'memo'][i]]++; ch = true; });
        if (!up) st.noBase++; if (ch) { st.n++; hit.push(f); } return;
      }
      var my = 0; if (B[2] === '+') B = [B[0], B[1], tx(p.color_type)];
      F.forEach(function (k, i) {
        if (up && i === 2) return; var now = tx(p[k]), a = i < 2 ? tx(r[4 + i]) : wantCt(r[6], B[2]); if (a === '' || a === B[i] || a === now) return;
        if (now !== B[i]) { st.bad.push((['名前', 'メモ', 'color_type'])[i] + ': QGIS「' + (now || '空') + '」/ アプリ「' + a + '」(uuid2 ' + r[0] + ')'); return; }
        p[k] = i === 2 ? Number(a) : a; st[['name', 'memo', 'ct'][i]]++; ch = true; if (i === 2) my = 1;
      });
      var c1 = tx(p.color_type), to = !al || r[13] ? 0 : r[11] ? ((c1 === '6' || (my && c1 === '1')) && fd.find([r[1], r[2]]) ? 3 : 0) : c1 === '3' ? 6 : 0; if (to && (my || c1 === B[2])) { p.color_type = to; st.area++; ch = true; }
      if (ch) { st.n++; hit.push(f); }
    });
    // アプリで新しく描いた建物は、同じ項目を持つ新しい建物として足す(ID を uuid2 に入れるので、次に取り込んだとき同じ建物になる)
    rows.forEach(function (r) {
      if ((!r[3] && r[15] !== 2) || seen[r[0]] || r[13]) return; if (!r[8]) { if (r[3]) only++; return; }
      var q = {}; Object.keys(p0).forEach(function (k) { q[k] = null; }); q.uuid2 = r[0]; q.name = tx(r[4]) || null; q.memo = tx(r[5]) || null; q.color_type = r[3] ? recCt(r) : 0;
      var nf = { type: 'Feature', properties: q, geometry: llGeo(SADO.shpDec(r[8])) }; g.features.push(nf); hit.push(nf); st.add++;
    }); st.only = only; return { st: st, hit: hit };
  }
  SADO.mergeLayer = mergeLayer;
  function doLayerOut(mode) {
    pickFile('exp-layer', 'expLayerMsg', function (g, msg, bad, file) {
      if (!g || !Array.isArray(g.features) || !g.features.length) throw new Error('GeoJSONの建物データではありません。'); busy(true, 'アプリの建物と照らし合わせています…');
      api('getLayerState').then(function (r) { try {
        if (!r.rows.some(function (b) { return b[7]; })) throw new Error('先に「1. 建物レイヤ」を取り込んでください。(取り込んだときの値と比べて、アプリで変えたところを見つけます)');
        var m = mergeLayer(g, r.rows, r.al), st = m.st; busy(false);
        msg.textContent = 'アプリで変えた建物: ' + num(st.n) + '件(名前 ' + num(st.name) + ' / メモ ' + num(st.memo) + ' / 拒否・注意 ' + num(st.ct) + ' / 形 ' + num(st.geom) + ')\nアプリで新しく描いた建物: ' + num(st.add) + '件(新しい建物として足します)\nアプリで「記録する建物」にした建物: ' + num(st.pro) + '件(color_type を入れます)' + (st.bad.length ? '\n\nQGISとアプリの両方で変えたので、QGIS側を残した項目: ' + num(st.bad.length) + '件\n' + st.bad.slice(0, 30).map(function (t) { return '　・' + t; }).join('\n') : '') + (st.only ? '\n\nレイヤにない建物(形を描いていないので戻せません): ' + num(st.only) + '件' : '') + (st.noBase ? '\n取り込んだあとに増えた建物: ' + num(st.noBase) + '件(比べられないので、そのまま)' : '');
        if (mode === 'diff' && !m.hit.length) { msg.textContent += '\n\n戻す変更はありません。'; return; }
        var out = {}; Object.keys(g).forEach(function (k) { if (k !== 'features') out[k] = g[k]; }); out.features = mode === 'diff' ? m.hit : g.features; var nm = String(file.name).replace(/\.(geo)?json$/i, '') + (mode === 'diff' ? '_アプリの変更分' : '_アプリの変更を反映') + '.geojson';
        SADO.saveBlob(new Blob([JSON.stringify(out)], { type: 'application/geo+json' }), nm); msg.textContent += '\n\n「' + nm + '」を保存しました。';
      } catch (e) { bad(e); } }, bad);
    });
  }
  // ---------- 道路レイヤ ----------
  var RD_NM = { path: 'path(小道)', '1': '1(追加道路・細)', '2': '2(追加道路・中)' };
  function roadInfo() {
    var set = function (t) { var e = document.getElementById('roadInfo'); if (e) e.textContent = t; };
    api('getRoadInfo').then(function (r) { set(!r.file ? '先に「1. 建物レイヤ」を取り込んでください(道路は、建物の形と同じファイルに入れます)。' : !r.set ? 'まだ取り込んでいません。' : '今入っている道路: ' + num(r.n) + '本' + (r.at ? '(' + r.at + ' ' + r.by + ')' : '') + (r.ch['new'] + r.ch.edit + r.ch.del ? '　アプリでの変更: 描いた ' + r.ch['new'] + ' / 直した ' + r.ch.edit + ' / 消した ' + r.ch.del : '') + (r.on ? '' : '　※「建物の表示」が丸なので、地図には出ていません')); }, function (e) { set(/不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message); });
  }
  function hwOf(v) { var t = tx(v).toLowerCase(), m = t.match(/^([12])(\.0+)?\s*([(（].*)?$/); return m ? m[1] : /^path\s*([(（].*)?$/.test(t) ? 'path' : ''; } // 「1」「1(追加道路(細))」のどちらでもよい
  function lineLL(gm) { return (!gm ? [] : gm.type === 'LineString' ? [gm.coordinates] : gm.type === 'MultiLineString' ? gm.coordinates : []).map(function (l) { return (l || []).map(function (c) { return [Number(c[1]), Number(c[0])]; }); }).filter(function (l) { return l.length >= 2; }); }
  function encLines(ls) { return SADO.shpEnc(ls.map(function (l) { return [l]; })); }
  function decLines(t) { return SADO.shpDec(t, 2).map(function (p) { return p[0]; }); }
  // 2つの線が同じか(点の数が同じで、どの点も約4cm以内。向きが逆でも同じとみなす)
  function sameLines(a, b) {
    if (a.length !== b.length) return false; var eq = function (x, y) { return x.length === y.length && x.every(function (p, i) { return Math.abs(p[0] - y[i][0]) < 4e-7 && Math.abs(p[1] - y[i][1]) < 4e-7; }); };
    return a.every(function (l) { var r = l.slice().reverse(); return b.some(function (m) { return eq(l, m) || eq(r, m); }); });
  }
  var RD_KEYS = ['uuid2', 'uuid', 'road_uuid', 'full_id', 'osm_id', 'id', 'fid'];
  // 道路レイヤを読む。key: 道路を見分ける項目(取り込んだ道路の全部に入っていて、重複のないもの)
  function readRoads(g, want) {
    if (!g || !Array.isArray(g.features) || !g.features.length) throw new Error('GeoJSONの道路データではありません。'); if (!g.features.some(function (f) { return f.properties && f.properties.highway !== undefined; })) throw new Error('項目 highway がありません。QGISの書き出しで、すべての項目にチェックを入れてください。');
    var st = { n: g.features.length, by: { path: 0, '1': 0, '2': 0 }, other: 0, empty: 0 }, l = []; g.features.forEach(function (f) { var p = f.properties || {}, h = hwOf(p.highway); if (!h) { st.other++; return; } var ls = lineLL(f.geometry); if (!ls.length) { st.empty++; return; } var a = ls[0][0]; if (!(a[0] > 20 && a[0] < 50 && a[1] > 120 && a[1] < 155)) throw new Error('座標が緯度・経度ではありません。QGISの書き出しで、座標参照系(CRS)を EPSG:4326 にしてください。'); st.by[h]++; l.push({ f: f, hw: h, ls: ls }); });
    if (!l.length) throw new Error('highway が path・1・2 の道路がありません(ファイルの道路: ' + num(st.n) + '本)。');
    var good = function (k) { var seen = {}; return l.every(function (r) { var v = tx(r.f.properties[k]); if (!v || /\s/.test(v) || v.length > 80 || seen['_' + v]) return false; seen['_' + v] = 1; return true; }); }, key = want && good(want) ? want : RD_KEYS.filter(good)[0] || ''; if (!key) throw new Error('道路を見分ける項目がありません。uuid・osm_id・fid のどれかが、すべての道路に重複なく入っている必要があります。QGISのフィールド計算機で、文字の項目 uuid を作り、式 uuid(\'WithoutBraces\') を入れてください。');
    l.forEach(function (r) { r.id = tx(r.f.properties[key]); r.enc = encLines(r.ls); }); return { l: l, st: st, key: key };
  }
  SADO.readRoads = readRoads;
  // 取り込む道路で、アプリの道路(state.rows)を置き換える。練習用の区域に描いた道路だけは残す。一部だけのファイルなら、ある分だけ入れ替える
  function planRoads(x, state) {
    var out = [], have = {}, st = { add: 0, upd: 0, same: 0, gone: 0, lostNew: 0, lostEdit: 0, lostDel: 0, prac: 0 }, by = {}, was = {}, imp = 0, hit = 0, pr = {}; x.l.forEach(function (r) { by[r.id] = r; }); state.rows.forEach(function (r) { was[r[0]] = r; pr[r[0]] = 1; }); noPractice(state.rows, state.skip).forEach(function (r) { delete pr[r[0]]; });
    state.rows.forEach(function (r) { if (r[3] !== 'new' && !(r[3] === 'del' && !r[5])) { imp++; if (by[r[0]]) hit++; } }); var full = !imp || hit >= imp * 0.8 || !!(state.key && state.key !== x.key), row = function (r) { return [r.id, r.hw, r.enc, '', '', '', '', '']; };
    x.l.forEach(function (r) { if (have[r.id]) return; have[r.id] = 1; out.push(row(r)); var w = was[r.id]; if (!w) st.add++; else if (w[3] === 'edit') { if (w[1] === r.hw && sameLines(r.ls, decLines(w[2]))) st.same++; else st.lostEdit++; } else if (w[3] === 'del') st.lostDel++; else if (w[1] === r.hw && w[2] === r.enc) st.same++; else st.upd++; });
    state.rows.forEach(function (r) {
      if (have[r[0]]) return; if (pr[r[0]] && r[3] === 'new') { out.push(r); have[r[0]] = 1; st.prac++; return; } if (!full) { out.push(r); have[r[0]] = 1; return; }
      if (r[3] === 'new') { if (!x.l.some(function (q) { return q.hw === r[1] && sameLines(q.ls, decLines(r[2])); })) st.lostNew++; } else if (r[3] === 'edit') st.lostEdit++; else if (r[3] !== 'del') st.gone++;
    }); return { rows: out, st: st, full: full };
  }
  SADO.planRoads = planRoads;
  function doImportRoad() {
    pickFile('imp-road', 'impRoadMsg', function (g, msg, bad, file) {
      busy(true, 'アプリの道路と照らし合わせています…');
      api('getRoadState').then(function (state) { try {
        var x = readRoads(g, state.key), p = planRoads(x, state), s = p.st, nl = s.lostNew + s.lostEdit + s.lostDel, sum = 'ファイルの道路: ' + num(x.st.n) + '本(' + (p.full ? '全部を元データとして保管します' : '一部だけのファイルなので、元データは入れ替えません') + ')\n　地図に出す: ' + num(x.l.length) + '本(' + ['path', '1', '2'].map(function (k) { return RD_NM[k] + ' ' + num(x.st.by[k]); }).join(' / ') + ')\n　地図に出さない(ほかの highway): ' + num(x.st.other) + '本' + (x.st.empty ? '\n　形が空: ' + num(x.st.empty) + '本' : '') + '\n道路を見分ける項目: ' + x.key + (x.key === 'fid' || x.key === 'id' ? '\n　※ この番号はQGISで変わることがあります。uuid の項目を作ると、より確実です。' : '') +
          (state.rows.length ? '\n\n新しい: ' + num(s.add) + ' / 変わった: ' + num(s.upd) + ' / 同じ: ' + num(s.same) + ' / なくなった: ' + num(s.gone) + (s.prac ? '\n練習用の区域に描いた道路は残します: ' + num(s.prac) + '本' : '') + (nl ? '\n\n★ アプリで変えて、まだQGISに入っていないもの(取り込むと消えます)\n　描いた道路: ' + num(s.lostNew) + '本 / 直した道路: ' + num(s.lostEdit) + '本 / 消した道路(戻ります): ' + num(s.lostDel) + '本' : '') + '\n\n' + (p.full ? '全部の道路のファイルとして、アプリの道路をこのファイルの内容に置き換えます。' : '一部の道路だけのファイルとして、ある分だけ取り込みます(ほかの道路は消しません)。') : '');
        busy(false); msg.textContent = sum;
        modal('道路レイヤを取り込みますか?', '<div class="note" style="white-space:pre-line;max-height:55vh;overflow:auto">' + esc(sum) + '</div>' + (nl ? LOST_NOTE : '') + '<div class="note">終わるまで、この画面を閉じないでください。</div>', '取り込む', function () { putRoads(p.rows, x.key, state.ver, sum, msg, p.full ? file : null, x.st.n); }, 'primary');
      } catch (e) { bad(e); } }, bad);
    });
  }
  function putRoads(rows, key, ver, sum, msg, file, all) {
    var org = null, job = '', at = 0, step = function () { var l = [], sz = 0, st = at; while (at < rows.length && l.length < 2500 && sz < 900000) { sz += rows[at][2].length + 120; l.push(rows[at++]); } if (!l.length) return Promise.resolve(); busy(true, '道路を保存しています… ' + num(at) + ' / ' + num(rows.length) + '本'); return api('roadPut', { job: job, at: st, rows: l }).then(step); };
    (file ? stageOrig('road', file) : Promise.resolve(null)).then(function (o) { org = o; busy(true, '保存する場所を用意しています…'); return api('roadPut', {}); }).then(function (r) { job = r.job; return step(); }).then(function () { busy(true, '仕上げています…'); return api('roadEnd', { job: job, n: rows.length, ver: ver, key: key }); }).then(function (r) { return endOrig(org, all).then(function () { return r; }); }).then(function (r) { busy(false); msg.textContent = sum + '\n\n完了しました(地図に出す道路 ' + num(r.n) + '本)。'; toast('道路レイヤを取り込みました。', 4000); roadInfo(); return SADO.refreshBootstrap(); }).then(null, function (e) { busy(false); msg.textContent = sum + '\n\n取り込めませんでした。今の道路は変わっていません。\n' + ((e && e.message) || e); });
  }
  // 道路レイヤ g に、アプリで描いた・直した・消した道路を書き込む
  function mergeRoads(g, state) {
    var key = state.key, by = {}, st = { edit: 0, add: 0, del: 0, bad: [], miss: 0, same: 0 }, hit = [], gone = [], raw = {}, multi = 0, single = 0, p0 = (g.features[0] || {}).properties || {}; state.rows.forEach(function (r) { if (r[3]) by[r[0]] = r; });
    if (p0.highway === undefined) throw new Error('項目 highway がありません。QGISの書き出しで、すべての項目にチェックを入れてください。'); if (key && p0[key] === undefined) throw new Error('道路を見分ける項目「' + key + '」がありません。取り込んだときと同じように、すべての項目にチェックを入れて書き出してください。');
    g.features.forEach(function (f) { var h = hwOf((f.properties || {}).highway), t = f.geometry && f.geometry.type; if (h && raw[h] === undefined) raw[h] = f.properties.highway; if (t === 'MultiLineString') multi++; else if (t === 'LineString') single++; }); var val = function (h) { return raw[h] !== undefined ? raw[h] : h; };
    var geo = function (ls, old) { var c = ls.map(function (l) { return l.map(function (q) { return [Math.round(q[1] * 1e7) / 1e7, Math.round(q[0] * 1e7) / 1e7]; }); }); return (old ? old === 'LineString' : single > multi) && c.length === 1 ? { type: 'LineString', coordinates: c[0] } : { type: 'MultiLineString', coordinates: c }; }, seen = {}, keep = [], lab = function (r) { return RD_NM[r[1]] + ' ' + (r[6] || '') + ' ' + (r[7] || ''); };
    g.features.forEach(function (f) {
      var p = f.properties || {}, r = key && by[tx(p[key])]; if (!r) { keep.push(f); return; } seen[r[0]] = 1; var ls = lineLL(f.geometry), h = hwOf(p.highway), A = decLines(r[2]);
      if (r[3] === 'new') { keep.push(f); st.same++; return; } var B = r[5] ? decLines(r[5]) : A, qg = h !== r[4] || !sameLines(ls, B);
      if (r[3] === 'del') { if (qg) { st.bad.push('アプリでは消した道路ですが、QGISで変わっているので残しました(' + key + ' ' + r[0] + ')'); keep.push(f); return; } st.del++; gone.push(r[0]); return; }
      keep.push(f); if (h === r[1] && sameLines(ls, A)) { st.same++; return; } if (qg) { st.bad.push('QGISでも変わっています(' + key + ' ' + r[0] + '。アプリ: ' + lab(r) + ')'); return; }
      if (h !== r[1]) p.highway = val(r[1]); if (!sameLines(ls, A)) f.geometry = geo(A, f.geometry && f.geometry.type); st.edit++; hit.push(f);
    });
    state.rows.forEach(function (r) {
      if (!r[3] || seen[r[0]]) return; if (r[3] === 'edit') { st.miss++; return; } if (r[3] !== 'new') return; var A = decLines(r[2]); if (g.features.some(function (f) { return hwOf((f.properties || {}).highway) === r[1] && sameLines(lineLL(f.geometry), A); })) { st.same++; return; }
      var q = {}; Object.keys(p0).forEach(function (k) { q[k] = null; }); q.highway = val(r[1]); if (key && !/^(fid|id|osm_id|full_id)$/.test(key)) q[key] = r[0]; var nf = { type: 'Feature', properties: q, geometry: geo(A) }; keep.push(nf); hit.push(nf); st.add++; // 番号の項目(fid など)は、QGISが付けるので空にしておく
    }); g.features = keep; return { st: st, hit: hit, gone: gone };
  }
  SADO.mergeRoads = mergeRoads;
  function doRoadOut(mode) {
    pickFile('exp-road', 'expRoadMsg', function (g, msg, bad, file) {
      if (!g || !Array.isArray(g.features) || !g.features.length) throw new Error('GeoJSONの道路データではありません。'); busy(true, 'アプリの道路と照らし合わせています…');
      api('getRoadState').then(function (r) { try {
        r.rows = noPractice(r.rows, r.skip); var m = mergeRoads(g, r), st = m.st; busy(false);
        msg.textContent = 'アプリで直した道路: ' + num(st.edit) + '本\nアプリで描いた道路: ' + num(st.add) + '本(新しい道路として足します)\nアプリで消した道路: ' + num(st.del) + '本' + (st.del ? (mode === 'diff' ? '(このファイルには入りません。QGISで次の道路を消してください)\n' + m.gone.slice(0, 40).map(function (i) { return '　・' + (r.key || '') + ' ' + i; }).join('\n') + (m.gone.length > 40 ? '\n　…ほか ' + num(m.gone.length - 40) + '本' : '') : '(ファイルから外します)') : '') + (st.same ? '\nすでにQGISに入っている変更: ' + num(st.same) + '本' : '') + (st.miss ? '\nQGISの道路レイヤにもうない道路(アプリで直したもの): ' + num(st.miss) + '本(戻しません)' : '') + (st.bad.length ? '\n\nQGISとアプリの両方で変えたので、QGIS側を残した道路: ' + num(st.bad.length) + '本\n' + st.bad.slice(0, 30).map(function (t) { return '　・' + t; }).join('\n') : '');
        if (!m.hit.length && !(mode === 'all' && st.del)) { msg.textContent += '\n\nファイルに書き込む変更はありません。'; return; }
        var out = {}; Object.keys(g).forEach(function (k) { if (k !== 'features') out[k] = g[k]; }); out.features = mode === 'diff' ? m.hit : g.features; var nm = String(file.name).replace(/\.(geo)?json$/i, '') + (mode === 'diff' ? '_アプリの変更分' : '_アプリの変更を反映') + '.geojson';
        SADO.saveBlob(new Blob([JSON.stringify(out)], { type: 'application/geo+json' }), nm); msg.textContent += '\n\n「' + nm + '」を保存しました。';
      } catch (e) { bad(e); } }, bad);
    });
  }
  // ---------- QGISの元データ(取り込んだファイルそのもの) ----------
  // 建物・アパート情報・道路のレイヤは、アプリが使う分だけでなく、ファイルを丸ごと(全部の行・全部の項目)縮めて保管する。QGISに戻すときは、これにアプリの変更を書き込む
  var ORG_NM = { building: '建物レイヤ', room: 'アパート情報レイヤ', road: '道路レイヤ', kid: '子区域レイヤ', par: '親区域レイヤ' }, ORG_PART = 3000000, OI = null;
  function b64Of(u) { var o = [], i; for (i = 0; i < u.length; i += 0x8000) o.push(String.fromCharCode.apply(null, u.subarray(i, i + 0x8000))); return btoa(o.join('')); }
  function ofB64(t) { var b = atob(t), u = new Uint8Array(b.length), i; for (i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
  function gzOf(file) { if (!window.CompressionStream || !file.stream) return Promise.reject(new Error('このブラウザでは、元のファイルを保管できません。パソコンの新しい Chrome か Edge で行ってください。')); return new Response(file.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer().then(function (b) { return new Uint8Array(b); }); }
  // 置くだけで、まだ切り替えない。取り込みが終わってから endOrig で切り替える(途中で止まっても、前の元データが残る)
  function stageOrig(kind, file) {
    busy(true, '元のファイルを縮めています…');
    return gzOf(file).then(function (u) {
      var job = '', ids = [], n = Math.max(1, Math.ceil(u.length / ORG_PART)), i = 0;
      return (function next() {
        if (i >= n) return { kind: kind, job: job, ids: ids, size: u.length, name: file.name }; busy(true, '元のファイルを保管しています… ' + (i + 1) + ' / ' + n);
        return api('origPut', { kind: kind, job: job, i: i, data: b64Of(u.subarray(i * ORG_PART, (i + 1) * ORG_PART)) }).then(function (r) { job = r.job; ids.push(r.id); i++; return next(); });
      })();
    });
  }
  function endOrig(o, n) { return o ? api('origEnd', { kind: o.kind, job: o.job, ids: o.ids, size: o.size, name: o.name, n: n }).then(function (r) { origInfo(r); return r; }) : Promise.resolve(null); }
  function loadOrig(kind) { // → { g: GeoJSON, name: 元のファイル名 }
    if (!window.DecompressionStream) return Promise.reject(new Error('このブラウザでは、元データを読めません。パソコンの新しい Chrome か Edge で行ってください。')); var parts = [], v = '', name = '', n = 1, i = 0;
    return (function next() {
      if (i >= n) return new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).text().then(function (t) { return { g: JSON.parse(t), name: name }; });
      busy(true, ORG_NM[kind] + 'の元データを読んでいます…' + (n > 1 ? ' ' + (i + 1) + ' / ' + n : '')); return api('getOrig', { kind: kind, i: i, v: v }).then(function (r) { v = r.v; n = r.parts; name = r.name; parts.push(ofB64(r.data)); i++; return next(); });
    })();
  }
  function origInfo(r) {
    var show = function (r) { OI = r; Object.keys(ORG_NM).forEach(function (k) { [].forEach.call(document.querySelectorAll('[data-org="' + k + '"]'), function (e) { var i = r[k]; var im = e.getAttribute('data-im'); e.textContent = im && !i ? 'まだ取り込んでいません。' : i ? (im ? '前に取り込んだファイル: ' : '元データ: ') + i.name + '(' + num(i.n) + '件・' + i.at + ' ' + i.by + ')' : k === 'kid' || k === 'par' ? 'まだ元データがありません。最初の1回は、下の「そのほか」の「区域の枠を、選んだファイルに書き込む」を使ってください。' : 'まだ元データがありません。先に、最新の' + ORG_NM[k] + 'を取り込んでください。'; }); var b = document.querySelector('[data-act="ad:fullOut"][data-v="' + k + '"]'); if (b) b.disabled = !r[k]; }); return r; };
    if (r) return Promise.resolve(show(r)); return api('getOrigInfo').then(show, function (e) { [].forEach.call(document.querySelectorAll('[data-org]'), function (x) { x.textContent = /不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message; }); });
  }
  // QGISが書き出す GeoJSON と同じ並び(1行に1件)にする
  function geoText(g) { var h = Object.keys(g).filter(function (k) { return k !== 'features'; }).map(function (k) { return JSON.stringify(k) + ': ' + JSON.stringify(g[k]); }); return '{\n' + h.join(',\n') + ',\n"features": [\n' + g.features.map(function (f) { return JSON.stringify(f); }).join(',\n') + '\n]\n}\n'; }
  SADO.geoText = geoText;
  // 新しい行の番号(fid)が空なら、今ある番号の続きを付ける(空や重複があると、GeoPackage に保存できないことがあるため)
  function fillFid(g) { var mx = 0; g.features.forEach(function (f) { var v = f.properties && f.properties.fid; if (typeof v === 'number' && v > mx) mx = v; }); if (mx) g.features.forEach(function (f) { if (f.properties && f.properties.fid === null) f.properties.fid = ++mx; }); return g; }
  SADO.fillFid = fillFid;
  function saveGeo(g, name) { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }, nm = String(name || 'layer').replace(/\.(geo)?json$/i, '').replace(/_アプリ反映_\d{6}$/, '') + '_アプリ反映_' + String(d.getFullYear()).slice(2) + p(d.getMonth() + 1) + p(d.getDate()) + '.geojson'; SADO.saveBlob(new Blob([geoText(g)], { type: 'application/geo+json' }), nm); return nm; }
  // 練習用の区域(分析に数えない区域)の枠の中だけに描いた道路は、書き出さない
  function noPractice(rows, skip) { var fr = SADO.frameFeatures().filter(function (f) { return (skip || []).indexOf(String(f.areaId)) >= 0; }); return !fr.length ? rows : rows.filter(function (r) { return r[3] !== 'new' || !decLines(r[2]).every(function (l) { return l.every(function (c) { return fr.some(function (f) { return SADO.inGeo(f.geometry, c[0], c[1]); }); }); }); }); }
  // 元データにアプリの変更を書き込んで、全部の行・全部の項目が入ったファイルにする
  function doFullOut(kind) {
    var msg = function (t) { var e = document.getElementById('fullOutMsg'); if (e) e.textContent = t; }, need = kind === 'kid' || kind === 'par' ? ['getFrameState'] : kind === 'building' ? ['getLayerState'] : kind === 'road' ? ['getRoadState'] : ['getRoomState', 'getLayerState']; msg('');
    loadOrig(kind).then(function (o) {
      busy(true, 'アプリの変更と照らし合わせています…'); return Promise.all(need.map(function (a) { return api(a); })).then(function (r) {
        var g = o.g, n0 = g.features.length, t = '', bad = [], more = function (l, n) { return l.slice(0, n).map(function (x) { return '　・' + x; }).join('\n') + (l.length > n ? '\n　…ほか ' + num(l.length - n) + '件' : ''); };
        if (kind === 'kid' || kind === 'par') { var fm = mergeFrames(g, r[0]); bad = fm.both; t = frText(fm); }
        else if (kind === 'building') {
          var m = mergeLayer(g, r[0].rows, r[0].al), st = m.st, dead = {}; r[0].rows.forEach(function (x) { if (!x[3] && !x[15] && !x[16]) dead[x[0]] = 1; }); bad = st.bad;
          var dl = g.features.filter(function (f) { return dead[tx(f.properties.uuid2)] && REC_CT[tx(f.properties.color_type)]; }).map(function (f) { return (tx(f.properties.name) || '名前なし') + '(uuid2 ' + f.properties.uuid2 + ')'; });
          t = 'アプリの変更: 名前 ' + num(st.name) + ' / メモ ' + num(st.memo) + ' / 拒否・注意 ' + num(st.ct) + ' / 形 ' + num(st.geom) + ' / 記録する建物にした ' + num(st.pro) + ' / 灰色にした ' + num(st.gray) + ' / 新しく描いた ' + num(st.add) + ' / 削除した ' + num(st.del.length) + ' / アパート区域と国仲・遠方の間で移した ' + num(st.area) + (st.del.length ? '\nアプリで削除した建物は、ファイルから外しました:\n' + more(st.del, 20) : '') + (st.only ? '\n形を描いていないので入れられない建物: ' + num(st.only) + '件' : '') + (dl.length ? '\nアプリで「削除済み」になっている建物: ' + num(dl.length) + '件(ファイルには残しています。QGISで確かめて消してください)\n' + more(dl, 20) : '');
        } else if (kind === 'road') { r[0].rows = noPractice(r[0].rows, r[0].skip); var q = mergeRoads(g, r[0]), s = q.st; bad = s.bad; t = 'アプリの変更: 直した ' + num(s.edit) + ' / 描いた ' + num(s.add) + ' / 消した ' + num(s.del); }
        else { var w = mergeRooms(g, r[0].rows, layMap(r[1].rows), null), z = w.st; bad = z.bad; t = 'アプリの変更: 部屋名 ' + num(z.name) + ' / テナント ' + num(z.tenant) + ' / 拒否・注意 ' + num(z.mark) + ' / 足した部屋 ' + num(z.add) + ' / 消した部屋 ' + num(z.del) + (z.noShape ? '\n建物の形を描いていないので入れられない部屋: ' + num(z.noShape) + '室' : ''); }
        fillFid(g); var nm = saveGeo(g, o.name); busy(false); msg(ORG_NM[kind] + ' ' + num(g.features.length) + '件(元データ ' + num(n0) + '件)\n' + t + (bad.length ? '\n\nQGIS側を残した項目: ' + num(bad.length) + '件\n' + more(bad, 30) : '') + '\n\n「' + nm + '」を保存しました。');
      });
    }).then(null, function (e) { busy(false); msg((e && e.message) || String(e)); });
  }
  // ---------- 区域の枠: 取り込みと書き出し ----------
  // fs: サーバーの getFrameState の答え { on: スプレッドシートに移したか, rows: [[区域ID, 今の形, 最後に取り込んだ形, そのときの名前]], skip: 練習用の区域, hid: 非表示の区域 }。まだ移していないときは、GitHub のファイルを元の枠とみなす
  var FR_NM = { kid: '子区域', par: '親区域', apt: 'アパート区域' };
  function frState() { return api('getFrameState').then(function (r) { if (!r.on && (!SADO.S.frames || !SADO.S.frames2)) throw new Error('区域の枠をまだ読み込めていません。地図を一度表示してから、もう一度お試しください。'); return r; }); }
  function frameBase(kind, fs) { // 元の枠 { 区域ID: { g, name, par } }
    var S = SADO.S, base = {}; if (fs && fs.on) { fs.rows.forEach(function (r) { if (r[2]) base[r[0]] = { g: SADO.frmGeo(r[2]), name: r[3] }; }); return base; }
    (((kind === 'par' ? S.frames2 : S.frames) || {}).features || []).forEach(function (f) { var p = f.properties || {}, id = p.areaId || p.boundary_detail_uuid; if (id) base[id] = { g: f.geometry, name: tx(p.areaName || p.name), par: tx(p.parent_boundary_uuid) }; }); return base;
  }
  // 今の枠の一覧 { 区域ID: { a: 区域, g: 形, app: アプリで直した・足した枠か, base: 元の枠(アプリで足した区域は null) } }。練習用の区域は入れない
  function frameList(kind, fs) {
    var S = SADO.S, base = frameBase(kind, fs), out = {}, sk = {}, now = {}; ((fs && fs.skip) || []).forEach(function (i) { sk[String(i)] = 1; }); if (fs && fs.on) fs.rows.forEach(function (r) { now[r[0]] = r; });
    var add = function (id, g, app) { var a = SADO.areaById(id); if (!a || !g || sk[id] || (a.parentId && sk[a.parentId]) || (a.isParent ? 'par' : SADO.isAptName(SADO.catName(a)) ? 'apt' : 'kid') !== kind) return; out[id] = { a: a, g: g, app: app, base: base[id] || null }; };
    if (fs && fs.on) S.areas.forEach(function (a) { var r = now[a.areaId]; if (r && r[1]) add(a.areaId, SADO.frmGeo(r[1]), r[1] !== r[2]); });
    else (kind === 'par' ? SADO.parentFrames() : SADO.frameFeatures()).forEach(function (f) { var a = SADO.areaById(f.areaId); if (a) add(f.areaId, f.geometry, !!a.boundary); }); return out;
  }
  // 2つの枠が同じ形か(小数6桁 = 約10cm の丸めのちがいは、同じとみなす)
  function sameG(x, y) { var c = function (g) { return [].concat.apply([], [].concat.apply([], SADO.geoPolys(g))); }, p = c(x), q = c(y); return p.length === q.length && p.every(function (v, i) { return Math.abs(v[0] - q[i][0]) < 1.6e-6 && Math.abs(v[1] - q[i][1]) < 1.6e-6; }); }
  // 枠を、ファイルの形の種類(MultiPolygon・高さの値つき)にそろえる
  function likeG(g, ref) { var s = ref, ps = JSON.parse(JSON.stringify(SADO.geoPolys(g))), z; while (Array.isArray(s) && Array.isArray(s[0])) s = s[0]; if (Array.isArray(s) && s.length > 2) { z = Number(s[2]) || 0; ps.forEach(function (p) { p.forEach(function (r) { r.forEach(function (c) { c[2] = z; }); }); }); } return { type: 'MultiPolygon', coordinates: ps }; }
  function areaCode(n) { var x = String(n).match(/^\d+/); return x ? x[0] : null; }
  // 区域のレイヤのファイルを見分ける { kind: kid / par, key: 区域IDの項目, pk: 親区域IDの項目, nk: 名前の項目, ref: 座標の見本 }
  function frameFile(g, fs) {
    if (!g || !Array.isArray(g.features) || !g.features.length) throw new Error('GeoJSONのデータではありません。'); var known = { kid: {}, par: {} };
    SADO.S.areas.forEach(function (a) { known[a.isParent ? 'par' : 'kid'][a.areaId] = 1; }); if (!fs.on) ['kid', 'par'].forEach(function (k) { Object.keys(frameBase(k, fs)).forEach(function (i) { known[k][i] = 1; }); });
    var hit = function (m) { var c = {}; g.features.forEach(function (f) { var p = f.properties || {}; Object.keys(p).forEach(function (k) { var v = tx(p[k]); if (v && m[v]) c[k] = (c[k] || 0) + 1; }); }); return Object.keys(c).sort(function (x, y) { return c[y] - c[x]; })[0] || ''; }, pk = hit(known.par), key = hit(known.kid), kind = key ? 'kid' : 'par'; if (!key) { key = pk; pk = ''; }
    if (!key) throw new Error('区域のID(子区域は boundary_detail_uuid、親区域は boundary_uuid)の項目がありません。区域のレイヤを、すべての項目にチェックを入れて書き出してください。');
    var q = null, ref, s0, p0 = g.features[0].properties || {}; g.features.some(function (f) { q = f.geometry; return !!(q && q.coordinates && q.coordinates.length); }); ref = q && q.coordinates; s0 = ref; while (Array.isArray(s0) && Array.isArray(s0[0])) s0 = s0[0];
    if (s0 && !(s0[0] > 120 && s0[0] < 155 && s0[1] > 20 && s0[1] < 50)) throw new Error('座標が緯度・経度ではありません。QGISの書き出しで、座標参照系(CRS)を EPSG:4326 にしてください。');
    return { kind: kind, key: key, pk: pk, nk: ['name', 'areaName'].filter(function (k) { return p0[k] !== undefined; })[0] || '', ref: ref };
  }
  // QGISの区域のレイヤ g に、アプリの変更を書き込む。戻り値 { kind, n: 前の行数, geom: 直した枠, name: 変えた名前, add: 足した区域, both: 両方で変えたので QGIS側を残したもの, newer: QGISだけで直してある枠, gone: アプリにない区域, same: もうQGISに入っている枠の数 }
  function mergeFrames(g, fs) {
    var F = frameFile(g, fs), kind = F.kind, key = F.key, pk = F.pk, nk = F.nk, ref = F.ref, p0 = g.features[0].properties || {}, own = {}, all = {}, vk = function (c) { return c[0].toFixed(6) + ',' + c[1].toFixed(6); }, each = function (gm, o) { (gm ? SADO.geoPolys(gm) : []).forEach(function (pl) { pl.forEach(function (r) { r.forEach(function (c) { var k = vk(c); if (!o[k]) o[k] = c; }); }); }); return o; }; g.features.forEach(function (f) { each(f.geometry, all); });
    var put = function (x, fg) { own = each(fg, {}); var n = likeG(x.g, (fg || {}).coordinates || ref); n.coordinates = n.coordinates.map(function (pl) { return pl.map(function (r) { return r.map(function (c) { return (own[vk(c)] || all[vk(c)] || c).slice(); }); }); }); return n; }; // 動かしていない角は、QGISの細かい座標のまま返す(となりの枠と、わずかにずれないように)
    var L = frameList(kind, fs), st = { kind: kind, n: g.features.length, geom: [], name: [], add: [], both: [], newer: [], gone: [], same: 0 }, seen = {};
    g.features.forEach(function (f) {
      var p = f.properties || {}, id = tx(p[key]), x = L[id], nm = nk ? tx(p[nk]) : id; if (!id) return; seen[id] = 1; if (!x) { st.gone.push(nm || id); return; } var fg = f.geometry && SADO.geoPolys(f.geometry).length ? f.geometry : null, an = x.a.areaName;
      if (x.app) { if (fg && sameG(fg, x.g)) st.same++; else if (fg && x.base && !sameG(fg, x.base.g)) st.both.push(an + 'の枠'); else { f.geometry = put(x, fg); st.geom.push(an); } } else if (fg && x.base && !sameG(fg, x.base.g)) st.newer.push(an);
      if (nk && x.base && x.base.name && an !== x.base.name && nm !== an) { if (nm === x.base.name) { p[nk] = an; st.name.push('「' + nm + '」→「' + an + '」'); } else st.both.push(an + 'の名前(QGIS: ' + nm + ')'); }
    });
    Object.keys(L).forEach(function (id) { // アプリで足した区域
      var x = L[id], p = {}; if (seen[id] || x.base) return; Object.keys(p0).forEach(function (k) { p[k] = null; }); p[key] = id; if (nk) p[nk] = x.a.areaName; if (kind === 'kid' && pk) p[pk] = x.a.parentId || null; if (kind === 'par' && p0.code !== undefined) p.code = areaCode(x.a.areaName);
      g.features.push({ type: 'Feature', properties: p, geometry: put(x, null) }); st.add.push(x.a.areaName);
    }); return st;
  }
  SADO.mergeFrames = mergeFrames;
  function frMore(t, l) { return l.length ? '\n' + t + ': ' + num(l.length) + '件\n' + l.slice(0, 20).map(function (x) { return '　・' + x; }).join('\n') + (l.length > 20 ? '\n　…ほか ' + num(l.length - 20) + '件' : '') : ''; }
  function frText(st) { return (frMore('直した枠', st.geom) + frMore('変えた区域名', st.name) + frMore('足した区域', st.add) + frMore('QGISだけで直してある枠(アプリの枠とちがいます。ファイルのまま)', st.newer) + frMore('アプリで使っていない区域(ファイルのまま)', st.gone) + (st.same ? '\nもうQGISに入っている枠: ' + num(st.same) + '件' : '') || '\nアプリでの変更はありません。').slice(1); }
  function newFrames(kind, fs) { // ファイルなしで書き出すとき
    var L = frameList(kind, fs), ids = Object.keys(L).sort(function (x, y) { return String(L[x].a.areaName).localeCompare(String(L[y].a.areaName), 'ja', { numeric: true }); });
    return { type: 'FeatureCollection', name: FR_NM[kind], crs: { type: 'name', properties: { name: 'urn:ogc:def:crs:OGC:1.3:CRS84' } }, features: ids.map(function (id, i) {
      var x = L[id], a = x.a, pa = a.parentId && SADO.areaById(a.parentId), p = { fid: i + 1, name: a.areaName }; if (kind === 'kid') { p.boundary_detail_uuid = id; p.parent_boundary_uuid = a.parentId || null; p.parent_name = pa ? pa.areaName : null; } else if (kind === 'par') { p.boundary_uuid = id; p.code = areaCode(a.areaName); } else p.area_id = id;
      p.category = SADO.catName(a); p.app_changed = x.app ? 1 : 0; return { type: 'Feature', properties: p, geometry: likeG(x.g, null) };
    }) };
  }
  function frInfo() { // 「取り込む」と「そのほか」に、枠の今の状態を出す
    var a = document.getElementById('frInInfo'), b = document.getElementById('frOutInfo'); if (!a) return; api('getFrameInfo').then(function (r) {
      var sk = {}, nm = function (l, par) { return l.map(function (i) { return SADO.areaById(i); }).filter(function (x) { return x && !!x.isParent === par && !sk[x.areaId] && !(x.parentId && sk[x.parentId]) && !SADO.isAptName(SADO.catName(x)); }).map(function (x) { return x.areaName; }).sort(function (x, y) { return x.localeCompare(y, 'ja', { numeric: true }); }); }; (r.skip || []).forEach(function (i) { sk[i] = 1; });
      if (!r.on) { a.innerHTML = '<b>今の枠は、GitHub に置いたファイルから読んでいます(URLを知っている人は、だれでも見られます)。</b>スプレッドシートに移すと、ログインした人にだけ届くようになります。アプリで直した枠も、一緒に移ります。<div class="row"><button class="btn small primary" data-act="ad:frameInit">スプレッドシートに移す</button></div>'; if (b) b.textContent = ''; return; }
      var t = ['子区域', '親区域'].map(function (n, k) { var l = nm(r.ch, !!k), d = nm(r.add, !!k); return n + ' 直した枠 <b>' + l.length + '件</b>' + (l.length ? '(' + esc(l.slice(0, 12).join('、')) + (l.length > 12 ? ' ほか' : '') + ')' : '') + (d.length ? '・足した区域 <b>' + d.length + '件</b>(' + esc(d.slice(0, 6).join('、')) + ')' : ''); }).join('<br>');
      a.innerHTML = '枠はスプレッドシートに入っています(' + num(r.n) + '件)。<br>アプリで変えて、まだQGISから取り込んでいないもの:<br>' + t; if (b) b.innerHTML = 'アプリで変えた枠:<br>' + t;
    }, function (e) { a.textContent = /不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message; });
  }
  // GitHub のファイルの枠を、スプレッドシートに移す(1回だけ)
  function doFrameInit() {
    if (!window.confirm('GitHub のファイルの枠と、アプリで直した枠を、スプレッドシートに移します。よろしいですか？')) return; var msg = document.getElementById('impFrameMsg'), S = SADO.S, base = (window.APP_CONFIG || {}).geoBase || 'data/'; msg.textContent = ''; busy(true, '枠を読んでいます…');
    var get = function (n, cur) { return fetch(base + n, { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('x'); return r.json(); })['catch'](function () { if (cur) return cur; throw new Error('GitHub の枠のファイル(' + n + ')を読めませんでした。'); }); };
    Promise.all([get('areas.geojson', S.frames), get('areas_parent.geojson', S.frames2)]).then(function (g) {
      var items = [], seen = {}; g.forEach(function (x) { (x.features || []).forEach(function (f) { var p = f.properties || {}, id = tx(p.areaId || p.boundary_detail_uuid); if (!id || seen[id] || !f.geometry || !SADO.geoPolys(f.geometry).length) return; seen[id] = 1; items.push([id, SADO.frmEnc(f.geometry), tx(p.areaName || p.name)]); }); });
      busy(true, 'スプレッドシートに移しています…(' + num(items.length) + '件)'); return api('frameInit', { items: items });
    }).then(function (r) { return SADO.refreshBootstrap().then(function () { busy(false); msg.textContent = '区域の枠 ' + num(r.n) + '件を、スプレッドシートに移しました。(アプリで直した枠 ' + num(r.ch) + '件・アプリで足した枠 ' + num(r.add) + '件も入っています)\n地図の枠を確かめたら、GitHub の data フォルダの areas.geojson と areas_parent.geojson は削除できます。'; frInfo(); }); }).then(null, function (e) { busy(false); msg.textContent = /不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message; });
  }
  // QGISの区域レイヤを取り込む
  function doImportFrame() {
    pickFile('imp-frame', 'impFrameMsg', function (g, msg, bad, file) {
      api('getFrameState').then(function (fs) { try {
        if (!fs.on) throw new Error('先に、上の「スプレッドシートに移す」を押してください。'); var F = frameFile(g, fs), kind = F.kind, KN = FR_NM[kind], S = SADO.S, row = {}, hid = {}, seen = {}, items = [], ch = [], same = 0, nms = [], pars = [], add = [], noPar = [], noGeo = 0, dup = 0, off = [], lost = { geo: [], name: [], add: [] }, ctOf = {}, cat = kind === 'par' ? {} : null;
        fs.rows.forEach(function (r) { row[r[0]] = r; }); (fs.hid || []).forEach(function (i) { hid[i] = 1; });
        if (cat) { g.features.forEach(function (f) { var p = f.properties || {}, a = SADO.areaById(tx(p[F.key])), c = tx(p.color_type); if (a && c) { cat[c] = cat[c] || {}; var k = SADO.catName(a); cat[c][k] = (cat[c][k] || 0) + 1; } }); Object.keys(cat).forEach(function (c) { ctOf[c] = Object.keys(cat[c]).sort(function (x, y) { return cat[c][y] - cat[c][x]; })[0]; }); } // 新しい親区域の区分は、同じ color_type の親区域に合わせる
        g.features.forEach(function (f) {
          var p = f.properties || {}, id = tx(p[F.key]), nm = F.nk ? tx(p[F.nk]) : '', fg = f.geometry && SADO.geoPolys(f.geometry).length ? f.geometry : null, a, r, it, w = false; if (!id) return; if (seen[id]) { dup++; return; } seen[id] = 1; if (hid[id]) { off.push(nm || id); return; } if (!fg) noGeo++;
          a = SADO.areaById(id); var pid = kind === 'kid' && F.pk ? tx(p[F.pk]) : ''; if (pid && !(SADO.areaById(pid) || {}).isParent) { noPar.push(nm || id); if (!a) return; pid = ''; }
          if (!a) { if (!fg || !nm || (kind === 'kid' && !pid)) return; it = { id: id, geo: SADO.frmEnc(fg), name: nm, parentId: pid, add: 1 }; if (kind === 'par') it.cat = ctOf[tx(p.color_type)] || ''; items.push(it); add.push(nm + (it.cat ? '(' + it.cat + ')' : '')); return; }
          r = row[id] || [id, '', '', '']; it = { id: id, name: a.areaName, parentId: pid || a.parentId || '' }; var app = r[1] && r[2] && r[1] !== r[2];
          if (fg) { var e = SADO.frmEnc(fg), eq = r[1] && (r[1] === e || sameG(SADO.frmGeo(r[1]), fg)), eb = r[2] && (r[2] === e || sameG(SADO.frmGeo(r[2]), fg)); if (!eq) { it.geo = e; w = true; ch.push(a.areaName); if (app) lost.geo.push(a.areaName + (eb ? '' : '(QGISでも直してあります)')); } else if (!eb) { it.geo = r[1]; w = true; if (app) same++; } }
          if (nm && nm !== a.areaName) { it.name = nm; w = true; nms.push('「' + a.areaName + '」→「' + nm + '」'); if (r[3] && r[3] !== a.areaName && nm === r[3]) lost.name.push(a.areaName); } else if (nm && nm !== r[3]) w = true;
          if (pid && pid !== String(a.parentId || '')) { w = true; pars.push(a.areaName); } if (w) items.push(it);
        });
        var L = frameList(kind, fs), miss = Object.keys(L).filter(function (id) { return !seen[id] && L[id].base; }).map(function (id) { return L[id].a.areaName; }); lost.add = Object.keys(L).filter(function (id) { return !seen[id] && !L[id].base; }).map(function (id) { return L[id].a.areaName; });
        var nl = lost.geo.length + lost.name.length, sum = KN + 'のレイヤ: ' + num(g.features.length) + '件' + (ch.length + nms.length + pars.length + add.length ? '' : '\n\n今の枠と、ちがいはありません。') + frMore('\n枠を変える区域', ch) + frMore('\n区域名を変える', nms) + frMore('\n親区域を変える', pars) + frMore('\n新しく足す区域', add) + frMore('\n親区域がアプリにないので、' + (kind === 'kid' ? '足せない・親区域を変えられない区域(先に親区域のレイヤを取り込んでください)' : ''), noPar) +
          frMore('\nファイルにない区域(そのまま残します)', miss) + frMore('\nアプリで足した区域で、ファイルにないもの(そのまま残します。QGISに入れるには「QGISに書き出す」)', lost.add) + frMore('\nアプリで非表示の区域(何もしません)', off) + (noGeo ? '\n\n形が空の行: ' + num(noGeo) + '件(枠はそのまま)' : '') + (dup ? '\nIDの重複: ' + num(dup) + '件(先のものを使用)' : '') +
          (nl ? '\n\n★ アプリで変えて、まだQGISに入っていないもの(取り込むと消えます)' + (OI && OI[kind] ? '' : '\n(残すときは、先に「そのほか」の「区域の枠を、選んだファイルに書き込む」で、このファイルに書き込んでください)') + frMore('直した枠', lost.geo) + frMore('変えた区域名', lost.name) : '');
        busy(false); msg.textContent = sum; modal(KN + 'のレイヤを取り込みますか?', '<div class="note" style="white-space:pre-line;max-height:55vh;overflow:auto">' + esc(sum) + '</div>' + (nl ? LOST_NOTE : '') + '<div class="note">終わるまで、この画面を閉じないでください。</div>', '取り込む', function () {
          var org = null; stageOrig(kind, file).then(function (o) { org = o; busy(true, '枠を取り込んでいます…'); return items.length ? api('importFrames', { kind: kind, items: items }) : null; }).then(function (r) { return endOrig(org, g.features.length).then(function () { return SADO.refreshBootstrap(); }).then(function () { busy(false); msg.textContent = sum + '\n\n完了しました。' + (r && r.moved ? '枠が変わったので、建物 ' + num(r.moved) + '件の区域を自動で変えました。' : ''); toast(KN + 'のレイヤを取り込みました。', 4000); frInfo(); C.ad = null; C.prog = null; }); }).then(null, function (e) { busy(false); msg.textContent = sum + '\n\n' + e.message; });
        }, 'primary');
      } catch (e) { bad(e); } }, bad);
    });
  }
  function doFrameFile() {
    pickFile('exp-area', 'frOutMsg', function (g, msg, bad, file) {
      frState().then(function (fs) {
        var st = mergeFrames(g, fs), t = FR_NM[st.kind] + 'のレイヤ ' + num(st.n) + '件\n', tail = frMore('両方で変えたので、QGIS側を残したもの', st.both); busy(false); if (!(st.geom.length + st.name.length + st.add.length)) { msg.textContent = t + '書き込む変更はありませんでした。\n' + frText(st) + tail; return; }
        fillFid(g); var fn = saveGeo(g, file.name); msg.textContent = t + frText(st) + tail + '\n\n「' + fn + '」を保存しました。元のレイヤと置き換えられます。';
      }).then(null, bad);
    });
  }
  function doFrameOut(kind) {
    var e = document.getElementById('frOutMsg'); e.textContent = ''; busy(true, '枠を集めています…');
    frState().then(function (fs) { var g = newFrames(kind, fs); busy(false); if (!g.features.length) { e.textContent = FR_NM[kind] + 'の枠はありません。'; return; } var fn = saveGeo(g, FR_NM[kind] + 'の枠'); e.textContent = FR_NM[kind] + 'の枠 ' + num(g.features.length) + '件(アプリで直した・足した枠 ' + num(g.features.filter(function (f) { return f.properties.app_changed; }).length) + '件)\n「' + fn + '」を保存しました。'; }).then(null, function (x) { busy(false); e.textContent = (x && x.message) || String(x); });
  }
  // ---------- アパート情報レイヤ(部屋の表) ----------
  function layMap(rows) { var m = {}; rows.forEach(function (r) { m[r[0]] = { on: !!r[3], name: tx(r[4]), lay: !!(r[7] || r[8]), skip: !!r[13], del: !!r[16] }; }); return m; } // lay: 建物レイヤにある(または、形を描いたので書き出される)
  function roomKeys(p) { var h = function (l) { return l.filter(function (k) { return p[k] !== undefined; })[0] || ''; }; return { id: h(['apartment_uuid', 'room_uuid', 'uuid']), b: h(['建物uuid2', 'building_uuid2', 'uuid2']), nm: h(['room_nm', 'room_name', 'name']), tn: h(['tenant']), ty: h(['type']), st: h(['state']), mm: h(['memo']) }; }
  function markIn(v) { v = tx(v); return /拒否/.test(v) ? 'reject' : /注意/.test(v) ? 'caution' : ''; }
  function markOf(p, k) { var a = k.ty ? markIn(p[k.ty]) : '', b = k.st ? markIn(p[k.st]) : ''; return a === 'reject' || b === 'reject' ? 'reject' : a || b; } // type と state のどちらに入っていても読む
  var MK_NM = { reject: '拒否', caution: '注意', '': 'なし' };
  function readRooms(g) {
    if (!g || !Array.isArray(g.features) || !g.features.length) throw new Error('GeoJSONのデータではありません。'); var q0 = g.features[0].properties || {}, k = roomKeys(q0);
    if (q0.highway !== undefined || q0.color_type !== undefined || !k.id || !k.b || !k.nm) throw new Error(q0.highway !== undefined ? 'これは道路レイヤのファイルです。アパート情報レイヤを選んで書き出してください。' : q0.color_type !== undefined ? 'これは建物レイヤのファイルです。アパート情報レイヤを選んで書き出してください。' : 'アパート情報レイヤの項目(room_nm・建物uuid2・apartment_uuid)がありません。QGISの書き出しで、すべての項目にチェックを入れてください。');
    var by = {}, l = [], st = { n: g.features.length, noId: 0, dup: 0, noB: [] }; g.features.forEach(function (f) {
      var p = f.properties || {}, id = tx(p[k.id]), r = { id: id, b: tx(p[k.b]), name: tx(p[k.nm]), tenant: k.tn ? tx(p[k.tn]) : '', mark: markOf(p, k), memo: k.mm ? tx(p[k.mm]) : '' };
      if (!id || /\s/.test(id)) { st.noId++; return; } if (by[id]) { st.dup++; return; } by[id] = r; if (!r.b) { st.noB.push(r); return; } l.push(r);
    }); return { l: l, by: by, k: k, st: st };
  }
  SADO.readRooms = readRooms;
  function floorNm(n) { var m = String(n).match(/^(\d+)$/); return m && Number(m[1]) >= 100 ? String(Math.floor(Number(m[1]) / 100)) : ''; }
  // ファイル x の内容に、アプリの部屋 rows をそろえる。old: 前に取り込んだ元データ(アプリで変えたものを見分けるため。なければ null)。拒否・注意は、アプリで付けた・外したものを残す
  function planRooms(x, rows, lay, old) {
    var app = {}, o = { add: [], upd: [], off: [], memo: [], same: 0, back: 0, keepMk: 0, lostNew: [], lostEdit: [], noApp: {}, noAppN: 0, log: [], cnt: { name: 0, tenant: 0, mark: 0 } }, U = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    var nmB = function (b) { return (lay[b] && lay[b].name) || b.slice(0, 8); }, sh = function (k, v) { return k === 'mark' ? MK_NM[v] : v || '空'; }, onB = function (b) { return lay[b] && lay[b].on; }, mine = function (id) { return old ? !!old.by[id] : U.test(id); }; // mine: QGISから来た部屋
    rows.forEach(function (r) { app[r[0]] = { id: r[0], b: r[1], name: r[2], tenant: r[3], mark: r[4], on: r[5], memo: r[6], used: r[7] }; });
    x.l.forEach(function (r) {
      var a = app[r.id], q = old && old.by[r.id]; if (!onB(r.b)) { (o.noApp[r.b] = o.noApp[r.b] || []).push(r.name); o.noAppN++; return; }
      if (!a || !a.on || a.b !== r.b) { if (a) o.back++; o.add.push({ id: r.id, b: r.b, name: r.name, tenant: r.tenant, mark: r.mark, memo: r.memo, floor: floorNm(r.name) }); return; }
      if (r.memo && !a.memo && !(q && q.memo === r.memo)) o.memo.push([r.id, r.memo]);
      var u = [r.id, null, null, null], ch = false; ['name', 'tenant', 'mark'].forEach(function (k, i) {
        if (a[k] === r[k]) return; if (k === 'mark' && (q ? a.mark !== q.mark && r.mark === q.mark : a.mark && !r.mark)) { o.keepMk++; return; }
        var t = nmB(r.b) + ' ' + (k === 'name' ? '「' + (a.name || '空') + '」→「' + (r.name || '空') + '」' : (r.name || '名前なし') + ' ' + (k === 'mark' ? '印' : 'テナント') + ': ' + sh(k, a[k]) + ' → ' + sh(k, r[k]));
        u[i + 1] = r[k]; ch = true; o.cnt[k]++; if (q && a[k] !== q[k] && r[k] === q[k]) o.lostEdit.push(t); else o.log.push(t);
      }); if (ch) o.upd.push(u); else o.same++;
    });
    var imp = 0, hit = 0; rows.forEach(function (r) { if (r[5] && onB(r[1]) && !lay[r[1]].skip && mine(r[0])) { imp++; if (x.by[r[0]]) hit++; } }); o.full = !imp || hit >= imp * 0.8;
    if (o.full) rows.forEach(function (r) { var h = x.by[r[0]]; if (!r[5] || !r[2] && !(old && old.by[r[0]]) || h && (h.b === r[1] || onB(h.b)) || !onB(r[1]) || lay[r[1]].skip) return; o.off.push(r[0]); var t = nmB(r[1]) + ' ' + (r[2] || '名前なし') + (r[7] ? '(記録あり)' : ''); if (h || mine(r[0])) o.log.push(t + ': 消す' + (h ? '(QGISでは、アプリにない建物の部屋)' : '')); else o.lostNew.push(t); }); // 練習用の区域の部屋と、一軒家の記録枠は、そのまま
    return o;
  }
  SADO.planRooms = planRooms;
  function doImportApt() {
    pickFile('imp-apt', 'impAptMsg', function (g, msg, bad, file) {
      var x = readRooms(g), n = g.features.length, list = function (l, k) { return l.slice(0, k).map(function (t) { return '\n　・' + t; }).join('') + (l.length > k ? '\n　…ほか ' + num(l.length - k) + '件' : ''); }; g = null; busy(true, 'アプリの部屋と照らし合わせています…');
      Promise.all([api('getRoomState'), api('getLayerState'), api('getOrigInfo')]).then(function (r) { return (r[2].room ? loadOrig('room').then(function (o) { return readRooms(o.g); }) : Promise.resolve(null)).then(function (old) { r.push(old); return r; }); }).then(function (r) { try {
        var lay = layMap(r[1].rows), o = planRooms(x, r[0].rows, lay, r[3]), na = Object.keys(o.noApp), c = o.cnt, bs = {}; x.l.forEach(function (q) { bs[q.b] = 1; });
        var nl = o.lostNew.length + o.lostEdit.length, sum = 'ファイルの部屋: ' + num(x.st.n) + '室(' + num(Object.keys(bs).length) + '棟)\n　足す: ' + num(o.add.length) + (o.back ? '(うち、アプリで消していたものを戻す ' + num(o.back) + ')' : '') + ' / 変える: ' + num(o.upd.length) + (o.upd.length ? '(部屋名 ' + num(c.name) + '・印 ' + num(c.mark) + '・テナント ' + num(c.tenant) + ')' : '') + ' / 消す: ' + num(o.off.length) + ' / 同じ: ' + num(o.same) + (o.memo.length ? '\n　メモを入れる: ' + num(o.memo.length) + '室(アプリのメモが空の部屋だけ)' : '') + list(o.log, 40) + (o.keepMk ? '\nアプリで付けた・外した拒否/注意を残す: ' + num(o.keepMk) + '件' : '') +
          (na.length ? '\n\nつながる建物がアプリにない部屋: ' + num(o.noAppN) + '室(' + num(na.length) + '棟。アプリには入れず、元データにだけ残します)' + list(na.map(function (b) { return b.slice(0, 8) + '…: ' + o.noApp[b].slice(0, 6).join('・') + (o.noApp[b].length > 6 ? ' …' : ''); }), 15) : '') +
          (x.st.noB.length ? '\n建物uuid2 が空の行: ' + num(x.st.noB.length) + '件(' + x.st.noB.slice(0, 5).map(function (q) { return q.name || '名前なし'; }).join('・') + ')' : '') + (x.st.noId + x.st.dup ? '\napartment_uuid が空・重複で使えない行: ' + num(x.st.noId + x.st.dup) + '件' : '') +
          (nl ? '\n\n★ アプリで変えて、まだQGISに入っていないもの(取り込むと消えます)' + (o.lostNew.length ? '\n　足した部屋: ' + num(o.lostNew.length) + '室' + list(o.lostNew, 20) : '') + (o.lostEdit.length ? '\n　変えた部屋名・テナント: ' + num(o.lostEdit.length) + '件' + list(o.lostEdit, 20) : '') : '') +
          '\n\n' + (o.full ? '全部の部屋のファイルとして、アプリの部屋をこのファイルの内容に置き換えます。訪問の記録は残ります。' : '一部の部屋だけのファイルとして、ある分だけ取り込みます(ほかの部屋は消しません。元データは入れ替えません)。');
        busy(false); msg.textContent = sum;
        modal('アパート情報レイヤを取り込みますか?', '<div class="note" style="white-space:pre-line;max-height:55vh;overflow:auto">' + esc(sum) + '</div>' + (nl ? LOST_NOTE : '') + '<div class="note">終わるまで、この画面を閉じないでください。</div>', '取り込む', function () {
          var jobs = [], st = null, i = 0; ['add', 'upd', 'off', 'memo'].forEach(function (k) { for (var j = 0; j < o[k].length; j += 1000) { var q = {}; q[k] = o[k].slice(j, j + 1000); jobs.push(q); } });
          (o.full ? stageOrig('room', file) : Promise.resolve(null)).then(function (s) { st = s; return (function next() { if (i >= jobs.length) return; busy(true, '部屋を保存しています… ' + (i + 1) + ' / ' + jobs.length); return api('putLayerRooms', jobs[i]).then(function () { i++; return next(); }); })(); })
            .then(function () { return endOrig(st, n); }).then(function () { busy(false); C.ad = null; C.prog = null; msg.textContent = sum + '\n\n完了しました。'; toast('アパート情報レイヤを取り込みました。', 4000); return SADO.refreshBootstrap(); })
            .then(null, function (e) { busy(false); msg.textContent = sum + '\n\n途中で止まりました。もう一度取り込めば、続きから入ります。\n' + ((e && e.message) || e); });
        }, 'primary');
      } catch (e) { bad(e); } }, bad);
    });
  }
  // アパート情報レイヤ g に、アプリで変えた・足した・消した部屋を書き込む。base: 取り込んだときの元データ(g が、QGISで編集したあとのファイルのときだけ渡す)
  function setMark(p, k, m) { var w = m === 'reject' ? '拒否' : m === 'caution' ? '注意' : '', on = false; [k.ty, k.st].forEach(function (c) { if (c && markIn(p[c])) { p[c] = w || null; on = true; } }); if (!on && w && (k.ty || k.st)) p[k.ty || k.st] = w; } // 今、拒否・注意が入っている項目に書く。どちらにもなければ type に書く
  function mergeRooms(g, rows, lay, base) {
    var p0 = (g.features[0] || {}).properties || {}, k = roomKeys(p0), app = {}, seen = {}, st = { name: 0, tenant: 0, mark: 0, add: 0, del: 0, noShape: 0, bad: [], n: 0 }, hit = [], gone = [], keep = []; if (!k.id || !k.b || !k.nm) throw new Error('アパート情報レイヤの項目(room_nm・建物uuid2・apartment_uuid)がそろっていません。'); rows.forEach(function (r) { app[r[0]] = r; });
    g.features.forEach(function (f) {
      var p = f.properties || {}, id = tx(p[k.id]), r = app[id], b = tx(p[k.b]), ch = false; if (id) seen[id] = 1; if (lay[b] && lay[b].del) { st.del++; gone.push(b.slice(0, 8) + ' ' + tx(p[k.nm])); return; } /* 建物ごと削除した */ if (!r || !lay[b] || !lay[b].on || r[1] !== b) { keep.push(f); return; } var q = base && base.by[id], nb = lay[b].name || b.slice(0, 8);
      if (!r[5]) { st.del++; gone.push(nb + ' ' + tx(p[k.nm])); return; }
      var now = { name: tx(p[k.nm]), tenant: k.tn ? tx(p[k.tn]) : '', mark: markOf(p, k) };
      ['name', 'tenant', 'mark'].forEach(function (c, i) {
        var a = r[2 + i]; if (a === now[c] || (c === 'name' && !a) || (c === 'tenant' && !k.tn) || (q && q[c] === a)) return;
        if (q && q[c] !== now[c]) { st.bad.push(nb + ' ' + now.name + ': QGIS「' + (c === 'mark' ? MK_NM[now[c]] : now[c] || '空') + '」/ アプリ「' + (c === 'mark' ? MK_NM[a] : a || '空') + '」'); return; }
        if (c === 'mark') setMark(p, k, a); else p[c === 'name' ? k.nm : k.tn] = a || null; st[c]++; ch = true;
      });
      if (ch) { st.n++; hit.push(f); } keep.push(f);
    });
    rows.forEach(function (r) {
      if (!r[5] || seen[r[0]] || !r[2] || !lay[r[1]] || !lay[r[1]].on || (base && base.by[r[0]]) || lay[r[1]].skip) return; if (!lay[r[1]].lay) { st.noShape++; return; }
      var q = {}; Object.keys(p0).forEach(function (c) { q[c] = null; }); q[k.nm] = r[2]; if (k.tn) q[k.tn] = r[3] || null; if (r[4]) setMark(q, k, r[4]); q[k.b] = r[1]; q[k.id] = r[0]; var nf = { type: 'Feature', properties: q, geometry: null }; keep.push(nf); hit.push(nf); st.add++;
    }); g.features = keep; return { st: st, hit: hit, gone: gone };
  }
  SADO.mergeRooms = mergeRooms; SADO.layMap = layMap;
  // ---------- 形のない建物を、QGISの建物に結び付ける ----------
  var SL = null;
  function edgeM(p, polys) { // 点から形までの距離(m)。中なら 0
    var kx = 111320 * Math.cos(p[0] * Math.PI / 180), best = 1e9, inn = false; polys.forEach(function (pl) { var r = pl[0], on = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) { var a = r[i], b = r[j]; if ((a[0] > p[0]) !== (b[0] > p[0]) && p[1] < (b[1] - a[1]) * (p[0] - a[0]) / (b[0] - a[0]) + a[1]) on = !on; var ax = (a[1] - p[1]) * kx, ay = (a[0] - p[0]) * 111320, dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * 111320, q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0; best = Math.min(best, Math.sqrt((ax + t * dx) * (ax + t * dx) + (ay + t * dy) * (ay + t * dy))); } if (on) inn = true; }); return inn ? 0 : best;
  }
  function nmKey(v) { return tx(v).replace(/[\s・･ー\-]/g, '').replace(/[Ⅰ-Ⅴ]/g, function (c) { return String(c.charCodeAt(0) - 0x215F); }).replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).toLowerCase(); }
  // 1件ずつ、結び付ける先を決める。kind: swap(IDを付け替える) / merge(二重。部屋を移す) / keep(二重。QGIS側を残す) / ask(選んでもらう) / none(近くに形がない)
  function planShapeless(list) {
    var used = {}, out = list.map(function (b) {
      var c = b.c.map(function (x) { var ps = SADO.shpDec(x[1]); return ps.length ? { id: x[0], ps: ps, name: x[2], live: x[3], d: edgeM([b.lat, b.lng], ps) } : null; }).filter(function (x) { return x && x.d < 25 && !(x.live && x.live.off); }).sort(function (x, y) { return x.d - y.d; }), a = c[0], z = c[1], o = { b: b, c: c.slice(0, 6), pick: '', why: '' };
      if (!a || a.d > 15) { o.kind = 'none'; o.c = a ? o.c : []; return o; } var sure = a.d === 0 || (a.d <= 2 && (!z || z.d - a.d >= 1)), gn = a.live ? a.live.name : a.name; if (!sure) { o.kind = 'ask'; o.why = '近くに形が2つ以上あります'; if (a.d > 2) o.why = 'いちばん近い形まで ' + Math.round(a.d) + 'm あります'; return o; }
      o.pick = a.id; if (!a.live && gn && nmKey(gn) !== nmKey(b.name)) { o.kind = 'ask'; o.why = 'QGISでは「' + gn + '」という名前です'; return o; } o.kind = !a.live ? 'swap' : (b.rooms && a.live.rooms <= 1) ? 'merge' : 'keep'; return o;
    });
    out.forEach(function (o) { if (o.pick) (used[o.pick] = used[o.pick] || []).push(o); }); Object.keys(used).forEach(function (k) { if (used[k].length > 1) used[k].forEach(function (o) { o.kind = 'ask'; o.why = '同じ形に、' + used[k].length + 'つの建物が重なっています'; }); });
    out.forEach(function (o) { o.on = (o.kind === 'swap' || o.kind === 'merge' || o.kind === 'keep') && !/^b[0-9a-f]{10}$/.test(o.b.id); }); return out; // アプリで追加した建物(テストなど)は、はじめは選ばない
  }
  SADO.planShapeless = planShapeless;
  function findShapeless() {
    busy(true, '形のない建物を探しています…'); api('getShapeless').then(function (r) { busy(false); SL = planShapeless(r.list); SL.noPt = r.noPt; drawShapeless(''); }, function (e) { busy(false); var x = document.getElementById('shapelessBox'); if (x) x.innerHTML = '<div class="note">' + esc(/不明な操作/.test(e.message) ? 'GAS(Code.gs)が古い版です。新しい版をデプロイしてください。' : e.message) + '</div>'; });
  }
  var SL_T = { swap: ['QGISの形に結び付ける', 'QGISには形だけがあります。名前・部屋・記録はそのままで、形が付きます。'], merge: ['二重 → QGIS側にまとめる(部屋を移す)', 'QGIS側は一軒家として登録されています。こちらの名前・部屋・記録を移して、1つにします。'], keep: ['二重 → QGIS側を残す', 'QGIS側に同じ建物と部屋があります(または、こちらに部屋がありません)。こちらを削除済みにします。'], ask: ['選んでください', '自動では決められない建物です。正しい形を選ぶと、結び付けられます。'], none: ['近くに形がない', '編集モードで、建物をタップして「形を直す」から形を描いてください。いらない建物は、印を付けて「削除済みにする」を押します。'] };
  function drawShapeless(msg) {
    var x = document.getElementById('shapelessBox'); if (!x || !SL) return; var h = msg ? '<div class="note" style="white-space:pre-line"><b>' + esc(msg) + '</b></div>' : ''; if (!SL.length) { x.innerHTML = h + '<div class="note">形のない建物はありません。</div>'; return; }
    h += '<div class="note">形のない建物: ' + SL.length + '件</div>';
    ['merge', 'keep', 'swap', 'ask', 'none'].forEach(function (k) {
      var l = SL.filter(function (o) { return o.kind === k; }); if (!l.length) return; h += '<details' + (k === 'swap' || k === 'none' ? '' : ' open') + ' class="sl-g"><summary><b>' + SL_T[k][0] + ': ' + l.length + '件</b></summary><div class="note">' + SL_T[k][1] + '</div>';
      l.forEach(function (o) {
        var i = SL.indexOf(o), a = o.c.filter(function (c) { return c.id === o.pick; })[0]; h += '<div class="row" style="align-items:flex-start;flex-wrap:nowrap">' + ('<input type="checkbox" data-sl="' + i + '"' + (o.on ? ' checked' : '') + (o.pick || k === 'none' ? '' : ' disabled') + ' style="margin-top:4px">') + '<div style="flex:1;min-width:0"><b>' + esc(o.b.name || '(名前なし)') + '</b> <span class="note">' + esc(o.b.area) + '・' + (o.b.rooms ? o.b.rooms + '部屋' : '部屋なし') + (o.b.used ? '・記録あり' : '') + (a && a.live ? ' → QGIS側「' + esc(a.live.name || '名前なし') + '」' + a.live.rooms + '部屋' + (a.live.used ? '・記録あり' : '') : '') + (o.why ? '<br>' + esc(o.why) : '') + '</span>' +
          (k === 'ask' ? '<br><select data-slp="' + i + '"><option value="">結び付けない</option>' + o.c.map(function (c) { return '<option value="' + esc(c.id) + '"' + (c.id === o.pick && o.on ? ' selected' : '') + '>' + (c.d === 0 ? '真下の形' : Math.round(c.d * 10) / 10 + 'm') + (c.live ? '・登録済み「' + esc(c.live.name || '名前なし') + '」' : c.name ? '「' + esc(c.name) + '」' : '') + '</option>'; }).join('') + '</select>' : '') + '</div></div>';
      }); h += '</details>';
    }); if (SL.noPt) h += '<div class="note">位置のない建物: ' + SL.noPt + '件(調べられません)</div>';
    x.innerHTML = h + '<div class="row"><button class="btn small primary" data-act="ad:adopt">選んだ建物を結び付ける</button>' + (SL.some(function (o) { return o.kind === 'none'; }) ? '<button class="btn small danger" data-act="ad:hideSel">形がない建物を削除済みにする</button>' : '') + '</div><div class="note" id="adoptMsg" style="white-space:pre-line"></div>';
    x.onchange = function (e) { var t = e.target, i = t.getAttribute('data-sl'), j = t.getAttribute('data-slp'); if (i !== null) SL[i].on = t.checked; if (j !== null) { SL[j].pick = t.value; SL[j].on = !!t.value; var c = x.querySelector('[data-sl="' + j + '"]'); c.checked = !!t.value; c.disabled = !t.value; } };
  }
  function doHideSel() {
    var l = (SL || []).filter(function (o) { return o.kind === 'none' && o.on; }); if (!l.length) { toast('「近くに形がない」の中から、建物を選んでください。'); return; }
    modal('削除済みにしますか?', '<div>' + l.length + '件を、地図と一覧から消します。</div><div class="note" style="white-space:pre-line">' + esc(l.slice(0, 20).map(function (o) { return '・' + (o.b.name || '(名前なし)') + ' ' + o.b.area + (o.b.used ? '(記録あり)' : ''); }).join('\n')) + (l.length > 20 ? '\n…ほか ' + (l.length - 20) + '件' : '') + '\n\n編集モードの「削除済みの建物」から戻せます。</div>', '削除済みにする', function () { busy(true, '処理中…'); api('hideBuildings', { ids: l.map(function (o) { return o.b.id; }) }).then(function (r) { C.ad = null; C.prog = null; toast(r.n + '件を削除済みにしました。', 4000); findShapeless(); }, fail); });
  }
  function doAdopt() {
    var l = (SL || []).filter(function (o) { return o.on && o.pick; }), dup = {}, two = false; if (!l.length) { toast('結び付ける建物を選んでください。'); return; } l.forEach(function (o) { if (dup[o.pick]) two = true; dup[o.pick] = 1; }); if (two) { toast('同じ形に、2つ以上の建物を結び付けることはできません。', 4000); return; }
    var n = function (k) { return l.filter(function (o) { var c = o.c.filter(function (q) { return q.id === o.pick; })[0], t = !c || !c.live ? 'swap' : (o.b.rooms && c.live.rooms <= 1) ? 'merge' : 'keep'; return t === k; }).length; };
    modal('QGISの建物に結び付けますか?', '<div>' + l.length + '件を結び付けます。</div><div class="note" style="white-space:pre-line">' + 'IDと形をQGISのものにする: ' + n('swap') + '件\n二重を1つにまとめる(部屋を移す): ' + n('merge') + '件\n二重なのでQGIS側だけを残す: ' + n('keep') + '件\n\n名前・部屋・訪問の記録は残ります。IDの付け替えは、まとめて元に戻せません(前と後のIDは、変更の履歴に残ります)。' + '</div>', '結び付ける', function () {
      var items = l.map(function (o) { var c = o.c.filter(function (q) { return q.id === o.pick; })[0], p = SADO.innerPt(c.ps[0][0]); return { from: o.b.id, to: c.id, lat: p[0], lng: p[1] }; }), at = 0, st = { swap: 0, merge: 0, keep: 0 }, skip = [], step = function () { if (at >= items.length) return Promise.resolve(); var q = items.slice(at, at + 40); busy(true, '結び付けています… ' + at + ' / ' + items.length + '件'); at += 40; return api('adoptShapes', { items: q }).then(function (r) { ['swap', 'merge', 'keep'].forEach(function (k) { st[k] += r.st[k]; }); r.res.forEach(function (x) { if (x.skip) skip.push(x); }); return step(); }); };
      var fin = function (e) { var t = '結び付けました: IDと形 ' + st.swap + '件 / まとめた ' + st.merge + '件 / QGIS側を残した ' + st.keep + '件' + (skip.length ? '\n結び付けなかった建物: ' + skip.length + '件\n' + skip.map(function (x) { var o = l.filter(function (y) { return y.b.id === x.from; })[0]; return '　・' + (o ? o.b.name : x.from) + ': ' + x.skip; }).join('\n') : '') + (e ? '\n途中で止まりました。もう一度「探す」から続けられます。\n' + (e.message || e) : ''); C.ad = null; C.prog = null; SADO.refreshBootstrap(); api('getShapeless').then(function (r) { busy(false); SL = planShapeless(r.list); SL.noPt = r.noPt; drawShapeless(t); }, function () { busy(false); SL = []; drawShapeless(t); }); };
      step().then(function () { fin(); }, fin);
    }, 'primary');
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
      case 'anSkipOn': { var sk = val('anSkipSel'); if (!sk) { toast('区域を選んでください。'); break; } after(api('setStatsSkip', { areaId: sk, on: true }), '分析から外しました。', loadAnalysis); break; }
      case 'anSkipOff': after(api('setStatsSkip', { areaId: v, on: false }), '分析に数えるように戻しました。', loadAnalysis); break;
      case 'anView': AN.view = v; if (AN.last) drawAnalysis(AN.last[0], AN.last[1]); else loadAnalysis(); break;
      case 'editMode': close(); if (SADO.editToggle) SADO.editToggle(); break;
      case 'bkCat': B.cat = v; if (!isAptC(v)) B.scope = 'area'; B.id = ''; B.area = ''; C.bkB = null; drawBulk(); break;
      case 'tab': if (v === 'edit' && MODE !== 'edit') open('edit'); else go(v); break;
      case 'addArea': (function () { var cat = tab === 'edit' ? okCat(C.editCat) : val('newAreaCat'); C.cat = cat; after(api('addArea', { areaName: val('newAreaName'), category: cat }), '区域を追加しました。', function () { if (tab === 'edit') { C.ad = null; loadEdit(); } else refreshAreas(); }); })(); break;
      case 'importShape': doImportShape(); break;
      case 'layerOut': doLayerOut(v); break;
      case 'importRoad': doImportRoad(); break;
      case 'roadOut': doRoadOut(v); break;
      case 'importApt': doImportApt(); break;
      case 'fullOut': doFullOut(v); break;
      case 'importFrame': doImportFrame(); break;
      case 'frameInit': doFrameInit(); break;
      case 'frameFile': doFrameFile(); break;
      case 'frameOut': doFrameOut(v); break;
      case 'hideSel': doHideSel(); break;
      case 'shapeless': findShapeless(); break;
      case 'adopt': doAdopt(); break;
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
      case 'repGo': if (C.reports && C.reports[v]) { var rgo = C.reports[v]; close(); SADO.showReport(rgo); } break;
      case 'delReport': opt(function () { return api('deleteReport', { reportId: v }); }, null, function () {}, function () { var el = document.querySelector('[data-act="ad:delReport"][data-v="' + v + '"]'); var row = el && el.closest('.fxg'); if (row) { var cnt = document.querySelector('#adBody .cnt'); row.remove(); if (cnt) cnt.textContent = Math.max(0, (+cnt.textContent || 1) - 1); } }); break;
      case 'bulk': bulkRun(); break;
      case 'bkScope': B.scope = v; B.id = ''; B.area = ''; C.bkB = null; drawBulk(); break;
      case 'undoBulk': modal('元に戻す', '<div class="note">直前の一括クリアで消した記録を元に戻します。' + (C.last ? '<br>対象: ' + esc(C.last.scopeType === 'building' ? '建物 ' + C.last.scopeId : '区域「' + (areaName(C.last.scopeId) || C.last.scopeId) + '」') + '(' + esc(SADO.fmtLocal(C.last.executedAt).slice(5)) + ' に実行)' : '') + '<br>クリアのあとに入力された新しい記録は、そのまま残ります。</div>', '元に戻す', function () { after(api('undoBulk'), function (r) { return r.count + '件' + (r.handCount ? '・手書きメモ' + r.handCount + '本' : '') + 'を元に戻しました。' + (r.kept ? '(あとから入力された ' + r.kept + '件は、そのまま残しました)' : ''); }, function () { C.prog = null; if (SADO.forgetAreas) SADO.forgetAreas(); loadBulk(); }); }); break;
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
      case 'userPw': var me = SADO.S.user && SADO.S.user.loginId === v, pw = window.prompt('新しいパスワード(6文字以上)\n変更すると、' + (me ? 'この端末以外' : 'この人の端末') + 'は、すべてログアウトします。'); if (pw) after(api('updateUser', { loginId: v, password: pw }), function (r) { return 'パスワードを変更しました。' + (r && r.out ? (me ? 'ほかの端末' : 'この人の端末') + 'は、ログアウトしました。' : ''); }, null); break;
      case 'userDel': if (window.confirm('ユーザー「' + v + '」を削除します。よろしいですか？')) after(api('deleteUser', { loginId: v }), '削除しました。', function () { loadAccounts(true); }); break;
      case 'groupAdd': after(api('saveGroup', { groupName: val('ngName') }), '追加しました。', function () { bump(); loadAccounts(true); }); break;
      case 'groupDel': if (window.confirm('このグループを削除します。よろしいですか？')) after(api('deleteGroup', { groupId: v }), '削除しました。', function () { bump(); loadAccounts(true); }); break;
      case 'stGo': { var sg = document.getElementById('stg-' + v); if (sg) sg.scrollIntoView({ behavior: 'smooth', block: 'start' }); break; }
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
