/* 佐渡住宅GAS: 画面の中心部分。iOS12のSafariでも動くよう、古い書き方(optional chainingなし)で書いている */
(function () {
  'use strict';
  var CFG = window.APP_CONFIG || {};
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var S = { token: null, user: null, settings: null, areas: [], data: {}, geo: {}, frames: null, cur: null, online: navigator.onLine !== false, pending: 0, pub: null, mapReady: false, sheetBid: null };
  var APP_VER = 'v191'; // 画面の版(sw.js の VERSION・index.html の ?v= と同じ番号にする)
  var map, tileLayer, frameLayer, bLayer, posMarker, watchId = null, bShapes = {}, bPins = {}, bLabels = {};
  var SADO = window.SADO = { S: S, esc: esc, $: $ };

  // ---------- 端末内の保存(IndexedDB) ----------
  // 端末への保存。保存できないとき(保存を止めたブラウザ・空きがない・iPhone で画面を閉じている間に、保存場所との接続が切れたとき)は、
  // 1回つなぎ直し、それでもだめなら、画面を開いている間だけ mem に覚えておく(記録は、そのまま送れる)。失敗しても、呼んだ側は止まらない
  var idb = (function () {
    var db = null, opening = null, seq = 0, mem = { kv: {}, area: {}, geo: {}, queue: {} }, gone = { kv: {}, area: {}, geo: {}, queue: {} }; // gone: 消せなかったもの(消えたことにする)
    function open() {
      if (opening) return opening;
      opening = new Promise(function (res) {
        var r; try { if (!window.indexedDB) { res(); return; } r = indexedDB.open('sado-visit', 1); } catch (e) { res(); return; } // Cookie を止めたブラウザでは、触るだけでエラーになる
        r.onupgradeneeded = function () { var d = r.result; ['kv', 'area', 'geo'].forEach(function (n) { d.createObjectStore(n); }); d.createObjectStore('queue', { autoIncrement: true }); };
        r.onsuccess = function () { db = r.result; db.onclose = function () { db = null; }; res(); };
        r.onerror = function () { res(); };
      }).then(function () { opening = null; });
      return opening;
    }
    function once(store, mode, fn) {
      return new Promise(function (res, rej) {
        var t = db.transaction(store, mode), out = fn(t.objectStore(store));
        t.oncomplete = function () { res(out && out.result); };
        t.onerror = t.onabort = function () { rej(t.error || (out && out.error) || new Error('保存できませんでした。')); };
      });
    }
    function tx(store, mode, fn) { // 接続が切れていたら、1回だけつなぎ直す(3秒待っても開けなければ、あきらめる)
      var again = function () { return Promise.race([open(), new Promise(function (ok) { setTimeout(ok, 3000); })]).then(function () { if (!db) throw new Error('保存できません。'); return once(store, mode, fn); }); };
      if (!db) return again(); var d = db; return once(store, mode, fn).then(null, function (e) { if (e && e.name === 'QuotaExceededError') throw e; if (db === d) db = null; return again(); });
    }
    function copy(v) { return v === undefined ? v : JSON.parse(JSON.stringify(v)); }
    function keep(s, k, v) { mem[s][k] = { key: k, val: copy(v) }; delete gone[s][k]; }
    function add(s, v) { return tx(s, 'readwrite', function (st) { return st.add(v); }).then(null, function () { var k = 1e12 + (++seq); keep(s, k, v); return k; }); }
    function del(s, k) { delete mem[s][k]; if (k >= 1e12) return Promise.resolve(); return tx(s, 'readwrite', function (st) { return st['delete'](k); }).then(null, function () { gone[s][k] = 1; }); }
    function all(s) {
      return tx(s, 'readonly', function (st) { var out = [], c = st.openCursor(); c.onsuccess = function () { var cur = c.result; if (cur) { out.push({ key: cur.key, val: cur.value }); cur['continue'](); } }; return { get result() { return out; } }; }).then(null, function () { return []; })
        .then(function (l) { return l.filter(function (x) { return !gone[s][x.key]; }).concat(Object.keys(mem[s]).map(function (k) { return { key: mem[s][k].key, val: copy(mem[s][k].val) }; })); });
    }
    return {
      open: open, all: all, add: add, del: del,
      get: function (s, k) { if (mem[s][k]) return Promise.resolve(copy(mem[s][k].val)); if (gone[s][k]) return Promise.resolve(undefined); return tx(s, 'readonly', function (st) { return st.get(k); }).then(null, function () { return undefined; }); },
      set: function (s, k, v) { return tx(s, 'readwrite', function (st) { return st.put(v, k); }).then(function () { delete mem[s][k]; delete gone[s][k]; }, function () { keep(s, k, v); }); },
      swap: function (s, k, v) { // 古いものを消して、新しいものを足す。1回で行う(間で画面が閉じられても、記録がなくならない)
        if (k >= 1e12) return add(s, v).then(function (n) { delete mem[s][k]; return n; });
        return tx(s, 'readwrite', function (st) { st['delete'](k); return st.add(v); }).then(null, function () { return add(s, v).then(function (n) { return del(s, k).then(function () { return n; }); }); });
      },
      clear: function (s) { mem[s] = {}; gone[s] = {}; return tx(s, 'readwrite', function (st) { return st.clear(); }).then(null, function () {}); },
      ok: function () { return !!db; }, // 端末に保存できるか
      loose: function () { return Object.keys(mem.queue).length; }, // 端末に保存できていない記録の数
      settle: function () { // 保存できるようになっていたら、mem の記録を端末に移す
        var ks = Object.keys(mem.queue); if (!ks.length) return Promise.resolve(); return ks.reduce(function (p, k) { return p.then(function () { var x = mem.queue[k]; if (!x) return; return tx('queue', 'readwrite', function (st) { return st.add(x.val); }).then(function () { delete mem.queue[k]; }); }); }, Promise.resolve()).then(null, function () {});
      }
    };
  })();
  SADO.idb = idb;

  // ---------- 通信 ----------
  // 読み込み中の表示(旧GASと同じ): 通信が0.25秒以上かかるときだけ、画面全体にくるくるを出す。裏で動く通信(送信・進み具合・自動更新)では出さない
  var loadN = 0, loadT = null, QUIET = { sync: 1, getProgress: 1, getBootstrap: 1 };
  function loadingOn() { loadN++; if (loadN === 1) { clearTimeout(loadT); loadT = setTimeout(function () { var e = $('#loading'); if (e && loadN > 0 && !document.getElementById('adMask')) { applyLogo($('#loadLogo')); e.classList.remove('hidden'); } }, 250); } }
  function loadingOff() { loadN = Math.max(0, loadN - 1); if (!loadN) { clearTimeout(loadT); var e = $('#loading'); if (e) e.classList.add('hidden'); } }
  SADO.applyLogo = function (el) { applyLogo(el); }; SADO.applySettingsNow = function () { applySettings(); };
  function applyLogo(el) {
    if (!el) return; var lg = S.settings || {}, m = lg.logoMode, im = lg.logoImage;
    if (!m) { try { var L = JSON.parse(localStorage.getItem('sado-logo') || '{}'); m = L.m; im = L.i; } catch (e) {} }
    if (m === 'custom' && im) { el.className = 'bootimg'; el.style.backgroundImage = 'url(' + im + ')'; } else { el.className = 'spin'; el.style.backgroundImage = ''; }
  }
  // 混雑(GAS の「同時に動ける処理は30件まで」の上限など)で失敗したら、少しランダムに待って自動でやり直す。
  // サーバーが BUSY と答えたとき(何もしていない)は、どの操作もやり直す。通信そのものが失敗したとき(端末は電波につながっている)は、
  // 同じ内容を2回送っても困らない操作(読み込み・訪問記録の送信・ログインなど)だけやり直す。やり直しても失敗したら、今までどおり(オフライン扱いなど)
  var RETRY_NET = /^(get|sync$|login$|logout$|saveMyPrefs$|shapePut$|shapeBase$|roadPut$|origPut$|putLayerRooms$|putLayerBuildings$|hideBuildings$|addLayerBuildings$|grayBuildings$|restoreEdits$|finishEdits$|aptPool$)/, busyT = 0;
  function delay(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  function api(action, params, quiet) {
    var q = quiet || QUIET[action], n = 0, max = q ? 2 : 3; if (!q) loadingOn();
    var go = function () {
      var tk = S.token;
      return api0(action, params).then(null, function (e) {
        if (e && e.expired && tk && action !== 'logout' && S.token === tk) sessionExpired(); // どの操作のときでも、ログインが切れていたらログイン画面に戻す(以前は、区域の自動更新や管理の操作では気づかなかった)
        var late = e && e.net && e.cause0 === 'timeout' && action === 'sync'; // 訪問記録の送信に答えが返らない(GAS の中で止まった): 同じ内容を送り直しても二重にならないので、やり直す
        var busy = e && (e.busy || (e.net && (late || e.cause0 !== 'timeout') && navigator.onLine !== false && RETRY_NET.test(action)));
        if (busy && n < max) {
          n++; if (!q && Date.now() - busyT > 4000) { busyT = Date.now(); toast('混み合っています。自動でやり直しています…', 3000); }
          return delay(n === 1 ? 600 + Math.random() * 1800 : n === 2 ? 2500 + Math.random() * 3500 : 6000 + Math.random() * 6000).then(go);
        }
        if (e && e.net && !(late && navigator.onLine !== false)) setOnline(false); // 送信の答えが遅いだけのときは、オフライン扱いにしない(送信待ちに残り、30秒ごとに送り直す)
        throw e;
      });
    };
    return go().then(function (r) { if (!q) loadingOff(); return r; }, function (e) { if (!q) loadingOff(); throw e; });
  }
  // 答えが返らないまま固まった通信を、いつまでも待たない(スマホで画面を閉じた・電波が切り替わったとき)。書き込みは、GASの処理の上限(6分)を過ぎるまでは待つ
  var LIM = { get: 120000, put: 390000, sync: 60000 }; SADO.apiLimit = LIM;
  // 訪問記録の送信は、約60秒で見切って送り直す(まれに GAS が6分間止まったままになるため)。件数や大きさに応じて少し延ばす。
  // 送り直しても困らないもの(訪問状況・メモ、手書きメモ、番号を付けた報告)だけのとき。拒否・注意の印や建物の名前は、遅れて届いた古い内容で上書きしないよう、今までどおり長く待つ
  // ---- 端末の時計のずれ ----
  // 入力の新しさは時刻で比べるので、時計がずれた端末があると、正しい入力が「古い」とみなされて捨てられる。サーバーの時刻と比べ、30秒より大きくずれているときだけ直す(それより小さいずれは、通信の時間と見分けられないので触らない)
  var clk = { off: 0, known: false, rtt: 0, mid: 0 };
  function clockSample(t0, t1, st) {
    var rtt = t1 - t0, mid = st - (t0 + t1) / 2; if (!isFinite(mid) || rtt < 0) return;
    if (clk.known && rtt >= clk.rtt && Math.abs(mid - clk.mid) <= (rtt + clk.rtt) / 2 + 5000) return; // いちばん速かった通信で決める。大きく変わったとき(端末の時計が直されたとき)は、決め直す
    clk = { off: Math.abs(mid) - rtt / 2 > 30000 ? Math.round(mid) : 0, known: true, rtt: rtt, mid: mid };
  }
  var OPT = ['t', 'ts', 'tm', 'tk']; // 時刻: t 全体 / ts 訪問状況 / tm メモ / tk 印
  function clockFix(op) { // まだずれが分からないとき(電波がないまま開いたとき)に入力したものは、送るときに直す
    if (op.type !== 'status' || op.k || !clk.off) return op; var m = {}; for (var x in op) m[x] = op[x];
    OPT.forEach(function (f) { var ms = Date.parse(m[f]); if (isFinite(ms)) m[f] = new Date(ms + clk.off).toISOString(); }); m.k = 1; return m;
  }
  SADO._clock = { sample: clockSample, fix: clockFix, get: function () { return clk; } }; // 動作確認用
  function syncLimit(ops, size) {
    var g = Number(String((S.settings && S.settings.gasVersion) || '').replace(/\D/g, '')) || 0;
    var quick = (ops || []).every(function (o) { return o && ((o.type === 'status' && (o.mark === undefined || g >= 172)) || (g >= 162 && (o.type === 'hand' || (o.type === 'report' && o.rid)))); });
    return quick ? Math.min(LIM.put, LIM.sync + (ops || []).length * 1000 + Math.round((size || 0) / 20)) : LIM.put;
  }
  SADO._syncLimit = syncLimit; // 動作確認用
  function limited(url, opt, ms) {
    var ac = null, tm; try { ac = window.AbortController ? new AbortController() : null; if (ac) opt.signal = ac.signal; } catch (e) {}
    var over = new Promise(function (ok, ng) { tm = setTimeout(function () { ng(new Error('timeout')); try { if (ac) ac.abort(); } catch (e) {} }, ms); });
    return Promise.race([fetch(url, opt).then(function (r) { return r.json(); }), over]).then(function (j) { clearTimeout(tm); return j; }, function (e) { clearTimeout(tm); throw e; });
  }
  function api0(action, params) {
    if (!CFG.apiUrl) return Promise.reject(Object.assign(new Error('config.js に GAS のURL(apiUrl)が設定されていません。'), { server: true }));
    var body = { action: action, token: S.token };
    for (var k in (params || {})) body[k] = params[k];
    var js = JSON.stringify(body), t0 = Date.now();
    return limited(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: js }, /^get/.test(action) ? LIM.get : action === 'sync' ? syncLimit(body.ops, js.length) : LIM.put)
      .then(function (j) {
        if (!j.ok) { var e = new Error(j.error === 'BUSY' ? '混み合っています。少し待ってから、もう一度お試しください。' : j.error === 'BUSY_UNSURE' ? '混み合っていて、最後まで終わったか確かめられませんでした。画面を開き直して結果を確かめてから、必要ならもう一度お試しください。' : j.error); e.server = true; if (j.error === 'BUSY') e.busy = true; if (j.error === 'SESSION_EXPIRED') { e.expired = true; e.message = 'ログインが切れました。もう一度ログインしてください。'; } throw e; } // BUSY_UNSURE: 処理の途中で混んだ(一部は書けたかもしれない)ので、自動ではやり直さない
        setOnline(true); if (j.data && j.data.serverTime) clockSample(t0, Date.now(), Date.parse(j.data.serverTime)); if (!/^get/.test(action) && !QUIET[action] && SADO.adminInvalidate) SADO.adminInvalidate(); return j.data; // 書き込みのあとは、管理画面が覚えていた古いデータを捨てる
      }, function (err) { var e = new Error('通信できませんでした(電波が弱いか、サーバーが混み合っています)。少し待ってから、もう一度お試しください。'); e.net = true; e.cause0 = String(err && err.message || err); throw e; }); // 通信の失敗(電波がない・サーバーが混雑して答えを返せない など)。オフラインにするかは api() が決める
  }
  SADO.api = api;
  function setOnline(v) {
    if (S.online !== v) {
      S.online = v; updateBadge(); waitNote(); if (v) setTimeout(flush, 300 + Math.random() * 2700); // 電波が戻ったとき、全員が同じ瞬間に送らないよう、0.3〜3秒ずらす
      // 圏外のときは、端末に保存できる地図(地理院タイル)に自動で切り替える。電波が戻ったら元の地図へ
      try { if (typeof tileLayer !== 'undefined' && tileLayer && tileLayer.setUrl && S.settings) setTile(tileDef(v ? effSrc() : 'gsipale')); } catch (e) {}
    }
  }
  var toastTimer;
  function toast(msg, ms) { var t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.classList.add('hidden'); }, ms || 3500); }
  SADO.progBar = progBar; SADO.progLegend = progLegend; SADO.fmtJa = fmtJa; SADO.stColor = stColor; SADO.statusList = statusList;
  SADO.toast = toast;
  function today() { var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; }; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); }
  SADO.today = today;

  // ---------- 起動 ----------
  function applyPrefs(p) {
    p = p || {};
    document.documentElement.setAttribute('data-font', String(p.font) === '1' ? '2' : (p.font || '3')); // 文字サイズは旧GASと同じ 2〜7(小・標準・大・特大・超特大・最大)。古い設定の1は2として扱う
    document.documentElement.setAttribute('data-ui', p.ui === '3' ? '3' : '1'); // テーマ2は廃止(以前テーマ2にしていた人は、テーマ1になる)
    var th = p.theme || 'auto', dark = th === 'dark' || (th === 'auto' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
  }
  // 端末の好み(文字の大きさ・テーマなど)。中身が変わっていなければ、読み直し(JSONの解析)をしない。呼んだ側が書き換えても困らないよう、写しを返す
  var prefC = { raw: null, obj: {} };
  function getPrefs() {
    var raw = '{}'; try { raw = localStorage.getItem('sado-prefs') || '{}'; } catch (e) {}
    if (raw !== prefC.raw) { var o = {}; try { o = JSON.parse(raw) || {}; } catch (e) { o = {}; } prefC = { raw: raw, obj: o }; }
    var c = {}, k; for (k in prefC.obj) c[k] = prefC.obj[k]; return c;
  }
  var SYNC_PREFS = { font: 1, theme: 1, ui: 1, input: 1, houseTap: 1, onlyMine: 1 };
  var prefAt = {}; // 設定を変えた時刻。変えたあとに届いた古い答えで、元に戻さないため(保存できていない間は、ずっと手元を優先する)
  function setPref(k, v) {
    if (SYNC_PREFS[k]) prefAt[k] = Infinity;
    var p = getPrefs(); p[k] = v; try { localStorage.setItem('sado-prefs', JSON.stringify(p)); } catch (e) {} applyPrefs(p);
    if (SYNC_PREFS[k] && S.token && S.online) { var o = {}; o[k] = v; api('saveMyPrefs', { values: o }, true).then(function () { if (String(getPrefs()[k]) === String(v)) prefAt[k] = Date.now(); }, function () {}); } // アカウントごとに保持する
  }
  // ログインしたアカウントの好みの設定を、この端末へ反映する(アカウントを替えたら、そのアカウントの設定になる)
  function mergePrefs(sv, t0) { // t0: この設定を聞きに行った時刻
    if (!sv || typeof sv !== 'object') return;
    var p = getPrefs(), k, ch = false; for (k in SYNC_PREFS) if (sv[k] !== undefined && p[k] !== sv[k] && !(prefAt[k] && prefAt[k] >= (t0 || 0))) { p[k] = sv[k]; ch = true; }
    if (ch) { try { localStorage.setItem('sado-prefs', JSON.stringify(p)); } catch (e) {} applyPrefs(p); }
  }
  function hasCaches() { try { return !!window.caches; } catch (e) { return false; } }
  // キャッシュの一括削除(地図・アプリ本体・保存した区域データ)。まだ送れていない訪問の記録と、ログインは消さない
  function clearCache() {
    var go = function () {
      toast('キャッシュを削除しています…', 8000);
      var jobs = []; try { localStorage.removeItem('sado-tiles-done'); localStorage.removeItem('sado-logo-cache'); } catch (e) {}
      if (hasCaches()) jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches['delete'](k); })); }));
      jobs.push(idb.clear('area'), idb.clear('geo'), idb.del('kv', 'bootstrap'), idb.del('kv', 'frames'), idb.del('kv', 'frames2'), idb.del('kv', 'frm'), idb.del('kv', 'names'), idb.del('kv', 'pub')); try { localStorage.removeItem('sado-fsig-frames'); localStorage.removeItem('sado-fsig-frames2'); } catch (e) {}
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) { return Promise.all(rs.map(function (r) { return r.unregister(); })); }));
      Promise.all(jobs.map(function (j) { return Promise.resolve(j)['catch'](function () {}); })).then(function () { location.reload(); });
    };
    if (!S.online) { toast('電波のあるところで実行してください。(消すと、圏外では開けなくなります)', 5000); return; }
    if (!window.confirm('キャッシュを削除して、最新の状態に更新します。保存した地図もすべて消えます。\n(まだ送れていない記録とログインは消えません)\n続けますか？')) return;
    (S.pending ? flush() : Promise.resolve()).then(go, go);
  }
  // 名前と所属グループ「admin　　/ヘルモン」。ホーム・各メニュー・管理メニューで同じ表示にする
  function userBox() {
    var u = S.user || {}, g = String(u.groupName || '').replace(/グループ$/, '');
    return '<div class="menu-user-box"><div class="grow"><div class="un">' + esc(u.displayName || '') + '</div></div>' + (g ? '<div class="uh gright">' + esc(g) + '</div>' : '') + '</div>';
  }
  // ヘッダーの右側に出す、ユーザー名 / グループ名(狭い画面では、次の行の右端に回る)
  function userInline() {
    var u = S.user || {}, g = String(u.groupName || '').replace(/グループ$/, '');
    return '<div class="mhuser"><b>' + esc(u.displayName || '') + '</b>' + (g ? '<span class="mhsl"> / </span><span>' + esc(g) + '</span>' : '') + '</div>';
  }
  SADO.userBox = userInline; SADO.userInline = userInline;
  function houseMode() { return 'sheet'; } // 一軒家も「ウィンドウで選ぶ」に固定(設定項目はなくした)

  // iPhone・iPad の Safari は、ページの拡大禁止の指定を無視して、2本指で画面全体を拡大・縮小してしまう。
  // その合図(gesturestart など)を止めて、UIが拡大されないようにする(地図の拡大・回転は、別のタッチ操作で処理しているので影響しない)
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (n) { document.addEventListener(n, function (e) { e.preventDefault(); }, { passive: false }); });
  function boot() {
    applyPrefs(getPrefs());
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js')['catch'](function () {});
    window.addEventListener('online', function () { setOnline(true); probe(); });
    // 電波が戻ったのに「オフライン」のままになるのを防ぐ: オフラインの間は、数秒おきに、サーバーへ軽い問い合わせをして、通じたら自動で復帰する
    var probing = false;
    function probe() {
      if (S.online || probing || !CFG.apiUrl) return; probing = true;
      limited(CFG.apiUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ action: 'getPublicInfo' }) }, 30000)
        .then(function () { probing = false; setOnline(true); }, function () { probing = false; });
    }
    (function probeLoop() { probe(); setTimeout(probeLoop, 4000 + Math.random() * 3000); })(); // 4〜7秒おき(端末ごとにずらす)
    window.addEventListener('offline', function () { setOnline(false); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) { probe(); setTimeout(flush, 300 + Math.random() * 2200); } }); // アプリを画面に戻したときも、少しずらして送る
    setTimeout(function () { setInterval(function () { if (idb.loose() && !flushing) idb.settle(); if (S.token) flush(); }, 30000); }, Math.random() * 30000); // 30秒ごとの送り直しも、端末ごとに時刻をずらす
    document.addEventListener('click', onClick); document.addEventListener('focusin', function (ev) { if (ev.target && ev.target.id === 'hdrQ') nmLoad(); }); // 検索欄を押したら、建物の名前の一覧を用意しておく
    idb.open().then(function () { return Promise.all([idb.get('kv', 'session'), idb.get('kv', 'bootstrap'), idb.get('kv', 'pub'), idb.get('kv', 'frames'), idb.get('kv', 'frm')]); }).then(function (r) {
      S.pub = r[2] || null; if (r[4] && r[4].v && r[4].m) { setFrm(r[4]); if (r[3]) { idb.del('kv', 'frames'); idb.del('kv', 'frames2'); } /* 移す前の枠の控えが残っていれば片づける */ } else S.frames = r[3] || null;
      if (r[0] && r[0].token) {
        S.token = r[0].token; S.user = r[0].user;
        if (r[1]) { S.settings = r[1].settings; S.areas = r[1].areas; applySettings(); S.bootCopy = r[1]; }
        S.areasLoading = !(r[1] && r[1].areas && r[1].areas.length);
        enterApp();
      } else showLogin();
    })['catch'](function (e) { $('#boot').textContent = '起動に失敗しました: ' + e.message; });
  }

  function showLogin() {
    $('#boot').classList.add('hidden'); $('#appScreen').classList.add('hidden'); $('#nav').classList.add('hidden'); $('#home').classList.add('hidden'); $('#menu').classList.add('hidden'); $('#loginScreen').classList.remove('hidden');
    var apply = function (pub) { S.pub = pub; $('#loginTitle').textContent = pub.appTitle || '佐渡住宅GAS'; $('#loginNote').textContent = ''; };
    api('getPublicInfo').then(function (pub) { idb.set('kv', 'pub', pub); apply(pub); }, function (e) {
      if (S.pub) apply(S.pub); else $('#loginMsg').textContent = e.server ? e.message : '最初の1回は、電波のあるところで開いてください。';
    });
  }
  function afterLogin(r) {
    S.token = r.token; S.user = r.user;
    return idb.set('kv', 'session', { token: r.token, user: r.user }).then(function () {
      $('#loginScreen').classList.add('hidden'); $('#boot').classList.remove('hidden');
      return api('getBootstrap', { fv: frmV() }, true).then(function (b) { takeFrames(b); S.settings = b.settings; S.areas = b.areas; S.user = b.user; prefAt = {}; mergePrefs(b.prefs); S.bootAt = Date.now(); applySettings(); saveBoot(b); }, function () {}).then(function () { S.areasLoading = false; enterApp(); });
    });
  }
  function doLogin() {
    $('#loginMsg').textContent = '';
    api('login', { loginId: $('#loginId').value, password: $('#loginPw').value }).then(afterLogin, function (e) { $('#loginMsg').textContent = e.message; });
  }
  function logout() {
    var go = function () { S.token = null; S.user = null; S.cur = null; idb.del('kv', 'session').then(function () { location.reload(); }); };
    if (S.online) api('logout').then(go, go); else go();
  }

  function enterApp() {
    $('#loginScreen').classList.add('hidden'); $('#appScreen').classList.remove('hidden'); $('#nav').classList.remove('hidden');
    // 読み込みが終わるまで、全画面の「読み込み中」を出したままにする(最長6秒)
    S.bootHold = true; clearTimeout(S.bootT); S.bootT = setTimeout(bootDone, 6000);
    $('#hdrTitle').textContent = (S.settings && S.settings.appTitle) || '佐渡住宅GAS';
    initMap(); updateTitle(); renderLegend(); showNav(); if (SADO.onEnter) SADO.onEnter(canEditMode()); loadStaff();
    if (!S.bootAt || Date.now() - S.bootAt > 4000) { var rb = refreshBootstrap(); rb.then(bootDone, bootDone); } else { schedulePrefetch(); bootDone(); } countPending().then(function (n) { if (n) setTimeout(flush, 1000 + Math.random() * 3000); }); /* 前に送れなかった記録があれば、30秒ごとの送り直しを待たずに送る */ if (!idb.ok()) toast('このブラウザでは、記録を端末に保存できません(プライベートモードなど)。電波のあるところで使ってください。', 7000); if (isAdmin()) setTimeout(function () { if (SADO.prefetchAdmin) SADO.prefetchAdmin(); }, 1500);
    loadFrames(); loadParentFrames(); goHome();
  }
  // 管理・編集の画面のコード(admin.js・edit.js)は、区域係と編集者の端末だけで読み込む(奉仕者の端末では通信しない)
  var staffP = null;
  function loadStaff() {
    if (!canEditMode()) return Promise.resolve(false);
    if (staffP) return staffP;
    var one = function (src) { return new Promise(function (ok, ng) { var sc = document.createElement('script'); sc.src = src + '?v=' + APP_VER; sc.onload = function () { ok(); }; sc.onerror = function () { ng(new Error(src)); }; document.head.appendChild(sc); }); };
    staffP = one('admin.js').then(function () { return one('edit.js'); }).then(function () { if (SADO.onEnter) SADO.onEnter(canEditMode()); showNav(); return true; }, function () { staffP = null; return false; });
    return staffP;
  }
  SADO.loadStaff = loadStaff;
  function bootDone() { S.bootHold = false; clearTimeout(S.bootT); var e = $('#boot'); if (e) e.classList.add('hidden'); }
  // 起動データを端末に保存する(次に開いたとき、版を送って「変わった?」だけ確かめる)
  function saveBoot(b) { S.bootCopy = { settings: b.settings, areas: b.areas, user: b.user, prefs: b.prefs, ver: b.ver || '', loginId: b.user && b.user.loginId }; idb.set('kv', 'bootstrap', S.bootCopy); }
  function refreshBootstrap() {
    var cp = S.bootCopy, prm = cp && cp.ver && cp.user && S.user && cp.loginId === S.user.loginId ? { ifVer: cp.ver } : {}; prm.fv = frmV(); // 変わっていなければ、サーバーは「同じ」とだけ返す(以前は毎回 約270KB を受け取っていた)
    var t0 = Date.now(); return api('getBootstrap', prm).then(function (b) {
      if (b) { warmSoon(b.warm); delete b.warm; if (takeFrames(b) && S.fitInit) setTimeout(S.fitInit, 0); } // 枠がはじめて届いた: 起動時の地図の位置を合わせ直す
      if (b && b.same) b = { settings: cp.settings, areas: cp.areas, user: cp.user, prefs: cp.prefs, ver: cp.ver, same: true };
      S.settings = b.settings; S.areas = b.areas; S.user = b.user; mergePrefs(b.prefs, b.same ? 0 : t0); applySettings(); S.areasLoading = false; schedulePrefetch();
      if (!b.same) saveBoot(b); if (!frSrv() && !S.frames) { loadFrames(); loadParentFrames(); }
      if (S.cur) updateTitle(); else $('#hdrTitle').textContent = b.settings.appTitle || '佐渡住宅GAS'; // 区域を開いているときは、区域名のままにする
      renderLegend(); drawFrames(); showNav(); loadStaff();
      if (S.cur) { var a = areaById(S.cur); if (a && S.data[S.cur]) { S.data[S.cur].area = a; drawBuildings(); renderSheet(); if ((S.merged ? S.kids || [] : [S.cur]).some(wantShape)) SADO.reloadCur(true); } }
      if (!$('#home').classList.contains('hidden')) renderHome();
      try { if (cfg('onboardingHelpEnabled', false) && !localStorage.getItem('sado-help-seen')) { localStorage.setItem('sado-help-seen', '1'); openMenu('prefs'); } } catch (e2) {}
    }, function (e) { S.areasLoading = false; if (!$('#home').classList.contains('hidden')) renderHome(); if (e.expired) sessionExpired(); });
  }
  // サーバーの控え(全区域のデータと建物の形)がないときは、裏で作ってもらう。1人が作れば、ほかの人もどの区域もすぐ開ける。
  // need: 1=区域 2=形 3=両方(サーバーの warmNeed_)。続けて何度も頼まないよう、3分は空ける
  var warmAt = 0;
  function warmSoon(need, soon) {
    if (!need || !S.token || !S.online || Date.now() - warmAt < 180000) return; warmAt = Date.now();
    setTimeout(function () { var one = function (part) { return api('warmCaches', { part: part }, true).then(null, function () {}); }; (need & 1 ? one('areas') : Promise.resolve()).then(function (r) { if ((need | ((r && r.need) || 0)) & 2) return one('shapes'); }); }, soon ? 300 : 1500 + Math.random() * 6000); // みんなが同時に開いたときに重ならないよう、ばらつかせる
  }
  // 使う区域のデータを、先に端末へ取っておく(奉仕者は自分に許された区域、管理者は使用中の区域と管理画面のデータも)。電波が弱くても、すぐ開ける
  var pfT = null;
  function schedulePrefetch() { clearTimeout(pfT); pfT = setTimeout(prefetchAreas, 800 + Math.random() * 2200); } // 起動の直後に全員が同時に読まないよう、0.8〜3秒ずらす
  function prefetchAreas() {
    if (!S.token || !S.online || S.pf) return;
    var todo = visibleAreas().filter(function (a) { return !a.isParent && a.inUse && !S.data[a.areaId]; }).map(function (a) { return a.areaId; });
    if (isAdmin() && SADO.prefetchAdmin) SADO.prefetchAdmin();
    if (!todo.length) return;
    S.pf = true; loadProg();
    // 端末に保存してある区域のデータ(と版)を先に読み、サーバーには「この版から変わった?」を8区域ずつまとめて、1回ずつ順番に聞く
    // (以前は区域ごとに1回、3つ同時に読んでいた。全員が同時に開くと GAS の同時実行の上限に当たりやすかった)。変わっていない区域は、サーバーもシートを読まずに答える
    Promise.all(todo.map(function (id) { return areaGet(id).then(function (d) { if (d && !S.data[id]) S.data[id] = d; }, function () {}); })).then(function () {
      var i = 0;
      function next() {
        if (i >= todo.length || !S.online || !S.token) return Promise.resolve();
        var ids = todo.slice(i, i + 8); i += 8;
        return api('getAreaDataMany', { items: ids.map(function (id) { return askItem(id); }) }, true).then(function (r) {
          if (r) warmSoon(r.warm, 1); var res = (r && r.results) || {};
          return Promise.all(ids.map(function (id) {
            var d = res[id]; if (!d || d.error) return null;
            if (d.same) { if (S.data[id]) S.data[id]._loaded = Date.now(); takeShapes(id, d); return null; }
            if ((S.merged && S.kids && S.kids.indexOf(id) >= 0) || (S.sheetBid && draftCount() && id === S.cur)) return null; // 開いて入力中の区域は上書きしない(自動更新に任せる)
            takeShapes(id, d); d._loaded = Date.now(); S.data[id] = d; dataRev++; return idb.set('area', id, d).then(function () { return applyQueue(id); });
          }));
        }, function () {}).then(next);
      }
      return next();
    }).then(function () { S.pf = false; }, function () { S.pf = false; });
  }
  function sessionExpired() { if (!S.token) return; toast('ログインが切れました(30日たった、またはパスワードが変わりました)。もう一度ログインしてください。未送信の記録は端末に残っています。', 8000); S.token = null; idb.del('kv', 'session').then(function () { showLogin(); }); }
  // 区域をIDで探す。毎回すべての区域を順に見ると遅いので、IDと位置の対応表を作っておき、表が古くなっていたら作り直す
  var aIdx = { arr: null, m: {} };
  function areaById(id) {
    var L0 = S.areas || [], i = aIdx.arr === L0 ? aIdx.m[id] : undefined;
    if (i !== undefined && L0[i] && L0[i].areaId === id) return L0[i];
    for (var j = 0; j < L0.length; j++) if (L0[j].areaId === id) { var m = {}; for (var q = 0; q < L0.length; q++) m[L0[q].areaId] = q; aIdx = { arr: L0, m: m }; return L0[j]; }
    return null;
  }
  function statusList() { var l = (S.settings && S.settings.statusList); if (l) { if (!l._n) { l = l.map(function (x) { var y = {}; for (var k in x) y[k] = x[k]; y.label = String(x.label || '').replace(/^留守[(（]1回目[)）]$/, '留守1').replace(/^留守[(（]2回目[)）]$/, '留守2'); return y; }); l._n = 1; S.settings.statusList = l; } return l; } return [{ id: 'unvisited', label: '未訪問', visited: false, done: false }, { id: 'met', label: '会えた', visited: true, done: true }]; }
  // ---------- 動作設定の反映(訪問状況の色・入力スタイル・ピンの影など) ----------
  var DEF_COL = { unvisited: '#9aa0a6', met: '#188038', absent1: '#ef6c00', absent2: '#c2410c', vacant: '#6b7280' };
  function stColor(x) { return (x && x.color) || DEF_COL[x && x.id] || '#6b7280'; }
  function hexA(c, a) { var n = parseInt(String(c).replace('#', ''), 16) || 0; return 'rgba(' + (n >> 16 & 255) + ',' + (n >> 8 & 255) + ',' + (n & 255) + ',' + a + ')'; }
  function cfg(k, d) { var v = S.settings && S.settings[k]; return v === undefined || v === null ? d : v; }
  function inputTheme() { var p = getPrefs(); return String(p.input || cfg('inputTheme', '3')); }
  function applySettings() {
    var css = '', l = statusList();
    l.forEach(function (x) {
      var c = stColor(x), i = x.id;
      css += '.room.st-' + i + '{border-left-color:' + c + '}' + '.room.st-' + i + '{background:' + hexA(c, 0.22) + '}#sheet .fgrid .room.st-' + i + ':not(.mk-reject):not(.mk-caution){border-left-color:' + c + '}'; // 部屋のカードの背景と左端の線 = 訪問状況の色(拒否・注意の部屋は、線も枠の色)
      css += '.chip.s-' + i + '.on,.sp-btn.sp-' + i + '.on{background:' + c + ';border-color:' + c + ';color:#fff}.pseg-' + i + '{background:' + c + '}.pchip-' + i + '{background:' + hexA(c, 0.16) + ';color:' + c + '}';
    });
    var el = document.getElementById('stCss'); if (!el) { el = document.createElement('style'); el.id = 'stCss'; document.head.appendChild(el); }
    el.textContent = css;
    try { var lg = S.settings || {}; localStorage.setItem('sado-logo', JSON.stringify({ m: lg.logoMode, i: lg.logoImage })); } catch (e) {}
    var de = document.documentElement;
    de.classList.toggle('no-pin-shadow', cfg('pinShadowEnabled', true) === false);
    // 選んだ区域の外を覆う面の濃さ(管理メニュー → 動作設定)。ダーク・航空写真では、明るい画面より少し薄くする(以前の 0.58・0.5・0.45 と同じ比率)
    var vo = Math.max(0, Math.min(90, Number(cfg('veilOpacity', 60)))) / 100; if (!isFinite(vo)) vo = 0.6;
    de.style.setProperty('--veil-l', String(vo)); de.style.setProperty('--veil-d', String(Math.round(vo * 83) / 100)); de.style.setProperty('--veil-s', String(Math.round(vo * 75) / 100));
    de.setAttribute('data-input', inputTheme()); tileSync(); arLater(150);
    try { if (typeof tileLayer !== 'undefined' && tileLayer && S.settings) { var td0 = tileDef(effSrc()); if (tileLayer.setUrl && tileLayer._url !== td0.url) setTile(td0); } } catch (e) {}
    try { if (SADO.MapRot && SADO.MapRot.setEnabled) SADO.MapRot.setEnabled(cfg('mapRotationEnabled', true) !== false); } catch (e) {}
  }
  function statusOf(id) { var l = statusList(); for (var i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return l[0]; }

  // ---------- 地図 ----------
  function effSrc() { var v = S.tileOverride || (S.settings && S.settings.mapTileSource) || 'gsipale'; return v === 'gsi' ? 'gsipale' : v; } // 標準の地理院地図はやめて、pale(薄い色)を「国土地理院」として使う(古い設定の 'gsi' はpaleとして扱う)
  var TILE_LIST = [['osm', 'OpenStreetMap'], ['gsiphoto', '航空写真'], ['gsipale', '国土地理院']];
  var TILE_SW = {"osm": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" fill=\"#f4f1ea\"/><path d=\"M0 0h26c-4 12 6 18 2 30S10 44 0 46Z\" fill=\"#a9dcf5\"/><path d=\"M40 0h24v26c-8 2-16-4-18-12S42 6 40 0Z\" fill=\"#b8e0c0\"/><path d=\"M0 64 64 20\" stroke=\"#fff\" stroke-width=\"9\"/><path d=\"M0 64 64 20\" stroke=\"#e5b858\" stroke-width=\"3\"/><path d=\"M30 0 38 64\" stroke=\"#fff\" stroke-width=\"5\"/></svg>", "gsiphoto": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" fill=\"#58694a\"/><path d=\"M0 0h30L0 34Z\" fill=\"#6f7f5c\"/><path d=\"M64 64H28l36-34Z\" fill=\"#43523a\"/><path d=\"M0 52C20 46 40 30 64 14\" stroke=\"#9c9a92\" stroke-width=\"9\" fill=\"none\"/><path d=\"M0 52C20 46 40 30 64 14\" stroke=\"#d8d6cf\" stroke-width=\"1.5\" stroke-dasharray=\"5 4\" fill=\"none\"/></svg>", "gsi": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" fill=\"#f6f2e4\"/><rect x=\"0\" y=\"0\" width=\"22\" height=\"64\" fill=\"#e9f0d4\"/><path d=\"M0 46 64 22\" stroke=\"#f4b04a\" stroke-width=\"6\"/><path d=\"M32 0 40 64\" stroke=\"#fff\" stroke-width=\"5\"/><path d=\"M0 18h64\" stroke=\"#d9d2bd\" stroke-width=\"2\"/><rect x=\"42\" y=\"30\" width=\"9\" height=\"7\" fill=\"#d9a89a\"/><rect x=\"48\" y=\"44\" width=\"8\" height=\"7\" fill=\"#d9a89a\"/></svg>", "gsipale": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" fill=\"#eceff2\"/><rect x=\"0\" y=\"0\" width=\"22\" height=\"64\" fill=\"#e2e8ec\"/><path d=\"M0 46 64 22\" stroke=\"#cfd6dc\" stroke-width=\"6\"/><path d=\"M32 0 40 64\" stroke=\"#fff\" stroke-width=\"5\"/><path d=\"M0 18h64\" stroke=\"#d5dbe0\" stroke-width=\"2\"/><rect x=\"42\" y=\"30\" width=\"9\" height=\"7\" fill=\"#cdd3d8\"/><rect x=\"48\" y=\"44\" width=\"8\" height=\"7\" fill=\"#cdd3d8\"/></svg>", "custom": "<svg viewBox=\"0 0 64 64\" aria-hidden=\"true\"><rect width=\"64\" height=\"64\" fill=\"#e8e0f0\"/><path d=\"M0 46 64 22\" stroke=\"#fff\" stroke-width=\"6\"/><circle cx=\"32\" cy=\"30\" r=\"7\" fill=\"#a58bc8\"/></svg>"};
  function openLayerPicker() {
    var m = document.getElementById('modal'); if (m) m.parentNode.removeChild(m);
    var cur = effSrc(), l = TILE_LIST.slice(); if (S.settings && S.settings.mapTileUrl) l.push(['custom', '自分で指定']);
    m = document.createElement('div'); m.id = 'modal';
    m.innerHTML = '<div class="mb"><h3>地図の種類</h3><div class="maplayer-row">' + l.map(function (o) { return '<button type="button" class="maplayer-opt' + (o[0] === cur ? ' active' : '') + '" data-act="layerPick" data-v="' + o[0] + '"><span class="maplayer-sw">' + (TILE_SW[o[0]] || '') + '</span><span>' + esc(o[1]) + '</span></button>'; }).join('') + '</div></div>';
    document.body.appendChild(m);
    m.addEventListener('click', function (e) { if (e.target === m) m.parentNode.removeChild(m); });
  }
  // 地図の種類を切り替えるとき、URLだけでなく、拡大の上限(maxZoom・maxNativeZoom)も合わせる。
  // 合わせないと、地理院の地図(実際のタイルは18まで)なのに19のタイルを取りに行き、最大に拡大すると地図が消える
  function markSat(td) { try { document.documentElement.setAttribute('data-sat', td && /seamlessphoto|satellite|photo|ortho/i.test(td.url) ? '1' : '0'); } catch (e) {} }
  function setTile(td) {
    if (!tileLayer || !td) return;
    markSat(td);
    try {
      tileLayer.options.maxZoom = td.opt.maxZoom; tileLayer.options.maxNativeZoom = td.opt.maxNativeZoom; tileLayer.options.crossOrigin = td.opt.crossOrigin ? true : false;
      tileLayer.setUrl(td.url);
      if (map) { if (map._updateZoomLevels) map._updateZoomLevels(); if (map.getZoom() > td.opt.maxZoom) map.setZoom(td.opt.maxZoom); }
    } catch (e) { try { tileLayer.setUrl(td.url); } catch (e2) {} }
  }
  // ---- 背景の地図から建物を消す(「建物の形」で表示しているとき) ----
  // 背景の地図にも建物が描かれていて、アプリの建物の形と少しずれて二重に見える。背景の建物は決まった色で塗られているので、
  // その色(と縁のぼかし)だけを、周りの土地の色に塗り替える。道路や文字は残る。端末の中だけで行い、地図の画像の受け取り方は変えない
  // 消すのは、アプリの建物を出している区域の中だけ(wipeZone)。それ以外の場所は、背景の地図にもともと描かれている建物をそのまま見せる
  var noBld = false, zone = [], zoneN = 0, zoneA = {}, zoneS = ''; // zoneA: 周りの建物を描いたマス(その中の、背景の建物も消す)
  function bldKind(url) { return /tile\.openstreetmap\.org/.test(url) ? 'osm' : /cyberjapandata\.gsi\.go\.jp\/xyz\/pale\//.test(url) ? 'pale' : ''; }
  function wipeBld(im, kind, inside) { // inside: 消してよい範囲(1点ずつ 1/0)。建物1つごとに、半分以上が範囲の中にあるものだけを消す(境目の建物が、半分だけ消えないように)
    var w = im.width, h = im.height, d = im.data, n = w * h, osm = kind === 'osm', m = new Uint8Array(n), H = {}, q = [], i, j, k, p, a, c, x, y, t, nx;
    for (i = 0, j = 0; i < n; i++, j += 4) {
      var r = d[j], g = d[j + 1], b = d[j + 2];
      if (osm ? (Math.abs(r - 217) < 4 && Math.abs(g - 208) < 4 && Math.abs(b - 201) < 4) || (Math.abs(r - 196) < 4 && Math.abs(g - 182) < 4 && Math.abs(b - 171) < 4) : (Math.abs(r - 210) < 3 && g === r && b === r)) { m[i] = 1; q.push(i); }
      else if (osm && r > 170 && g > 200 && b > 140) { k = r << 16 | g << 8 | b; H[k] = (H[k] || 0) + 1; }
    }
    if (inside && q.length) {
      var seen = new Uint8Array(n), kq = [], z, comp, cn, v, xx, yy; q.forEach(function (s0) {
        if (seen[s0]) return; comp = [s0]; seen[s0] = 1; cn = 0;
        for (z = 0; z < comp.length; z++) { v = comp[z]; if (inside[v]) cn++; xx = v % w; yy = v / w | 0; for (a = -1; a < 2; a++) for (c = -1; c < 2; c++) { if (xx + a < 0 || yy + c < 0 || xx + a >= w || yy + c >= h) continue; t = (yy + c) * w + xx + a; if (m[t] && !seen[t]) { seen[t] = 1; comp.push(t); } } }
        if (cn * 2 >= comp.length) for (z = 0; z < comp.length; z++) kq.push(comp[z]); else for (z = 0; z < comp.length; z++) m[comp[z]] = 0;
      }); q = kq;
    }
    var core = q.length; if (!core) return 0;
    var edge = function (t) { var r = d[t], g = d[t + 1], b = d[t + 2], e = r - g, f = g - b; return osm ? (r < 242 && r > 140 && e >= 2 && e <= 24 && f >= 2 && f <= 22) : (Math.abs(e) < 4 && Math.abs(f) < 4 && r < 253 && r >= 200); };
    for (p = 0; p < (osm ? 3 : 1); p++) { nx = []; for (var u = 0; u < q.length; u++) { x = q[u] % w; y = q[u] / w | 0; for (a = -1; a < 2; a++) for (c = -1; c < 2; c++) { if (x + a < 0 || y + c < 0 || x + a >= w || y + c >= h) continue; t = (y + c) * w + x + a; if (!m[t] && edge(t * 4)) { m[t] = 2; nx.push(t); } } } q = nx; }
    var ok = {}, best = osm ? 0xf2efe9 : 0xffffff, col = new Int32Array(n).fill(-1), f = [];
    if (osm) for (k in H) { r = k >> 16; g = k >> 8 & 255; b = k & 255; if (H[k] > n * 0.01 && !(r === g && g === b) && b <= r + 8) ok[k] = 1; } // 土地の色(白い道・灰色の駐車場・水面は、塗り替えに使わない)
    if (osm) for (i = 0, j = 0; i < n; i++, j += 4) if (!m[i]) { k = d[j] << 16 | d[j + 1] << 8 | d[j + 2]; if (ok[k]) { col[i] = k; f.push(i); } }
    while (f.length) { nx = []; for (u = 0; u < f.length; u++) { i = f[u]; x = i % w; var to = [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]; for (a = 0; a < 4; a++) { t = to[a]; if (t >= 0 && t < n && m[t] && col[t] < 0) { col[t] = col[i]; nx.push(t); } } } f = nx; }
    for (i = 0, j = 0; i < n; i++, j += 4) if (m[i]) { k = col[i] < 0 ? best : col[i]; d[j] = k >> 16; d[j + 1] = k >> 8 & 255; d[j + 2] = k & 255; }
    return core;
  }
  SADO.wipeBld = wipeBld;
  var wipeQ = [], wiping = false;
  function wipeNext() { var f = wipeQ.shift(); if (!f) { wiping = false; return; } wiping = true; try { f(); } catch (e) {} setTimeout(wipeNext, 0); } // 1枚ずつ処理して、指の動きを妨げない
  // 地図の画像1枚が、消す範囲とどう重なるか: 0=重ならない / 1=全部が中 / 範囲の点(一部だけ重なるとき)
  function tileInside(co, geoms) {
    if (!geoms.length) return 0; var N = Math.pow(2, co.z) * 256, hit = false, P = function (c) { var s = Math.sin(c[1] * Math.PI / 180); return [(c[0] + 180) / 360 * N - co.x * 256, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * N - co.y * 256]; };
    var rings = []; geoms.forEach(function (g) { geoPolys(g).forEach(function (poly) { var rs = poly.map(function (r) { return r.map(P); }), b = [1e9, 1e9, -1e9, -1e9]; (rs[0] || []).forEach(function (q) { b[0] = Math.min(b[0], q[0]); b[1] = Math.min(b[1], q[1]); b[2] = Math.max(b[2], q[0]); b[3] = Math.max(b[3], q[1]); }); if (b[2] < 0 || b[3] < 0 || b[0] > 256 || b[1] > 256) return; hit = true; rings.push(rs); }); });
    if (!hit) return 0; var c = document.createElement('canvas'); c.width = c.height = 256; var x = c.getContext('2d'); x.fillStyle = '#000';
    rings.forEach(function (rs) { x.beginPath(); rs.forEach(function (r) { r.forEach(function (q, i) { if (i) x.lineTo(q[0], q[1]); else x.moveTo(q[0], q[1]); }); x.closePath(); }); x.fill('evenodd'); });
    var px = x.getImageData(0, 0, 256, 256).data, o = new Uint8Array(65536), n = 0; for (var i = 0; i < 65536; i++) if (px[i * 4 + 3] > 127) { o[i] = 1; n++; } return !n ? 0 : n === 65536 ? 1 : o;
  }
  // 約500m四方のマス(周りの建物を受け取る単位)と、地図の画像の関係
  var gridG = {};
  function gridGeo(k) { if (gridG[k]) return gridG[k]; var q = k.slice(1).split('_').map(Number), y = q[0] * 0.005, x = q[1] * 0.00625, e = 1e-7; return (gridG[k] = { type: 'Polygon', coordinates: [[[x - e, y - e], [x + 0.00625 + e, y - e], [x + 0.00625 + e, y + 0.005 + e], [x - e, y + 0.005 + e], [x - e, y - e]]] }); }
  function tileGrid(co) { // 画像1枚がかかるマス。周りの建物を出さない拡大率なら空
    if (!co || co.z < ARZ2) return []; var n = Math.pow(2, co.z), la = function (y) { return Math.atan((Math.exp(Math.PI * (1 - 2 * y / n)) - Math.exp(-Math.PI * (1 - 2 * y / n))) / 2) * 180 / Math.PI; }, ln = function (x) { return x / n * 360 - 180; }, o = [], y, x, y0 = Math.floor(la(co.y + 1) / 0.005), y1 = Math.floor(la(co.y) / 0.005), x0 = Math.floor(ln(co.x) / 0.00625), x1 = Math.floor(ln(co.x + 1) / 0.00625);
    for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) o.push('m' + y + '_' + x); return o;
  }
  // 1枚を描く(受け取った画像は覚えておき、選ぶ区域が変わったら、受け取り直さずに描き直す)。前と同じ結果になるときは何もしない
  function paintTile(c) {
    if (!c._gk) c._gk = tileGrid(c._co); var hit = c._gk.filter(function (k) { return zoneA[k]; }), ins; // 周りの建物を描いたマスにすっぽり入る画像は、全部消してよい
    if (hit.length && hit.length === c._gk.length) ins = 1; else { var sg = zoneN + ':' + hit.join(); if (c._sg === sg && c._st !== undefined) return; c._sg = sg; ins = tileInside(c._co, hit.length ? zone.concat(hit.map(gridGeo)) : zone); }
    if (ins === 1) c._sg = ''; if (ins === 0 && c._st === 0) return; if (ins === 1 && c._st === 1) return;
    var g = c.getContext('2d', { willReadFrequently: true }); g.clearRect(0, 0, 256, 256); g.drawImage(c._im, 0, 0, 256, 256); c._st = typeof ins === 'number' ? ins : 2; if (ins === 0) return;
    try { var px = g.getImageData(0, 0, 256, 256); if (wipeBld(px, c._kind, ins === 1 ? null : ins)) g.putImageData(px, 0, 0); } catch (e) {}
  }
  SADO._paintTile = paintTile; SADO._tileInside = tileInside; SADO._zone = function (z) { if (z) { zone = z; zoneN++; } return zone; }; // 動作確認用
  function makeTileLayer(url, opt) {
    if (!(L.TileLayer && L.TileLayer.extend)) return L.tileLayer(url, opt);
    var Base = L.TileLayer.prototype, C = L.TileLayer.extend({ createTile: function (co, done) {
      var kind = noBld && co.z >= 14 && this.options.crossOrigin ? bldKind(this._url) : ''; if (!kind) return Base.createTile.call(this, co, done);
      var c = document.createElement('canvas'), im = new Image(), src = this.getTileUrl(co); c.width = c.height = 256; c.complete = false;
      im.crossOrigin = ''; c._co = { x: co.x, y: co.y, z: co.z }; c._kind = kind; im.onload = function () { wipeQ.push(function () { c._im = im; paintTile(c); c.complete = true; done(null, c); }); if (!wiping) wipeNext(); };
      im.onerror = function (e) { c.complete = true; done(e, c); }; im.src = src; return c;
    } }); return new C(url, opt);
  }
  // 建物の形で表示していて、編集モードでないときだけ消す(編集モードでは、位置合わせの目安に背景の建物が要る)
  function wipeZone() { // 背景の建物を消す範囲: 選んでいる区域の枠(大きな区域のときは、中の小さな区域すべて)。何も選んでいないとき・編集モードでは、どこも消さない
    if (!S.cur || S.edit) return []; return (S.merged ? S.kids || [] : [S.cur]).map(kidGeo).filter(Boolean);
  }
  function tileSync() {
    var v = shapeMode() && cfg('hideBaseBuildings', false) === true, z = v ? wipeZone() : [], same = z.length === zone.length && z.every(function (g, i) { return g === zone[i]; });
    var za = v ? arDrawn() : {}, zs = Object.keys(za).sort().join(); if (v === noBld && same && zs === zoneS) return; var re = v !== noBld; noBld = v; if (!same) zoneN++; zone = z; zoneA = za; zoneS = zs;
    try {
      if (!tileLayer || !bldKind(tileLayer._url || '')) return; if (re) { if (tileLayer.redraw) tileLayer.redraw(); return; }
      var ts = tileLayer._tiles || {}; Object.keys(ts).forEach(function (k) { var c = ts[k].el; if (c && c._im) wipeQ.push(function () { if (c.parentNode) paintTile(c); }); }); if (!wiping) wipeNext();
    } catch (e) {}
  }
  SADO.tileSync = tileSync;
  function tileDef(src) {
    var st = S.settings || {};
    if (src === 'custom' && st.mapTileUrl) return { url: st.mapTileUrl, opt: { maxZoom: 21, maxNativeZoom: 19, attribution: st.mapTileAttribution || '' } };
    var G = function (k, z, name) { return { url: 'https://cyberjapandata.gsi.go.jp/xyz/' + k + '/{z}/{x}/{y}.' + (k === 'seamlessphoto' ? 'jpg' : 'png'), opt: { maxZoom: 21, maxNativeZoom: 18, crossOrigin: true, attribution: '<a href="https://maps.gsi.go.jp/development/ichiran.html">' + name + '</a>' } }; }; // crossOrigin: 端末に保存したとき、容量を実際の大きさで数えてもらうため(付けないと1枚が約7MB扱いになる)
    if (src === 'osm') return { url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png', opt: { maxZoom: 21, maxNativeZoom: 19, crossOrigin: true, attribution: '&copy; OpenStreetMap contributors' } };
    if (src === 'gsiphoto') return G('seamlessphoto', 18, '地理院タイル(航空写真)');
    return G('pale', 18, '地理院タイル'); // 国土地理院
  }
  // 現在地ボタン・地図の回転の部品(maprot.js)をつなぐ。部品の読み込みが地図の準備より遅かったときは、部品のほうから呼ばれる(以前は、その回は◎ボタンが効かなかった)
  var rotDone = false;
  function rotInit() { if (rotDone || !map || !SADO.MapRot) return; rotDone = true; try { SADO.MapRot.init(); SADO.MapRot.setEnabled(cfg('mapRotationEnabled', true) !== false); } catch (e) { console.warn('rot init', e); } }
  SADO.rotInit = rotInit;
  function initMap() {
    if (S.mapReady) return;
    if (!window.L) { toast('地図ライブラリ(lib/leaflet.js)が見つかりません。'); return; }
    S.mapReady = true;
    var st = S.settings || {};
    map = L.map('map', { zoomControl: false, attributionControl: true, tap: false, rotate: true, bearing: 0, touchRotate: false, rotateControl: false, doubleClickZoom: false }).setView([st.mapLat || 38.05, st.mapLng || 138.38], st.mapZoom || 10);
    // 最初の表示: 設定が「指定する」なら指定の緯度経度・拡大率、そうでなければ全区域が画面に入る位置と縮尺
    var userMoved = false;
    S.fitInit = function () {
      if (userMoved || S.cur || !map) return;
      try {
        map.invalidateSize(false);
        if (String(st.mapInitMode) === 'custom' && isFinite(st.mapLat) && isFinite(st.mapLng) && st.mapLat && st.mapLng) { map.setView([Number(st.mapLat), Number(st.mapLng)], Number(st.mapZoom) || 13, { animate: false }); return; }
        var b = allFramesBounds();
        if (!b || !b.isValid()) b = L.latLngBounds([[37.78, 138.18], [38.36, 138.60]]);
        map.fitBounds(b, { animate: false, padding: [6, 6] });
      } catch (e) {}
    };
    S.fitInit(); setTimeout(S.fitInit, 300); setTimeout(S.fitInit, 1200);
    try { map.getContainer().addEventListener('pointerdown', function () { userMoved = true; }, { once: true }); } catch (e) {}
    // 拡大・縮小のたびに全部を作り直さない: ピンの絵と建物名は拡大率16の境目、区域の枠は14・15の境目をまたいだときだけ作り直す
    map.on('zoomend', function () { if (pinZoomKey() !== lastPinKey) syncLabels(); ringSync(); roadSync(); if ((S.edit || !S.cur || S.merged) && frameZoomKey() !== lastFrameKey) drawFrames(); else frameWeightSync(); });
    map.on('moveend', frameLabelsSync); map.on('moveend', function () { arLater(); });
    map.on('zoomend', function () { handDraw(false); }); // 手書きメモの線の太さを、拡大率に合わせて直す
    map.on('dragstart', function () { if (loc.follow) { loc.follow = false; locUi(); } });
    map.on('zoomstart', function () { if (loc.follow && Date.now() > (loc.progUntil || 0)) { loc.follow = false; locUi(); } }); // 指で拡大・縮小したら追従を止める(アプリが自分で拡大したときは止めない)
    rotInit();
    var td = tileDef(effSrc()); markSat(td); td.opt.updateWhenZooming = false; /* 拡大・縮小の途中の段階の地図画像は読みに行かない(通信と描画を減らす) */ noBld = shapeMode() && cfg('hideBaseBuildings', false) === true; tileLayer = makeTileLayer(td.url, td.opt).addTo(map);
    try { if (L.control && L.control.zoom) L.control.zoom({ position: 'bottomleft', zoomInTitle: '拡大', zoomOutTitle: '縮小' }).addTo(map); } catch (e) {}
    try { if (map.createPane) map.createPane('sadoEdit').style.zIndex = 655; } catch (e) {} // 建物の形を直すときの丸・点の層: 建物の名札(650)より手前
    try { // 区域の枠の専用の層(建物の層より下)。回転しても隅が欠けないよう、ふだんの層と同じ余白で描く
      if (map.createPane && L.svg) { map.createPane('sadoFrames'); map.getPane('sadoFrames').style.zIndex = 350; var rp = map.options.renderer && map.options.renderer.options && map.options.renderer.options.padding; frameRenderer = L.svg({ pane: 'sadoFrames', padding: rp || 0.1 }); }
      if (map.createPane && L.svg) { var hp = map.createPane('sadoHand'); hp.style.zIndex = 660; hp.style.pointerEvents = 'none'; H.renderer = L.svg({ pane: 'sadoHand', padding: rp || 0.1 }); } // 手書きメモの層: いちばん上に出すが、押しても反応しない(下の建物が押せる)
    } catch (e) { frameRenderer = null; }
    try { if (map.createPane && L.svg) { var ap = map.createPane('sadoAround'); ap.style.zIndex = 360; ap.style.pointerEvents = 'none'; arRend = L.svg({ pane: 'sadoAround', padding: rp || 0.1 }); } } catch (e) { arRend = null; } // 周りの建物の層: 区域の枠より上、選んだ区域の建物より下。押しても反応しない(押した場所は、地図のほうで調べる)
    frameLayer = L.layerGroup().addTo(map); arLayer = L.layerGroup().addTo(map); bLayer = L.layerGroup().addTo(map); map.on('click', arTapMap);
    SADO.map = map;
  }
  function renderLegend() { renderFrameSw(); applyFrameVars();
    var dot = function (c, t, ring) { return '<b><i style="background:' + (ring ? '#fff' : c) + (ring ? ';border:3px solid ' + c : '') + '"></i>' + t + '</b>'; }, h = '';
    if (cfg('mapProgressMode', 'simple') === 'off') h = dot('#1a73e8', '未訪問'); else statusList().forEach(function (x) { h += dot(stColor(x), esc(x.label)); }); // 動作設定の「訪問状況の選択肢」を、その順番と色で
    $('#legend').innerHTML = h + dot('#ca8a04', '注意', true) + dot('#b91c1c', '拒否', true);
  }
  // 全区域が入る範囲(起動時の位置合わせに使う)。枠の図形を作らず、座標から直接求める。同じ枠データなら計算し直さない
  var afb = { src: null, n: -1, b: null };
  function allFramesBounds() {
    var ff = frameFeatures(); if (afb.src === S.frames && afb.r === frRev && afb.n === ff.length && afb.b) return afb.b;
    var s0 = 90, w0 = 180, n0 = -90, e0 = -180, any = false;
    var walk = function (c) { if (typeof c[0] === 'number') { if (c[1] < s0) s0 = c[1]; if (c[1] > n0) n0 = c[1]; if (c[0] < w0) w0 = c[0]; if (c[0] > e0) e0 = c[0]; any = true; } else for (var i = 0; i < c.length; i++) walk(c[i]); };
    ff.forEach(function (f) { try { if (f.geometry && f.geometry.coordinates) walk(f.geometry.coordinates); } catch (e) {} });
    afb = { src: S.frames, r: frRev, n: ff.length, b: any ? L.latLngBounds([s0, w0], [n0, e0]) : null }; return afb.b;
  }
  // 枠データ(区域・大きな区域)は、中身が前回と同じなら、保存し直さず、描き直さない(起動のたびの無駄な処理を減らす)
  function textSig(t) { var h = 5381, i = 0, n = t.length; for (; i < n; i++) h = ((h << 5) + h + t.charCodeAt(i)) | 0; return n + ':' + h; }
  function fetchFrames(name, key, cur, apply0) {
    var apply = function (g) { if (!S.frm) apply0(g); }; // 読んでいる間に、スプレッドシートの枠が届いた
    return fetch((CFG.geoBase || 'data/') + name).then(function (r) { if (!r.ok) throw new Error('x'); return r.text(); }).then(function (t) {
      var sig = textSig(t), sk = 'sado-fsig-' + key, old = null; try { old = localStorage.getItem(sk); } catch (e) {}
      if (cur && old === sig) return; // 前回と同じ
      var g = JSON.parse(t); idb.set('kv', key, g); try { localStorage.setItem(sk, sig); } catch (e) {} apply(g);
    })['catch'](function () {});
  }
  // ---- 区域の枠(スプレッドシートから届くもの) ----
  // S.frm = { v: 版, m: { 区域ID: 形の文字 } }。端末に保存しておき、起動データの通信で、変わった区域の分だけを受け取る。
  // スプレッドシートにまだ移していないとき(版が空)は null で、これまでどおり GitHub のファイル(data/areas.geojson など)と、区域の boundary を使う
  var FG = {}, frRev = 0, frC = null;
  function frmV() { return (S.frm && S.frm.v) || ''; }
  function frmGeo(t) { return { type: 'MultiPolygon', coordinates: shpDec(t, 3, 1e6).map(function (p) { return p.map(function (r) { var o = r.map(function (c) { return [c[1], c[0]]; }); o.push(o[0].slice()); return o; }); }) }; }
  function setFrm(f, ids) { // ids: 変わった区域だけを読み直すとき
    S.frm = f; frRev++; frC = null; if (!ids) FG = {}; if (!f) return; S.frames = S.frames2 = null; (ids || Object.keys(f.m)).forEach(function (id) { var g = null; try { g = f.m[id] ? frmGeo(f.m[id]) : null; } catch (e) {} if (g && g.coordinates.length) FG[id] = g; else delete FG[id]; });
  }
  function takeFrames(b) { // 起動データの答えに枠が付いていれば受け取る
    var x = b && b.frames, m = {}, k; if (!x) return false; delete b.frames; if (!x.v) { if (S.frm) { if (S.settings) S.settings.frameSrv = 0; setFrm(null); idb.del('kv', 'frm'); loadFrames(); loadParentFrames(); } return false; } if (!x.all && !S.frm) return false;
    if (!x.all) for (k in S.frm.m) m[k] = S.frm.m[k]; x.l.forEach(function (r) { if (r[1]) m[r[0]] = r[1]; else delete m[r[0]]; }); var first = !S.frm; setFrm({ v: x.v, m: m }, x.all ? null : x.l.map(function (r) { return r[0]; })); idb.set('kv', 'frm', S.frm)['catch'](function () {});
    if (first) { idb.del('kv', 'frames'); idb.del('kv', 'frames2'); try { localStorage.removeItem('sado-fsig-frames'); localStorage.removeItem('sado-fsig-frames2'); } catch (e) {} } return first; // はじめて届いたときだけ true(起動時の地図の位置を合わせ直すため)
  }
  function frList() { // { k: 子区域・アパート区域の枠, p: 親区域の枠 }。区域の一覧か枠が変わるまで、控えを使う
    if (frC && frC.a === S.areas && frC.r === frRev) return frC; var o = { a: S.areas, r: frRev, k: [], p: [] }; S.areas.forEach(function (a) { var g = FG[a.areaId]; if (g) o[a.isParent ? 'p' : 'k'].push({ areaId: a.areaId, geometry: g }); }); return (frC = o);
  }
  SADO.frmGeo = frmGeo; SADO.frmEnc = function (g) { return shpEnc(geoPolys(g).map(function (p) { return p.map(function (r) { var z = r[r.length - 1], q = r.length > 1 && r[0][0] === z[0] && r[0][1] === z[1] ? r.slice(0, -1) : r; return q.map(function (c) { return [c[1], c[0]]; }); }); }), 1e6); };
  function frSrv() { return !!(S.frm || !S.settings || S.settings.frameSrv); } // 起動データが届くまでは、GitHub のファイルを取りにいかない(届いたあとの refreshBootstrap で決める)
  function loadFrames() {
    if (frSrv()) { drawFrames(); if (S.fitInit) S.fitInit(); return; }
    var show = function (g) { S.frames = g; drawFrames(); if (S.fitInit) S.fitInit(); };
    if (S.frames) show(S.frames);
    fetchFrames('areas.geojson', 'frames', S.frames, show);
  }
  // 大きな区域の枠(data/areas_parent.geojson。あれば使う)。なければ、小さな区域の枠から代わりの表示をする
  function loadParentFrames() {
    if (frSrv()) return;
    idb.get('kv', 'frames2').then(function (g) { if (g && !S.frames2) { S.frames2 = g; drawFrames(); } return g; }, function () { return null; }).then(function (g0) {
      fetchFrames('areas_parent.geojson', 'frames2', g0 || S.frames2, function (g) { S.frames2 = g; drawFrames(); });
    });
  }
  var FRAME_PARENT_LABEL = 14; // 大きな区域の名前は、これ以上拡大してから出す。小さな区域の名前は FRAME_PARENT_BELOW 以上で出す
  var FRAME_PARENT_BELOW = 15; // 地図の縮尺がこれより小さい(引いている)ときは、大きな区域の枠だけを出す
  function parentFrameList() {
    if (S.frm) return frList().p.slice();
    var pid = {}, out = [], over = bdOver(); // over: アプリで描いた・直した枠
    S.areas.forEach(function (a) { if (a.isParent) pid[a.areaId] = a; });
    ((S.frames2 && S.frames2.features) || []).forEach(function (f) {
      var pr = f.properties || {}, id = null, k; for (k in pr) if (pid[pr[k]]) { id = pr[k]; break; }
      if (id && !over[id]) out.push({ areaId: id, geometry: f.geometry });
    });
    Object.keys(pid).forEach(function (id) { if (over[id]) out.push({ areaId: id, geometry: over[id] }); });
    return out;
  }
  function ringToLatLngs(ring) { return ring.map(function (c) { return [c[1], c[0]]; }); }
  function geomToLatLngs(g) {
    if (!g) return [];
    if (g.type === 'Polygon') return g.coordinates.map(ringToLatLngs);
    if (g.type === 'MultiPolygon') return g.coordinates.map(function (p) { return p.map(ringToLatLngs); });
    return [];
  }
  // 区域の枠: 区域に境界線が保存されていれば(アプリで描いた・直した枠)それを優先し、なければ data/areas.geojson の枠を使う
  var bdCache = {};
  function bdOver() {
    var over = {};
    S.areas.forEach(function (a) {
      if (!a.boundary) return;
      if (!bdCache[a.areaId] || bdCache[a.areaId].s !== a.boundary) { var g = null; try { g = JSON.parse(a.boundary); } catch (e) {} bdCache[a.areaId] = { s: a.boundary, g: g }; }
      if (bdCache[a.areaId].g) over[a.areaId] = bdCache[a.areaId].g;
    });
    return over;
  }
  function frameFeatures() {
    if (S.frm) return frList().k.slice(); var over = bdOver(), out = [];
    ((S.frames && S.frames.features) || []).forEach(function (f) { var pr = f.properties || {}, id = pr.areaId || pr.boundary_detail_uuid; if (id && !over[id]) out.push({ areaId: id, geometry: f.geometry }); }); // QGISの列名(boundary_detail_uuid)のままでも読める
    Object.keys(over).forEach(function (id) { out.push({ areaId: id, geometry: over[id] }); });
    return out;
  }
  SADO.frameFeatures = frameFeatures; SADO.parentFrames = parentFrameList;
  // 小さな区域の枠を出しているときも、大きな区域の太い枠(と名前)を重ねる。名前は withLabel のときだけ
  // ---------- 区域の分類(区分)。動作設定の「区域の分類と色と透過」で、名前の変更・追加・削除ができる ----------
  // kind: K=国仲・遠方と同じ(親区域・子区域) / A=アパートと同じ(区域を開くと建物の一覧・部屋ごとに記録)
  var CAT_DEF = [{ name: '国仲', kind: 'K', color: '#1a73e8', fill: 4 }, { name: '遠方', kind: 'K', color: '#1a73e8', fill: 4 }, { name: 'アパート', kind: 'A', color: '#8e24aa', fill: 6 }];
  function cats() { var l = S.settings && S.settings.categories; return Array.isArray(l) && l.length ? l : CAT_DEF; }
  function catNames() { return cats().map(function (c) { return c.name; }); }
  function catPairs() { return cats().map(function (c) { return [c.name, c.name]; }); }
  function catInfo(n) { return cats().filter(function (c) { return c.name === n; })[0] || null; }
  function catName(a) { if (!a) return catNames()[0]; var c = a.category || (a.parentId && areaById(a.parentId) && areaById(a.parentId).category) || ''; return catInfo(c) ? c : catNames()[0]; } // 区域の分類名(子区域は親の分類。わからないときは最初の分類)
  function isAptName(n) { var c = catInfo(n); return !!(c && c.kind === 'A'); }
  function catIdx(a) { return Math.max(0, catNames().indexOf(catName(a))); }
  SADO.cats = cats; SADO.catNames = catNames; SADO.catName = catName; SADO.isAptName = isAptName;
  function frameKind(a) { return isAptName(catName(a)) ? 'A' : 'K'; } // 分類の種類: アパートと同じ(A)/国仲・遠方と同じ(K)
  function fpct(k, d) { var v = Number(cfg(k, d)); return (isFinite(v) ? Math.max(0, Math.min(60, v)) : d) / 100; }
  function catColor(a) { var c = catInfo(catName(a)); return (c && c.color) || (frameKind(a) === 'A' ? '#8e24aa' : '#1a73e8'); }
  function frameStyle(a) { // 動作設定の「区域の分類と色と透過」を使う
    if (a.inUse) return { color: a.assigned ? cfg('frameColorUse', '#188038') : '#80868b', fillOpacity: fpct('frameFillUse', 12), dashArray: null };
    var c = catInfo(catName(a)), f = c ? Number(c.fill) : 4;
    return { color: catColor(a), fillOpacity: (isFinite(f) ? Math.max(0, Math.min(60, f)) : 4) / 100, dashArray: '6 4' };
  }
  function frameShown(a) { return getPrefs()['frc_' + catName(a)] !== '0'; } // 右下のスイッチ(地図だけ・分類ごと)
  SADO.frameShown = frameShown;
  var fswRO = null; function watchFsw() { var el = $('#frameSw'); if (!el || fswRO || !window.ResizeObserver) return; fswRO = new ResizeObserver(function () { document.documentElement.style.setProperty('--fsw', el.offsetHeight ? (el.offsetHeight + 10) + 'px' : '0px'); }); fswRO.observe(el); } // 画面レイアウト2: 右下のスイッチの上に、現在地・検索ボタンを積む
  function renderFrameSw() { watchFsw(); var p = getPrefs(), el = $('#frameSw'); if (!el) return; el.innerHTML = cats().map(function (c) { return '<button class="' + (p['frc_' + c.name] === '0' ? '' : 'on') + '" data-act="frameSw" data-v="' + esc(c.name) + '"><i style="background:' + esc(c.color) + '"></i>' + esc(c.name) + '</button>'; }).join(''); }
  function lbCls(inUse, assigned, ar) { return 'area-label lb-c' + (ar ? catIdx(ar) : 0) + (inUse ? (assigned === false ? ' lb-gray' : ' lb-use') : ''); } // 名前の色は、分類の色(使用中は使用中の色)
  function applyFrameVars() {
    var st = document.documentElement.style; st.setProperty('--lbK', (cats()[0] || {}).color || '#1a73e8'); st.setProperty('--lbUse', cfg('frameColorUse', '#188038'));
    var css = cats().map(function (c, i) { var col = /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : '#1a73e8'; return '.area-label.lb-c' + i + '{color:' + col + '}.area-label.parent-label.lb-c' + i + '{background:' + col + ';color:#fff}'; }).join('') +
      '.area-label.lb-use{color:var(--lbUse,#188038)}.area-label.parent-label.lb-use{background:var(--lbUse,#188038);color:#fff}.area-label.lb-gray{color:#5f6368}.area-label.parent-label.lb-gray{background:#5f6368;color:#fff}';
    var el = document.getElementById('catStyle'); if (!el) { el = document.createElement('style'); el.id = 'catStyle'; document.head.appendChild(el); } el.textContent = css;
  }
  function parentOutline(withLabel, onlyId) {
    var C = frameCtx();
    parentFrameList().forEach(function (f) {
      if (onlyId && f.areaId !== onlyId) return;
      var p = C.byId[f.areaId], kids = C.kidsOf[f.areaId] || []; if (!kids.length) return;
      if (!onlyId && p && !C.shown(p)) return; // 右下のスイッチで消した種類の、大きな区域の枠も消す
      var use = kids.some(function (k) { return k.inUse; }), poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: use ? cfg('frameColorUse', '#188038') : catColor(p || {}), weight: 4, fill: false, interactive: false }, 17));
      if (withLabel && p && map.getZoom() >= FRAME_PARENT_LABEL) flabel(poly, p.areaName, { permanent: true, direction: 'center', offset: [0, -16], className: lbCls(use, true, p) + ' parent-label' });
      frameLayer.addLayer(poly);
    });
  }
  // 枠を描く間だけ使う下準備(区域の表・地図に出す区域・大きな区域ごとの小さな区域・右下のスイッチ)。区域ごとに全区域を探し直さないため
  var FC = null;
  function frameCtx() {
    if (FC) return FC;
    var byId = {}, inMap = {}, kidsOf = {}, pr = getPrefs(), cn = {};
    S.areas.forEach(function (a) { byId[a.areaId] = a; });
    mapAreas().forEach(function (a) { inMap[a.areaId] = 1; if (a.parentId) (kidsOf[a.parentId] = kidsOf[a.parentId] || []).push(a); });
    return { byId: byId, inMap: inMap, kidsOf: kidsOf, shown: function (a) { var k = a.areaId || ''; if (!(k in cn)) cn[k] = pr['frc_' + catName(a)] !== '0'; return cn[k]; } };
  }
  // 区域の枠は、建物より下の専用の層に描く(建物の丸を毎回手前へ並べ直さなくてよい)。引いて見たときに線を少し簡略化する
  var frameRenderer = null;
  // 区域の枠の線の太さ: 地図の拡大・縮小に合わせて変える(1段拡大で約1.4倍、1段縮小で約0.7倍。1〜12px に収める)。
  // weight はその線を「ふだん見る拡大率(ref)」での太さ。大きな区域だけを出す引いた表示は14、全区域の枠は16、区域を選んだときの枠は17
  function frameW(base, ref) { var z = map && map.getZoom ? map.getZoom() : ref; return Math.max(1, Math.min(12, Math.round(base * Math.pow(Math.SQRT2, z - ref) * 10) / 10)); }
  function fopt(o, ref) { if (frameRenderer) o.renderer = frameRenderer; if (o.smoothFactor == null) o.smoothFactor = 1.5; if (o.weight != null && !o.fwBase) { o.fwBase = o.weight; o.fwRef = ref || 16; o.weight = frameW(o.fwBase, o.fwRef); } return o; }
  function frameWeightSync() { // 拡大・縮小したとき、枠を描き直さずに線の太さだけ直す
    if (!frameLayer || !frameLayer.eachLayer) return;
    frameLayer.eachLayer(function (l) { var o = l.options || l.style; if (!o || !o.fwBase || !l.setStyle) return; var w = frameW(o.fwBase, o.fwRef); if (w !== o.weight) l.setStyle({ weight: w }); });
  }
  SADO.frameW = frameW; // 動作確認用
  // 区域名の札は、画面の中(と、そのまわり)の区域だけに付ける。地図を動かし終えたら付け直す
  var frameLbls = [];
  function flabel(poly, text, opt) { poly._lb = [esc(text), opt]; frameLbls.push(poly); }
  function frameLabelsSync() {
    if (!map || !frameLbls.length) return; var vb = null; try { if (map.getBounds) vb = map.getBounds().pad(0.6); } catch (e) { vb = null; }
    frameLbls.forEach(function (p) {
      if (!p._lb) return; var vis = true;
      if (vb) { try { if (!p._bb) p._bb = p.getBounds(); vis = vb.intersects(p._bb); } catch (e) { vis = true; } }
      var has = !!(p.getTooltip && p.getTooltip());
      if (vis && !has) p.bindTooltip(p._lb[0], p._lb[1]); else if (!vis && has && p.unbindTooltip) p.unbindTooltip();
    });
  }
  SADO.frameLabelCount = function () { return frameLbls.filter(function (p) { return !!(p.getTooltip && p.getTooltip()); }).length; }; // 動作確認用
  // 枠の見た目が変わる拡大率の境目(大きな区域の名前: 14、小さな区域の枠と名前: 15)。この区切りが変わったときだけ枠を描き直す
  var lastFrameKey = null;
  function frameZoomKey() { var z = map ? map.getZoom() : 0; return z < FRAME_PARENT_LABEL ? 0 : (z < FRAME_PARENT_BELOW ? 1 : 2); }
  // 選んだ区域の外側を覆う(区域の形に穴をあけた、大きな面)。色と濃さは画面モード(ライト・ダーク・航空写真)に合わせて style.css で決める
  function outerRings(g) { if (!g) return []; if (g.type === 'Polygon') return g.coordinates.length ? [ringToLatLngs(g.coordinates[0])] : []; if (g.type === 'MultiPolygon') return g.coordinates.filter(function (p) { return p.length; }).map(function (p) { return ringToLatLngs(p[0]); }); return []; }
  function addVeil(geoms) {
    var holes = []; (geoms || []).forEach(function (g) { holes = holes.concat(outerRings(g)); }); if (!holes.length || !frameLayer) return;
    ensureHatch();
    frameLayer.addLayer(L.polygon([[[20, 115], [50, 115], [50, 160], [20, 160]]].concat(holes), fopt({ stroke: false, fill: true, fillColor: '#ffffff', fillOpacity: 0.55, interactive: false, className: 'sado-veil' })));
  }
  function ensureHatch() { // しま模様(同じ大きな区域の中の、選んでいない小さな区域に使う)
    if (document.getElementById('sadoHatch')) return;
    var d = document.createElement('div'); d.setAttribute('aria-hidden', 'true'); d.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden';
    d.innerHTML = '<svg width="0" height="0" focusable="false"><defs><pattern id="sadoHatch" patternUnits="userSpaceOnUse" width="9" height="9" patternTransform="rotate(45)"><rect class="hb" width="9" height="9"></rect><line class="hl" x1="0" y1="0" x2="0" y2="9"></line></pattern></defs></svg>';
    document.body.appendChild(d);
  }
  // 枠は建物より下の層にあるので、描き直しても建物の丸を手前へ並べ直す必要はない(専用の層が使えないときだけ並べ直す)
  function drawFrames() {
    FC = null; FC = frameCtx(); frameLbls = [];
    try { drawFrames0(); } finally { FC = null; }
    frameLabelsSync(); tileSync();
    if (!frameRenderer && bLayer) bLayer.eachLayer(function (l) { if (l.bringToFront) l.bringToFront(); });
  }
  function drawFrames0() {
    if (!frameLayer) return; frameLayer.clearLayers(); lastFrameKey = frameZoomKey();
    var C = FC || frameCtx();
    if (S.edit) { drawEditFrames(C); return; }
    if (!S.cur && map && map.getZoom() < FRAME_PARENT_BELOW) { // 引いて見ているときは、大きな区域の枠だけ
      var pf = parentFrameList();
      if (pf.length) {
        pf.forEach(function (f) {
          var p = C.byId[f.areaId], kids = C.kidsOf[f.areaId] || []; if (!kids.length) return;
          var inUse = kids.some(function (k) { return k.inUse; });
          if (p && !C.shown(p)) return; var fs = frameStyle({ inUse: inUse, assigned: true, category: p && p.category }), poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: fs.color, weight: 4, dashArray: fs.dashArray, fillOpacity: fs.fillOpacity }, 14));
          if (map.getZoom() >= FRAME_PARENT_LABEL) flabel(poly, p ? p.areaName : '', { permanent: true, direction: 'center', className: lbCls(inUse, true, p) });
          poly.on('click', function () { selectParent(f.areaId); }); frameLayer.addLayer(poly);
        });
        frameFeatures().forEach(function (f) { // アパート区域(親区域を持たない)も、引いて見ているときから枠を出す(親区域と同じ太さ)
          var a = C.byId[f.areaId]; if (!a || a.isParent || a.parentId || frameKind(a) !== 'A' || !C.inMap[a.areaId] || !C.shown(a)) return;
          var fs = frameStyle(a), poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: fs.color, weight: 4, dashArray: fs.dashArray, fillOpacity: fs.fillOpacity }, 14)), id = f.areaId;
          if (map.getZoom() >= FRAME_PARENT_LABEL) flabel(poly, a.areaName, { permanent: true, direction: 'center', className: lbCls(a.inUse, a.assigned, a) });
          poly.on('click', function () { selectArea(id); }); frameLayer.addLayer(poly);
        });
        return;
      }
    }
    if (S.cur) { // 区域を選んでいる間は、選んだ区域の枠だけを出す(親区域なら、親の枠と中の小さな区域の枠)
      if (S.merged) { // 大きな区域: 中の小さな区域の枠を出し、押した区域を選ぶ(選んだ区域は濃く、ほかは薄く)
        var pg = parentFrameList().filter(function (f) { return f.areaId === S.cur; })[0], kf = frameFeatures().filter(function (f) { return (S.kids || []).indexOf(f.areaId) >= 0; });
        addVeil(pg ? [pg.geometry] : kf.map(function (f) { return f.geometry; })); // 大きな区域の外を薄く覆う
        kf.forEach(function (f) {
          var sel = f.areaId === S.sub, k = C.byId[f.areaId], id = f.areaId, other = !!S.sub && !sel; // other: 同じ大きな区域の中の、選んでいない小さな区域(しま模様で覆う)
          var kfs = frameStyle(k || {}), poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: kfs.color, weight: sel ? 3 : 2, dashArray: sel ? null : '6 5', fillOpacity: sel ? 0.02 : 0.08, opacity: sel ? 1 : 0.7, className: other ? 'kid-other' : undefined }, 17));
          if (k && !sel && map.getZoom() >= FRAME_PARENT_BELOW) flabel(poly, k.areaName, { permanent: true, direction: 'center', className: lbCls(k.inUse, k.assigned, k) });
          poly.on('click', function () { if (!H.on) selectKid(id); }); frameLayer.addLayer(poly);
        });
        parentOutline(false, S.cur); // 大きな区域を選んでいる間は、名前を消す(選んだ大きな区域の枠だけ残す)
        return;
      }
      var ids = {}; ids[S.cur] = 1;
      addVeil(frameFeatures().filter(function (f) { return ids[f.areaId]; }).map(function (f) { return f.geometry; })); // 選んだ区域の外を薄く覆う
      frameFeatures().forEach(function (f) { if (ids[f.areaId]) { var g = f.geometry, rings = g && g.type === 'MultiPolygon' ? [].concat.apply([], g.coordinates.map(function (p) { return p.map(ringToLatLngs); })) : geomToLatLngs(g); frameLayer.addLayer(L.polyline(rings, fopt({ color: '#188038', weight: 3, dashArray: '8 5', interactive: false }, 17))); } });
      return;
    }
    frameFeatures().forEach(function (f) {
      var id = f.areaId, a = C.byId[id]; if (!a || !C.inMap[id]) return; // 地図には全区域の枠を出す(設定で「担当の区域だけ」にできる)
      if (!C.shown(a)) return; var fs = frameStyle(a);
      var poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: fs.color, weight: 2, dashArray: fs.dashArray, fillOpacity: fs.fillOpacity }));
      if ((!map || map.getZoom() >= FRAME_PARENT_BELOW) && !a.parentId) flabel(poly, a.areaName, { permanent: true, direction: 'center', className: lbCls(a.inUse, a.assigned, a) }); // 小さな区域(子区域)の名前は、大きな区域(親区域)を選ぶまで出さない
      poly.on('click', function (ev) { if (arTapFrame(ev)) return; var pa0 = a.parentId && areaById(a.parentId); if (pa0 && pa0.isParent) selectParent(a.parentId); else selectArea(id); }); // 何も選んでいないときは、まず大きな区域を選ぶ
      frameLayer.addLayer(poly);
    });
    if (map && map.getZoom() >= FRAME_PARENT_BELOW) parentOutline(true);
  }
  // 編集モードの枠(押すのは地図のほうで受けるので、枠そのものは反応しない): 親区域は濃い太い線、子区域・アパート区域は細い点線。
  // 何も選んでいないときは親区域の名前、親区域を選んでいるときはその中の子区域の名前を出す。選んでいる枠は、薄く塗って目立たせる
  function drawEditFrames(C) {
    var z = map ? map.getZoom() : 0, cur = S.cur, ca = cur && C.byId[cur], par = cur ? (ca && ca.parentId) || '' : S.ePar || '', top = null, has = {}, hide = function (id) { return !!(SADO.hideFrame && SADO.hideFrame(id)); };
    S.areas.forEach(function (a) { if (a.parentId) has[a.parentId] = 1; });
    parentFrameList().forEach(function (f) {
      var id = f.areaId, p = C.byId[id]; if (!p || hide(id) || !C.shown(p) || (has[id] && !C.kidsOf[id])) return; var sel = id === par && !cur, poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: '#bf360c', weight: sel ? 5 : 3, opacity: sel ? 1 : 0.7, fill: sel, fillOpacity: sel ? 0.06 : 0, interactive: false }));
      poly._ef = sel ? 'P*' : 'P'; poly._efId = id; if (!par && !cur && z >= FRAME_PARENT_LABEL) flabel(poly, p.areaName, { permanent: true, direction: 'center', className: lbCls((C.kidsOf[id] || []).some(function (k) { return k.inUse; }), true, p) + ' parent-label' }); if (sel) top = poly; else frameLayer.addLayer(poly);
    });
    if (top) frameLayer.addLayer(top); top = null;
    frameFeatures().forEach(function (f) {
      var id = f.areaId, a = C.byId[id]; if (!a || a.isParent || !C.inMap[id] || hide(id) || !C.shown(a)) return; var sel = id === cur, kid = !cur && !!par && a.parentId === par;
      var poly = L.polygon(geomToLatLngs(f.geometry), fopt({ color: '#ef6c00', weight: sel ? 4 : kid ? 3 : 2, dashArray: sel ? null : kid ? '7 5' : '2 5', fill: sel, fillOpacity: sel ? 0.06 : 0, interactive: false }));
      poly._ef = sel ? 'K*' : kid ? 'k' : 'K'; poly._efId = id; if (z >= FRAME_PARENT_BELOW && (kid || (!cur && !par && !a.parentId))) flabel(poly, a.areaName, { permanent: true, direction: 'center', className: lbCls(a.inUse, a.assigned, a) }); if (sel) top = poly; else frameLayer.addLayer(poly);
    });
    if (top) frameLayer.addLayer(top);
  }

  // ---------- 区域の選択とデータの読み込み ----------
  function applyQueue(areaId) {
    return idb.all('queue').then(function (items) {
      var d = S.data[areaId]; if (!d) return;
      items.forEach(function (it) { var op = it.val; if (op.areaId === areaId) applyOp(d, op); });
    });
  }
  // 区域のデータが変わるたびに増える番号。自動更新で何も変わっていなければ、地図を描き直さないために使う
  var dataRev = 0;
  function applyOp(d, op) {
    var i; d.ver = ''; dataRev++; // 手元で書き換えたら、次の自動更新では必ず中身を受け取る
    if (op.type === 'status') for (i = 0; i < d.rooms.length; i++) if (d.rooms[i].roomId === op.roomId) {
      var r = d.rooms[i];
      if (op.status !== undefined) { r.status = op.status; r.updatedAt = op.ts || op.t; }
      if (op.memo !== undefined) r.memo = op.memo;
      if (op.mark !== undefined) r.mark = op.mark;
    }
    if (op.type === 'hand') { // 手書きメモ: 線の追加と消去(同じ操作を何度当てても同じ結果になる)
      var dl = {}; (op.del || []).forEach(function (id) { dl[id] = 1; });
      var hl = (d.hand || []).filter(function (h) { return !dl[h.id]; }), have = {}; hl.forEach(function (h) { have[h.id] = 1; });
      (op.add || []).forEach(function (a) { if (!dl[a.id] && !have[a.id]) { var nh = { id: a.id, c: a.c, w: a.w, z: a.z || 0, p: a.p, by: (S.user && S.user.displayName) || '', at: a.t || '' }; if (a.o) nh.o = a.o; hl.push(nh); have[a.id] = 1; } });
      d.hand = hl;
    }
    if (op.type === 'building') for (i = 0; i < d.buildings.length; i++) if (d.buildings[i].buildingId === op.buildingId) {
      if (op.buildingName !== undefined) d.buildings[i].buildingName = op.buildingName;
      if (op.buildingMemo !== undefined) d.buildings[i].buildingMemo = op.buildingMemo;
    }
  }
  // 建物の形は、親区域ごとのファイル(area_<親ID>.geojson)があればそれを使い、なければ子区域のファイル(area_<子ID>.geojson)を使う
  var geoK = {};
  // 建物の形のファイルが無い(404)区域は、しばらく(12時間)取りにいかない。何度も取りにいくと、コンソールにエラーが増え続けるため
  var GEO_MISS_KEY = 'sado-geo-miss', geoMiss = (function () { try { var o = JSON.parse(localStorage.getItem(GEO_MISS_KEY) || '{}'), t = Date.now(), r = {}, k; for (k in o) if (t - o[k] < 43200000) r[k] = o[k]; return r; } catch (e) { return {}; } })();
  function geoMissSave() { try { localStorage.setItem(GEO_MISS_KEY, JSON.stringify(geoMiss)); } catch (e) {} }
  function loadGeo(areaId) {
    if (S.geo[areaId]) return Promise.resolve(S.geo[areaId]);
    if (CFG.geoShapes !== true) return Promise.resolve(null); // 建物の形(area_<ID>.geojson)は使わない(建物は、座標の丸・ピンで表示する)。使うときだけ config.js に geoShapes: true を書く
    var a = areaById(areaId), keys = (a && a.parentId) ? [a.parentId, areaId] : [areaId], base = CFG.geoBase || 'data/';
    var set = function (g) { S.geo[areaId] = g; return g; };
    var get = function (k) {
      if (geoK[k]) return Promise.resolve(geoK[k]);
      if (geoMiss[k]) return Promise.reject(new Error('miss'));
      return fetch(base + 'area_' + encodeURIComponent(k) + '.geojson').then(function (r) { if (!r.ok) { if (r.status === 404) { geoMiss[k] = Date.now(); geoMissSave(); } throw new Error('x'); } return r.json(); }).then(function (g) { geoK[k] = g; idb.set('geo', k, g); return g; });
    };
    var fromIdb = function () { return Promise.all(keys.map(function (k) { return idb.get('geo', k); })).then(function (l) { return set(l.filter(Boolean)[0] || null); }); };
    return get(keys[0]).then(set, function () { return keys[1] ? get(keys[1]).then(set, fromIdb) : fromIdb(); });
  }
  // ---------- 建物の形(タイプ2) ----------
  // 形は GAS から、区域データの通信に相乗りして受け取り(askItem の shape: 1)、端末に保存して使い回す。受け取り直すのは、管理者が形を取り込み直したとき(shapeVer)と、区域の建物の顔ぶれが変わったときだけ
  var SHP = {}; // 区域ID → { ver, ids, d: { 建物ID: 形の文字 }, ll: ほどいた座標の控え, err }
  function shapeMode() { return cfg('mapBuildingStyle', 'circle') === 'shape' && !!cfg('shapeVer', ''); }
  function idsKey(l) { var h = 0, n = 0; (l || []).forEach(function (b) { var t = String(b.buildingId), x = 7, i; for (i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) | 0; h = (h + x) | 0; n++; }); return n + '.' + h; }
  function wantShape(id) {
    if (!shapeMode()) return false; var s = SHP[id], d = S.data[id]; if (!s || s.ver !== cfg('shapeVer', '')) return true;
    if (s.err) return Date.now() - s.err > 600000; // 形のファイルが読めなかったときは、10分は聞き直さない(丸で表示する)
    var b = grayBox(id); if (b && s.box !== b) return true; // 記録しない建物の形をまだ持っていない(または区域の枠が変わった)
    return !!d && !d.merged && s.ids !== idsKey(d.buildings);
  }
  function askItem(id) { var c = S.data[id], o = { areaId: id, ifVer: c && c.ver && !c.merged ? c.ver : '' }; askGeo(id, o); return o; }
  function askGeo(id, o) { if (wantApt(id)) o.apt = aptBox(id) + (APT[id] && APT[id].h ? '|' + APT[id].h : ''); if (wantShape(id)) o.shape = grayBox(id) || 1; if (wantRoad(id)) o.road = roadBox(id) + (RD[id] && RD[id].h ? '|' + RD[id].h : ''); } // 建物の形・道路を、区域データの通信に相乗りして頼む
  // 答えに形が付いていれば受け取る。d: 区域データか「同じ」の答え(付いていた形は外して、別に保存する)
  function takeShapes(id, d) { var r = takeRoads(id, d), q = takeApt(id, d); return takeShapes0(id, d) || r || q; }
  // ---- 国仲・遠方の区域の中にある、アパート区域の建物 ----
  // 記録はアパート区域を開いて付けるので、国仲・遠方の区域では、斜線の入った形と名前だけを出す。区域データの通信に相乗りして受け取り(10分に1回まで。変わっていなければ「同じ」だけ)、端末に保存する
  var APT = {}; // 区域ID → { box, h: 内容の印, at: 受け取った時刻, l: [[建物ID, アパート区域のID, 緯度, 経度, 名前, 形]] }
  function aptBox(id) {
    var ar = areaById(id); if (!ar || ar.isParent || isAptCat(ar)) return ''; var g = kidGeo(id), b = [90, 180, -90, -180]; if (!g) return '';
    geoPolys(g).forEach(function (p) { (p[0] || []).forEach(function (c) { b[0] = Math.min(b[0], c[1]); b[1] = Math.min(b[1], c[0]); b[2] = Math.max(b[2], c[1]); b[3] = Math.max(b[3], c[0]); }); }); return b[2] > b[0] && b[3] > b[1] && b[2] - b[0] < 0.25 && b[3] - b[1] < 0.3 ? b.map(function (v) { return v.toFixed(5); }).join(',') : '';
  }
  function wantApt(id) { var b = aptBox(id), r = APT[id]; return !!b && (!r || r.box !== b || Date.now() - r.at > 600000 || r.at > Date.now() + 60000); }
  function takeApt(id, d) {
    var x = d && d.apt, o = APT[id]; if (!x) return false; delete d.apt; if (x.same && o) { o.at = Date.now(); o.box = x.box; idb.set('geo', 'apt:' + id, o)['catch'](function () {}); return false; } if (!x.l) return false;
    APT[id] = { box: x.box, h: x.h, at: Date.now(), l: x.l }; idb.set('geo', 'apt:' + id, APT[id])['catch'](function () {}); if (!x.l.length && !(o && o.l.length)) return false; dataRev++; return true;
  }
  function aptHere() { // 今開いている区域の枠の中にある、アパート区域の建物 [{ id, area, lat, lng, name, enc }]
    if (!S.cur || (!S.merged && isAptCat(areaById(S.cur) || {}))) return []; var out = [], seen = {}, own = {}; ((S.data[S.cur] || {}).buildings || []).forEach(function (b) { own[b.buildingId] = 1; });
    (S.merged ? S.kids || [] : [S.cur]).forEach(function (k) { var g = APT[k] && kidGeo(k); if (g) APT[k].l.forEach(function (r) { if (seen[r[0]] || own[r[0]] || !inGeo(g, r[2], r[3])) return; seen[r[0]] = 1; out.push({ id: r[0], area: r[1], lat: r[2], lng: r[3], name: r[4], enc: r[5] }); }); }); return out;
  }
  // 斜線の模様(SVG)。色は動作設定で決める。名前は、しま模様(ensureHatch)と別にする(同じ名前だと、先にある方の模様になってしまう)
  function aptHatch() {
    var c = cfg('aptHatchColor', '#795548'), e = document.getElementById('sadoHatchBox'), h = '<svg width="0" height="0" aria-hidden="true"><defs><pattern id="sadoAptHatch" width="8" height="8" patternUnits="userSpaceOnUse"><path d="M0 0H8V8H0z" fill="#fff" fill-opacity="0.8"></path><path d="M-2 2L2 -2M0 8L8 0M6 10L10 6" stroke="' + esc(c) + '" stroke-width="2.4" fill="none"></path></pattern></defs></svg>';
    if (!e) { e = document.createElement('div'); e.id = 'sadoHatchBox'; e.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden'; document.body.appendChild(e); } if (e._c !== c) { e.innerHTML = h; e._c = c; }
    return { color: cfg('aptFrameColor', '#795548'), weight: 1.6, opacity: 1, fillColor: 'url(#sadoAptHatch)', fillOpacity: 1, className: 'sado-apt' };
  }
  var aptLy = {}, aptNm = [];
  function drawApt() { // 建物の形で出していないとき・形のない建物は、丸で出す
    aptLy = {}; aptNm = []; var l = aptHere(); if (!l.length) return; var st = aptHatch(), sm = shapeMode();
    l.forEach(function (o) {
      var ps = []; if (sm && o.enc) { try { ps = shpDec(o.enc); } catch (e) {} } var y = ps.length ? L.polygon(ps, st) : L.circle([o.lat, o.lng], { radius: 4.6, color: st.color, weight: st.weight, opacity: 1, fillColor: st.fillColor, fillOpacity: 1, className: st.className });
      var act = function () { if (H.on || (S.edit && SADO.editMode && SADO.editMode())) return; /* 手書きメモ・編集の作業中は開かない */ openApt(o); }; y._apt = o; y.on('click', act); bLayer.addLayer(y); aptLy[o.id] = y;
      if (y.getBounds) { var hit = L.circleMarker(y.getBounds().getCenter(), { radius: 9, stroke: false, fill: true, fillOpacity: 0, fillColor: '#000' }); hit.on('click', act); bLayer.addLayer(hit); }
    });
  }
  function aptNames(show) { aptNm.forEach(function (m) { bLayer.removeLayer(m); }); aptNm = []; if (show) Object.keys(aptLy).forEach(function (k) { var y = aptLy[k], o = y._apt, c; if (!String(o.name || '').trim()) return; c = y.getBounds ? y.getBounds().getCenter() : y.getLatLng(); var m = L.marker(c, { icon: labelIcon({ buildingName: o.name }), interactive: false }); aptNm.push(m); bLayer.addLayer(m); }); }
  SADO.aptHere = aptHere; SADO.aptLayers = function () { return aptLy; };
  // 取り分けられている建物の詳細(見るだけ)。部屋の一覧は、アパート区域のデータを読んでから出す
  function openApt(o) {
    if (S.sheetBid && draftCount() && !window.confirm('保存していない訪問状況があります。破棄して閉じますか？')) return; S.draft = {}; S.sheetBid = o.id; S.sheetApt = o; renderSheet();
    var id = o.area, again = function () { if (S.sheetApt === o) renderSheet(); }, get = S.data[id] ? Promise.resolve() : areaGet(id).then(function (d) { if (d && !S.data[id]) { S.data[id] = d; dataRev++; } }, function () {});
    get.then(function () { if (S.data[id]) again(); if (!S.online) { if (!S.data[id]) { o.err = 1; again(); } return; } var c = S.data[id], prm = { areaId: id }; if (c && c.ver) prm.ifVer = c.ver;
      return api('getAreaData', prm, true).then(function (d) { if (!d) return; if (!d.same) { d._loaded = Date.now(); S.data[id] = d; dataRev++; idb.set('area', id, d)['catch'](function () {}); return applyQueue(id).then(again); } if (S.data[id]) S.data[id]._loaded = Date.now(); again(); }, function () { if (!S.data[id]) { o.err = 1; again(); } }); });
  }
  SADO.openApt = openApt;
  function takeShapes0(id, d) {
    var x = d && d.shapes; if (!x) return false; delete d.shapes; var l = d.buildings || (S.data[id] && S.data[id].buildings) || [];
    if (x.err) { SHP[id] = { ver: x.ver, ids: idsKey(l), d: (SHP[id] && SHP[id].d) || {}, g: (SHP[id] && SHP[id].g) || [], box: x.box || '', ll: {}, err: Date.now() }; return false; }
    var o = { ver: x.ver, ids: idsKey(l), d: x.d || {}, g: x.g || [], box: x.box || '' }; idb.set('geo', 'shape:' + id, o)['catch'](function () {}); SHP[id] = { ver: o.ver, ids: o.ids, d: o.d, g: o.g, box: o.box, ll: {} }; dataRev++; return true;
  }
  // ---- 道路(QGISの道路レイヤの path・1・2) ----
  // 建物の形で表示しているときだけ、選んだ区域にかかる道路を、建物の下に描く。端末に保存して使い回し、印(roadVer)が変わったときだけ、中身が変わったかを聞く
  var RD = {}; // 区域ID → { ver, box, h: 内容の印, l: [[道路ID, 種類, 形の文字]…], dc: { 道路ID: ほどいた座標 } }
  var RD_TYPES = [['path', '小道(path)'], ['1', '追加道路(細)'], ['2', '追加道路(中)']];
  function roadOn() { return shapeMode() && !!cfg('roadVer', ''); }
  function roadBox(id) { // 区域の範囲。枠のない区域(アパートなど)は、建物の範囲
    var g = kidGeo(id), b = [90, 180, -90, -180], add = function (y, x) { b[0] = Math.min(b[0], y); b[1] = Math.min(b[1], x); b[2] = Math.max(b[2], y); b[3] = Math.max(b[3], x); };
    if (g) geoPolys(g).forEach(function (p) { (p[0] || []).forEach(function (c) { add(c[1], c[0]); }); }); else ((S.data[id] || {}).buildings || []).forEach(function (q) { if (q.lat != null && q.lat !== '' && q.lng != null && q.lng !== '') { add(Number(q.lat) - 0.0004, Number(q.lng) - 0.0005); add(Number(q.lat) + 0.0004, Number(q.lng) + 0.0005); } });
    return b[2] > b[0] && b[3] > b[1] && b[2] - b[0] < 0.25 && b[3] - b[1] < 0.3 ? b.map(function (v) { return v.toFixed(5); }).join(',') : '';
  }
  function wantRoad(id) { if (!roadOn()) return false; var b = roadBox(id), r = RD[id]; if (!b) return false; if (!r) return true; if (r.err) return Date.now() - r.err > 600000; return r.ver !== cfg('roadVer', '') || r.box !== b; }
  function roadKeep(id) { var r = RD[id]; idb.set('geo', 'road:' + id, { ver: r.ver, box: r.box, h: r.h, l: r.l })['catch'](function () {}); }
  function takeRoads(id, d) {
    var x = d && d.roads; if (!x) return false; delete d.roads; var o = RD[id];
    if (x.err) { RD[id] = { ver: x.ver, box: x.box, h: (o && o.h) || '', l: (o && o.l) || [], dc: (o && o.dc) || {}, err: Date.now() }; return false; }
    if (x.same && o) { o.ver = x.ver; o.box = x.box; delete o.err; roadKeep(id); return false; } if (!x.l) return false;
    RD[id] = { ver: x.ver, box: x.box, h: x.h, l: x.l, dc: {} }; roadKeep(id); dataRev++; return true;
  }
  function roadLL(r, e) { if (!r.dc[e[0]]) { try { r.dc[e[0]] = shpDec(e[2], 2).map(function (p) { return p[0]; }); } catch (x) { r.dc[e[0]] = []; } } return r.dc[e[0]]; }
  // 道路が、区域の枠の中(または枠から約15m以内。枠は道路に沿って引いてあることが多いため)を通っているか
  function nearGeo(g, la, ln) {
    if (inGeo(g, la, ln)) return true; var kx = Math.cos(la * Math.PI / 180), R = 0.000135;
    return geoPolys(g).some(function (p) { var r = p[0] || []; for (var i = 0; i + 1 < r.length; i++) { var ax = (r[i][0] - ln) * kx, ay = r[i][1] - la, dx = (r[i + 1][0] - r[i][0]) * kx, dy = r[i + 1][1] - r[i][1], q = dx * dx + dy * dy, t = q ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / q)) : 0; ax += t * dx; ay += t * dy; if (ax * ax + ay * ay < R * R) return true; } return false; });
  }
  function roadIn(ls, g, b) { return ls.some(function (l) { for (var i = 0; i < l.length; i++) { var p = l[i], q = l[i + 1] || p, n = Math.max(1, Math.min(200, Math.ceil(Math.max(Math.abs(q[0] - p[0]), Math.abs(q[1] - p[1])) / 0.0002))); for (var k = 0; k < n; k++) { var y = p[0] + (q[0] - p[0]) * k / n, x = p[1] + (q[1] - p[1]) * k / n; if (y < b[0] || y > b[2] || x < b[1] || x > b[3]) continue; if (!g || nearGeo(g, y, x)) return true; } } return false; }); }
  // ids の区域に出す道路。[{ id, hw, ll: [線…] }]。長い道路は、区域の範囲の少し外までで切る(表示だけ。編集では全体を直せる)
  function roadsOf(ids, full) {
    if (!roadOn()) return []; var out = {}, un = [90, 180, -90, -180], P = 0.0004;
    ids.forEach(function (id) {
      var r = RD[id]; if (!r || !r.l) return; var b = String(r.box).split(',').map(Number), g = kidGeo(id), bb = [b[0] - 0.0002, b[1] - 0.0002, b[2] + 0.0002, b[3] + 0.0002]; if (b.length !== 4) return; un = [Math.min(un[0], b[0]), Math.min(un[1], b[1]), Math.max(un[2], b[2]), Math.max(un[3], b[3])];
      if (!r.vis || r.visFor !== g) { r.vis = {}; r.visFor = g; r.l.forEach(function (e) { if (roadIn(roadLL(r, e), g, bb)) r.vis[e[0]] = 1; }); }
      r.l.forEach(function (e) { if (r.vis[e[0]] && !out[e[0]]) out[e[0]] = { id: e[0], hw: e[1], enc: e[2], st: e[3] || '', ll: roadLL(r, e) }; });
    });
    var l = Object.keys(out).map(function (k) { return out[k]; }); if (full) return l; un = [un[0] - P, un[1] - P, un[2] + P, un[3] + P];
    var inb = function (p) { return p[0] >= un[0] && p[0] <= un[2] && p[1] >= un[1] && p[1] <= un[3]; };
    return l.map(function (o) { var c = []; o.ll.forEach(function (ln) { var cur = null; for (var i = 0; i + 1 < ln.length; i++) { var a = ln[i], z = ln[i + 1], ok = inb(a) || inb(z) || (Math.max(a[0], z[0]) >= un[0] && Math.min(a[0], z[0]) <= un[2] && Math.max(a[1], z[1]) >= un[1] && Math.min(a[1], z[1]) <= un[3]); if (!ok) { cur = null; continue; } if (!cur) { cur = [a]; c.push(cur); } cur.push(z); } }); return { id: o.id, hw: o.hw, ll: c }; }).filter(function (o) { return o.ll.length; });
  }
  // 太さは実際の幅(m)に合わせて、拡大・縮小で変える(細すぎ・太すぎないように上下を決める)
  function roadW(hw) { var z = map ? map.getZoom() : 17, mpp = 156543.03 * Math.cos(38 * Math.PI / 180) / Math.pow(2, z), t = hw === '2' ? [5, 4, 24] : hw === '1' ? [3, 2.5, 15] : [1.1, 2, 4.5]; return Math.round(Math.max(t[1], Math.min(t[2], t[0] / mpp)) * 10) / 10; }
  var roadLy = [], GRAY_ST = { color: '#a5abb1', weight: 0.6, opacity: 0.9, fillColor: '#d9dcdf', fillOpacity: 0.55, interactive: false, className: 'sado-gray' };
  // 見た目は OpenStreetMap にならう。path = 歩道と同じ赤い点線(下に白いふち)、1 = 細い道、2 = 中くらいの道(どちらも白で、灰色のふち)
  function roadStyle(hw, base) { var w = roadW(hw); if (hw === 'path') return base ? { color: '#ffffff', weight: Math.round((w + 2) * 10) / 10, opacity: 0.6 } : { color: '#ea4a36', weight: w, opacity: 1, dashArray: Math.round(w * 6) / 10 + ' ' + Math.round(w * 21) / 10 }; return base ? { color: '#a0a0a0', weight: Math.round((w + 2) * 10) / 10, opacity: 1 } : { color: '#ffffff', weight: w, opacity: 1 }; }
  function roadLines(by, rend) { // 種類ごとに1つの線としてまとめる(本数が多くても軽い)。ふちの線を先に全部描いて、交差点でふちが残らないようにする
    return [['path', 1], ['1', 1], ['2', 1], ['path', 0], ['1', 0], ['2', 0]].map(function (t) { var l = by[t[0]]; if (!l.length) return null; var st = roadStyle(t[0], t[1]); st.interactive = false; st.lineCap = 'round'; st.lineJoin = 'round'; st.className = 'sado-road'; if (rend) st.renderer = rend; var y = L.polyline(l, st); y._road = [t[0], t[1], l.length]; return y; }).filter(Boolean);
  }
  function drawRoads() {
    roadLy = []; if (!bLayer) return; var by = { path: [], '1': [], '2': [] }; roadsOf(S.merged ? S.kids || [] : [S.cur]).forEach(function (o) { if (S.edit && SADO.hideRoad && SADO.hideRoad(o.id)) return; (by[o.hw] || by.path).push.apply(by[o.hw] || by.path, o.ll); });
    roadLy = roadLines(by); roadLy.forEach(function (y) { bLayer.addLayer(y); });
  }
  function roadSync() { roadLy.concat(arLy).forEach(function (y) { if (y._road) y.setStyle(roadStyle(y._road[0], y._road[1])); }); }
  // 編集モード: 足した・直した・消した道路を、手元の控えにすぐ反映する(サーバーから読み直さない)
  SADO.roadLocal = function (id, hw, enc, ver, st) {
    if (!cfg('roadVer', '')) (S.merged ? S.kids || [] : S.cur ? [S.cur] : []).forEach(function (k) { if (!RD[k] && roadBox(k)) RD[k] = { ver: ver, box: roadBox(k), h: '', l: [], dc: {} }; }); // まだ1本もなかったとき
    if (S.settings) S.settings.roadVer = ver; Object.keys(RD).forEach(function (k) { var r = RD[k], had = false; r.l = r.l.filter(function (e) { if (e[0] !== id) return true; had = true; return false; }); delete r.dc[id]; r.vis = null; r.h = '';
      if (enc) { var b = String(r.box).split(',').map(Number), in0 = shpDec(enc, 2).some(function (p) { return p[0].some(function (q) { return q[0] >= b[0] - 0.0004 && q[0] <= b[2] + 0.0004 && q[1] >= b[1] - 0.0004 && q[1] <= b[3] + 0.0004; }); }); if (in0 || had) r.l.push([id, hw, enc, st || '']); } r.ver = ver; roadKeep(k); });
    if (AR.rv) { AR.rv = ver; Object.keys(AR.r).forEach(function (k) { var n = AR.r[k].length, q = k.slice(1).split('_'), y = q[0] * 0.005, z = q[1] * 0.00625; AR.r[k] = AR.r[k].filter(function (e) { return e[0] !== id; }); if (enc && (n !== AR.r[k].length || shpDec(enc, 2).some(function (p) { return p[0].some(function (c) { return c[0] >= y && c[0] <= y + 0.005 && c[1] >= z && c[1] <= z + 0.00625; }); }))) AR.r[k].push([id, hw, enc]); arKeep(k); }); }
    dataRev++;
  };
  SADO.roadsHere = function () { return S.cur ? roadsOf(S.merged ? S.kids || [] : [S.cur], true) : []; }; SADO.roadOn = roadOn; SADO.RD_TYPES = RD_TYPES; SADO.roadLayers = function () { return roadLy; }; SADO.roadStyle = roadStyle;
  // ---- 記録しない建物(納屋・車庫など): 薄い灰色の形だけを、区域の枠の中に出す ----
  // 区域の枠は画面側が持っているので、枠を囲む範囲(南,西,北,東)をサーバーに伝えて受け取り、枠の中のものだけを描く
  var kidGeoC = null;
  function kidGeo(id) { // 区域ID → 枠の形。続けて何度も呼ばれるので、数秒だけ控えを使い回す
    if (!kidGeoC || Date.now() - kidGeoC.t > 3000 || kidGeoC.f !== S.frames || kidGeoC.r !== frRev || kidGeoC.a !== S.areas) { var m = {}; frameFeatures().forEach(function (f) { m[f.areaId] = f.geometry; }); kidGeoC = { t: Date.now(), f: S.frames, r: frRev, a: S.areas, m: m }; }
    return kidGeoC.m[id] || null;
  }
  function geoPolys(g) { return !g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []; }
  function inGeo(g, la, ln) { // 緯度・経度が、枠(GeoJSONの多角形)の中か
    return geoPolys(g).some(function (p) { return p.length && p.reduce(function (c, r, k) { var on = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][1] > la) !== (r[j][1] > la) && ln < (r[j][0] - r[i][0]) * (la - r[i][1]) / (r[j][1] - r[i][1]) + r[i][0]) on = !on; return k ? c && !on : on; }, false); });
  }
  SADO.inGeo = inGeo; SADO.geoPolys = geoPolys;
  function grayBox(id) {
    if (!shapeMode() || cfg('showOtherBuildings', false) !== true) return ''; var g = kidGeo(id); if (!g) return '';
    var b = [90, 180, -90, -180]; geoPolys(g).forEach(function (p) { (p[0] || []).forEach(function (c) { b[0] = Math.min(b[0], c[1]); b[1] = Math.min(b[1], c[0]); b[2] = Math.max(b[2], c[1]); b[3] = Math.max(b[3], c[0]); }); });
    return b[2] > b[0] && b[3] > b[1] ? b.map(function (v) { return v.toFixed(5); }).join(',') + ',n' : ''; // n: 名前も受け取る
  }
  function grayLL(id) { // 区域の中の、記録しない建物の形をまとめたもの(1つの図形として描くので、数が多くても軽い)
    var s = SHP[id]; if (!s || !s.g || !s.g.length || cfg('showOtherBuildings', false) !== true) return null; var g = kidGeo(id); if (!g) return null;
    if (s.gl && s.glFor === g) return s.gl; var out = [], nm = [], enc = [];
    s.g.forEach(function (t0) { try { var hs = t0.indexOf('#'), t = hs < 0 ? t0 : t0.slice(0, hs), ps = shpDec(t); if (!ps.length) return; var r = ps[0][0], a = 90, b = -90, c = 180, d = -180; r.forEach(function (q) { a = Math.min(a, q[0]); b = Math.max(b, q[0]); c = Math.min(c, q[1]); d = Math.max(d, q[1]); }); if (inGeo(g, (a + b) / 2, (c + d) / 2)) { enc.push(t); ps.forEach(function (p) { out.push(p); }); if (hs >= 0) nm.push([(a + b) / 2, (c + d) / 2, decodeURIComponent(t0.slice(hs + 1))]); } } catch (e) {} });
    out.names = nm; out.enc = enc; s.gl = out; s.glFor = g; return out;
  }
  // ---- 周りの建物: 地図に写っている範囲の、選んでいない区域の建物も、薄い形だけで出す(見るだけ。訪問状況の色は付けない) ----
  // ・いつも出す(arAll): 区域を選んでいないときも、建物が見分けられる拡大(17〜)なら出す。全員分は動作設定(showAllBuildings)、端末ごとは「設定」(bldAll)で切れる
  // ・枠のない区域(アパート)を選んでいるとき(arApt): 上の設定に関係なく、拡大16から、道路もいっしょに出す
  // 約500m四方のマスごとに受け取って端末に保存する(同じ場所をもう一度見ても通信しない。圏外でも出る)。QGISのデータを取り込み直したときは受け取り直す。
  // 30分たったマス・この端末で建物を編集したあとは、表示したときに変わっていないかを確かめる(同じなら、中身は受け取らない)
  // 描くのは、マスごとに2つの図形(記録する建物・記録しない建物)だけ。マスが変わったときも、増えた分だけ描く
  var ARZ = 16, ARZ2 = 17, ARMAX = 36, ARAGE = 1800000, arLayer = null, arRend = null, arLy = [], arRoad = [];
  var AR = { sv: '', rv: '', t: {}, r: {}, p: {}, h: {}, c: {}, y: {}, keys: [], busy: false, tm: null, pt: null, tap: null }; // t: マス → [形](頭の ! は記録しない建物)、r: マス → [[道路ID, 種類, 形]]、p: ほどいた座標、h: マスの印、c: 確かめた時刻、y: 描いたもの
  var AR_REC = { color: '#66717d', weight: 0.9, opacity: 0.9, fillColor: '#b9c2cc', fillOpacity: 0.5, interactive: false, className: 'sado-near' };
  function arApt() { return !!map && !!S.cur && !S.merged && shapeMode() && isAptCat(areaById(S.cur) || {}); }
  function arAllOk() { return shapeMode() && cfg('showAllBuildings', false) === true; } // 全員分の設定(動作設定の「選んでいない区域の建物も表示」)
  function arAll() { return !!map && arAllOk() && getPrefs().bldAll !== '0'; }
  function arOn() { return arApt() || arAll(); }
  function arKeys() { // 写っている範囲のマス。広すぎるときは空
    var b = map.getBounds(), sw = b.getSouthWest(), ne = b.getNorthEast(), P = 0.0003, y0 = Math.floor((sw.lat - P) / 0.005 + 1e-9), y1 = Math.floor((ne.lat + P) / 0.005 + 1e-9), x0 = Math.floor((sw.lng - P) / 0.00625 + 1e-9), x1 = Math.floor((ne.lng + P) / 0.00625 + 1e-9), o = [], y, x;
    if (!((y1 - y0 + 1) * (x1 - x0 + 1) <= ARMAX)) return o; for (y = y0; y <= y1; y++) for (x = x0; x <= x1; x++) o.push('m' + y + '_' + x); return o;
  }
  function arSync() {
    var ks = arOn() && map.getZoom() >= (arApt() ? ARZ : ARZ2) ? arKeys() : []; if (!ks.length) { if (AR.keys.length) { AR.keys = []; arPaint(); } return; }
    var sv = cfg('shapeVer', '') + '.' + cfg('mapVer', ''), rv = roadOn() ? cfg('roadVer', '') : ''; if (AR.sv !== sv) { AR.sv = sv; AR.t = {}; AR.p = {}; AR.h = {}; AR.c = {}; } if (AR.rv !== rv) { AR.rv = rv; AR.r = {}; }
    if (ks.join() !== AR.keys.join()) { AR.keys = ks; arTrim(); } arPaint(); if (AR.busy) return;
    var road = arApt() && !!rv, ed = S.editedAt && Date.now() - S.editedAt > 5000 ? S.editedAt : 0, noT = function (k) { return !AR.t[k]; }, noR = function (k) { return road && !AR.r[k]; }, old = function (k) { return !!AR.t[k] && S.online && !!S.token && (Date.now() - (AR.c[k] || 0) > ARAGE || ed > (AR.c[k] || 0)); };
    var need = function () { return ks.filter(function (k) { return noT(k) || noR(k) || old(k); }); }, l = need(); if (!l.length) return; AR.busy = true;
    Promise.all(l.map(function (k) { return !noT(k) && !noR(k) ? null : idb.get('geo', 'ar:' + k).then(function (o) { if (!o) return; if (o.sv === AR.sv && o.t && !AR.t[k]) { AR.t[k] = o.t; AR.h[k] = o.h || ''; AR.c[k] = o.c || 0; } if (AR.rv && o.rv === AR.rv && o.r && !AR.r[k]) AR.r[k] = o.r; }, function () {}); })).then(function () {
      l = need(); if (!l.length || !S.online || !S.token) return false; arPaint(); l = l.slice(0, 12); var tb = l.filter(function (k) { return noT(k) || old(k); }), hv = {}, t0 = Date.now(); tb.forEach(function (k) { if (AR.t[k] && AR.h[k]) hv[k] = AR.h[k]; });
      return api('getAround', { tb: tb, tr: l.filter(noR), hv: hv }, true).then(function (x) {
        warmSoon(x.warm); if (x.sv + '.' + (x.mv || '') !== AR.sv || (road && x.rv !== AR.rv)) return false; // 取り込み直した直後: 設定が新しくなってから、もう一度受け取る
        l.forEach(function (k) { if (x.t[k]) { AR.t[k] = x.t[k]; delete AR.p[k]; } if (x.h && x.h[k]) AR.h[k] = x.h[k]; if (tb.indexOf(k) >= 0) AR.c[k] = t0; if (x.r[k]) AR.r[k] = x.r[k]; arKeep(k); }); return true;
      });
    }).then(function (more) { AR.busy = false; arPaint(); if (more || AR.keys.join() !== ks.join()) arLater(50); }, function () { AR.busy = false; if (S.online && S.token) arLater(15000); });
  }
  function arKeep(k) { idb.set('geo', 'ar:' + k, { sv: AR.sv, t: AR.t[k], h: AR.h[k], c: AR.c[k], rv: AR.rv, r: AR.r[k] })['catch'](function () {}); }
  function arTrim() { var on = {}, l = Object.keys(AR.t); if (l.length < 90) return; AR.keys.forEach(function (k) { on[k] = 1; }); l.forEach(function (k) { if (!on[k]) { delete AR.t[k]; delete AR.p[k]; delete AR.h[k]; delete AR.c[k]; delete AR.r[k]; } }); } // あちこち見たときは、写っていない所をメモリから外す(端末の保存は残る)
  function arLater(ms) { clearTimeout(AR.tm); if (arOn() || AR.keys.length) AR.tm = setTimeout(arSync, ms || 400); }
  function arShapes(k) { // マスの建物をほどく: [{ enc, gray, ll }]
    if (!AR.t[k]) return []; if (!AR.p[k]) AR.p[k] = AR.t[k].map(function (t) { var g = t.charAt(0) === '!', q = (g ? t.slice(1) : t).split('#'), l = []; try { l = shpDec(q[0]); } catch (e) {} return { enc: q[0], gray: g, name: q[1] ? decodeURIComponent(q[1]) : '', ll: l }; }).filter(function (o) { return o.ll.length; }); return AR.p[k];
  }
  function arOwn() { // 選んでいる区域のほうで描いている建物(周りの建物としては描かない)
    var own = {}, add = function (b) { if (b.sh) own[b.sh] = 1; }; if (!S.cur) return own;
    (S.merged ? S.kids || [] : [S.cur]).forEach(function (id) { var s = SHP[id], d = S.data[id], g = s && grayLL(id); if (s) Object.keys(s.d).forEach(function (i) { own[s.d[i]] = 1; }); if (g) g.enc.forEach(function (e) { own[e] = 1; }); else if (s && arApt()) (s.g || []).forEach(function (t) { own[t.split('#')[0]] = 1; }); ((d && d.buildings) || []).forEach(add); });
    aptHere().forEach(function (o) { if (o.enc) own[o.enc] = 1; }); return own;
  }
  function arDrawn() { var o = {}; if (arAll() && !S.edit) Object.keys(AR.y).forEach(function (k) { o[k] = 1; }); return o; } // 背景の建物を消してよいマス
  function arPaint() { // 前に描いたマスと比べ、変わったマスだけを描き直す。1回に長くかけず、残りは次に回す(指の動きを妨げない)
    if (!arLayer) return; clearTimeout(AR.pt); var ks = arOn() ? AR.keys : [], on = {}, all = arAll(), other = cfg('showOtherBuildings', false) === true, t0 = Date.now(), made = 0, more = false, drop = function (k) { AR.y[k].ly.forEach(function (y) { arLayer.removeLayer(y); }); delete AR.y[k]; };
    ks.forEach(function (k) { on[k] = 1; }); Object.keys(AR.y).forEach(function (k) { if (!on[k]) drop(k); }); arRoad.forEach(function (y) { arLayer.removeLayer(y); }); arRoad = [];
    if (ks.length) {
      var own = arOwn(), mode = (all ? 'a' : '') + (other ? 'o' : '');
      ks.forEach(function (k) {
        if (!AR.t[k]) { if (AR.y[k]) drop(k); return; } var y = AR.y[k], skip = [], l = []; arShapes(k).forEach(function (o, i) { if (own[o.enc]) skip.push(i); else if (!o.gray || other) l.push(o); }); var sk = mode + skip.join();
        if (y && y.t === AR.t[k] && y.sk === sk) return; if (made && Date.now() - t0 > 24) { more = true; return; } if (y) drop(k); made++; y = AR.y[k] = { t: AR.t[k], sk: sk, l: l, ly: [] };
        [[true, GRAY_ST], [false, all ? AR_REC : GRAY_ST]].forEach(function (z) { var ps = [], st = {}, q; l.forEach(function (o) { if (o.gray === z[0]) o.ll.forEach(function (p) { ps.push(p); }); }); if (!ps.length) return; for (q in z[1]) st[q] = z[1][q]; if (z[0] && all) st.className = 'sado-gray sado-far'; if (arRend) st.renderer = arRend; var gy = L.polygon(ps, st); gy._gray = ps.length; gy._around = 1; gy._rec = !z[0]; y.ly.push(gy); arLayer.addLayer(gy); });
      });
      if (AR.rv && arApt()) { var by = { path: [], '1': [], '2': [] }, seen = {}; roadsOf([S.cur]).forEach(function (o) { seen[o.id] = 1; }); ks.forEach(function (k) { (AR.r[k] || []).forEach(function (e) { if (seen[e[0]]) return; seen[e[0]] = 1; if (S.edit && SADO.hideRoad && SADO.hideRoad(e[0])) return; try { shpDec(e[2], 2).forEach(function (p) { (by[e[1]] || by.path).push(p[0]); }); } catch (x) {} }); }); arRoad = roadLines(by, arRend); arRoad.forEach(function (y) { arLayer.addLayer(y); }); }
    }
    arLy = arRoad.slice(); Object.keys(AR.y).forEach(function (k) { arLy = arLy.concat(AR.y[k].ly); }); if (more) AR.pt = setTimeout(arPaint, 0); tileSync();
  }
  // 押した場所にある、周りの建物(記録するもの)の区域。near: ちょうど上でなくても、近く(12px)ならよい
  function arHit(ll, near) {
    if (!ll || !arAll() || S.edit || H.on || map.getZoom() < ARZ2) return ''; var la = Number(ll.lat), ln = Number(ll.lng), hit = null, best = 1e9, p0 = near && map.latLngToContainerPoint([la, ln]);
    Object.keys(AR.y).forEach(function (k) { AR.y[k].l.forEach(function (o) { if (hit || o.gray) return; var q = o.ll[0][0][0]; if (Math.abs(q[0] - la) > 0.002 || Math.abs(q[1] - ln) > 0.002) return; if (inLL(o.ll, la, ln)) hit = o; }); });
    if (!hit && near) Object.keys(AR.y).forEach(function (k) { AR.y[k].l.forEach(function (o) { if (o.gray) return; var q = o.ll[0][0][0]; if (Math.abs(q[0] - la) > 0.0006 || Math.abs(q[1] - ln) > 0.0006) return; var p = map.latLngToContainerPoint(innerPt(o.ll[0][0])), d = Math.sqrt((p.x - p0.x) * (p.x - p0.x) + (p.y - p0.y) * (p.y - p0.y)); if (d <= 12 && d < best) { best = d; hit = o; } }); });
    if (!hit) return ''; var c = innerPt(hit.ll[0][0]), C = frameCtx(), l = frameFeatures().filter(function (f) { var a = C.byId[f.areaId]; return a && !a.isParent && C.inMap[a.areaId] && C.shown(a) && inGeo(f.geometry, c[0], c[1]); }); // 小さな区域を先に(アパート区域の枠と重なっているとき)
    return (l.filter(function (f) { return C.byId[f.areaId].parentId; })[0] || l[0] || { areaId: '' }).areaId;
  }
  function arTapFrame(ev) { var id = !S.cur && arHit(ev && ev.latlng, true); if (!id) return false; selectArea(id); return true; } // 区域を選んでいないとき: 建物を押したら、その建物の区域を開く
  function arTapMap(ev) { // 区域を選んでいるとき: ほかの区域の建物を押したら知らせ、もう一度押したら開く(記録の途中に、誤って区域が変わらないように)
    if (!S.cur || S.edit) return; try { var tg = ev.originalEvent && ev.originalEvent.target; if (tg && tg.classList && tg.classList.contains('leaflet-interactive')) return; } catch (e) {} // 選んでいる区域の建物・枠を押したときは、そちらで受ける
    var id = arHit(ev && ev.latlng), a = id && areaById(id), was = AR.tap; AR.tap = null; if (!a || id === S.cur || (S.merged && (S.kids || []).indexOf(id) >= 0)) return;
    if (was && was.id === id && Date.now() - was.t < 5000) { if (S.sheetBid && draftCount() && !window.confirm('保存していない訪問状況があります。破棄して、「' + a.areaName + '」を開きますか？')) return; selectArea(id); return; }
    AR.tap = { id: id, t: Date.now() }; toast('「' + a.areaName + '」の建物です。もう一度押すと、この区域を開きます。', 4500);
  }
  function arReset() { AR.keys = []; arPaint(); arLater(10); }
  SADO.around = function () { return { on: arOn(), all: arAll(), apt: arApt(), keys: AR.keys.slice(), layers: arLy, busy: AR.busy, t: AR.t, r: AR.r, h: AR.h, c: AR.c, y: AR.y, sync: arSync, hit: arHit, zone: function () { return zoneA; } }; }; // 動作確認用
  // 編集モード: 選んでいる区域にある、記録しない建物の一覧 [{ enc, name, pt: 中の1点, ll }]。アパートの区域では、写っている範囲
  SADO.graysHere = function () {
    if (!S.cur || !shapeMode() || cfg('showOtherBuildings', false) !== true) return []; var out = [], seen = {}, s = SHP[S.cur], g = kidGeo(S.cur), apt = arApt(), add = function (enc, name, ll) { if (seen[enc] || !ll.length) return; seen[enc] = 1; var c = innerPt(ll[0][0]); if (!apt && g && !inGeo(g, c[0], c[1])) return; out.push({ enc: enc, name: name, pt: c, ll: ll }); };
    ((s && s.g) || []).forEach(function (t) { var q = t.split('#'), l = []; try { l = shpDec(q[0]); } catch (e) {} add(q[0], q[1] ? decodeURIComponent(q[1]) : '', l); }); if (apt) AR.keys.forEach(function (k) { arShapes(k).forEach(function (o) { if (o.gray) add(o.enc, o.name, o.ll); }); }); return out;
  };
  // 端末に保存した区域データを読む(建物の形も一緒に読む)
  function areaGet(id) {
    var g = SHP[id] || !shapeMode() ? null : idb.get('geo', 'shape:' + id).then(function (o) { if (o && o.d && !SHP[id]) SHP[id] = { ver: o.ver, ids: o.ids, d: o.d, g: o.g || [], box: o.box || '', ll: {} }; }, function () {});
    var rd = RD[id] || !roadOn() ? null : idb.get('geo', 'road:' + id).then(function (o) { if (o && o.l && !RD[id]) RD[id] = { ver: o.ver, box: o.box, h: o.h || '', l: o.l, dc: {} }; }, function () {});
    var ap = APT[id] ? null : idb.get('geo', 'apt:' + id).then(function (o) { if (o && o.l && !APT[id]) APT[id] = { box: o.box, h: o.h || '', at: o.at || 0, l: o.l }; }, function () {});
    return Promise.all([idb.get('area', id), g, rd, ap]).then(function (r) { return r[0]; });
  }
  // 形の文字 ⇔ 座標。緯度38・経度138からの差(1cm単位)の差分を、手書きメモと同じ方式で縮める。「,」は輪(穴)の区切り、「;」は離れた部分の区切り。輪の最後の点(最初と同じ)は省く
  function shpEnc(polys, sc) { // [[[ [緯度,経度], … ], …], …]。sc: 座標の細かさ(建物・道路は小数7桁、区域の枠は6桁)
    sc = sc || 1e7;
    function e1(v) { v = v < 0 ? ~(v << 1) : (v << 1); var t = ''; while (v >= 0x20) { t += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return t + String.fromCharCode(v + 63); }
    return polys.map(function (p) { return p.map(function (r) { var a = 0, g = 0; return r.map(function (q) { var y = Math.round((q[0] - 38) * sc), x = Math.round((q[1] - 138) * sc), o = e1(y - a) + e1(x - g); a = y; g = x; return o; }).join(''); }).join(','); }).join(';');
  }
  function shpDec(str, min, sc) { // min: 1つの輪に必要な点の数(ふつうは3。道路の線は2)
    return String(str || '').split(';').map(function (p) { return p.split(',').map(function (r) {
      var i = 0, a = 0, g = 0, out = []; function d1() { var v = 0, sh = 0, b; do { b = r.charCodeAt(i++) - 63; v |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20 && i < r.length); return (v & 1) ? ~(v >> 1) : (v >> 1); }
      while (i < r.length) { a += d1(); g += d1(); out.push(sc ? [(38 * sc + a) / sc, (138 * sc + g) / sc] : [38 + a / 1e7, 138 + g / 1e7]); } return out;
    }).filter(function (r) { return r.length >= (min || 3); }); }).filter(function (p) { return p.length; });
  }
  // 建物の中の1点(重心。へこんだ形などで外に出るときは、内側の点)。[緯度, 経度]
  function innerPt(r) { // r: 輪 [[緯度,経度]…](最後の点は省いてある)
    var o = r[0], a = 0, x = 0, y = 0, n = r.length, i, p, q, c; for (i = 0; i < n; i++) { p = r[i]; q = r[(i + 1) % n]; var py = p[0] - o[0], px = p[1] - o[1], qy = q[0] - o[0], qx = q[1] - o[1]; c = px * qy - qx * py; a += c; x += (px + qx) * c; y += (py + qy) * c; }
    var la = a ? o[0] + y / (3 * a) : o[0], ln = a ? o[1] + x / (3 * a) : o[1], xs = [];
    for (i = 0; i < n; i++) { p = r[i]; q = r[(i + 1) % n]; if ((p[0] > la) !== (q[0] > la)) xs.push((q[1] - p[1]) * (la - p[0]) / (q[0] - p[0]) + p[1]); }
    xs.sort(function (u, v) { return u - v; }); var best = null, w = -1; for (i = 0; i + 1 < xs.length; i += 2) { if (ln >= xs[i] && ln <= xs[i + 1]) { best = ln; break; } if (xs[i + 1] - xs[i] > w) { w = xs[i + 1] - xs[i]; best = (xs[i] + xs[i + 1]) / 2; } }
    return [Math.round(la * 1e6) / 1e6, Math.round((best === null ? ln : best) * 1e6) / 1e6];
  }
  SADO.innerPt = innerPt; SADO.shpEnc = shpEnc; SADO.shpDec = shpDec; SADO.shapeOf = function (areaId, bid) { return shapeLL(areaId, bid); }; SADO.shapeMode = function () { return shapeMode(); };
  // 建物の形: アプリで直した形・描いた形(b.sh)があればそれ、なければQGISから取り込んだ形
  var shLL = {};
  function bldLL(areaId, b) { if (!b.sh) return shapeLL(areaId, b.buildingId); if (!shLL[b.sh]) { try { shLL[b.sh] = shpDec(b.sh); } catch (e) { shLL[b.sh] = []; } } return shLL[b.sh].length ? shLL[b.sh] : null; }
  SADO.bldLL = bldLL;
  function inLL(ps, la, ln) { return ps.some(function (p) { return p.reduce(function (c, r, k) { var on = false; for (var i = 0, j = r.length - 1; i < r.length; j = i++) if ((r[i][0] > la) !== (r[j][0] > la) && ln < (r[j][1] - r[i][1]) * (la - r[i][0]) / (r[j][0] - r[i][0]) + r[i][1]) on = !on; return k ? c && !on : on; }, false); }); }
  // 編集モード: その場所にある、記録する建物・記録しない建物
  SADO.bldAt = function (la, ln) { var d = S.data[S.cur]; return (d && d.buildings.filter(function (b) { var l = bldLL(b.areaId || S.cur, b); return l && inLL(l, la, ln); })[0]) || null; };
  SADO.inLL = inLL;
  SADO.grayAt = function (la, ln) { if (arApt()) { var ho = SADO.graysHere().filter(function (o) { return inLL(o.ll, la, ln); })[0]; return ho ? { enc: ho.enc, name: ho.name, pt: ho.pt } : null; } var s = SHP[S.cur]; if (!s || !s.g || !shapeMode() || cfg('showOtherBuildings', false) !== true) return null; for (var i = 0; i < s.g.length; i++) { var t = s.g[i].split('#'), l = shpDec(t[0]); if (l.length && Math.abs(l[0][0][0][0] - la) < 0.003 && inLL(l, la, ln)) return { enc: t[0], name: t[1] ? decodeURIComponent(t[1]) : '', pt: innerPt(l[0][0]) }; } return null; };
  // 記録する建物を灰色にしたとき・それを取り消したとき、手元の形も移す
  SADO.bldToGray = function (areaId, b) {
    var s = SHP[areaId]; if (!s) return; var enc = b.sh || s.d[b.buildingId]; if (!enc) return; s.g = (s.g || []).concat([enc + (String(b.buildingName || '').trim() ? '#' + encodeURIComponent(String(b.buildingName).trim().slice(0, 40)) : '')]); s.gl = null; shKeep(areaId);
  };
  SADO.bldBack = function (areaId, b) { var s = SHP[areaId], enc = b.sh || (s && s.d[b.buildingId]); if (s && enc) { s.g = (s.g || []).filter(function (t) { return t.split('#')[0] !== enc; }); s.gl = null; } shKeep(areaId); };
  SADO.shForget = function (areaId, bid) { var s = SHP[areaId]; if (s) { delete s.d[bid]; delete s.ll[bid]; } shKeep(areaId); }; // 建物を消したとき
  function shKeep(areaId) { var s = SHP[areaId], d = S.data[areaId]; if (!s) return; if (d && !d.merged) s.ids = idsKey(d.buildings); idb.set('geo', 'shape:' + areaId, { ver: s.ver, ids: s.ids, d: s.d, g: s.g, box: s.box })['catch'](function () {}); }
  SADO.arForget = function (encs) { var w = {}; encs.forEach(function (e) { if (e) w[e] = 1; }); Object.keys(AR.t).forEach(function (k) { var n = AR.t[k].length, t2 = AR.t[k].filter(function (t) { return !w[(t.charAt(0) === '!' ? t.slice(1) : t).split('#')[0]]; }); if (t2.length !== n) { AR.t[k] = t2; AR.h[k] = ''; delete AR.p[k]; arKeep(k); } }); }; // アパート区域の周りの表示からも消す
  // 記録しない建物を記録する建物にしたとき、手元の形も移す(サーバーから受け取り直さない)
  SADO.grayToBld = function (areaId, enc, bid) { var s = SHP[areaId], d = S.data[areaId]; if (!s) return; s.g = (s.g || []).filter(function (t) { return t.split('#')[0] !== enc; }); s.gl = null; s.d[bid] = enc; if (d) s.ids = idsKey(d.buildings); idb.set('geo', 'shape:' + areaId, { ver: s.ver, ids: s.ids, d: s.d, g: s.g, box: s.box })['catch'](function () {}); };
  function shapeLL(areaId, bid) { var s = SHP[areaId]; if (!s || !s.d[bid]) return null; if (!s.ll[bid]) { try { s.ll[bid] = shpDec(s.d[bid]); } catch (e) { s.ll[bid] = []; } } return s.ll[bid].length ? s.ll[bid] : null; }
  // 建物の形の画面での見た目: 拒否・注意の枠の太さは、丸と同じく、建物の大きさ(短い辺の半分)に合わせる
  function shapeR(bb) { var a = bb.getSouthWest(), c = bb.getNorthEast(), h = (c.lat - a.lat) * 111320, w = (c.lng - a.lng) * 111320 * Math.cos(a.lat * Math.PI / 180); return Math.max(1.4, Math.min(4.6, Math.min(h, w) / 2)); }

  // すでに端末(メモリ・保存領域)にある区域は、待たずにすぐ出す。最新のデータは裏で取り直す(アプリを開く時に先に取っておくので、切り替えがパッと出る)
  var bgT = {}, bgP = {}; // bgP: 裏での確認が終わったことを知らせる約束(freshBld が待つ)
  function bgRefresh(areaId) {
    if (!S.online || !S.token || (S.merged && areaId === S.cur) || (bgT[areaId] && Date.now() - bgT[areaId] < 30000)) return; bgT[areaId] = Date.now(); // 大きな区域を開いているときは、まとめたデータを上書きしない
    // 手元のデータの版を送り、サーバーの内容が同じなら中身を受け取らない(以前は毎回すべて受け取り、送信時刻の違いで「変わった」と判断して描き直していた)
    var t0 = Date.now(), c0 = S.data[areaId], prm = { areaId: areaId }; if (c0 && c0.ver && !c0.merged) prm.ifVer = c0.ver; askGeo(areaId, prm);
    bgP[areaId] = api('getAreaData', prm, true).then(function (d) {
      if (!d || d.same) { if (S.data[areaId]) S.data[areaId]._loaded = Date.now(); if (d && takeShapes(areaId, d) && S.cur === areaId) drawBuildings(false); return; } // 編集モードでも形を出すので、形が遅れて届いたら描き直す
      if (S.merged && areaId === S.cur) return;
      if (S.editedAt && S.editedAt >= t0) { bgT[areaId] = 0; return; } // 聞いてから答えが届くまでの間に、編集モードで保存した: 古い内容で上書きしない
      if (S.sheetBid && draftCount()) return; // 入力途中のものがあるときは、そのままにしておく
      takeShapes(areaId, d); d._loaded = Date.now(); S.data[areaId] = d; dataRev++; idb.set('area', areaId, d); return applyQueue(areaId).then(function () { if (S.merged && S.kids && S.kids.indexOf(areaId) >= 0 && !S.edit && !(S.sheetBid && draftCount())) { mergeKids(S.cur, true); if (S.sheetBid) renderSheet(); return; } /* 変わった区域はもう読んだので、ほかの区域は読み直さずにまとめ直すだけ */ /* 地図は selectParent の中で描き直す */ if (S.cur === areaId) { drawBuildings(false); if (S.sheetBid && !S.edit) renderSheet(); } if (!$('#home').classList.contains('hidden')) renderHome(); });
    }, function () { bgT[areaId] = 0; });
  }
  SADO._bg = bgT; // 動作確認用
  // 開いた区域から建物を探す(検索・報告から開くとき)。区域は、端末に残っている前の内容で先に開くので、そこにない建物(あとから増えた・取り込み直した)は、裏での確認が終わるのを待って、もう一度探す。
  // 返すもの: { b: 建物(なければ null), sure: 最新の内容で確かめたか }
  function freshBld(areaId, hit) {
    var t0 = Date.now(), look = function () { var d = S.data[areaId], b = d && d.buildings && d.buildings.filter(hit)[0]; return { b: b || null, sure: !!b || !!(d && (d._loaded || 0) > t0 - 15000) }; };
    var r = look(); if (r.b || r.sure || !S.online || !S.token) return Promise.resolve(r); toast('最新の内容を確かめています…', 8000);
    return Promise.resolve(bgP[areaId]).then(function () { var x = look(); if (x.b || x.sure || !isCur(areaId)) return x; bgT[areaId] = 0; bgRefresh(areaId); return Promise.resolve(bgP[areaId]).then(look); }).then(function (x) { if (x.b) toast('', 1); return x; });
  }
  var GONE = 'この建物は、今はこの区域にありません(削除されたか、別の区域に移りました)。', UNSURE = 'この建物は、端末に残っている内容にはありません。最新の内容を確かめられなかったので、電波のあるところで、もう一度開いてください。';
  function loadAreaData(areaId, force, lite) { // lite: 自動更新。サーバーの内容が手元と同じなら、中身を受け取らない
    if (S.merged && areaId === S.cur) return selectParent(areaId, true, lite); // 大きな区域を開いているときは、小さな区域をまとめ直す(まとめたデータを空の親データで上書きしない)
    // 一括クリアなどのあとは、それより前に読み込んだデータを使わず、サーバーから読み直す(古い訪問状況を一瞬でも見せない)
    if (!force && S.freshAfter && (!S.data[areaId] || (S.data[areaId]._loaded || 0) < S.freshAfter)) { var fresh = function (d) { return !d || (d._loaded || 0) < S.freshAfter; }; if (!S.data[areaId] || fresh(S.data[areaId])) { if (S.online) force = true; } }
    if (!force) {
      var fast = function () { bgRefresh(areaId); return applyQueue(areaId).then(function () { return loadGeo(areaId); }); };
      if (S.data[areaId]) return fast();
      return areaGet(areaId).then(function (d) { if (!d) return loadAreaData0(areaId, force); S.data[areaId] = d; dataRev++; return fast(); });
    }
    return loadAreaData0(areaId, force, lite);
  }
  function loadAreaData0(areaId, force, lite) {
    var local = function () { return areaGet(areaId).then(function (d) { if (!d) throw new Error('この区域は、まだ端末に保存されていません。電波のあるところで一度開いてください。'); S.data[areaId] = d; dataRev++; }); };
    var cur0 = S.data[areaId], prm = { areaId: areaId }; if (lite && cur0 && cur0.ver && !cur0.merged) prm.ifVer = cur0.ver; askGeo(areaId, prm);
    var p = (S.online || force) ? api('getAreaData', prm, force).then(function (d) { if (d && d.same) { if (S.data[areaId]) S.data[areaId]._loaded = Date.now(); takeShapes(areaId, d); return; } takeShapes(areaId, d); d._loaded = Date.now(); S.data[areaId] = d; dataRev++; return idb.set('area', areaId, d); }, function (e) { if (e.server) throw e; return local(); }) : local();
    return p.then(function () { return applyQueue(areaId); }).then(function () { return loadGeo(areaId); });
  }
  // 区域を選んだら、その区域の枠(なければ建物)に合わせて、地図を動かして拡大する
  function fitArea(ids) {
    if (!map) return;
    try {
      var b = null, add = function (pb) { if (pb && pb.isValid && pb.isValid()) { if (!b) b = L.latLngBounds(pb.getSouthWest(), pb.getNorthEast()); else b.extend(pb); } };
      frameFeatures().forEach(function (f) { if (ids.indexOf(f.areaId) >= 0) add(L.polygon(geomToLatLngs(f.geometry)).getBounds()); });
      if (!b && bLayer && bLayer.getBounds) add(bLayer.getBounds());
      if (!b) { var bs = []; Object.keys(bShapes).forEach(function (k) { var sh = bShapes[k]; add(sh.getBounds ? sh.getBounds() : L.latLngBounds([sh.getLatLng()])); }); }
      if (!b || !b.isValid()) return;
      map.invalidateSize();
      var z = Math.min(19, map.getBoundsZoom(b, false, L.point(8, 8))); // 回転する地図でも確実に動くよう、中心と拡大率を直接決める(余白は小さく)
      var cz = map.getZoom(), vb = map.getBounds();
      if (cz >= z && vb.intersects(b)) return; // すでに、その区域が収まる以上に拡大していて、区域が見えているなら、地図は動かさない
      map.setView(b.getCenter(), z, { animate: false }); // 区域が画面の外にあるときは、拡大したままにせず、区域の全体が入る大きさにする
    } catch (e) { try { map.fitBounds(b, { padding: [8, 8], maxZoom: 19, animate: false }); } catch (e2) {} }
  }
  // 区域を開いている間の案内と、「最後に選んだ区域だけを開く」しくみ。
  // (以前は、読み込みの間に何も出ず、待つ間にタップした区域が、読み終わった順に次々と開いていた)
  var nav = { n: 0, id: '', p: null, t: null };
  function navStart(id) {
    var my = ++nav.n, a = areaById(id); nav.id = id; clearTimeout(nav.t);
    nav.t = setTimeout(function () { if (nav.n !== my) return; var e = $('#navBusy'); if (!e) { e = document.createElement('div'); e.id = 'navBusy'; e.setAttribute('role', 'status'); document.body.appendChild(e); } e.innerHTML = '<i class="spin"></i><span>' + esc(a ? a.areaName : '') + ' を開いています…</span>'; e.classList.remove('hidden'); }, 120);
    return my;
  }
  function navEnd(my) { if (my !== undefined && nav.n !== my) return; clearTimeout(nav.t); nav.id = ''; nav.p = null; var e = $('#navBusy'); if (e) e.classList.add('hidden'); }
  function navCancel() { nav.n++; navEnd(); }
  function selectArea(areaId, bid) {
    navCancel(); var my = nav.n;
    var a = areaById(areaId); toast((a ? a.areaName : '') + ' を読み込み中…', 1500);
    return loadAreaData(areaId).then(function () {
      if (nav.n !== my) return; // 読み込みの間に、別の区域が選ばれた
      if (SADO.onAreaChange) SADO.onAreaChange();
      S.cur = areaId; lastAuto = Date.now(); /* 開いたばかりなので、次の自動更新は間隔のあとでよい */ S.merged = false; S.sub = null; closeSheet(true); drawFrames(); drawBuildings(false); updateTitle(); closePanels(); if (SADO.onAreaShown) SADO.onAreaShown();
      var d = S.data[areaId]; if (d && d.area) { var i = S.areas.map(function (x) { return x.areaId; }).indexOf(areaId); if (i >= 0) S.areas[i] = d.area; }
      if (!bid) { fitArea([areaId]); setTimeout(function () { if (isCur(areaId)) fitArea([areaId]); }, 250); }
      if (bid) { var bq = S.data[areaId] && S.data[areaId].buildings.filter(function (x) { return x.buildingId === bid; })[0]; if (bq && bq.lat != null && map) { map.setView([bq.lat, bq.lng], Math.max(map.getZoom(), 17)); } openBuilding(bid); }
      if (a && !a.canEdit && !S.edit) toast(a.inUse ? '「' + a.areaName + '」は担当外のため、見るだけです。' : '「' + a.areaName + '」は使用中ではないため、見るだけです。', 3500);
      joinParent(areaId);
    })['catch'](function (e) { toast(e.message, 5000); });
  }
  // 小さな区域を直接開いたとき(一覧・検索・報告から): 先にその区域を出し、あとから、同じ大きな区域の中の、ほかの小さな区域も出す(地図の位置・開いている窓は変えない)。
  // 読めないとき(電波がなく、端末にもない)は、その区域だけのまま
  function isCur(id) { return S.cur === id || !!(S.merged && S.sub === id); } // その小さな区域を選んでいるか(大きな区域の中で選んでいるときも含む)
  function joinParent(id) {
    var a = areaById(id), pid = a && a.parentId, my = nav.n; if (!pid || !areaById(pid) || S.edit) return Promise.resolve();
    var kids = mapAreas().filter(function (x) { return x.parentId === pid; }).map(function (x) { return x.areaId; }); if (kids.indexOf(id) < 0) return Promise.resolve();
    var still = function () { return nav.n === my && S.cur === id && !S.merged && !S.edit; };
    return loadKids(pid, kids).then(function go() { if (!still()) return; if (H.on || draftCount()) { setTimeout(go, 1500); return; } S.sub = id; mergeKids(pid, true); if (S.sheetBid) renderSheet(); }, function () {});
  }
  // 左上の「戻る」: 小さな区域 → その大きな区域 → 選択なし の順に戻る
  function goBack() {
    if (S.edit) { if (SADO.editBack) SADO.editBack(); else clearArea(); return; } // 編集モード: 子区域 → その親区域 → 選択なし
    if (S.merged && S.sub) { S.sub = null; closeSheet(true); drawFrames(); drawBuildings(false); updateTitle(); fitArea(S.kids); return; }
    var id = S.cur, a = !S.merged && areaById(id), pid = a && a.parentId; if (!pid || nav.id === pid || !mapAreas().some(function (x) { return x.parentId === pid; })) { clearArea(); return; } // 大きな区域を読んでいる途中でもう一度押したら、選択を解除する
    selectParent(pid).then(function () { if (S.cur === id && !S.merged && !nav.id) clearArea(); }); // 大きな区域を開けなかったとき(電波がない・端末にない)は、選択を解除する
  }
  SADO.goBack = goBack;
  // 大きな区域(親区域)を開く: 中の小さな区域を、すべていっしょに地図に出す
  function selectParent(pid, quiet, lite) {
    if (S.edit) { if (!quiet && SADO.editPick) SADO.editPick(pid); return Promise.resolve(); } // 編集モードでは、建物をまとめて開かずに、親区域を「選んだ」だけにする
    var kids = mapAreas().filter(function (a) { return a.parentId === pid; });
    if (!kids.length) { toast('開ける小さな区域がありません。'); return Promise.resolve(); }
    if (!quiet && nav.id === pid && nav.p) return nav.p; // 同じ区域を続けて押したときは、もう一度読みに行かない
    var r0 = dataRev, my = quiet ? nav.n : navStart(pid), left = function () { return nav.n !== my || (quiet && S.cur !== pid); }; // left: 読み込みの間に、別の区域が選ばれた(または閉じられた)
    var pr = loadKids(pid, kids.map(function (k) { return k.areaId; }), quiet).then(function () {
      if (left()) return;
      if (lite && quiet && dataRev === r0 && S.cur === pid && S.merged && S.data[pid] && S.data[pid].merged) return; // 自動更新で、どの小さな区域も変わっていなければ、まとめ直し・描き直しをしない
      mergeKids(pid, quiet);
    })['catch'](function (e) { if (!left()) toast(e.message, 5000); }).then(function () { if (!quiet) navEnd(my); });
    if (!quiet) nav.p = pr; return pr;
  }
  // 大きな区域の中の小さな区域を読む。以前は小さな区域の数だけ getAreaData を同時に送っていた(6つなら6件) → getAreaDataMany でまとめて送る。
  // 端末(メモリ・保存領域)にそろっていれば、待たずに出して、裏で1回だけまとめて確かめる(変わっていなければ「同じ」だけ返る)。
  // 端末にない区域があるとき(初めて開く)は、サーバーから読み終わるのを待つ。4区域以上を読むときは2回に分けて同時に送る(1回で全部だと待ち時間が長くなるため。1人が同時に使う枠は最大2件)
  // force: 手で更新・送信エラーのあとなど。端末にそろっていても、サーバーに確かめてから出す
  var kidT = {};
  function loadKids(pid, ids, force) {
    var stale = function (id) { var d = S.data[id]; return !d || (!force && S.online && S.freshAfter && (d._loaded || 0) < S.freshAfter); }; // 一括クリアなどのあとは、それより前の古いデータを見せない
    var fill = Promise.all(ids.map(function (id) { return S.data[id] ? null : areaGet(id).then(function (d) { if (d && !S.data[id]) { S.data[id] = d; dataRev++; } }, function () {}); }));
    var finish = function () { return Promise.all(ids.map(function (id) { return applyQueue(id).then(function () { return loadGeo(id); }); })); };
    return fill.then(function () {
      var need = ids.filter(stale);
      if (!force && !need.length) { kidCheck(pid, ids); return finish(); }
      var p = (S.online || force) ? fetchKids(ids, need.length).then(function (errs) {
        var bad = ids.filter(function (id) { return errs[id] && (need.indexOf(id) >= 0 || force); })[0]; if (bad) { var e = new Error(errs[bad]); e.server = true; throw e; }
      }, function (e) { if (e && e.server) throw e; /* 電波がない: 端末にあるもので出す */ }) : Promise.resolve();
      return p.then(function () {
        if (ids.some(function (id) { return !S.data[id]; })) throw new Error('この区域は、まだ端末に保存されていません。電波のあるところで一度開いてください。');
        kidT[pid] = Date.now(); return finish();
      });
    });
  }
  function fetchKids(ids, nFull) {
    var parts = nFull >= 4 ? 2 : 1, size = Math.ceil(ids.length / parts), jobs = [], errs = {};
    for (var i = 0; i < ids.length; i += size) jobs.push(loadMany(ids.slice(i, i + size)).then(function (e) { for (var k in e) errs[k] = e[k]; }));
    return Promise.all(jobs).then(function () { return errs; });
  }
  // 開いたあと、裏でまとめて確かめる(30秒以内に確かめた大きな区域は、もう一度は確かめない)。変わっていたら描き直す
  function kidCheck(pid, ids) {
    if (!S.online || !S.token || (kidT[pid] && Date.now() - kidT[pid] < 30000)) return; kidT[pid] = Date.now(); var r0 = dataRev;
    loadMany(ids).then(function () {
      if (dataRev === r0 || S.cur !== pid || !S.merged || S.edit || (S.sheetBid && draftCount())) return; // 入力途中のものがあるときは、そのままにしておく
      mergeKids(pid, true); if (S.sheetBid) renderSheet();
    }, function () {});
  }
  // 小さな区域のデータ(読み込み済み)を、大きな区域1つ分にまとめて地図に描く。quiet: 自動更新など(選び直し・画面の移動・案内をしない)
  function mergeKids(pid, quiet) {
    var pa = areaById(pid), kids = mapAreas().filter(function (a) { return a.parentId === pid; });
    var m = { area: pa || { areaId: pid, areaName: '', canEdit: false }, buildings: [], rooms: [], merged: true };
    kids.forEach(function (k) {
      var d = S.data[k.areaId]; if (!d) return;
      if (d.area) { var i = S.areas.map(function (x) { return x.areaId; }).indexOf(k.areaId); if (i >= 0) S.areas[i] = d.area; }
      d.buildings.forEach(function (b) { b.areaId = k.areaId; m.buildings.push(b); });
      d.rooms.forEach(function (r) { r.areaId = k.areaId; m.rooms.push(r); });
    });
    S.data[pid] = m; S.geo[pid] = S.geo[kids[0].areaId]; S.kids = kids.map(function (k) { return k.areaId; });
    if (SADO.onAreaChange) SADO.onAreaChange();
    S.cur = pid; S.merged = true; if (!quiet || S.kids.indexOf(S.sub) < 0) S.sub = null; if (!quiet) closeSheet(true); drawFrames(); drawBuildings(false); updateTitle(); if (!quiet) closePanels(); // 自動更新では、開いているメニューを閉じない
    if (!quiet) { lastAuto = Date.now(); fitArea(S.kids); setTimeout(function () { if (S.cur === pid) fitArea(S.kids); }, 250); toast('地図の枠から、記録する小さな区域を選んでください。', 4000); }
  }
  // 大きな区域の中で、小さな区域を選ぶ(その区域の建物に記録できる。となりの小さな区域の建物も出したままで、押すとその区域に切り替わる)
  function selectKid(id) {
    if (!S.merged || S.sub === id) return; var k = areaById(id); S.sub = id; closeSheet(true); drawFrames(); drawBuildings(false); updateTitle(); fitArea([id]);
    if (k) toast(k.areaName + ' を選びました。' + (k.canEdit ? '' : '(見るだけ)'), 2500);
  }
  SADO.selectKid = selectKid; SADO.selectParent = selectParent; SADO.bShapes = function () { return bShapes; };
  function clearArea() { navCancel(); S.merged = false; S.sub = null; S.cur = null; closeSheet(true); if (bLayer) bLayer.clearLayers(); drawFrames(); updateTitle(); arPaint(); arLater(); if (SADO.onAreaShown) SADO.onAreaShown(); }
  SADO.clearArea = clearArea;
  function updateTitle() {
    handSync();
    var on = S.cur || (S.edit && S.ePar) || null; // 編集モードでは、選んでいる親区域の名前も出す
    document.body.classList.toggle('area-chosen', !!on); if (on) document.body.classList.remove('search-open');
    var cb = $('#areaClearBtn'); if (cb) { cb.classList.toggle('hidden', !on); var ca = S.cur && areaById(S.cur), up = (S.merged ? !!S.sub : !!(ca && ca.parentId)); cb.title = up ? '大きな区域に戻る' : '区域の選択を解除'; cb.setAttribute('aria-label', cb.title); } var hd = $('#hdr'); if (hd) hd.style.left = on ? 'calc(16px + 48px * var(--bk))' : ''; // 左の「戻る」ボタン(文字サイズで大きさが変わる)の右から
    var a = on && areaById(on), t = $('#hdrTitle'), q = $('#hdrQ');
    var sk = S.merged && S.sub && areaById(S.sub); t.textContent = a ? (sk ? sk.areaName : a.areaName + '') : ''; t.style.display = on ? '' : 'none'; if (q) { q.style.display = on ? 'none' : ''; if (on) { q.value = ''; hdrSearch(); } }
  }
  // 区域が選ばれていないとき、上のバーで、区域名・建物の名前を探して開く。
  // 建物の名前は、名前の一覧(全部で1〜2千件)を端末に持っておいて探す(打つたびに通信しない。圏外でも探せる)。一覧は、検索欄を使い始めたときに確かめ、変わっていれば受け取る(30分に1回まで)
  var NM = { v: '', l: null, ok: 0, by: {}, at: 0, busy: false, read: false, all: false, dead: false };
  function nmKey(s) { // 全角・半角、大文字・小文字、ひらがな・カタカナ、空白や「・」「-」のちがいをなくして比べる
    s = String(s == null ? '' : s); try { if (s.normalize) s = s.normalize('NFKC'); } catch (e) {}
    return s.toLowerCase().replace(/[\s　・･.,、。'’"()\[\]「」『』【】&＆]/g, '').replace(/[-‐‑–—―−ｰ]/g, 'ー').replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 96); });
  }
  function nmSet(o) { var l = []; (o.a || []).forEach(function (x) { for (var i = 0; i + 1 < x[1].length; i += 2) l.push({ a: String(x[0]), n: String(x[1][i]), i: String(x[1][i + 1]), k: nmKey(x[1][i]) }); }); NM.by = {}; l.forEach(function (x) { NM.by[x.i] = x.a; }); NM.v = String(o.v || ''); NM.l = l; }
  function nmLoad() {
    if (NM.busy) return; if (!NM.read) { NM.read = true; NM.busy = true; idb.get('kv', 'names').then(function (o) { if (o && o.v) { nmSet(o); NM.ok = o.t || 0; } }).then(null, function () {}).then(function () { NM.busy = false; hdrSearch(); nmLoad(); }); return; }
    if (!S.online || !S.token || (NM.at && Date.now() - NM.at < 1800000)) return; NM.busy = true;
    api('getNames', { ifVer: NM.v }, true).then(function (r) { var n = Date.now(); NM.at = r.old ? n - 1740000 : n; NM.ok = Math.max(NM.ok, r.old ? n - 7200000 : n); NM.dead = false; if (!r.same) { nmSet(r); idb.set('kv', 'names', { v: r.v, a: r.a, t: NM.ok }); } }, function () { NM.at = Date.now() - 1740000; NM.dead = true; }).then(function () { NM.busy = false; hdrSearch(); }); // 失敗したときは、1分たったらやり直せる
  }
  function nmFind(q, ids) { // ids: 探す区域。端末が開いている区域は、一覧ではなく、手元の新しい名前で探す。手元の内容が一覧より古いとき(前に開いたまま)は、一覧も合わせて探す
    var out = [], put = function (a, n, i, k) { var p = k.indexOf(q); if (p >= 0) out.push({ a: a, n: n, i: i, r: k === q ? 0 : p === 0 ? 1 : 2 }); }, own = {};
    Object.keys(S.data).forEach(function (id) { var d = S.data[id]; if (!ids[id] || !d || d.merged || !d.buildings) return; var old = NM.l && (d._loaded || 0) < NM.ok && !(S.editedAt > NM.ok), o = own[id] = old ? {} : 1; d.buildings.forEach(function (b) { var n = String(b.buildingName || '').trim(), i = String(b.buildingId), i10 = i.slice(0, 10), l = out.length; if (!n || (old && NM.by[i10] && NM.by[i10] !== id)) return; put(id, n, i, nmKey(n)); if (old && out.length > l) o[i10] = 1; }); });
    (NM.l || []).forEach(function (x) { var o = own[x.a]; if (ids[x.a] && (!o || (o !== 1 && !o[x.i]))) put(x.a, x.n, x.i, x.k); });
    return out.sort(function (x, y) { var c = areaById(x.a), d = areaById(y.a); return x.r - y.r || (d.canEdit ? 1 : 0) - (c.canEdit ? 1 : 0) || x.n.length - y.n.length || ids[x.a] - ids[y.a]; }); // ぴったり → 先頭が合う → 途中が合う。同じなら、記録できる区域のものを先に
  }
  SADO._nm = NM;
  function hdrSearch() {
    var box = $('#hdrRes'), raw = $('#hdrQ').value || '', q = nmKey(raw); if (!box) return;
    if (NM.q !== q) { NM.q = q; NM.all = false; }
    if (!q || S.cur) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    // 地名は大きな区域(親区域)の名前に入っているので、親区域と、その中の小さな区域も探す
    var hitN = function (x) { return nmKey(x.areaName).indexOf(q) >= 0; }, kids = mapAreas(), has = {}, pHit = {}, ids = {}; kids.forEach(function (x, i) { ids[x.areaId] = i + 1; if (x.parentId) has[x.parentId] = 1; });
    var list = S.areas.filter(function (x) { if (x.isParent && has[x.areaId] && hitN(x)) { pHit[x.areaId] = 1; return true; } return false; });
    list = list.concat(kids.filter(function (x) { return hitN(x) || pHit[x.parentId]; })).slice(0, 40);
    var bl = nmFind(q, ids), cut = bl.length && !NM.all && list.length > 5 ? 3 : list.length, note = function (t) { return '<div class="none">' + esc(t) + '</div>'; }, sub = function (x) { var pa = x.parentId && areaById(x.parentId); return pa ? pa.areaName : ''; };
    var h = list.slice(0, cut).map(function (x) { return '<button data-act="hdrPick" data-v="' + esc(x.areaId) + '">' + esc(x.areaName) + (x.isParent ? '<small>(大きな区域をまとめて開く)</small>' : (sub(x) ? '<small>' + esc(sub(x)) + '</small>' : '')) + '</button>'; }).join('');
    if (h && bl.length) h = '<div class="hsec">区域</div>' + h; if (cut < list.length) h += '<button class="more" data-act="hdrMore">ほかの区域も見る(あと' + (list.length - cut) + '件)</button>';
    if (bl.length) h += '<div class="hsec">建物</div>' + bl.slice(0, 40).map(function (x) { var a = areaById(x.a); return '<button data-act="hdrBld" data-v="' + esc(x.a) + '" data-b="' + esc(x.i) + '">' + esc(x.n) + '<small>' + esc(a.areaName + (sub(a) ? ' ' + sub(a) : '')) + '</small></button>'; }).join('') + (bl.length > 40 ? note('ほかに' + (bl.length - 40) + '件あります。文字を足すと絞れます。') : '');
    else if (!NM.l && NM.busy) h += note('建物の名前を読み込んでいます…'); else if (!NM.l && !S.online) h += note('建物の名前は、電波のあるところで一度検索すると、圏外でも探せます。'); else if (!h) h = note(NM.l ? '該当する区域・建物がありません。' : '該当する区域がありません。');
    box.innerHTML = h; box.classList.remove('hidden');
  }



  // 建物の部屋を階ごとに分けて、表示する順に並べる: [{ floor: '1', rooms: [...] }, …]。階は数の順(数でない階・「不明」は後ろ)。
  // 階の中は部屋名の番号順(101, 102, 103…。数字は数として比べる。同じ名前は部屋IDの順)。編集モードで並べ替えた建物(roomOrder='manual')は、保存した順(sortOrder)が優先
  function floorGroups(b, rs) {
    var fl = {}, keys = [], manual = !!(b && b.roomOrder === 'manual');
    rs.forEach(function (r) { var k = String(r.floor || '不明'); if (!fl[k]) { fl[k] = []; keys.push(k); } fl[k].push(r); });
    keys.sort(function (x, y) { var nx = parseInt(x, 10), ny = parseInt(y, 10), ax = !isNaN(nx), ay = !isNaN(ny); if (ax && ay) return nx - ny; if (ax) return -1; if (ay) return 1; return x.localeCompare(y, 'ja'); });
    var byNo = function (x, y) { return String(x.roomName || '').localeCompare(String(y.roomName || ''), 'ja', { numeric: true }) || String(x.roomId).localeCompare(String(y.roomId), 'ja', { numeric: true }); };
    return keys.map(function (k) { return { floor: k, rooms: fl[k].slice().sort(manual ? function (x, y) { return ((Number(x.sortOrder) || 0) - (Number(y.sortOrder) || 0)) || byNo(x, y); } : byNo) }; });
  }
  SADO.floorGroups = floorGroups;
  function roomsOf(areaId, bid) {
    var d = (S.merged && S.cur && S.data[S.cur]) || S.data[areaId]; if (!d) return [];
    if (rIdx && rIdx.d === d) return (rIdx.m[bid] || []).slice(); // 地図を描いている間は、作っておいた「建物ごとの部屋の一覧」を使う
    return d.rooms.filter(function (r) { return r.buildingId === bid; }).sort(function (a, b) { return a.sortOrder - b.sortOrder; });
  }
  // 建物ごとの部屋の一覧(地図を描く間だけ使う)。建物ごとに全部屋を何度も探さないため
  var rIdx = null;
  function withRoomIdx(fn) {
    var d = (S.merged && S.cur && S.data[S.cur]) || S.data[S.cur]; if (!d || rIdx) return fn();
    var m = {}; d.rooms.forEach(function (r) { (m[r.buildingId] = m[r.buildingId] || []).push(r); });
    Object.keys(m).forEach(function (k) { m[k].sort(function (a, b) { return a.sortOrder - b.sortOrder; }); });
    rIdx = { d: d, m: m }; try { return fn(); } finally { rIdx = null; }
  }
  // 部屋の数え方: 「訪問した」「完了」は動作設定の訪問状況による。拒否・注意の部屋を完了扱いにするかも動作設定で決める
  function roomCounts(areaId, b) {
    var rs = roomsOf(areaId, b.buildingId), c = { n: rs.length, visited: 0, done: 0, sdone: 0, rej: false, cau: false, by: {} }, rcd = cfg('pinRejectCautionDone', true) !== false;
    rs.forEach(function (r) {
      var s = statusOf(r.status), mk = r.mark === 'reject' || r.mark === 'caution';
      c.by[s.id] = (c.by[s.id] || 0) + 1;
      if (s.visited) c.visited++; if (s.done) c.sdone++; if (s.done || (rcd && mk)) c.done++; // sdone: 印を無視した、訪問状況だけでの完了数(丸の色に使う)
      if (r.mark === 'reject') c.rej = true; if (r.mark === 'caution') c.cau = true;
    });
    if (rs.length > 1) c.rej = c.cau = false; // 建物に枠の色が付くのは、一軒家など部屋が1つの建物だけ。部屋が複数ある建物では、その部屋の印だけにする
    return c;
  }
  function unvisCol() { var l = statusList(), x = null; for (var i = 0; i < l.length; i++) if (!l[i].visited && !l[i].done) { x = l[i]; break; } return stColor(x || l[0]); }
  function topCol(c, pred, dflt) { var col = dflt, bn = 0; statusList().forEach(function (x) { var k = (c.by || {})[x.id] || 0; if (pred(x) && k > 0 && k > bn) { col = stColor(x); bn = k; } }); return col; }
  function buildingStyle(areaId, b) {
    var c = roomCounts(areaId, b), a = areaById(areaId) || (S.data[areaId] && S.data[areaId].area) || {}, thr = (Number(cfg('pinDoneThreshold', 100)) || 100) / 100, off = cfg('mapProgressMode', 'simple') === 'off';
    var editable = a.canEdit !== false, full = c.n && c.sdone / c.n >= thr - 1e-9; // 丸の色は、拒否・注意の印ではなく、実際の訪問状況で決める
    // 丸の色は、動作設定の「訪問状況の選択肢」の色。何もしていない: 未訪問の色 / 完了の割合に達した: いちばん多い完了扱いの状況の色 / 途中: いちばん多い訪問済みの状況の色
    var started = c.visited > 0 || c.sdone > 0, fill = !editable ? '#9aa0a6' : (off ? '#1a73e8' : (!started ? unvisCol() : (full ? topCol(c, function (x) { return x.done; }, '#188038') : topCol(c, function (x) { return x.visited && !x.done; }, topCol(c, function (x) { return x.visited || x.done; }, '#ef6c00')))));
    return { color: c.rej ? '#b91c1c' : (c.cau ? '#ca8a04' : fill), weight: c.rej || c.cau ? 8 : 1.5, fillColor: fill, fillOpacity: 0.6 };
  }
  // 部屋情報のある建物(部屋が2つ以上・アパート区域)だけがピン。名前だけある建物は丸のまま(名前は表示する)
  function hasRoomInfo(areaId, b) { var d = S.data[areaId], a = (d && d.area) || areaById(areaId) || {}; return isAptName(catName(a)) || roomsOf(areaId, b.buildingId).length > 1; }
  // 詳細ウィンドウで記録する建物: 部屋が複数ある建物(アパート区分を含む)。これ以外(一軒家など)は動作設定しだいで、地図を直接タップして記録する
  function isApt(areaId, b) { return hasRoomInfo(areaId, b); } // 詳細ウィンドウで記録するかは、部屋が複数あるか(またはアパート区分)だけで決める。名前の有無は見ない
  SADO.isApt = function (b) { return isApt(b.areaId || S.cur, b); };
  // 旧GAS(佐渡アパートGAS)と同じ見た目: 拡大したときは、しずく形のピン+建物名の札。縮小したときは、小さな丸だけ
  var PIN_DOT_BELOW_ZOOM = 16;
  function pieIcon(b, color) {
    var c = roomCounts(b.areaId || S.cur, b), n = c.n || 1, stops = [], at = 0, rest = Math.max(0, c.n - c.sdone);
    statusList().forEach(function (x) { var k = c.by[x.id] || 0; if (!k || !(x.visited || x.done)) return; var w = k / n * 100; stops.push(stColor(x) + ' ' + at.toFixed(1) + '% ' + (at + w).toFixed(1) + '%'); at += w; });
    stops.push(unvisCol() + ' ' + at.toFixed(1) + '% 100%');
    var ring = c.rej ? '#b91c1c' : (c.cau ? '#ca8a04' : '#fff');
    return L.divIcon({ className: '', html: '<div class="pin-pie" style="background:conic-gradient(' + stops.join(',') + ');border-color:' + ring + ';border-width:' + (c.rej || c.cau ? 8 : 3) + 'px"><b>' + rest + '</b></div>', iconSize: [34, 34], iconAnchor: [17, 17] });
  }
  function pinIcon(b, color) {
    if (cfg('mapProgressMode', 'simple') === 'circle') return pieIcon(b, color);
    if (map && map.getZoom() < PIN_DOT_BELOW_ZOOM) return L.divIcon({ className: '', html: '<i class="pin-sh" style="display:block;width:15px;height:15px;border-radius:50%;background:' + color + ';border:2px solid #fff;box-sizing:border-box"></i>', iconSize: [15, 15], iconAnchor: [7, 7] });
    return L.divIcon({ className: '', html: '<svg class="pin-sh" viewBox="0 0 25 41" width="20" height="33" style="display:block"><path d="M12.5 0C5.6 0 0 5.6 0 12.5 0 21.9 12.5 41 12.5 41S25 21.9 25 12.5C25 5.6 19.4 0 12.5 0z" fill="' + color + '" stroke="rgba(0,0,0,.28)" stroke-width="1"/><circle cx="12.5" cy="12.5" r="5" fill="#fff"/></svg>', iconSize: [20, 33], iconAnchor: [10, 33] });
  }
  function labelIcon(b, below) { // 建物名の札。建物の真ん中に出す。below: 真ん中から何ピクセル下に出すか(ピンが「進み具合の丸」のときは、丸の中の数字を隠さないよう下に出す)
    return L.divIcon({ className: 'bld-label', html: '<div style="position:absolute;left:0;top:0;transform:translate(-50%,' + (below ? below + 'px' : '-50%') + ');white-space:nowrap;background:#fff;color:#202124;border:1px solid #dadce0;border-radius:999px;padding:2px 9px;font-size:12px;font-weight:800;box-shadow:0 1px 3px rgba(0,0,0,.25);pointer-events:none">' + esc(b.buildingName || '') + '</div>', iconSize: [0, 0], iconAnchor: [0, 0] });
  }
  // 記録しない建物(神社・消防庫など)の名前。記録する建物の札より小さく、薄い文字だけで出す。大きな区域をまとめて見ているときは、混み合うので出さない
  var gLabels = [];
  function syncGrayNames(show) {
    gLabels.forEach(function (m) { bLayer.removeLayer(m); }); gLabels = []; if (!show || !shapeMode() || (S.merged && !S.sub)) return;
    var gl = grayLL(S.merged ? S.sub : S.cur); if (!gl) return;
    gl.names.forEach(function (n) { var m = L.marker([n[0], n[1]], { icon: L.divIcon({ className: 'gray-name', html: '<span>' + esc(n[2]) + '</span>', iconSize: [0, 0], iconAnchor: [0, 0] }), interactive: false, keyboard: false, zIndexOffset: -1000 }); gLabels.push(m); bLayer.addLayer(m); });
  }
  // ピンの絵と建物名の札。fresh: 建物を描き直した直後(ピンは今の拡大率の絵で作ったばかりなので、作り直さない)
  var lastPinKey = null;
  function pinZoomKey() { return map && map.getZoom() >= PIN_DOT_BELOW_ZOOM ? 1 : 0; }
  function syncLabels(fresh) { return withRoomIdx(function () { syncLabels0(fresh); }); }
  function syncLabels0(fresh) {
    if (!bLayer || !map) return; lastPinKey = pinZoomKey(); var show = map.getZoom() >= PIN_DOT_BELOW_ZOOM && !S.edit, d = S.data[S.cur]; if (!d) return; syncGrayNames(show); aptNames(show);
    d.buildings.forEach(function (b) {
      var bid = b.buildingId, p = bPins[bid], sh = bShapes[bid];
      if (p && !fresh) p.setIcon(pinIcon(b, p._color || '#1a73e8'));
      if (!String(b.buildingName || '').trim() || !sh) return;
      if (show && !bLabels[bid]) { var ll = sh.getLatLng ? sh.getLatLng() : (sh.getBounds ? sh.getBounds().getCenter() : null); if (ll) { bLabels[bid] = L.marker(ll, { icon: labelIcon(b, p && cfg('mapProgressMode', 'simple') === 'circle' ? 20 : 0), interactive: false }); bLayer.addLayer(bLabels[bid]); } }
      if (!show && bLabels[bid]) { bLayer.removeLayer(bLabels[bid]); delete bLabels[bid]; }
    });
  }
  function quickRecord(bid) {
    var d = S.data[S.cur]; if (!d) return;
    var bb0 = d.buildings.filter(function (x) { return x.buildingId === bid; })[0], ar0 = (bb0 && areaById(bb0.areaId)) || d.area;
    if (!ar0.canEdit) { openBuilding(bid); return; }
    var rs = roomsOf((bb0 && bb0.areaId) || S.cur, bid); if (!rs.length) { openBuilding(bid); toast('この建物には部屋の記録枠がありません。'); return; }
    var l = statusList(), r = rs[0], i = 0; l.forEach(function (x, k) { if (x.id === r.status) i = k; });
    var nx = l[(i + 1) % l.length]; patchRoom(r.roomId, { status: nx.id }); toast('記録: ' + nx.label + '(もう一度タップで次の状況。長押しで詳細)', 1800);
  }
  // 建物が密集しているところでは、丸が重ならないよう、いちばん近い建物までの距離に合わせて小さくする
  function nearestMap(list) {
    var G = {}, cs = 0.0004, out = {};
    list.forEach(function (b) { var k = Math.floor(b._la / cs) + '_' + Math.floor(b._ln / cs); (G[k] = G[k] || []).push(b); });
    list.forEach(function (b) {
      var cx = Math.floor(b._la / cs), cy = Math.floor(b._ln / cs), best = 1e9, kx = Math.cos(b._la * Math.PI / 180);
      for (var i = -1; i <= 1; i++) for (var j = -1; j <= 1; j++) { var a = G[(cx + i) + '_' + (cy + j)]; if (!a) continue; for (var q = 0; q < a.length; q++) { var o = a[q]; if (o === b) continue; var dy = (o._la - b._la) * 111320, dx = (o._ln - b._ln) * 111320 * kx, dd = Math.sqrt(dx * dx + dy * dy); if (dd < best) best = dd; } }
      out[b.buildingId] = best;
    });
    return out;
  }
  // 拒否・注意の枠の太さ: 丸の画面上の大きさ(半径)のおよそ4割。拡大・縮小に合わせて変える
  function ringW(rM, lat) {
    var z = map ? map.getZoom() : 16, mpp = 156543.03 * Math.cos(lat * Math.PI / 180) / Math.pow(2, z), px = rM / mpp;
    return Math.max(2, Math.min(14, px * 0.4));
  }
  function ringSync() { Object.keys(bShapes).forEach(function (k) { var sh = bShapes[k]; if (sh && sh._ringR && sh.setStyle) sh.setStyle({ weight: ringW(sh._ringR, sh._ringLat) }); }); }
  function drawBuildings(fit) { return withRoomIdx(function () { drawBuildings0(fit); }); }
  function drawBuildings0(fit) {
    tileSync(); if (!bLayer) return; bLayer.clearLayers(); gLabels = []; bShapes = {}; bPins = {}; bLabels = {};
    var d = S.data[S.cur]; if (!d) return;
    var nn = {}; try { var pts = []; d.buildings.forEach(function (b) { if (b.lat != null && b.lng != null && b.lat !== '' && b.lng !== '') { b._la = Number(b.lat); b._ln = Number(b.lng); if (isFinite(b._la) && isFinite(b._ln)) pts.push(b); } }); nn = nearestMap(pts); } catch (e) {}
    var geo = S.geo[S.cur], feat = {}, bounds = null, direct = houseMode() !== 'sheet', shp = shapeMode(), shpB = shp && !(S.edit && SADO.editPins && SADO.editPins()), tops = []; // shp: 建物の形で表示する。shpB: 記録する建物も形で出す(編集モードの複数選択のときだけは、選びやすいピン)
    if (geo && geo.features) geo.features.forEach(function (f) { feat[f.properties.uuid2] = f; });
    arPaint(); arLater(); roadLy = []; if (shp) drawRoads(); // 道路は、いちばん下(その下に、写っている範囲のほかの建物と道路)
    if (shp) (S.merged ? S.kids || [] : [S.cur]).forEach(function (id) { var gl = grayLL(id); if (gl && gl.length) { var gy = L.polygon(gl, GRAY_ST); gy._gray = gl.length; bLayer.addLayer(gy); } }); // 記録しない建物は、いちばん下に薄く描く(押しても反応しない)
    drawApt(); // 国仲・遠方の区域の中にある、アパート区域の建物(斜線)
    d.buildings.forEach(function (b) {
      var f = feat[b.buildingId], shape = null, st = buildingStyle(b.areaId || S.cur, b), apt = isApt(b.areaId || S.cur, b), pinned = hasRoomInfo(b.areaId || S.cur, b), ed = !!(S.edit && SADO.editMarker), pin = null;
      var hasPt = b.lat != null && b.lng != null;
      if (ed && SADO.hideShape && SADO.hideShape(b.buildingId)) return; // 形を直している建物は、編集用の線のほうで描く
      var sl = shpB && bldLL(b.areaId || S.cur, b);
      if (sl && ed) { var ec = apt ? '#1a73e8' : '#ef6c00'; shape = L.polygon(sl, { color: ec, weight: 2, fillColor: ec, fillOpacity: 0.35 }); if (String(b.buildingName || '').trim() && shape.bindTooltip) shape.bindTooltip(esc(b.buildingName), { permanent: true, direction: 'center', className: 'edlabel' }); }
      else if (sl) { var rg = st.weight >= 8; st.weight = 1; shape = L.polygon(sl, st); if (rg) { shape._ringR = shapeR(shape.getBounds()); shape._ringLat = sl[0][0][0][0]; /* sl[離れた部分][輪][点][緯度] */ shape.setStyle({ weight: ringW(shape._ringR, shape._ringLat) }); } }
      else if (f) shape = L.polygon(geomToLatLngs(f.geometry), st);
      else if (hasPt) { if (ed) shape = SADO.editMarker(b); else if (pinned) { pin = shape = L.marker([b.lat, b.lng], { icon: pinIcon(b, st.fillColor) }); pin._color = st.fillColor; } else { st.radius = Math.max(1.4, Math.min(4.6, (nn[b.buildingId] || 1e9) * 0.46)); /* 丸の大きさは、表示サイズの設定に左右されない */ var ringed = st.weight >= 8; st.weight = ringed ? ringW(st.radius, b.lat) : (st.radius < 2.6 ? 0.8 : 1); /* 半径(m): 地図の拡大・縮小に合わせて大きさが変わる。拒否・注意の枠も丸の大きさに合わせて太さが変わる */ shape = L.circle([b.lat, b.lng], st); if (ringed) { shape._ringR = st.radius; shape._ringLat = b.lat; } } }
      if (!shape) return;
      var live = !S.merged || ed || b.areaId === S.sub; // 大きな区域を開いているときは、小さな区域を選ぶまで記録できない(押すと、その建物の小さな区域が選ばれる)
      var simple = !apt && !ed && direct && live;
      var act = function () { if (S.edit && SADO.editBusy && SADO.editBusy()) return; /* 描いている・直している途中は、建物を開かない */ if (H.on) return; /* 手書きメモを書いている間は、建物を開かない */ if (S.edit && SADO.multiTap && SADO.multiTap(b.buildingId)) return; if (!live) selectKid(b.areaId); else if (simple) quickRecord(b.buildingId); else openBuilding(b.buildingId); };
      shape.on('click', act); if (simple) shape.on('contextmenu', function () { openBuilding(b.buildingId); });
      if (sl) tops.push(shape); else bLayer.addLayer(shape); bShapes[b.buildingId] = shape; // 形は、押す範囲(見えない丸)より上に重ねる(となりの建物の押す範囲に取られないように)
      if (!pin && !ed && shape.getBounds) { // 小さな丸でも押しやすいよう、見えない大きめの押す範囲を重ねる(拡大率によらず約9px)
        var hc = shape.getBounds().getCenter(), hit = L.circleMarker(hc, { radius: 9, stroke: false, fill: true, fillOpacity: 0, fillColor: '#000' });
        hit.on('click', act); if (simple) hit.on('contextmenu', function () { openBuilding(b.buildingId); }); bLayer.addLayer(hit);
      }
      if (pinned && !pin && !ed) {
        var c = shape.getBounds ? shape.getBounds().getCenter() : null;
        if (c) { pin = L.marker(c, { icon: pinIcon(b, st.fillColor) }); pin._color = st.fillColor; pin.on('click', act); bLayer.addLayer(pin); }
      }
      if (pin) bPins[b.buildingId] = pin;
      var bb = shape.getBounds ? shape.getBounds() : L.latLngBounds([shape.getLatLng()]);
      if (!bounds) bounds = L.latLngBounds(bb.getSouthWest(), bb.getNorthEast()); else bounds.extend(bb);
    });
    [0, 1].forEach(function (k) { tops.forEach(function (sh) { if (!!sh._ringR === !!k) bLayer.addLayer(sh); }); }); // 拒否・注意の枠が隣の建物に隠れないよう、枠のある形を最後(いちばん上)に描く
    if (fit && bounds && bounds.isValid()) map.fitBounds(bounds, { padding: [30, 30], maxZoom: 19 });
    syncLabels(!fit); // 地図を合わせ直したときは拡大率が変わるので、ピンの絵も合わせ直す
    handSync();
  }
  function restyle(bid) {
    var d = S.data[S.cur], shape = bShapes[bid]; if (!d || !shape) return; var b = d.buildings.filter(function (x) { return x.buildingId === bid; })[0]; if (!b) return;
    var st = buildingStyle(b.areaId || S.cur, b); if (shape.setStyle) { if (shape._ringR) st.weight = ringW(shape._ringR, shape._ringLat); shape.setStyle(st); } if (bPins[bid]) { bPins[bid]._color = st.fillColor; bPins[bid].setIcon(pinIcon(b, st.fillColor)); }
  }

  // ---------- 建物のシート(部屋ごとの記録) ----------
  function openBuilding(bid) { if (S.sheetBid !== bid) S.draft = {}; S.sheetBid = bid; S.sheetApt = null; renderSheet(); }
  function draftCount() { return Object.keys(S.draft || {}).length; }
  function closeSheet(force) {
    if (!force && draftCount() && !window.confirm('保存していない訪問状況があります。破棄して閉じますか？')) return;
    S.draft = {}; S.sheetBid = null; S.sheetApt = null; $('#sheet').classList.add('hidden');
  }
  function pickerHtml(r, can, cur) {
    var l = statusList(), th = inputTheme(), id = esc(r.roomId);
    if (th === '1') return '<select class="rstatus" data-room="' + id + '"' + (can ? '' : ' disabled') + '>' + l.map(function (x) { return '<option value="' + esc(x.id) + '"' + (x.id === cur ? ' selected' : '') + '>' + esc(x.label) + '</option>'; }).join('') + '</select>';
    return '<div class="spk n' + Math.min(l.length, 5) + '">' + l.map(function (x) { return '<button type="button" class="sp-btn sp-' + esc(x.id) + (x.id === cur ? ' on' : '') + '" data-act="setStatus" data-room="' + id + '" data-v="' + esc(x.id) + '"' + (can ? '' : ' disabled') + '>' + esc(x.label) + '</button>'; }).join('') + '</div>';
  }
  function renderSheet() {
    var sh = $('#sheet'), ap = S.sheetApt, d = S.data[ap ? ap.area : S.cur]; // ap: 国仲・遠方の区域から開いた、アパート区域の建物(見るだけ)
    if (!S.sheetBid || (!d && !ap)) { sh.classList.add('hidden'); return; }
    var b = d && d.buildings.filter(function (x) { return x.buildingId === S.sheetBid; })[0]; if (!b && ap) b = { buildingId: ap.id, buildingName: ap.name, lat: ap.lat, lng: ap.lng, areaId: ap.area, _wait: 1 }; if (!b) { sh.classList.add('hidden'); return; }
    var a = (ap && (areaById(ap.area) || (d && d.area) || {})) || (b.areaId && areaById(b.areaId)) || d.area, can = !ap && a.canEdit, rs = ap ? ((d && d.rooms) || []).filter(function (r) { return r.buildingId === b.buildingId; }).sort(function (x, y) { return x.sortOrder - y.sortOrder; }) : roomsOf(b.areaId || S.cur, b.buildingId), keep = sh.querySelector('.body') ? sh.querySelector('.body').scrollTop : 0;
    var manual = cfg('statusSaveMode', 'inline') === 'manual', dirty = draftCount(), th = inputTheme();
    var h = '<div class="grip"><i></i></div><div class="head"><div class="row"><div class="name grow">' + esc(b.buildingName || '建物名なし') + '</div><div class="ainline">' + esc(a.areaName) + '</div><button class="xbtn" data-act="closeSheet" aria-label="閉じる">×</button></div></div>';
    h += '<div class="body"><div class="tool">' + (b.lat != null && b.lng != null ? '<button class="btn small" data-act="route">経路</button>' : '') + (manual && can ? '<button class="btn small primary' + (dirty ? '' : ' dis') + '" data-act="saveDraft">保存' + (dirty ? '(' + dirty + ')' : '') + '</button>' : '') + '' + (cfg('autoRefreshEnabled', true) === false ? '<button class="btn small" data-act="sheetRefresh">更新</button>' : '') + (ap ? '' : '<button class="btn small" data-act="report">報告</button>') + '</div>';
    var ed = !ap && !!(S.edit && S.user && S.user.role === 'admin'), edm = !ap && !!(S.edit && canEditMode()); // ed: 区域係だけ(拒否・注意の印)。edm: 区域係と編集者(建物の名前・メモ、部屋や建物の追加・削除・区域の移動)
    var alMk = (isAlpha() || isAdmin()) && can && !S.edit, alSee = isAlpha() && a.inUse; // alMk: 編集モードでなくても、印(拒否・注意)を変えられる(区域係は使用中の区域、奉仕者αは使用中で担当の区域)。奉仕者αは、使用中の区域では拒否・注意のメモをいつも見られる
    if (ap) h += '<div class="locknote aptnote">' + esc(cfg('aptNote', '') || 'この建物はアパート区域に取り分けられています') + '</div>';
    else if (!can) h += '<div class="locknote">' + (a.inUse ? 'この区域は担当外のため、見るだけです。' : 'この区域は使用できません') + '</div>';
    if (edm) h += '<div class="row"><input class="grow" id="bName" placeholder="建物の名前" value="' + esc(b.buildingName) + '"><input class="grow" id="bMemo" placeholder="建物のメモ" value="' + esc(b.buildingMemo) + '"></div>' + (SADO.sheetTools ? SADO.sheetTools(b) : ''); // 編集の道具(部屋追加・削除・区域変更)は、部屋の一覧の手前(上)に置く
    else if (b.buildingMemo) h += '<div class="bmemo"><span>メモ：</span>' + esc(b.buildingMemo) + '</div>';
    // 階ごとにまとめる(旧GASの建物詳細と同じ)。階の中の並びは、部屋名の番号順(編集モードで並べ替えた建物は、その順)
    var fg = floorGroups(b, rs), fl = {}, keys = fg.map(function (g) { fl[g.floor] = g.rooms; return g.floor; });
    if (!rs.length) h += '<div class="note" style="padding:10px 2px">' + (ap && b._wait ? (ap.err ? '電波がないため、部屋の情報を読めませんでした。' : '部屋の情報を読んでいます…') : '部屋データがありません。') + '</div>';
    keys.forEach(function (k) {
      h += (rs.length > 1 ? '<div class="flabel">' + (k === '不明' ? '階数不明' : esc(k) + '階') + '</div>' : '') + '<div class="fgrid in' + th + '">';
      fl[k].forEach(function (r) {
        var cur = S.draft && S.draft[r.roomId] !== undefined ? S.draft[r.roomId] : r.status, nm = String(r.roomName || '(部屋名なし)'), long = nm.length > 5;
        h += '<div class="room st-' + esc(cur) + (r.mark ? ' mk-' + esc(r.mark) : '') + (long ? ' long' : '') + (S.draft && S.draft[r.roomId] !== undefined ? ' picked' : '') + '" data-room="' + esc(r.roomId) + '"><div class="rhead">' + (edm ? '<div class="rn"><input class="rnm" data-room="' + esc(r.roomId) + '" placeholder="部屋名" value="' + esc(r.roomName) + '"><input class="rfl" data-room="' + esc(r.roomId) + '" placeholder="階" value="' + esc(r.floor) + '">' : '<div class="rn">' + esc(nm)) + (!ed && !edm && !alMk && r.mark ? '<div class="mkb">' + (r.mark === 'reject' ? '<span class="badge rej">拒否</span>' : '<span class="badge cau">注意</span>') + '</div>' : '') + '</div>' + (ed || alMk ? '<select class="rmark" data-room="' + esc(r.roomId) + '"><option value="">区分なし</option><option value="caution"' + (r.mark === 'caution' ? ' selected' : '') + '>注意</option><option value="reject"' + (r.mark === 'reject' ? ' selected' : '') + '>拒否</option></select>' : '') + (edm ? '<button class="btn small danger" style="margin-left:auto" data-act="ed:delRoom" data-v="' + esc(r.roomId) + '">削除</button>' : '') + '</div>';
        h += '<div class="rrow pick"><div class="rlabel"></div><div class="rval">' + pickerHtml(r, can, cur) + '</div></div>';
        if (can && (isAdmin() || isAlpha())) h += '<div class="rrow"><div class="rlabel">メモ:</div><div class="rval"><input class="memo" data-room="' + esc(r.roomId) + '" placeholder="メモ" value="' + esc(r.memo) + '"></div></div>';
        else if (r.memo && (!r.mark || alSee || (r.mark === 'reject' ? cfg('showRejectMemo', false) : r.mark === 'caution' ? cfg('showCautionMemo', false) : false))) h += '<div class="rrow"><div class="rlabel">メモ:</div><div class="rval memotxt">' + esc(r.memo) + '</div></div>';
        if (r.tenant) h += '<div class="upd">' + esc(r.tenant) + '</div>';
        if (r.updatedAt) h += '<div class="upd">更新: ' + esc(fmtLocal(r.updatedAt)) + (r.updatedBy ? ' ' + esc(r.updatedBy) : '') + '</div>';
        h += '</div>';
      });
      h += '</div>';
    });
    if (S.sheetH) { sh.style.height = S.sheetH + 'px'; sh.style.maxHeight = ''; } else { sh.style.height = 'auto'; sh.style.maxHeight = '50%'; } // 内容が少ないときは、それ以上広げない
    sh.innerHTML = h + '</div>'; sh.classList.remove('hidden'); if (keep) sh.querySelector('.body').scrollTop = keep;
  }
  // 訪問状況の変更: 「すぐに保存」ならその場で保存、「まとめて保存」なら下書きにして保存ボタンで送る
  // 時刻(UTCのISO文字列)を、端末の時間帯(日本なら日本時間)で「2026-11-05 00:26」の形にする
  function fmtLocal(v) {
    var t = String(v || ''), d = /Z$|[+-]\d\d:?\d\d$/.test(t) ? new Date(t) : null;
    if (!d || isNaN(d.getTime())) return t.slice(0, 16).replace('T', ' ');
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }
  function setStatusUi(roomId, v) {
    if (cfg('statusSaveMode', 'inline') !== 'manual') { patchRoom(roomId, { status: v }); return; }
    var r = roomById(roomId); if (!r) return; S.draft = S.draft || {};
    if (v === r.status) delete S.draft[roomId]; else S.draft[roomId] = v;
    renderSheet();
  }
  function saveDraft() {
    var ids = Object.keys(S.draft || {}); if (!ids.length) { toast('変更はありません。'); return; }
    var dr = S.draft; S.draft = {}; ids.forEach(function (id) { patchRoom(id, { status: dr[id] }); }); toast(ids.length + '件を保存しました。', 1500);
  }
  function routeToBuilding() {
    var d = S.data[S.cur], b = S.sheetApt || (d && d.buildings.filter(function (x) { return x.buildingId === S.sheetBid; })[0]); if (!b || b.lat == null) return;
    window.open('https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(b.lat + ',' + b.lng) + '&travelmode=driving', '_blank');
  }
  var lastAuto = 0, autoGapAt = -1, autoGap = 15000;
  function sheetRefresh(quiet) {
    if (!S.cur || !S.online) { if (!quiet) toast('電波がないため、更新できません。'); return; }
    if (draftCount() && !quiet) { toast('保存していない変更があります。先に保存してください。'); return; }
    lastAuto = Date.now(); SADO.reloadCur(!!quiet).then(function () { if (!quiet) toast('最新の情報に更新しました。', 1200); });
  }
  // 区域を開いている間、ほかの人の入力(訪問記録・手書きメモ)を自動で反映する(動作設定の「地図の自動更新」で入/切・間隔を決める)。
  // 建物の詳細を開いていなくても動く。メニューや管理画面を開いているとき、手書きメモを書いているとき、未送信があるときは休む
  function mapVisible() { return ['#home', '#menu', '#admin'].every(function (q) { var e = $(q); return !e || e.classList.contains('hidden'); }); }
  SADO._autoTick = autoTick; // 動作確認用
  // 画面を触っていない間(変化もないとき)は、自動更新の間隔を延ばす: 2分で2倍、4分で4倍。触れた瞬間、間隔が過ぎていればすぐ確かめる
  var lastTouch = Date.now();
  function idleMult() { var idle = Date.now() - Math.max(lastTouch, S.lastChangeAt || 0); return idle < 120000 ? 1 : idle < 240000 ? 2 : 4; }
  function touched(t) { lastTouch = t || Date.now(); }
  ['pointerdown', 'keydown', 'wheel'].forEach(function (ev) { document.addEventListener(ev, function () { var was = idleMult(); touched(); if (was > 1) setTimeout(function () { autoTick(false); }, 400); }, true); });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { touched(); setTimeout(function () { autoTick(false); }, 1500); } });
  SADO._touch = touched; SADO._idleMult = idleMult; // 動作確認用
  function autoTick(force) {
    if (!S.cur || S.edit || document.hidden || !S.online || S.pending > 0 || draftCount() || H.on || !mapVisible()) return false;
    if (cfg('autoRefreshEnabled', true) === false) return false;
    if (autoGapAt !== lastAuto) { autoGapAt = lastAuto; autoGap = Math.max(5, Number(cfg('autoRefreshIntervalSec', 15))) * 1000 * (0.85 + Math.random() * 0.4); } // 間隔を端末ごと・回ごとに0.85〜1.25倍にずらす(全員が同じ瞬間に問い合わせない)
    if (!force && Date.now() - lastAuto < autoGap * idleMult()) return false;
    var ae = document.activeElement; if (ae && ae.closest && ae.closest('#sheet') && /INPUT|TEXTAREA|SELECT/.test(ae.tagName)) return false;
    sheetRefresh(true); return true;
  }
  setInterval(function () { autoTick(false); }, 3000);
  // つまみ(上の線)や見出しをドラッグして、ウィンドウの高さを変える
  document.addEventListener('pointerdown', function (ev) {
    var t = ev.target; if (!t.closest || !t.closest('#sheet .grip, #sheet .head') || t.closest('button,input,select,textarea')) return;
    var sh = $('#sheet'), y0 = ev.clientY, h0 = sh.getBoundingClientRect().height, navH = 0;
    sh.classList.add('dragging'); sh.style.maxHeight = '';
    function mv(e) { var nh = Math.max(110, Math.min(window.innerHeight * 0.92 - navH, h0 + (y0 - e.clientY))); sh.style.height = nh + 'px'; S.sheetH = Math.round(nh); }
    function up() { document.removeEventListener('pointermove', mv); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up); sh.classList.remove('dragging'); }
    document.addEventListener('pointermove', mv); document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
  });
  function persistArea() { if (S.merged) return Promise.all((S.kids || []).map(function (k) { return idb.set('area', k, S.data[k]); })); return idb.set('area', S.cur, S.data[S.cur]); }
  function roomById(id) { var d = S.data[S.cur]; for (var i = 0; i < d.rooms.length; i++) if (d.rooms[i].roomId === id) return d.rooms[i]; return null; }
  function patchRoom(roomId, patch) {
    var d = S.data[S.cur], r = d && roomById(roomId), ar = r && ((r.areaId && areaById(r.areaId)) || d.area); if (!d || !r || !ar.canEdit) { toast('この建物は編集できません。'); return; }
    var op = { type: 'status', areaId: r.areaId || S.cur, roomId: roomId, t: '', label: ar.areaName + ' ' + r.roomName };
    for (var k in patch) op[k] = patch[k];
    if (op.status === undefined && op.memo === undefined && op.mark === undefined) return;
    // 時刻。いま画面に見えている記録より必ず後にする(見てから入力したのだから)。訪問状況だけを変えるときは、メモは送らない(ほかの人が書いた新しいメモを、古い内容で消さないため)
    var ms = Date.now() + clk.off, seen = Date.parse(r.updatedAt); if (seen >= ms && seen - ms < 30000) ms = seen + 1; op.t = new Date(ms).toISOString(); if (clk.known) op.k = 1;
    if (op.status !== undefined) op.ts = op.t; if (op.memo !== undefined) op.tm = op.t; if (op.mark !== undefined) op.tk = op.t;
    applyOp(d, op); if (S.merged && S.data[op.areaId] && S.data[op.areaId] !== d) applyOp(S.data[op.areaId], op); persistArea(); enqueue(op); restyle(r.buildingId); if (patch.status !== undefined || patch.mark !== undefined) renderSheet(); // メモだけのときは描き直さない(メモ欄から他のボタンを押したとき、最初のタップが消えるため)
  }
  function patchBuilding(bid, patch) {
    var d = S.data[S.cur]; if (!d || !S.user || !canEditMode()) return; // 建物の名前・メモは、区域係と編集者(編集モードのとき)
    var bq = d.buildings.filter(function (x) { return x.buildingId === bid; })[0], op = { type: 'building', areaId: (bq && bq.areaId) || S.cur, buildingId: bid, label: d.area.areaName + ' 建物' };
    for (var k in patch) op[k] = patch[k];
    applyOp(d, op); if (S.merged && S.data[op.areaId] && S.data[op.areaId] !== d) applyOp(S.data[op.areaId], op); persistArea(); enqueue(op);
  }


  // ---------- 手書きメモ ----------
  // 子区域(または親区域のない区域)を開いたとき、地図に手書きでメモを書ける。線は地図の座標で保存するので、拡大・回転してもずれない。
  // 書いている間は端末に溜め、「完了」で1回だけ送る(訪問記録と同じ送信の仕組み。電波がなければ、つながったときに送る)。
  // Apple Pencil で書くと「ペンだけで書く」に切り替わり、指は地図の移動に使える。ペンがない端末では1本指で書き、2本指で地図を動かす
  var HAND_COLORS = ['#212121', '#e53935', '#1e88e5', '#43a047', '#fb8c00', '#8e24aa', '#fdd835', '#ffffff'], HAND_WIDTHS = [[1.5, '1', 4], [3, '2', 6], [6, '3', 9], [9, '4', 12], [14, '5', 16]]; // 太さ5段階 [拡大率18での太さ(px), 名前, 窓の丸の大きさ]。1・2・3 は以前の細・中・太。最初は3
  var H = { on: false, area: null, color: '#e53935', width: 6, op: 0.7, penSkip: false, penDown: false, eraser: false, penOnly: false, add: {}, del: {}, undo: [], rev: 0, layer: null, renderer: null, sig: '', dec: {}, cur: null, ptrs: {}, multi: false };
  function handArea() { if (!S.cur || S.edit || !S.user) return null; if (S.merged) return S.sub || null; var d = S.data[S.cur]; return d && !d.merged ? S.cur : null; }
  // 座標の文字列化(Google の polyline と同じ方式。緯度経度を100万倍して、前の点との差を並べる)
  function handEnc(pts) { var out = '', pl = 0, pg = 0; function e1(v) { v = v < 0 ? ~(v << 1) : (v << 1); var t = ''; while (v >= 0x20) { t += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return t + String.fromCharCode(v + 63); } pts.forEach(function (p) { var la = Math.round(p[0] * 1e6), lg = Math.round(p[1] * 1e6); out += e1(la - pl) + e1(lg - pg); pl = la; pg = lg; }); return out; }
  function handDec(str) { var i = 0, la = 0, lg = 0, out = [], n = str.length; function d1() { var r = 0, sh = 0, b; do { if (i >= n) return null; b = str.charCodeAt(i++) - 63; r |= (b & 0x1f) << sh; sh += 5; } while (b >= 0x20); return (r & 1) ? ~(r >> 1) : (r >> 1); } while (i < n) { var a = d1(), g = d1(); if (a === null || g === null) break; la += a; lg += g; out.push([la / 1e6, lg / 1e6]); } return out; }
  function handLL(h) { if (h.ll) return h.ll; var c = H.dec[h.id]; if (!c || c.p !== h.p) { c = H.dec[h.id] = { p: h.p, ll: handDec(h.p) }; } return c.ll; }
  // いま地図に出す線(サーバーの分 − 書いている間に消した分 + 書いている間に足した分)
  function handList(aid) { var d = aid && S.data[aid], base = (d && d.hand) || [], out = []; base.forEach(function (h) { if (!(H.on && H.area === aid && H.del[h.id])) out.push(h); }); if (H.on && H.area === aid) Object.keys(H.add).forEach(function (k) { out.push(H.add[k]); }); return out; }
  function handDraw(force) {
    if (!map) return; var aid = handArea(), sig = (aid || '') + '|' + dataRev + '|' + H.rev + '|' + map.getZoom(); if (!force && sig === H.sig) return; // 線の太さは拡大率で変わるので、拡大・縮小したら描き直す H.sig = sig;
    if (!H.layer) { H.layer = L.layerGroup(); if (map.addLayer) map.addLayer(H.layer); else H.layer.addTo(map); }
    H.layer.clearLayers(); if (!aid) return;
    handList(aid).forEach(function (h) {
      var ll = handLL(h); if (!ll.length) return; if (ll.length === 1) ll = [ll[0], [ll[0][0] + 1e-7, ll[0][1] + 1e-7]]; // 点(1回タップ)も小さな丸で出す
      var o = { color: h.c, weight: handWeight(h), opacity: handOpacity(h), lineCap: 'round', lineJoin: 'round', interactive: false, smoothFactor: 0.6, className: 'hand-line' }; if (H.renderer) o.renderer = H.renderer;
      H.layer.addLayer(L.polyline(ll, o));
    });
  }
  // 線の太さ(v130〜): 選んだ太さ(1〜5の5段階: 1.5・3・6・9・14)は「拡大率18(子区域を開いたときの拡大率)での太さ」。どの拡大率で書いても同じ太さの線になり、地図と一緒に拡大・縮小する
  // (拡大率19で2倍、17で半分)。z は書いたときの拡大率の記録で、太さには使わない。細すぎ・太すぎにならないよう 0.5〜60px に収める
  var HAND_ZREF = 18;
  function handWeight(h) { var w = Number(h.w) || 3; if (!map) return w; return Math.max(0.5, Math.min(60, w * Math.pow(2, map.getZoom() - HAND_ZREF))); }
  // 線の濃さ(0.1〜1)。濃さを選べるようになる前の線は、ほぼ不透明(0.95)のまま
  function handOpacity(h) { var o = Number(h.o); return o > 0 && o <= 1 ? o : 0.95; }
  function handRgba(hex, a) { var m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex || ''); return m ? 'rgba(' + parseInt(m[1], 16) + ',' + parseInt(m[2], 16) + ',' + parseInt(m[3], 16) + ',' + a + ')' : hex; }
  // 区域の選び方が変わったときに呼ぶ: ペンのボタンの表示、書いている途中で区域が変わったら送ってから終える、線の描き直し
  function handSync() {
    var aid = handArea();
    if (H.on && aid !== H.area) handDone();
    var pb = $('#penBtn'); if (pb) pb.classList.toggle('hidden', !aid || H.on);
    handDraw(false);
  }
  SADO.handSync = handSync; SADO._hand = H; SADO._handEnc = handEnc; SADO._handDec = handDec; // 動作確認用
  function handOpen() {
    var aid = handArea(); if (!aid) return;
    closeSheet(true); H.on = true; H.area = aid; H.add = {}; H.del = {}; H.undo = []; H.eraser = false; H.pop = ''; H.cur = null; H.ptrs = {}; H.multi = false; H.rev++;
    H.penOnly = false; H.penSkip = false; H.penDown = false; // 開くたびに、ペンの認識をやり直す(最初は指でも書ける。ペンが触れたら「ペンだけで書く」に切り替わる)
    if (map && map.dragging) map.dragging.disable(); // 指で書くときは、1本指で地図が動かないようにする(2本指で動かせる)
    document.body.classList.add('hand-on'); handBar(); handCanvasFit(); handSync();
  }
  function handCount() { return Object.keys(H.add).length + Object.keys(H.del).length; }
  // 道具: ペンのボタンが上に伸びて、縦に細い道具になる(下から: ペン=完了・色・太さ・消しゴム・戻す・完了)。色と太さは、押すと横に選ぶ窓が出る
  var HAND_ICO = {
    done: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    undo: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
    erase: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 21h12"/><path d="M5.5 15.5 14 7l5 5-7.5 7.5H8z"/><path d="M9.5 11.5l5 5"/></svg>',
    pen: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21l3.8-1 11.7-11.7a2.1 2.1 0 0 0-3-3L3.8 17z"/><path d="M14 6.5l3 3"/></svg>'
  };
  function handBar() {
    var bar = $('#handBar'), pop = $('#handPop'); if (!bar) return;
    if (!H.on) { bar.classList.remove('open'); bar.classList.add('hidden'); bar.innerHTML = ''; handPop(''); return; }
    var wl = (HAND_WIDTHS.filter(function (w) { return w[0] === H.width; })[0] || ['', '3'])[1];
    bar.innerHTML = // 下から順に並べる(縦に逆向きに並べる箱なので、最初がいちばん下=ペンのボタンの位置)。文字は出さず、絵だけ(太さは今の太さの名前だけ)
      '<button class="hi hpen" data-act="handDone" aria-label="手書きメモを終える">' + HAND_ICO.pen + '</button>' +
      '<button class="hi' + (H.pop === 'c' ? ' on' : '') + '" data-act="handPop" data-v="c" id="handCBtn" aria-label="色"><i class="hcur" style="background:' + handRgba(H.color, H.op) + '"></i></button>' +
      '<button class="hi' + (H.pop === 'w' ? ' on' : '') + '" data-act="handPop" data-v="w" id="handWBtn" aria-label="太さ"><b class="hwl">' + wl + '</b></button>' +
      '<button class="hi' + (H.eraser ? ' on' : '') + '" data-act="handEraser" aria-label="消しゴム">' + HAND_ICO.erase + '</button>' +
      '<button class="hi' + (H.undo.length ? '' : ' dis') + '" data-act="handUndo" aria-label="戻す">' + HAND_ICO.undo + '</button>' +
      '<button class="hi hok" data-act="handDone" aria-label="完了">' + HAND_ICO.done + '</button>';
    var was = !bar.classList.contains('hidden'); bar.classList.remove('hidden');
    if (!was) { bar.classList.remove('open'); void bar.offsetHeight; requestAnimationFrame(function () { bar.classList.add('open'); }); } // ペンのボタンから上に伸びる
    handPop(H.pop);
  }
  // 色・太さを選ぶ窓(道具の右に、横に並べて出す)
  function handPop(kind) {
    var pop = $('#handPop'); H.pop = kind || ''; if (!pop) return;
    if (!H.on || !kind) { pop.classList.add('hidden'); pop.innerHTML = ''; return; }
    var btn = $(kind === 'c' ? '#handCBtn' : '#handWBtn'), bar = $('#handBar');
    var pc = Math.round(H.op * 100);
    pop.classList.toggle('hcol', kind === 'c');
    pop.innerHTML = kind === 'c'
      ? '<div class="hsrow">' + HAND_COLORS.map(function (c) { return '<button class="hsw' + (H.color === c ? ' on' : '') + '" data-act="handColor" data-v="' + c + '" style="background:' + c + '" aria-label="色 ' + c + '"></button>'; }).join('') + '</div>' +
        '<div class="hoprow"><span class="hopl">濃さ</span><input type="range" id="handOp" min="10" max="100" step="5" value="' + pc + '" aria-label="線の濃さ" style="--hc:' + H.color + ';--hc0:' + handRgba(H.color, 0.1) + '"><b id="handOpV">' + pc + '%</b></div>'
      : HAND_WIDTHS.map(function (w) { var px = w[2]; return '<button class="hwb' + (H.width === w[0] ? ' on' : '') + '" data-act="handWidth" data-v="' + w[0] + '"><i class="hdot" style="width:calc(' + px + 'px * var(--bk));height:calc(' + px + 'px * var(--bk))"></i>' + w[1] + '</button>'; }).join('');
    pop.classList.remove('hidden');
    if (btn && bar) { var br = btn.getBoundingClientRect(), rr = bar.getBoundingClientRect(); pop.style.left = Math.round(rr.right + 8) + 'px'; pop.style.maxWidth = Math.max(180, Math.round(window.innerWidth - rr.right - 14)) + 'px'; var row = pop.querySelector('.hsrow'); if (row && pop.scrollWidth > pop.clientWidth + 1) row.classList.add('h4'); /* 色が1段に入らないときは4つずつ2段 */ pop.style.top = Math.round(Math.max(8, Math.min(window.innerHeight - pop.offsetHeight - 8, br.top + br.height / 2 - pop.offsetHeight / 2))) + 'px'; }
  }
  function handDone() {
    if (!H.on) return; var aid = H.area, op = { type: 'hand', areaId: aid, label: '手書きメモ', add: Object.keys(H.add).map(function (k) { var h = H.add[k]; var a = { id: h.id, c: h.c, w: h.w, z: h.z, p: h.p, t: h.t }; if (h.o) a.o = h.o; return a; }), del: Object.keys(H.del) };
    H.on = false; H.area = null; H.add = {}; H.del = {}; H.undo = []; H.cur = null; H.eraser = false; H.pop = ''; H.rev++;
    if (map && map.dragging) map.dragging.enable();
    document.body.classList.remove('hand-on'); handBar(); handCanvasClear(); var cv = $('#handCanvas'); if (cv) cv.classList.add('hidden');
    if (op.add.length || op.del.length) {
      var d = S.data[aid];
      var parts = []; for (var i = 0; i < Math.max(op.add.length, 1); i += 250) parts.push({ type: 'hand', areaId: aid, label: '手書きメモ', add: op.add.slice(i, i + 250), del: i === 0 ? op.del : [] }); // 1回に送る線の数を抑える
      parts.forEach(function (o) { if (d) applyOp(d, o); });
      if (d) idb.set('area', aid, d);
      parts.reduce(function (pr, o) { return pr.then(function () { return enqueue(o); }); }, Promise.resolve()).then(function () { clearTimeout(flushT); return flush(); }); // 待たずにすぐ送る
    }
    handSync();
  }
  // ---- 書く(ペン・指・マウス) ----
  function handCanvasFit() { var cv = $('#handCanvas'), mp = $('#map'); if (!cv || !mp) return; var r = mp.getBoundingClientRect(), k = window.devicePixelRatio || 1; cv.style.left = mp.offsetLeft + 'px'; cv.style.top = mp.offsetTop + 'px'; cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px'; cv.width = Math.round(r.width * k); cv.height = Math.round(r.height * k); cv.classList.remove('hidden'); }
  function handCanvasClear() { var cv = $('#handCanvas'); if (cv && cv.getContext) { var c = cv.getContext('2d'); if (c) c.clearRect(0, 0, cv.width, cv.height); } }
  function handInMap(e) { var t = e.target, mp = $('#map'); if (!mp || !t || !mp.contains(t)) return false; return !(t.closest && t.closest('.leaflet-control, .leaflet-control-container')); }
  function handPt(e) { var cp = map.mouseEventToContainerPoint ? map.mouseEventToContainerPoint(e) : null, r = $('#map').getBoundingClientRect(), ll = cp ? map.containerPointToLatLng(cp) : null; return { sx: e.clientX - r.left, sy: e.clientY - r.top, ll: ll ? [ll.lat, ll.lng] : null, cp: cp }; }
  function handLive() { // 書いている途中の線を、画面に重ねた板(canvas)に描く
    var cv = $('#handCanvas'); if (!cv || !cv.getContext || !H.cur) return; var c = cv.getContext('2d'); if (!c) return; var k = window.devicePixelRatio || 1, p = H.cur.sp;
    c.clearRect(0, 0, cv.width, cv.height); c.globalAlpha = H.op; c.lineCap = 'round'; c.lineJoin = 'round'; c.strokeStyle = H.color; c.lineWidth = handWeight({ w: H.width }) * k; /* 書いている途中の線も、仕上がりと同じ太さで */ c.beginPath(); c.moveTo(p[0][0] * k, p[0][1] * k); for (var i = 1; i < p.length; i++) c.lineTo(p[i][0] * k, p[i][1] * k); if (p.length === 1) c.lineTo(p[0][0] * k + 0.1, p[0][1] * k); c.stroke();
  }
  function handIsDrawPtr(e) { return H.penOnly ? e.pointerType === 'pen' : true; }
  // ペンが触れたら「ペンだけで書く」に切り替える(指は地図の操作に)。切り替えた最初のタッチは線を引かない(H.penSkip。ペンを離すと解除)
  function handPenMode() {
    if (H.penOnly) return; H.penOnly = true; H.penSkip = true; H.cur = null; handCanvasClear(); if (map && map.dragging) map.dragging.enable(); handBar();
    toast('ペンを認識しました', 2500);
  }
  function handDown(e) {
    if (!H.on || !map || !handInMap(e)) return;
    if (e.pointerType === 'pen') handPenMode();
    if (e.pointerType === 'pen' && H.penSkip) { // ペンを認識した最初のタッチは、線を引かない(次のタッチから書く)
      H.penDown = true; if (H.pop) { H.pop = ''; handBar(); } if (e.cancelable) e.preventDefault(); e.stopPropagation(); return;
    }
    if (!handIsDrawPtr(e)) { if (H.pop) { H.pop = ''; handBar(); } return; } // ペンだけで書くとき、指は地図の操作に渡す(手のひらが当たっても線は引かれない)。色・太さの窓は閉じる
    if (H.pop) { // 色・太さの窓が出ているときの最初のタップは、窓を閉じるだけ(線は引かない)
      H.pop = ''; handBar(); if (e.pointerType === 'touch') H.ptrs[e.pointerId] = 1; if (e.pointerType === 'pen') H.penDown = true;
      if (e.cancelable) e.preventDefault(); e.stopPropagation(); return;
    }
    if (H.penOnly || e.pointerType === 'mouse') { e.preventDefault(); e.stopPropagation(); } // ペン: 地図が動かないように
    if (e.pointerType === 'pen') H.penDown = true;
    if (e.pointerType === 'touch') { H.ptrs[e.pointerId] = 1; if (Object.keys(H.ptrs).length >= 2) { H.multi = true; H.cur = null; handCanvasClear(); return; } } // 2本指: 書くのをやめて地図の操作にする
    if (H.multi) return;
    var p = handPt(e); if (!p.ll) return;
    if (H.eraser) { H.cur = { pid: e.pointerId, erase: true, ids: [], adds: [] }; handEraseAt(p); return; }
    H.cur = { pid: e.pointerId, sp: [[p.sx, p.sy]], ll: [p.ll] }; handLive();
  }
  function handMove(e) {
    if (!H.on || !H.cur || e.pointerId !== H.cur.pid) return;
    if (H.penOnly || e.pointerType === 'mouse') { e.preventDefault(); e.stopPropagation(); }
    var evs = e.getCoalescedEvents ? e.getCoalescedEvents() : null; if (!evs || !evs.length) evs = [e];
    evs.forEach(function (ev) {
      var p = handPt(ev); if (!p.ll) return;
      if (H.cur.erase) { handEraseAt(p); return; }
      var l = H.cur.sp[H.cur.sp.length - 1], dx = p.sx - l[0], dy = p.sy - l[1]; if (dx * dx + dy * dy < 4) return; // 2ピクセル未満の動きは点を増やさない
      H.cur.sp.push([p.sx, p.sy]); H.cur.ll.push(p.ll);
    });
    if (!H.cur.erase) handLive();
  }
  function handUp(e) {
    if (e.pointerType === 'pen') { H.penDown = false; H.penSkip = false; }
    if (e.pointerType === 'touch') { delete H.ptrs[e.pointerId]; if (!Object.keys(H.ptrs).length) H.multi = false; }
    if (!H.on || !H.cur || e.pointerId !== H.cur.pid) return;
    var cur = H.cur; H.cur = null;
    if (cur.erase) { if (cur.ids.length || cur.adds.length) { H.undo.push({ t: 'del', ids: cur.ids, adds: cur.adds }); handBar(); } return; }
    handCanvasClear();
    var ll = handSimplify(cur.ll, 0.7 * 360 / (256 * Math.pow(2, map.getZoom())));
    var id = 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8), h = { id: id, c: H.color, w: H.width, z: Math.round(map.getZoom() * 100) / 100, o: Math.round(H.op * 100) / 100, p: handEnc(ll), t: new Date().toISOString(), ll: ll };
    H.add[id] = h; H.undo.push({ t: 'add', id: id }); H.rev++; handDraw(true); handBar();
  }
  // 点を間引く(見た目が変わらない程度に。データを軽くする)
  function handSimplify(pts, tol) {
    if (pts.length < 3) return pts.slice(); var keep = [0, pts.length - 1], stack = [[0, pts.length - 1]], t2 = tol * tol;
    while (stack.length) { var se = stack.pop(), a = pts[se[0]], b = pts[se[1]], md = -1, mi = -1; for (var i = se[0] + 1; i < se[1]; i++) { var d = segD2(pts[i], a, b); if (d > md) { md = d; mi = i; } } if (md > t2) { keep.push(mi); stack.push([se[0], mi], [mi, se[1]]); } }
    keep.sort(function (x, y) { return x - y; }); return keep.map(function (i) { return pts[i]; });
  }
  function segD2(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l : 0; t = Math.max(0, Math.min(1, t)); var x = a[0] + t * dx - p[0], y = a[1] + t * dy - p[1]; return x * x + y * y; }
  // 消しゴム: なぞったところに近い線を、1本ずつ消す
  function handEraseAt(p) {
    if (!p.cp) return; var hit = false;
    handList(H.area).forEach(function (h) {
      var ll = handLL(h), r = Math.max(12, handWeight(h) / 2 + 8), r2 = r * r, pts = ll.map(function (q) { var c = map.latLngToContainerPoint(q); return [c.x, c.y]; }), near = false;
      if (pts.length === 1) near = segD2([p.cp.x, p.cp.y], pts[0], pts[0]) <= r2; else for (var i = 1; i < pts.length && !near; i++) if (segD2([p.cp.x, p.cp.y], pts[i - 1], pts[i]) <= r2) near = true;
      if (!near) return; hit = true;
      if (H.add[h.id]) { H.cur.adds.push(H.add[h.id]); delete H.add[h.id]; } else { H.del[h.id] = 1; H.cur.ids.push(h.id); }
    });
    if (hit) { H.rev++; handDraw(true); }
  }
  function handUndo() {
    var u = H.undo.pop(); if (!u) return;
    if (u.t === 'add') delete H.add[u.id];
    else { u.ids.forEach(function (id) { delete H.del[id]; }); u.adds.forEach(function (h) { H.add[h.id] = h; }); }
    H.rev++; handDraw(true); handBar();
  }
  // iPad の Safari では、Apple Pencil で書くと、ペンの操作(pointer)とは別に「タッチ」の操作も届き、地図(Leaflet)はタッチで動く。
  // そこで、書く状態のあいだは、ペンのタッチ(touchType=stylus)と、ペンで書いている最中のタッチ(手のひらなど)を、地図に渡さない
  function handTouch(e) {
    if (!H.on) return; var t = e.target, mp = $('#map'); if (!mp || !t || !mp.contains(t) || (t.closest && t.closest('.leaflet-control'))) return;
    var pen = false, ts = e.changedTouches || []; for (var i = 0; i < ts.length; i++) if (ts[i].touchType === 'stylus') pen = true;
    if (pen && e.type === 'touchstart') handPenMode();
    if (pen && (e.type === 'touchend' || e.type === 'touchcancel')) H.penSkip = false;
    if (pen || H.penDown) { if (e.cancelable) e.preventDefault(); e.stopPropagation(); }
    // 指で書いている最中(1本指)は、ブラウザに画面のスクロールとして取られないようにする(CSS の touch-action: none の予備。古いブラウザ向け)
    else if (!H.penOnly && H.cur && e.type === 'touchmove' && e.touches && e.touches.length === 1 && e.cancelable) e.preventDefault();
  }
  (function () { // 地図の箱より先に受け取る(ペンで書いている間、地図が動かないように)
    ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (n) { window.addEventListener(n, handTouch, { capture: true, passive: false }); });
    var root = document.getElementById('appScreen') || document;
    root.addEventListener('pointerdown', handDown, true);
    window.addEventListener('pointermove', handMove, true);
    window.addEventListener('pointerup', handUp, true);
    window.addEventListener('pointercancel', handUp, true);
    window.addEventListener('resize', function () { if (H.on) { handCanvasFit(); if (H.pop) handPop(H.pop); } });
  })();

  // ---------- 未送信の記録と自動同期 ----------
  // 続けてタップしたときは、同じ部屋(建物)の古い未送信を最新の内容にまとめ、少し待ってから(3秒)最終結果だけを送る
  var flushT = null, tried = {}; // tried: 一度でも送ろうとした記録(サーバーに届いているかもしれない)
  function enqueue(op) {
    return idb.all('queue').then(function (items) {
      var old = items.filter(function (i) { var v = i.val; return v.type === op.type && v.areaId === op.areaId && (op.type === 'status' ? v.roomId === op.roomId : (op.type === 'building' ? v.buildingId === op.buildingId : (op.type === 'hand' && (v.add || []).length + (op.add || []).length <= 250))); })[0];
      if (!old) return idb.add('queue', op);
      if (op.type === 'hand') { // 手書きメモは、まだ送っていない分とまとめて1つにする(書いてすぐ消した線は、送らない)
        var dl = {}, adds = [], seen = {}; (old.val.del || []).concat(op.del || []).forEach(function (id) { dl[id] = 1; });
        (old.val.add || []).concat(op.add || []).forEach(function (a) { if (seen[a.id]) return; seen[a.id] = 1; if (dl[a.id]) { if (!tried[old.key]) delete dl[a.id]; return; } adds.push(a); }); // 送っている最中・送り直し中の線を消したときは、「消した」ことも送る
        var hm = { type: 'hand', areaId: op.areaId, label: op.label || '手書きメモ', add: adds, del: Object.keys(dl) };
        return hm.add.length || hm.del.length ? idb.swap('queue', old.key, hm).then(function (nk) { if (tried[old.key]) tried[nk] = 1; }) : idb.del('queue', old.key);
      }
      var ov = op.k ? clockFix(old.val) : old.val, m = {}; for (var k in ov) m[k] = ov[k];
      if (op.type === 'status') { if (ov.status !== undefined && !ov.ts) m.ts = ov.t; if (ov.memo !== undefined && !ov.tm) m.tm = ov.t; if (ov.mark !== undefined && !ov.tk) m.tk = ov.t; }
      for (var k2 in op) m[k2] = op[k2];
      return idb.swap('queue', old.key, m);
    }).then(function () { return countPending(); }).then(function () { clearTimeout(flushT); flushT = setTimeout(flush, 3000); });
  }
  // 管理メニューの処理中(ほかの操作は続けられる): 右上の「同期済み」のところに「処理中…」を出す
  var bgN = 0;
  SADO.bg = function (p) { bgN++; updateBadge(); var done = function () { bgN = Math.max(0, bgN - 1); updateBadge(); }; p.then(done, done); return p; };
  function countPending() { return idb.all('queue').then(function (a) { S.pending = a.length; updateBadge(); waitNote(); return a.length; }); }
  // 送信に時間がかかっているとき(15秒以上): 記録は端末に保存してあることを、画面の下に出しておく。送れたら消す
  var sendAt = 0, looseAt = 0, noteOn = false, noteHide = false, NOTE_MS = 15000;
  function waitNote() {
    if (!S.pending) sendAt = 0; var lo = S.pending ? idb.loose() : 0; if (!lo) looseAt = 0; else if (!looseAt) looseAt = Date.now(); // lo: 端末に保存できていない記録(画面を閉じると消える)
    var w = (!!sendAt && S.online && S.pending > 0 && Date.now() - sendAt >= NOTE_MS) || (lo > 0 && Date.now() - looseAt >= Math.min(5000, NOTE_MS)), e = $('#sendNote');
    if (!S.pending) { if (noteOn && S.online && S.token) toast('送信できました。', 2500); noteOn = false; noteHide = false; }
    if (!w || noteHide) { if (e) e.classList.add('hidden'); return; }
    if (!e) {
      e = document.createElement('div'); e.id = 'sendNote'; e.setAttribute('role', 'status'); e.innerHTML = '<div class="sn"></div><button type="button" aria-label="閉じる">×</button>';
      e.querySelector('button').onclick = function (ev) { ev.stopPropagation(); noteHide = true; e.classList.add('hidden'); }; document.body.appendChild(e);
    }
    var tx = lo ? 'まだ送れていない記録が ' + S.pending + '件あります。この端末には保存できていないので、送り終わるまで、この画面を閉じないでください。' : '送信に時間がかかっています(残り ' + S.pending + '件)。記録はこの端末に保存済みです。あとは自動で送ります。', t = e.querySelector('.sn');
    if (t.textContent !== tx) t.textContent = tx; e.classList.remove('hidden'); noteOn = true;
  }
  setInterval(function () { if (sendAt || noteOn || looseAt) waitNote(); }, 1000);
  window.addEventListener('beforeunload', function (e) { if (S.pending && idb.loose()) { e.preventDefault(); e.returnValue = ''; } }); // 端末に保存できていない記録があるときだけ、閉じる前に確かめる
  SADO._note = function (ms) { NOTE_MS = ms; }; // 動作確認用
  function updateBadge() {
    var b = $('#syncBadge'); if (!b) return;
    b.className = ''; b.id = 'syncBadge';
    var hb = $('#homeBadge'); if (hb) hb.textContent = ''; 
    if (S.pending > 0) { b.textContent = (S.online ? '送信待ち ' : '未送信 ') + S.pending + '件'; b.classList.add('pend'); }
    else if (!S.online) { b.textContent = 'オフライン'; b.classList.add('off'); }
    else if (bgN > 0) { b.textContent = '処理中…'; b.classList.add('work'); }
    else b.textContent = '同期済み';
    if (hb) hb.textContent = b.textContent;
    if (S.online && S.pending === 0 && !b.classList.length) b.className = '';
  }
  var flushing = false, fails = {}; // fails: 一時的な不調で断られた回数(記録は送信待ちに残したまま)
  function flush() {
    if (flushing || !S.token || !S.online) return Promise.resolve();
    flushing = true;
    return idb.all('queue').then(function (items) {
      if (!items.length) { flushing = false; return; }
      items.sort(function (a, b) { return (fails[a.key] || 0) - (fails[b.key] || 0) || a.key - b.key; }); // 断られ続けている記録が、ほかの記録の送信をふさがないように
      var batch = items.slice(0, 40), ops = batch.map(function (i) { return clockFix(i.val); }); batch.forEach(function (i) { tried[i.key] = 1; }); if (!sendAt) sendAt = Date.now();
      return api('sync', { ops: ops }).then(function (res) {
        var errs = [], lost = [], keep = [], done = [], stale = false;
        batch.forEach(function (it, i) {
          var r = res.results[i]; if (!r || (!r.ok && r.retry)) { keep.push(it); return; } // シートの一時的な不調: 消さずに残して、少し待ってから送り直す
          done.push(it); if (!r.ok) errs.push((ops[i].label || '') + ': ' + r.error); if (r.memoLost) lost.push((ops[i].label || '') + ': ' + String(ops[i].memo).slice(0, 60)); if (r.skipped || r.memoLost) stale = true;
        });
        return Promise.all(done.map(function (i) { delete fails[i.key]; return idb.del('queue', i.key); })).then(function () {
          flushing = false; countPending();
          if (lost.length) toast('ほかの人があとから書いたメモがあるため、次のメモは保存しませんでした。必要なら、もう一度入力してください。\n' + lost.slice(0, 3).join('\n'), 12000);
          if (stale && !errs.length && S.cur) { lastAuto = 0; autoGapAt = -1; if (cfg('autoRefreshEnabled', true) === false) SADO.reloadCur(true); } // 書かれなかったものがある: 今のシートの内容を、早めに画面に出す
          if (keep.length) {
            var n = 1; keep.forEach(function (i) { fails[i.key] = (fails[i.key] || 0) + 1; n = Math.max(n, fails[i.key]); });
            if (!(done.length && items.length > batch.length)) { clearTimeout(flushT); flushT = setTimeout(flush, Math.min(60000, 5000 * Math.pow(2, n - 1)) * (0.7 + Math.random() * 0.6)); }
          }
          if (errs.length) { toast('送信できなかった記録があります:\n' + errs.slice(0, 3).join('\n'), 7000); if (S.cur) (S.merged ? selectParent(S.cur, true) : loadAreaData(S.cur, true)).then(function () { drawBuildings(); renderSheet(); }); }
          return keep.length && !(done.length && items.length > batch.length) ? null : flush();
        });
      });
    })['catch'](function (e) { flushing = false; if (e && e.expired) sessionExpired(); });
  }
  SADO.flush = flush; SADO._enqueue = enqueue; // _enqueue: 動作確認用

  // ---------- 現在地(旧GASと同じ: 向きの矢印+精度の円。◎で現在地を中心にする) ----------
  var loc = { watchId: null, marker: null, circle: null, last: null, follow: false, on: false };
  function locUi() { try { if (SADO.MapRot) SADO.MapRot.onGpsFollowChanged(loc.follow); } catch (e) {} }
  // 矢じりの向き: 進む方向(端末の方位センサー、なければGPSの向き)。地図を回しているときは、その分もずらす
  function locArrow() {
    try {
      var fresh = typeof loc.sensor === 'number' && Date.now() - (loc.sensorAt || 0) < 4000; // センサーの値が止まっていたら、GPS(または動いた向き)を使う
      var moving = typeof loc.gps === 'number' && Date.now() - (loc.gpsMoveAt || 0) < 4000; // 車などで動いているときは、GPS の進行方向を使う(車内では方位センサーが狂いやすい)
      var h = moving ? loc.gps : (fresh ? loc.sensor : (typeof loc.gps === 'number' ? loc.gps : loc.sensor)); if (typeof h !== 'number' || !isFinite(h) || !loc.marker) return;
      var el = loc.marker.getElement(), ar = el && el.querySelector('.current-location-arrow'); if (!ar) return;
      var b = map && map.getBearing ? Number(map.getBearing()) || 0 : 0, sg = map && typeof map.rotateSign === 'number' ? (map.rotateSign >= 0 ? 1 : -1) : 1;
      ar.style.transform = 'rotate(' + (h - sg * b).toFixed(0) + 'deg)';
    } catch (e) {}
  }
  // 端末の向き(方位)を、傾きを考慮して求める。端末をほぼ水平に持っているときは「画面の上」の向き、立てて持っている
  // (歩きながら画面を見ている)ときは「背面が向いている方向=進む方向」。立てて横向き(折りたたみ端末など)でも向きがずれない
  SADO.headingFrom = function (e, angOverride) {
    var ang = angOverride != null ? angOverride : (window.screen && screen.orientation && typeof screen.orientation.angle === 'number' ? screen.orientation.angle : (typeof window.orientation === 'number' ? window.orientation : 0));
    if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) return (e.webkitCompassHeading + ang + 360) % 360;
    if (e.alpha == null || !isFinite(e.alpha) || !(e.absolute === true || e.type === 'deviceorientationabsolute')) return null;
    var d = Math.PI / 180, a = e.alpha * d, b = (e.beta || 0) * d, g = (e.gamma || 0) * d, cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g), r = ang * d, cR = Math.cos(r), sR = Math.sin(r);
    // 端末の軸を、東・北の成分で表す(x: 端末の右、y: 端末の上、z: 画面から手前)
    var xe = cA * cG - sA * sB * sG, xn = sA * cG + cA * sB * sG, ye = -sA * cB, yn = cA * cB, ze = cA * sG + sA * sB * cG, zn = sA * sG - cA * sB * cG;
    // 「画面の上」の向き(横持ちなら、画面の回転分だけずらした軸)と「背面が向く方向」を足し合わせる。水平なら前者、立てると後者が効き、
    // 途中の角度でも向きが飛ばない(以前は45度くらいの傾きで2つの計算を切り替えていたため、持ち方によって向きが揺れた)
    var ve = (ye * cR + xe * sR) - ze, vn = (yn * cR + xn * sR) - zn;
    if (ve * ve + vn * vn < 1e-4) return null; // 真上・真下を向けているなど、向きが決まらない
    var h = Math.atan2(ve, vn) / d;
    return (h % 360 + 360) % 360;
  };
  var locDiag = { abs: 0, rel: 0, ok: 0, last: null };
  function locOrient(e) {
    if (e.type === 'deviceorientationabsolute') locDiag.abs++; else locDiag.rel++;
    locDiag.last = { t: e.type, a: e.alpha, b: e.beta, g: e.gamma, abs: e.absolute, wk: e.webkitCompassHeading };
    var h = SADO.headingFrom(e); if (h == null) return;
    locDiag.ok++; loc.sensor = h; loc.sensorAt = Date.now(); locArrow();
  }
  // 方位センサーの受け取りは、現在地ボタンを押した時点で始める(以前は、最初の現在地が届いてからだった)
  function locListen() {
    if (loc.listen || !map) return; loc.listen = true;
    window.addEventListener('deviceorientationabsolute', locOrient, true); window.addEventListener('deviceorientation', locOrient, true);
    map.on('rotate', locArrow); map.on('dragstart', function () { if (loc.follow) { loc.follow = false; locUi(); } });
    if (/[?&]diag=1/.test(location.search)) locDiagBox();
  }
  // 診断表示(URLの末尾に ?diag=1 を付けて開いたときだけ): 方位センサーの値が届いているかを画面の左上に出す
  function locDiagBox() {
    var box = document.createElement('div'); box.id = 'locDiag'; box.style.cssText = 'position:fixed;left:6px;top:64px;z-index:5000;background:rgba(0,0,0,.75);color:#fff;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
    document.body.appendChild(box);
    setInterval(function () {
      var l = locDiag.last || {}, f = function (v) { return typeof v === 'number' ? v.toFixed(0) : String(v); };
      box.textContent = 'abs:' + locDiag.abs + ' rel:' + locDiag.rel + ' 有効:' + locDiag.ok + '\n最後: ' + (l.t || '-') + ' absolute=' + l.abs + '\nα' + f(l.a) + ' β' + f(l.b) + ' γ' + f(l.g) + ' wk' + f(l.wk) +
        '\nセンサー向き:' + f(loc.sensor) + ' GPS向き:' + f(loc.gps) + ' 速さ:' + (typeof loc.speed === 'number' ? (loc.speed * 3.6).toFixed(0) + 'km/h' : '-') + (Date.now() - (loc.gpsMoveAt || 0) < 4000 ? '(GPSの向きを使用)' : '') + '\n画面の回転:' + (window.screen && screen.orientation ? screen.orientation.angle : '-') + ' 地図の回転:' + f(map && map.getBearing ? map.getBearing() : 0);
    }, 300);
  }
  SADO._loc = { show: function (ll, acc, h, sp) { locShow(ll, acc, h, sp); }, gps: function () { return loc.gps; } }; // 動作確認用
  SADO.locDiag = function () { return { abs: locDiag.abs, rel: locDiag.rel, ok: locDiag.ok, sensor: loc.sensor, gps: loc.gps }; };
  function distM(a, b) { var d = Math.PI / 180, x = (b[1] - a[1]) * d * Math.cos((a[0] + b[0]) / 2 * d), y = (b[0] - a[0]) * d; return Math.sqrt(x * x + y * y) * 6371000; }
  function bearingTo(a, b) { var d = Math.PI / 180, x = (b[1] - a[1]) * Math.cos((a[0] + b[0]) / 2 * d), y = b[0] - a[0]; return (Math.atan2(x, y) / d + 360) % 360; }
  function locShow(ll, acc, heading, speed) {
    if (!map) return;
    locListen();
    // 速さ(m/s): GPS がくれなければ、前の位置からの距離と時間で求める
    var now = Date.now(), sp = typeof speed === 'number' && isFinite(speed) ? speed : null;
    if (sp == null && loc.prevFix) { var dt = (now - loc.prevFix.t) / 1000; if (dt >= 0.5) sp = distM(loc.prevFix.ll, ll) / dt; }
    loc.prevFix = { ll: ll, t: now }; if (sp != null) loc.speed = sp;
    // GPSが向きをくれない端末(Androidで立ち止まっているときなど)でも、歩いて位置が変われば、その向きを使う
    if (!(typeof heading === 'number' && isFinite(heading))) {
      if (loc.moveFrom && distM(loc.moveFrom, ll) >= Math.max(6, (acc || 0) * 0.6)) { heading = bearingTo(loc.moveFrom, ll); loc.moveFrom = ll; }
      else if (!loc.moveFrom) loc.moveFrom = ll;
    } else loc.moveFrom = ll;
    if (!loc.marker) {
      loc.marker = L.marker(ll, { icon: L.divIcon({ className: 'current-location-icon', html: '<div class="current-location-arrow"><svg viewBox="0 0 28 28" width="28" height="28" aria-hidden="true"><path d="M14 2 L24 25 L14 19.5 L4 25 Z" fill="#1a73e8" stroke="#fff" stroke-width="2.4" stroke-linejoin="round"/></svg></div>', iconSize: [28, 28], iconAnchor: [14, 14] }), interactive: false, zIndexOffset: 1000 }).addTo(map);
    } else loc.marker.setLatLng(ll);
    if (typeof heading === 'number' && isFinite(heading)) {
      loc.gps = heading; if (loc.speed >= 2.5) loc.gpsMoveAt = now;
      try { if (SADO.MapRot && SADO.MapRot.onGpsCourse) SADO.MapRot.onGpsCourse(heading, loc.speed || 0); } catch (e) {} // 地図の回転も、動いているときは進行方向で
    }
    locArrow();
    if (!loc.circle) loc.circle = L.circle(ll, { radius: acc, color: '#1a73e8', fillColor: '#1a73e8', fillOpacity: 0.15, weight: 1, interactive: false }).addTo(map);
    else { loc.circle.setLatLng(ll); loc.circle.setRadius(acc); }
  }
  function locStop() {
    if (loc.watchId !== null) { navigator.geolocation.clearWatch(loc.watchId); loc.watchId = null; }
    if (loc.marker && map) { map.removeLayer(loc.marker); loc.marker = null; }
    if (loc.circle && map) { map.removeLayer(loc.circle); loc.circle = null; }
    loc.on = false; loc.follow = false; loc.last = null; loc.moveFrom = null; loc.prevFix = null; loc.speed = 0; loc.gpsMoveAt = 0; locUi();
  }
  function locStart() {
    if (!navigator.geolocation) { toast('この端末では現在地を取得できません。'); return; }
    if (!map) return;
    navigator.geolocation.getCurrentPosition(function (p) {
      var ll = [p.coords.latitude, p.coords.longitude]; loc.last = ll; locShow(ll, p.coords.accuracy || 0, p.coords.heading, p.coords.speed);
      if (loc.follow) { if (map.getZoom() < 16) { loc.progUntil = Date.now() + 1500; map.setView(ll, 17); } else map.panTo(ll, { animate: true }); }
      if (loc.watchId !== null) navigator.geolocation.clearWatch(loc.watchId);
      loc.watchId = navigator.geolocation.watchPosition(function (p2) {
        var l2 = [p2.coords.latitude, p2.coords.longitude]; loc.last = l2; locShow(l2, p2.coords.accuracy || 0, p2.coords.heading, p2.coords.speed);
        if (loc.follow && map) map.panTo(l2, { animate: true });
      }, function () {}, { enableHighAccuracy: true, timeout: 20000, maximumAge: 3000 });
      loc.on = true; locUi();
    }, function (err) {
      toast(err && err.code === 1 ? '位置情報の利用が拒否されています。端末の設定を確認してください。' : err && err.code === 3 ? '現在地の取得がタイムアウトしました。電波の良い場所で、もう一度お試しください。' : '現在地を取得できませんでした。', 5000);
      locStop();
    }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 10000 });
  }
  function locToggle() {
    if (!map) return;
    if (!loc.on) { loc.follow = true; locListen(); locStart(); locUi(); return; }
    loc.follow = !loc.follow; if (loc.follow && loc.last) { if (map.getZoom() < 16) { loc.progUntil = Date.now() + 1500; map.setView(loc.last, 17); } else map.panTo(loc.last, { animate: true }); } locUi();
  }
  function locate() { locToggle(); }
  SADO.loc = { isFollow: function () { return loc.follow; }, toggle: locToggle, course: function () { return typeof loc.gps === 'number' ? { h: loc.gps, speed: loc.speed || 0 } : null; } };
  SADO.getMap = function () { return map; };

  // ---------- ホーム(国仲・遠方を選び、区域の一覧から地図へ) ----------
  function isAdmin() { return !!(S.user && S.user.role === 'admin'); }
  function isMaint() { return !!(S.user && S.user.role === 'maintainer'); } // 編集者: 奉仕者の権限+建物・部屋の編集
  function canEditMode() { return isAdmin() || isMaint(); }
  function isAlpha() { return !!(S.user && S.user.role === 'editorPlus'); } // 奉仕者α: 奉仕者の権限+使用中の区域の拒否・注意のメモをいつも見られ、印とメモを編集できる
  // 権限の表示名(動作設定の「権限の表示名」で変えられる)。並び順は、権限の弱い順
  var ROLE_IDS = ['editor', 'editorPlus', 'maintainer', 'admin'], ROLE_KEY = { admin: 'roleNameAdmin', maintainer: 'roleNameMaintainer', editorPlus: 'roleNameEditorPlus', editor: 'roleNameEditor' }, ROLE_DEF = { admin: '区域係', maintainer: '編集者', editorPlus: '奉仕者α', editor: '奉仕者' };
  function roleName(r) { var k = ROLE_KEY[r] ? r : 'editor', v = String(cfg(ROLE_KEY[k], '') || '').trim(); return v || ROLE_DEF[k]; }
  SADO.roleName = roleName; SADO.roleIds = ROLE_IDS; SADO.isAlpha = isAlpha;
  function roleLabel() { return roleName(S.user && S.user.role); }
  function showNav() { $('#navAdmin').classList.toggle('hidden', !isAdmin()); $('#navEdit').classList.toggle('hidden', !canEditMode()); }
  function inCat(a, cat) { return catName(a) === cat; }
  // 区域係はすべて。奉仕者は、自分か所属グループ(会衆を含む)が担当の区域
  // 地図に出す区域: 初期は全員が全区域。設定で「担当の区域だけ」にもできる
  function mapAreas() { var om = getPrefs().onlyMine === '1'; return S.areas.filter(function (a) { return !a.isParent && (!om || a.mine); }); }
  function visibleAreas() {
    return S.areas.filter(function (a) { return !a.isParent && (isAdmin() || a.mine); }); // 親区域(大きな区域)は、まとめ用なので、地図で開く対象には入れない
  }
  function catAreas(cat) { return visibleAreas().filter(function (a) { return inCat(a, cat); }); }
  function catAreasShown(cat) { return catAreas(cat).filter(function (a) { return !S.onlyUse || a.inUse; }); }
  function activeNav(v) { var bs = document.querySelectorAll('#nav button'); for (var i = 0; i < bs.length; i++) bs[i].classList.toggle('on', bs[i].getAttribute('data-v') === v); }
  document.addEventListener('click', function (ev) { // 窓の外(うしろの空白)をタッチしたら、窓を閉じる
    if (!ev.target || ev.target.id !== 'panelBack') return;
    if (!$('#admin').classList.contains('hidden')) { if (SADO.closeAdmin) SADO.closeAdmin(); } else closePanels();
  });
  function closePanels() { $('#home').classList.add('hidden'); $('#menu').classList.add('hidden'); activeNav('map'); }
  SADO.activeNav = activeNav;
  (function () { // 建物詳細が開いている間は body に印を付ける(下のバーを隠すため)
    var sh = document.getElementById('sheet'); if (!sh || !window.MutationObserver) return;
    function sync() { document.body.classList.toggle('detail-open', !sh.classList.contains('hidden')); }
    new MutationObserver(sync).observe(sh, { attributes: true, attributeFilter: ['class'] }); sync();
  })();
  function goHome() {
    S.homeCat = null; S.homeParent = null; closeSheet(true); $('#menu').classList.add('hidden'); $('#home').classList.remove('hidden'); activeNav('areas'); renderHome();
  }
  // ---------- 大きな区域(親区域)→ 小さな区域(子区域) ----------
  function parentsOf(cat) {
    var kids = catAreasShown(cat), by = {};
    kids.forEach(function (k) { if (k.parentId) (by[k.parentId] = by[k.parentId] || []).push(k); });
    var out = S.areas.filter(function (p) { return p.isParent && inCat(p, cat) && by[p.areaId]; });
    out.forEach(function (p) { p._kids = by[p.areaId]; });
    return out;
  }
  function parentRows(cat, q) {
    q = (q || '').replace(/[\s　]/g, '').toLowerCase();
    return parentsOf(cat).filter(function (p) { return !q || p.areaName.replace(/[\s　]/g, '').toLowerCase().indexOf(q) >= 0; }).map(function (p) {
      var open = !!(S.homeOpen && S.homeOpen['list' + p.areaId]);
      if (!open) return parentRowHtml(p, false, true);
      var ks = (p._kids || []).slice(); return '<div class="pgroup' + (p.inUse ? ' inuse' : '') + '">' + parentRowHtml(p, true, true) + '<div class="pkids">' + ks.map(function (k) { return areaCard(k, true); }).join('') + '</div></div>';
    }).join('') || '<div class="note" style="padding:12px 4px">該当する区域がありません。</div>';
  }
  function parentListHtml(cat) {
    return (isAdmin() ? '' : '<div class="note">あなた、またはあなたのグループが担当の区域です。</div>') + '<input type="search" id="homeQ" class="homeq" placeholder="区域名で探す" value="' + esc(S.homeQ || '') + '"><div id="homeList">' + parentRows(cat, S.homeQ) + '</div>';
  }
  function bindHomeQ() { var i = $('#homeQ'); if (i) i.oninput = function () { S.homeQ = i.value; $('#homeList').innerHTML = parentRows(S.homeCat, S.homeQ); }; }
  // ---------- 区域ごとの進み具合(旧GASの区域メニューと同じ: グラフ・％・訪問済み部屋数) ----------
  var progP = null;
  function loadProg(force) { // 読み込み中・読んだばかりのときは、その読み込みが終わるのを待つ(管理メニューの先読みも、これを使う)
    if (!S.token || !S.online) return Promise.resolve();
    if (!force && S.progAt && Date.now() - S.progAt < 20000) return progP || Promise.resolve();
    S.progAt = Date.now();
    return progP = api('getProgress').then(function (p) { var same = JSON.stringify(p) === JSON.stringify(S.prog); S.prog = p; if (!same && !$('#home').classList.contains('hidden')) renderHome(); }, function () {});
  }
  SADO.loadProg = loadProg;
  function progOf(a) {
    var P = S.prog || {}, ids = a.isParent ? S.areas.filter(function (x) { return x.parentId === a.areaId; }).map(function (x) { return x.areaId; }) : [a.areaId], o = { total: 0, visited: 0, done: 0, c: {}, buildings: 0, doneBuildings: 0 }, any = false;
    ids.forEach(function (id) { var p = P[id]; if (!p) return; any = true; o.total += p.total; o.visited += p.visited; o.done += p.done || 0; o.buildings += p.buildings; o.doneBuildings += p.doneBuildings; for (var k in p.c) o.c[k] = (o.c[k] || 0) + p.c[k]; });
    return any ? o : null;
  }
  function pctOf(n, d) { return d ? Math.round(n * 100 / d) : 0; }
  function progBar(p) {
    var segs = statusList().map(function (x) { var n = (p.c || {})[x.id] || 0; return (x.visited || x.done) && n && p.total ? '<i style="width:' + (n * 100 / p.total).toFixed(2) + '%;background:' + stColor(x) + '"></i>' : ''; }).join('');
    return '<div class="pbar">' + segs + '</div>';
  }
  function progLegend() { return '<div class="plegend">' + statusList().filter(function (x) { return x.visited || x.done; }).map(function (x) { return '<span><i style="background:' + stColor(x) + '"></i>' + esc(x.label) + '</span>'; }).join('') + '<span><i style="background:var(--surface-3);border:1px solid var(--border)"></i>未訪問</span></div>'; }
  function fmtJa(d) { var m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(d || '')); return m ? m[1] + '年' + m[2] + '月' + m[3] + '日' : String(d || ''); }
  function isAptCat(a) { return isAptName(catName(a)); }
  // 訪問済みの件数(左)と、使用期間(右下)を同じ行に。幅がせまいと、期間は次の行へ。親区域単位で使用を決めた場合、期間は親のカードにだけ出す
  function metaRow(a, p) {
    var per = a.inUse && a.useStartDate && a.via !== 'parent' ? '<span class="nw">' + esc(fmtJa(a.useStartDate)) + '〜</span><span class="nw">' + esc(fmtJa(a.expiry)) + '</span>' : '';
    var left = p && p.total ? '訪問済み ' + p.visited + ' / ' + p.total + '件' + (isAptCat(a) ? ' ・ 完了 ' + p.doneBuildings + ' / ' + p.buildings + '棟' : '') : '';
    return left || per ? '<div class="pmeta pm2"><span>' + left + '</span><span class="pper">' + per + '</span></div>' : '';
  }
  function progHtml(a) {
    var p = progOf(a);
    if (!p || !p.total) return metaRow(a, null);
    if (cfg('areaProgressView', 'graph') === 'graph') return '<div class="pg">' + progBar(p) + metaRow(a, p) + '</div>';
    return '<div class="pchips">' + statusList().map(function (x) { return '<span class="pchip pchip-' + esc(x.id) + '">' + esc(x.label) + ':' + (p.c[x.id] || 0) + '</span>'; }).join('') + '<span class="pchip all">全' + p.total + '件</span></div>' + metaRow(a, null);
  }
  function pctHtml(a) { var p = progOf(a); return p && p.total ? '<span class="pct">' + pctOf(p.visited, p.total) + '%</span>' : ''; }
  // 担当タブ(会衆・グループ・個人)の区域: 「使用中」「担当」の札や担当者名は出さない。区域一覧タブ(plain=true)は従来どおり
  // 区域をひらくと、建物ごとの進み具合(グラフ・訪問済み件数・％)が出る。建物を押すと、地図でその建物の詳細が開く
  function bldListHtml(a) {
    if (!canExp(a) || !(S.areaOpen && S.areaOpen[a.areaId])) return ''; var d = S.data[a.areaId]; if (!d) return '<div class="note" style="margin:6px 0 0 14px">読み込み中…</div>';
    var by = {}; d.rooms.forEach(function (r) { var o = by[r.buildingId] || (by[r.buildingId] = { total: 0, visited: 0, c: {} }); o.total++; var st = statusOf(r.status); o.c[st.id] = (o.c[st.id] || 0) + 1; if (st.visited) o.visited++; });
    var bs = d.buildings.slice().sort(function (x, y) { return String(x.buildingName || '~').localeCompare(String(y.buildingName || '~'), 'ja'); });
    return bs.map(function (b) { var p = by[b.buildingId] || { total: 0, visited: 0, c: {} }; return '<div class="bld" data-act="pickBuilding" data-a="' + esc(a.areaId) + '" data-v="' + esc(b.buildingId) + '"><b>' + esc(b.buildingName || '(名前なしの建物)') + '</b>' + (p.total ? progBar(p) + '<div class="pmeta">訪問済み ' + p.visited + ' / ' + p.total + '件(' + pctOf(p.visited, p.total) + '%)</div>' : '<div class="pmeta">部屋の登録なし</div>') + '</div>'; }).join('') || '<div class="note" style="margin:6px 0 0 14px">建物がありません。</div>';
  }
  function canExp(a) { return isAptCat(a); } // 建物の一覧を出せるのは、アパートだけ(国仲・遠方は、小さな区域まで)
  function areaCard(a, plain) {
    if (!plain) return '<div class="card' + (canExp(a) ? ' tap' : '') + (a.inUse ? ' inuse' : '') + (canExp(a) && S.areaOpen && S.areaOpen[a.areaId] ? ' open' : '') + '"' + (canExp(a) ? ' data-act="areaExp" data-v="' + esc(a.areaId) + '"' : '') + '><div class="row"><div class="grow"><div class="pname"><b>' + esc(a.areaName) + '</b>' + pctHtml(a) + '</div></div>' +
      saveBtn('saveTiles', a.areaId) + '<button class="btn primary small" data-act="pickArea" data-v="' + esc(a.areaId) + '">開く</button></div>' + progHtml(a) + tileBar(a.areaId) + bldListHtml(a) + '</div>';
    return '<div class="card' + (canExp(a) ? ' tap' : '') + (a.inUse ? ' inuse' : '') + (canExp(a) && S.areaOpen && S.areaOpen[a.areaId] ? ' open' : '') + '"' + (canExp(a) ? ' data-act="areaExp" data-v="' + esc(a.areaId) + '"' : '') + '><div class="row"><div class="grow"><b>' + esc(a.areaName) + '</b>' + (a.inUse ? '<span class="badge use">使用中</span>' : '<span class="badge off">未使用</span>') + (a.mine ? '<span class="badge mine">担当</span>' : '') + (a.inUse && !a.canEdit ? '<span class="badge off">見るだけ</span>' : '') + '<div class="note">' +
      (a.inUse ? esc(a.assigneeName) : (a.lastDoneDate ? '前回完了 ' + esc(a.lastDoneDate) : '')) + '</div></div>' +
      saveBtn('saveTiles', a.areaId) + '<button class="btn primary small" data-act="pickArea" data-v="' + esc(a.areaId) + '">開く</button></div>' + (a.inUse ? progHtml(a) : '') + tileBar(a.areaId) + bldListHtml(a) + '</div>';
  }
  function onlyUseBox() { return '<span class="onlyuse" data-act="toggleOnly" style="display:inline-flex;align-items:center;gap:6px;margin:0 10px 0 0;cursor:pointer;white-space:nowrap;font-size:.9em"><input type="checkbox" style="pointer-events:none;width:18px;height:18px;margin:0"' + (S.onlyUse ? ' checked' : '') + '><span>使用中の区域のみ表示</span></span>'; }
  var CLOUD = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M7 18a4.5 4.5 0 0 1-.6-8.96A6 6 0 0 1 18 8.5a4 4 0 0 1-.5 9.5H17"/><path d="M12 11v9"/><path d="m9 17 3 3 3-3"/></svg>';
  var DOCI = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="display:block"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 11v6"/><path d="m9.5 14.5 2.5 2.5 2.5-2.5"/></svg>';
  var SPIN = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true" class="cspin" style="display:block"><path d="M12 3a9 9 0 1 0 9 9"/></svg>';
  function saveBtn(act, id) {
    var ka = areaById(id), j = S.tile && (S.tile[id] || (ka && ka.parentId && S.tile[ka.parentId]));
    if (j) return '<button class="btn small" disabled aria-label="地図を保存中" style="padding:6px 9px">' + SPIN + '</button>';
    var dls = (act === 'saveTiles' || act === 'saveTilesParent') && S.settings && S.settings.hasDownloads; // 区域カードの雲は、「オフラインで使う/PDF/画像」の三択
    if (tileDone()[id] && !dls) return ''; // 保存が終わったら、雲のマークは出さない
    if (dls) return '<button class="btn small" data-act="cloudPick" data-v="' + esc(id) + '" title="地図の保存・ダウンロード" aria-label="地図の保存・ダウンロード" style="padding:6px 9px">' + (tileDone()[id] ? DOCI : CLOUD) + '</button>'; // 端末への保存が終わったら、雲ではなく「書類+下向き矢印」のマークにする
    return '<button class="btn small" data-act="' + act + '" data-v="' + esc(id) + '" title="地図を端末に保存" aria-label="地図を端末に保存" style="padding:6px 9px">' + CLOUD + '</button>';
  }
  var TILE_KB = 15; // 地図1枚のおよその大きさ(KB)。端末からは正確な容量がわからないので、目安として出す
  function mbStr(n) { var m = n * TILE_KB / 1024; return m < 10 ? m.toFixed(1) : String(Math.round(m)); }
  function tileText(j) { var pc = j.total ? Math.round(j.n / j.total * 100) : 0; return j.total ? '地図を保存中… ' + j.n + ' / ' + j.total + '枚(' + pc + '%)・約' + mbStr(j.n) + ' / 約' + mbStr(j.total) + ' MB' : '地図の範囲を調べています…'; }
  function tileBar(id) { var j = S.tile && S.tile[id]; if (!j) return ''; var pc = j.total ? Math.round(j.n / j.total * 100) : 0; return '<div class="tprog" data-tk="' + esc(id) + '"><div class="pbar"><i style="width:' + pc + '%;background:var(--primary)"></i></div><div class="note">' + tileText(j) + '</div></div>'; }
  // 親区域の下の小さな区域: 許可された数/全体の数
  function parentRowHtml(p, open, extra) {
    return '<div class="card pcard' + (p.inUse ? ' inuse' : '') + '" data-act="' + (extra ? 'homeParent' : 'homeToggle') + '" data-v="' + esc(p.areaId) + '"><div class="row"><div class="grow"><div class="pname"><b>' + esc(p.areaName) + '</b>' + pctHtml(p) + '</div>' +
      (extra && p.inUse ? '<span class="badge use" style="margin:2px 0 0">使用中</span><span class="note">　' + esc(p.assigneeName) + '</span>' : '') + '</div>' +
      saveBtn('saveTilesParent', p.areaId) + '<button class="btn primary small" data-act="openParent" data-v="' + esc(p.areaId) + '">開く</button></div>' + (extra && !p.inUse ? '' : progHtml(p)) + tileBar(p.areaId) + '</div>';
  }
  function renderHome() {
    var mb0 = document.querySelector('#home .mbody'), sc0 = mb0 ? mb0.scrollTop : 0; renderHome0(); var mb1 = document.querySelector('#home .mbody'); if (mb1 && sc0) mb1.scrollTop = sc0;
  }
  function renderHome0() {
    if (!S.prog || Date.now() - (S.progAt || 0) > 20000) loadProg();
    if (!S.homeTab) S.homeTab = 'all';
    var el = $('#home'), cat = S.homeCat, tab = S.homeTab, title = (S.settings && S.settings.appTitle) || '佐渡住宅GAS';
    var gname = (S.user && S.user.groupName) || '', TABS = [['all', '会衆'], ['group', 'グループ'], ['user', '個人'], ['list', '区域一覧']];
    var mineOf = function (k) { return visibleAreas().filter(function (a) { return a.inUse && (a.kinds || []).indexOf(k) >= 0; }); };
    var hhm = S.progAt ? new Date(S.progAt) : null, ptime = hhm ? (hhm.getHours() < 10 ? '0' : '') + hhm.getHours() + ':' + (hhm.getMinutes() < 10 ? '0' : '') + hhm.getMinutes() + ' 時点・' : '';
    var h = '<div class="mhead"><button class="menu-back" data-act="menuHome">‹ メニュー</button><div class="t">' + (cfg('menuTitleEnabled', true) !== false ? esc(title) : '') + '</div>' + userInline() + '<button data-act="navClose" aria-label="閉じる">✕</button></div>' +
      '<div class="tabs fill">' + TABS.map(function (t) { return '<button class="tab' + (tab === t[0] ? ' on' : '') + '" data-act="homeTab" data-v="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div><div class="mbody">' + (tab ? progLegend() + '<div class="ptool"><span class="pnote"></span>' + (tab === 'list' ? onlyUseBox() : '') + '<button class="btn secondary small" data-act="progReload' + (S.progBusy ? '" disabled="disabled' : '') + '">' + (S.progBusy ? SPIN + '更新中…' : '更新') + '</button></div>' : '');
    if (S.areasLoading && !S.areas.length) {
      el._h = null; el.innerHTML = h + '<div class="loadbox"><div class="spin" id="homeSpin"></div><div class="note">読み込み中…</div></div></div>'; applyLogo($('#homeSpin')); return;
    }
    if (!tab) {
      h += '<div class="note" style="padding:14px 4px">上の「会衆」「グループ」「個人」「区域一覧」から選んでください。</div>';
      if (!S.areas.length) h += '<div class="note">区域のデータを読み込めていません。電波のあるところで、一度開いてください。</div>';
    } else if (tab !== 'list') {
      var kids = mineOf(tab);
      catPairs().forEach(function (c) {
        var inC = kids.filter(function (a) { return inCat(a, c[0]); }); if (!inC.length) return;
        var by = {}, loose = [];
        inC.forEach(function (k) { var p = k.parentId && areaById(k.parentId); if (p) (by[p.areaId] = by[p.areaId] || []).push(k); else loose.push(k); });
        h += '<div class="subhead">' + esc(c[1]) + '</div>';
        S.areas.filter(function (p) { return p.isParent && by[p.areaId]; }).forEach(function (p) {
          var open = !!(S.homeOpen && S.homeOpen[tab + p.areaId]);
          if (open) h += '<div class="pgroup' + (p.inUse ? ' inuse' : '') + '">' + parentRowHtml(p, open, false) + '<div class="pkids">' + by[p.areaId].map(function (k) { return areaCard(k); }).join('') + '</div></div>';
          else h += parentRowHtml(p, open, false);
        });
        loose.forEach(function (a) { h += areaCard(a); });
      });
      if (!kids.length) h += '<div class="note" style="padding:14px 4px">使用できる区域はありません。</div>';
    } else {
      cat = S.homeCat = cat && catNames().indexOf(cat) >= 0 ? cat : catPairs()[0][0];
      h += '<div class="tabs fill sub">' + catPairs().map(function (c) { return '<button class="tab' + (cat === c[0] ? ' on' : '') + '" data-act="homeCat" data-v="' + esc(c[0]) + '">' + esc(c[1]) + '</button>'; }).join('') + '</div>';
      var list = catAreas(cat), par = S.homeParent ? areaById(S.homeParent) : null; if (S.onlyUse) list = list.filter(function (a) { return a.inUse; });
      if (par) { list = list.filter(function (a) { return a.parentId === par.areaId; }); h += '<div class="pgroup"><div class="note"><button class="btn small" data-act="homeParentBack">‹ 大きな区域一覧へ</button>　<b>' + esc(par.areaName) + '</b>' + (par.inUse ? '<span class="badge use">使用中</span>' : '') + '</div><div class="pkids">'; }
      else if (parentsOf(cat).length) { h += parentListHtml(cat); setHomeHtml(el, h + '</div>'); bindHomeQ(); return; }
      else h += (isAdmin() ? '' : '<div class="note">あなた、またはあなたのグループが担当の区域です。</div>') + '<div style="height:8px"></div>';
      list.forEach(function (a) { h += areaCard(a, true); });
      if (par) h += '</div></div>';
      if (!list.length) h += '<div class="note" style="padding:12px 4px">担当の区域はありません。区域係に、担当の設定を確認してください。</div>';
    }
    setHomeHtml(el, h + '</div>');
  }
  // 中身が前と同じなら書き換えない(書き換えの最中にタッチすると、押したことが無効になるため)
  function setHomeHtml(el, html) { if (el._h === html && el.firstChild) return; el._h = html; el.innerHTML = html; }

  // ---------- メニュー(設定・ダウンロード) ----------
  function openMenu(tab) { SADO.menuTab = tab || 'prefs'; $('#home').classList.add('hidden'); $('#menu').classList.remove('hidden'); activeNav(tab === 'report' ? 'report' : 'settings'); renderMenu(); }
  var TILES = [['areas', '区域一覧', '区域と建物を選ぶ', '<path d="M12 21s-7-7.2-7-12a7 7 0 0 1 14 0c0 4.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>', ''], ['report', '報告', '気づいたことを送る', '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.4A8 8 0 1 1 21 12z"/><path d="M8.5 11h7M8.5 14h4"/>', ''], ['settings', '表示設定', '文字の大きさ・画面モード', '<path d="M4 7h10M18 7h2M4 17h4M12 17h8"/><circle cx="16" cy="7" r="2"/><circle cx="10" cy="17" r="2"/>', ''], ['editmenu', '編集', '建物や区域を編集', '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>', ''], ['admin', '管理', '管理者向けの画面', '<path d="M12 3 4 6v6c0 5 3.4 8.3 8 9 4.6-.7 8-4 8-9V6l-8-3z"/><path d="m9 12 2 2 4-4"/>', 'tile-admin']];
  function tilesHtml() {
    return '<div class="menu-home-grid">' + TILES.filter(function (x) { return (x[0] !== 'admin' || isAdmin()) && (x[0] !== 'editmenu' || canEditMode()); }).map(function (x) { return '<button type="button" class="menu-tile ' + x[4] + '" data-act="nav" data-v="' + x[0] + '"><span class="menu-tile-icon"><svg viewBox="0 0 24 24">' + x[3] + '</svg></span><span><span class="menu-tile-title">' + x[1] + '</span><br><span class="menu-tile-sub">' + x[2] + '</span></span></button>'; }).join('') + '</div>' +
      '<div class="card"><div class="row"><div class="grow"><b>' + esc(S.user ? S.user.displayName : '') + '</b><div class="note">' + esc(roleLabel()) + (S.user && S.user.groupName ? '・' + esc(S.user.groupName) : '') + '</div></div><button class="btn danger small" data-act="logout">ログアウト</button></div></div>';
  }
  function renderMenu() {
    var tabs = [];
    var ttl = (S.settings && S.settings.appTitle) || '佐渡住宅GAS';
    $('#menu').innerHTML = '<div class="mhead">' + (SADO.menuTab === 'home' ? '' : '<button class="menu-back" data-act="menuHome">‹ メニュー</button>') + '<div class="t">' + (cfg('menuTitleEnabled', true) !== false ? esc(ttl) : '') + '</div>' + userInline() + '<button data-act="navClose" aria-label="閉じる">✕</button></div>' +
      
      '<div class="mbody" id="menuBody"></div>';
    renderMenuBody();
  }
  function shareUrl() { return location.origin + location.pathname.replace(/index\.html$/, ''); }
  var qrState = 'none', qrWait = [];
  function loadQr(cb) {
    if (typeof qrcode === 'function') { cb(true); return; }
    qrWait.push(cb); if (qrState === 'loading') return; qrState = 'loading';
    var sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js';
    sc.onload = function () { qrState = 'done'; var w = qrWait; qrWait = []; w.forEach(function (f) { f(typeof qrcode === 'function'); }); };
    sc.onerror = function () { qrState = 'none'; var w = qrWait; qrWait = []; w.forEach(function (f) { f(false); }); };
    document.head.appendChild(sc);
  }
  function drawQr() {
    var box = $('#qrBox'); if (!box) return;
    if (S.qrImg) { box.innerHTML = '<img alt="アプリのQRコード" src="' + S.qrImg + '">'; return; }
    loadQr(function (ok) {
      box = $('#qrBox'); if (!box) return;
      if (!ok) { box.innerHTML = '<span class="note" style="padding:12px;text-align:center">QRコードを表示できませんでした。電波の良い場所で開き直してください。</span>'; return; }
      try {
        var q = qrcode(0, 'M'); q.addData(shareUrl()); q.make(); var n = q.getModuleCount(), cell = 8, m = 4, size = (n + m * 2) * cell, cv = document.createElement('canvas'); cv.width = cv.height = size;
        var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, size, size); cx.fillStyle = '#000';
        for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) if (q.isDark(r, c)) cx.fillRect((c + m) * cell, (r + m) * cell, cell, cell);
        S.qrImg = cv.toDataURL('image/png'); box.innerHTML = '<img alt="アプリのQRコード" src="' + S.qrImg + '">';
      } catch (e) { box.innerHTML = '<span class="note">QRコードを作れませんでした。</span>'; }
    });
  }
  function copyText(t) {
    var fb = function () { var i = $('#shareUrl'); try { i.focus(); i.select(); i.setSelectionRange(0, 9999); toast(document.execCommand('copy') ? 'URLをコピーしました。' : 'URLを長押ししてコピーしてください。'); } catch (e) { toast('URLを長押ししてコピーしてください。'); } };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(function () { toast('URLをコピーしました。'); }, fb); else fb();
  }
  // ---------- 報告(気づいたことを区域係へ。場所は「区分→区域→建物」の順に選ぶ) ----------
  var R = { cat: '', area: '', bld: '', place: '', text: '' };
  // 名前のない建物でも場所がわかるように、いちばん近い「名前のある建物」から見た向きと距離を文にする。例: 「○○薬局」の北西 約40m
  function placeOf(d, b) {
    if (!d || !b || b.lat == null || b.lat === '' || b.lng == null || b.lng === '') return ''; var best = null, bd = 400, k = Math.cos(b.lat * Math.PI / 180);
    d.buildings.forEach(function (x) { var n = String(x.buildingName == null ? '' : x.buildingName).trim(); if (!n || x.buildingId === b.buildingId || x.lat == null || x.lat === '') return; var e = (b.lng - x.lng) * k * 111320, u = (b.lat - x.lat) * 111320, m = Math.sqrt(e * e + u * u); if (m < bd) { bd = m; best = { n: n, e: e, u: u }; } });
    if (!best) return ''; if (bd < 8) return '「' + best.n + '」のすぐそば';
    return '「' + best.n + '」の' + ['東', '北東', '北', '北西', '西', '南西', '南', '南東'][(Math.round(Math.atan2(best.u, best.e) / (Math.PI / 4)) + 8) % 8] + ' 約' + (bd < 100 ? Math.max(5, Math.round(bd / 5) * 5) : Math.round(bd / 10) * 10) + 'm';
  }
  SADO.placeOf = placeOf;
  function repOp(o, d, b) { o.rid = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10); if (b && b.lat != null && b.lat !== '') { o.lat = Number(b.lat); o.lng = Number(b.lng); o.place = placeOf(d, b); } return o; }
  // 報告された建物を地図に出す: 区域を開き、建物を(詳細ウィンドウに隠れない所に)映して、赤い輪で囲む
  var repMk = null, repT = 0;
  function repMark(la, ln, px) {
    if (repMk) { try { map.removeLayer(repMk); } catch (e) {} } clearTimeout(repT); var z = Math.max(54, Math.min(220, px || 0));
    repMk = L.marker([la, ln], { interactive: false, keyboard: false, pane: map.getPane && map.getPane('sadoEdit') ? 'sadoEdit' : 'markerPane', icon: L.divIcon({ className: '', html: '<div class="repring"></div>', iconSize: [z, z], iconAnchor: [z / 2, z / 2] }) }).addTo(map); repMk._rep = true;
    repT = setTimeout(function () { try { map.removeLayer(repMk); } catch (e) {} repMk = null; }, 20000);
  }
  function lookAt(la, ln) { // 詳細ウィンドウや上の検索欄を除いた、見えている範囲の真ん中に映す
    map.setView([la, ln], Math.max(map.getZoom(), 19), { animate: false });
    try { var sh = $('#sheet'), m = map.getContainer().getBoundingClientRect(), vx = m.width / 2, vy = (70 + m.height) / 2; if (!sh.classList.contains('hidden')) { var s = sh.getBoundingClientRect(); if (s.width > m.width * 0.7) vy = Math.max(110, (70 + s.top - m.top) / 2); else if (s.left - m.left < m.width * 0.3) vx = (s.right - m.left + m.width) / 2; else vx = (s.left - m.left) / 2; } var q = map.containerPointToLatLng([m.width - vx, m.height - vy]); map.setView([q.lat, q.lng], map.getZoom(), { animate: false }); } catch (e) {}
  }
  function focusBld(areaId, b) { // 建物の詳細を開き、見えている範囲の真ん中に映して、丸で囲む(20秒)
    openBuilding(b.buildingId); lookAt(Number(b.lat), Number(b.lng)); var l = shapeMode() && bldLL(areaId, b), px = 0, c = [Number(b.lat), Number(b.lng)];
    if (l) try { var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; l.forEach(function (p) { p[0].forEach(function (q) { x0 = Math.min(x0, q[1]); x1 = Math.max(x1, q[1]); y0 = Math.min(y0, q[0]); y1 = Math.max(y1, q[0]); }); }); c = [(y0 + y1) / 2, (x0 + x1) / 2]; var u = map.latLngToContainerPoint([y0, x0]), v = map.latLngToContainerPoint([y1, x1]); px = Math.sqrt((u.x - v.x) * (u.x - v.x) + (u.y - v.y) * (u.y - v.y)) + 20; } catch (e) {}
    repMark(c[0], c[1], px);
  }
  // 検索から建物を開く。pid: 建物のID(一覧では先頭の10文字だけ)
  SADO.showBuilding = function (areaId, pid) {
    var a = areaById(areaId); if (!a) return Promise.resolve(false); closePanels();
    return selectArea(areaId).then(function () { if (!isCur(areaId) || !S.data[areaId]) return false; return new Promise(function (ok) { setTimeout(function () { // 区域の全体を映し終わってから、建物に寄る
      if (!isCur(areaId)) { ok(false); return; } freshBld(areaId, function (x) { return String(x.buildingId).indexOf(pid) === 0; }).then(function (f) { var b = f.b; if (!isCur(areaId)) { ok(false); return; }
        if (b && b.lat != null && b.lat !== '') focusBld(areaId, b); else { if (!b) NM.at = 0; toast(b ? 'この建物は、場所が登録されていません。' : f.sure ? GONE : UNSURE, 6000); if (b) openBuilding(b.buildingId); } ok(!!b); }); }, 300); }); });
  };
  SADO.showReport = function (r) {
    var a = areaById(r.areaId), bid = String(r.buildingId || ''), has = r.lat !== '' && r.lat != null && r.lng !== '' && r.lng != null; if (!a) { toast('この区域は、今はありません(削除されたか、非表示です)。', 4000); return Promise.resolve(false); }
    if (S.edit) { toast('編集モードを終了してから、もう一度押してください。', 4000); return Promise.resolve(false); }
    closePanels(); if (a.isParent) { selectParent(a.areaId); return Promise.resolve(true); }
    return selectArea(a.areaId).then(function () {
      if (!isCur(a.areaId)) return false; if (!bid && !has) return true;
      return new Promise(function (ok) { setTimeout(function () { // 区域の全体を映し終わってから、建物に寄る
        if (!isCur(a.areaId)) { ok(false); return; } (bid ? freshBld(a.areaId, function (x) { return x.buildingId === bid; }) : Promise.resolve({ b: null, sure: true })).then(function (f) { var b = f.b; if (!isCur(a.areaId)) { ok(false); return; }
        if (b && b.lat != null && b.lat !== '') {
          focusBld(a.areaId, b);
        } else if (has) { closeSheet(true); lookAt(Number(r.lat), Number(r.lng)); repMark(Number(r.lat), Number(r.lng)); if (bid) toast((f.sure ? GONE : UNSURE) + '報告したときの場所を示しています。', 6000); }
        else toast(f.sure ? GONE : UNSURE, 6000);
        ok(true); });
      }, 320); });
    });
  };
  function renderReport(el) {
    var nc = function (x, y) { return ((Number(x.sortOrder) || 0) - (Number(y.sortOrder) || 0)) || String(x.areaName == null ? '' : x.areaName).localeCompare(String(y.areaName), 'ja', { numeric: true }); };
    var areas = [], all = R.cat ? catAreas(R.cat) : [], ra = R.area && areaById(R.area), isPar = !!(ra && ra.isParent), d = R.area && !isPar && S.data[R.area], blds = [];
    if (R.cat) { // 親区域(全体)のすぐ下に、その子区域を番号順に並べる
      var used = {};
      S.areas.filter(function (a) { return a.isParent && inCat(a, R.cat); }).sort(nc).forEach(function (p) {
        var kids = all.filter(function (a) { return !a.isParent && a.parentId === p.areaId; }).sort(nc);
        if (!kids.length) return; areas.push({ areaId: p.areaId, areaName: p.areaName + '(全体)' }); used[p.areaId] = 1;
        kids.forEach(function (k) { areas.push({ areaId: k.areaId, areaName: '　' + k.areaName }); used[k.areaId] = 1; });
      });
      all.filter(function (a) { return !used[a.areaId] && !a.isParent; }).sort(nc).forEach(function (a) { areas.push({ areaId: a.areaId, areaName: a.areaName }); });
    }
    if (d) { // 名前のない建物・同じ名前の建物は、近くの目印を付けて見分けられるようにする
      var nmOf = function (b) { return String(b.buildingName == null ? '' : b.buildingName).trim(); }, same = {}; d.buildings.forEach(function (b) { var n = nmOf(b); same[n] = (same[n] || 0) + 1; });
      blds = d.buildings.map(function (b) { var n = nmOf(b), pl = !n || same[n] > 1 ? placeOf(d, b) : ''; return { buildingId: b.buildingId, n: n, buildingName: (n || '名前なし') + (pl ? '(' + pl + ')' : '') }; }).sort(function (x, y) { return (x.n ? 0 : 1) - (y.n ? 0 : 1) || x.buildingName.localeCompare(y.buildingName, 'ja', { numeric: true }); });
    }
    var sel = function (id, list, cur, blank, vk, lk) { return '<select id="' + id + '"><option value="">' + blank + '</option>' + list.map(function (x) { return '<option value="' + esc(x[vk]) + '"' + (x[vk] === cur ? ' selected' : '') + '>' + esc(x[lk] === 0 || x[lk] ? String(x[lk]) : '(名前なし)') + '</option>'; }).join('') + '</select>'; };
    el.innerHTML = '<div class="card"><h3>気づいたことを報告</h3><div class="note">建物や部屋で気づいたことを区域係に送れます。場所はわかる範囲でかまいません。</div>' +
      '<div class="subcard"><div class="fl">場所</div><div class="segrow">' + catPairs().map(function (c) { return '<button class="' + (R.cat === c[0] ? 'on' : '') + '" data-act="rpCat" data-v="' + esc(c[0]) + '">' + esc(c[1]) + '</button>'; }).join('') + '</div>' +
      (R.cat ? '<div class="fl">区域</div>' + sel('rpArea', areas, R.area, '未選択', 'areaId', 'areaName') + (R.area ? (isPar ? '<div class="note">建物を選ぶときは、子区域を選んでください。</div>' : '<div class="fl">建物</div>' + sel('rpBld', blds, R.bld, d ? '未選択' : '読み込み中…', 'buildingId', 'buildingName')) + '<div class="fl">部屋番号・場所</div><input id="rpPlace" placeholder="例: 101号室 / 1F廊下 / エントランス" value="' + esc(R.place) + '">' : '') : '<div class="note" style="margin-top:6px">まず、場所の区分を選んでください。</div>') + '</div>' +
      '<div class="subcard"><div class="fl">内容 <span class="req">必須</span></div><textarea id="rpText" rows="5" placeholder="例: 建物がなくなっていました。">' + esc(R.text) + '</textarea><div class="note" style="text-align:right" id="rpCnt">' + R.text.length + '文字</div></div>' +
      '<div class="row"><button class="btn secondary grow" data-act="rpClear">クリア</button><button class="btn primary grow" data-act="rpSend">報告を送信</button></div></div>';
  }
  function rpSend() {
    var tx = ($('#rpText') || {}).value || R.text; if (!tx.trim()) { toast('内容を入力してください。'); return; }
    var bd = R.area && S.data[R.area] && S.data[R.area].buildings.filter(function (x) { return x.buildingId === R.bld; })[0], pl = (($('#rpPlace') || {}).value || R.place || '').trim();
    enqueue(repOp({ type: 'report', areaId: R.area || '', buildingId: R.bld || '', roomName: (bd ? bd.buildingName : '') + (bd && pl ? ' ' : '') + pl, text: tx.trim(), label: '報告' }, S.data[R.area], bd));
    toast('報告を保存しました。電波があれば、すぐ送られます。'); R = { cat: '', area: '', bld: '', place: '', text: '' }; renderMenuBody();
  }
  function renderMenuBody() {
    var el = $('#menuBody'), t = SADO.menuTab; if (!el) return;
    if (t === 'home') {
      el.innerHTML = tilesHtml();
    } else if (t === 'report') {
      renderReport(el);
    } else if (t === 'prefs') {
      var p = getPrefs(), FS = ['小', '標準', '大', '特大', '超特大', '最大'], fv = String(p.font) === '1' ? '2' : String(p.font || '3'), seg = function (act, cur, list) { return '<div class="segrow">' + list.map(function (x) { return '<button class="' + (String(cur) === x[0] ? 'on' : '') + '" data-act="' + act + '" data-v="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>'; };
      el.innerHTML = '<div class="card"><h3>表示設定</h3>' +
        '<div class="setrow namerow"><div class="grow"><div class="tt">名前</div><div>' + esc(S.user ? S.user.displayName : '') + '<span class="note">' + esc(roleLabel()) + (S.user && S.user.groupName ? '・' + esc(S.user.groupName) : '') + '</span></div></div><button class="btn danger small" data-act="logout">ログアウト</button></div>' +
        '<div class="setrow"><div class="tt">表示サイズ<span class="cntb">' + FS[+fv - 2] + '</span></div><div class="fsr">' + [2, 3, 4, 5, 6, 7].map(function (n) { return '<button class="' + (fv === String(n) ? 'on' : '') + '" data-act="prefFont" data-v="' + n + '"><span style="font-size:' + (8 + n * 2) + 'px">あ</span></button>'; }).join('') + '</div></div>' +
        '<div class="setrow"><div class="tt">画面モード</div>' + seg('prefTheme', p.theme || 'auto', [['light', 'ライト'], ['dark', 'ダーク'], ['auto', '端末に<wbr>合わせる']]) + '</div>' +
        '<div class="setrow"><div class="tt">テーマ</div>' + seg('prefUi', p.ui === '3' ? '3' : '1', [['1', 'テーマ1'], ['3', 'テーマ3']]) + '</div>' +
        '<div class="setrow"><div class="tt">入力スタイル</div>' + seg('prefInput', inputTheme(), [['3', 'ボタン一覧'], ['2', 'ボタン'], ['1', 'プルダウン']]) + '</div>' +
        '<div class="setrow"><div class="tt">地図に表示する区域</div>' + seg('prefMine', p.onlyMine === '1' ? '1' : '0', [['0', 'すべての区域'], ['1', '担当の区域だけ']]) + '</div>' +
        '<div class="note" style="margin-top:6px">この設定は、アカウントごとに保存されます。最初は区域係が決めた設定になっています。</div>' +
        (arAllOk() ? '<div class="setrow"><div class="tt">選んでいない区域の建物</div>' + seg('prefBldAll', p.bldAll === '0' ? '0' : '1', [['1', '表示する'], ['0', '表示しない']]) + '<div class="note" style="margin-top:4px">地図を拡大したとき、選んでいない区域の建物も薄い形で出します。地図の動きが重い端末では「表示しない」にしてください。この設定だけは、端末ごとに保存されます。</div></div>' : '') + '</div>' +
        '<div class="card"><h3>利用ガイド</h3><div class="note">使い方と、困ったときの対処をまとめています。' + esc(roleName(S.user && S.user.role)) + 'に関係する項目だけが出ます。</div><div class="row" style="margin-top:8px"><button class="btn primary" data-act="helpOpen">利用ガイドを開く</button></div></div>' +
        '<div class="card"><h3>このアプリを共有</h3><div class="note">ほかの人のスマホのカメラでQRコードを読み取ると、このアプリが開きます。</div><div class="qrbox" id="qrBox"><span class="note">QRコードを準備中…</span></div><input id="shareUrl" readonly style="width:100%" value="' + esc(shareUrl()) + '"><div class="row" style="margin-top:8px"><button class="btn small" data-act="copyUrl">URLをコピー</button>' + (navigator.share ? '<button class="btn small" data-act="shareUrl">共有</button>' : '') + '</div></div>' +
        '<div class="card"><h3>パスワードの変更</h3><div class="note">変更すると、この端末以外でログインしている端末は、すべてログアウトします。</div><div class="row"><input id="pwOld" type="password" placeholder="今のパスワード"><input id="pwNew" type="password" placeholder="新しいパスワード(6文字以上)"><button class="btn small" data-act="changePw">変更</button></div></div>' +
        '<div class="card"><h3>端末の状態</h3><div class="note">未送信の記録: ' + S.pending + '件　/　' + (S.online ? 'オンライン' : 'オフライン') + '<br>画面 ' + APP_VER + '　/　GAS ' + esc((S.settings && S.settings.gasVersion) || '未確認') + '</div><div class="row" style="margin-top:6px"><button class="btn small" data-act="syncNow">今すぐ送信する</button><button class="btn small danger" data-act="clearCache">キャッシュを削除して更新</button></div></div>';
      setTimeout(drawQr, 350);
    }
  }
  // 利用ガイド(設定メニューのボタンから、別のウィンドウで出す)。中身は guide.js(管理メニューの利用ガイドと同じもの)。必要になったときに読み込む
  var guideP = null;
  function loadGuideJs() {
    if (SADO.guideHtml) return Promise.resolve(true);
    if (guideP) return guideP;
    guideP = new Promise(function (ok, ng) { var sc = document.createElement('script'); sc.src = 'guide.js?v=' + APP_VER; sc.onload = function () { ok(true); }; sc.onerror = function () { guideP = null; ng(new Error('利用ガイドを読み込めませんでした。電波のあるところで、もう一度開いてください。')); }; document.head.appendChild(sc); });
    return guideP;
  }
  SADO.loadGuideJs = loadGuideJs;
  document.addEventListener('input', function (ev) { var t = ev.target; if (t && t.id === 'gdQ' && t.closest('#helpWin') && SADO.guideFilter) SADO.guideFilter($('#helpWinBody'), t.value); }); // 利用ガイドの検索
  SADO.guideInfo = function () { return { role: S.user && S.user.role, inl: cfg('statusSaveMode', 'inline') !== 'manual', mode: cfg('mapProgressMode', 'simple'), house: houseMode(), rot: cfg('mapRotationEnabled', true) !== false }; };
  function drawHelp() {
    var b = $('#helpWinBody'); if (!b) return;
    b.innerHTML = '<div class="note">読み込み中…</div>';
    loadGuideJs().then(function () { b.innerHTML = SADO.guideHtml(SADO.guideInfo()); }, function (e) { b.innerHTML = '<div class="note">' + esc(e.message) + '</div>'; });
  }
  SADO.b64Blob = function (b64, mime) { return b64Blob(b64, mime); };
  function b64Blob(b64, mime) { var bin = atob(b64), n = bin.length, u = new Uint8Array(n); for (var i = 0; i < n; i++) u[i] = bin.charCodeAt(i); return new Blob([u], { type: mime }); }
  SADO.saveBlob = function (blob, name) {
    if (navigator.msSaveBlob) { navigator.msSaveBlob(blob, name); return; }
    var url = URL.createObjectURL(blob), a = document.createElement('a'); a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { document.body.removeChild(a); URL.revokeObjectURL(url); }, 4000);
  };

  // ---------- 地図タイルの事前保存(地理院タイルのみ) ----------
  function lonToX(lon, z) { return Math.floor((lon + 180) / 360 * Math.pow(2, z)); }
  function latToY(lat, z) { var r = lat * Math.PI / 180; return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, z)); }
  try { if (localStorage.getItem('sado-tiles-ver') !== '2') { localStorage.removeItem('sado-tiles-done'); localStorage.setItem('sado-tiles-ver', '2'); } } catch (e) {} // (以前の版で)地図の保存方法を変えたので、以前の「保存済み」の印を消す(保存し直してもらう)
  function tileDone() { try { return JSON.parse(localStorage.getItem('sado-tiles-done') || '{}'); } catch (e) { return {}; } }
  function tileMark(key) { var d = tileDone(); d[key] = Date.now(); try { localStorage.setItem('sado-tiles-done', JSON.stringify(d)); } catch (e) {} }
  var tileRT = null; function tileRender() { if (tileRT) return; tileRT = setTimeout(function () { tileRT = null; if ($('#home').classList.contains('hidden')) return;
      // 画面を作り直すと、スクロール中の指の動きが途切れるので、進み具合の数字と棒だけを書き換える
      var ok = true; Object.keys(S.tile || {}).forEach(function (k) { var j = S.tile[k], el = document.querySelector('#home .tprog[data-tk="' + k.replace(/"/g, '') + '"]'); if (!el) { ok = false; return; } var pc = j.total ? Math.round(j.n / j.total * 100) : 0; el.querySelector('i').style.width = pc + '%'; el.querySelector('.note').textContent = tileText(j); });
      if (!ok) renderHome(); }, 250); }
  function saveTiles(areaIds, big, key) {
    key = key || areaIds[0]; S.tile = S.tile || {};
    if (S.tile[key]) return;
    if (!hasCaches()) { toast('この端末では地図の保存ができません。'); return; }
    if (!S.online) { toast('電波のあるところで実行してください。'); return; }
    if (!areaIds.length) { toast('保存できる区域がありません。'); return; }
    var cap = big ? 2500 : 700;
    S.tile[key] = { n: 0, total: 0 }; tileRender(); if (!$('#home').classList.contains('hidden')) renderHome();
    Promise.all(areaIds.map(function (id) { return loadAreaData(id); })).then(function () {
      var pts = [];
      areaIds.forEach(function (areaId) {
        var d = S.data[areaId]; if (!d) return;
        d.buildings.forEach(function (b) { if (b.lat != null) pts.push([b.lat, b.lng]); });
        var g = S.geo[areaId]; if (g && g.features) g.features.forEach(function (f) { geomToLatLngs(f.geometry).forEach(function (r) { (Array.isArray(r[0][0]) ? r[0] : r).forEach(function (p) { pts.push(p); }); }); });
      });
      if (!pts.length) throw new Error('位置のわかる建物がありません。');
      var la = pts.map(function (p) { return p[0]; }), lo = pts.map(function (p) { return p[1]; }), pad = 0.0015;
      var s = Math.min.apply(null, la) - pad, n = Math.max.apply(null, la) + pad, w = Math.min.apply(null, lo) - pad, e = Math.max.apply(null, lo) + pad, urls = [], z, seen = {};
      for (z = 14; z <= 18; z++) {
        var x0 = lonToX(w, z), x1 = lonToX(e, z), y0 = latToY(n, z), y1 = latToY(s, z), cnt = (x1 - x0 + 1) * (y1 - y0 + 1);
        if (urls.length + cnt > cap) break;
        for (var x = x0; x <= x1; x++) for (var y = y0; y <= y1; y++) urls.push('https://cyberjapandata.gsi.go.jp/xyz/pale/' + z + '/' + x + '/' + y + '.png');
      }
      S.tile[key].total = urls.length; renderHome();
      return caches.open('tiles-v2').then(function (cache) {
        var i = 0, ok = 0;
        function next() { if (i >= urls.length) return Promise.resolve(); var u = urls[i++]; return fetch(u, { mode: 'cors' }).then(function (r) { if (r.status === 404) return; /* 海の上などで、もともと地図の画像がない場所。取れなかったことにしない(海沿いの区域が、いつまでも「残りを保存できます」になっていた) */ if (!r.ok) throw new Error('x'); return cache.put(u, r); }).then(function () { ok++; }, function () {}).then(function () { S.tile[key].n++; tileRender(); }).then(next); }
        return Promise.all([next(), next(), next(), next()]).then(function () { if (ok >= urls.length * 0.95) { tileMark(key); areaIds.forEach(tileMark); toast('地図を保存しました。圏外でも見られます。', 3500); } else toast('地図を ' + ok + '/' + urls.length + ' 枚保存しました。もう一度押すと、残りを保存できます。', 5000); });
      });
    }).then(function () { delete S.tile[key]; renderHome(); }, function (e) { delete S.tile[key]; renderHome(); toast(e.message, 5000); });
  }

  // ---------- クリック操作の集約 ----------
  function onClick(ev) {
    var t = ev.target; while (t && t !== document && !(t.getAttribute && t.getAttribute('data-act'))) t = t.parentNode;
    if (!t || t === document) return;
    var act = t.getAttribute('data-act'), v = t.getAttribute('data-v');
    switch (act) {
      case 'login': doLogin(); break;
      case 'logout': logout(); break;
      case 'nav':
        var wasAdmin = !$('#admin').classList.contains('hidden'), curOn = document.querySelector('#nav button.on');
        if (wasAdmin) refreshBootstrap(); // 管理画面で変えたこと(使用開始など)を、区域メニューにすぐ反映する
        if (v !== 'map' && S.sheetBid && !draftCount()) closeSheet(true); // 建物の詳細が開いていたら、メニューを開く前に閉じる(うしろに残らないように)
        $('#admin').classList.add('hidden'); // 管理画面が開いていたら閉じてから、選んだ画面へ移る
        if (document.documentElement.getAttribute('data-ui') !== '3' && v !== 'map' && curOn && curOn.getAttribute('data-v') === v && !(v === 'admin' && !wasAdmin)) { closePanels(); break; } // 開いているタブをもう一度押すと閉じる(旧GASと同じ)
        if (v === 'map') closePanels(); else if (v === 'areas') goHome(); else if (v === 'settings') openMenu('prefs'); else if (v === 'report') openMenu('report');
        else if (v === 'admin' || v === 'editmenu') { var navGo = function () { if (!SADO.openAdmin) return; closePanels(); activeNav(v); SADO.openAdmin(v === 'admin' ? 'admin' : 'edit'); }; if (SADO.openAdmin) navGo(); else if (canEditMode()) { toast('読み込み中…', 1500); loadStaff().then(function (ok) { if (ok) navGo(); else toast('読み込めませんでした。電波のあるところで、もう一度押してください。', 4000); }); } }
        break;
      case 'navClose': closePanels(); break;
      case 'menuHome': $('#admin').classList.add('hidden'); closeSheet(true); $('#home').classList.add('hidden'); openMenu('home'); break;
      case 'searchToggle': document.body.classList.toggle('search-open'); if (document.body.classList.contains('search-open')) { nmLoad(); var hq = $('#hdrQ'); if (hq) hq.focus(); } break;
      case 'menuTab': SADO.menuTab = v; renderMenu(); break;
      case 'homeCat': S.homeCat = v; S.homeParent = null; S.homeQ = ''; renderHome(); break;
      case 'homeBack': S.homeCat = null; S.homeParent = null; renderHome(); break;
      case 'homeTab': S.homeTab = v; S.homeCat = null; S.homeParent = null; renderHome(); break;
      case 'homeToggle': { var hk = (S.homeTab || 'all') + v, hw = !(S.homeOpen && S.homeOpen[hk]); S.homeOpen = {}; S.areaOpen = {}; if (hw) S.homeOpen[hk] = true; renderHome(); break; } // 開けておくのは1つだけ
      case 'openParent': selectParent(v); break;
      case 'syncNow':
        if (!S.online) { toast('今はオフラインです。' + (S.pending ? '未送信の ' + S.pending + ' 件は端末に残っていて、電波がつながると自動で送信されます。' : '電波のあるところで、もう一度押してください。'), 4500); break; }
        if (!S.token) { toast('ログインしてください。'); break; }
        if (S.syncBusy) break; S.syncBusy = true; toast('同期しています…', 6000);
        var sdone = function (m) { S.syncBusy = false; countPending(); toast(m, 3000); };
        flush().then(function () { return refreshBootstrap(); }).then(function () { return S.cur ? loadAreaData(S.cur, true).then(function () { if (SADO.drawBuildings) SADO.drawBuildings(); }, function () {}) : null; }).then(function () { sdone(S.pending ? 'まだ ' + S.pending + ' 件が送れていません。' : '同期しました。'); }, function (e) { sdone('同期できませんでした: ' + ((e && e.message) || '')); });
        break;
      case 'progReload': if (S.progBusy) break; S.progAt = 0; S.progBusy = true; renderHome(); var t0 = Date.now(), fin = function () { setTimeout(function () { S.progBusy = false; renderHome(); toast(S.online ? '最新にしました。' : '電波がないため、更新できません。'); }, Math.max(0, 600 - (Date.now() - t0))); }; Promise.all([refreshBootstrap(), loadProg(true)]).then(fin, fin); break; // 区域の一覧も、いっしょに最新にする
      case 'toggleOnly': S.onlyUse = !S.onlyUse; renderHome(); break;
      case 'homeParent': { var pk = 'list' + v, pw = !(S.homeOpen && S.homeOpen[pk]); S.homeOpen = {}; S.areaOpen = {}; if (pw) S.homeOpen[pk] = true; renderHome(); break; }
      case 'homeParentBack': S.homeParent = null; renderHome(); break;
      case 'pickArea': selectArea(v); break;
      case 'locate': if (t.id !== 'locBtn') locate(); break; // 右上の◎はコンパス部品が処理する(二重に動かさない)
      case 'frameSw': { var pk = 'frc_' + v; setPref(pk, getPrefs()[pk] === '0' ? '1' : '0'); renderFrameSw(); drawFrames(); break; }
      case 'handOpen': handOpen(); break;
      case 'handDone': handDone(); break;
      case 'handColor': H.color = v; H.eraser = false; handBar(); break; // 色を選んでも窓は閉じない(下の濃さも続けて変えられる。地図に書き始めるか、色のボタンをもう一度押すと閉じる)
      case 'handWidth': H.width = Number(v) || 6; H.eraser = false; H.pop = ''; handBar(); break;
      case 'handPop': H.pop = H.pop === v ? '' : v; handBar(); break;
      case 'handEraser': H.eraser = !H.eraser; H.pop = ''; handBar(); break;
      case 'handUndo': handUndo(); break;
      case 'clearArea': if (S.edit && SADO.editBeforeClear && !SADO.editBeforeClear()) break; goBack(); break;
      case 'closeSheet': closeSheet(); break;
      case 'setStatus': setStatusUi(t.getAttribute('data-room'), v); break;
      case 'saveDraft': saveDraft(); break;
      case 'route': routeToBuilding(); break;
      case 'sheetRefresh': sheetRefresh(false); break;
      case 'setMark': var r = roomById(t.getAttribute('data-room')); patchRoom(t.getAttribute('data-room'), { mark: r && r.mark === v ? '' : v }); break;
      case 'report':
        var text = window.prompt('区域係への報告(内容)を入力してください'); if (text && text.trim()) { var bn = S.data[S.cur].buildings.filter(function (x) { return x.buildingId === S.sheetBid; })[0]; enqueue(repOp({ type: 'report', areaId: (bn && bn.areaId) || S.cur, buildingId: S.sheetBid, roomName: bn ? bn.buildingName : '', text: text.trim(), label: '報告' }, S.data[S.cur], bn)); toast('報告を保存しました。'); }
        break;
      case 'prefFont': setPref('font', v); renderMenuBody(); if (S.cur && SADO.drawBuildings) SADO.drawBuildings(); break;
      case 'prefBldAll': setPref('bldAll', v); renderMenuBody(); arReset(); break;
      case 'prefMine': setPref('onlyMine', v); renderMenuBody(); if (SADO.drawFrames) SADO.drawFrames(); break;
      case 'prefHouse': setPref('houseTap', v); renderMenuBody(); if (S.cur && SADO.drawBuildings) SADO.drawBuildings(); break;
      case 'rpCat': R.cat = v; R.area = ''; R.bld = ''; renderMenuBody(); break;
      case 'rpClear': R = { cat: '', area: '', bld: '', place: '', text: '' }; renderMenuBody(); break;
      case 'rpSend': rpSend(); break;
      case 'clearCache': clearCache(); break;
      case 'prefUi': setPref('ui', v); renderMenuBody(); break;
      case 'prefTheme': setPref('theme', v); renderMenuBody(); break;
      case 'hdrMore': NM.all = true; hdrSearch(); break;
      case 'hdrBld': var hb = t.getAttribute('data-b'); $('#hdrQ').value = ''; $('#hdrQ').blur(); hdrSearch(); SADO.showBuilding(v, hb); break;
      case 'hdrPick': $('#hdrQ').value = ''; hdrSearch(); var pk = areaById(v); if (pk && pk.isParent) selectParent(v); else selectArea(v); break;
      case 'layerToggle': openLayerPicker(); break;
      case 'layerPick': S.tileOverride = v; var lmd = document.getElementById('modal'); if (lmd) lmd.parentNode.removeChild(lmd); var tdn = tileDef(v); if (tileLayer && tileLayer.setUrl) { setTile(tdn); } break;
      case 'areaExp': { var ea = areaById(v); if (!ea || !canExp(ea)) break; var aw = !(S.areaOpen && S.areaOpen[v]); S.areaOpen = {}; S.homeOpen = {}; if (aw) S.areaOpen[v] = true; renderHome(); if (S.areaOpen[v] && !S.data[v]) { loadAreaData(v, true).then(function () { renderHome(); }, function (e) { toast(e.message, 4000); S.areaOpen[v] = false; renderHome(); }); } break; }
      case 'pickBuilding': selectArea(t.getAttribute('data-a'), v); break;
      case 'helpOpen': $('#helpWin').classList.remove('hidden'); drawHelp(); break;
      case 'helpClose': $('#helpWin').classList.add('hidden'); break;
      case 'prefInput': setPref('input', v); applySettings(); renderSheet(); renderMenuBody(); break;
      case 'copyUrl': copyText(shareUrl()); break;
      case 'shareUrl': try { navigator.share({ title: (S.settings && S.settings.appTitle) || document.title, url: shareUrl() }); } catch (e) { copyText(shareUrl()); } break;
      case 'changePw': api('changeMyPassword', { oldPassword: $('#pwOld').value, newPassword: $('#pwNew').value }).then(function (r) { toast('パスワードを変更しました。' + (r && r.out ? 'ほかの端末は、ログアウトしました。' : ''), 4000); $('#pwOld').value = ''; $('#pwNew').value = ''; }, function (e) { toast(e.message); }); break;
      case 'saveTiles': saveTiles([v]); break;
      case 'saveTilesParent': saveTiles(visibleAreas().filter(function (a) { return a.parentId === v; }).map(function (a) { return a.areaId; }), true, v); break;
      case 'cloudPick': (function () {
        var m = document.getElementById('modal'); if (m) m.parentNode.removeChild(m);
        var ca = S.areas.filter(function (x) { return x.areaId === v; })[0] || {}, nm = ca.areaName || '', isPar = !!ca.isParent, done = tileDone()[v], noDl = isAptName(catName(ca)); // アパートの仲間(建物の一覧を開く区分)には、印刷用のPDF・画像がない
        m = document.createElement('div'); m.id = 'modal';
        m.innerHTML = '<div class="mb"><h3>' + esc(nm) + '</h3><div class="cloudopts">' +
          '<button class="btn primary" data-act="' + (isPar ? 'saveTilesParent' : 'saveTiles') + '" data-v="' + esc(v) + '">オフラインでも使用' + (done ? '(保存済み・更新)' : '') + '</button>' +
          (noDl ? '' : '<button class="btn primary" data-act="dlFile" data-v="' + esc(v) + '" data-t="pdf">PDFをダウンロード</button>' +
          '<button class="btn primary" data-act="dlFile" data-v="' + esc(v) + '" data-t="png">画像をダウンロード</button>') +
          '<button class="btn" id="dlNo">キャンセル</button></div>' + (noDl ? '' : '<div class="note">PDF・画像のダウンロードは、電波が必要です。</div>') + '</div>';
        document.body.appendChild(m);
        var cl = function () { if (m.parentNode) m.parentNode.removeChild(m); };
        m.querySelector('#dlNo').onclick = cl; m.addEventListener('click', function (e) { var t2 = e.target; if (t2 === m || (t2.getAttribute && /^(saveTiles|saveTilesParent|dlFile)$/.test(t2.getAttribute('data-act') || ''))) setTimeout(cl, 0); });
      })(); break;
      case 'dlPick': (function () {
        var m = document.getElementById('modal'); if (m) m.parentNode.removeChild(m);
        var nm = (S.areas.filter(function (x) { return x.areaId === v; })[0] || {}).areaName || '';
        m = document.createElement('div'); m.id = 'modal';
        m.innerHTML = '<div class="mb"><h3>印刷用の地図</h3><div class="note">「' + esc(nm) + '」をダウンロードします。形式を選んでください(電波が必要です)。</div><div class="fxact"><button class="btn" id="dlNo">キャンセル</button><button class="btn primary" data-act="dlFile" data-v="' + esc(v) + '" data-t="pdf">PDF</button><button class="btn primary" data-act="dlFile" data-v="' + esc(v) + '" data-t="png">PNG</button></div></div>';
        document.body.appendChild(m);
        var cl = function () { if (m.parentNode) m.parentNode.removeChild(m); };
        m.querySelector('#dlNo').onclick = cl; m.addEventListener('click', function (e) { if (e.target === m || e.target.getAttribute('data-act') === 'dlFile') setTimeout(cl, 0); });
      })(); break;
      case 'dlFile':
        toast('ダウンロード中…', 2000);
        api('downloadAreaFile', { areaId: v, fileType: t.getAttribute('data-t') }).then(function (r) { SADO.saveBlob(b64Blob(r.base64, r.mime), r.name); }, function (e) { toast(e.message, 5000); });
        break;
      default: if (!SADO.onEditClick && canEditMode() && /^(ad|ed):/.test(act)) { loadStaff().then(function (ok) { if (ok && SADO.onAdminClick) { SADO.onAdminClick(act, t, v); SADO.onEditClick(act, t, v); } }); break; } // 管理・編集のコードがまだ届いていなければ、読み込んでから実行する
        if (SADO.onAdminClick) SADO.onAdminClick(act, t, v); if (SADO.onEditClick) SADO.onEditClick(act, t, v);
    }
  }
  // メモと建物名は、入力欄から離れたときに保存する
  document.addEventListener('change', function (ev) {
    var t = ev.target;
    if (t.classList && t.classList.contains('memo')) patchRoom(t.getAttribute('data-room'), { memo: t.value });
    else if (t.classList && t.classList.contains('rstatus')) setStatusUi(t.getAttribute('data-room'), t.value);
    else if (t.classList && t.classList.contains('rmark')) patchRoom(t.getAttribute('data-room'), { mark: t.value });
    else if (t.id === 'rpArea') { R.area = t.value; R.bld = ''; renderMenuBody(); var ra0 = R.area && areaById(R.area); if (R.area && !(ra0 && ra0.isParent) && !S.data[R.area]) loadAreaData(R.area).then(function () { if (R.area === t.value) renderMenuBody(); }, function () {}); }
    else if (t.id === 'rpBld') R.bld = t.value;
    else if (t.id === 'rpPlace') R.place = t.value;
    else if (t.id === 'rpText') R.text = t.value;
    else if (t.classList && (t.classList.contains('rnm') || t.classList.contains('rfl'))) { if (SADO.editRoom) SADO.editRoom(t.getAttribute('data-room'), t.classList.contains('rnm') ? { roomName: t.value.trim() } : { floor: t.value.trim() }); }
    else if (t.id === 'bName') { if (t.value.trim()) patchBuilding(S.sheetBid, { buildingName: t.value.trim() }); }
    else if (t.id === 'bMemo') patchBuilding(S.sheetBid, { buildingMemo: t.value });
  });
  document.addEventListener('input', function (ev) { if (ev.target.id === 'handOp') { H.op = Math.max(0.1, Math.min(1, (Number(ev.target.value) || 70) / 100)); var ov = $('#handOpV'), hc = $('#handCBtn .hcur'); if (ov) ov.textContent = Math.round(H.op * 100) + '%'; if (hc) hc.style.background = handRgba(H.color, H.op); return; } // 手書きメモの線の濃さ(窓は作り直さない。つまみを動かしている途中で切れないように)
    if (ev.target.id === 'hdrQ') { nmLoad(); hdrSearch(); } else if (ev.target.id === 'rpText') { R.text = ev.target.value; var c = $('#rpCnt'); if (c) c.textContent = R.text.length + '文字'; } });
  document.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && ev.target && (ev.target.id === 'loginPw' || ev.target.id === 'loginId')) doLogin(); });

  SADO.goHome = goHome; SADO.selectArea = selectArea; SADO.openBuilding = openBuilding; SADO.refreshBootstrap = refreshBootstrap; SADO.renderMenu = renderMenu;
  SADO.toast = toast; SADO.openMenu = openMenu;
  SADO.fitArea = fitArea; SADO.closePanels = closePanels; SADO.updateTitle = updateTitle; SADO.selectArea = selectArea; SADO.roomsOf = roomsOf; SADO.canEditMode = canEditMode; SADO.isMaint = isMaint; SADO.S = S; SADO.api = api; SADO.drawFrames = drawFrames; SADO.refreshBootstrap = refreshBootstrap; SADO.drawBuildings = drawBuildings; SADO.renderSheet = renderSheet; SADO.closeSheet = function () { closeSheet(true); }; SADO.areaById = areaById;
  // 一括クリアなどで、サーバーの記録がまとめて変わったとき: 端末に覚えていた区域のデータを捨て、開いている区域は読み直す(古い訪問状況を見せない)
  SADO.forgetAreas = function () {
    S.freshAfter = Date.now();
    var keep = {}; if (S.cur) keep[S.cur] = 1; (S.kids || []).forEach(function (k) { keep[k] = 1; });
    Object.keys(S.data).forEach(function (k) { if (!keep[k]) delete S.data[k]; });
    var p = idb.clear('area'); try { return Promise.resolve(p).then(function () { return SADO.reloadCur(); }, function () {})['catch'](function () {}); } catch (e) { return Promise.resolve(); }
  };
  // 次に区域を開くとき、端末の古い記録を見せないために、覚えていたデータを(開いていない区域ぶんも)捨てておく。bgRefreshの結果が戻るまで古い表示が残るのを防ぐ

  SADO.getMap = function () { return map; };
  // 区域を読み直して地図を描き直す。lite(自動更新)のときは、何も変わっていなければ描き直さない。大きな区域は selectParent の中で描くので、二重に描かない
  SADO.reloadCur = function (lite) {
    if (!S.cur) return Promise.resolve(); var r0 = dataRev;
    if (lite) { var pr = SADO.reloadCur0(lite); return pr.then(function (v) { if (dataRev !== r0) S.lastChangeAt = Date.now(); return v; }); } // 変化があったあとは、しばらく間隔を延ばさない
    return SADO.reloadCur0(lite);
  };
  SADO.reloadCur0 = function (lite) {
    if (!S.cur) return Promise.resolve(); var r0 = dataRev;
    if (S.merged && lite) { // 大きな区域の自動更新: 小さな区域をまとめて1回の通信で確かめる(小さな区域を選んでいるときも、となりの区域の建物を出しているので、すべて確かめる)
      var pid = S.cur, ids = (S.kids || []).slice();
      return loadMany(ids).then(function () { if (dataRev === r0 || S.cur !== pid || !S.merged) return; mergeKids(pid, true); renderSheet(); });
    }
    if (S.merged) return selectParent(S.cur, true, lite).then(function () { if (lite && dataRev === r0) return; renderSheet(); });
    return loadAreaData(S.cur, true, lite).then(function () { if (lite && dataRev === r0) return; drawBuildings(false); renderSheet(); });
  };
  // いくつかの区域を、1回の通信でまとめて読み直す。手元と同じ区域は中身を受け取らない
  function loadMany(ids) { // 区域ごとのエラー { 区域ID: 文 } を返す
    ids = ids.filter(function (id) { return !!id; }); if (!ids.length) return Promise.resolve({});
    if (ids.length > 40) return loadMany(ids.slice(0, 40)).then(function (e1) { return loadMany(ids.slice(40)).then(function (e2) { for (var k in e2) e1[k] = e2[k]; return e1; }); }); // サーバーは1回40区域まで
    return api('getAreaDataMany', { items: ids.map(function (id) { return askItem(id); }) }, true).then(function (r) {
      if (r) warmSoon(r.warm, 1); var jobs = [], errs = {};
      ids.forEach(function (id) {
        var d = r && r.results && r.results[id]; if (d && d.error) errs[id] = d.error; if (!d || d.error) return;
        if (d.same) { if (S.data[id]) S.data[id]._loaded = Date.now(); takeShapes(id, d); return; }
        takeShapes(id, d); d._loaded = Date.now(); S.data[id] = d; dataRev++; idb.set('area', id, d); jobs.push(applyQueue(id));
      });
      return Promise.all(jobs).then(function () { return errs; });
    });
  }
  SADO.fmtLocal = fmtLocal;
  boot();
})();
