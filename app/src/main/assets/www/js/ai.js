/* DJ Studio 2.7 – MI asszisztens: smart track recommender, automix (beat-matched transitions with
 * bass swap) and Hungarian voice commands. Everything runs on the phone; no account or API key needed. */
var AI = (function () {
  var E = Engine, DK = E.decks, U = UI, LET = U.LET, esc = U.esc;
  var S = store('ai_m') || {};
  var DEF = { beats: 'auto', eq: '1', src: 'all', style: 'svetec', play: 'auto', fx: 'mid' };
  Object.keys(DEF).forEach(function (k) { if (S[k] == null) S[k] = DEF[k]; });
  function save() { store('ai_m', S); }
  function $(s) { return document.querySelector(s); }
  function $$(s) { return [].slice.call(document.querySelectorAll(s)); }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }
  var hist = {}, bad = {};

  /* ================= recommender ================= */
  function camParse(c) { return c ? { n: parseInt(c, 10), l: c.slice(-1) } : null; }
  function keyDist(c1, c2) {
    var a = camParse(c1), b = camParse(c2); if (!a || !b) return 9;
    var dn = Math.abs(a.n - b.n); dn = Math.min(dn, 12 - dn);
    if (a.l === b.l) return dn === 0 ? 0 : dn === 1 ? 1 : dn === 2 ? 2.5 : 4;
    return dn === 0 ? 1 : dn === 1 ? 2.5 : 4; // relative major/minor, diagonal
  }
  function bpmDiff(b1, b2) {
    if (!b1 || !b2) return 1;
    return Math.min(Math.abs(b2 / b1 - 1), Math.abs(b2 * 2 / b1 - 1), Math.abs(b2 / 2 / b1 - 1));
  }
  function refOf(d) {
    var D = DK[d]; if (!D || !D.an) return null;
    return { bpm: D.bpmNow() || D.an.bpm, cam: D.camelotNow ? D.camelotNow() : D.an.camelot, loud: D.an.loud, en: D.an.energy, id: D.meta && D.meta.id };
  }
  function score(ref, a) {
    if (!a) return { s: 0.2, why: ['még nincs elemezve'] };
    var why = [], bd = bpmDiff(ref.bpm, a.bpm), kd = keyDist(ref.cam, a.camelot);
    var sB = clamp(1 - bd / 0.08, 0, 1), sK = [1, 0.85, 0.5, 0.5, 0.15][Math.min(4, Math.floor(kd))] || 0;
    if (kd >= 9) sK = 0.3;
    var st = STYLES[S.style] || STYLES.classic, de = a.energy && ref.en ? a.energy - ref.en : null;
    var dl = a.loud != null && ref.loud != null ? a.loud - ref.loud : 0, sE = de != null ? 1 - Math.min(1, Math.abs(de - st.enStep) / 4) : 1 - Math.min(1, Math.abs(dl - 0.7) / 6);
    if (st.bpmUp && a.bpm && ref.bpm && a.bpm < ref.bpm * 0.97) sB *= 0.6; // hard techno keeps pushing the tempo
    if (st.bpmRange && a.bpm && (a.bpm < st.bpmRange[0] || a.bpm > st.bpmRange[1])) { sB *= 0.7; why.push('tempó a ' + st.bpmRange[0] + '–' + st.bpmRange[1] + ' sávon kívül'); }
    why.push((sK >= 0.85 ? '✓ ' : sK >= 0.5 ? '~ ' : '✗ ') + 'hangnem ' + (ref.cam || '?') + '→' + a.camelot);
    why.push((sB >= 0.75 ? '✓ ' : sB > 0.3 ? '~ ' : '✗ ') + 'BPM ' + Math.round(ref.bpm) + '→' + Math.round(a.bpm));
    if (de != null) why.push('energia ' + ref.en + '→' + a.energy); else if (a.loud != null && ref.loud != null) why.push(dl > 1 ? 'energia ↑' : dl < -1.5 ? 'energia ↓' : 'energia =');
    return { s: st.wB * sB + st.wK * sK + st.wE * sE, why: why };
  }
  function candidates() {
    var seen = {}, out = [], A = U.analyzed();
    U.libList().forEach(function (t) { var id = U.meta(t).id; if (!seen[id]) { seen[id] = 1; out.push(t); } });
    if (S.src === 'all') Object.keys(A).forEach(function (id) { var a = A[id]; if (a.sc && !seen[id]) { seen[id] = 1; out.push(a.sc); } });
    return out;
  }
  function recommend(d, n) {
    var ref = refOf(d), A = U.analyzed(), loaded = {};
    DK.forEach(function (D) { if (D.meta) loaded[D.meta.id] = 1; });
    var res = candidates().filter(function (t) { var id = U.meta(t).id; return !loaded[id] && !bad[id]; }).map(function (t) {
      var id = U.meta(t).id, a = A[id], sc = ref ? score(ref, a) : { s: a ? 0.5 : 0.2, why: [] };
      if (hist[id]) { sc.s -= 0.45; sc.why.push('már szólt'); }
      var ge = window.GridLib && GridLib.get(id); if (ge && ge.grade === 'unverifiable') { sc.s -= 0.12; sc.why.push('⚠ bizonytalan ritmus'); }
      return { t: t, id: id, a: a, s: sc.s, why: sc.why };
    });
    res.sort(function (x, y) { return y.s - x.s; });
    return res.slice(0, n || 8);
  }

  /* ================= automix ================= */
  /* Mixing styles. 'svetec' and 'kobosil' are modelled on how those DJs are known to mix (hard, fast,
   * filter + echo cuts vs. long, hypnotic EQ blends). They are style presets, not recordings. */
  var STYLES = {
    classic: { name: 'Klasszikus', play: 210, bars: 16, phrase: 8, wB: 0.42, wK: 0.43, wE: 0.15, enStep: 0.5, bpmUp: false, inAt: 'intro', glide: false,
      desc: 'Simított crossfade 16 ütem alatt, basszuscsere középen.' },
    svetec: { name: 'Svetec (hard techno)', play: 150, bars: 8, phrase: 8, wB: 0.38, wK: 0.27, wE: 0.35, enStep: 1, bpmUp: true, inAt: 'drop', glide: true,
      desc: 'Gyors, agresszív: 8 ütemes keverés, a bejövő DROP-ja a keverés végére esik, kemény basszusvágás ütemre, kimenő szám felüláteresztő szűrővel felhúzva és ECHO-val kivezetve, utána a tempó felfelé tolva.' },
    kobosil: { name: 'Schranz / Kobosil', play: 165, bars: 32, phrase: 8, wB: 0.45, wK: 0.15, wE: 0.4, enStep: 0.3, bpmUp: false, inAt: 'drop', glide: false, bpmRange: [145, 158],
      desc: 'Schranz / hardgroove: a számok loopokra épülnek, ezért hosszan egymásra rétegződnek (32 ütem ≈ 50 mp 150 BPM-en). Egyszerre mindig csak egy basszus szól, a csere a 16. ütemen, ütemre történik; a kimenő szám a végén ütős rétegként, szűrve megy ki. A tempó a set alatt egyenletes, a válogatás 145–158 BPM között lassan építi az energiát. Néha (minden 3–4. váltásnál) egy rövid, kemény vágás töri meg – feszültség és feloldás.' }
  };
  function style() { return STYLES[S.style] || STYLES.classic; }
  /* Schranz transition techniques. Lengths in bars; all steps are fractions of the blend, so they also work
   * with a manually chosen length (150 BPM: 4 bars = 6.4 s, 8 = 12.8 s, 16 = 25.6 s, 32 = 51.2 s, 64 = 102 s).
   * 'layer' is the normal schranz mix; the short ones are occasional tension breakers. */
  var KTECH = {
    layer: { name: 'Hosszú rétegzés', bars: 32 },
    cut:   { name: 'Basszusvágás', bars: 8 },
    loop:  { name: 'Loop-roll', bars: 8 },
    'throw': { name: 'Echo-kidobás', bars: 4 },
    slam:  { name: 'Szűrő-slam', bars: 16 }
  }, KORDER = ['layer', 'cut', 'loop', 'throw', 'slam'],
  KROT = ['layer', 'layer', 'layer', 'cut', 'layer', 'layer', 'slam', 'layer', 'layer', 'layer', 'loop', 'layer', 'layer', 'throw'];
  function ktech() { return S.ktech === 'rot' ? KROT[(AM.ti || 0) % KROT.length] : KTECH[S.ktech] ? S.ktech : 'layer'; }
  function mixBars() {
    if (S.beats !== 'auto' && S.beats) return S.beats; // the length buttons are bars
    return S.style === 'kobosil' ? KTECH[ktech()].bars : style().bars;
  }
  function mixBeats() { return mixBars() * 4; }
  var AM = { on: false, kaT: 0, started: {}, fxAt: {}, fxQ: null, fxDone: {}, fxN: 0, phase: 'idle', cur: null, nx: null, nextId: null, p: 0, cb0: 0, from: -1, to: 1, force: false, lastMsg: '', glide: null };
  function status(t) { AM.lastMsg = t; var el = $('#amStat'); if (el) el.textContent = t; }
  function playingDeck() {
    var m = E.masterDeck(); if (m && m.playing && m.an) return m;
    return DK.filter(function (D) { return D.playing && D.an; })[0] || null;
  }
  function partner(D) { var sd = U.side(); return DK[sd[0] === D.i ? sd[1] : sd[0]]; }
  function beatPos(D) { return (D.pos() - D.an.grid0) / D.beatLen(); }
  function setXfSides(cur, nx) {
    if (cur.xfAssign === 'THRU' || cur.xfAssign === nx.xfAssign || nx.xfAssign === 'THRU') { cur.xfAssign = cur.i % 2 ? 'B' : 'A'; nx.xfAssign = cur.xfAssign === 'A' ? 'B' : 'A'; cur.applyXf(); nx.applyXf(); }
    AM.from = cur.xfAssign === 'A' ? -1 : 1; AM.to = -AM.from;
  }
  function resetDeckFx(D) { D.setVal('low', 0); D.setVal('mid', 0); D.setVal('hi', 0); D.setMixFilter(10, 22000); }
  /* where (track seconds) the outgoing track should start the blend: its outro, snapped to a phrase */
  /* when the next track comes in. Pros do not wait for the very end: after ~2–3 minutes, once the track has
   * delivered its drop, they mix out at the next natural exit – a break, a groove section or the outro –
   * on a phrase line. 'play' is the target play time in seconds (setting: Számonkénti játékidő). */
  function playTarget() { return S.play === 'end' ? 0 : S.play && S.play !== 'auto' ? +S.play : style().play || 0; }
  function plannedStart(D, beats) {
    var a = D.an, bl = D.beatLen(), ph = style().phrase * 4, dur = D.duration();
    var latest = dur - (beats + 4) * bl, want = a.mixOut != null ? Math.min(a.mixOut, latest) : latest;
    var T = playTarget();
    if (T && D.meta) {
      var from = AM.started[D.meta.id] != null ? AM.started[D.meta.id] : 0, tt = T * Math.max(0.05, D.rate()); // track seconds
      var exits = (a.segs || []).filter(function (g) { return (g.t === 'break' || g.t === 'groove' || g.t === 'outro') && g.s >= from + tt * 0.75 && g.s <= latest; });
      if (a.drop != null) exits = exits.filter(function (g) { return g.s > a.drop; }); // never before the first drop has played
      if (exits.length && exits[0].s < want) want = exits[0].s;
      else if (from + tt < want) want = from + tt;
    }
    var k = Math.floor((want - a.grid0) / (ph * bl) + 1e-6); var t = a.grid0 + k * ph * bl;
    if (t < D.pos()) { // already past it: next bar
      var nb = Math.ceil((D.pos() - a.grid0) / (4 * bl) - 1e-6); t = a.grid0 + nb * 4 * bl;
    }
    return t;
  }
  /* where the incoming track starts so that its intro (or first drop) lines up with the blend */
  function incomingStart(nx, beats) {
    var a = nx.an, bl = nx.beatLen(), st = style();
    if (st.inAt === 'drop' && a.drop != null) { var t = a.drop - beats * bl; if (t >= a.grid0 - 0.001) return t; }
    return a.mixIn != null ? a.mixIn : a.grid0;
  }
  function prepare(cur, nx) {
    if (AM.phase === 'loading') return;
    var r = recommend(cur.i, 5)[0];
    if (!r) { status('Nincs több szám a listában – keress vagy nyiss meg zenéket'); return; }
    AM.phase = 'loading'; AM.nextId = r.id; status('Következő betöltése: ' + U.meta(r.t).title);
    U.loadTrack(nx.i, r.t).then(function (ok) {
      if (!AM.on) return;
      if (!ok) { bad[r.id] = 1; AM.phase = 'idle'; return; }
      AM.phase = 'ready'; status('Kész: ' + U.meta(r.t).title + ' → ' + LET[nx.i] + ' deck');
    });
  }
  /* ---- runtime grid verification: every track the automix touches is measured against its drums ----
   * verifyDeck: whole-track check (offset, spread, drift → corrected BPM / grid), once per track + grid.
   * kickAlign:  while two tracks play together, the local kick position of each (around the playhead)
   *             is fed into the sync, so it lines up kick on kick even where a track wanders off its grid. */
  var ver = {}, gridMsg = ['', '', '', ''];
  function gridStatus() {
    var el = $('#amGrid'); if (!el) return;
    var t = U.side().map(function (d) { return gridMsg[d]; }).filter(Boolean).join('  ·  ');
    if (AM.phase === 'mixing' && AM.cur && AM.nx && AM.cur.an && AM.nx.an) {
      var res = AM.nx.phaseDelta(AM.cur) * AM.cur.beatLen() * 1000;
      t += (t ? '  ·  ' : '') + 'kick-illesztés most: ' + (res >= 0 ? '+' : '') + res.toFixed(1) + ' ms (helyi korrekció ' + LET[AM.cur.i] + ' ' + ((AM.cur.kickOfs || 0) * 1000).toFixed(1) + ' / ' + LET[AM.nx.i] + ' ' + ((AM.nx.kickOfs || 0) * 1000).toFixed(1) + ' ms)';
    }
    if (el._t !== t) { el._t = t; el.textContent = t || 'A számok grid-ellenőrzése az Automix közben automatikus.'; }
  }
  function verifyDeck(D) {
    if (!window.GridLib || !D || !D.an || !D.meta) return null;
    var sig = D.an.bpm + '|' + D.an.grid0.toFixed(4); if (ver[D.meta.id] === sig) return null;
    var r = GridLib.verify(D, { fix: true });
    ver[D.meta.id] = D.an.bpm + '|' + D.an.grid0.toFixed(4);
    if (r) { gridMsg[D.i] = r.msg; if (r.st === 'fixed') { AM.planT = null; U.toast('🤖 Grid ' + r.msg, 3500); } }
    gridStatus(); return r;
  }
  function kickAlign(D, snap) {
    if (!window.GridQ || !D.an) return;
    var kc = Math.round((D.pos() - D.an.grid0) / D.beatLen()), l = GridQ.local(D.an, kc, 6, 18), tgt = l == null ? 0 : clamp(l, -0.03, 0.03);
    D.kickOfs = snap ? tgt : (D.kickOfs || 0) + (tgt - (D.kickOfs || 0)) * 0.3;
  }

  function startMix(cur, nx) {
    var beats = mixBeats(), st = style();
    // not enough track left for the full blend → shorten it to what fits (whole bars, at least 8 beats)
    var left = Math.floor((cur.duration() - cur.pos()) / cur.beatLen()) - 2;
    if (left < beats) beats = Math.max(16, Math.floor(left / 16) * 16); // whole 4-bar blocks, at least 4 bars
    setXfSides(cur, nx);
    E.setXfader(AM.from);
    nx.setFader(1); resetDeckFx(nx);
    AM.tech = S.style === 'kobosil' ? ktech() : null; AM.once = {};
    if (AM.tech === 'layer' && S.eq === '1') { nx.setVal('mid', -0.3); nx.setVal('hi', -0.5); } // percussion layer first, its mids and highs open up later
    if (S.eq === '1') nx.setVal('low', -1);
    if (AM.tech === 'slam') nx.setMixFilter(1500, 22000); // hats and tops only at first
    if (nx.loopOn) nx.exitLoop();
    if (nx.fxOn) nx.setFx({ on: false });
    E.setMaster(cur); nx.sync = true;
    var bib = beatPos(cur); bib = ((bib % 4) + 4) % 4;
    nx.seek(Math.max(0, incomingStart(nx, beats) + bib * nx.beatLen()));
    kickAlign(cur, true); kickAlign(nx, true); // line up on the drums actually playing, not only on the grids
    nx.play(); nx.doSync(true); AM.kaT = 0;
    if (cur.meta) hist[cur.meta.id] = 1;
    cancelFx(); if (nx.meta) AM.started[nx.meta.id] = nx.pos();
    AM.cur = cur; AM.nx = nx; AM.cb0 = beatPos(cur); AM.nb0 = null; AM.p = 0; AM.phase = 'mixing'; AM.force = false; AM.beats = beats; AM.echo = false; AM.glide = null;
    status(st.name + (AM.tech ? ' · ' + KTECH[AM.tech].name : '') + ': ' + LET[cur.i] + ' → ' + LET[nx.i] + ' (' + beats / 4 + ' ütem ≈ ' + Math.round(beats * cur.beatLen() / Math.max(0.05, cur.rate())) + ' mp)');
  }
  function endMix() {
    var cur = AM.cur, nx = AM.nx;
    if (cur) { if (cur.loopOn) cur.exitLoop(); cur.pause(); resetDeckFx(cur); if (cur.fxOn) cur.setFx({ on: false }); }
    if (S.style === 'kobosil') AM.ti = (AM.ti || 0) + 1;
    if (nx) {
      resetDeckFx(nx); nx.sync = false; nx.corr = 0; nx.updateRate(); E.setMaster(nx); if (nx.meta) hist[nx.meta.id] = 1;
      // Svetec style: after the cut, push the new track back up to its own (usually faster) tempo
      if (style().glide && Math.abs(nx.pitch) > 0.002 && Math.abs(nx.pitch) < 0.08) AM.glide = { D: nx, from: nx.pitch, b0: beatPos(nx), len: 32 };
    }
    E.setXfader(AM.to);
    if (cur) cur.kickOfs = 0; if (nx) nx.kickOfs = 0;
    AM.phase = 'idle'; AM.cur = AM.nx = null; AM.nextId = null; AM.planT = null;
    status('Szól: ' + (nx && nx.meta ? nx.meta.title : '–'));
    if (U.isOpen('aiSheet')) renderRec();
  }
  function ramp(p, a, b) { return clamp((p - a) / (b - a), 0, 1); }
  function shape(p) {
    var cur = AM.cur, nx = AM.nx, eq = S.eq === '1', x, B = AM.beats, bl = cur.beatLen();
    if (S.style === 'svetec') {
      // incoming slams in fast, outgoing gets filtered up and echoed out
      x = ramp(p, 0, 0.12) * 0.5 + ramp(p, 0.88, 1) * 0.5; // 0 → centre in 2 beats, hold, then out
      E.setXfader(AM.from + (AM.to - AM.from) * x);
      if (eq) { var cut = p >= 0.5 ? 1 : 0; cur.setVal('low', -cut); nx.setVal('low', -1 + cut); } // hard swap on the beat
      cur.setMixFilter(20 * Math.pow(60, ramp(p, 0.4, 0.95)), 22000); // HPF sweep 20 Hz → 1.2 kHz
      if (!AM.echo && p >= 1 - 4 / B) { AM.echo = true; cur.setFx({ type: 'echo', beat: 0.5, level: 0.65, on: true }); }
      if (p >= 1 - 2 / B) { cur.setVal('mid', -1); cur.setVal('hi', -1); } // dry out, the echo tail keeps ringing
    } else if (S.style === 'kobosil') {
      kobosil(p, cur, nx, eq);
    } else {
      x = p * p * (3 - 2 * p);
      E.setXfader(AM.from + (AM.to - AM.from) * x);
      if (eq) { var s2 = ramp(p, 0.45, 0.55); cur.setVal('low', -s2); nx.setVal('low', -1 + s2); cur.setVal('hi', -0.4 * ramp(p, 0.6, 1)); }
    }
  }
  function once(k, cond, fn) { if (cond && !AM.once[k]) { AM.once[k] = 1; fn(); } }
  function expo(a, b, x) { return a * Math.pow(b / a, clamp(x, 0, 1)); }
  /* Kobosil-style techniques: the incoming track is slammed to full level within one beat with its bass
   * killed, the two basses never play together (hard swap on a bar line), and the outgoing track leaves
   * through a filter / loop / echo instead of a slow fade. */
  function kobosil(p, cur, nx, eq) {
    var B = AM.beats, T = AM.tech || 'layer', x;
    if (T === 'layer') {
      // 32 bars: 0–8 incoming slides in (bass killed, mids −30 %) · 4–16 its mids open, outgoing highs −20 %
      // 16: ONE bass swap on the bar line (never two basses) · 16–28 outgoing stays as a percussion layer,
      // high-passed 30 → 250 Hz, mids −30 % · 28–32 outgoing leaves on the crossfader, HPF → 800 Hz
      x = ramp(p, 0, 0.25) * 0.5 + ramp(p, 0.875, 1) * 0.5;
      x = x * x * (3 - 2 * x);
      E.setXfader(AM.from + (AM.to - AM.from) * x);
      if (eq) {
        var sw = p >= 0.5 ? 1 : 0; cur.setVal('low', -sw); nx.setVal('low', -1 + sw);
        nx.setVal('mid', -0.3 * (1 - ramp(p, 0.125, 0.5)));
        // highs change hands first (incoming hats in, outgoing hats out), the bass follows in one move
        nx.setVal('hi', -0.5 * (1 - ramp(p, 0, 0.25)));
        cur.setVal('hi', -0.4 * ramp(p, 0.125, 0.5));
        cur.setVal('mid', -0.3 * ramp(p, 0.5, 0.875));
      }
      cur.setMixFilter(p < 0.5 ? 10 : p < 0.875 ? expo(30, 250, ramp(p, 0.5, 0.875)) : expo(250, 800, ramp(p, 0.875, 1)), 22000);
      return;
    }
    var inFast = ramp(p, 0, 1 / B) * 0.5;            // to the centre within the first beat
    var outCut = p >= 1 - 0.25 / B ? 0.5 : 0;        // hard cut on the last quarter beat
    if (T === 'cut') {
      // 0 %: in, bass killed · 50 %: bass swap · 50–94 %: HPF 30 Hz → 1.8 kHz on the outgoing · last 2 beats: echo ½, then cut
      E.setXfader(AM.from + (AM.to - AM.from) * (inFast + outCut));
      if (eq) { var sw = p >= 0.5 ? 1 : 0; cur.setVal('low', -sw); nx.setVal('low', -1 + sw); nx.setVal('mid', -0.25 * (1 - ramp(p, 0, 0.5))); }
      cur.setMixFilter(expo(30, 1800, ramp(p, 0.5, 0.94)), 22000);
      once('echo', p >= 1 - 2 / B, function () { cur.setFx({ type: 'echo', beat: 0.5, level: 0.55, on: true }); });
      once('dry', p >= 1 - 1 / B, function () { cur.setVal('mid', -1); cur.setVal('hi', -1); });
    } else if (T === 'loop') {
      // 0 %: 4-beat loop on the outgoing · 50 %: 2 beats + bass swap · 75 %: 1 · 87.5 %: ½ · 94 %: ¼ · HPF rises · cut on the drop
      E.setXfader(AM.from + (AM.to - AM.from) * (inFast + outCut));
      // the incoming track takes over as tempo master first: it must not chase the phase of a sub-beat loop
      once('l4', true, function () { nx.sync = false; nx.corr = 0; nx.updateRate(); E.setMaster(nx); cur.autoLoop(4); });
      once('l2', p >= 0.5, function () { cur.loopResize(0.5); });
      once('l1', p >= 0.75, function () { cur.loopResize(0.5); });
      once('lh', p >= 0.875, function () { cur.loopResize(0.5); });
      once('lq', p >= 0.9375, function () { cur.loopResize(0.5); });
      if (eq) { var sw2 = p >= 0.5 ? 1 : 0; cur.setVal('low', -sw2); nx.setVal('low', -1 + sw2); }
      cur.setMixFilter(expo(30, 2500, ramp(p, 0.5, 1)), 22000);
    } else if (T === 'throw') {
      // 0 %: in · 50 %: bass swap · 62 %: echo ¾ on the outgoing · 75 %: outgoing dry signal killed, only the echo tail rings · 100 %: out
      E.setXfader(AM.from + (AM.to - AM.from) * (ramp(p, 0, 0.5 / B) * 0.5 + outCut));
      if (eq) { var sw3 = p >= 0.5 ? 1 : 0; cur.setVal('low', -sw3); nx.setVal('low', -1 + sw3); }
      once('echo', p >= 0.625, function () { cur.setFx({ type: 'echo', beat: 0.75, level: 0.7, on: true }); });
      once('dry', p >= 0.75, function () { cur.setVal('low', -1); cur.setVal('mid', -1); cur.setVal('hi', -1); });
    } else {
      // slam: 0–50 %: incoming through a 1.5 kHz high-pass (hats only) · 50–75 %: opens to 300 Hz · 75 %: filter off + bass swap
      //       75–100 %: outgoing low-pass 22 kHz → 500 Hz · 87.5 %: reverb on the outgoing
      x = ramp(p, 0, 2 / B) * 0.5 + ramp(p, 0.9, 1) * 0.5;
      E.setXfader(AM.from + (AM.to - AM.from) * x);
      nx.setMixFilter(p >= 0.75 ? 10 : expo(1500, 300, ramp(p, 0.5, 0.75)), 22000);
      if (eq) { var sw4 = p >= 0.75 ? 1 : 0; cur.setVal('low', -sw4); nx.setVal('low', -1 + sw4); }
      cur.setMixFilter(10, expo(22000, 500, ramp(p, 0.75, 1)));
      once('rev', p >= 0.875, function () { cur.setFx({ type: 'reverb', level: 0.5, on: true }); });
    }
  }
  /* ================= AI effects while a track plays =================
   * Planned one bar ahead from the song structure and scheduled on the audio clock, so every move lands
   * exactly on the beat even when the UI is busy. Moves:
   *   before a DROP  : 'felhúzás' – HPF rises over the last 2 bars (4 on 'sok') + 'kiállás' – bass out for
   *                    the last 2 beats, everything slams back on the 1
   *   into a BREAK   : echo kidobás – ECHO ¾ beat catches the last beat, the tail rings into the break
   *   long DROP/GROOVE: every 16 bars (8 on 'sok') a short kiállás (last beat, bass out) or, on 'sok',
   *                    alternating with an ECHO ½ throw on the last beat
   * Never during a blend, never in the last 8 bars before it, never over the DJ's own FX or EQ kills. */
  function segAt(a, t) { var g = null; (a.segs || []).forEach(function (x) { if (x.s <= t + 1e-3) g = x; }); return g; }
  function cancelFx() {
    var q = AM.fxQ; if (!q) return; AM.fxQ = null;
    try { q.D.cancelAuto(); if (q.low != null) q.D.setVal('low', q.low); q.D.setMixFilter(10, 22000); if (q.echo && !q.userFx) { q.D.fxOn = false; q.D.applyFxMix(); } } catch (e) {}
  }
  function fxTick(D) {
    var lvl = S.fx; if (lvl === 'off' || !D.an || !D.an.segs || D.loopOn || D.special || !D.playing) { if (AM.fxQ) cancelFx(); return; }
    var bp = beatPos(D), B = D.beatLen(), a = D.an, q = AM.fxQ;
    if (q) { // running: done, or the DJ seeked / changed something → restore at once
      if (q.D !== D || bp < q.k0 - 0.25 || bp > q.end + 2) { cancelFx(); return; }
      if (bp > q.end + 0.5) { if (q.echo && !q.userFx) setTimeout(function () { D.applyFxMix(); }, 1500); AM.fxQ = null; }
      return;
    }
    var nb = Math.ceil(bp / 4 - 1e-6) * 4; if (nb - bp < 2.2) nb += 4;        // next bar line at least 2 beats away
    if (nb - bp > 6 || AM.fxDone[D.meta.id + '|' + nb]) return;
    AM.fxDone[D.meta.id + '|' + nb] = 1;
    if (AM.planT != null && a.grid0 + nb * B > AM.planT - 8 * 4 * B) return;  // the blend is near: leave it clean
    var tB = a.grid0 + nb * B, prev = segAt(a, tB - B / 2), next = segAt(a, tB + B / 2);
    if (!prev || !next) return;
    var userFx = D.fxOn, low = D.vals.low, many = lvl === 'high', when = function (k) { return D.ctxAtBeat(k); };
    var kind = null, id = D.meta.id, last = AM.fxAt[id], gap = (many ? 16 : 32) * 4; // beats between free moves
    var secLen = (next.e - next.s) / (4 * B), into = (tB - next.s) / (4 * B);        // section length / position in bars
    if (next !== prev && next.t === 'drop') kind = 'drop';
    else if (next !== prev && next.t === 'break') kind = 'break';
    // accents only inside long sections, on a 16-bar line, with plenty of room since the last move:
    // effects work through contrast – the rarer they come, the stronger they land
    else if (next === prev && (next.t === 'drop' || next.t === 'groove') && secLen >= (many ? 16 : 32) && into >= 8 && secLen - into >= 4 && nb % 64 === 0 && (last == null || nb - last >= gap)) kind = 'accent';
    if (!kind) return;
    AM.fxAt[id] = nb;
    var m = { D: D, k0: Math.min(Math.floor(bp), nb - (kind === 'drop' ? (many ? 16 : 8) : 4)), end: nb, userFx: userFx, low: low > -0.5 ? low : null, name: '' };
    if (kind === 'drop') {
      var hpFrom = nb - (many ? 16 : 8);
      if (bp < hpFrom + 0.5) D.rampHP(10, many ? 600 : 350, when(hpFrom), when(nb - 0.05)); else D.rampHP(10, 250, when(Math.ceil(bp)), when(nb - 0.05));
      D.mixHP.frequency.setValueAtTime(10, when(nb));
      if (low > -0.5) { D.schedEq('low', -1, when(nb - 2)); D.schedEq('low', low, when(nb)); }
      m.name = 'felhúzás + kiállás a dropra';
    } else if (kind === 'break') {
      if (userFx) return;
      // longer echo into long breakdowns, shorter into short ones; on 'sok' a reverb throw sometimes instead
      var brk = secLen;
      if (many && AM.fxN++ % 3 === 2) { D.setFx({ type: 'reverb', level: 0.45 }); D.schedSend(true, when(nb - 1)); D.schedSend(false, when(nb)); m.echo = true; m.name = 'reverb a breakbe'; }
      else { D.setFx({ type: 'echo', beat: brk >= 16 ? 1 : brk >= 8 ? 0.75 : 0.5, level: 0.65 }); D.schedSend(true, when(nb - 1)); D.schedSend(false, when(nb)); m.echo = true; m.name = 'echo kidobás a breakbe (' + (brk >= 16 ? '1' : brk >= 8 ? '¾' : '½') + ' ütés)'; }
    } else {
      AM.fxN++;
      if (many && AM.fxN % 2 === 0 && !userFx) {
        D.setFx({ type: 'echo', beat: 0.5, level: 0.45 }); D.schedSend(true, when(nb - 1)); D.schedSend(false, when(nb - 0.5));
        m.echo = true; m.name = 'echo dobás';
      } else {
        if (low <= -0.5) return;
        D.schedEq('low', -1, when(nb - (many ? 2 : 1))); D.schedEq('low', low, when(nb));
        m.name = 'kiállás';
      }
    }
    AM.fxQ = m; AM.fxLast = m.name + ' · ' + LET[D.i] + ' deck';
    var el = $('#amFx'); if (el) el.textContent = 'Utolsó effekt: ' + AM.fxLast;
  }

  function tick() {
    if (AM.glide) { var g = AM.glide, q = clamp((beatPos(g.D) - g.b0) / g.len, 0, 1); if (!g.D.playing || g.D.sync) AM.glide = null; else { g.D.setPitch(g.from * (1 - q)); if (q >= 1) AM.glide = null; } }
    if (!AM.on) return;
    if (AM.phase === 'mixing') {
      var cur = AM.cur, nx = AM.nx;
      if (!nx.playing) { endMix(); return; }
      // progress in beats of the incoming track (it never loops; both run at the same tempo while synced)
      if (AM.nb0 == null) AM.nb0 = beatPos(nx);
      var p = cur.playing && cur.an ? (beatPos(nx) - AM.nb0) / AM.beats : 1;
      p = clamp(p, 0, 1); AM.p = p;
      if (++AM.kaT % 8 === 0) { if (!cur.loopOn) { kickAlign(cur); kickAlign(nx); } gridStatus(); } // ~2×/s
      shape(p);
      if (p >= 1) endMix();
      return;
    }
    var D = playingDeck();
    if (!D) {
      var ld = DK.filter(function (x) { return x.an && U.side().indexOf(x.i) >= 0 && !U.isLoading(x.i); })[0];
      if (ld) { E.resume(); if (ld.an.mixIn != null && ld.pos() < 0.05) ld.seek(ld.an.mixIn); AM.started[ld.meta.id] = ld.pos(); ld.play(); E.setMaster(ld); E.setXfader(ld.xfAssign === 'B' ? 1 : -1); hist[ld.meta.id] = 1; status('Automix indul: ' + ld.meta.title); }
      else if (AM.phase !== 'loading') { var r = recommend(U.sel(), 1)[0]; if (r) { AM.phase = 'loading'; U.loadTrack(U.sel(), r.t).then(function () { AM.phase = 'idle'; }); status('Első szám betöltése…'); } else status('Nyiss meg zenéket (☰ Zenék), az Automix onnan válogat'); }
      return;
    }
    verifyDeck(D); // the playing track: drums vs. grid, BPM drift
    fxTick(D);
    var nx = partner(D), beats = mixBeats(), bl = D.beatLen(), rate = Math.max(0.05, D.rate());
    // plan the start once per outgoing track (re-planning every tick would keep pushing it forward)
    var pk = D.i + '|' + (D.meta && D.meta.id) + '|' + beats + '|' + S.style;
    if (AM.planKey !== pk || AM.planT == null) { AM.planKey = pk; AM.planT = plannedStart(D, beats); }
    if (D.pos() < AM.planT - 60 || D.pos() > AM.planT + 4 * bl) AM.planT = plannedStart(D, beats); // user seeked
    var t0 = AM.planT, until = (t0 - D.pos()) / rate;
    var nxReady = nx.an && nx.meta && nx.meta.id === AM.nextId && !nx.playing;
    if (!nxReady && AM.phase === 'ready') AM.phase = 'idle';
    // the DJ loaded something on the other deck themselves: respect it as the next track
    if (!nxReady && AM.phase !== 'loading' && nx.an && nx.meta && !nx.playing && !hist[nx.meta.id] && !U.isLoading(nx.i)) { AM.nextId = nx.meta.id; AM.phase = 'ready'; nxReady = true; }
    if (!nxReady && AM.phase === 'idle' && (until < 75 || AM.force)) { if (!nx.playing) prepare(D, nx); }
    if (nxReady) {
      verifyDeck(nx); // the incoming track is checked (and corrected) before it is mixed in
      if (AM.force) {
        var bp = beatPos(D), inBar = ((bp % 4) + 4) % 4; if (inBar < 0.3 || inBar > 3.85) startMix(D, nx); // next downbeat
      } else if (D.pos() >= t0 - 0.03) startMix(D, nx); // planned phrase start
      else status('Következő: ' + nx.meta.title + ' · ' + style().name + ' keverés ' + Math.max(0, Math.round(until)) + ' mp múlva');
    }
  }
  setInterval(tick, 60);
  function setAutomix(on) {
    AM.on = on; AM.force = false;
    if (!on) { cancelFx(); if (AM.phase === 'mixing') endMix(); AM.phase = 'idle'; status('Automix kikapcsolva'); }
    else { E.resume(); status('Automix bekapcsolva – stílus: ' + style().name); }
    syncSheet(); U.toast(on ? '🤖 Automix BE (' + style().name + ')' : 'Automix KI', 2500);
  }
  function mixNow() {
    if (!AM.on) setAutomix(true);
    if (AM.phase === 'mixing') return;
    AM.force = true; U.toast('Átúsztatás a következő ütemre (ha a következő szám betöltött)');
  }
  function setStyle(k) { if (!STYLES[k]) return; S.style = k; save(); syncSheet(); U.toast('Keverési stílus: ' + STYLES[k].name, 2500); }

  /* ================= voice commands ================= */
  var NUM = { 'egy': 1, 'ket': 2, 'ketto': 2, 'harom': 3, 'negy': 4, 'nyolc': 8, 'tizenhat': 16, 'harminckett': 32, 'harminc ketto': 32, 'hatvannegy': 64, 'fel': 0.5 };
  function norm(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    s = s.replace(/[.,!?;:"„”]/g, ' ').replace(/\s+/g, ' ').trim();
    // speech engines (Whisper on PC, sometimes Google) spell English DJ words the Hungarian way
    return s.replace(/ksz/g, 'x').replace(/\bszt(?=[aeiou])/g, 'st').replace(/\bszink(?!ron)\w*/g, 'sync').replace(/\bdzs/g, 'j')
      .replace(/\b(lup|lupot|lupp)\b/g, 'loop').replace(/\b(eko|ekot|ekoval|ekko)\b/g, 'echo').replace(/\b(rivorb|riverb|reverbet)\b/g, 'reverb')
      .replace(/\b(dile|dilej|dilet)\b/g, 'delay').replace(/\b(flendzser|flenger|flendzer)\w*/g, 'flanger').replace(/\b(fezer|fejzer)\w*/g, 'phaser')
      .replace(/\b(kju|kiu|kjut)\b/g, 'cue').replace(/\b(ple|plej)\b/g, 'play').replace(/\bef+ ?(e|i)x\b/g, 'fx').replace(/\b(mixet|mixelj)\b/g, 'keverj')
      .replace(/\bauto ?mi\w*/g, 'automix').replace(/\bmaszter\w*/g, 'master').replace(/\b(dek|dekk|deket|dekket)\b/g, 'deck')
      .replace(/d[ae]t(sz|s|z)k/g, 'deck').replace(/\b([abcd])e? ?-?(?=(deck|dekk|dek)\w*)/g, '$1 ').replace(/\bgrit+\w*/g, 'grid');
  }
  /* speech-to-text often gets one or two letters wrong („felvétát”, „vokát”, „kobos”): snap words to the command vocabulary */
  var VOCAB = ('automix automixet felvetel felvetelt rogzites inditsd inditsa indul allitsd allitsa stop kapcsold kapcsolja ' +
    'grid racs kezelo kezelot ellenorizd javitsd analizator elemzes kobosil svetec schranz stilus klasszikus retegzes ' +
    'vokal vokalt enek eneket dob dobot dobokat basszus basszust dallam dallamot hangszer hangszert acapella instrumental ' +
    'loop hurok echo reverb delay flanger phaser filter effekt effektet szinkron sync master mester keverj ' +
    'atusztatas atmenet kovetkezo ajanlj ajanlas hangero hangosabb halkabb deck decket decken lejatszas szunet').split(' ');
  function lev(a, b) {
    var p = [], i, j; for (j = 0; j <= b.length; j++) p[j] = j;
    for (i = 1; i <= a.length; i++) { var q = [i]; for (j = 1; j <= b.length; j++) q[j] = Math.min(p[j] + 1, q[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = q; }
    return p[b.length];
  }
  function fuzzy(s) {
    return s.split(' ').map(function (w) {
      if (w.length < 4 || VOCAB.indexOf(w) >= 0) return w;
      var best = null, bd = 99, bs = 1e9;
      VOCAB.forEach(function (v) { var d = lev(w, v), sc = d * 10 + (v[0] === w[0] ? 0 : 5) + Math.abs(v.length - w.length); if (sc < bs) { bs = sc; bd = d; best = v; } });
      return best && (bd <= 1 || (bd <= Math.floor(best.length * 0.3) && best[0] === w[0])) ? best : w;
    }).join(' ');
  }
  function numIn(s) {
    var m = s.match(/(\d+(?:[.,]\d+)?)/); if (m) return parseFloat(m[1].replace(',', '.'));
    var best = null; Object.keys(NUM).forEach(function (w) { if (new RegExp('\\b' + w).test(s) && (best == null || w.length > best.w.length)) best = { w: w, v: NUM[w] }; });
    return best ? best.v : null;
  }
  function deckIn(s) {
    var m = s.match(/\b([abcd])\s*-?\s*(deck|dekk|dek|lejatszo)/) || s.match(/\b(deck|dekk|dek)\s*([abcd])\b/);
    if (m) return 'abcd'.indexOf(m[1].length === 1 ? m[1] : m[2]);
    m = s.match(/(^|\s)([bcd])(\s|$)/); if (m) return 'abcd'.indexOf(m[2]);
    if (/^a \S+$/.test(s) || /^\S+ a$/.test(s)) return 0; // „A stop”, „indítsd A”
    if (/\bbal(os|on|oldal)?\b/.test(s)) return U.side()[0];
    if (/\bjobb(os|on|oldal)?\b/.test(s)) return U.side()[1];
    return U.sel();
  }
  var STEMW = [/vokal|enek|hangot|enekes|szoveg/, /dob|ritmus|ut(o|e)s/, /basszus|bass|mely/, /dallam|hangszer|melodia|szinti/];
  function exec(raw) {
    var s = norm(raw), d = deckIn(s), D = DK[d], C = U.C, L = LET[d], off = /\b(ki|kikapcs\w*|nemit\w*|vedd ki|nelkul|off|torol\w*|le)\b/.test(s), on = /\b(be|bekapcs\w*|vissza\w*|on|kerem)\b/.test(s);
    function done(msg) { U.toast('🎤 „' + raw + '” → ' + msg, 3200); return true; }
    if (/svetec|szvetec|hard ?techno/.test(s)) { setStyle('svetec'); if (/automix|indit|be\b/.test(s)) setAutomix(true); return done('stílus: Svetec'); }
    var kv = /retegz|layer|hosszu kever/.test(s) ? 'layer' : /vegyes|valtakoz/.test(s) ? 'rot' : /basszusvag|bass ?cut/.test(s) ? 'cut' : /loop ?roll|hurok ?roll/.test(s) ? 'loop' : /kidob|echo ?throw|echo ?out/.test(s) ? 'throw' : /slam|szuro ?slam/.test(s) ? 'slam' : null;
    if (kv) { S.ktech = kv; S.style = 'kobosil'; save(); AM.planT = null; syncSheet(); if (/most|indit|mehet/.test(s)) mixNow(); return done('technika: ' + (kv === 'rot' ? 'vegyes' : KTECH[kv].name)); }
    if (/kobosil|kobozil|kobosel|berlin|ipari|schranz|sranc|hardgroove/.test(s)) { setStyle('kobosil'); if (/automix|indit|be\b/.test(s)) setAutomix(true); return done('stílus: Kobosil'); }
    if (/klasszikus|normal stilus/.test(s)) { setStyle('classic'); return done('stílus: klasszikus'); }
    if (/effekt|fx/.test(s) && /(sok|tobb|mersek|kevesebb|ki\b|be\b)/.test(s) && /(ai|automata|automix)/.test(s)) { S.fx = /sok|tobb/.test(s) ? 'high' : /ki\b/.test(s) ? 'off' : 'mid'; save(); syncSheet(); if (S.fx === 'off') cancelFx(); return done('AI effektek: ' + { off: 'ki', mid: 'mérsékelt', high: 'sok' }[S.fx]); }
    if (/automix|auto mix|automata|dj mod/.test(s)) { setAutomix(!off); return done('Automix ' + (off ? 'KI' : 'BE')); }
    if (/(at ?usztat|keverj|atmenet|kevers|valts|kovetkezo szamra)/.test(s)) { var nb = numIn(s); if (nb && [4, 8, 16, 32, 64].indexOf(nb) >= 0) { S.beats = nb; save(); } mixNow(); return done('átúsztatás ' + mixBars() + ' ütem alatt'); }
    if (/(ajanl|kovetkezo|mit jatsz|mi illik)/.test(s)) { var r = recommend(d, 1)[0]; if (!r) return done('nincs ajánlás – nyiss meg zenéket'); if (/(tolts|rakd|tedd)/.test(s)) { var free = partner(D); U.loadTrack(free.i, r.t); return done(U.meta(r.t).title + ' → ' + LET[free.i]); } U.openSheet('aiSheet'); return done('ajánlás: ' + U.meta(r.t).title); }
    if (/(felvetel|rogzit|record)/.test(s)) { if (off || /\b(stop|allj|vege|leall)/.test(s)) { if (E.rec) C.rec.press(); return done('felvétel leállítva'); } if (!E.rec) C.rec.press(); return done('felvétel indul'); }
    if (/acapella|a capella|csak (az )?enek/.test(s)) { C['d' + d + '.stemAca'].press(); return done(L + ' acapella'); }
    if (/instrumental|karaoke|enek nelkul/.test(s)) { C['d' + d + '.stemInst'].press(); return done(L + ' instrumentális'); }
    for (var i = 0; i < 4; i++) if (STEMW[i].test(s) && (off || on || /stem/.test(s))) {
      if (!window.Stems || !D.buf) return done('nincs szám a ' + L + ' decken');
      var want = off ? 0 : 1;
      if ((Stems.get(D, i) > 0.5) !== (want > 0.5)) C['d' + d + '.stem' + 'VDBM'.charAt(i)].press();
      return done(L + ' ' + ['vokál', 'dob', 'basszus', 'dallam'][i] + (want ? ' BE' : ' KI'));
    }
    if (/hangero|hangosabb|halkabb|hangosit|halkit/.test(s)) { var mv = C.masterVol, v = mv.get() + (/(halk|le\b)/.test(s) ? -0.1 : 0.1); mv.set(clamp(v, 0, 1)); return done('hangerő ' + Math.round(clamp(v, 0, 1) * 100) + '%'); }
    if (/(loop|hurok|ismetel)/.test(s)) { if (!D.buf) return done('üres deck'); if (off || /(kilep|exit)/.test(s)) { if (D.loopOn) D.exitLoop(); return done(L + ' loop ki'); } var n = numIn(s) || 4; D.autoLoop(n); return done(L + ' loop ' + n + ' ütem'); }
    var fxk = null; E.FX_ORDER.forEach(function (k) { if (!fxk && s.indexOf(norm(E.FX[k])) >= 0) fxk = k; });
    if (!fxk && /visszhang/.test(s)) fxk = 'echo'; if (!fxk && /zeng/.test(s)) fxk = 'reverb';
    if (fxk || /\b(fx|effekt\w*)\b/.test(s)) { if (fxk) D.setFx({ type: fxk }); D.setFx({ on: !off }); return done(L + ' ' + E.FX[D.fxType] + (off ? ' KI' : ' BE')); }
    if (/(sync|szinkron)/.test(s)) { if (!D.an) return done('üres deck'); if (off) { D.sync = false; D.corr = 0; D.updateRate(); } else if (!D.sync) C['d' + d + '.sync'].press(); return done(L + ' SYNC ' + (off ? 'KI' : 'BE')); }
    if (/\b(cue|elejere|elejerol|ugorj vissza)\b/.test(s)) { if (D.playing) D.pause(); D.seek(D.cue); return done(L + ' CUE'); }
    if (/(stop|allj|allitsd|megall|szunet|pause|elhallgat|alljon)/.test(s)) { if (D.playing || D.special) D.pause(); return done(L + ' megállítva'); }
    if (/(indit|indul|play|lejatsz|start|mehet|szolj|jatszd|kezd)/.test(s)) { if (!D.buf) return done('a ' + L + ' deck üres'); E.resume(); if (!D.playing) D.play(); return done(L + ' indul'); }
    if (/grid|racs|\bkezelo/.test(s)) { if (/(ellenoriz|javit|check)/.test(s)) { var vr = window.GridLib && GridLib.verify(D, { fix: true }); return done(vr ? vr.msg : 'nincs szám a ' + L + ' decken'); } if (window.GridLib) GridLib.open(); return done('grid-kezelő'); }
    if (/(elemz|analiz|spektrum)/.test(s)) { if (window.Analyzer) Analyzer.open(); return done('zene-analizátor'); }
    if (/(mester|master)/.test(s)) { if (D.an) E.setMaster(D); return done(L + ' MASTER'); }
    U.toast('🎤 Nem értettem: „' + raw + '” – próbáld: „B deck indul”, „ének ki”, „automix be”', 4000);
    return false;
  }
  var V = { busy: false };
  function listen() {
    if (V.busy) { stopListen(); return; }
    var B = window.AndroidBridge;
    if (B && typeof B.voiceListen === 'function') { V.busy = true; syncSheet(); B.voiceListen(); U.toast('🎤 Mondd a parancsot…', 2500); return; }
    var SRc = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SRc) { U.toast('A hangvezérlés ezen az eszközön nem érhető el', 3000); return; }
    try {
      var r = new SRc(); r.lang = 'hu-HU'; r.maxAlternatives = 3; r.interimResults = false;
      r.onresult = function (e) { var a = []; for (var i = 0; i < e.results[0].length; i++) a.push(e.results[0][i].transcript); onResult(a); };
      r.onerror = function (e) { onError(e.error || 'hiba'); }; r.onend = function () { V.busy = false; syncSheet(); };
      V.rec = r; V.busy = true; r.start(); syncSheet(); U.toast('🎤 Mondd a parancsot…', 2500);
    } catch (e) { V.busy = false; U.toast('Hangvezérlés hiba: ' + e.message); }
  }
  function stopListen() { V.busy = false; var B = window.AndroidBridge; if (B && B.voiceStop) B.voiceStop(); if (V.rec) try { V.rec.abort(); } catch (e) {} syncSheet(); }
  function onResult(list) {
    V.busy = false; syncSheet();
    if (!list || !list.length) { U.toast('🎤 Nem hallottam semmit'); return; }
    // try the alternatives until one is understood – each first with misheard words snapped to the command vocabulary
    var cand = []; list.forEach(function (t) { var n = norm(t), f = fuzzy(n); if (f !== n) cand.push(f); cand.push(t); });
    for (var i = 0; i < cand.length; i++) { var s = norm(cand[i]); if (s && quietTry(cand[i], list[0])) return; }
    exec(list[0]);
  }
  function quietTry(t, heard) {
    var tst = U.toast; var hit = false;
    U.toast = function (m) { if (m.indexOf('Nem értettem') < 0) { hit = true; if (heard && heard !== t) m = m.replace('„' + t + '”', '„' + heard + '” (' + t + ')'); tst.apply(null, [m].concat([].slice.call(arguments, 1))); } };
    try { exec(t); } finally { U.toast = tst; } return hit;
  }
  function onError(code) {
    V.busy = false; syncSheet();
    var M = { 'no-speech': 'Nem hallottam semmit', 'not-allowed': 'Nincs mikrofon engedély', 'permission': 'Nincs mikrofon engedély', 'network': 'Nincs internet a hangfelismeréshez', 'unavailable': 'Nincs hangfelismerő a telefonon (Google app kell)', 'busy': 'A hangfelismerő foglalt, próbáld újra' };
    U.toast('🎤 ' + (M[code] || ('Hangfelismerési hiba: ' + code)), 3200);
  }

  /* ================= UI ================= */
  var sheet = document.createElement('div'); sheet.id = 'aiSheet'; sheet.className = 'sheet';
  sheet.innerHTML = '<div class="shead"><h2>🤖 MI asszisztens</h2><div class="sp"></div><button class="sb" id="aiVoice">🎤 Hangparancs</button><button class="sb close" id="aiClose">✕</button></div>' +
    '<div class="aiBody">' +
    '<div class="srow"><span>Automix</span><div id="amOn"><button class="sb" data-v="1">Be</button><button class="sb" data-v="0">Ki</button></div><button class="sb pri" id="amNow">⇄ Átúsztatás most</button></div>' +
    '<div class="srow"><span></span><span id="amStat" class="hintl"></span></div>' +
    '<div class="srow"><span>Grid-ellenőrzés</span><span id="amGrid" class="hintl aiDesc"></span><button class="sb" id="amGl" style="margin-left:8px">📐 Grid-kezelő</button></div>' +
    '<div class="srow"><span>Keverési stílus</span><div id="amStyle">' + Object.keys(STYLES).map(function (k) { return '<button class="sb" data-v="' + k + '">' + STYLES[k].name + '</button>'; }).join('') + '</div></div>' +
    '<div class="srow"><span></span><span id="amDesc" class="hintl aiDesc"></span></div>' +
    '<div class="srow" id="amKtRow"><span>Átmenet-technika</span><div id="amKt"><button class="sb" data-v="rot">Vegyes (főleg rétegzés)</button>' + KORDER.map(function (k) { return '<button class="sb" data-v="' + k + '">' + KTECH[k].name + ' (' + KTECH[k].bars + ' ütem)</button>'; }).join('') + '</div></div>' +
    '<div class="srow"><span>Átmenet hossza</span><div id="amBeats"><button class="sb" data-v="auto">Stílus szerint</button>' + [4, 8, 16, 32, 64].map(function (b) { return '<button class="sb" data-v="' + b + '">' + b + ' ütem</button>'; }).join('') + '</div></div>' +
    '<div class="srow"><span>Keverés</span><div id="amEq"><button class="sb" data-v="1">Basszuscsere (EQ)</button><button class="sb" data-v="0">Csak crossfader</button></div></div>' +
    '<div class="srow"><span>Számonkénti játékidő</span><div id="amPlay"><button class="sb" data-v="auto">Stílus szerint</button><button class="sb" data-v="120">2 perc</button><button class="sb" data-v="165">2:45</button><button class="sb" data-v="240">4 perc</button><button class="sb" data-v="end">Végéig</button></div></div>' +
    '<div class="srow"><span>AI effektek</span><div id="amFxL"><button class="sb" data-v="off">Ki</button><button class="sb" data-v="mid">Mérsékelt</button><button class="sb" data-v="high">Sok</button></div><span id="amFx" class="hintl" style="margin-left:8px"></span></div>' +
    '<div class="srow"><span>Zenék forrása</span><div id="amSrc"><button class="sb" data-v="list">Aktuális lista</button><button class="sb" data-v="all">Lista + minden elemzett</button></div></div>' +
    '<h3 id="aiRecT" class="aiH">Ajánlott következő számok</h3><div id="aiRec"></div>' +
    '<h3 class="aiH">🎤 Hangparancsok (példák)</h3><p class="aiHelp">„<b>B deck indul</b>” · „<b>A stop</b>” · „<b>sync B</b>” · „<b>automix be</b>” · „<b>keverj át 32 ütem</b>” · „<b>ének ki</b>” / „<b>dob vissza</b>” · „<b>acapella</b>” · „<b>instrumentális</b>” · „<b>loop 8</b>” · „<b>echo be</b>” · „<b>felvétel indul</b>” · „<b>hangosabb</b>” · „<b>mi illik ide?</b>” · „<b>következőt töltsd be</b>” · „<b>Svetec automix</b>” · „<b>Kobosil stílus</b>” · „<b>analizátor</b>”</p>' +
    '<p class="aiHelp">Tipp: hangparancsnál tartsd közel a telefont, vagy halkítsd le egy pillanatra a hangszórót.</p>' +
    '</div>';
  $('#app').appendChild(sheet);
  $('#aiClose').onclick = function () { sheet.classList.remove('show'); };
  $('#aiVoice').onclick = listen;
  $('#amNow').onclick = mixNow;
  $('#amGl').onclick = function () { if (window.GridLib) GridLib.open(); };
  function group(id, key, conv, after) {
    $$('#' + id + ' [data-v]').forEach(function (b) { b.addEventListener('click', function () { S[key] = conv(b.getAttribute('data-v')); save(); syncSheet(); if (after) after(); U.buzz(); }); });
  }
  $$('#amOn [data-v]').forEach(function (b) { b.addEventListener('click', function () { setAutomix(b.getAttribute('data-v') === '1'); }); });
  group('amBeats', 'beats', function (v) { return v === 'auto' ? 'auto' : Number(v); });
  $$('#amStyle [data-v]').forEach(function (b) { b.addEventListener('click', function () { setStyle(b.getAttribute('data-v')); renderRec(); }); }); group('amEq', 'eq', String); group('amPlay', 'play', String, function () { AM.planT = null; }); group('amFxL', 'fx', String, function () { if (S.fx === 'off') cancelFx(); }); group('amKt', 'ktech', function (v) { return v; }, function () { AM.planT = null; }); group('amSrc', 'src', String, renderRec);
  function syncSheet() {
    var mark = function (id, v) { $$('#' + id + ' [data-v]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === String(v)); }); };
    mark('amOn', AM.on ? '1' : '0'); mark('amBeats', S.beats); mark('amStyle', S.style); mark('amPlay', S.play); mark('amFxL', S.fx); mark('amKt', S.ktech || 'layer'); var kr = $('#amKtRow'); if (kr) kr.style.display = S.style === 'kobosil' ? '' : 'none';
    var ds = $('#amDesc'); if (ds) ds.textContent = style().desc; mark('amEq', S.eq); mark('amSrc', S.src);
    var vb = $('#aiVoice'); if (vb) { vb.textContent = V.busy ? '■ Figyelek…' : '🎤 Hangparancs'; vb.classList.toggle('on', V.busy); }
    status(AM.lastMsg || (AM.on ? 'Automix bekapcsolva' : 'Automix kikapcsolva'));
    gridStatus();
  }
  function renderRec() {
    var d = U.sel(), D = DK[d], list = recommend(d, 10), box = $('#aiRec');
    $('#aiRecT').textContent = 'Ajánlott következő számok' + (D.meta ? ' – ehhez: ' + LET[d] + ' · ' + D.meta.title : ' (tölts be egy számot a pontos ajánláshoz)');
    if (!list.length) { box.innerHTML = '<div class="msg">Nincs mit ajánlani. Nyiss meg zenéket (☰ Zenék → keresés, ♥ Kedveltek vagy 📁 Saját zene), és nyomd meg a ⚡ Lista elemzése gombot a pontosabb ajánláshoz.</div>'; return; }
    box.innerHTML = list.map(function (r, i) {
      var m = U.meta(r.t), pc = Math.round(clamp(r.s, 0, 1) * 100);
      return '<div class="lr" data-i="' + i + '"><span class="aiS" style="background:hsl(' + Math.round(pc * 1.2) + ',70%,35%)">' + pc + '%</span><span class="c1"><div>' + esc(m.title) + '</div><div class="a">' + esc(m.artist) + ' · ' + esc(r.why.join(' · ')) + '</div></span>' +
        '<span class="c2">' + (r.a ? Math.round(r.a.bpm) : '') + '</span><span class="c3">' + (r.a ? r.a.camelot : '') + '</span>' +
        LET.map(function (l, k) { return '<button class="ld" data-d="' + k + '" style="color:' + U.COL[k] + '">' + l + '</button>'; }).join('') + '</div>';
    }).join('');
    $$('#aiRec .lr').forEach(function (row) {
      row.addEventListener('click', function (e) { var b = e.target.closest('.ld'), r = list[+row.getAttribute('data-i')]; var tgt = b ? +b.getAttribute('data-d') : partner(DK[U.sel()]).i; U.loadTrack(tgt, r.t); });
    });
  }
  function openSheet() { U.openSheet('aiSheet'); syncSheet(); renderRec(); }

  // top-bar buttons + MIDI-learnable controls
  U.C.ai = { type: 'btn', press: openSheet, on: function () { return AM.on; } };
  U.C.voice = { type: 'btn', press: listen, on: function () { return V.busy; } };
  U.C.automix = { type: 'btn', press: function () { setAutomix(!AM.on); }, on: function () { return AM.on; } };
  U.C.mixNow = { type: 'btn', press: mixNow };
  U.collect();

  return {
    KTECH: KTECH, verifyDeck: verifyDeck, recommend: recommend, exec: exec, setStyle: setStyle, STYLES: STYLES, listen: listen, setAutomix: setAutomix, mixNow: mixNow, state: AM,
    onLoaded: function (d, t) { if (U.isOpen('aiSheet')) renderRec(); },
    // called from the native Android speech recogniser
    voice: function (kind, data) { if (kind === 'result') onResult(data); else if (kind === 'error') onError(data); else if (kind === 'ready') U.toast('🎤 Figyelek…', 2000); else if (kind === 'end') { V.busy = false; syncSheet(); } }
  };
})();
