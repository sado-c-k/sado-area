// 画面の動作確認(本物のブラウザ Chromium で動かす。地図の部品 Leaflet は簡易スタブ)
var assert = require('assert'), start = require('./server'), pw = require('playwright');
(async function () {
  var S = await start(8765), env = S.env, browser = await pw.chromium.launch(), ok = 0, errors = [];
  function T(name) { ok++; console.log('  OK  ' + name); }
  function call(b) { var r = env.call(b); assert(r.ok, b.action + ': ' + r.error); return r.data; }
  var AT = call({ action: 'login', loginId: 'admin', password: 'secret1' }).token;
  function adm(action, extra) { var b = { action: action, token: AT }; for (var k in (extra || {})) b[k] = extra[k]; return call(b); }
  async function untilCalls(name, n) { var t0 = Date.now(); while (calls(name) < n) { if (Date.now() - t0 > 8000) throw new Error(name + ' が届きません'); await new Promise(function (r) { setTimeout(r, 60); }); } }
  function calls(name) { return env.log.filter(function (x) { return x[0] === name; }).length; }
  function hook(page, label) { page.on('pageerror', function (e) { errors.push(label + ' pageerror: ' + e.message); }); page.on('console', function (m) { if (m.type() === 'error' && !/Failed to load resource|net::ERR/.test(m.text())) errors.push(label + ' console: ' + m.text()); }); }
  async function login(pg, id, pass) { await pg.goto(S.url); await pg.waitForSelector('#loginId'); await pg.fill('#loginId', id); await pg.fill('#loginPw', pass); await pg.click('[data-act=login]'); await pg.waitForFunction(function () { return window.SADO && SADO.S && SADO.S.user && SADO.getMap && SADO.getMap(); }); }
  async function toMap(pg) { await pg.evaluate(function () { ['#home', '#menu', '#admin'].forEach(function (q) { var e = document.querySelector(q); if (e) e.classList.add('hidden'); }); }); }
  // 地図の上で、ペン・指・マウスの操作をまねる(画面の座標 x,y の並びをなぞる)
  async function stroke(pg, type, pts, id) {
    await pg.evaluate(function (a) {
      var mp = document.getElementById('map'), r = mp.getBoundingClientRect(), t = document.elementFromPoint(r.left + a.pts[0][0], r.top + a.pts[0][1]) || mp;
      function ev(kind, p, tgt) { var e = new PointerEvent(kind, { pointerType: a.type, pointerId: a.id, isPrimary: true, clientX: r.left + p[0], clientY: r.top + p[1], bubbles: true, cancelable: true, buttons: kind === 'pointerup' ? 0 : 1 }); (tgt || t).dispatchEvent(e); }
      ev('pointerdown', a.pts[0]); a.pts.slice(1).forEach(function (p) { ev('pointermove', p, window); }); ev('pointerup', a.pts[a.pts.length - 1], window);
    }, { type: type, pts: pts, id: id || 7 });
  }
  function handLines(pg) { return pg.evaluate(function () { return window.__layers.filter(function (l) { return l.kind === 'line' && l.style && l.style.className === 'hand-line'; }).map(function (l) { return { c: l.style.color, w: l.style.weight, o: l.style.opacity, n: l.ll.length, inter: l.style.interactive }; }); }); }
  try {
    // ---- 準備: アカウント・区域(親区域と子区域)・建物 ----
    adm('saveSettings', { values: { autoRefreshIntervalSec: '3600' } }); // テスト中は、時間で動く自動更新を止めておく(_autoTick で直接動かす)
    adm('addUser', { loginId: 'worker1', password: 'pass1234', displayName: '奉仕者1', groupId: 'G1', role: 'editor' });
    adm('addUser', { loginId: 'worker2', password: 'pass1234', displayName: '奉仕者2', groupId: 'G2', role: 'editor' });
    adm('startAreaUse', { areaId: 'A-1', assigneeType: 'group', assigneeId: 'G1', startDate: '2026-12-01' }); adm('setAssignments', { areaId: 'A-1', targets: [{ type: 'group', id: 'G1' }] });
    var pid = adm('addArea', { areaName: '050 テスト親', asParent: true, category: '国仲' }).areaId;
    var k1 = adm('addArea', { areaName: '050-1', parentId: pid }).areaId, k2 = adm('addArea', { areaName: '050-2', parentId: pid }).areaId;
    adm('createBuilding', { areaId: k1, buildingName: '子1の家', lat: 38.09, lng: 138.45, rooms: ['101'] });
    adm('createBuilding', { areaId: k1, buildingName: '子1の家2', lat: 38.0902, lng: 138.4503, rooms: ['101'] });
    adm('createBuilding', { areaId: k2, buildingName: '子2の家', lat: 38.095, lng: 138.455, rooms: ['101'] });

    var ctx = await browser.newContext({ viewport: { width: 390, height: 780 } }), page = await ctx.newPage(); hook(page, 'w1');
    await login(page, 'worker1', 'pass1234'); await toMap(page);
    assert.equal(await page.locator('#penBtn').isVisible(), false); T('区域を開く前は、ペンのボタンは出ない');
    await page.evaluate(function () { return SADO.selectArea('A-1'); }); await page.waitForFunction(function () { return SADO.S.cur === 'A-1'; }); await toMap(page);
    assert.equal(await page.locator('#penBtn').isVisible(), true); T('親区域のない区域(A-1)を開くと、ペンのボタンが出る');
    await page.evaluate(function (p) { return SADO.selectParent(p); }, pid); await page.waitForFunction(function () { return SADO.S.merged; }); await toMap(page);
    assert.equal(await page.locator('#penBtn').isVisible(), false); T('親区域を選んだだけ(子区域を選ぶ前)は、ペンのボタンは出ない');
    await page.evaluate(function (k) { SADO.selectKid(k); }, k1);
    assert.equal(await page.locator('#penBtn').isVisible(), true); T('子区域を選ぶと、ペンのボタンが出る');

    // ---- 書く ----
    var penBox = await page.evaluate(function () { var r = document.getElementById('penBtn').getBoundingClientRect(); return { b: r.bottom, l: r.left }; });
    await page.click('#penBtn'); await page.waitForSelector('#handBar.open'); await page.waitForTimeout(400);
    var barBox = await page.evaluate(function () { var r = document.getElementById('handBar').getBoundingClientRect(); return { b: r.bottom, l: r.left, t: r.top, w: r.width, h: r.height }; });
    assert(Math.abs(barBox.b - penBox.b) < 2 && Math.abs(barBox.l - penBox.l) < 2 && barBox.w < 60 && barBox.h > 250, JSON.stringify([penBox, barBox]));
    assert.deepEqual(await page.evaluate(function () { return Array.from(document.querySelectorAll('#handBar .hi')).map(function (b) { var r = b.getBoundingClientRect(); return [b.getAttribute('aria-label'), Math.round(r.top)]; }).sort(function (a, b) { return b[1] - a[1]; }).map(function (x) { return x[0]; }); }), ['手書きメモを終える', '色', '太さ', '消しゴム', '戻す', '完了']);
    assert.equal(await page.locator('#handBar .hsw').count(), 0); assert.equal(await page.locator('#penBtn').isVisible(), false); assert.equal(await page.locator('#handBar .hnote').count(), 0);
    assert.equal(await page.locator('#handBar .hi span').count(), 0, '文字は出さず、絵だけ'); assert.equal((await page.textContent('#handBar')).trim(), '3', '太さは今の段階の数字だけ(最初は3)');
    assert.equal(await page.evaluate(function () { return document.querySelector('#handCBtn .hcur').style.background; }), 'rgba(229, 57, 53, 0.7)', '最初は赤(濃さ70%)');
    assert.equal(await page.evaluate(function () { return SADO.getMap().dragging.enabled(); }), false); T('ペンのボタンが上に伸びて、縦に細い道具になる(下から ペン・色・太さ・消しゴム・戻す・完了。絵だけで、太さは段階の数字だけ。最初は赤・太さ3)。指で書くときは1本指で地図が動かない');
    await stroke(page, 'pen', [[100, 350], [140, 370], [180, 410], [220, 450]], 11);
    var st0 = await page.evaluate(function () { return { pen: SADO._hand.penOnly, n: Object.keys(SADO._hand.add).length, drag: SADO.getMap().dragging.enabled(), skip: SADO._hand.penSkip }; });
    assert(st0.pen && st0.n === 0 && st0.drag && !st0.skip, 'ペンを認識した最初のタッチは線を引かない(ペンを離すと次から書ける) ' + JSON.stringify(st0));
    await stroke(page, 'pen', [[100, 350], [140, 370], [180, 410], [220, 450]], 11);
    var st = await page.evaluate(function () { return { pen: SADO._hand.penOnly, n: Object.keys(SADO._hand.add).length, drag: SADO.getMap().dragging.enabled() }; });
    assert(st.pen && st.n === 1 && st.drag, JSON.stringify(st));
    var hl = await handLines(page); assert.equal(hl.length, 1); assert.equal(hl[0].c, '#e53935'); assert.equal(hl[0].inter, false);
    T('Apple Pencil(ペン)が触れると「ペンだけで書く」に切り替わり、指で地図を動かせるようになる。認識した最初のタッチは線を引かず、次のタッチから線が引かれる');
    await stroke(page, 'touch', [[120, 300], [200, 360], [260, 420]], 21);
    assert.equal(await page.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 1); T('ペンだけで書くとき、指(手のひら)が触れても線は引かれない');
    await page.click('#handCBtn'); await page.waitForSelector('#handPop:not(.hidden)'); assert.equal(await page.locator('#handPop .hsw').count(), 8);
    var op0 = await page.evaluate(function () { var r = document.getElementById('handOp'); return { v: r && r.value, t: document.getElementById('handOpV').textContent, below: r.getBoundingClientRect().top > document.querySelector('#handPop .hsw').getBoundingClientRect().bottom }; });
    assert.deepEqual(op0, { v: '70', t: '70%', below: true }, '濃さのバーは色の下。最初は70%');
    await page.click('[data-act=handColor][data-v="#1e88e5"]'); assert.equal(await page.locator('#handPop').isVisible(), true, '色を選んでも窓は閉じない'); assert.equal(await page.evaluate(function () { return document.querySelector('#handCBtn .hcur').style.background; }), 'rgba(30, 136, 229, 0.7)');
    await page.evaluate(function () { var r = document.getElementById('handOp'); r.value = '50'; r.dispatchEvent(new Event('input', { bubbles: true })); });
    assert.deepEqual(await page.evaluate(function () { return [SADO._hand.op, document.getElementById('handOpV').textContent, document.querySelector('#handCBtn .hcur').style.background, document.getElementById('handPop').getBoundingClientRect().right <= innerWidth]; }), [0.5, '50%', 'rgba(30, 136, 229, 0.5)', true]);
    await page.click('#handWBtn'); await page.click('[data-act=handWidth][data-v="9"]');
    await stroke(page, 'pen', [[60, 500], [120, 520], [160, 560]], 12);
    var zf = await page.evaluate(function () { return Math.pow(2, SADO.getMap().getZoom() - 18); }); // 太さは拡大率18での太さ。いまの拡大率に合わせて何倍かになる
    hl = await handLines(page); assert.equal(hl.length, 2); assert(hl.some(function (l) { return l.c === '#1e88e5' && l.w === 9 * zf && l.o === 0.5; }), JSON.stringify(hl)); assert(hl.some(function (l) { return l.c === '#e53935' && l.w === 6 * zf && l.o === 0.7; }), '最初は太さ3(6px)・濃さ70%');
    await page.click('#handWBtn'); assert.deepEqual(await page.evaluate(function () { return Array.from(document.querySelectorAll('#handPop [data-act=handWidth]')).map(function (b) { return b.textContent + b.getAttribute('data-v'); }); }), ['11.5', '23', '36', '49', '514'], '太さは5段階(1・2・3 は以前の細・中・太)'); await page.click('#handWBtn'); assert.equal(await page.locator('#handPop').isVisible(), false);
    T('「色」「太さ」を押すと横に選ぶ窓が出る(色8色、太さは1〜5の5段階。最初は3)。色の窓の下に「濃さ」のバー(最初70%)があり、色を選んでも窓は閉じない。線は選んだ濃さで出る');
    var psz = await page.evaluate(async function () {
      var h = document.documentElement, o = h.getAttribute('data-font'), out = {}, wait = function () { return new Promise(function (r) { setTimeout(r, 60); }); };
      for (var f of ['3', '7']) {
        h.setAttribute('data-font', f); SADO._hand.pop = ''; document.getElementById('handCBtn').click(); await wait();
        var pop = document.getElementById('handPop'), r = pop.getBoundingClientRect(), sw = pop.querySelector('.hsw').getBoundingClientRect();
        out['c' + f] = { sw: Math.round(sw.width), fits: r.left >= 0 && r.right <= innerWidth && r.top >= 0 && r.bottom <= innerHeight, h4: pop.querySelector('.hsrow').classList.contains('h4') };
        document.getElementById('handWBtn').click(); await wait();
        out['w' + f] = Math.round(document.querySelector('#handPop .hwb').getBoundingClientRect().height);
        document.getElementById('handWBtn').click(); await wait();
      }
      h.setAttribute('data-font', o || '3'); return out;
    });
    assert(psz.c7.sw > psz.c3.sw && psz.w7 > psz.w3 && psz.c3.fits && psz.c7.fits, JSON.stringify(psz)); assert(!psz.c3.h4 && psz.c7.h4, '画面に入らないときは色を4つずつ2段 ' + JSON.stringify(psz));
    T('色・太さの窓も表示サイズに合わせて大きくなり、画面からはみ出さない(入らないときは色を4つずつ2段に)');
    var tb = await page.evaluate(function () {
      var mp = document.getElementById('map'), got = 0, f = function () { got++; }; mp.addEventListener('touchstart', f); mp.addEventListener('touchmove', f);
      var r = mp.getBoundingClientRect(), mk = function (id, extra) { var o = { identifier: id, target: mp, clientX: r.left + 200, clientY: r.top + 300 }; for (var k in extra) o[k] = extra[k]; return new Touch(o); };
      var t1 = mk(1, { touchType: 'stylus' }); mp.dispatchEvent(new TouchEvent('touchstart', { touches: [t1], changedTouches: [t1], bubbles: true, cancelable: true }));
      var stylusSupported = t1.touchType === 'stylus', afterStylus = got;
      mp.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'pen', pointerId: 77, clientX: r.left + 200, clientY: r.top + 300, bubbles: true, cancelable: true, buttons: 1 }));
      var t2 = mk(2, {}); mp.dispatchEvent(new TouchEvent('touchmove', { touches: [t2], changedTouches: [t2], bubbles: true, cancelable: true })); var duringPen = got - afterStylus;
      window.dispatchEvent(new PointerEvent('pointerup', { pointerType: 'pen', pointerId: 77, clientX: r.left + 200, clientY: r.top + 300, bubbles: true, cancelable: true }));
      var t3 = mk(3, {}); mp.dispatchEvent(new TouchEvent('touchstart', { touches: [t3], changedTouches: [t3], bubbles: true, cancelable: true })); var fingerAfter = got - afterStylus - duringPen;
      mp.removeEventListener('touchstart', f); mp.removeEventListener('touchmove', f);
      return { stylusSupported: stylusSupported, afterStylus: afterStylus, duringPen: duringPen, fingerAfter: fingerAfter };
    });
    if (tb.stylusSupported) assert.equal(tb.afterStylus, 0, 'ペンのタッチは地図に渡さない');
    assert.equal(tb.duringPen, 0, 'ペンで書いている最中のタッチ(手のひらなど)は地図に渡さない'); assert.equal(tb.fingerAfter, 1, 'ペンを離したあとの指のタッチは地図に渡す');
    await page.evaluate(function () { var h = SADO._hand, ks = Object.keys(h.add); ks.slice(2).forEach(function (k) { delete h.add[k]; }); h.undo = h.undo.slice(0, 2); h.rev++; SADO.handSync(); }); // 上の確認で付いた点は消しておく
    T('iPad の Apple Pencil 対策: 書く状態の間、ペンのタッチと、ペンで書いている最中のタッチを地図に渡さない(地図が一緒に動かない)' + (tb.stylusSupported ? '' : '(stylus の判定はこのブラウザでは確認できず)'));
    await page.click('[data-act=handEraser]'); await stroke(page, 'pen', [[70, 505], [125, 525], [165, 560]], 13);
    assert.equal((await handLines(page)).length, 1); await page.click('[data-act=handUndo]'); assert.equal((await handLines(page)).length, 2); T('消しゴムでなぞった線が消え、「戻す」で元に戻る');
    await page.click('[data-act=handEraser]'); assert.equal(await page.evaluate(function () { return SADO._hand.eraser; }), false); await stroke(page, 'pen', [[220, 380], [260, 390]], 14); assert.equal(await page.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 3); await page.click('[data-act=handUndo]');
    assert.equal(await page.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 2); T('「戻す」で、直前に書いた線を取り消せる');

    // ---- 完了: まとめて1回だけ送る ----
    var sync0 = calls('sync');
    await page.click('[data-act=handDone]'); await untilCalls('sync', sync0 + 1);
    await page.waitForTimeout(300);
    assert.equal(calls('sync') - sync0, 1, '送信は1回だけ'); var rows = env.sheets['手書きメモ'].rows.slice(1);
    assert.equal(rows.length, 2); assert(rows.every(function (r) { return r[1] === k1; })); assert.equal(await page.locator('#handBar').isVisible(), false); assert.equal(await page.locator('#penBtn').isVisible(), true);
    assert.equal((await handLines(page)).length, 2); T('「完了」で書いた線をまとめて1回で送信し、書く状態を終える(線は表示されたまま)');
    var zw = await page.evaluate(function () { var m = SADO.getMap(), z0 = m.getZoom(), get = function () { return window.__layers.filter(function (l) { return l.kind === 'line' && l.style.className === 'hand-line'; }).map(function (l) { return l.style.weight; }).sort(function (a, b) { return a - b; }); };
      var a = get(); m.setZoom(z0 + 1); var b = get(); m.setZoom(z0 - 1); var c = get(); m.setZoom(z0); return { a: a, b: b, c: c, z0: z0, z: SADO.S.data[SADO.S.sub].hand.map(function (h) { return h.z; }) }; });
    var f0 = Math.pow(2, zw.z0 - 18); assert.deepEqual(zw.a, [6 * f0, 9 * f0]); assert.deepEqual(zw.b, [12 * f0, 18 * f0]); assert.deepEqual(zw.c, [3 * f0, 4.5 * f0]); assert(zw.z.every(function (z) { return z === zw.z0; }), JSON.stringify(zw));
    var hh = env.sheets['手書きメモ'].rows[0], oi = hh.indexOf('opacity'); assert(oi >= 0, '濃さの列'); assert.deepEqual(rows.map(function (r) { return Number(r[oi]); }).sort(), [0.5, 0.7]);
    var fresh = await page.evaluate(function () { return SADO.S.data[SADO.S.sub].hand.map(function (h) { return h.o; }).sort(); }); assert.deepEqual(fresh, [0.5, 0.7]);
    var zw2 = await page.evaluate(function () { var m = SADO.getMap(), z0 = m.getZoom(), w = function () { return window.__layers.filter(function (l) { return l.kind === 'line' && l.style.className === 'hand-line'; }).map(function (l) { return l.style.weight; }).sort(function (a, b) { return a - b; }); }; m.setZoom(18); var a = w(); m.setZoom(z0); return a; });
    assert.deepEqual(zw2, [6, 9], '拡大率18では選んだ太さ(3=6px・4=9px)。どの拡大率で書いた線も同じ');
    T('線の太さは、どの拡大率で書いても同じ(拡大率18で選んだ太さ)で、地図と一緒に拡大・縮小する。濃さはシートの「opacity」列に保存される');

    // ---- 書いていないときは、メモの下の建物が押せる ----
    var sh = await page.evaluate(function () { var bs = SADO.bShapes(), id = Object.keys(bs)[0]; bs[id].fire('click'); return { id: id, sheet: SADO.S.sheetBid }; });
    assert.equal(sh.sheet, sh.id); await page.evaluate(function () { SADO.closeSheet(); });
    await page.click('#penBtn'); var sh2 = await page.evaluate(function () { var bs = SADO.bShapes(), id = Object.keys(bs)[0]; bs[id].fire('click'); return SADO.S.sheetBid; });
    assert.equal(sh2, null); await page.click('[data-act=handDone]');
    T('メモの線は押しても反応しない(下の建物が開く)。書いている間は、建物を押しても開かない');

    // ---- 表示のタイミング ----
    await page.evaluate(function (k) { SADO.selectKid(k); }, k2); assert.equal((await handLines(page)).length, 0);
    await page.evaluate(function (k) { SADO.selectKid(k); }, k1); assert.equal((await handLines(page)).length, 2);
    await page.evaluate(function (p) { return SADO.selectParent(p); }, pid); await toMap(page); assert.equal((await handLines(page)).length, 0);
    T('メモは、その子区域を選んでいるときだけ出る(ほかの子区域・親区域だけのときは出ない)');

    // ---- 別の人の端末: 自動更新でメモが届く ----
    var ctx2 = await browser.newContext({ viewport: { width: 390, height: 780 } }), p2 = await ctx2.newPage(); hook(p2, 'w2');
    await login(p2, 'worker2', 'pass1234'); await p2.evaluate(function (p) { return SADO.selectParent(p); }, pid); await p2.waitForFunction(function () { return SADO.S.merged; }); await toMap(p2);
    await p2.evaluate(function (k) { SADO.selectKid(k); }, k1); assert.equal((await handLines(p2)).length, 2); T('ほかの人にも同じメモが見える');
    await page.evaluate(function (k) { SADO.selectKid(k); }, k1);
    var sy1 = calls('sync'); await page.click('#penBtn');
    assert.deepEqual(await page.evaluate(function () { return [SADO._hand.penOnly, SADO.getMap().dragging.enabled()]; }), [false, false], '手書きメモを開き直すと、ペンの認識はリセット(指でも書ける状態から)');
    T('手書きメモを閉じて開き直すと、ペンの認識がリセットされる(指でも書ける)。ペンが触れると、また「ペンだけで書く」になる');
    await page.click('#handCBtn'); await page.click('[data-act=handColor][data-v="#43a047"]');
    await stroke(page, 'pen', [[300, 300], [320, 340]], 15); assert.equal(await page.evaluate(function () { return [Object.keys(SADO._hand.add).length, document.getElementById('handPop').classList.contains('hidden')]; }).then(JSON.stringify), JSON.stringify([0, true]), '色の窓が出ているときの最初のタップは窓を閉じるだけ');
    await stroke(page, 'pen', [[300, 300], [320, 340]], 15); assert.equal(await page.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 1);
    await page.click('#handWBtn'); await stroke(page, 'touch', [[200, 300], [240, 340]], 16); assert.equal(await page.evaluate(function () { return [Object.keys(SADO._hand.add).length, document.getElementById('handPop').classList.contains('hidden')]; }).then(JSON.stringify), JSON.stringify([1, true]), '太さの窓も同じ');
    T('色・太さの窓が出ているときは、地図の最初のタップで窓を閉じるだけ(線は引かない)。次のタップから書ける');
    await page.click('[data-act=handDone]'); await untilCalls('sync', sy1 + 1);
    var many0 = calls('getAreaDataMany'), one0 = calls('getAreaData');
    assert.equal(await p2.evaluate(function () { return SADO.S.sheetBid; }), null);
    assert.equal(await p2.evaluate(function () { return SADO._autoTick(true); }), true);
    await p2.waitForFunction(function () { return window.__layers.filter(function (l) { return l.kind === 'line' && l.style.className === 'hand-line'; }).length === 3; });
    assert.equal(calls('getAreaDataMany') - many0, 1); assert.equal(calls('getAreaData') - one0, 0);
    T('建物の詳細を開いていなくても、地図の自動更新で、ほかの人のメモが届く(大きな区域でも通信は1回)');
    var many1 = calls('getAreaDataMany'); await p2.evaluate(function () { return SADO._autoTick(true); }); await p2.waitForTimeout(400);
    assert.equal(calls('getAreaDataMany') - many1, 1); assert.equal((await handLines(p2)).length, 3); T('変わっていなければ、自動更新は小さな返事だけで、地図は描き直さない');
    await p2.evaluate(function () { document.getElementById('menu').classList.remove('hidden'); }); assert.equal(await p2.evaluate(function () { return SADO._autoTick(true); }), false);
    await toMap(p2); await p2.click('#penBtn'); assert.equal(await p2.evaluate(function () { return SADO._autoTick(true); }), false); await p2.click('[data-act=handDone]');
    T('メニューを開いているとき・手書きメモを書いているときは、自動更新を休む');

    // ---- 自動更新(親区域のない区域): 建物の詳細を開いていなくても訪問記録が届く ----
    await page.evaluate(function () { return SADO.selectArea('A-1'); }); await page.waitForFunction(function () { return SADO.S.cur === 'A-1' && !SADO.S.merged; }); await toMap(page);
    var d1 = adm('getAreaData', { areaId: 'A-1' }), r0 = d1.rooms[0];
    call({ action: 'sync', token: call({ action: 'login', loginId: 'admin', password: 'secret1' }).token, ops: [{ type: 'status', areaId: 'A-1', roomId: r0.roomId, status: 'absent1', t: new Date().toISOString() }] });
    await page.evaluate(function () { return SADO._autoTick(true); });
    await page.waitForFunction(function (id) { return SADO.S.data['A-1'].rooms.some(function (r) { return r.roomId === id && r.status === 'absent1'; }); }, r0.roomId);
    T('親区域のない区域でも、建物の詳細を開かずに、ほかの人の訪問記録が自動で届く');

    // ---- ペンのない端末(指で書く) ----
    var ctx3 = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true }), p3 = await ctx3.newPage(); hook(p3, 'w1b');
    await login(p3, 'worker1', 'pass1234'); await p3.evaluate(function () { return SADO.selectArea('A-1'); }); await p3.waitForFunction(function () { return SADO.S.cur === 'A-1'; }); await toMap(p3);
    await p3.click('#penBtn'); await stroke(p3, 'touch', [[100, 300], [150, 350], [200, 360]], 31);
    assert.equal(await p3.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 1);
    await p3.evaluate(function () {
      var mp = document.getElementById('map'), r = mp.getBoundingClientRect();
      function ev(kind, id, x, y, t) { (t || mp).dispatchEvent(new PointerEvent(kind, { pointerType: 'touch', pointerId: id, clientX: r.left + x, clientY: r.top + y, bubbles: true, cancelable: true })); }
      ev('pointerdown', 41, 100, 300); ev('pointermove', 41, 130, 320, window); ev('pointerdown', 42, 250, 400); ev('pointermove', 41, 160, 340, window); ev('pointerup', 41, 160, 340, window); ev('pointerup', 42, 250, 400, window);
    });
    var sy3 = calls('sync'); assert.equal(await p3.evaluate(function () { return Object.keys(SADO._hand.add).length; }), 1); await p3.click('[data-act=handDone]'); await untilCalls('sync', sy3 + 1);
    T('ペンのない端末では1本指で書け、2本指で触れたときは線を引かない(地図の操作になる)');
    // Android の Chrome: 指で書くとき地図の touch-action が「pan-x pan-y」のままだと、ブラウザが少し動いた所で「画面のスクロール」とみなし、
    // pointercancel を送って線が途中で切れる。本物のタッチ操作(CDP)で、線が最後まで1本で引けるかを調べる
    await p3.evaluate(function () {
      var st = document.createElement('style'); // テスト環境には leaflet.css が無いので、Leaflet と同じ touch-action の決まりを足す
      st.textContent = '.leaflet-container.leaflet-touch-zoom{touch-action:pan-x pan-y}.leaflet-container.leaflet-touch-drag{touch-action:pinch-zoom}.leaflet-container.leaflet-touch-drag.leaflet-touch-zoom{touch-action:none}';
      document.head.appendChild(st);
      var mp = document.getElementById('map'); mp.classList.add('leaflet-container', 'leaflet-touch', 'leaflet-touch-zoom'); mp.classList.remove('leaflet-touch-drag'); // 指で書く状態 = Leaflet が地図のドラッグを止めた状態
      window.__pc = 0; window.addEventListener('pointercancel', function () { window.__pc++; }, true);
    });
    await p3.click('#penBtn');
    var cdp = await ctx3.newCDPSession(p3), mr = await p3.evaluate(function () { var b = document.getElementById('map').getBoundingClientRect(); return { x: b.left, y: b.top }; });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: mr.x + 120, y: mr.y + 200 }] });
    for (var ti = 1; ti <= 24; ti++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: mr.x + 120 + ti * 6, y: mr.y + 200 + ti * 8 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p3.waitForTimeout(150);
    var tl = await p3.evaluate(function () {
      var hs = Object.keys(SADO._hand.add).map(function (k) { return SADO._hand.add[k]; }), mp = document.getElementById('map');
      var span = hs.length ? (function (ll) { var a = SADO.map.latLngToContainerPoint(ll[0]), b = SADO.map.latLngToContainerPoint(ll[ll.length - 1]); return Math.round(Math.hypot(b.x - a.x, b.y - a.y)); })(hs[0].ll) : 0;
      return { n: hs.length, span: span, cancel: window.__pc, ta: getComputedStyle(mp).touchAction };
    });
    assert(tl.n === 1 && tl.span >= 220 && tl.cancel === 0 && tl.ta === 'none', JSON.stringify(tl));
    var H3 = await p3.evaluate(function () { SADO._hand.add = {}; SADO._hand.del = {}; document.querySelector('[data-act=handDone]').click(); return SADO._hand.on; }); assert.equal(H3, false);
    T('指で書くとき(Androidなど)、地図はブラウザのスクロールに取られず(touch-action: none)、線が途中で切れずに1本で引ける');

    var actx = await browser.newContext({ viewport: { width: 390, height: 780 } }), pa = await actx.newPage(); hook(pa, 'admin');
    await login(pa, 'admin', 'secret1'); await toMap(pa); await pa.evaluate(function () { return SADO.selectArea('A-1'); }); await toMap(pa); await pa.click('#penBtn');
    assert.equal(await pa.locator('[data-act=handRestore]').count(), 0); await pa.click('[data-act=handDone]'); T('「消した線を戻す」はない(区域係でも)');
    // ---- 管理画面: 動作設定と一括クリア ----
    await pa.evaluate(function () { return SADO.loadStaff && SADO.loadStaff(); }); await pa.waitForFunction(function () { return !!(window.SADO && SADO.openAdmin); }, null, { timeout: 8000 });
    await pa.evaluate(function () { SADO.openAdmin(); }); await pa.waitForSelector('#admin:not(.hidden)');
    await pa.click('#adt-settings'); await pa.waitForSelector('#sw-autoRefreshEnabled');
    var stx = await pa.textContent('#admin'); assert(stx.indexOf('地図の自動更新') >= 0 && stx.indexOf('部屋情報の自動更新') < 0); T('動作設定: 「部屋情報の自動更新」が「地図の自動更新」に変わった');
    await pa.click('#adt-bulk'); await pa.waitForSelector('[name=bkWhat][value=hand]'); T('一括クリア: 「手書きメモ」を選べる');
    var hb = adm('bulkClear', { scopeType: 'parent', scopeId: pid, clearHand: true }); assert.equal(hb.handCount, 3);
    await p2.evaluate(function () { return SADO._autoTick(true); }); await p2.waitForFunction(function () { return window.__layers.filter(function (l) { return l.kind === 'line' && l.style.className === 'hand-line'; }).length === 0; });
    T('一括クリアで消した手書きメモは、ほかの人の地図からも自動更新で消える');
    // ---- 編集モード: 部屋の並び順 ----
    var obid = adm('createBuilding', { areaId: 'A-1', buildingName: '並び順アパート', lat: 38.0905, lng: 138.4505, rooms: [{ roomName: '101', floor: '1' }, { roomName: '102', floor: '1' }, { roomName: '103', floor: '1' }, { roomName: '201', floor: '2' }] }); obid = (obid && obid.buildingId) || obid;
    await pa.evaluate(function () { if (SADO.closeAdmin) SADO.closeAdmin(); var ad = document.getElementById('admin'); if (ad) ad.classList.add('hidden'); return SADO.reloadCur(); });
    await pa.evaluate(function () { SADO.editToggle(); }); await pa.waitForFunction(function () { return SADO.editOn(); });
    await pa.evaluate(function () { return SADO.selectArea('A-1'); }); await pa.waitForFunction(function () { return SADO.S.cur === 'A-1'; });
    var order0 = await pa.evaluate(function (b) { SADO.openBuilding(b); return Array.prototype.map.call(document.querySelectorAll('#sheet .rnm'), function (i) { return i.value; }); }, obid);
    assert.deepEqual(order0, ['101', '102', '103', '201'], '最初は部屋番号の順 ' + JSON.stringify(order0));
    await pa.click('[data-act="ed:roomOrder"]'); await pa.waitForSelector('#roList .ro-row');
    await pa.click('#roList [data-ro=up][data-g="0"][data-i="2"]'); await pa.click('#roList [data-ro=up][data-g="0"][data-i="1"]'); // 103 を1階のいちばん上へ
    assert.deepEqual(await pa.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#roList .ro-nm'), function (e) { return e.textContent; }); }), ['103', '101', '102', '201']);
    assert.equal(await pa.locator('#roList [data-ro=up][data-g="1"][data-i="0"]').isDisabled(), true, '2階の部屋は1階へは移せない(階の中だけで入れ替え)');
    await pa.click('#mdOk'); await pa.waitForFunction(function () { return !document.getElementById('modal'); });
    await pa.waitForFunction(function (b) { var bd = SADO.S.data[SADO.S.cur].buildings.filter(function (x) { return x.buildingId === b; })[0]; return bd && bd.roomOrder === 'manual'; }, obid);
    var order1 = await pa.evaluate(function (b) { SADO.openBuilding(b); return Array.prototype.map.call(document.querySelectorAll('#sheet .rnm'), function (i) { return i.value; }); }, obid);
    assert.deepEqual(order1, ['103', '101', '102', '201'], '保存した順に並ぶ');
    T('編集モードの建物の詳細で「部屋の並び順」を変えられる(同じ階の中で↑↓。保存すると全員の端末で同じ順)');
    await pa.click('[data-act="ed:roomOrder"]'); await pa.waitForSelector('#roReset'); await pa.click('#roReset'); await pa.waitForFunction(function () { return !document.getElementById('modal'); });
    await pa.waitForFunction(function (b) { var bd = SADO.S.data[SADO.S.cur].buildings.filter(function (x) { return x.buildingId === b; })[0]; return bd && bd.roomOrder === ''; }, obid);
    assert.deepEqual(await pa.evaluate(function (b) { SADO.openBuilding(b); return Array.prototype.map.call(document.querySelectorAll('#sheet .rnm'), function (i) { return i.value; }); }, obid), ['101', '102', '103', '201']);
    T('「部屋名の番号順に戻す」で元の並びに戻せる');
    var nbid = adm('createBuilding', { areaId: 'A-1', buildingName: 'ID順と違う', lat: 38.0906, lng: 138.4506, rooms: [{ roomName: '103', floor: '1' }, { roomName: '101', floor: '1' }, { roomName: '110', floor: '1' }, { roomName: '102', floor: '1' }] }); nbid = (nbid && nbid.buildingId) || nbid;
    await pa.evaluate(function () { return SADO.reloadCur(); });
    assert.deepEqual(await pa.evaluate(function (b) { SADO.openBuilding(b); return Array.prototype.map.call(document.querySelectorAll('#sheet .rnm'), function (i) { return i.value; }); }, nbid), ['101', '102', '103', '110'], '部屋IDの順(103,101,110,102)ではなく、部屋名の番号順');
    T('最初の並びは部屋名の番号順(101, 102, 103, 110。部屋IDの順ではない)');
    // ---- 奉仕者α ----
    adm('addUser', { loginId: 'alpha1', password: 'pass1234', displayName: 'α1', groupId: 'G1', role: 'editorPlus' });
    var xctx = await browser.newContext({ viewport: { width: 390, height: 780 } }), px = await xctx.newPage(); hook(px, 'alpha');
    await login(px, 'alpha1', 'pass1234'); await px.evaluate(function () { return SADO.selectArea('A-1'); }); await px.waitForFunction(function () { return SADO.S.cur === 'A-1'; }); await toMap(px);
    var ax = await px.evaluate(function (b) { SADO.openBuilding(b); var sh = document.getElementById('sheet'); return { mark: sh.querySelectorAll('select.rmark').length, memo: sh.querySelectorAll('input.memo').length, rooms: sh.querySelectorAll('.room').length, label: SADO.roleName(SADO.S.user.role) }; }, obid);
    assert(ax.rooms === 4 && ax.mark === 4 && ax.memo === 4 && ax.label === '奉仕者α', JSON.stringify(ax));
    var sxa = calls('sync'); await px.selectOption('#sheet select.rmark >> nth=0', 'reject'); await untilCalls('sync', sxa + 1);
    var mk = adm('getAreaData', { areaId: 'A-1' }).rooms.filter(function (r) { return r.buildingId === obid; }).filter(function (r) { return r.mark === 'reject'; }).length; assert.equal(mk, 1);
    T('奉仕者α: 担当で使用中の区域の建物の詳細で、拒否・注意の印とメモを編集できる(編集モードなしで)');
    await pa.evaluate(function () { SADO.openAdmin(); }); await pa.waitForSelector('#admin:not(.hidden)'); await pa.click('#adt-settings'); await pa.waitForSelector('#st-roleNameEditorPlus');
    await pa.fill('#st-roleNameEditorPlus', 'ベテラン'); await pa.click('[data-act="ad:saveSettings"]');
    await pa.waitForFunction(function () { return SADO.S.settings.roleNameEditorPlus === 'ベテラン' && SADO.roleName('editorPlus') === 'ベテラン'; });
    await pa.click('#adt-accounts'); await pa.waitForSelector('#usFr'); assert.deepEqual(await pa.evaluate(function () { return Array.prototype.map.call(document.querySelectorAll('#usFr option'), function (o) { return o.textContent; }); }), ['すべての権限', '区域係', '編集者', 'ベテラン', '奉仕者'], 'アカウントの権限の一覧も、変えた名前で出る');
    adm('saveSettings', { values: { roleNameEditorPlus: '奉仕者α' } }); mk = adm('getAreaData', { areaId: 'A-1' }).rooms.filter(function (r) { return r.buildingId === obid && r.mark; }); mk.forEach(function (r) { adm('updateRoom', { roomId: r.roomId, mark: '' }); });
    await xctx.close();
    T('動作設定の「権限の表示名」で、権限の名前を変えられる(保存するとその場で変わる)');
    await pa.evaluate(function () { SADO.closeSheet(); SADO.editToggle(); });

    // ---- 形・文字サイズ・テーマ ----
    var shp = await page.evaluate(function () { var g = function (id) { var e = document.getElementById(id), cs = getComputedStyle(e); return { w: e.getBoundingClientRect().width, r: cs.borderTopLeftRadius }; }; return { pen: g('penBtn'), layer: g('layerBtn') }; });
    assert(shp.pen.r === '50%' || parseFloat(shp.pen.r) >= shp.pen.w / 2 - 1, JSON.stringify(shp)); assert(shp.layer.r === '50%' || parseFloat(shp.layer.r) >= shp.layer.w / 2 - 1, JSON.stringify(shp)); assert(Math.abs(shp.pen.w - shp.layer.w) < 1);
    T('ペンのボタンとマップの種類のボタンは、手書きメモの道具と同じ丸い形');
    var fz = await page.evaluate(function () {
      var sz = function () { SADO.openBuilding(Object.keys(SADO.bShapes())[0]); var sp = document.querySelector('#sheet .sp-btn, #sheet select.rstatus'), r = { hdr: document.getElementById('hdr').getBoundingClientRect().height, pen: document.getElementById('penBtn').getBoundingClientRect().width, nav: document.getElementById('nav').getBoundingClientRect().height, sp: sp ? getComputedStyle(sp).fontSize : '', txt: getComputedStyle(document.body).fontSize }; SADO.closeSheet(true); return r; };
      document.documentElement.setAttribute('data-font', '3'); var a = sz(); document.documentElement.setAttribute('data-font', '6'); var b = sz(); document.documentElement.setAttribute('data-font', '3'); return { a: a, b: b };
    });
    [['hdr', fz.b.hdr / fz.a.hdr], ['pen', fz.b.pen / fz.a.pen], ['nav', fz.b.nav / fz.a.nav]].forEach(function (x) { assert(x[1] > 1.08 && x[1] < 1.2, '大きくなるが、大きくなりすぎない(最大でも約1.2倍) ' + JSON.stringify(x) + JSON.stringify(fz)); }); assert(fz.a.sp && parseFloat(fz.b.sp) > parseFloat(fz.a.sp) * 1.2, JSON.stringify(fz)); assert.notEqual(fz.a.txt, fz.b.txt);
    var rad = await page.evaluate(function () { var r = function () { var bs = SADO.bShapes(), id = Object.keys(bs)[0]; return bs[id].style.radius; }; var p0 = localStorage.getItem('sado-prefs'); localStorage.setItem('sado-prefs', JSON.stringify({ font: '3' })); SADO.drawBuildings(false); var a = r(); localStorage.setItem('sado-prefs', JSON.stringify({ font: '7' })); SADO.drawBuildings(false); var b = r(); localStorage.setItem('sado-prefs', p0 || '{}'); SADO.drawBuildings(false); return [a, b]; });
    assert(rad[0] && rad[0] === rad[1], JSON.stringify(rad));
    var fit = await page.evaluate(function () { // 文字が大きくなっても、文字の入るボタン・帯の中に文字が収まる(はみ出さない)
      var h = document.documentElement, o = h.getAttribute('data-font'), out = [];
      ['3', '7'].forEach(function (f) { h.setAttribute('data-font', f);
        Array.prototype.forEach.call(document.querySelectorAll('#nav button, #hdr, #handBar .hi'), function (e) { if (e.offsetParent && e.scrollHeight > e.clientHeight + 1) out.push(f + ':' + (e.id || e.className) + ' ' + e.scrollHeight + '>' + e.clientHeight); });
      }); h.setAttribute('data-font', o || '3'); return out; });
    assert.deepEqual(fit, []);
    T('表示サイズを大きくすると、検索ボックス・地図のボタン・下のメニュー・建物の詳細の訪問記録のボタンも大きくなる(ボタンは最大約1.2倍まで。文字は中に収まる)。地図の建物の丸の大きさは変わらない');
    var lay = await page.evaluate(function () {
      var h = document.documentElement, o = { ui: h.getAttribute('data-ui'), font: h.getAttribute('data-font') }, out = [];
      var host = document.getElementById('map'), wrap = document.createElement('div'); wrap.className = 'leaflet-bottom leaflet-left'; wrap.style.cssText = 'position:absolute;bottom:0;left:0;z-index:1000'; wrap.innerHTML = '<div class="leaflet-control-zoom leaflet-bar leaflet-control" style="float:left;clear:both;margin:0 0 10px 10px"><a href="#" style="display:block">+</a><a href="#" style="display:block">-</a></div>'; host.appendChild(wrap); /* テスト環境には leaflet.css が無いので、ズームボタンの置き方(左下・余白10px)だけ同じにする */
      var rc = function (e) { return e.getBoundingClientRect(); }, lines = function (e) { var rg = document.createRange(); rg.selectNodeContents(e); var t = {}; Array.prototype.forEach.call(rg.getClientRects(), function (r) { if (r.width > 0) t[Math.round(r.top)] = 1; }); return Object.keys(t).length; };
      ['1', '3'].forEach(function (ui) { ['3', '5', '7'].forEach(function (f) {
        h.setAttribute('data-ui', ui); h.setAttribute('data-font', f);
        var z = rc(wrap.firstChild), l = rc(document.getElementById('layerBtn')), p = rc(document.getElementById('penBtn'));
        if (!(l.bottom <= z.top + 0.5 && p.bottom <= l.top + 0.5)) out.push('重なり ' + ui + '/' + f + ' zoomTop' + z.top + ' layer' + l.top + '-' + l.bottom + ' penBottom' + p.bottom);
      }); });
      wrap.remove();
      SADO.openMenu('prefs');
      ['1', '3'].forEach(function (ui) { ['3', '7'].forEach(function (f) {
        h.setAttribute('data-ui', ui); h.setAttribute('data-font', f);
        var t = document.querySelector('#menu .mhead .t'); if (t && t.scrollWidth > t.clientWidth + 1) out.push('見出しが省略 ' + ui + '/' + f);
        var au = document.querySelector('[data-act=prefTheme][data-v=auto]'); if (au && lines(au) > 1 && au.innerHTML.indexOf('<wbr>') < 0) out.push('端末に合わせるが途中で折返し');
        var n = document.querySelector('#menu .namerow .note'); if (n && lines(n) > 1) out.push('役割・グループが折返し ' + ui + '/' + f);
      }); });
      h.setAttribute('data-ui', o.ui || '1'); h.setAttribute('data-font', o.font || '3');
      return out;
    });
    assert.deepEqual(lay, []);
    T('表示サイズを大きくしても、地図のズーム(+/-)・地図切替・メモのボタンが重ならない。設定メニューの見出しや切り替えボタンが変な所で折り返さない(スマホ幅)');
    await page.evaluate(function () { SADO.closeSheet && SADO.closeSheet(true); var c = document.querySelector('#menu [data-act=navClose]'); if (c && c.offsetParent) c.click(); });
    await page.setViewportSize({ width: 375, height: 667 }); await page.waitForTimeout(200);
    var shortBar = await page.evaluate(async function () {
      var h = document.documentElement, o = { ui: h.getAttribute('data-ui'), font: h.getAttribute('data-font') }, out = [];
      document.getElementById('penBtn').click(); await new Promise(function (r) { setTimeout(r, 400); });
      for (var ui of ['1', '3']) for (var f of ['3', '7']) {
        h.setAttribute('data-ui', ui); h.setAttribute('data-font', f); await new Promise(function (r) { setTimeout(r, 350); });
        var ok = document.querySelector('#handBar .hok').getBoundingClientRect(), hd = document.getElementById('hdr').getBoundingClientRect();
        if (!(ok.top >= hd.bottom - 0.5 && ok.bottom <= innerHeight)) out.push('完了ボタンが見えない ' + ui + '/' + f + ' top' + ok.top + ' hdr' + hd.bottom);
      }
      var H = SADO._hand; H.add = {}; H.del = {}; document.querySelector('#handBar .hok').click();
      h.setAttribute('data-ui', o.ui || '1'); h.setAttribute('data-font', o.font || '3');
      return out;
    });
    await page.setViewportSize({ width: 390, height: 780 }); await page.waitForTimeout(200);
    assert.deepEqual(shortBar, []);
    T('画面の低いスマホ(375×667)で表示サイズ最大でも、メモの道具の帯が画面に収まり完了ボタンが見える');
    adm('saveSettings', { values: { veilOpacity: '30' } }); await page.evaluate(function () { return SADO.refreshBootstrap(); });
    var vl = await page.evaluate(function () { var cs = getComputedStyle(document.documentElement); return [cs.getPropertyValue('--veil-l').trim(), cs.getPropertyValue('--veil-d').trim(), cs.getPropertyValue('--veil-s').trim(), SADO.S.settings.veilOpacity]; });
    assert.deepEqual(vl, ['0.3', '0.25', '0.23', 30]); adm('saveSettings', { values: { veilOpacity: '60' } }); await page.evaluate(function () { return SADO.refreshBootstrap(); });
    assert.equal(await page.evaluate(function () { return getComputedStyle(document.documentElement).getPropertyValue('--veil-l').trim(); }), '0.6');
    T('管理メニューの動作設定で、選んだ区域の外の覆いの濃さを変えられる(ダーク・航空写真は少し薄く)');
    var lbs = await page.evaluate(async function (a) {
      var m = SADO.getMap(), sq = function (dx, dy) { var c = m.getCenter(), x = c.lng + dx * 0.002, y = c.lat + dy * 0.002; /* いま見ている場所に枠を置く */ return JSON.stringify({ type: 'Polygon', coordinates: [[[x, y], [x + 0.0015, y], [x + 0.0015, y + 0.0015], [x, y + 0.0015], [x, y]]] }); };
      var by, setB = function (on) { by = {}; SADO.S.areas.forEach(function (x) { by[x.areaId] = x; }); by[a.k1].boundary = on ? sq(-1, 0) : ''; by[a.k2].boundary = on ? sq(0, 0) : ''; by['A-1'].boundary = on ? sq(1, 0) : ''; }; setB(true);
      var texts = function () { return window.__layers.filter(function (l) { return l._tt; }).map(function (l) { return l._tt.c; }); };
      SADO.clearArea(); m.setZoom(16); SADO.drawFrames(); var none = texts();
      await SADO.selectParent(a.pid); setB(true); m.setZoom(16); SADO.drawFrames(); var par = texts(); // 親区域を選ぶと区域の一覧が読み直されることがあるので、もう一度枠を付ける
      var fws = function () { return window.__layers.filter(function (l) { return l.style && l.style.fwBase; }).map(function (l) { return l.style.weight; }).sort(function (x, y) { return x - y; }); };
      var w16 = fws(); m.setZoom(18); var w18 = fws(); m.setZoom(12); var w12 = fws(); m.setZoom(16);
      SADO.clearArea(); setB(false); SADO.drawFrames();
      return { none: none, par: par, w16: w16, w18: w18, w12: w12 };
    }, { k1: k1, k2: k2, pid: pid });
    assert(lbs.none.indexOf('1-1') >= 0 && lbs.none.indexOf('050-1') < 0 && lbs.none.indexOf('050-2') < 0, '何も選んでいないときは、子区域の名前を出さない(親のない区域の名前は出す) ' + JSON.stringify(lbs));
    assert(lbs.par.indexOf('050-1') >= 0 && lbs.par.indexOf('050-2') >= 0, '親区域を選ぶと、中の子区域の名前が出る ' + JSON.stringify(lbs));
    T('子区域の名前は、親区域を選ぶまで地図に出さない(親区域を選ぶと出る)');
    assert(lbs.w16.length >= 2 && lbs.w18.length === lbs.w16.length, JSON.stringify(lbs));
    assert(lbs.w18.every(function (w, i) { return w > lbs.w16[i]; }) && lbs.w12.every(function (w, i) { return w <= lbs.w16[i] && w >= 1; }), '枠の線は、拡大すると太く・縮小すると細く(1px より細くはしない) ' + JSON.stringify(lbs));
    T('区域の枠の線の太さは、地図の拡大・縮小に合わせて変わる(拡大で太く、縮小で細く)');
    var gp = await page.evaluate(async function () { // 車で動いている想定: GPS の位置・進行方向・速さを、にせの GPS から渡す
      var m = SADO.getMap(), cbs = {}, w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
      Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: function (ok) { cbs.first = ok; }, watchPosition: function (ok) { cbs.watch = ok; return 1; }, clearWatch: function () {} } });
      var c = m.getCenter(), fix = function (dLat, h, sp) { return { coords: { latitude: c.lat + dLat, longitude: c.lng, accuracy: 5, heading: h, speed: sp } }; };
      try { DeviceOrientationEvent.requestPermission = function () { return Promise.resolve('granted'); }; } catch (e) {} // テスト用のブラウザでは方位センサーの許可が出ないので、許可したことにする
      var ori = function (alpha) { window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: alpha, beta: 0, gamma: 0, absolute: true })); };
      SADO.clearArea(); m.setZoom(13); m.setBearing(0);
      SADO.loc.toggle(); cbs.first(fix(0, null, 0)); m.fire('zoomstart'); // 引いた地図で GPS をオン → アプリが拡大率17にする(Leaflet は少しあとに zoomstart を出す)
      var r = { follow: SADO.loc.isFollow(), zoom: m.getZoom() };
      document.getElementById('locBtn').click(); await w(50); r.rot = SADO.MapRot.isFollowing(); // コンパスを押す → 向きに合わせて回す
      cbs.watch(fix(0.0003, 90, 10)); r.b1 = Math.round(m.getBearing()); // 秒速10m(時速36km)で東へ → GPS の進行方向で回る
      ori(200); ori(210); r.b2 = Math.round(m.getBearing()); // 車の中で方位センサーが狂った値を出しても、動いている間は使わない
      cbs.watch(fix(0.0004, 90, 0)); await w(4100); ori(200); ori(200); r.b3 = Math.round(m.getBearing()); // 止まって4秒たつと、方位センサーに戻る
      document.getElementById('locBtn').click(); SADO.loc.toggle(); m.setBearing(0); return r;
    });
    assert(gp.follow && gp.zoom === 17 && gp.rot, 'アプリが自分で拡大したときは、追従を止めない ' + JSON.stringify(gp));
    assert(gp.b1 === 270 && gp.b2 === 270, '動いているときは GPS の進行方向で地図が回り、方位センサーは使わない ' + JSON.stringify(gp));
    assert(gp.b3 !== 270, '止まると方位センサーに戻る ' + JSON.stringify(gp));
    T('車で動いているとき: GPS をオンにしてアプリが拡大しても追従は止まらず、地図は GPS の進行方向で回る(止まると方位センサー)');
    // ---- 混雑対策(GAS の同時実行30件の上限) ----
    await page.evaluate(function () { return SADO.selectArea('A-1'); }); await page.waitForFunction(function () { return SADO.S.cur === 'A-1' && SADO.S.data['A-1']; }); await toMap(page);
    var bz = await page.evaluate(function () { var d = SADO.S.data['A-1'], r = d.rooms.filter(function (x) { return x.status !== 'met'; })[0]; return { bid: r.buildingId, rid: r.roomId }; });
    var sy0 = calls('sync'); env.sim.lockBusy = true; // サーバーが混んでいて、書き込みの順番が取れない
    await page.evaluate(function (b) { SADO.openBuilding(b); }, bz.bid);
    await page.click('#sheet [data-act=setStatus][data-room="' + bz.rid + '"][data-v="met"]');
    await untilCalls('sync', sy0 + 1); await page.waitForTimeout(300);
    var mid = await page.evaluate(function () { return { online: SADO.S.online, pending: SADO.S.pending }; });
    env.sim.lockBusy = false;
    await page.waitForFunction(function (rid) { return SADO.S.pending === 0; }, bz.rid, { timeout: 15000 });
    var stored = adm('getAreaData', { areaId: 'A-1' }).rooms.filter(function (x) { return x.roomId === bz.rid; })[0].status;
    assert(mid.online && mid.pending >= 1 && stored === 'met' && calls('sync') >= sy0 + 2, '混雑(BUSY)のときは送信待ちに残したまま、少し待って自動で送り直す。オフライン扱いにしない ' + JSON.stringify({ mid: mid, stored: stored, n: calls('sync') - sy0 }));
    T('混雑で書き込みの順番が取れないとき(BUSY)は、少し待って自動で送り直す(オフライン扱いにしない)');
    var cut = 0; await page.route('**/exec', function (route) { var b = route.request().postData() || ''; if (cut < 1 && /getAreaData/.test(b)) { cut++; return route.abort('failed'); } return route.continue(); });
    var ga0 = calls('getAreaData') + calls('getAreaDataMany');
    var rr = await page.evaluate(function () { return SADO.reloadCur().then(function () { return { ok: true, online: SADO.S.online }; }, function (e) { return { ok: false, msg: e.message, online: SADO.S.online }; }); });
    await page.unroute('**/exec');
    assert(cut === 1 && rr.ok && rr.online && calls('getAreaData') + calls('getAreaDataMany') > ga0, '通信が1回失敗しても、自動でやり直して読める ' + JSON.stringify(rr));
    T('読み込みの通信が失敗しても(電波はある)、少し待って自動でやり直す');
    await page.evaluate(function () { SADO.closeSheet(); });
    var bctx = await browser.newContext({ viewport: { width: 390, height: 780 } }), pb = await bctx.newPage(); hook(pb, 'boot');
    var acts = []; pb.on('request', function (rq) { if (/\/exec$/.test(rq.url())) { try { acts.push(JSON.parse(rq.postData() || '{}').action); } catch (e) {} } }); // このページの通信だけ数える
    await login(pb, 'worker1', 'pass1234'); await pb.waitForTimeout(4500);
    var dG = acts.filter(function (a) { return a === 'getAreaData'; }).length, dM = acts.filter(function (a) { return a === 'getAreaDataMany'; }).length;
    var pre = await pb.evaluate(function () { return Object.keys(SADO.S.data).length; });
    await bctx.close();
    assert(dM >= 1 && dG === 0 && pre >= 1, 'アプリを開いたときの先読みは、区域ごとではなく、まとめて1回ずつ読む ' + JSON.stringify({ getAreaData: dG, getAreaDataMany: dM, areas: pre, seq: acts }));
    T('アプリを開いたときの区域の先読みは、8区域ずつまとめて1回ずつ読む(区域ごとに同時に読まない)');
    var th = await page.evaluate(function () { localStorage.setItem('sado-prefs', JSON.stringify({ ui: '2' })); SADO.openMenu && SADO.openMenu('prefs'); return { ui: (function () { var p = JSON.parse(localStorage.getItem('sado-prefs')); document.documentElement.removeAttribute('data-ui'); return p.ui; })() }; });
    await page.reload(); await page.waitForFunction(function () { return window.SADO && SADO.S && SADO.S.user; });
    assert.equal(await page.evaluate(function () { return document.documentElement.getAttribute('data-ui'); }), '1', '以前テーマ2だった人はテーマ1になる');
    await page.evaluate(function () { SADO.openMenu('prefs'); }); await page.waitForTimeout(300);
    var segs = await page.evaluate(function () { return Array.from(document.querySelectorAll('[data-act=prefUi]')).map(function (b) { return b.textContent; }); });
    assert.deepEqual(segs, ['テーマ1', 'テーマ3']); T('テーマ2はなくなった(テーマ1・テーマ3だけ。テーマ2だった人はテーマ1で開く)');
    // ---- これまでの機能が壊れていないか(基本) ----
    await page.evaluate(function () { return SADO.selectArea('A-1'); }); var b1 = await page.evaluate(function () { var bs = SADO.bShapes(), id = Object.keys(bs)[1], d = SADO.S.data['A-1'], rm = d.rooms.filter(function (r) { return r.buildingId === id; })[0], st0 = rm.status; bs[id].fire('click'); var st1 = d.rooms.filter(function (r) { return r.buildingId === id; })[0].status; bs[id].fire('contextmenu'); return { changed: st0 !== st1, sheet: SADO.S.sheetBid === id }; });
    assert(b1.changed && b1.sheet, JSON.stringify(b1)); T('一軒家を押すと訪問状況が進み、長押しで詳細が開く(これまでどおり)');
  } catch (e) { console.log('  NG  ' + (e && e.stack || e)); errors.push('test failure'); }
  if (errors.length) console.log('\nエラー:\n' + errors.join('\n'));
  console.log('\n' + ok + ' 件OK' + (errors.length ? '、失敗あり' : ''));
  await browser.close(); S.srv.close(); process.exit(errors.length ? 1 : 0);
})();
