/* DJ Studio 3.0 – MI asszisztens: smart track recommender, automix (beat-matched transitions with
 * bass swap) and Hungarian voice commands. Everything runs on the phone; no account or API key needed. */
var AI = (function () {
  var E = Engine, DK = E.decks, U = UI, LET = U.LET, esc = U.esc;
  var S = store('ai_m') || {};
  var DEF = { beats: 16, eq: '1', src: 'all' };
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
    return { bpm: D.bpmNow() || D.an.bpm, cam: D.camelotNow ? D.camelotNow() : D.an.camelot, loud: D.an.loud, id: D.meta && D.meta.id };
  }
  function score(ref, a) {
    if (!a) return { s: 0.2, why: ['még nincs elemezve'] };
    var why = [], bd = bpmDiff(ref.bpm, a.bpm), kd = keyDist(ref.cam, a.camelot);
    var sB = clamp(1 - bd / 0.08, 0, 1), sK = [1, 0.85, 0.5, 0.5, 0.15][Math.min(4, Math.floor(kd))] || 0;
    if (kd >= 9) sK = 0.3;
    var dl = a.loud != null && ref.loud != null ? a.loud - ref.loud : 0, sE = 1 - Math.min(1, Math.abs(dl - 0.7) / 6);
    why.push((sK >= 0.85 ? '✓ ' : sK >= 0.5 ? '~ ' : '✗ ') + 'hangnem ' + (ref.cam || '?') + '→' + a.camelot);
    why.push((sB >= 0.75 ? '✓ ' : sB > 0.3 ? '~ ' : '✗ ') + 'BPM ' + Math.round(ref.bpm) + '→' + Math.round(a.bpm));
    if (a.loud != null && ref.loud != null) why.push(dl > 1 ? 'energia ↑' : dl < -1.5 ? 'energia ↓' : 'energia =');
    return { s: 0.42 * sB + 0.43 * sK + 0.15 * sE, why: why };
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
      return { t: t, id: id, a: a, s: sc.s, why: sc.why };
    });
    res.sort(function (x, y) { return y.s - x.s; });
    return res.slice(0, n || 8);
  }

  /* ================= automix ================= */
  var AM = { on: false, phase: 'idle', cur: null, nx: null, nextId: null, p: 0, cb0: 0, from: -1, to: 1, force: false, lastMsg: '' };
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
  function startMix(cur, nx) {
    setXfSides(cur, nx);
    E.setXfader(AM.from);
    nx.setFader(1); nx.setVal('low', S.eq === '1' ? -1 : 0); nx.setVal('hi', 0); nx.setVal('mid', 0);
    if (nx.loopOn) nx.exitLoop();
    E.setMaster(cur); nx.sync = true;
    var bib = beatPos(cur); bib = ((bib % 4) + 4) % 4;
    nx.seek(Math.max(0, nx.an.grid0 + bib * nx.beatLen()));
    nx.play(); nx.doSync(true);
    if (cur.meta) hist[cur.meta.id] = 1;
    AM.cur = cur; AM.nx = nx; AM.cb0 = beatPos(cur); AM.p = 0; AM.phase = 'mixing'; AM.force = false;
    status('Átúsztatás: ' + LET[cur.i] + ' → ' + LET[nx.i] + ' (' + S.beats + ' ütem)');
  }
  function endMix() {
    var cur = AM.cur, nx = AM.nx;
    if (cur) { cur.pause(); cur.setVal('low', 0); cur.setVal('hi', 0); cur.setVal('mid', 0); }
    if (nx) { nx.setVal('low', 0); nx.setVal('hi', 0); nx.sync = false; nx.corr = 0; nx.updateRate(); E.setMaster(nx); if (nx.meta) hist[nx.meta.id] = 1; }
    E.setXfader(AM.to);
    AM.phase = 'idle'; AM.cur = AM.nx = null; AM.nextId = null;
    status('Szól: ' + (nx && nx.meta ? nx.meta.title : '–'));
    if (U.isOpen('aiSheet')) renderRec();
  }
  function tick() {
    if (!AM.on) return;
    if (AM.phase === 'mixing') {
      var cur = AM.cur, nx = AM.nx;
      if (!nx.playing) { endMix(); return; }
      var p = cur.playing && cur.an ? (beatPos(cur) - AM.cb0) / S.beats : 1;
      p = clamp(p, 0, 1); AM.p = p;
      var x = p * p * (3 - 2 * p); // smoothstep fade
      E.setXfader(AM.from + (AM.to - AM.from) * x);
      if (S.eq === '1') {
        var sw = clamp((p - 0.45) / 0.1, 0, 1); // bass swap around the middle of the blend
        cur.setVal('low', -sw); nx.setVal('low', -1 + sw);
        cur.setVal('hi', -0.4 * clamp((p - 0.6) / 0.4, 0, 1));
      }
      if (p >= 1) endMix();
      return;
    }
    var D = playingDeck();
    if (!D) {
      var ld = DK.filter(function (x) { return x.an && U.side().indexOf(x.i) >= 0 && !U.isLoading(x.i); })[0];
      if (ld) { E.resume(); ld.play(); E.setMaster(ld); E.setXfader(ld.xfAssign === 'B' ? 1 : -1); hist[ld.meta.id] = 1; status('Automix indul: ' + ld.meta.title); }
      else if (AM.phase !== 'loading') { var r = recommend(U.sel(), 1)[0]; if (r) { AM.phase = 'loading'; U.loadTrack(U.sel(), r.t).then(function () { AM.phase = 'idle'; }); status('Első szám betöltése…'); } else status('Nyiss meg zenéket (☰ Zenék), az Automix onnan válogat'); }
      return;
    }
    var nx = partner(D), real = (D.duration() - D.pos()) / Math.max(0.05, D.rate()), bl = 60 / (D.bpmNow() || 120), trans = S.beats * bl;
    var nxReady = nx.an && nx.meta && nx.meta.id === AM.nextId && !nx.playing;
    if (!nxReady && AM.phase === 'ready') AM.phase = 'idle';
    // the DJ loaded something on the other deck themselves: respect it as the next track
    if (!nxReady && AM.phase !== 'loading' && nx.an && nx.meta && !nx.playing && !hist[nx.meta.id] && !U.isLoading(nx.i)) { AM.nextId = nx.meta.id; AM.phase = 'ready'; nxReady = true; }
    if (!nxReady && AM.phase === 'idle' && (real < trans + 75 || AM.force)) { if (!nx.playing) prepare(D, nx); }
    if (nxReady && (AM.force || real <= trans + 8 * bl)) {
      var bp = beatPos(D), inBar = ((bp % 4) + 4) % 4;
      if (AM.force || inBar < 0.35 || real <= trans) startMix(D, nx); // start on a downbeat
    } else if (AM.phase === 'ready') status('Következő: ' + nx.meta.title + ' · átúsztatás ' + Math.max(0, Math.round(real - trans - 8 * bl)) + ' mp múlva');
  }
  setInterval(tick, 120);
  function setAutomix(on) {
    AM.on = on; AM.force = false;
    if (!on) { if (AM.phase === 'mixing') endMix(); AM.phase = 'idle'; status('Automix kikapcsolva'); }
    else { E.resume(); status('Automix bekapcsolva'); }
    syncSheet(); U.toast(on ? '🤖 Automix BE – az app választja és keveri a számokat' : 'Automix KI', 2500);
  }
  function mixNow() {
    if (!AM.on) setAutomix(true);
    if (AM.phase === 'mixing') return;
    AM.force = true; U.toast('Átúsztatás indul, amint a következő szám betöltött');
  }

  /* ================= voice commands ================= */
  var NUM = { 'egy': 1, 'ket': 2, 'ketto': 2, 'harom': 3, 'negy': 4, 'nyolc': 8, 'tizenhat': 16, 'harminckett': 32, 'harminc ketto': 32, 'hatvannegy': 64, 'fel': 0.5 };
  function norm(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s.replace(/[.,!?;:"„”]/g, ' ').replace(/\s+/g, ' ').trim();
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
    if (/automix|auto mix|automata|dj mod/.test(s)) { setAutomix(!off); return done('Automix ' + (off ? 'KI' : 'BE')); }
    if (/(at ?usztat|keverj|atmenet|kevers|valts|kovetkezo szamra)/.test(s)) { var nb = numIn(s); if (nb && [4, 8, 16, 32, 64].indexOf(nb) >= 0) { S.beats = nb; save(); } mixNow(); return done('átúsztatás ' + S.beats + ' ütem alatt'); }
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
    // try the alternatives until one is understood
    for (var i = 0; i < list.length; i++) { var s = norm(list[i]); if (s && quietTry(list[i])) return; }
    exec(list[0]);
  }
  function quietTry(t) { var tst = U.toast; var hit = false; U.toast = function (m) { if (m.indexOf('Nem értettem') < 0) { hit = true; tst.apply(null, arguments); } }; try { exec(t); } finally { U.toast = tst; } return hit; }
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
    '<div class="srow"><span>Átmenet hossza</span><div id="amBeats">' + [8, 16, 32, 64].map(function (b) { return '<button class="sb" data-v="' + b + '">' + b + ' ütem</button>'; }).join('') + '</div></div>' +
    '<div class="srow"><span>Keverés</span><div id="amEq"><button class="sb" data-v="1">Basszuscsere (EQ)</button><button class="sb" data-v="0">Csak crossfader</button></div></div>' +
    '<div class="srow"><span>Zenék forrása</span><div id="amSrc"><button class="sb" data-v="list">Aktuális lista</button><button class="sb" data-v="all">Lista + minden elemzett</button></div></div>' +
    '<h3 id="aiRecT" class="aiH">Ajánlott következő számok</h3><div id="aiRec"></div>' +
    '<h3 class="aiH">🎤 Hangparancsok (példák)</h3><p class="aiHelp">„<b>B deck indul</b>” · „<b>A stop</b>” · „<b>sync B</b>” · „<b>automix be</b>” · „<b>keverj át 32 ütem</b>” · „<b>ének ki</b>” / „<b>dob vissza</b>” · „<b>acapella</b>” · „<b>instrumentális</b>” · „<b>loop 8</b>” · „<b>echo be</b>” · „<b>felvétel indul</b>” · „<b>hangosabb</b>” · „<b>mi illik ide?</b>” · „<b>következőt töltsd be</b>”</p>' +
    '<p class="aiHelp">Tipp: hangparancsnál tartsd közel a telefont, vagy halkítsd le egy pillanatra a hangszórót.</p>' +
    '</div>';
  $('#app').appendChild(sheet);
  $('#aiClose').onclick = function () { sheet.classList.remove('show'); };
  $('#aiVoice').onclick = listen;
  $('#amNow').onclick = mixNow;
  function group(id, key, conv, after) {
    $$('#' + id + ' [data-v]').forEach(function (b) { b.addEventListener('click', function () { S[key] = conv(b.getAttribute('data-v')); save(); syncSheet(); if (after) after(); U.buzz(); }); });
  }
  $$('#amOn [data-v]').forEach(function (b) { b.addEventListener('click', function () { setAutomix(b.getAttribute('data-v') === '1'); }); });
  group('amBeats', 'beats', Number); group('amEq', 'eq', String); group('amSrc', 'src', String, renderRec);
  function syncSheet() {
    var mark = function (id, v) { $$('#' + id + ' [data-v]').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === String(v)); }); };
    mark('amOn', AM.on ? '1' : '0'); mark('amBeats', S.beats); mark('amEq', S.eq); mark('amSrc', S.src);
    var vb = $('#aiVoice'); if (vb) { vb.textContent = V.busy ? '■ Figyelek…' : '🎤 Hangparancs'; vb.classList.toggle('on', V.busy); }
    status(AM.lastMsg || (AM.on ? 'Automix bekapcsolva' : 'Automix kikapcsolva'));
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
    recommend: recommend, exec: exec, listen: listen, setAutomix: setAutomix, mixNow: mixNow, state: AM,
    onLoaded: function (d, t) { if (U.isOpen('aiSheet')) renderRec(); },
    // called from the native Android speech recogniser
    voice: function (kind, data) { if (kind === 'result') onResult(data); else if (kind === 'error') onError(data); else if (kind === 'ready') U.toast('🎤 Figyelek…', 2000); else if (kind === 'end') { V.busy = false; syncSheet(); } }
  };
})();
