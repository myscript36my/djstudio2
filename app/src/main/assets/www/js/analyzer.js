/* DJ Studio 2.7 – 📊 Zene-analizátor: live master spectrum (1/6 octave, peak hold), loudness meter,
 * stereo correlation (phase) meter, beat-phase meter between decks, and a per-deck track report:
 * BPM + confidence, key / Camelot + confidence (+ alternative), energy 1–10, loudness,
 * structure timeline (intro / build / drop / break / outro) with the AI mix-in / mix-out points. */
var Analyzer = (function () {
  var E = Engine, DK = E.decks, U = UI, LET = U.LET, ctx = E.ctx, esc = U.esc;
  var SEGC = { intro: '#3d8bff', build: '#ffd23d', drop: '#ff3d6e', groove: '#ff9a3d', break: '#9b6bff', outro: '#3dc9ff' };
  var SEGN = { intro: 'INTRO', build: 'BUILD', drop: 'DROP', groove: 'GROOVE', break: 'BREAK', outro: 'OUTRO' };
  function $(s) { return document.querySelector(s); }
  function fmt(s) { s = Math.max(0, Math.floor(s || 0)); return Math.floor(s / 60) + ':' + ('0' + s % 60).slice(-2); }

  /* taps on the master bus */
  var an = null, anL = null, anR = null, fbuf, tL, tR;
  function taps() {
    if (an) return;
    an = ctx.createAnalyser(); an.fftSize = 8192; an.smoothingTimeConstant = 0.6;
    var sp = ctx.createChannelSplitter(2); anL = ctx.createAnalyser(); anR = ctx.createAnalyser(); anL.fftSize = anR.fftSize = 2048;
    E.masterTap.connect(an); E.masterTap.connect(sp); sp.connect(anL, 0); sp.connect(anR, 1);
    fbuf = new Float32Array(an.frequencyBinCount); tL = new Float32Array(2048); tR = new Float32Array(2048);
  }

  var sheet = document.createElement('div'); sheet.id = 'anaSheet'; sheet.className = 'sheet';
  sheet.innerHTML = '<div class="shead"><h2>📊 Zene-analizátor</h2><div class="sp"></div><button class="sb" id="anaRe">↻ Újraelemzés</button><button class="sb close" id="anaClose">✕</button></div>' +
    '<div class="anaBody"><div class="anaLive"><canvas id="anaSpec"></canvas><div class="anaMeters"><div><span>HANGERŐ</span><b id="anaLu">–</b></div><div><span>FÁZIS (L/R)</span><b id="anaCo">–</b></div><div><span>BEAT FÁZIS</span><b id="anaPh">–</b></div><div><span>MASTER BPM</span><b id="anaBpm">–</b></div></div></div>' +
    '<div class="anaRow2"><div class="anaSgW"><canvas id="anaSg"></canvas><small>Spektrogram (élő, master)</small></div><div class="anaWheelW"><canvas id="anaWheel"></canvas><small>Camelot-kerék: deckek hangneme, zöld = harmonikusan illik</small></div></div>' +
    '<div id="anaDecks"></div>' +
    '<p class="aiHelp">Színek: <i style="color:#3d8bff">■</i> intro · <i style="color:#ffd23d">■</i> build · <i style="color:#ff3d6e">■</i> drop · <i style="color:#ff9a3d">■</i> groove · <i style="color:#9b6bff">■</i> break · <i style="color:#3dc9ff">■</i> outro · ▼ MI mix-in / mix-out. Az MI hot cue-k (1 intro, 2 drop, 3 break, 4 outro) automatikusan beállnak, ha a számhoz még nincs mentett cue. A szerkezetsáv a deck áttekintő hullámformája alján is látszik.</p>' +
    '</div>';
  $('#app').appendChild(sheet);
  $('#anaClose').onclick = function () { sheet.classList.remove('show'); };
  $('#anaRe').onclick = function () {
    var d = U.sel(), D = DK[d]; if (!D.buf) { U.toast('A kiválasztott deck üres'); return; }
    U.toast(LET[d] + ': újraelemzés…');
    Analysis.analyze(D.buf).then(function (a) { a.dur = D.buf.duration; D.an = a; D.applyShift && D.applyShift(); if (window.GridLib) GridLib.mark(D, 'reanalyzed'); render(true); U.toast(LET[d] + ': ' + a.bpm + ' BPM · ' + a.camelot + ' · E' + a.energy); });
  };

  function bar(v, col) { return '<span class="anaBar"><i style="width:' + Math.round(Math.max(0, Math.min(1, v)) * 100) + '%;background:' + col + '"></i></span>'; }
  var sig = '';
  function render(force) {
    var vis = U.side(), h = '', s2 = '';
    vis.forEach(function (d) { var D = DK[d]; s2 += d + (D.meta ? D.meta.id : '-') + (D.an ? D.an.bpm + D.an.camelot + D.an.grid0 + (D.an.master ? 'm' : '') : ''); });
    if (!force && s2 === sig) return; sig = s2;
    vis.forEach(function (d) {
      var D = DK[d], a = D.an;
      h += '<div class="anaDeck" style="border-left-color:' + U.COL[d] + '"><div class="anaT"><b style="color:' + U.COL[d] + '">' + LET[d] + '</b> ' + (D.meta ? esc(D.meta.title) : 'üres deck') + '</div>';
      if (a) {
        var conf = a.bpmConf != null ? a.bpmConf : 0.5, kc = a.keyConf != null ? a.keyConf : 0.5;
        h += '<div class="anaG">' +
          '<div><span>BPM</span><b>' + (a.bpm % 1 ? a.bpm.toFixed(2) : a.bpm) + '</b>' + bar(conf, conf > 0.6 ? '#2ecc40' : conf > 0.3 ? '#fc0' : '#f44') + '<small>biztosság ' + Math.round(conf * 100) + '%</small></div>' +
          '<div><span>HANGNEM</span><b>' + a.camelot + ' · ' + a.key + '</b>' + bar(kc, kc > 0.6 ? '#2ecc40' : kc > 0.3 ? '#fc0' : '#f44') + '<small>' + Math.round(kc * 100) + '%' + (a.keyAlt ? ' · alt: ' + a.keyAlt : '') + '</small></div>' +
          '<div><span>ENERGIA</span><b>' + (a.energy || '–') + ' / 10</b>' + bar((a.energy || 0) / 10, 'linear-gradient(90deg,#3d8bff,#ff3d6e)') + '<small>kick: ' + Math.round((a.kick || 0) * 100) + '%</small></div>' +
          '<div><span>HANGOSSÁG</span><b>' + (a.loud != null ? a.loud.toFixed(1) + ' dB' : '–') + '</b>' + bar(((a.loud || -20) + 24) / 20, '#7fd') + '<small>' + fmt(D.duration()) + '</small></div>' +
          '</div>';
        var M = a.master, Bc = a.balance;
        if (M) {
          var lufsCol = M.lufs > -6 ? '#f44' : M.lufs > -9 ? '#fc0' : '#2ecc40', plrCol = M.plr < 6 ? '#f44' : M.plr < 9 ? '#fc0' : '#2ecc40';
          h += '<div class="anaG anaM">' +
            '<div><span>INTEGRÁLT HANGERŐ</span><b style="color:' + lufsCol + '">' + M.lufs + ' LUFS</b><small>tartomány (LRA): ' + M.lra + ' LU</small></div>' +
            '<div><span>CSÚCS / DINAMIKA</span><b>' + M.peak + ' dBFS</b><small style="color:' + plrCol + '">PLR ' + M.plr + ' dB ' + (M.plr < 6 ? '(nagyon tömörített)' : M.plr < 9 ? '(erősen tömörített)' : '(jó dinamika)') + '</small></div>' +
            '<div><span>SZTEREÓ</span><b>' + Math.round(M.width * 100) + '% szélesség</b><small style="color:' + (M.corr < 0 ? '#f44' : '#999') + '">korreláció ' + M.corr.toFixed(2) + (M.corr < 0 ? ' ⚠ fázisprobléma' : '') + '</small></div>' +
            '<div><span>TORZÍTÁS</span><b style="color:' + (M.clips ? '#f44' : '#2ecc40') + '">' + (M.clips ? M.clips + ' clip' : 'nincs clip') + '</b><small>' + (Bc ? 'mély ' + Math.round(Bc.low * 100) + '% · közép ' + Math.round(Bc.mid * 100) + '% · magas ' + Math.round(Bc.high * 100) + '%' : '') + '</small></div>' +
            '</div>';
        }
        if (a.tempoCurve && a.tempoCurve.length > 2) {
          var sd = a.tempoStd || 0, stTxt = sd < 0.06 ? '✓ stabil, gépi tempó' : sd < 0.3 ? '~ enyhén ingadozó tempó' : '⚠ változó tempó (élő/analóg felvétel) – a SYNC folyamatosan igazít';
          h += '<div class="anaTcW"><canvas class="anaTc" data-d="' + d + '"></canvas><small>Tempógörbe: ' + stTxt + ' (szórás ' + sd.toFixed(2) + ' BPM)</small></div>';
        }
        h += '<canvas class="anaTl" data-d="' + d + '"></canvas>';
        if (a.segs) h += '<div class="anaSegs">' + a.segs.map(function (sg) { return '<span style="border-color:' + SEGC[sg.t] + '">' + SEGN[sg.t] + ' ' + fmt(sg.s) + '</span>'; }).join('') + '</div>';
      } else h += '<div class="msg">Tölts be egy számot erre a deckre.</div>';
      h += '</div>';
    });
    $('#anaDecks').innerHTML = h;
  }
  function drawTimeline(cv) {
    var d = +cv.getAttribute('data-d'), D = DK[d], a = D.an; if (!a) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth * dpr, H = cv.clientHeight * dpr;
    if (!W) return; if (cv.width !== W) { cv.width = W; cv.height = H; }
    var g = cv.getContext('2d'), dur = D.duration() || 1; g.clearRect(0, 0, W, H);
    if (a.segs) a.segs.forEach(function (sg) { g.fillStyle = SEGC[sg.t]; g.globalAlpha = 0.8; g.fillRect(sg.s / dur * W, H * 0.3, Math.max(1, (sg.e - sg.s) / dur * W - 1), H * 0.45); });
    g.globalAlpha = 1;
    // energy curve from the waveform RMS
    var rm = a.wf && a.wf.rms; if (rm) { g.strokeStyle = 'rgba(255,255,255,.55)'; g.lineWidth = dpr; g.beginPath(); var st = Math.max(1, Math.floor(rm.length / W)); for (var x = 0; x < W; x++) { var i = Math.floor(x / W * rm.length), m = 0; for (var j = i; j < i + st && j < rm.length; j++) m = Math.max(m, rm[j]); var y = H * 0.75 - m / 255 * H * 0.45; if (x) g.lineTo(x, y); else g.moveTo(x, y); } g.stroke(); }
    function mark(t, col, lbl) { if (t == null) return; var x = t / dur * W; g.fillStyle = col; g.beginPath(); g.moveTo(x - 5 * dpr, 0); g.lineTo(x + 5 * dpr, 0); g.lineTo(x, 8 * dpr); g.fill(); g.font = (9 * dpr) + 'px Arial'; g.fillText(lbl, Math.min(W - 40 * dpr, x + 6 * dpr), 8 * dpr); }
    mark(a.mixIn, '#2ecc40', 'MIX IN'); mark(a.mixOut, '#ff9500', 'MIX OUT');
    var px = D.pos() / dur * W; g.fillStyle = '#fff'; g.fillRect(px - dpr, 0, 2 * dpr, H);
  }

  function drawTempo(cv) {
    var d = +cv.getAttribute('data-d'), D = DK[d], a = D.an; if (!a || !a.tempoCurve) return;
    var dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth * dpr, H = cv.clientHeight * dpr; if (!W) return;
    if (cv.width !== W) { cv.width = W; cv.height = H; }
    var g = cv.getContext('2d'), c = a.tempoCurve, dur = D.duration() || 1, lo = a.bpm * 0.985, hi = a.bpm * 1.015;
    g.clearRect(0, 0, W, H); g.fillStyle = '#07080a'; g.fillRect(0, 0, W, H);
    var y0 = H - (a.bpm - lo) / (hi - lo) * H; g.fillStyle = '#333'; g.fillRect(0, y0, W, dpr);
    g.font = (9 * dpr) + 'px Arial'; g.fillStyle = '#666'; g.fillText(a.bpm.toFixed(2), 3 * dpr, y0 - 2 * dpr);
    g.strokeStyle = U.COL[d]; g.lineWidth = 1.5 * dpr; g.beginPath();
    c.forEach(function (p, i) { var x = p.t / dur * W, y = H - (Math.max(lo, Math.min(hi, p.bpm)) - lo) / (hi - lo) * H; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
    g.stroke();
    var px = D.pos() / dur * W; g.fillStyle = '#fff'; g.fillRect(px - dpr / 2, 0, dpr, H);
  }
  var sgCol = null;
  function drawSpectrogram() {
    var cv = $('#anaSg'), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.round(cv.clientWidth * dpr), H = Math.round(cv.clientHeight * dpr);
    if (!W) return; if (cv.width !== W || cv.height !== H) { cv.width = W; cv.height = H; var g0 = cv.getContext('2d'); g0.fillStyle = '#000'; g0.fillRect(0, 0, W, H); sgCol = null; }
    var g = cv.getContext('2d'), step = Math.max(1, Math.round(dpr));
    g.drawImage(cv, -step, 0);
    if (!sgCol || sgCol.height !== H) { sgCol = g.createImageData(step, H); }
    var sr = ctx.sampleRate, binHz = sr / an.fftSize, data = sgCol.data;
    for (var y = 0; y < H; y++) {
      var f = 25 * Math.pow(18000 / 25, 1 - y / H), k = Math.min(fbuf.length - 1, Math.max(1, Math.round(f / binHz)));
      var v = Math.max(0, Math.min(1, (fbuf[k] + 95) / 80)), r, gg, bb;
      // black → blue → magenta → orange → white
      if (v < 0.25) { r = 0; gg = 0; bb = v * 4 * 160; } else if (v < 0.5) { r = (v - 0.25) * 4 * 200; gg = 0; bb = 160; } else if (v < 0.75) { r = 200 + (v - 0.5) * 4 * 55; gg = (v - 0.5) * 4 * 140; bb = 160 - (v - 0.5) * 4 * 160; } else { r = 255; gg = 140 + (v - 0.75) * 4 * 115; bb = (v - 0.75) * 4 * 255; }
      for (var x = 0; x < step; x++) { var o = (y * step + x) * 4; data[o] = r; data[o + 1] = gg; data[o + 2] = bb; data[o + 3] = 255; }
    }
    g.putImageData(sgCol, W - step, 0);
  }
  function drawWheel() {
    var cv = $('#anaWheel'), dpr = Math.min(2, window.devicePixelRatio || 1), S = Math.round(Math.min(cv.clientWidth, cv.clientHeight) * dpr);
    if (!S) return; if (cv.width !== S) { cv.width = S; cv.height = S; }
    var vis = U.side(), sig = vis.map(function (d) { var D = DK[d]; return D.an ? D.camelotNow() : '-'; }).join() + U.sel();
    if (drawWheel.sig === sig) return; drawWheel.sig = sig;
    var g = cv.getContext('2d'), c = S / 2; g.clearRect(0, 0, S, S);
    var keys = {}, ref = DK[U.sel()].an ? DK[U.sel()].camelotNow() : null;
    vis.forEach(function (d) { var D = DK[d]; if (D.an) { var k = D.camelotNow(); (keys[k] = keys[k] || []).push(d); } });
    function compat(k) { return ref && window.Analysis && Analysis.compatible(k, ref); }
    for (var ring = 0; ring < 2; ring++) {
      var r0 = ring ? c * 0.36 : c * 0.66, r1 = ring ? c * 0.64 : c * 0.97, L = ring ? 'A' : 'B';
      for (var n = 1; n <= 12; n++) {
        var a0 = -Math.PI / 2 + (n - 1) * Math.PI / 6 - Math.PI / 12, a1 = a0 + Math.PI / 6, k = n + L, on = keys[k];
        g.beginPath(); g.arc(c, c, r1, a0, a1); g.arc(c, c, r0, a1, a0, true); g.closePath();
        g.fillStyle = on ? U.COL[on[0]] : compat(k) ? 'rgba(46,204,64,0.35)' : 'hsla(' + ((n - 1) * 30) + ',55%,' + (ring ? 22 : 28) + '%,1)';
        g.fill(); g.strokeStyle = '#0c0d10'; g.lineWidth = 2 * dpr; g.stroke();
        var am = (a0 + a1) / 2, rr = (r0 + r1) / 2;
        g.fillStyle = on ? '#000' : '#ddd'; g.font = 'bold ' + Math.round(c * 0.085) + 'px Arial'; g.textAlign = 'center'; g.textBaseline = 'middle';
        g.fillText(k, c + Math.cos(am) * rr, c + Math.sin(am) * rr);
      }
    }
    g.fillStyle = '#888'; g.font = Math.round(c * 0.09) + 'px Arial'; g.fillText(ref ? 'ref: ' + LET[U.sel()] : '', c, c);
  }

  /* live view */
  var peaks = [], raf = 0;
  function bands(W) { // 1/6-octave bands 25 Hz – 18 kHz
    var out = [], f = 25; while (f < 18000) { out.push([f, f * Math.pow(2, 1 / 6)]); f *= Math.pow(2, 1 / 6); } return out;
  }
  var BANDS = bands();
  function loop() {
    if (!sheet.classList.contains('show')) { raf = 0; return; }
    raf = requestAnimationFrame(loop);
    var cv = $('#anaSpec'), dpr = Math.min(2, window.devicePixelRatio || 1), W = cv.clientWidth * dpr, H = cv.clientHeight * dpr;
    if (W && cv.width !== W) { cv.width = W; cv.height = H; }
    var g = cv.getContext('2d'); g.fillStyle = '#07080a'; g.fillRect(0, 0, W, H);
    an.getFloatFrequencyData(fbuf);
    var sr = ctx.sampleRate, binHz = sr / an.fftSize, nb = BANDS.length, bw = W / nb;
    g.strokeStyle = '#1c1f25'; g.lineWidth = 1; g.font = (9 * dpr) + 'px Arial'; g.fillStyle = '#555';
    [-12, -24, -36, -48, -60].forEach(function (db) { var y = H * (-db / 72); g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke(); g.fillText(db + ' dB', 3 * dpr, y - 2); });
    [50, 100, 250, 500, 1000, 2500, 5000, 10000].forEach(function (f) { var i = Math.log(f / 25) / Math.log(Math.pow(2, 1 / 6)); var x = i * bw; g.fillStyle = '#555'; g.fillText(f >= 1000 ? f / 1000 + 'k' : f, x + 2, H - 3 * dpr); });
    for (var b = 0; b < nb; b++) {
      var lo = Math.max(1, Math.floor(BANDS[b][0] / binHz)), hi = Math.max(lo + 1, Math.ceil(BANDS[b][1] / binHz)), p = 0, n = 0;
      for (var k = lo; k < hi && k < fbuf.length; k++) { p += Math.pow(10, fbuf[k] / 10); n++; }
      var db = n ? 10 * Math.log(p / n + 1e-12) / Math.LN10 + 6 : -100, v = Math.max(0, Math.min(1, 1 + db / 72));
      peaks[b] = Math.max(v, (peaks[b] || 0) - 0.006);
      var x = b * bw, hgt = v * H;
      g.fillStyle = 'hsl(' + Math.round(210 - b / nb * 210) + ',85%,' + Math.round(40 + v * 20) + '%)';
      g.fillRect(x + 1, H - hgt, Math.max(1, bw - 2), hgt);
      g.fillStyle = '#fff'; g.fillRect(x + 1, H - peaks[b] * H, Math.max(1, bw - 2), Math.max(1, dpr));
    }
    // loudness (short-term RMS of the master, dBFS) and L/R correlation
    anL.getFloatTimeDomainData(tL); anR.getFloatTimeDomainData(tR);
    var sl = 0, sr2 = 0, slr = 0; for (var i = 0; i < tL.length; i++) { sl += tL[i] * tL[i]; sr2 += tR[i] * tR[i]; slr += tL[i] * tR[i]; }
    var rms = Math.sqrt((sl + sr2) / (2 * tL.length)), lu = 20 * Math.log(rms + 1e-9) / Math.LN10, co = slr / Math.sqrt(sl * sr2 + 1e-12);
    loop.lu = loop.lu == null ? lu : loop.lu * 0.9 + lu * 0.1;
    setT('#anaLu', rms < 1e-5 ? 'csend' : loop.lu.toFixed(1) + ' dBFS', loop.lu > -6 ? '#f44' : loop.lu > -10 ? '#fc0' : '#2ecc40');
    setT('#anaCo', rms < 1e-5 ? '–' : (co >= 0 ? '+' : '') + co.toFixed(2) + (co < 0 ? ' ⚠ fázisprobléma' : co > 0.9 ? ' mono' : ' sztereó'), co < 0 ? '#f44' : '#2ecc40');
    // beat phase between the two decks on screen
    var sd = U.side(), A = DK[sd[0]], B = DK[sd[1]], m = E.masterDeck();
    if (A.an && B.an && A.playing && B.playing) { var dl = B.phaseDelta(A) * A.beatLen() * 1000; setT('#anaPh', (dl >= 0 ? '+' : '') + dl.toFixed(0) + ' ms', Math.abs(dl) < 10 ? '#2ecc40' : Math.abs(dl) < 25 ? '#fc0' : '#f44'); }
    else setT('#anaPh', '–', '');
    setT('#anaBpm', m ? m.bpmNow().toFixed(2) : '–', '');
    drawSpectrogram(); drawWheel();
    render(false);
    [].forEach.call(document.querySelectorAll('#anaDecks .anaTl'), drawTimeline);
    [].forEach.call(document.querySelectorAll('#anaDecks .anaTc'), drawTempo);
  }
  function setT(sel, t, col) { var e = $(sel); if (e._t !== t) { e._t = t; e.textContent = t; } if (e._c !== col) { e._c = col; e.style.color = col; } }
  function open() { taps(); U.openSheet('anaSheet'); render(true); if (!raf) raf = requestAnimationFrame(loop); }

  U.C.analyzer = { type: 'btn', press: open, on: function () { return U.isOpen('anaSheet'); } };
  U.collect();
  return { open: open };
})();
