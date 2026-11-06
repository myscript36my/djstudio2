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
    '<div id="anaDecks"></div>' +
    '<p class="aiHelp">Színek: <i style="color:#3d8bff">■</i> intro · <i style="color:#ffd23d">■</i> build · <i style="color:#ff3d6e">■</i> drop · <i style="color:#ff9a3d">■</i> groove · <i style="color:#9b6bff">■</i> break · <i style="color:#3dc9ff">■</i> outro · ▼ MI mix-in / mix-out. Az MI hot cue-k (1 intro, 2 drop, 3 break, 4 outro) automatikusan beállnak, ha a számhoz még nincs mentett cue. A szerkezetsáv a deck áttekintő hullámformája alján is látszik.</p>' +
    '</div>';
  $('#app').appendChild(sheet);
  $('#anaClose').onclick = function () { sheet.classList.remove('show'); };
  $('#anaRe').onclick = function () {
    var d = U.sel(), D = DK[d]; if (!D.buf) { U.toast('A kiválasztott deck üres'); return; }
    U.toast(LET[d] + ': újraelemzés…');
    Analysis.analyze(D.buf).then(function (a) { a.dur = D.buf.duration; D.an = a; D.applyShift && D.applyShift(); render(true); U.toast(LET[d] + ': ' + a.bpm + ' BPM · ' + a.camelot + ' · E' + a.energy); });
  };

  function bar(v, col) { return '<span class="anaBar"><i style="width:' + Math.round(Math.max(0, Math.min(1, v)) * 100) + '%;background:' + col + '"></i></span>'; }
  var sig = '';
  function render(force) {
    var vis = U.side(), h = '', s2 = '';
    vis.forEach(function (d) { var D = DK[d]; s2 += d + (D.meta ? D.meta.id : '-') + (D.an ? D.an.bpm + D.an.camelot + D.an.grid0 : ''); });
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
          '</div><canvas class="anaTl" data-d="' + d + '"></canvas>';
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
    render(false);
    [].forEach.call(document.querySelectorAll('#anaDecks .anaTl'), drawTimeline);
  }
  function setT(sel, t, col) { var e = $(sel); if (e._t !== t) { e._t = t; e.textContent = t; } if (e._c !== col) { e._c = col; e.style.color = col; } }
  function open() { taps(); U.openSheet('anaSheet'); render(true); if (!raf) raf = requestAnimationFrame(loop); }

  U.C.analyzer = { type: 'btn', press: open, on: function () { return U.isOpen('anaSheet'); } };
  U.collect();
  return { open: open };
})();
