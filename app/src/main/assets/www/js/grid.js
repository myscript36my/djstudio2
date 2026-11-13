/* DJ Studio 2.7 – PRO beatgrid editor
 * - zoomed 3-band waveform with beat / bar / phrase lines; drag to move the grid (or the playhead)
 * - beat stack: every kick overlaid on one beat window, shows exactly how early/late the grid is (ms)
 * - auto-fix: fits offset + tempo drift over the whole track (linear regression of kick positions)
 * - 2-point BPM (A/B anchors), exact BPM entry, fine steps down to 0.001 BPM and 1 ms, ×2 ÷2 ×1.5 ×⅔, TAP
 * - "beat here" / "bar 1 here", metronome click on the grid, undo, lock, reset to analysis */
var GridEd = (function () {
  var E = Engine, DK = E.decks, U = UI, LET = U.LET, ctx = E.ctx;
  var d = 0, undo = [], zoomBars = 2, dragMode = 'grid', metro = false, ptA = null, locks = store('gridlock') || {};
  function $(s) { return document.querySelector(s); }
  function $$(s) { return [].slice.call(document.querySelectorAll(s)); }
  function D() { return DK[d]; }
  function bl() { return 60 / D().an.bpm; }
  function bar() { return 4 * bl(); }
  function norm(g) { var b = bar(); g = ((g % b) + b) % b; return g; }
  function locked() { var x = D(); return !!(x.meta && locks[x.meta.id]); }
  function snap() { var a = D().an; return { bpm: a.bpm, grid0: a.grid0 }; }
  function push() { undo.push(snap()); if (undo.length > 60) undo.shift(); }
  function apply(bpm, g0, msg) {
    var x = D(); if (!x.an) return;
    if (locked()) { U.toast('🔒 A grid zárolva van – oldd fel a módosításhoz'); return; }
    push();
    if (!x.an.orig) x.an.orig = { bpm: x.an.bpm, grid0: x.an.grid0 };
    if (bpm != null && bpm !== x.an.bpm) x.setBpm(Math.round(bpm * 1000) / 1000);
    if (g0 != null) x.an.grid0 = norm(g0);
    if (msg) U.toast(msg, 1500);
    U.buzz(); info();
  }
  function shift(sec) { apply(null, D().an.grid0 + sec); }

  var el = document.createElement('div'); el.id = 'gridPro'; el.className = 'sheet';
  function b(id, t, cls) { return '<button class="sb ' + (cls || '') + '" data-g="' + id + '">' + t + '</button>'; }
  el.innerHTML = '<div class="shead"><h2 id="gpT">Beatgrid</h2><div class="sp"></div>' + b('play', '▶ / ❚❚') + b('metro', '♩ Metronóm') + b('undo', '↶ Vissza') + b('lock', '🔒 Zár') + '<button class="sb close" id="gpClose">✕</button></div>' +
    '<div class="gpBody">' +
    '<div class="gpTop"><div class="gpBpm"><span>BPM</span><input id="gpBpmIn" type="number" step="0.001" inputmode="decimal"><small id="gpInfo"></small></div>' +
    '<div class="gpCanv"><canvas id="gpWave"></canvas><div class="gpZoom">' + b('zout', '－') + '<span id="gpZl"></span>' + b('zin', '＋') + b('drag', 'Húzás: GRID', 'on') + '</div></div>' +
    '<div class="gpStackW"><canvas id="gpStack"></canvas><small id="gpOff">–</small></div></div>' +
    '<div class="grow"><span>Grid eltolása</span>' + b('l20', '◀◀ 20 ms') + b('l5', '◀ 5') + b('l1', '◀ 1') + b('r1', '1 ▶') + b('r5', '5 ▶') + b('r20', '20 ms ▶▶') + b('lb', '◀ 1 ütés') + b('rb', '1 ütés ▶') + '</div>' +
    '<div class="grow"><span>Tempó</span>' + b('m1', '−1') + b('m01', '−0.1') + b('m001', '−0.01') + b('m0001', '−0.001') + b('p0001', '+0.001') + b('p001', '+0.01') + b('p01', '+0.1') + b('p1', '+1') + '</div>' +
    '<div class="grow"><span>Arány / TAP</span>' + b('half', '÷2') + b('dbl', '×2') + b('x15', '×1.5') + b('x23', '×⅔') + b('round', 'Kerekítés') + b('tap', 'TAP') + '</div>' +
    '<div class="grow"><span>Igazítás</span>' + b('here', 'Ütés ide') + b('bar1', '1. ütem ide') + b('ptA', 'A pont') + b('ptB', 'B pont → BPM') + b('auto', '⚡ Auto-javítás', 'pri') + b('reset', 'Eredeti') + '</div>' +
    '<p class="hintl">Ütés-összerakó (jobb oldalt): minden kick egymásra rajzolva – ha a csúcsok a fehér vonalon vannak, a grid pontos. Az ⚡ Auto-javítás az egész számon méri a kickeket, és eltolást + tempót is javít. A pontos BPM-hez: A pont az elején egy kicknél, B pont a végén egy kicknél.</p>' +
    '</div>';
  $('#app').appendChild(el);
  $('#gpClose').onclick = function () { el.classList.remove('show'); };

  /* ---- measurements on the analysed low band (kick positions) ---- */
  function kickOffsets(fromBeat, toBeat) {
    var a = D().an, wf = a.wf, L = wf.low, rate = wf.rate, B = bl(), out = [];
    var thr = 0; for (var i = 0; i < L.length; i += 7) thr = Math.max(thr, L[i]); thr *= 0.45;
    for (var k = fromBeat; k < toBeat; k++) {
      var t = a.grid0 + k * B, s0 = Math.floor((t - 0.3 * B) * rate), s1 = Math.ceil((t + 0.3 * B) * rate), best = -1, bi = -1;
      if (s0 < 1 || s1 >= L.length - 1) continue;
      // onset = steepest rise of the full-band envelope (the kick's click lives in the mids/highs;
      // the low band alone rises 20-30 ms late on real kicks and would pull the grid late)
      var Mi = wf.mid, Hi = wf.high;
      for (var j = s0; j < s1; j++) { var dv = (L[j + 1] - L[j - 1]) + 0.8 * (Mi[j + 1] - Mi[j - 1]) + 0.8 * (Hi[j + 1] - Hi[j - 1]); if (dv > best) { best = dv; bi = j; } }
      var mx = 0; for (j = s0; j < s1; j++) mx = Math.max(mx, L[j]);
      if (bi >= 0 && mx >= thr && best > 6) out.push({ k: k, off: bi / rate - t });
    }
    return out;
  }
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[s.length >> 1] : 0; }
  function nearBeat() { var B = bl(), a = D().an, p = D().pos(); return Math.round((p - a.grid0) / B); }

  function autoFix() {
    var x = D(), a = x.an, B = bl(), nb = Math.floor((x.duration() - a.grid0) / B);
    var o = kickOffsets(0, nb); if (o.length < 16) { U.toast('Kevés kick a számban – használd az A/B pontot vagy a TAP-et'); return; }
    // robust line fit: offset(k) = c + s·k  (iterate, dropping outliers)
    var pts = o, c = 0, s = 0;
    for (var it = 0; it < 3; it++) {
      var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      pts.forEach(function (q) { sx += q.k; sy += q.off; sxx += q.k * q.k; sxy += q.k * q.off; });
      var den = n * sxx - sx * sx; s = den ? (n * sxy - sx * sy) / den : 0; c = (sy - s * sx) / n;
      var res = pts.map(function (q) { return Math.abs(q.off - (c + s * q.k)); }), md = median(res) * 2.5 + 0.002;
      pts = pts.filter(function (q, i) { return res[i] <= md; });
      if (pts.length < 12) break;
    }
    var newB = B + s, bpm = 60 / newB;
    if (Math.abs(bpm - a.bpm) > 1) bpm = a.bpm; // not a drift: keep tempo, fix offset only
    else if (Math.abs(bpm - Math.round(bpm)) < 0.015) bpm = Math.round(bpm);
    apply(bpm, a.grid0 + c, '⚡ Javítva: ' + (c * 1000 >= 0 ? '+' : '') + (c * 1000).toFixed(1) + ' ms · ' + bpm.toFixed(3) + ' BPM (' + pts.length + ' kick alapján)');
  }

  /* ---- metronome (clicks straight to the output, not into the recording) ---- */
  var metroNext = -1;
  setInterval(function () {
    if (!metro) return; var x = D(); if (!x.an || !x.playing || x.special) { metroNext = -1; return; }
    var a = x.an, B = bl(), r = x.rate(), now = ctx.currentTime;
    var trackNow = x.pos(), k = Math.ceil((trackNow - a.grid0) / B - 1e-6);
    if (metroNext > k) k = metroNext;
    for (; ; k++) {
      var tt = now + (a.grid0 + k * B - trackNow) / r; if (tt > now + 0.15) break;
      if (tt < now) continue;
      var o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = ((k % 4) + 4) % 4 === 0 ? 1760 : 1100;
      g.gain.setValueAtTime(0.0001, tt); g.gain.exponentialRampToValueAtTime(0.5, tt + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, tt + 0.04);
      o.connect(g); g.connect(ctx.destination); o.start(tt); o.stop(tt + 0.05);
      metroNext = k + 1;
    }
  }, 30);

  /* ---- buttons ---- */
  var taps = [];
  $$('#gridPro [data-g]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var g = btn.getAttribute('data-g'), x = D(), a = x.an; if (!a) return; var B = bl();
      switch (g) {
        case 'l20': shift(-0.02); break; case 'l5': shift(-0.005); break; case 'l1': shift(-0.001); break;
        case 'r1': shift(0.001); break; case 'r5': shift(0.005); break; case 'r20': shift(0.02); break;
        case 'lb': shift(-B); break; case 'rb': shift(B); break;
        case 'm1': apply(a.bpm - 1); break; case 'm01': apply(a.bpm - 0.1); break; case 'm001': apply(a.bpm - 0.01); break; case 'm0001': apply(a.bpm - 0.001); break;
        case 'p1': apply(a.bpm + 1); break; case 'p01': apply(a.bpm + 0.1); break; case 'p001': apply(a.bpm + 0.01); break; case 'p0001': apply(a.bpm + 0.001); break;
        case 'half': apply(a.bpm / 2); break; case 'dbl': apply(a.bpm * 2); break; case 'x15': apply(a.bpm * 1.5); break; case 'x23': apply(a.bpm * 2 / 3); break;
        case 'round': apply(Math.round(a.bpm)); break;
        case 'tap': { var now = performance.now(); if (taps.length && now - taps[taps.length - 1] > 2000) taps = []; taps.push(now); if (taps.length > 12) taps.shift(); if (taps.length >= 4) apply(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)) / x.tempoRate()); btn.textContent = 'TAP (' + taps.length + ')'; break; }
        case 'here': { var p = x.pos(), k = nearBeat(); apply(null, a.grid0 + (p - (a.grid0 + k * B)), 'Ütés a lejátszófejre igazítva'); break; }
        case 'bar1': { var p2 = x.pos(); apply(null, p2, '1. ütem = itt'); break; }
        case 'ptA': ptA = x.pos(); U.toast('A pont: ' + ptA.toFixed(3) + ' mp – most tekerj egy későbbi kickhez, és nyomd a B pontot', 3500); break;
        case 'ptB': {
          if (ptA == null) { U.toast('Előbb az A pont'); break; }
          var p3 = x.pos(), dt = p3 - ptA, n = Math.round(dt / B);
          if (Math.abs(dt) < 4 * B || n === 0) { U.toast('A két pont legyen legalább néhány ütemnyire'); break; }
          var nb2 = 60 * n / dt; apply(nb2, ptA, 'BPM ' + nb2.toFixed(3) + ' (' + n + ' ütés A és B között)'); ptA = null; break;
        }
        case 'auto': autoFix(); break;
        case 'reset': if (a.orig) apply(a.orig.bpm, a.orig.grid0, 'Eredeti grid'); break;
        case 'undo': { var u = undo.pop(); if (!u) { U.toast('Nincs mit visszavonni'); break; } x.setBpm(u.bpm); a.grid0 = u.grid0; info(); break; }
        case 'lock': if (x.meta) { if (locks[x.meta.id]) delete locks[x.meta.id]; else locks[x.meta.id] = 1; store('gridlock', locks); info(); } break;
        case 'metro': metro = !metro; metroNext = -1; btn.classList.toggle('on', metro); break;
        case 'play': E.resume(); x.toggle(); break;
        case 'zin': zoomBars = Math.max(0.5, zoomBars / 2); break; case 'zout': zoomBars = Math.min(16, zoomBars * 2); break;
        case 'drag': dragMode = dragMode === 'grid' ? 'seek' : 'grid'; btn.textContent = 'Húzás: ' + (dragMode === 'grid' ? 'GRID' : 'LEJÁTSZÓFEJ'); break;
      }
    });
  });
  var bin = $('#gpBpmIn');
  bin.addEventListener('change', function () { var v = parseFloat(String(bin.value).replace(',', '.')); if (v > 30 && v < 300) apply(v); else info(); });

  /* drag on the zoomed waveform */
  var wv = $('#gpWave');
  wv.addEventListener('pointerdown', function (e) {
    var x = D(); if (!x.an) return; try { wv.setPointerCapture(e.pointerId); } catch (z) {}
    var x0 = e.clientX, g0 = x.an.grid0, p0 = x.pos(), secPerPx = zoomBars * bar() / wv.clientWidth, pushed = false;
    function mv(ev) {
      if (ev.pointerId !== e.pointerId) return; var dx = ev.clientX - x0;
      if (dragMode === 'grid') { if (locked()) return; if (!pushed && Math.abs(dx) > 2) { push(); pushed = true; if (!x.an.orig) x.an.orig = { bpm: x.an.bpm, grid0: g0 }; } x.an.grid0 = norm(g0 + dx * secPerPx); info(); }
      else x.seek(Math.max(0, p0 - dx * secPerPx));
    }
    function up(ev) { if (ev.pointerId !== e.pointerId) return; wv.removeEventListener('pointermove', mv); wv.removeEventListener('pointerup', up); wv.removeEventListener('pointercancel', up); }
    wv.addEventListener('pointermove', mv); wv.addEventListener('pointerup', up); wv.addEventListener('pointercancel', up); e.preventDefault();
  });

  function info() {
    var x = D(), a = x.an; if (!a) return;
    $('#gpT').textContent = 'Beatgrid – ' + LET[d] + ': ' + (x.meta ? x.meta.title : '');
    if (document.activeElement !== bin) bin.value = a.bpm.toFixed(3);
    $('#gpInfo').textContent = '1. ütem: ' + a.grid0.toFixed(3) + ' mp' + (a.bpmConf != null ? ' · elemzés biztossága ' + Math.round(a.bpmConf * 100) + '%' : '') + (locked() ? ' · 🔒 zárolva' : '');
    $$('#gridPro [data-g=lock]')[0].classList.toggle('on', locked());
    $('#gpZl').textContent = zoomBars + ' ütem';
  }

  /* ---- drawing ---- */
  function fit(cv) { var dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr); if (W && (cv.width !== W || cv.height !== H)) { cv.width = W; cv.height = H; } return dpr; }
  function drawWave() {
    var x = D(), a = x.an, cv = wv; if (!a) return; var dpr = fit(cv), W = cv.width, H = cv.height, g = cv.getContext('2d');
    g.fillStyle = '#050608'; g.fillRect(0, 0, W, H);
    var wf = a.wf, rate = wf.rate, span = zoomBars * bar(), t0 = x.pos() - span / 2, spx = span / W, mid = H / 2;
    for (var px = 0; px < W; px++) {
      var t = t0 + px * spx, i0 = Math.floor(t * rate), i1 = Math.max(i0 + 1, Math.floor((t + spx) * rate)), lo = 0, mi = 0, hi = 0;
      if (i0 < 0 || i0 >= wf.low.length) continue;
      for (var i = i0; i < i1 && i < wf.low.length; i++) { lo = Math.max(lo, wf.low[i]); mi = Math.max(mi, wf.mid[i]); hi = Math.max(hi, wf.high[i]); }
      var hl = lo / 255 * mid * 0.95, hm = mi / 255 * mid * 0.75, hh = hi / 255 * mid * 0.5;
      g.fillStyle = '#1f6fff'; g.fillRect(px, mid - hl, 1, hl * 2);
      g.fillStyle = '#ff9a2e'; g.fillRect(px, mid - hm, 1, hm * 2);
      g.fillStyle = '#ffffff'; g.fillRect(px, mid - hh, 1, hh * 2);
    }
    var B = bl(), k0 = Math.ceil((t0 - a.grid0) / B), t1 = t0 + span;
    g.font = (10 * dpr) + 'px Arial';
    for (var k = k0; a.grid0 + k * B < t1; k++) {
      var gx = Math.round((a.grid0 + k * B - t0) / spx), kb = ((k % 4) + 4) % 4, phrase = ((k % 64) + 64) % 64 === 0;
      g.fillStyle = phrase ? '#ff3d6e' : kb === 0 ? '#ff4444' : 'rgba(255,255,255,0.55)';
      g.fillRect(gx - (kb === 0 ? dpr : 0), 0, kb === 0 ? 2 * dpr : dpr, H);
      if (kb === 0) { g.fillStyle = '#fff'; g.fillText(String(Math.floor(k / 4) + 1), gx + 3 * dpr, 11 * dpr); }
    }
    if (ptA != null) { var ax = (ptA - t0) / spx; g.fillStyle = '#2ecc40'; g.fillRect(ax - dpr, 0, 2 * dpr, H); g.fillText('A', ax + 3 * dpr, H - 4 * dpr); }
    g.fillStyle = '#ffd23d'; g.fillRect(W / 2 - dpr, 0, 2 * dpr, H);
  }
  var stackCache = { sig: '', off: 0 };
  function drawStack() {
    var x = D(), a = x.an, cv = $('#gpStack'); if (!a) return; var dpr = fit(cv), W = cv.width, H = cv.height, g = cv.getContext('2d');
    g.fillStyle = '#050608'; g.fillRect(0, 0, W, H);
    var B = bl(), wf = a.wf, rate = wf.rate, kc = nearBeat(), from = kc - 16, to = kc + 16, pre = 0.25 * B, len = B;
    g.strokeStyle = 'rgba(70,150,255,0.35)'; g.lineWidth = dpr;
    for (var k = from; k < to; k++) {
      var t = a.grid0 + k * B - pre; if (t < 0) continue;
      g.beginPath();
      for (var px = 0; px < W; px++) { var i = Math.floor((t + px / W * len) * rate); if (i >= wf.low.length) break; var y = H - Math.min(255, (wf.low[i] + wf.mid[i] + wf.high[i]) * 0.5) / 255 * H * 0.9; if (px) g.lineTo(px, y); else g.moveTo(px, y); }
      g.stroke();
    }
    var zx = pre / len * W; g.fillStyle = '#fff'; g.fillRect(zx - dpr, 0, 2 * dpr, H);
    var sig = a.grid0.toFixed(4) + a.bpm + kc;
    if (sig !== stackCache.sig) { stackCache.sig = sig; var o = kickOffsets(from, to); stackCache.off = o.length >= 4 ? median(o.map(function (q) { return q.off; })) : null; }
    var off = stackCache.off, el2 = $('#gpOff');
    if (off == null) { el2.textContent = 'kevés kick itt'; el2.style.color = '#888'; }
    else { var ms = off * 1000; el2.textContent = 'kick: ' + (ms >= 0 ? '+' : '') + ms.toFixed(1) + ' ms ' + (Math.abs(ms) < 3 ? '✓ pontos' : ms > 0 ? '(a grid korai)' : '(a grid késik)'); el2.style.color = Math.abs(ms) < 3 ? '#2ecc40' : Math.abs(ms) < 10 ? '#fc0' : '#f44';
      var ox = (pre + off) / len * W; g.fillStyle = '#ffd23d'; g.fillRect(ox - dpr / 2, 0, dpr, H); }
  }
  var raf = 0;
  function loop() { if (!el.classList.contains('show')) { raf = 0; return; } raf = requestAnimationFrame(loop); drawWave(); drawStack(); }
  function open(deck) {
    d = deck; if (!D().an) { U.toast('Előbb tölts be egy számot'); return; }
    undo = []; ptA = null; U.openSheet('gridPro'); info(); if (!raf) raf = requestAnimationFrame(loop);
  }
  return { open: open, autoFix: autoFix };
})();
