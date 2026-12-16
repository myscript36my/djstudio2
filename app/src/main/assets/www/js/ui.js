/* DJ Studio 2.7 – touch UI for Android phones and tablets */
var UI = (function () {
  var E = Engine, DK = E.decks;
  var LET = ['A', 'B', 'C', 'D'], COL = ['#00c3ff', '#ff8a00', '#38d838', '#e040fb'];
  var SEGC = { intro: '#3d8bff', build: '#ffd23d', drop: '#ff3d6e', groove: '#ff9a3d', break: '#9b6bff', outro: '#3dc9ff' };
  var HOTC = ['#28e214', '#e6282c', '#ff8a00', '#ffe014', '#00c3ff', '#7070ff', '#ff4fd8', '#ffffff'];
  var BEATS = [1 / 16, 1 / 8, 0.25, 0.5, 0.75, 1, 2, 4, 8], BEATL = ['1/16', '1/8', '1/4', '1/2', '3/4', '1', '2', '4', '8'];
  var RANGES = [0.06, 0.10, 0.16, 0.5], JUMPS = [1, 2, 4, 8, 16, 32], COLORS = ['filter', 'space', 'dubecho', 'sweep', 'noise', 'crush'];
  var COLOR_PARAM = { filter: 'Rezonancia', space: 'Lecsengés', dubecho: 'Visszacsatolás', sweep: 'Sebesség', noise: 'Zaj színe', crush: 'Bitmélység' };
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function fmt(s) { if (!(s >= 0)) return '0:00'; s = Math.floor(s); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }
  function toast(t, ms) { var e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(function () { e.style.display = 'none'; }, ms || 2300); }
  function buzz() { if (S.vib === '1' && navigator.vibrate) try { navigator.vibrate(10); } catch (e) {} }

  var S = store('settings_m') || {};
  var DEF = { theme: 'rgb', color: 'filter', mt: '1', ag: '1', jog: 'nudge', vib: '1', zoomI: 3, cp: 0.5, lat: 'stable', dlPar: '2', autoOff: '0', expBpm: '1' };
  Object.keys(DEF).forEach(function (k) { if (S[k] == null) S[k] = DEF[k]; });
  function saveS() { store('settings_m', S); }
  E.setColorType(S.color); E.setColorParam(S.cp);
  DK.forEach(function (D) { D.keyLock = S.mt === '1'; });

  var side = [0, 1], sel = 0, shift = [false, false, false, false], stat = ['', '', '', ''], prog = [0, 0, 0, 0], loading = [false, false, false, false];
  var tabSel = ['hot', 'hot', 'hot', 'hot'];

  /* ---------- control registry ---------- */
  var C = {};
  function reg(id, o) { C[id] = o; }
  function btn(id, press, on, release) { reg(id, { type: 'btn', press: press, release: release, on: on }); }
  function knob(id, min, max, def, get, set) { reg(id, { type: 'knob', min: min, max: max, def: def, get: get, set: set }); }
  DK.forEach(function (D, d) {
    var p = 'd' + d + '.';
    btn(p + 'play', function () { E.resume(); D.toggle(); }, function () { return D.playing || !!D.special; });
    btn(p + 'cue', function () { E.resume(); D.cueDown(); }, function () { return !D.playing && D.buf && Math.abs(D.pos() - D.cue) < 0.02; }, function () { D.cueUp(); });
    btn(p + 'sync', function () {
      if (!D.an) { toast('Előbb tölts be egy számot'); return; }
      D.sync = !D.sync;
      if (D.sync) { if (D.isMaster) { var o = DK.filter(function (x) { return x !== D && x.an && x.playing; })[0]; if (o) E.setMaster(o); } if (!E.masterDeck() || E.masterDeck() === D) toast('Nincs másik deck, amihez igazodhatna'); D.doSync(true); }
      else { D.corr = 0; D.updateRate(); }
    }, function () { return D.sync; });
    btn(p + 'master', function () { if (D.an) E.setMaster(D); }, function () { return D.isMaster; });
    btn(p + 'quant', function () { D.quant = !D.quant; }, function () { return D.quant; });
    for (var h = 0; h < 8; h++) (function (h) { btn(p + 'hot' + h, function () { E.resume(); if (D.buf) D.hotCue(h, shift[d]); }, function () { return D.hot[h] != null; }); })(h);
    btn(p + 'loop', function () { D.autoLoop(); }, function () { return D.loopOn; });
    btn(p + 'loopHalf', function () { D.loopResize(0.5); }); btn(p + 'loopDouble', function () { D.loopResize(2); });
    btn(p + 'loopIn', function () { D.loopIn(); }, function () { return D.loopInPos != null && !D.loopOn; });
    btn(p + 'loopOut', function () { D.loopOut(); }); btn(p + 'reloop', function () { D.reloop(); });
    btn(p + 'jumpB', function () { D.beatJump(-1); }); btn(p + 'jumpF', function () { D.beatJump(1); });
    btn(p + 'jumpSize', function () { D.jumpBeats = JUMPS[(JUMPS.indexOf(D.jumpBeats) + 1) % JUMPS.length]; });
    btn(p + 'bendDown', function () { D.setBend(-0.04); }, null, function () { D.setBend(0); });
    btn(p + 'bendUp', function () { D.setBend(0.04); }, null, function () { D.setBend(0); });
    btn(p + 'range', function () { D.setRange(RANGES[(RANGES.indexOf(D.range) + 1) % RANGES.length]); });
    btn(p + 'pitch0', function () { if (!(D.sync && !D.isMaster)) D.setPitch(0); });
    btn(p + 'mt', function () { D.setKeyLock(!D.keyLock); }, function () { return D.keyLock; });
    btn(p + 'keyDown', function () { D.setKeyShift(D.keyShift - 1); }); btn(p + 'keyUp', function () { D.setKeyShift(D.keyShift + 1); });
    btn(p + 'key0', function () { D.setKeyShift(0); });
    btn(p + 'keySync', function () { if (!D.keySync()) toast('KEY SYNC-hez kell egy másik MASTER deck'); else toast(LET[d] + ' hangnem: ' + D.camelotNow()); });
    btn(p + 'grid', function () { openGrid(d); });
    /* STEM: vocal / drums / bass / melody */
    var stemPct = [null, null, null, null];
    function stemRun(pr) {
      if (!D.buf) { toast('Előbb tölts be egy számot'); return; }
      if (!window.Stems || !Stems.supported()) { toast('A sávbontáshoz frissítsd az Android System WebView-t', 3500); return; }
      var first = !Stems.has(D) && !Stems.busy(D);
      if (first) toast(LET[d] + ': sávbontás számítása… (egyszer kell számonként)', 2500);
      pr(function (f) { stemPct[d] = Math.round(f * 100); }).then(function () { if (first) toast(LET[d] + ': STEM kész', 1200); }, function (e) { toast(e && e.message ? e.message : String(e), 4000); }).then(function () { stemPct[d] = null; });
    }
    D.stemPct = function () { return stemPct[d]; };
    ['V', 'D', 'B', 'M'].forEach(function (k, i) {
      btn(p + 'stem' + k, function () { stemRun(function (cb) { return Stems.set(D, i, Stems.get(D, i) > 0.5 ? 0 : 1, cb); }); }, function () { return !window.Stems || Stems.get(D, i) > 0.5; });
    });
    btn(p + 'stemAca', function () { stemRun(function (cb) { return Stems.setAll(D, [1, 0, 0, 0], cb); }); });
    btn(p + 'stemInst', function () { stemRun(function (cb) { return Stems.setAll(D, [0, 1, 1, 1], cb); }); });
    btn(p + 'stemAll', function () { if (window.Stems && D.stem) Stems.setAll(D, [1, 1, 1, 1]); });
    reg(p + 'pitch', { type: 'sld', min: -1, max: 1, def: 0, get: function () { return D.pitch / D.range; }, set: function (v) { if (D.sync && !D.isMaster) { toast('SYNC bekapcsolva – a tempót a MASTER adja'); return; } D.setPitch(v * D.range); } });
    ['trim', 'hi', 'mid', 'low', 'filter'].forEach(function (k) { knob(p + k, -1, 1, 0, function () { return D.vals[k]; }, function (v) { D.setVal(k, v); }); });
    reg(p + 'fader', { type: 'vsld', min: 0, max: 1, def: 1, get: function () { return D.fader; }, set: function (v) { D.setFader(v); } });
    btn(p + 'fxType', function () { openFxPick(d); });
    btn(p + 'fxOn', function () { E.resume(); D.setFx({ on: !D.fxOn }); }, function () { return D.fxOn || (E.FX_ACTION[D.fxType] && !!D.special) || !!(D.slip && D.fxType === 'roll'); });
    reg(p + 'fxLevel', { type: 'sld', min: 0, max: 1, def: 0.5, get: function () { return D.fxLevel; }, set: function (v) { D.setFx({ level: v }); } });
    btn(p + 'fxBeatDown', function () { D.setFx({ beat: BEATS[Math.max(0, BEATS.indexOf(D.fxBeat) - 1)] }); });
    btn(p + 'fxBeatUp', function () { D.setFx({ beat: BEATS[Math.min(BEATS.length - 1, BEATS.indexOf(D.fxBeat) + 1)] }); });
    btn(p + 'xf', function () { D.xfAssign = D.xfAssign === 'A' ? 'THRU' : D.xfAssign === 'THRU' ? 'B' : 'A'; D.applyXf(); });
    btn(p + 'load', function () { selectDeck(d); openSheet('lib'); });
    btn(p + 'empty', function () { selectDeck(d); openSheet('lib'); });
    btn(p + 'swap', function () { swapSide(d); });
    btn(p + 'shift', function () { shift[d] = true; }, null, function () { shift[d] = false; });
    reg(p + 'jog', { type: 'rel', rel: function (v) {
      if (!D.buf) return;
      if (D.playing && S.jog === 'nudge') { D.setBend(clamp(v * 0.006, -0.3, 0.3)); clearTimeout(D.jogT); D.jogT = setTimeout(function () { D.setBend(0); }, 90); }
      else D.seek(D.pos() + v * 0.012);
    } });
  });
  reg('xfader', { type: 'sld', min: -1, max: 1, def: 0, get: function () { return E.getXfader(); }, set: function (v) { E.setXfader(v); } });
  var mvol = store('mvol_m'); if (mvol == null) mvol = 0.8; E.setMasterVol(mvol);
  knob('masterVol', 0, 1, 0.8, function () { return mvol; }, function (v) { mvol = v; E.setMasterVol(v); store('mvol_m', v); });
  knob('colorParam', 0, 1, 0.5, function () { return E.getColorParam(); }, function (v) { E.setColorParam(v); S.cp = v; saveS(); });
  btn('colorType', function () { setColor(COLORS[(COLORS.indexOf(S.color) + 1) % COLORS.length]); });
  btn('rec', function () {
    if (E.rec) { E.stopRec(); toast('Felvétel mentve a Letöltések mappába'); return; }
    if (!E.startRec()) toast('A felvétel ezen az eszközön nem támogatott', 3500); else toast('Felvétel indult');
  }, function () { return !!E.rec; });
  btn('lib', function () { openSheet('lib'); });
  btn('settings', function () { openSheet('settings'); });
  btn('help', function () { openSheet('help'); });
  btn('zoomIn', function () { S.zoomI = Math.min(Wave.ZOOMS.length - 1, S.zoomI + 1); saveS(); invalidate(); });
  btn('zoomOut', function () { S.zoomI = Math.max(0, S.zoomI - 1); saveS(); invalidate(); });
  btn('learn', function () { if (window.MIDI) { MIDI.toggleLearn(); closeSheets(); } }, function () { return window.MIDI && MIDI.learning; });
  reg('browse', { type: 'rel', rel: function (v) { browse(v > 0 ? 1 : -1); } });
  btn('browsePush', function () { if (!isOpen('lib')) openSheet('lib'); else loadFocused(sel); });
  function setColor(t) { S.color = t; saveS(); E.setColorType(t); toast('COLOR FX: ' + E.COLOR[t] + ' · PARAM = ' + COLOR_PARAM[t]); syncSettings(); }

  /* ---------- build UI ---------- */
  function deckHTML(d) {
    var p = 'd' + d + '.';
    function b(id, txt, cls) { return '<button class="b ' + (cls || '') + '" data-c="' + p + id + '">' + txt + '</button>'; }
    var h = '<div class="dh"><button class="dl" data-c="' + p + 'swap" style="background:' + COL[d] + '">' + LET[d] + '</button><div class="dt"><div class="tt">Üres deck</div><div class="ta">Koppints a ＋ gombra</div></div>' +
      '<div class="bpmw"><div class="bpm">–</div><div class="sub"><span class="pct">0.0%</span> · <span class="key">–</span></div></div><div class="tm">0:00</div></div>' +
      '<div class="prog"><div></div></div><canvas class="ov"></canvas><button class="empty" data-c="' + p + 'empty">＋ Szám betöltése a(z) ' + LET[d] + ' deckre</button>' +
      '<div class="dbody"><div class="jogw"><canvas class="jog" data-jog="' + d + '"></canvas></div><div class="ctl">' +
      '<div class="row">' + b('cue', 'CUE', 'cue big') + b('play', '▶', 'play big') + '</div>' +
      '<div class="row">' + b('sync', 'SYNC') + b('master', 'MASTER', 'mst') + b('quant', 'Q', 'sm') + b('grid', 'GRID', 'sm') + '</div>' +
      '<div class="tabs"><button class="tab on" data-tab="hot">HOT CUE</button><button class="tab" data-tab="loop">LOOP</button><button class="tab" data-tab="fx">FX</button><button class="tab" data-tab="tempo">TEMPO</button><button class="tab" data-tab="stem">STEM</button></div>' +
      '<div class="pane on" data-pane="hot"><div class="pads">';
    for (var i = 0; i < 8; i++) h += '<button class="pad" data-c="' + p + 'hot' + i + '">' + (i + 1) + '</button>';
    h += '</div></div>' +
      '<div class="pane" data-pane="loop"><div class="row">' + b('loopHalf', '½', 'sm') + b('loop', 'LOOP 4', 'lp') + b('loopDouble', '2×', 'sm') + b('loopIn', 'IN') + b('loopOut', 'OUT') + '</div>' +
      '<div class="row">' + b('jumpB', '◀◀') + b('jumpSize', '4 ütem') + b('jumpF', '▶▶') + b('reloop', 'EXIT') + '</div>' +
      '<div class="row">' + b('bendDown', '◁ lassít') + b('bendUp', 'gyorsít ▷') + '</div></div>' +
      '<div class="pane" data-pane="fx"><div class="row">' + b('fxType', 'ECHO ▾', 'fxn') + b('fxOn', 'FX ON', 'lp') + '</div>' +
      '<div class="row">' + b('fxBeatDown', '−', 'sm') + '<button class="b" data-c="' + p + 'fxBeatUp">3/4</button>' + b('fxBeatUp', '+', 'sm') + '</div>' +
      '<div class="row"><span class="lbl">SZINT</span><div class="sld" data-c="' + p + 'fxLevel"><div class="tr"></div><div class="th"></div></div></div></div>' +
      '<div class="pane" data-pane="tempo"><div class="row"><span class="lbl">TEMPO</span><div class="sld" data-c="' + p + 'pitch"><div class="tr"></div><div class="ctr"></div><div class="th"></div></div></div>' +
      '<div class="row">' + b('range', '±8%') + b('pitch0', '0%') + b('mt', 'MT', 'lp') + b('keySync', 'K-SYNC') + '</div>' +
      '<div class="row">' + b('keyDown', '♭ −') + b('key0', 'KEY 0') + b('keyUp', '♯ +') + '</div></div>' +
      '<div class="pane" data-pane="stem"><div class="row">' + b('stemV', 'VOKÁL', 'lp stm') + b('stemD', 'DOB', 'lp stm') + '</div>' +
      '<div class="row">' + b('stemB', 'BASSZUS', 'lp stm') + b('stemM', 'DALLAM', 'lp stm') + '</div>' +
      '<div class="row">' + b('stemAca', 'ACAPELLA') + b('stemInst', 'INSTR.') + b('stemAll', 'MIND') + '</div></div>' +
      '</div></div>';
    return h;
  }
  function stripHTML(d) {
    var p = 'd' + d + '.';
    function k(id, l) { return '<div class="kw"><div class="knob" data-c="' + p + id + '"><i></i></div><span>' + l + '</span></div>'; }
    return '<div class="sl" style="background:' + COL[d] + '">' + LET[d] + '</div><div class="kcol"><div class="ks">' + k('trim', 'TRIM') + k('hi', 'HI') + k('mid', 'MID') + k('low', 'LOW') + k('filter', 'COLOR') + '</div>' +
      '<div class="vfw"><div class="vsld" data-c="' + p + 'fader"><div class="tr"></div><div class="th"></div></div><div class="mt"><div></div></div></div></div>' +
      '<button class="b" data-c="' + p + 'xf" style="flex:none;width:100%;height:22px;font-size:10px;margin:4px 0 0">X: A</button>';
  }
  var deckEl = [], stripEl = [], R = [];
  DK.forEach(function (D, d) {
    var el = document.createElement('div'); el.className = 'deck isEmpty' + (d % 2 ? ' mirror' : ''); el.innerHTML = deckHTML(d);
    (d % 2 ? $('#slotR') : $('#slotL')).appendChild(el); deckEl.push(el);
    var st = document.createElement('div'); st.className = 'strip'; st.innerHTML = stripHTML(d); $('#strips').appendChild(st); stripEl.push(st);
    R.push({ bpm: $('.bpm', el), pct: $('.pct', el), key: $('.key', el), tm: $('.tm', el), tt: $('.tt', el), ta: $('.ta', el), prog: $('.prog', el), progIn: $('.prog div', el), ov: $('.ov', el), jog: $('.jog', el), mt: $('.mt div', st), ovImg: null, ovSig: '', jogSig: '' });
    el.addEventListener('pointerdown', function () { selectDeck(d); }, true);
    $$('.tab', el).forEach(function (t) { t.addEventListener('click', function () { tabSel[d] = t.getAttribute('data-tab'); $$('.tab', el).forEach(function (x) { x.classList.toggle('on', x === t); }); $$('.pane', el).forEach(function (pn) { pn.classList.toggle('on', pn.getAttribute('data-pane') === tabSel[d]); }); buzz(); setTimeout(function () { ctrlEls.forEach(function (o) { o.el._v = undefined; }); }, 0); }); });
    R[d].ov.addEventListener('pointerdown', function (e) { if (!D.buf) return; var r = this.getBoundingClientRect(); D.seek((e.clientX - r.left) / r.width * D.duration()); });
  });
  function swapSide(d) {
    var s = d % 2, cur = side[s], nd = cur === s ? s + 2 : s;
    side[s] = nd; applySides(); selectDeck(nd); toast(LET[nd] + ' deck', 900); buzz();
  }
  function applySides() {
    DK.forEach(function (D, d) { var vis = side.indexOf(d) >= 0; deckEl[d].classList.toggle('hide', !vis); stripEl[d].classList.toggle('hide', !vis); });
    invalidate(); setTimeout(resize, 0);
  }
  function selectDeck(d) {
    sel = d; deckEl.forEach(function (el, i) { el.classList.toggle('sel', i === d); el.style.borderTopColor = i === d ? COL[i] : 'transparent'; });
    if (side.indexOf(d) < 0) { side[d % 2] = d; applySides(); }
    renderLibMarks();
  }

  /* ---------- touch / pointer controls (multi-touch) ---------- */
  var scale = 1;
  function ctlOf(el) { return C[el.getAttribute('data-c')]; }
  var lastTap = {};
  document.addEventListener('pointerdown', function (e) {
    var el = e.target.closest ? e.target.closest('[data-c]') : null; if (!el) return;
    var c = ctlOf(el); if (!c) return; E.resume();
    var id = el.getAttribute('data-c');
    if (window.MIDI && MIDI.learning) { MIDI.learnTarget(id); e.preventDefault(); return; }
    var now = Date.now(), dbl = lastTap[id] && now - lastTap[id] < 300; lastTap[id] = now;
    if (c.type === 'btn') {
      buzz(); c.press(); el.classList.add('down');
      var lp = null;
      if (/\.hot\d$/.test(id)) { var d = +id.charAt(1), hn = +id.slice(-1); lp = setTimeout(function () { DK[d].hot[hn] = null; if (navigator.vibrate) try { navigator.vibrate([20, 40, 20]); } catch (x) {} toast('Hot cue ' + (hn + 1) + ' törölve', 1200); }, 600); }
      var up = function (ev) { if (ev.pointerId !== e.pointerId) return; clearTimeout(lp); el.classList.remove('down'); if (c.release) c.release(); document.removeEventListener('pointerup', up); document.removeEventListener('pointercancel', up); };
      document.addEventListener('pointerup', up); document.addEventListener('pointercancel', up);
      e.preventDefault(); return;
    }
    if ((c.type === 'knob' || c.type === 'sld' || c.type === 'vsld') && dbl && c.def != null) { c.set(c.def); buzz(); e.preventDefault(); return; }
    try { el.setPointerCapture(e.pointerId); } catch (x) {}
    if (c.type === 'knob') {
      var y0 = e.clientY, v0 = c.get(); el.classList.add('active');
      var mv = function (ev) { if (ev.pointerId !== e.pointerId) return; c.set(clamp(v0 + (y0 - ev.clientY) / scale / 130 * (c.max - c.min), c.min, c.max)); };
      var up2 = function (ev) { if (ev.pointerId !== e.pointerId) return; el.classList.remove('active'); el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up2); el.removeEventListener('pointercancel', up2); };
      el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up2); el.addEventListener('pointercancel', up2); e.preventDefault(); return;
    }
    if (c.type === 'sld' || c.type === 'vsld') {
      var tr = el.querySelector('.tr').getBoundingClientRect(), vert = c.type === 'vsld';
      // relative drag for tempo (no jump on touch), absolute for faders
      var rel = /\.pitch$/.test(id), sx = e.clientX, sy = e.clientY, sv = c.get();
      var mv2 = function (ev) {
        if (ev.pointerId !== e.pointerId) return;
        var x;
        if (rel) { var dx = (ev.clientX - sx) / tr.width; c.set(clamp(sv + dx * (c.max - c.min) * 0.5, c.min, c.max)); return; }
        x = vert ? 1 - clamp((ev.clientY - tr.top) / tr.height, 0, 1) : clamp((ev.clientX - tr.left) / tr.width, 0, 1);
        c.set(c.min + x * (c.max - c.min));
      };
      mv2(e);
      var up3 = function (ev) { if (ev.pointerId !== e.pointerId) return; el.removeEventListener('pointermove', mv2); el.removeEventListener('pointerup', up3); el.removeEventListener('pointercancel', up3); };
      el.addEventListener('pointermove', mv2); el.addEventListener('pointerup', up3); el.addEventListener('pointercancel', up3); e.preventDefault();
    }
  });
  /* jog wheels */
  $$('.jog').forEach(function (cv) {
    var d = +cv.getAttribute('data-jog'), D = DK[d];
    cv.addEventListener('pointerdown', function (e) {
      if (!D.buf) return; E.resume(); try { cv.setPointerCapture(e.pointerId); } catch (x) {}
      var r = cv.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2, a0 = Math.atan2(e.clientY - cy, e.clientX - cx), t0 = performance.now();
      D.jogTouch = true;
      var mv = function (ev) {
        if (ev.pointerId !== e.pointerId) return;
        var a = Math.atan2(ev.clientY - cy, ev.clientX - cx), da = a - a0; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI; a0 = a;
        var now = performance.now(), dt = Math.max(8, now - t0); t0 = now;
        if (D.playing && S.jog === 'nudge') { D.setBend(clamp(da / dt * 6, -0.25, 0.25)); clearTimeout(D.jogT); D.jogT = setTimeout(function () { D.setBend(0); }, 70); }
        else D.seek(D.pos() + da / (Math.PI * 2) * 1.8);
      };
      var up = function (ev) { if (ev.pointerId !== e.pointerId) return; D.jogTouch = false; cv.removeEventListener('pointermove', mv); cv.removeEventListener('pointerup', up); cv.removeEventListener('pointercancel', up); };
      cv.addEventListener('pointermove', mv); cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); e.preventDefault();
    });
  });
  /* waveform scrub + double tap zoom */
  var wv = $('#wave'), wx = wv.getContext('2d'), wTap = 0;
  wv.addEventListener('pointerdown', function (e) {
    var r = wv.getBoundingClientRect(), li = (e.clientY - r.top) < r.height / 2 ? 0 : 1, d = side[li], D = DK[d];
    var now = Date.now(); if (now - wTap < 300) { S.zoomI = (S.zoomI + 1) % Wave.ZOOMS.length; saveS(); invalidate(); toast('Nagyítás ' + (S.zoomI + 1) + '/' + Wave.ZOOMS.length, 800); return; } wTap = now;
    if (!D.buf) return; selectDeck(d); try { wv.setPointerCapture(e.pointerId); } catch (x) {}
    var x0 = e.clientX, p0 = D.pos(), was = D.playing, moved = false;
    var mv = function (ev) { if (ev.pointerId !== e.pointerId) return; if (!moved && Math.abs(ev.clientX - x0) > 6) { moved = true; if (was) D.pause(); } if (moved) D.seek(p0 - (ev.clientX - x0) / scale / Wave.ZOOMS[S.zoomI] * D.rate()); };
    var up = function (ev) { if (ev.pointerId !== e.pointerId) return; wv.removeEventListener('pointermove', mv); wv.removeEventListener('pointerup', up); wv.removeEventListener('pointercancel', up); if (moved && was) D.play(); };
    wv.addEventListener('pointermove', mv); wv.addEventListener('pointerup', up); wv.addEventListener('pointercancel', up);
  });

  /* ---------- layout / scaling ---------- */
  var app = $('#app'), RW = 1000, RH = 470, WH = 96, dpr = Math.min(2, window.devicePixelRatio || 1);
  function resize() {
    // phones/tablets: 1000 px wide virtual page; PC (Electron): a wider page at ~1.15× so a big monitor
    // shows more instead of giant controls
    var w = window.innerWidth, h = window.innerHeight, base = window.DJ_DESKTOP ? Math.max(1000, w / 1.15) : 1000;
    var s = w / base, rw = base, rh = h / s;
    if (rh < 470) { s = h / 470; rh = 470; rw = w / s; }
    scale = s; RW = rw; RH = rh;
    app.style.width = rw + 'px'; app.style.height = rh + 'px'; app.style.transform = 'scale(' + s + ')';
    var k = s * dpr;
    WH = Math.round(Math.min(240, 96 + Math.max(0, rh - 470) * 0.45)); // capped: tall / portrait screens (tablets, foldables) wv.style.height = WH + 'px';
    wv.width = Math.round(rw * k); wv.height = Math.round(WH * k);
    R.forEach(function (r, d) {
      var ow = r.ov.clientWidth || 300; r.ov.width = Math.round(ow * k); r.ov.height = Math.round(22 * k); r.ovSig = ''; r.ovImg = null;
      var jw = deckEl[d].querySelector('.dbody'), bh = jw.clientHeight || 160, bw = deckEl[d].clientWidth || 380, js = Math.max(90, Math.min(bh, bw * 0.44));
      r.jog.style.width = js + 'px'; r.jog.style.height = js + 'px'; r.jog.width = Math.round(js * k); r.jog.height = Math.round(js * k); r.jogSig = '';
    });
    DK.forEach(function (D, d) { if (D.an) prerenderOverview(d); });
    invalidate(); ctrlEls.forEach(function (o) { o.el._v = undefined; });
  }
  window.addEventListener('resize', function () { setTimeout(resize, 60); });

  /* ---------- drawing ---------- */
  var laneSig = [];
  function invalidate() { laneSig = []; R.forEach(function (r) { r.ovSig = ''; r.jogSig = ''; }); }
  function prerenderOverview(d) { var D = DK[d], r = R[d]; r.ovImg = D.an ? Wave.overview(D.an, D.duration(), S.theme, r.ov.width, r.ov.height) : null; r.ovSig = ''; }
  function drawLanes() {
    var k = scale * dpr, z = Wave.ZOOMS[S.zoomI];
    Wave.resetBudget(2);
    wx.setTransform(k, 0, 0, k, 0, 0);
    for (var li = 0; li < 2; li++) {
      var d = side[li], D = DK[d];
      var sig = d + '|' + RW + '|' + WH + '|' + S.theme + '|' + z + '|' + (d === sel) + '|' + stat[d] + '|' + (D.an ? Math.round(D.pos() * z / Math.max(0.05, Math.abs(D.rate())) * 2) + '|' + D.rate().toFixed(4) + '|' + D.cue + '|' + D.hot.join(',') + '|' + (D.loop ? D.loop.s + ':' + D.loop.e + D.loopOn : '') + D.loopInPos + D.isMaster + D.an.bpm + D.an.grid0 : 'e');
      if (laneSig[li] === sig) continue; laneSig[li] = sig;
      Wave.drawLane(wx, D, { W: RW, y: li * WH / 2, h: WH / 2, theme: S.theme, zoom: z, selected: d === sel, label: LET[d], color: COL[d], n: 4, stat: stat[d] || 'üres – koppints a ☰ Zenék gombra' });
    }
    wx.setTransform(1, 0, 0, 1, 0, 0);
  }
  function drawOverview(d) {
    var D = DK[d], r = R[d], c = r.ov, W = c.width, H = c.height, dur = D.duration() || 1, px = Math.round(D.pos() / dur * W);
    var sig = (D.an ? 1 : 0) + '|' + px + '|' + (D.loop ? D.loop.s + D.loopOn : '') + D.hot.join(',') + D.cue + S.theme;
    if (sig === r.ovSig) return; r.ovSig = sig;
    var g = c.getContext('2d'); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    if (!D.an || !r.ovImg) return;
    g.drawImage(r.ovImg, 0, 0);
    if (D.an.segs) D.an.segs.forEach(function (sg) { g.fillStyle = SEGC[sg.t] || '#555'; g.fillRect(sg.s / dur * W, H - Math.max(2, H * 0.12), Math.max(1, (sg.e - sg.s) / dur * W - 1), Math.max(2, H * 0.12)); });
    g.fillStyle = 'rgba(0,0,0,0.5)'; g.fillRect(0, 0, px, H);
    if (D.loop) { g.fillStyle = D.loopOn ? 'rgba(60,220,60,.4)' : 'rgba(150,150,150,.3)'; g.fillRect(D.loop.s / dur * W, 0, Math.max(3, (D.loop.e - D.loop.s) / dur * W), H); }
    for (var h = 0; h < 8; h++) if (D.hot[h] != null) { g.fillStyle = HOTC[h]; g.fillRect(D.hot[h] / dur * W, 0, 3, H * 0.4); }
    g.fillStyle = '#ff8a00'; g.fillRect(D.cue / dur * W, H * 0.6, 3, H * 0.4);
    g.fillStyle = '#fff'; g.fillRect(px - 1, 0, 3, H);
  }
  function drawJog(d) {
    var D = DK[d], r = R[d], c = r.jog, S2 = c.width; if (!S2) return;
    var ang = D.an ? (D.pos() * 0.5556 * Math.PI * 2) % (Math.PI * 2) : 0, bi = D.beatInBar(), ph = D.an ? D.phase() : 0;
    var sig = Math.round(ang * 60) + '|' + bi + '|' + Math.round(ph * 20) + '|' + (!!D.jogTouch) + (D.playing ? 1 : 0) + (D.an ? 1 : 0) + (D.loopOn ? 1 : 0);
    if (sig === r.jogSig) return; r.jogSig = sig;
    var g = c.getContext('2d'), m = S2 / 2, Rr = m - 2;
    g.clearRect(0, 0, S2, S2);
    var gr = g.createRadialGradient(m, m * 0.85, Rr * 0.1, m, m, Rr); gr.addColorStop(0, '#30343b'); gr.addColorStop(1, '#14161a');
    g.fillStyle = gr; g.beginPath(); g.arc(m, m, Rr, 0, 7); g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.05)'; g.lineWidth = 1; for (var i = 0.45; i < 0.95; i += 0.06) { g.beginPath(); g.arc(m, m, Rr * i, 0, 7); g.stroke(); }
    g.strokeStyle = D.jogTouch ? '#fff' : COL[d]; g.lineWidth = Rr * 0.07; g.beginPath(); g.arc(m, m, Rr * 0.95, 0, 7); g.stroke();
    if (D.an) { // beat-in-bar segments
      for (var s = 0; s < 4; s++) { g.strokeStyle = s === bi && (D.playing || D.special) ? (s === 0 ? '#ff3b3b' : '#fff') : 'rgba(255,255,255,0.12)'; g.lineWidth = Rr * 0.06; g.beginPath(); g.arc(m, m, Rr * 0.82, -Math.PI / 2 + s * Math.PI / 2 + 0.06, -Math.PI / 2 + (s + 1) * Math.PI / 2 - 0.06); g.stroke(); }
    }
    g.save(); g.translate(m, m); g.rotate(ang);
    g.fillStyle = '#e8e8e8'; g.fillRect(-Rr * 0.025, -Rr * 0.92, Rr * 0.05, Rr * 0.32); g.restore();
    g.fillStyle = D.loopOn ? '#2ecc40' : '#0b0c0f'; g.beginPath(); g.arc(m, m, Rr * 0.3, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.font = 'bold ' + Math.round(Rr * 0.26) + 'px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(LET[d], m, m + 1);
  }
  var ctrlEls = [];
  function collect() { ctrlEls = $$('[data-c]').map(function (el) { return { el: el, c: C[el.getAttribute('data-c')], id: el.getAttribute('data-c') }; }); }
  function setText(el, t) { if (el._tx !== t) { el._tx = t; el.textContent = t; } }
  var frame = 0, avgDt = 16, lastTs = 0, slow = false;
  function refresh(ts) {
    requestAnimationFrame(refresh);
    if (lastTs) avgDt = avgDt * 0.95 + (ts - lastTs) * 0.05; lastTs = ts; frame++;
    slow = avgDt > 26; if (slow && frame % 2) return;
    try { drawLanes(); } catch (e) { if (!refresh.e) { refresh.e = 1; console.error(e); } }
    side.forEach(function (d) { drawJog(d); });
    if (frame % (slow ? 4 : 2)) return;
    var m = E.masterDeck();
    side.forEach(function (d) {
      var D = DK[d], r = R[d];
      drawOverview(d);
      var empty = !D.buf && !loading[d]; if (deckEl[d]._e !== empty) { deckEl[d]._e = empty; deckEl[d].classList.toggle('isEmpty', empty); }
      setText(r.bpm, D.an ? D.bpmNow().toFixed(1) : '–');
      var pc = D.pitch * 100; setText(r.pct, (pc >= 0 ? '+' : '') + pc.toFixed(1) + '%');
      var cam = D.camelotNow(); setText(r.key, D.an ? cam + (D.keyShift ? (D.keyShift > 0 ? ' +' : ' ') + D.keyShift : '') + (D.an.energy ? ' · E' + D.an.energy : '') : '–');
      var ref = DK[sel] !== D ? DK[sel] : m, kc = D.an && ref && ref.an && ref !== D ? (E.compat(cam, ref.camelotNow()) ? '#3e3' : '#e66') : '#7fd';
      if (r.key._c !== kc) { r.key._c = kc; r.key.style.color = kc; }
      var rem = D.duration() - D.pos(); setText(r.tm, D.buf ? '-' + fmt(rem) : '0:00');
      var warn = !!(D.buf && D.playing && rem < 30 && frame % 30 < 15); if (r.tm._w !== warn) { r.tm._w = warn; r.tm.classList.toggle('warn', warn); }
      if (loading[d] || stat[d]) setText(r.ta, stat[d] || '');
      var pv = loading[d] ? 'visible' : 'hidden'; if (r.prog._v !== pv) { r.prog._v = pv; r.prog.style.visibility = pv; }
      if (loading[d]) r.progIn.style.width = Math.round(prog[d] * 100) + '%';
      var lv = Math.min(100, Math.round(D.level() * 100)); if (r.mt._l !== lv) { r.mt._l = lv; r.mt.style.height = lv + '%'; r.mt.style.background = lv > 95 ? '#f33' : lv > 70 ? '#ee2' : '#2c2'; }
    });
    var ml = Math.min(100, Math.round(E.masterLevel() * 100)), mm = $('#mMeter div'); if (mm._l !== ml) { mm._l = ml; mm.style.height = ml + '%'; mm.style.background = ml > 95 ? '#f33' : ml > 70 ? '#ee2' : '#2c2'; }
    ctrlEls.forEach(function (o) {
      var c = o.c, el = o.el; if (!c) return;
      var dI = o.id.charAt(0) === 'd' && o.id.charAt(2) === '.' ? +o.id.charAt(1) : -1;
      if (dI >= 0 && side.indexOf(dI) < 0) return;
      if (c.type === 'btn') {
        var on = c.on ? !!c.on() : false; if (el._on !== on) { el._on = on; el.classList.toggle('on', on); }
        var D = dI >= 0 ? DK[dI] : null, k = o.id.slice(3), txt = null;
        if (D) {
          if (k === 'loop') txt = 'LOOP ' + (D.loopBeats < 1 ? '1/' + Math.round(1 / D.loopBeats) : D.loopBeats);
          else if (k === 'range') txt = D.range === 0.5 ? 'WIDE' : '±' + Math.round(D.range * 100) + '%';
          else if (k === 'fxType') txt = E.FX[D.fxType] + ' ▾';
          else if (k === 'fxBeatUp' && el.textContent !== '+') txt = BEATL[BEATS.indexOf(D.fxBeat)] + ' ütem';
          else if (k === 'xf') txt = 'X: ' + D.xfAssign;
          else if (k === 'jumpSize') txt = D.jumpBeats + ' ütem';
          else if (k === 'play') txt = D.playing ? '❚❚' : '▶';
          else if (k.indexOf('stem') === 0 && k.length === 5) { var sp = D.stemPct && D.stemPct(); txt = (sp != null ? sp + '% ' : '') + { V: 'VOKÁL', D: 'DOB', B: 'BASSZUS', M: 'DALLAM' }[k.charAt(4)]; }
          else if (k.indexOf('hot') === 0) { var hn = +k.slice(3), set = D.hot[hn] != null; if (el._set !== set) { el._set = set; el.classList.toggle('set', set); el.style.background = set ? HOTC[hn] : ''; } }
        } else if (o.id === 'colorType') txt = 'COLOR: ' + E.COLOR[S.color];
        if (txt != null) setText(el, txt);
      } else if (c.type === 'knob') {
        var v = c.get(); if (el._v !== v) { el._v = v; el.firstChild.style.transform = 'rotate(' + ((v - c.min) / (c.max - c.min) * 270 - 135) + 'deg)'; el.classList.toggle('mod', Math.abs(v - c.def) > 0.02); el.classList.toggle('kill', c.min === -1 && v <= -0.99); }
      } else if (c.type === 'sld' || c.type === 'vsld') {
        var v2 = c.get(), x = clamp((v2 - c.min) / (c.max - c.min), 0, 1);
        if (el._v !== v2 && el.clientWidth) { el._v = v2; var th = el.querySelector('.th'); if (c.type === 'vsld') { var hh = el.clientHeight - 20; th.style.top = (10 + (1 - x) * hh) + 'px'; } else { var tw = el.clientWidth - 20; th.style.left = (10 + x * tw) + 'px'; } }
      }
    });
  }

  /* ---------- sheets ---------- */
  function isOpen(id) { return $('#' + id).classList.contains('show'); }
  function closeSheets() { $$('.sheet').forEach(function (s) { s.classList.remove('show'); }); if (typeof pv !== 'undefined' && pv) stopPrev(); }
  function openSheet(id) { closeSheets(); $('#' + id).classList.add('show'); if (id === 'settings') syncSettings(); if (id === 'lib') { renderLibMarks(); updDlMarks(); } if (id === 'settings') updStor(); buzz(); }
  $$('[data-close]').forEach(function (b) { b.addEventListener('click', function () { $('#' + b.getAttribute('data-close')).classList.remove('show'); }); });

  /* FX picker */
  var fxDeck = 0;
  function openFxPick(d) {
    fxDeck = d; var D = DK[d]; $('#fxPickT').textContent = 'Beat FX – ' + LET[d] + ' deck';
    $('#fxGrid').innerHTML = E.FX_ORDER.map(function (k) { return '<button class="fxc' + (D.fxType === k ? ' on' : '') + '" data-fx="' + k + '"><b>' + E.FX[k] + '</b><span>' + esc(E.FX_HELP[k]) + '</span></button>'; }).join('');
    $$('#fxGrid [data-fx]').forEach(function (b) { b.addEventListener('click', function () { DK[fxDeck].setFx({ type: b.getAttribute('data-fx') }); closeSheets(); toast(LET[fxDeck] + ' FX: ' + E.FX[b.getAttribute('data-fx')], 1200); }); });
    openSheet('fxPick');
  }
  /* grid editor */
  var gridDeck = 0, taps = [];
  function openGrid(d) { if (window.GridEd) { GridEd.open(d); return; } if (!DK[d].an) { toast('Előbb tölts be egy számot'); return; } gridDeck = d; openSheet('gridPanel'); updGrid(); }
  function updGrid() { var D = DK[gridDeck]; $('#gridT').textContent = 'Beatgrid – ' + LET[gridDeck] + ': ' + (D.meta ? D.meta.title : ''); $('#gridInfo').textContent = 'BPM: ' + D.an.bpm.toFixed(2) + ' · első ütem: ' + D.an.grid0.toFixed(3) + ' mp'; invalidate(); }
  $$('#gridPanel [data-g]').forEach(function (b) {
    b.addEventListener('click', function () {
      var D = DK[gridDeck], a = b.getAttribute('data-g'); if (!D.an) return; if (!D.an.orig) D.an.orig = { bpm: D.an.bpm, grid0: D.an.grid0 };
      var bl = D.beatLen();
      if (a === 'l5') D.gridShift(-0.005); else if (a === 'r5') D.gridShift(0.005); else if (a === 'l20') D.gridShift(-0.02); else if (a === 'r20') D.gridShift(0.02);
      else if (a === 'lb') D.gridShift(-bl); else if (a === 'rb') D.gridShift(bl); else if (a === 'half') D.setBpm(D.an.bpm / 2); else if (a === 'dbl') D.setBpm(D.an.bpm * 2);
      else if (a === 'm01') D.setBpm(D.an.bpm - 0.01); else if (a === 'p01') D.setBpm(D.an.bpm + 0.01); else if (a === 'here') D.gridHere();
      else if (a === 'reset') { D.an.bpm = D.an.orig.bpm; D.an.grid0 = D.an.orig.grid0; D.setBpm(D.an.bpm); }
      else if (a === 'tap') { var now = performance.now(); if (taps.length && now - taps[taps.length - 1] > 2000) taps = []; taps.push(now); if (taps.length > 8) taps.shift(); if (taps.length >= 4) D.setBpm(60000 / ((taps[taps.length - 1] - taps[0]) / (taps.length - 1)) / D.tempoRate()); b.textContent = 'TAP (' + taps.length + ')'; }
      buzz(); updGrid();
    });
  });
  /* settings */
  function syncSettings() { $$('#settings [data-set]').forEach(function (g) { var k = g.getAttribute('data-set'); $$('[data-v]', g).forEach(function (b) { b.classList.toggle('on', String(S[k]) === b.getAttribute('data-v')); }); }); }
  $$('#settings [data-set] [data-v]').forEach(function (b) {
    b.addEventListener('click', function () {
      var k = b.parentNode.getAttribute('data-set'), v = b.getAttribute('data-v');
      if (k === 'color') { setColor(v); return; }
      S[k] = v; saveS();
      if (k === 'theme') { DK.forEach(function (D, d) { prerenderOverview(d); }); invalidate(); }
      if (k === 'mt') DK.forEach(function (D) { D.setKeyLock(v === '1'); });
      if (k === 'lat') toast('A hang-puffer az app újraindítása után változik', 3000);
      syncSettings(); buzz();
    });
  });
  $('#midiReset').onclick = function () { if (window.MIDI) { MIDI.reset(); toast('MIDI alaphelyzet'); } };

  /* ---------- library: multi-source search, trends, offline downloads, preview ---------- */
  var libItems = [], libRaw = [], libNext = null, libLoader = null, sortMode = 0, onlyMatch = false, cache = {}, cacheKeys = [], analyzed = store('analyzed') || {}, curTab = '', deckTrack = [null, null, null, null], albumBack = null;
  var L = $('#libList'), dlq = document.createElement('div'); dlq.id = 'dlq'; L.parentNode.insertBefore(dlq, L);
  function meta(t) { return Sources.info(t); }
  /* BPM/key known for a track: own analysis > offline record > source metadata (Audius) */
  function anOf(t) {
    var m = meta(t), a = analyzed[m.id]; if (a) return a;
    var r = Offline.rec(m.id); if (r && r.an) return r.an;
    if (m.bpm || m.camelot) return { bpm: m.bpm, key: m.key, camelot: m.camelot, est: true };
    return null;
  }
  function remember(t, an, dur) {
    var m = meta(t);
    analyzed[m.id] = { bpm: an.bpm, key: an.key, camelot: an.camelot, loud: an.loud, energy: an.energy, ts: Date.now(), sc: t.local ? null : Sources.slim(t) };
    if (dur && analyzed[m.id].sc && !analyzed[m.id].sc.src) analyzed[m.id].sc.full_duration = dur * 1000;
    store('analyzed', analyzed);
  }
  function refCam() { var D = DK[sel]; return D.an ? D.camelotNow() : null; }
  function setTab(t) { curTab = t; albumBack = t ? null : albumBack; $$('#lib [data-tab]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === t); }); $('#genreBar').hidden = t !== 'trend'; dlq.style.display = t === 'offline' ? '' : 'none'; }
  function setInfo(s) { $('#libInfo').textContent = s || ''; }
  function camNum(c) { return c ? parseInt(c, 10) * 2 + (c.slice(-1) === 'B') : 99; }
  function bpmDist(a, b) { return Math.min(Math.abs(a - b), Math.abs(a * 2 - b), Math.abs(a / 2 - b)); }
  var SRC_L = { sc: 'SC', au: 'AUDIUS', ov: 'OPENVERSE', ia: 'ARCHIVE', ja: 'JAMENDO', url: 'LINK', local: 'SAJÁT' };
  function dlBtn(id) {
    var s = DL.stateOf(id), j = null;
    if (s === 'have') return ['✓', 'have'];
    if (s === 'dl') { DL.jobs().forEach(function (x) { if (x.id === id) j = x; }); return [Math.round((j ? j.p : 0) * 100) + '%', 'busy']; }
    if (s === 'wait') return ['…', 'busy'];
    if (s === 'ana') return ['⚙', 'busy'];
    if (s === 'err') return ['!', 'err'];
    return ['⬇', ''];
  }
  function renderLib(items, msg, append) {
    if (items) libRaw = append ? libRaw.concat(items) : items;
    if (!append) L.innerHTML = '';
    if (msg) { libItems = []; L.innerHTML = '<div class="msg">' + esc(msg) + '</div>'; return; }
    var rc = refCam(), arr = libRaw.slice(), D = DK[sel];
    if (onlyMatch && rc) arr = arr.filter(function (t) { var a = anOf(t); return a && a.camelot && E.compat(a.camelot, rc); });
    if (sortMode === 1) arr.sort(function (a, b) { var x = anOf(a), y = anOf(b); return ((x && x.bpm) || 999) - ((y && y.bpm) || 999); });
    if (sortMode === 2) arr.sort(function (a, b) { var x = anOf(a), y = anOf(b); return camNum(x && x.camelot) - camNum(y && y.camelot); });
    if (sortMode === 3 && D.an) {
      var bpm = D.an.bpm, sc = function (t) { var a = anOf(t); if (!a || !a.bpm) return 5000; return (a.camelot && rc && E.compat(a.camelot, rc) ? 0 : 1000) + bpmDist(a.bpm, bpm); };
      arr.sort(function (a, b) { return sc(a) - sc(b); });
    }
    var start = append && libItems.length && sortMode === 0 && !onlyMatch ? libItems.length : 0; if (!start) L.innerHTML = '';
    libItems = arr;
    if (curTab !== 'offline') setInfo(arr.length ? arr.length + ' találat' + (libNext ? ' · görgess a többiért' : '') : '');
    if (!arr.length) { L.innerHTML = '<div class="msg">' + (onlyMatch ? 'Nincs illő, már elemzett szám.' : curTab === 'offline' ? 'Még nincs letöltött szám. Keress, és nyomd meg a ⬇ gombot – a szám offline is elérhető lesz, BPM-mel és hangnemmel.' : 'Nincs találat.') + '</div>'; return; }
    var frag = document.createDocumentFragment(), off = curTab === 'offline';
    for (var i = start; i < arr.length; i++) {
      var t = arr[i], m = meta(t), a = anOf(t), r = document.createElement('div'), rec = Offline.rec(m.id), db = dlBtn(m.id);
      r.className = 'lr' + (m.album ? ' album' : ''); r.setAttribute('data-i', i); r.setAttribute('data-id', m.id);
      var btns = '<button class="ib pv">▶</button>';
      if (m.album) btns += '<button class="sb op">📂 Megnyitás</button>';
      else {
        if (!t.local) btns += off ? '' : '<button class="ib dl ' + db[1] + '">' + db[0] + '</button>';
        if (rec && rec.exportable) btns += '<button class="ib ex" title="Mentés a telefonra">💾</button>';
        if (off) btns += '<button class="ib rm" title="Törlés">🗑</button>';
        btns += LET.map(function (l, d) { return '<button class="ld" data-d="' + d + '" style="color:' + COL[d] + '">' + l + '</button>'; }).join('');
      }
      r.innerHTML = (m.art ? '<img loading="lazy" src="' + esc(m.art) + '" onerror="this.style.visibility=\'hidden\'">' : '<div class="ph"></div>') +
        '<span class="c1"><div><span class="dotw"></span>' + esc(m.title) + '</div><div class="a"><span class="src ' + m.src + '">' + (SRC_L[m.src] || '') + '</span>' + (rec ? '<span class="offm">⬇ </span>' : '') + esc(m.artist) + (m.genre ? ' · ' + esc(m.genre) : '') + (m.license ? ' · <span class="lic">' + esc(m.license) + '</span>' : '') + (rec && rec.size ? ' · ' + (rec.size / 1048576).toFixed(1) + ' MB' : '') + '</div></span>' +
        '<span class="c2">' + (a && a.bpm ? (a.bpm % 1 ? a.bpm.toFixed(1) : a.bpm) : '') + '</span><span class="c3' + (a && a.est ? ' est' : '') + '">' + (a && a.camelot ? a.camelot + ' ' + (a.key || '') : '') + '</span><span class="c4">' + (m.dur ? fmt(m.dur) : '') + '</span>' + btns;
      frag.appendChild(r);
    }
    L.appendChild(frag); renderLibMarks(); markPreview();
  }
  L.addEventListener('click', function (e) {
    var r = e.target.closest('.lr'); if (!r) { var bk = e.target.closest('.lback'); if (bk) closeAlbum(); return; }
    var t = libItems[+r.getAttribute('data-i')]; if (!t) return;
    var b = e.target.closest('button'), m = meta(t);
    if (b && b.classList.contains('pv')) { preview(t); return; }
    if (b && b.classList.contains('dl')) { queueDl(t); return; }
    if (b && b.classList.contains('ex')) { exportOne(m.id, b); return; }
    if (b && b.classList.contains('rm')) { removeOffline(m.id, b); return; }
    if (m.album) { openAlbum(t); return; }
    loadTrack(b && b.classList.contains('ld') ? +b.getAttribute('data-d') : sel, t);
  });
  function renderLibMarks() {
    var rc = refCam();
    $$('#libList .lr').forEach(function (r) {
      var t = libItems[+r.getAttribute('data-i')]; if (!t) return;
      var a = anOf(t), ok = rc && a && a.camelot && E.compat(a.camelot, rc);
      r.querySelector('.dotw').innerHTML = ok ? '<span class="dot"></span>' : ''; r.querySelector('.c3').classList.toggle('ok', !!ok);
      r.classList.toggle('loaded', DK.some(function (D) { return D.meta && D.meta.id === meta(t).id; }));
    });
  }
  function startList(loader, label) {
    libLoader = loader; libNext = null; renderLib(null, label || 'Betöltés…');
    loader(null).then(function (r) {
      if (libLoader !== loader) return; libNext = r.next; if (!r.items.length) renderLib(null, 'Üres – itt nincs mit mutatni (privát tartalomhoz jelentkezz be a 👤 Profil fülön).'); else renderLib(r.items);
      if (r.errs && r.errs.length) toast('Nem elérhető: ' + r.errs.join(' · '), 3500);
    }).catch(function (e) { if (libLoader === loader) renderLib(null, 'Hiba: ' + e.message + ' – ellenőrizd az internetet.'); });
  }
  var moreBusy = false;
  L.addEventListener('scroll', function () {
    if (moreBusy || !libNext || !libLoader || L.scrollTop + L.clientHeight < L.scrollHeight - 400) return;
    moreBusy = true; var ld = libLoader;
    ld(libNext).then(function (r) { if (libLoader !== ld) return; libNext = r.next; renderLib(r.items, null, true); }).catch(function () {}).then(function () { moreBusy = false; });
  });

  /* --- sources, filters --- */
  var srcOn = store('srcOn') || { sc: true, au: true, ov: true, ia: false, ja: false }; if (srcOn.ov == null) srcOn.ov = true;
  var F = store('filters') || {}; ['dur', 'genre', 'bpmMin', 'bpmMax', 'sort'].forEach(function (k) { if (F[k] == null) F[k] = { dur: 'any', sort: 'relevant' }[k] || ''; });
  function syncChips() { $$('#srcChips .chip').forEach(function (c) { c.classList.toggle('on', !!srcOn[c.getAttribute('data-src')]); }); }
  $$('#srcChips .chip').forEach(function (c) {
    c.addEventListener('click', function () {
      var k = c.getAttribute('data-src');
      if (k === 'ja' && !srcOn.ja && !Sources.hasJamendo()) { toast('Jamendo-hoz add meg az ingyenes client ID-t a ⚙ Beállításokban', 3500); return; }
      srcOn[k] = !srcOn[k]; store('srcOn', srcOn); syncChips(); buzz();
      if ($('#q').value.trim() && !curTab) doSearch();
    });
  });
  function syncFilters() {
    $('#fDur').value = F.dur; $('#fGenre').value = F.genre; $('#fBpmMin').value = F.bpmMin; $('#fBpmMax').value = F.bpmMax; $('#fSort').value = F.sort; $('#fDl').classList.toggle('on', !!F.dl);
    var n = (F.dur !== 'any') + !!F.genre + !!(F.bpmMin || F.bpmMax) + (F.sort !== 'relevant') + !!F.dl; $('#filtBtn').textContent = '⚙ Szűrők' + (n ? ' (' + n + ')' : ''); $('#filtBtn').classList.toggle('on', !!n);
  }
  function readFilters() { F.dur = $('#fDur').value; F.genre = $('#fGenre').value.trim(); F.bpmMin = $('#fBpmMin').value; F.bpmMax = $('#fBpmMax').value; F.sort = $('#fSort').value; store('filters', F); syncFilters(); }
  $('#genreList').innerHTML = Sources.GENRES.map(function (g) { return '<option value="' + esc(g) + '">'; }).join('');
  $('#filtBtn').onclick = function () { $('#filters').hidden = !$('#filters').hidden; };
  ['fDur', 'fSort'].forEach(function (id) { $('#' + id).addEventListener('change', function () { readFilters(); if ($('#q').value.trim() && !curTab) doSearch(); }); });
  ['fGenre', 'fBpmMin', 'fBpmMax'].forEach(function (id) { $('#' + id).addEventListener('change', readFilters); $('#' + id).addEventListener('keydown', function (e) { if (e.keyCode === 13) { readFilters(); this.blur(); doSearch(); } }); });
  $('#fDl').onclick = function () { F.dl = !F.dl; store('filters', F); syncFilters(); if ($('#q').value.trim() && !curTab) doSearch(); };
  $('#fReset').onclick = function () { F = { dur: 'any', genre: '', bpmMin: '', bpmMax: '', sort: 'relevant', dl: false }; store('filters', F); syncFilters(); };
  function opts() { return { sources: Object.keys(srcOn).filter(function (k) { return srcOn[k]; }), dur: F.dur, genre: F.genre, bpmMin: +F.bpmMin || 0, bpmMax: +F.bpmMax || 0, sort: F.sort, downloadable: !!F.dl }; }

  /* --- search, suggestions, history, links --- */
  var hist = store('qHist') || [];
  function addHist(q) { hist = [q].concat(hist.filter(function (x) { return x !== q; })).slice(0, 15); store('qHist', hist); }
  function doSearch(qv) {
    var q = (qv != null ? qv : $('#q').value).trim(); if (!q) return; if (qv != null) $('#q').value = q;
    hideSugg(); $('#q').blur(); addHist(q);
    if (Sources.isLink(q)) { openLink(q); return; }
    var o = opts(); if (!o.sources.length) { toast('Válassz legalább egy forrást'); return; }
    setTab(''); albumBack = null;
    startList(Sources.search(q, o), 'Keresés: „' + q + '” – ' + o.sources.map(function (n) { return Sources.NAMES[n]; }).join(', ') + '…');
  }
  function openLink(u) {
    setTab(''); albumBack = null; libLoader = null; renderLib(null, 'Link feloldása…');
    Sources.resolve(u).then(function (r) { if (r.lister) startList(r.lister, r.title); else { libNext = null; renderLib(r.items); setInfo(r.title + ' · ' + r.items.length + ' szám'); } })
      .catch(function (e) { renderLib(null, 'Hiba: ' + e.message); });
  }
  $('#qGo').onclick = function () { doSearch(); };
  var sugg = $('#sugg'), suggT = null, suggN = 0;
  function hideSugg() { sugg.style.display = 'none'; clearTimeout(suggT); suggN++; }
  function showSugg(list) {
    if (!list.length || document.activeElement !== $('#q')) { sugg.style.display = 'none'; return; }
    sugg.innerHTML = list.map(function (x) { return '<button class="' + (x.h ? 'h' : '') + '" data-q="' + esc(x.q) + '">' + esc(x.q) + '</button>'; }).join('');
    sugg.style.display = 'block';
  }
  function updSugg() {
    var q = $('#q').value.trim(), n = ++suggN, hl = hist.filter(function (h) { return !q || h.toLowerCase().indexOf(q.toLowerCase()) >= 0; }).slice(0, q ? 3 : 8).map(function (h) { return { q: h, h: 1 }; });
    showSugg(hl);
    if (q.length < 2 || Sources.isLink(q)) return;
    clearTimeout(suggT); suggT = setTimeout(function () { Sources.suggest(q).then(function (s) { if (n !== suggN) return; showSugg(hl.concat(s.filter(function (x) { return !hl.some(function (h) { return h.q === x; }); }).map(function (x) { return { q: x }; })).slice(0, 10)); }); }, 220);
  }
  $('#q').addEventListener('input', updSugg); $('#q').addEventListener('focus', updSugg);
  $('#q').addEventListener('blur', function () { setTimeout(function () { sugg.style.display = 'none'; }, 200); });
  $('#q').addEventListener('keydown', function (e) { if (e.keyCode === 13) doSearch(); });
  sugg.addEventListener('pointerdown', function (e) { var b = e.target.closest('button'); if (b) { e.preventDefault(); doSearch(b.getAttribute('data-q')); } });
  $('#pasteBtn').onclick = function () {
    var fb = function () { $('#q').focus(); toast('Illeszd be a linket a keresőmezőbe (hosszan nyomva → Beillesztés), majd 🔍', 3500); };
    try { navigator.clipboard.readText().then(function (t) { t = (t || '').trim(); if (!t) return fb(); $('#q').value = t; doSearch(); }, fb); } catch (e) { fb(); }
  };

  /* --- trend / charts --- */
  var trG = '', trT = 'week';
  function showTrend() {
    setTab('trend');
    $('#genreBar').innerHTML = ['week', 'month', 'year'].map(function (x) { return '<button class="chip tm' + (trT === x ? ' on' : '') + '" data-t="' + x + '">' + { week: 'Hét', month: 'Hónap', year: 'Év' }[x] + '</button>'; }).join('') + '<span class="gsep"></span>' +
      [''].concat(Sources.GENRES).map(function (g) { return '<button class="chip' + (trG === g ? ' on' : '') + '" data-g="' + esc(g) + '">' + esc(g || 'Mind') + '</button>'; }).join('');
    startList(Sources.trending(trG, trT, { dur: F.dur }), '🔥 Trend' + (trG ? ' – ' + trG : '') + '…');
  }
  $('#genreBar').addEventListener('click', function (e) { var b = e.target.closest('.chip'); if (!b) return; if (b.hasAttribute('data-t')) trT = b.getAttribute('data-t'); else trG = b.getAttribute('data-g'); showTrend(); });

  /* --- tracks that suit the selected deck --- */
  function showMatch() {
    setTab('match'); var D = DK[sel], t = deckTrack[sel];
    if (!D.an || !t) { renderLib(null, 'Tölts be egy számot a kiválasztott (' + LET[sel] + ') deckre – ehhez keresek hozzáillő, hasonló tempójú és hangnemű számokat.'); return; }
    if (t.local) { renderLib(null, 'Saját fájlhoz nem tudok online ajánlást adni. Tipp: „Csak illők” + Rendezés a Letöltve fülön.'); return; }
    if (sortMode !== 3) { sortMode = 3; $('#sortBtn').textContent = 'Rendezés: illő'; }
    startList(Sources.related(t, D.an), '🎯 Illő számok ehhez: ' + D.meta.title + ' (' + D.an.bpm + ' BPM · ' + D.camelotNow() + ')…');
  }

  /* --- SoundCloud likes / profile --- */
  // built-in default account: V1kt0r (soundcloud.com/myscript) – works at once, no lookup needed
  var DEFAULT_PROFILE = 'https://on.soundcloud.com/3obp2Cq6bhxWNvAFwZ';
  var DEFAULT_USER = { id: 307267, name: 'V1kt0r', permalink: 'myscript' };
  function getUser() {
    var u = store('user'); if (u) return Promise.resolve(u);
    u = { id: DEFAULT_USER.id, name: DEFAULT_USER.name, permalink: DEFAULT_USER.permalink }; store('user', u);
    // fetch the avatar / fresh name in the background; the list does not wait for it
    SC.api('/users/' + u.id).then(function (us) { var c = store('user'); if (c && c.id === us.id && !c.me) store('user', userRec(us)); }).catch(function () {});
    return Promise.resolve(u);
  }
  function userRec(us, me) { return { id: us.id, name: us.username, permalink: us.permalink, avatar: us.avatar_url, followers: us.followers_count, me: !!me }; }
  function netErr(e) { var m = e && e.message ? e.message : String(e); return /Failed to fetch|NetworkError|TypeError/.test(m) ? 'Nincs kapcsolat a SoundClouddal – ellenőrizd az internetet' : m === 'HTTP 404' ? 'Nem található' : m; }
  function showLikes() { setTab('likes'); renderLib(null, 'Kedvelt számok betöltése…'); getUser().then(function (u) { startList(SC.lister('/users/' + u.id + '/track_likes?limit=50', SC.likeTrack), u.name + ' kedvelt számai…' + (u.me ? '' : ' (a saját fiókodhoz: 👤 Profil → Bejelentkezés)')); }).catch(function () { showProfile('Az alapértelmezett profilt nem sikerült megnyitni. Jelentkezz be, vagy add meg a felhasználóneved.'); }); }
  /* 👤 profile: own account (login) or any public profile – tracks, likes, playlists, reposts, feed */
  function showProfile(msg) {
    setTab('profile'); var u = store('user'), logged = SC.hasToken(); libItems = []; libLoader = null; libNext = null;
    if (!u && !msg) { renderLib(null, 'Profil betöltése…'); getUser().then(function () { showProfile(); }, function (e) { showProfile('A profil nem tölthető be: ' + netErr(e) + '. Írd be a neved vagy a profil linkjét.'); }); return; }
    var canLogin = !!(window.AndroidBridge && AndroidBridge.scLogin);
    var h = '<div class="prof">' +
      '<div class="profHead">' + (u && u.avatar ? '<img src="' + esc(u.avatar) + '">' : '<div class="ph"></div>') +
      '<div class="c1"><div class="pn">' + esc(u ? u.name : 'Nincs profil kiválasztva') + '</div><div class="a">' + (u && u.permalink ? 'soundcloud.com/' + esc(u.permalink) + ' · ' : '') + (logged ? '🔐 Bejelentkezve a saját fiókodba' : u ? 'nyilvános profil (bejelentkezés nélkül csak a nyilvános dolgok látszanak)' : '') + '</div></div>' +
      (logged ? '<button class="sb" id="pOut">Kijelentkezés</button>' : canLogin ? '<button class="sb pri" id="pIn2">🔐 Bejelentkezés a SoundCloudba</button>' : '') + '</div>' +
      (msg ? '<div class="msg">' + esc(msg) + '</div>' : '') +
      (u ? '<div class="profBtns"><button class="sb" data-p="likes">♥ Kedveltek</button><button class="sb" data-p="tracks">🎵 Saját számok</button><button class="sb" data-p="lists">📃 Lejátszási listák</button><button class="sb" data-p="plikes">⭐ Kedvelt listák</button><button class="sb" data-p="reposts">🔁 Repostok</button>' + (logged ? '<button class="sb" data-p="feed">📰 Hírfolyam</button>' : '') + '</div>' : '') +
      (u && u.id !== DEFAULT_USER.id ? '<div class="profBtns"><button class="sb" id="pDef">↩ Vissza a saját profilomra (' + DEFAULT_USER.name + ')</button></div>' : '') +
      '<div class="profSet"><input class="txt" id="pIn" placeholder="profil keresése: név, felhasználónév vagy soundcloud.com/... link"><button class="sb pri" id="pSave">🔍 Keresés</button></div><div id="pRes"></div>' +
      (canLogin && !logged ? '<p class="hintl" style="padding:0 4px">Bejelentkezéssel a privát kedvelések, privát számok és listák is elérhetők. A Google-gombos belépés beágyazott oldalon nem működik – használd az e-mail + jelszó belépést (Google-fiókhoz a SoundCloud beállításaiban jelszót is megadhatsz).</p>' : '') +
      '</div>';
    $('#libList').innerHTML = h;
    var pick = function (us) { store('user', userRec(us, SC.hasToken() && u && u.me && u.id === us.id)); toast('Profil: ' + us.username); showProfile(); };
    var save = function () {
      var v = $('#pIn').value.trim(); if (!v) return; var box = $('#pRes'); box.innerHTML = '<div class="msg">Keresés…</div>';
      var isLink = /soundcloud\.com|^https?:/.test(v) || /^[a-z0-9_-]+$/.test(v);
      var direct = isLink ? SC.resolveProfile(v) : Promise.reject(new Error('név'));
      direct.then(pick).catch(function () {
        SC.api('/search/users?q=' + encodeURIComponent(v) + '&limit=20').then(function (d) {
          var us = (d.collection || []);
          if (!us.length) { box.innerHTML = '<div class="msg">Nincs ilyen nevű profil. Próbáld a profil linkjével (SoundCloud app → profil → Megosztás → Link másolása).</div>'; return; }
          box.innerHTML = '<div class="msg" style="padding:4px 6px">Melyik a tiéd?</div>' + us.map(function (x, i) {
            return '<div class="lr" data-u="' + i + '">' + (x.avatar_url ? '<img src="' + esc(x.avatar_url) + '">' : '<div class="ph"></div>') + '<span class="c1"><div>' + esc(x.username) + '</div><div class="a">soundcloud.com/' + esc(x.permalink) + ' · ' + (x.followers_count || 0) + ' követő · ' + (x.track_count || 0) + ' szám' + (x.city ? ' · ' + esc(x.city) : '') + '</div></span></div>';
          }).join('');
          $$('#pRes [data-u]').forEach(function (row) { row.onclick = function () { pick(us[+row.getAttribute('data-u')]); }; });
        }).catch(function (e) { box.innerHTML = '<div class="msg">Hiba: ' + esc(netErr(e)) + '</div>'; });
      });
    };
    $('#pSave').onclick = save; $('#pIn').addEventListener('keydown', function (e) { if (e.keyCode === 13) save(); });
    if ($('#pDef')) $('#pDef').onclick = function () { store('user', null); getUser().then(function () { showProfile(); }); };
    if ($('#pIn2')) $('#pIn2').onclick = function () { SC.login(); toast('Jelentkezz be – utána az ablak magától bezárul', 3500); };
    if ($('#pOut')) $('#pOut').onclick = function () { SC.logout(); toast('Kijelentkezve'); showProfile(); };
    $$('#libList [data-p]').forEach(function (b) { b.onclick = function () { profileList(b.getAttribute('data-p')); }; });
  }
  function profileList(kind) {
    var u = store('user'); if (!u) return showProfile();
    var base = '/users/' + u.id;
    if (kind === 'likes') return startList(SC.lister(base + '/track_likes?limit=50', SC.likeTrack), u.name + ' kedvelt számai…');
    if (kind === 'tracks') return startList(SC.lister(base + '/tracks?limit=50'), u.name + ' számai…');
    if (kind === 'reposts') return startList(SC.lister('/stream/users/' + u.id + '/reposts?limit=50', SC.streamTrack), u.name + ' repostjai…');
    if (kind === 'feed') return startList(SC.lister('/stream?limit=50', SC.streamTrack), 'Hírfolyam…');
    var path = kind === 'lists' ? base + '/playlists_without_albums?limit=50' : base + '/playlist_likes?limit=50';
    renderLib(null, 'Listák betöltése…');
    SC.page(path, function (x) { return x.playlist || (x.kind === 'playlist' ? x : null); }).then(function (r) {
      var L = $('#libList'); libItems = []; libLoader = null;
      if (!r.items.length) { L.innerHTML = '<div class="msg">Nincs lejátszási lista.</div>'; return; }
      L.innerHTML = '<div class="msg" style="padding:6px">Válassz listát:</div>' + r.items.map(function (pl, i) {
        var art = pl.artwork_url ? pl.artwork_url.replace('-large', '-t67x67') : '';
        return '<div class="lr" data-pl="' + i + '">' + (art ? '<img src="' + esc(art) + '">' : '<div class="ph"></div>') + '<span class="c1"><div>📃 ' + esc(pl.title) + '</div><div class="a">' + esc(pl.user ? pl.user.username : '') + ' · ' + (pl.track_count || 0) + ' szám' + (pl.sharing === 'private' ? ' · 🔒 privát' : '') + '</div></span></div>';
      }).join('');
      $$('#libList [data-pl]').forEach(function (row) { row.onclick = function () {
        var pl = r.items[+row.getAttribute('data-pl')]; renderLib(null, '„' + pl.title + '” betöltése…');
        SC.playlistTracks(pl.id).then(function (x) { libLoader = null; libNext = null; renderLib(x.tracks); toast('📃 ' + x.title + ' – ' + x.tracks.length + ' szám'); }).catch(function (e) { renderLib(null, 'Hiba: ' + e.message); });
      }; });
    }).catch(function (e) { renderLib(null, 'Hiba: ' + e.message); });
  }
  function showAnalyzed() {
    setTab('analyzed'); libLoader = null; libNext = null;
    var arr = Object.keys(analyzed).map(function (k) { return analyzed[k]; }).filter(function (a) { return a.sc; }).sort(function (a, b) { return b.ts - a.ts; });
    if (!arr.length) renderLib(null, 'Még nincs elemzett szám.'); else renderLib(arr.map(function (a) { return a.sc; }));
  }

  /* --- albums (archive.org) --- */
  function openAlbum(t) {
    var back = { raw: libRaw, loader: libLoader, next: libNext, tab: curTab, top: L.scrollTop };
    libLoader = null; libNext = null; renderLib(null, '📂 ' + t.title + ' megnyitása…');
    Sources.album(t.ident).then(function (r) {
      albumBack = back; renderLib(r.items); setInfo('📂 ' + r.title + ' · ' + r.items.length + ' szám');
      var bk = document.createElement('div'); bk.className = 'lback'; bk.textContent = '◀ Vissza · 📂 ' + r.title; L.insertBefore(bk, L.firstChild);
    }).catch(function (e) { albumBack = back; renderLib(null, 'Hiba: ' + e.message); });
  }
  function closeAlbum() { var b = albumBack; if (!b) return; albumBack = null; libLoader = b.loader; libNext = b.next; renderLib(b.raw); L.scrollTop = b.top; }

  /* --- downloads & offline library --- */
  function queueDl(t) {
    var r = DL.add(t, { analyze: true });
    if (r === 'have') { toast('Már letöltve – a ⬇ Letöltve fülön találod'); return; }
    if (r === 'album') { openAlbum(t); return; }
    if (r === 'queued') { toast('Már a sorban van'); return; }
    buzz(); updDlMarks();
  }
  function updDlMarks() {
    var n = DL.busy(); $('#dlBadge').textContent = n ? String(n) : '';
    $$('#libList .lr').forEach(function (r) { var b = r.querySelector('.dl'); if (!b) return; var s = dlBtn(r.getAttribute('data-id')); if (b.textContent !== s[0]) { b.textContent = s[0]; b.className = 'ib dl ' + s[1]; } });
    if (curTab === 'offline') renderQueue();
  }
  var lastDone = 0;
  DL.sub(function () {
    updDlMarks();
    var done = DL.jobs().filter(function (j) { return j.state === 'done'; }).length;
    if (done !== lastDone) { lastDone = done; if (curTab === 'offline') showOffline(true); else if (isOpen('lib')) renderLib(); }
  });
  function renderQueue() {
    var js = DL.jobs(); if (!js.length) { dlq.innerHTML = ''; return; }
    var ST = { wait: 'várakozik', dl: 'letöltés', ana: 'elemzés…', done: 'kész ✓', err: 'hiba', cancel: 'megszakítva' };
    dlq.innerHTML = js.map(function (j) {
      return '<div class="q" data-id="' + esc(j.id) + '"><span class="n">' + esc(j.title) + ' <i>' + esc(j.artist) + '</i></span><div class="bar"><div style="width:' + Math.round((j.state === 'done' ? 1 : j.p) * 100) + '%"></div></div><span class="st">' + (j.state === 'dl' ? Math.round(j.p * 100) + '%' : ST[j.state]) + (j.err ? ': ' + esc(j.err) : '') + '</span>' +
        (j.state === 'err' || j.state === 'cancel' ? '<button class="ib qr">↻</button>' : j.state === 'done' ? '' : '<button class="ib qc">✕</button>') + '</div>';
    }).join('') + (js.some(function (j) { return j.state === 'done' || j.state === 'err' || j.state === 'cancel'; }) ? '<button class="sb qclr">Befejezettek elrejtése</button>' : '');
  }
  dlq.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('qclr')) { DL.clearDone(); return; }
    var id = b.parentNode.getAttribute('data-id'); if (b.classList.contains('qc')) DL.cancel(id); else if (b.classList.contains('qr')) DL.retry(id);
  });
  function showOffline(keep) {
    var top = L.scrollTop; setTab('offline'); libLoader = null; libNext = null; renderQueue();
    var list = Offline.list(); renderLib(list.map(function (r) { return r.t; }));
    setInfo(list.length + ' szám · ' + (Offline.bytes() / 1048576).toFixed(0) + ' MB · offline is működik');
    if (keep) L.scrollTop = top;
  }
  function exportOne(id, b) {
    var o = b.textContent; b.textContent = '0%';
    DL.exportTrack(id, function (p) { b.textContent = Math.round(p * 100) + '%'; }).then(function (where) { toast('💾 Mentve: ' + where, 4000); }).catch(function (e) { toast(e.message, 4500); }).then(function () { b.textContent = o; });
  }
  function removeOffline(id, b) {
    if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = '?'; setTimeout(function () { b.classList.remove('sure'); b.textContent = '🗑'; }, 2500); toast('Koppints újra a törléshez', 1500); return; }
    Offline.del(id).then(function () { showOffline(true); });
  }
  $('#dlAllBtn').onclick = function () {
    var n = 0; libItems.forEach(function (t) { if (DL.add(t, { analyze: true }) === 'ok') n++; });
    toast(n ? '⬇ ' + n + ' szám a letöltési sorba' : 'Nincs új letölthető szám a listában'); updDlMarks();
  };

  /* --- preview (pre-listening without loading a deck) --- */
  var pv = $('#prev'), pvId = null, pvUrl = null, pvWarn = false;
  function markPreview() { $$('#libList .lr').forEach(function (r) { var b = r.querySelector('.pv'); if (b) { var on = r.getAttribute('data-id') === pvId; b.classList.toggle('on', on); b.textContent = on ? '■' : '▶'; } }); }
  function stopPrev() {
    if (!pv) return; try { pv.pause(); } catch (e) {} pv.removeAttribute('src'); try { pv.load(); } catch (e) {}
    if (pvUrl) { URL.revokeObjectURL(pvUrl); pvUrl = null; } pvId = null; $('#prevBar').classList.remove('show'); markPreview();
  }
  function preview(t) {
    var m = meta(t); if (m.album) { openAlbum(t); return; }
    if (pvId === m.id) { stopPrev(); return; }
    stopPrev(); pvId = m.id; markPreview(); $('#prevT').textContent = '▶ ' + m.title + ' – betöltés…'; $('#prevBar').classList.add('show');
    if (!pvWarn && DK.some(function (D) { return D.playing; })) { pvWarn = true; toast('Az előhallgatás a fő kimeneten szól – óvatosan élő mix közben!', 3500); }
    var p = Offline.has(m.id) ? Offline.getData(m.id).then(function (ab) { return (pvUrl = URL.createObjectURL(new Blob([ab], { type: Offline.rec(m.id).mime }))); })
      : t.local ? Promise.resolve(pvUrl = URL.createObjectURL(t.file)) : Sources.previewUrl(t);
    p.then(function (u) {
      if (pvId !== m.id) return; if (!u) throw new Error('nincs');
      pv.src = u; pv.volume = 0.9;
      pv.onloadedmetadata = function () { if (isFinite(pv.duration) && pv.duration > 90) pv.currentTime = pv.duration * 0.33; };
      return pv.play().then(function () { $('#prevT').textContent = '▶ ' + m.title; });
    }).catch(function () { if (pvId === m.id) { toast('Ehhez a számhoz nincs előhallgatás – töltsd be egy deckre'); stopPrev(); } });
  }
  pv.addEventListener('timeupdate', function () { if (pv.duration) $('#prevPos div').style.width = (pv.currentTime / pv.duration * 100) + '%'; });
  pv.addEventListener('ended', stopPrev);
  $('#prevPos').addEventListener('pointerdown', function (e) { var r = this.getBoundingClientRect(); if (pv.duration && isFinite(pv.duration)) pv.currentTime = (e.clientX - r.left) / r.width * pv.duration; });
  $('#prevStop').onclick = stopPrev;

  $$('#lib [data-tab]').forEach(function (b) {
    b.addEventListener('click', function () {
      var t = b.getAttribute('data-tab'); buzz();
      if (t === 'likes') showLikes(); else if (t === 'analyzed') showAnalyzed(); else if (t === 'trend') showTrend(); else if (t === 'match') showMatch(); else if (t === 'offline') showOffline(); else showProfile();
    });
  });
  $('#fileBtn').onclick = function () { $('#file').click(); };
  $('#file').addEventListener('change', function () { var f = [].slice.call(this.files || []); if (!f.length) return; setTab(''); libLoader = null; libNext = null; renderLib(f.map(function (x) { return { local: true, file: x, id: 'f:' + x.name + ':' + x.size, title: x.name.replace(/\.[^.]+$/, '') }; })); this.value = ''; });
  $('#sortBtn').onclick = function () { sortMode = (sortMode + 1) % 4; if (sortMode === 3 && !DK[sel].an) sortMode = 0; this.textContent = 'Rendezés: ' + ['alap', 'BPM', 'hangnem', 'illő'][sortMode]; renderLib(); };
  $('#matchBtn').onclick = function () { onlyMatch = !onlyMatch; this.classList.toggle('on', onlyMatch); if (onlyMatch && !refCam()) toast('A kiválasztott decken nincs elemzett szám'); renderLib(); };
  var anaRun = null;
  $('#anaBtn').onclick = function () {
    var btnEl = this;
    if (anaRun) { anaRun.stop = true; anaRun = null; btnEl.textContent = '⚡ Elemzés'; return; }
    var q = libRaw.filter(function (t) { var m = meta(t); return !m.album && !analyzed[m.id]; }); if (!q.length) { toast('Minden szám elemezve'); return; }
    var run = { stop: false }, i = 0; anaRun = run; toast('Háttérelemzés: ' + q.length + ' szám');
    (function next() {
      if (run.stop) return; if (i >= q.length) { anaRun = null; btnEl.textContent = '⚡ Elemzés'; toast('Elemzés kész'); return; }
      var t = q[i++]; btnEl.textContent = '■ ' + i + '/' + q.length;
      getAudio(t).then(function (x) { return E.decode(x.data); }).then(function (buf) { return Analysis.analyze(buf).then(function (an) { remember(t, an, buf.duration); if (window.GridLib) { var mm0 = meta(t); GridLib.record(mm0.id, mm0.title, mm0.artist, an, buf.duration); } var id = meta(t).id; if (Offline.has(id)) Offline.update(id, { an: { bpm: an.bpm, key: an.key, camelot: an.camelot } }); renderLib(); }); })
        .catch(function () {}).then(function () { setTimeout(next, 250); });
    })();
  };
  function browse(dir) { if (!isOpen('lib')) openSheet('lib'); var rows = $$('#libList .lr'); if (!rows.length) return; browse.i = clamp((browse.i == null ? -1 : browse.i) + dir, 0, rows.length - 1); rows.forEach(function (r, i) { r.style.outline = i === browse.i ? '2px solid #00c3ff' : ''; }); rows[browse.i].scrollIntoView({ block: 'nearest' }); }
  function loadFocused(d) { var rows = $$('#libList .lr'), r = rows[browse.i || 0]; if (r) loadTrack(d, libItems[+r.getAttribute('data-i')]); }
  function readFile(f) { return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(new Error('Fájl olvasási hiba')); }; fr.readAsArrayBuffer(f); }); }
  /* audio bytes for a track: own file > offline library > network */
  function getAudio(t, onP, onPartial) {
    var id = meta(t).id;
    if (t.local) return readFile(t.file).then(function (ab) { return { data: ab, offline: true }; });
    if (Offline.has(id)) return Offline.getData(id).then(function (ab) { if (onP) onP(1); return { data: ab, offline: true, snip: Offline.rec(id).snip }; });
    return Sources.download(t, onP, onPartial);
  }

  /* --- settings: downloads --- */
  $('#jaKey').value = store('jamendoId') || '';
  $('#jaSave').onclick = function () { store('jamendoId', $('#jaKey').value.trim()); toast($('#jaKey').value.trim() ? 'Jamendo bekapcsolva' : 'Jamendo kikapcsolva'); if (!$('#jaKey').value.trim()) { srcOn.ja = false; store('srcOn', srcOn); } syncChips(); };
  function updStor() {
    Offline.estimate().then(function (e) { $('#storInfo').textContent = Offline.list().length + ' szám · ' + (Offline.bytes() / 1048576).toFixed(0) + ' MB' + (e && e.quota ? ' (szabad: ~' + ((e.quota - (e.usage || 0)) / 1073741824).toFixed(1) + ' GB)' : ''); });
  }
  $('#offClear').onclick = function () {
    var b = this; if (!b.classList.contains('sure')) { b.classList.add('sure'); b.textContent = 'Biztos? Koppints újra'; setTimeout(function () { b.classList.remove('sure'); b.textContent = 'Összes törlése'; }, 3000); return; }
    Promise.all(Offline.list().map(function (r) { return Offline.del(r.id); })).then(function () { updStor(); toast('Offline könyvtár törölve'); b.classList.remove('sure'); b.textContent = 'Összes törlése'; });
  };
  $('#netTest').onclick = function () {
    var out = $('#netRes'); out.innerHTML = 'Tesztelés…';
    Sources.diag().then(function (rs) {
      out.innerHTML = '<span class="' + (NET.proxied ? 'ok' : '') + '">Natív hálózat: ' + (NET.proxied ? 'be' : 'ki (böngésző)') + '</span>' + rs.map(function (r) {
        return '<span class="' + (r.ok ? 'ok' : 'bad') + '">' + (r.ok ? '✓ ' : '✗ ') + esc(r.name) + ' ' + (r.ok ? r.ms + ' ms' : esc(r.err)) + '</span>';
      }).join('');
    });
  };
  syncChips(); syncFilters();
  Offline.ready.then(function () { if (isOpen('lib')) renderLibMarks(); });

  /* ---------- per-track memory ---------- */
  var mem = store('mem') || {}, memSig = ['', '', '', ''];
  function restoreMem(D) { var m = D.meta && mem[D.meta.id]; memSig[D.i] = ''; if (!m) return; if (m.hot && !m.auto) D.hot = m.hot.slice(0, 8); if (m.cue != null) { D.cue = m.cue; D.startPos = m.cue; } if (m.bpm && D.an && m.ed) { /* only hand-edited grids override the analysis */ D.an.orig = D.an.orig || { bpm: D.an.bpm, grid0: D.an.grid0 }; D.an.bpm = m.bpm; D.an.grid0 = m.grid0; } }
  setInterval(function () {
    var ch = false;
    DK.forEach(function (D, d) { if (!D.meta || !D.an) return; var sig = JSON.stringify([D.hot, D.cue, D.an.bpm, D.an.grid0]); if (sig !== memSig[d]) { if (memSig[d] !== '' || D.hot.some(function (x) { return x != null; })) { mem[D.meta.id] = { hot: D.hot, cue: D.cue, bpm: D.an.bpm, grid0: D.an.grid0, ed: !!D.an.orig, auto: JSON.stringify(D.hot) === D._autoHot, ts: Date.now() }; ch = true; } memSig[d] = sig; } });
    if (ch) { var ks = Object.keys(mem); if (ks.length > 300) { ks.sort(function (a, b) { return mem[a].ts - mem[b].ts; }); ks.slice(0, ks.length - 300).forEach(function (k) { delete mem[k]; }); } store('mem', mem); }
  }, 2000);

  function cacheSet(id, an) { cache[id] = an; cacheKeys.push(id); if (cacheKeys.length > 8) delete cache[cacheKeys.shift()]; }
  function loadTrack(d, t) {
    if (!t) return Promise.resolve(false); var D = DK[d];
    if (D.playing || D.special) { toast('A(z) ' + LET[d] + ' deck szól – előbb állítsd meg', 3000); return Promise.resolve(false); }
    if (loading[d]) { toast('A(z) ' + LET[d] + ' deck még tölt…'); return Promise.resolve(false); }
    E.resume(); buzz();
    if (side.indexOf(d) < 0) { side[d % 2] = d; applySides(); }
    closeSheets(); selectDeck(d);
    loading[d] = true; prog[d] = 0; var m = meta(t), r = R[d], keep = null;
    if (m.album) { loading[d] = false; openSheet('lib'); openAlbum(t); return Promise.resolve(false); }
    deckTrack[d] = t; stopPrev();
    r.tt.textContent = m.title; stat[d] = Offline.has(m.id) ? 'Offline betöltés…' : 'Letöltés…';
    var p = getAudio(t, function (f) { prog[d] = f * 0.7; stat[d] = 'Letöltés ' + Math.round(f * 100) + '%'; }).then(function (x) {
      if (x.snip) toast('Csak 30 mp-es előnézet (Go+ szám)', 4000);
      if (!x.offline && S.autoOff === '1') keep = { data: x.data.slice(0), mime: x.mime, snip: x.snip, track: x.track };
      return x.data;
    });
    var ok = false;
    return p.then(function (ab) { stat[d] = 'Dekódolás…'; prog[d] = 0.75; return E.decode(ab); })
      .then(function (buf) {
        var c = cache[m.id]; if (c && Math.abs(c.dur - buf.duration) < 1) return [buf, c];
        stat[d] = 'Elemzés…'; prog[d] = 0.85;
        return new Promise(function (z) { setTimeout(z, 30); }).then(function () { return Analysis.analyze(buf, function (s) { stat[d] = 'Elemzés: ' + s; prog[d] = Math.min(0.98, prog[d] + 0.04); }); })
          .then(function (an) { an.dur = buf.duration; cacheSet(m.id, an); return [buf, an]; });
      })
      .then(function (x) {
        var buf = x[0], an = x[1]; if (D.playing) throw new Error('A deck közben elindult');
        m.dur = buf.duration; D.load(buf, m, an); D.keyLock = S.mt === '1'; D.applyShift(); restoreMem(D);
        if (window.GridLib) GridLib.onLoad(D); // grid library: stored corrections + accuracy check
        // MI hot cues from the song structure (only when the track has no saved cues): 1 intro · 2 first drop · 3 break · 4 outro
        if (an.segs && !D.hot.some(function (x) { return x != null; })) { D.hot[0] = an.mixIn != null ? an.mixIn : null; D.hot[1] = an.drop; D.hot[2] = an.brk; D.hot[3] = an.outro; D._autoHot = JSON.stringify(D.hot); } else D._autoHot = null;
        if (S.ag === '1' && an.loud != null) D.setVal('trim', clamp(-10 - an.loud, -12, 12) / 12);
        prerenderOverview(d); Wave.prewarm(an, S.theme, Wave.ZOOMS[S.zoomI], D.pos()); invalidate();
        remember(t, an, m.dur);
        if (keep) { DL.keep(t, keep, { bpm: an.bpm, key: an.key, camelot: an.camelot, loud: an.loud }, m.dur); keep = null; }
        stat[d] = ''; r.tt.textContent = m.title; r.ta.textContent = m.artist; renderLibMarks();
        if (!E.masterDeck()) E.electMaster();
        toast(LET[d] + ': ' + an.bpm + ' BPM · ' + an.camelot); ok = true;
        if (window.AI && AI.onLoaded) AI.onLoaded(d, t);
      })
      .catch(function (e) { stat[d] = 'Hiba – próbáld újra'; toast('Betöltési hiba: ' + (e && e.message ? e.message : e), 4500); })
      .then(function () { loading[d] = false; prog[d] = 0; return ok; });
  }

  /* ---------- Android back button ---------- */
  window.onAndroidBack = function () {
    if (window.MIDI && MIDI.learning) { MIDI.toggleLearn(); return true; }
    if (albumBack && isOpen('lib')) { closeAlbum(); return true; }
    var open = $$('.sheet.show'); if (open.length) { closeSheets(); return true; }
    if (DK.some(function (D) { return D.playing; })) { toast('Kilépéshez előbb állítsd le a lejátszást'); return true; }
    return false;
  };
  document.addEventListener('keydown', function (e) { if (e.keyCode === 27) window.onAndroidBack(); if (e.keyCode === 32 && document.activeElement.tagName !== 'INPUT') { e.preventDefault(); C['d' + sel + '.play'].press(); } });
  document.addEventListener('visibilitychange', function () { if (!document.hidden) E.resume(); });

  /* ---------- init ---------- */
  collect(); applySides(); selectDeck(0); resize(); requestAnimationFrame(refresh);
  renderLib(null, 'Keress egyszerre a SoundCloudon, Audiuson, Archive.org-on és Jamendón, nézd meg a 🔥 Trendet, illessz be linket 📋, vagy válassz saját zenét (📁). A ⬇ gombbal offline könyvtárba töltheted a számokat.');
  SC.ensureCid().catch(function () {});
  setTimeout(function () { if (!store('seenHelp_m')) { store('seenHelp_m', 1); openSheet('help'); } }, 500);

  return { C: C, toast: toast, shift: shift, sel: function () { return sel; }, loadTrack: loadTrack, remember: remember,
    onScLogin: function (u) { toast('🔐 Bejelentkezve: ' + u.username, 3000); openSheet('lib'); showProfile(); },
    forgetGrid: function (id) { if (mem[id]) { mem[id].ed = false; store('mem', mem); } },
    selectDeck: selectDeck, openSheet: openSheet, closeSheets: closeSheets, isOpen: isOpen, collect: collect, esc: esc, buzz: buzz, LET: LET, COL: COL,
    meta: meta, analyzed: function () { return analyzed; }, libList: function () { return libRaw; }, isLoading: function (d) { return loading[d]; }, side: function () { return side.slice(); }, midiStatus: function (t, ok) { var s = $('#midiSt'); s.textContent = t; s.style.color = ok ? '#3e3' : ''; } };
})();
