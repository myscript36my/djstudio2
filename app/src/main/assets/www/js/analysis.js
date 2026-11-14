/* Track analysis (DJ Studio 2.7 Pro analyzer): 3-band waveform, BPM + confidence, downbeat-aligned beatgrid,
 * musical key (Camelot) + confidence, energy 1–10, song structure (intro / build / drop / break / outro),
 * mix-in / mix-out points for the AI automix. */
var Analysis = (function () {
  var SR = 11025, WF_RATE = 300, OFPS = 100;
  function tick() { return new Promise(function (r) { setTimeout(r, 0); }); }

  function render(buf) {
    var len = Math.ceil(buf.duration * SR);
    var oc = new OfflineAudioContext(4, len, SR);
    var src = oc.createBufferSource(); src.buffer = buf;
    var mg = oc.createChannelMerger(4);
    function bq(type, f, q) { var b = oc.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q) b.Q.value = q; return b; }
    var lp1 = bq('lowpass', 180), lp2 = bq('lowpass', 180);
    var bh = bq('highpass', 250), bl = bq('lowpass', 2500);
    var hp1 = bq('highpass', 2800), hp2 = bq('highpass', 2800);
    src.connect(lp1); lp1.connect(lp2); lp2.connect(mg, 0, 0);
    src.connect(bh); bh.connect(bl); bl.connect(mg, 0, 1);
    src.connect(hp1); hp1.connect(hp2); hp2.connect(mg, 0, 2);
    src.connect(mg, 0, 3);
    mg.connect(oc.destination);
    src.start(0);
    return oc.startRendering();
  }

  function envelope(data, hop) {
    var n = Math.floor(data.length / hop), out = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var m = 0, o = i * hop;
      for (var j = 0; j < hop; j++) { var v = data[o + j]; if (v < 0) v = -v; if (v > m) m = v; }
      out[i] = m;
    }
    return out;
  }
  function energy(data, hop) {
    var n = Math.floor(data.length / hop), out = new Float32Array(n);
    for (var i = 0; i < n; i++) { var s = 0, o = i * hop; for (var j = 0; j < hop; j++) { var v = data[o + j]; s += v * v; } out[i] = Math.sqrt(s / hop); }
    return out;
  }

  function waveform(r) {
    var hop = Math.round(SR / WF_RATE);
    var low = envelope(r.getChannelData(0), hop), mid = envelope(r.getChannelData(1), hop), high = envelope(r.getChannelData(2), hop);
    var mx = 1e-6, i;
    for (i = 0; i < low.length; i++) { if (low[i] > mx) mx = low[i]; if (mid[i] > mx) mx = mid[i]; if (high[i] * 1.6 > mx) mx = high[i] * 1.6; }
    var L = new Uint8Array(low.length), M = new Uint8Array(low.length), H = new Uint8Array(low.length);
    for (i = 0; i < low.length; i++) {
      L[i] = Math.min(255, Math.pow(low[i] / mx, 0.8) * 255);
      M[i] = Math.min(255, Math.pow(mid[i] / mx, 0.8) * 255);
      H[i] = Math.min(255, Math.pow(high[i] * 1.6 / mx, 0.8) * 255);
    }
    // full-band RMS (inner "body" of the waveform) + loudness for auto gain
    var full = r.getChannelData(3), rms = energy(full, hop), rmx = 1e-6;
    for (i = 0; i < rms.length; i++) if (rms[i] > rmx) rmx = rms[i];
    var Rm = new Uint8Array(low.length);
    for (i = 0; i < low.length; i++) Rm[i] = Math.min(255, Math.pow((rms[i] || 0) / rmx, 0.8) * 255);
    // loudness: 80th percentile of 400 ms RMS windows (dBFS)
    var win = Math.round(SR * 0.4), wins = [];
    for (var o = 0; o + win <= full.length; o += win) { var ss = 0; for (var j = o; j < o + win; j += 2) ss += full[j] * full[j]; wins.push(Math.sqrt(ss / (win / 2))); }
    wins.sort(function (a, b) { return a - b; });
    var loud = wins.length ? 20 * Math.log(Math.max(1e-5, wins[Math.floor(wins.length * 0.8)])) / Math.LN10 : -14;
    return { low: L, mid: M, high: H, rms: Rm, rate: SR / hop, loud: loud };
  }

  /* ---- tempo ---- */
  function onsets(r) {
    var hop = Math.round(SR / OFPS), fps = SR / hop;
    var lo = energy(r.getChannelData(0), hop), mi = energy(r.getChannelData(1), hop), hi = energy(r.getChannelData(2), hop);
    var n = lo.length, f = new Float32Array(n);
    for (var i = 1; i < n; i++) {
      var d = Math.max(0, lo[i] - lo[i - 1]) * 1.0 + Math.max(0, mi[i] - mi[i - 1]) * 0.6 + Math.max(0, hi[i] - hi[i - 1]) * 0.4;
      f[i] = d;
    }
    // remove local mean (adaptive threshold)
    var w = 16, out = new Float32Array(n), acc = 0;
    for (i = 0; i < n; i++) {
      acc += f[i]; if (i >= 2 * w) acc -= f[i - 2 * w];
      var c = i - w; if (c >= 0) out[c] = Math.max(0, f[c] - acc / (2 * w) * 1.1);
    }
    return { f: out, fps: fps };
  }

  function combScore(f, period, phase) {
    var s = 0, n = 0;
    for (var t = phase; t < f.length - 1; t += period) {
      var i = Math.floor(t), fr = t - i;
      s += f[i] * (1 - fr) + f[i + 1] * fr; n++;
    }
    return n ? s / n : 0;
  }
  function bestPhase(f, period) {
    var best = 0, bs = -1, steps = Math.ceil(period * 2);
    for (var k = 0; k < steps; k++) { var ph = k * period / steps, s = combScore(f, period, ph); if (s > bs) { bs = s; best = ph; } }
    return { phase: best, score: bs };
  }

  function tempo(o) {
    var f = o.f, fps = o.fps, n = f.length;
    // analyse middle 70% (skip intro/outro) for period estimation
    var a = Math.floor(n * 0.15), b = Math.floor(n * 0.85); if (b - a < fps * 20) { a = 0; b = n; }
    var seg = f.subarray(a, b);
    var minBpm = 70, maxBpm = 200, cands = [];
    for (var bpm = minBpm; bpm <= maxBpm; bpm += 0.5) {
      var p = 60 * fps / bpm, s = bestPhase(seg, p).score;
      cands.push([bpm, s]);
    }
    // fold octave errors: prefer 85-175 range, combine harmonic support
    var best = null, bs = -1;
    cands.forEach(function (c) {
      var bpm = c[0], s = c[1];
      var w = (bpm >= 85 && bpm <= 182) ? 1 : 0.75; // up to hard techno tempos
      if (bpm > 165) w *= 0.97;
      var sc = s * w;
      if (sc > bs) { bs = sc; best = bpm; }
    });
    // refine ±0.6 BPM in 0.01 steps
    var rb = best, rs = -1;
    for (var x = best - 0.6; x <= best + 0.6; x += 0.01) {
      var pr = bestPhase(seg, 60 * fps / x).score;
      if (pr > rs) { rs = pr; rb = x; }
    }
    // half-tempo check: prefer double tempo if it explains the onsets nearly as well
    var mean = 0; cands.forEach(function (c) { mean += c[1]; }); mean /= cands.length || 1;
    var conf = Math.max(0, Math.min(1, (bs / (mean + 1e-9) - 1.15) / 1.4));
    if (rb * 2 <= 182) {
      var sx = bestPhase(seg, 60 * fps / rb).score, s2 = bestPhase(seg, 60 * fps / (rb * 2)).score;
      if (s2 >= sx * 0.88) rb = rb * 2;
    }
    if (Math.abs(rb - Math.round(rb)) < 0.06) rb = Math.round(rb);
    else rb = Math.round(rb * 100) / 100;
    var period = 60 * fps / rb;
    var ph = bestPhase(f, period).phase;
    var first = ph / fps;
    while (first - 60 / rb > -0.001) first -= 60 / rb;
    if (first < 0) first += 60 / rb;
    // tempo curve: best local BPM (±2 %) in 16 s windows every 8 s → shows drifting / live-played tempo
    var curve = [], wl = Math.round(16 * fps), ws = Math.round(8 * fps);
    for (var w0 = 0; w0 + wl <= n; w0 += ws) {
      var sg = f.subarray(w0, w0 + wl), bb = rb, bsc = -1;
      for (var xi = -14; xi <= 14; xi++) { var xb = rb * (1 + xi * 0.0014), sc2 = bestPhase(sg, 60 * fps / xb).score; if (sc2 > bsc) { bsc = sc2; bb = xb; } }
      curve.push({ t: (w0 + wl / 2) / fps, bpm: Math.round(bb * 100) / 100, s: bsc });
    }
    var cm = 0, cv = 0, cn = 0; curve.forEach(function (c) { if (c.s > 0) { cm += c.bpm; cn++; } }); cm = cn ? cm / cn : rb;
    curve.forEach(function (c) { if (c.s > 0) cv += (c.bpm - cm) * (c.bpm - cm); }); var std = cn ? Math.sqrt(cv / cn) : 0;
    return { bpm: rb, grid0: first, conf: conf, curve: curve, std: std };
  }

  /* ---- key ---- */
  function fft(re, im) {
    var n = re.length, i, j, k, l;
    for (i = 1, j = 0; i < n; i++) {
      var bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
    }
    for (l = 2; l <= n; l <<= 1) {
      var ang = -2 * Math.PI / l, wr = Math.cos(ang), wi = Math.sin(ang);
      for (i = 0; i < n; i += l) {
        var cr = 1, ci = 0;
        for (k = 0; k < l / 2; k++) {
          var a = i + k, b = a + l / 2;
          var tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
          var ncr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = ncr;
        }
      }
    }
  }
  var MAJ = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  var MIN = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
  var NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  var CAM_MAJ = [8, 3, 10, 5, 12, 7, 2, 9, 4, 11, 6, 1];
  var CAM_MIN = [5, 12, 7, 2, 9, 4, 11, 6, 1, 8, 3, 10];
  function corr(a, b) {
    var ma = 0, mb = 0, i; for (i = 0; i < 12; i++) { ma += a[i]; mb += b[i]; } ma /= 12; mb /= 12;
    var s = 0, sa = 0, sb = 0; for (i = 0; i < 12; i++) { var x = a[i] - ma, y = b[i] - mb; s += x * y; sa += x * x; sb += y * y; }
    return s / Math.sqrt(sa * sb + 1e-12);
  }
  var TMAJ = [5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4], TMIN = [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4];
  function prof(a, b) { var sa = 0, sb = 0, i, o = []; for (i = 0; i < 12; i++) { sa += a[i]; sb += b[i]; } for (i = 0; i < 12; i++) o.push(a[i] / sa + b[i] / sb); return o; }
  var PMAJ = prof(MAJ, TMAJ), PMIN = prof(MIN, TMIN);
  function key(r) {
    var d = r.getChannelData(3), lo = r.getChannelData(0), N = 8192, frames = 260, chroma = new Float64Array(12);
    var a = Math.floor(d.length * 0.05), b = d.length - N - Math.floor(d.length * 0.05);
    if (b <= a) { a = 0; b = Math.max(1, d.length - N); }
    var win = new Float32Array(N); for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1));
    var binPc = new Int8Array(N / 2), binW = new Float32Array(N / 2);
    for (i = 1; i < N / 2; i++) {
      var fr = i * SR / N; if (fr < 50 || fr > 3500) { binPc[i] = -1; continue; }
      var midi = 69 + 12 * Math.log(fr / 440) / Math.LN2, nm = Math.round(midi);
      if (Math.abs(midi - nm) > 0.4) { binPc[i] = -1; continue; }
      binPc[i] = ((nm % 12) + 12) % 12; binW[i] = (1 - Math.abs(midi - nm) * 1.5) * (fr < 120 ? 1.6 : fr < 600 ? 1.3 : fr < 1600 ? 1 : 0.6);
    }
    var re = new Float32Array(N), im = new Float32Array(N), mag = new Float32Array(N / 2);
    for (var fI = 0; fI < frames; fI++) {
      var o = Math.floor(a + (b - a) * fI / (frames - 1 || 1));
      if (o + N > d.length) break;
      for (i = 0; i < N; i++) { re[i] = d[o + i] * win[i]; im[i] = 0; }
      fft(re, im);
      for (i = 1; i < N / 2; i++) mag[i] = Math.sqrt(re[i] * re[i] + im[i] * im[i]);
      // spectral whitening + peak picking: tonal peaks count, broadband drums/noise do not
      var fc = new Float64Array(12), tot = 0;
      for (i = 3; i < N / 2 - 3; i++) {
        if (binPc[i] < 0) continue;
        var m = mag[i]; if (m < mag[i - 1] || m < mag[i + 1]) continue;
        var loc = 0; for (var q = -12; q <= 12; q++) { var qi = i + q; if (qi > 0 && qi < N / 2) loc += mag[qi]; } loc /= 25;
        var w2 = m / (loc + 1e-9) - 1.4; if (w2 <= 0) continue;
        var v = Math.min(w2, 8) * binW[i]; fc[binPc[i]] += v; tot += v;
      }
      if (tot > 0) for (i = 0; i < 12; i++) chroma[i] += fc[i] / tot;
    }
    var res = [];
    for (var k = 0; k < 12; k++) {
      var rot = []; for (i = 0; i < 12; i++) rot.push(chroma[(i + k) % 12]);
      res.push({ k: k, minor: false, c: corr(rot, PMAJ) });
      res.push({ k: k, minor: true, c: corr(rot, PMIN) * 1.02 }); // electronic music leans minor
    }
    res.sort(function (x, y) { return y.c - x.c; });
    var bst = res[0], sec = res[1];
    function cam(x) { return (x.minor ? CAM_MIN[x.k] : CAM_MAJ[x.k]) + (x.minor ? 'A' : 'B'); }
    var conf = Math.max(0, Math.min(1, (bst.c - sec.c) * 6 + (bst.c - 0.5)));
    return { key: NAMES[bst.k] + (bst.minor ? 'm' : ''), camelot: cam(bst), conf: conf, alt: cam(sec) };
  }

  /* ---- beat features, downbeat, structure, energy ---- */
  function bandRms(data, s0, s1) { var s = 0, n = 0; s0 = Math.max(0, Math.floor(s0)); s1 = Math.min(data.length, Math.floor(s1)); for (var i = s0; i < s1; i += 2) { s += data[i] * data[i]; n++; } return n ? Math.sqrt(s / n) : 0; }
  function pct(arr, p) { var a = Array.prototype.slice.call(arr).sort(function (x, y) { return x - y; }); return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0; }
  function structure(R, bpm, grid0, loud) {
    var lo = R.getChannelData(0), mi = R.getChannelData(1), hi = R.getChannelData(2), fu = R.getChannelData(3);
    var bl = 60 / bpm, dur = fu.length / SR, nb = Math.floor((dur - grid0) / bl);
    if (nb < 16) return null;
    var BL = new Float32Array(nb), BM = new Float32Array(nb), BH = new Float32Array(nb), BF = new Float32Array(nb), KO = new Float32Array(nb);
    for (var i = 0; i < nb; i++) {
      var t = grid0 + i * bl, s0 = t * SR, s1 = (t + bl) * SR;
      BL[i] = bandRms(lo, s0, s1); BM[i] = bandRms(mi, s0, s1); BH[i] = bandRms(hi, s0, s1); BF[i] = bandRms(fu, s0, s1);
      // kick strength: low energy right on the beat vs the off-beat
      KO[i] = bandRms(lo, s0, s0 + bl * 0.25 * SR) - bandRms(lo, s0 + bl * 0.5 * SR, s0 + bl * 0.75 * SR);
    }
    // downbeat: bar starts carry the biggest changes (new phrases, crashes, drops) → pick the best of 4 offsets
    var nov = new Float32Array(nb);
    for (i = 1; i < nb; i++) nov[i] = Math.abs(BL[i] - BL[i - 1]) / (BL[i - 1] + 1e-4) + Math.abs(BM[i] - BM[i - 1]) / (BM[i - 1] + 1e-4) + 0.7 * Math.abs(BH[i] - BH[i - 1]) / (BH[i - 1] + 1e-4);
    var bestO = 0, bestS = -1;
    for (var off = 0; off < 4; off++) {
      var sc = 0; for (i = off; i < nb; i += 4) { sc += nov[i]; if ((i - off) % 32 === 0) sc += nov[i] * 0.5; if (i + 1 < nb) sc += Math.max(0, KO[i] - KO[i + 1]) * 0.2; }
      if (sc > bestS) { bestS = sc; bestO = off; }
    }
    var g0 = grid0 + bestO * bl, bar = 4 * bl;
    while (g0 - bar > -0.001) g0 -= bar;
    var shift = Math.round((g0 - grid0) / bl); // beats re-indexed from the new downbeat
    // per 8-bar phrase (32 beats) features
    var kTh = Math.max(1e-4, pct(KO, 0.75) * 0.35), fP = pct(BF, 0.8) + 1e-6, hP = pct(BH, 0.8) + 1e-6;
    var first = Math.ceil((g0 - grid0) / bl - 1e-6); if (first < 0) first += 4;
    var phrases = [];
    for (var p0 = first; p0 < nb; p0 += 32) {
      var p1 = Math.min(nb, p0 + 32), kk = 0, ef = 0, eh = 0, n = 0;
      for (i = p0; i < p1; i++) { if (KO[i] > kTh) kk++; ef += BF[i]; eh += BH[i]; n++; }
      phrases.push({ s: grid0 + p0 * bl, e: grid0 + p1 * bl, kick: kk / n, en: ef / n / fP, hi: eh / n / hP, n: n });
    }
    phrases.forEach(function (ph) { ph.t = ph.kick < 0.35 ? 'break' : ph.en >= 0.82 ? 'drop' : 'groove'; });
    var firstDrop = -1, lastDrop = -1;
    phrases.forEach(function (ph, j) { if (ph.t === 'drop') { if (firstDrop < 0) firstDrop = j; lastDrop = j; } });
    if (firstDrop < 0) { phrases.forEach(function (ph, j) { if (ph.t === 'groove') { if (firstDrop < 0) firstDrop = j; lastDrop = j; } }); }
    var maxIntro = Math.max(1, Math.floor(phrases.length / 3));
    for (var j = 0; j < phrases.length; j++) {
      if (firstDrop >= 0 && j < firstDrop && j < maxIntro && phrases[j].t !== 'drop') phrases[j].t = 'intro';
      if (lastDrop >= 0 && j > lastDrop && j >= phrases.length - maxIntro) phrases[j].t = 'outro';
    }
    for (j = 1; j < phrases.length; j++) if (phrases[j].t === 'drop' && (phrases[j - 1].t === 'break' || phrases[j - 1].t === 'groove') && phrases[j - 1].hi > 0.75) phrases[j - 1].t = 'build';
    if (phrases.length && g0 > 0.05) phrases[0].s = 0;
    // merge
    var segs = [];
    phrases.forEach(function (ph) { var L = segs[segs.length - 1]; if (L && L.t === ph.t) L.e = ph.e; else segs.push({ s: ph.s, e: ph.e, t: ph.t }); });
    if (segs.length) segs[segs.length - 1].e = dur;
    var intro = segs[0] && segs[0].t === 'intro' ? segs[0] : null, outro = segs.length && segs[segs.length - 1].t === 'outro' ? segs[segs.length - 1] : null;
    var drop1 = segs.filter(function (x) { return x.t === 'drop'; })[0], brk = segs.filter(function (x) { return x.t === 'break'; })[0];
    var mixIn = Math.max(0, g0);
    var mixOut = outro && outro.e - outro.s >= 16 * bl ? outro.s : Math.max(mixIn, dur - 48 * bl);
    // energy 1-10: loudness, kick density, brightness, tempo
    var kd = 0; for (i = 0; i < nb; i++) if (KO[i] > kTh) kd++; kd /= nb;
    var hr = 0, fr2 = 0; for (i = 0; i < nb; i++) { hr += BH[i]; fr2 += BF[i]; } hr = hr / (fr2 + 1e-9);
    var nl = Math.max(0, Math.min(1, (loud + 22) / 16)), nbp = Math.max(0, Math.min(1, (bpm - 100) / 60)), nh = Math.max(0, Math.min(1, hr * 4));
    var energy = Math.max(1, Math.min(10, Math.round(1 + 9 * (0.35 * nl + 0.25 * kd + 0.2 * nh + 0.2 * nbp))));
    return { grid0: g0, segs: segs, mixIn: mixIn, mixOut: mixOut, energy: energy, drop: drop1 ? drop1.s : null, brk: brk ? brk.s : null, outro: outro ? outro.s : null, kickDensity: kd };
  }

  /* ---- mastering: integrated loudness (LUFS, EBU R128 gating), loudness range, sample peak, PLR,
   *      clipping, stereo width + correlation ---- */
  function mastering(buf) {
    var MSR = 22050, len = Math.ceil(buf.duration * MSR), oc = new OfflineAudioContext(2, len, MSR), src = oc.createBufferSource();
    src.buffer = buf;
    var sh = oc.createBiquadFilter(); sh.type = 'highshelf'; sh.frequency.value = 1500; sh.gain.value = 4; // K-weighting stage 1
    var hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 38; hp.Q.value = 0.5;      // K-weighting stage 2
    src.connect(sh); sh.connect(hp); hp.connect(oc.destination); src.start(0);
    return oc.startRendering().then(function (r) {
      var L = r.getChannelData(0), R = r.numberOfChannels > 1 ? r.getChannelData(1) : L;
      function blocks(sec, step) {
        var bl = Math.round(sec * MSR), st = Math.round(step * MSR), out = [];
        for (var o = 0; o + bl <= L.length; o += st) { var e = 0; for (var i = o; i < o + bl; i += 2) e += L[i] * L[i] + R[i] * R[i]; out.push(e / (bl / 2)); }
        return out;
      }
      function lufs(e) { return -0.691 + 10 * Math.log(e + 1e-12) / Math.LN10; }
      var mo = blocks(0.4, 0.1).filter(function (e) { return lufs(e) > -70; }), I = -70;
      if (mo.length) {
        var m1 = 0; mo.forEach(function (e) { m1 += e; }); m1 /= mo.length;
        var rel = lufs(m1) - 10, g2 = mo.filter(function (e) { return lufs(e) > rel; }), m2 = 0;
        g2.forEach(function (e) { m2 += e; }); I = g2.length ? lufs(m2 / g2.length) : lufs(m1);
      }
      var stv = blocks(3, 1).map(lufs).filter(function (v) { return v > -70 && v > I - 20; }).sort(function (a, b) { return a - b; });
      var lra = stv.length > 4 ? stv[Math.floor(stv.length * 0.95)] - stv[Math.floor(stv.length * 0.1)] : 0;
      // peak, clipping, width on the original samples
      var a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, pk = 0, clips = 0, run = 0, sm = 0, ss = 0, sl = 0, sr = 0, slr = 0;
      for (var i = 0; i < a.length; i++) {
        var x = a[i], y = b[i], ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, m = ax > ay ? ax : ay;
        if (m > pk) pk = m;
        if (m >= 0.999) { run++; if (run === 3) clips++; } else run = 0;
        if ((i & 3) === 0) { var M = x + y, S = x - y; sm += M * M; ss += S * S; sl += x * x; sr += y * y; slr += x * y; }
      }
      var peakDb = 20 * Math.log(pk + 1e-9) / Math.LN10;
      return { lufs: Math.round(I * 10) / 10, lra: Math.round(lra * 10) / 10, peak: Math.round(peakDb * 10) / 10, plr: Math.round((peakDb - I) * 10) / 10,
        clips: clips, width: ss / (sm + ss + 1e-12), corr: slr / Math.sqrt(sl * sr + 1e-12) };
    });
  }
  function balance(R) {
    var ch = [0, 1, 2].map(function (c) { var d = R.getChannelData(c), e = 0; for (var i = 0; i < d.length; i += 4) e += d[i] * d[i]; return e; });
    var t = ch[0] + ch[1] + ch[2] + 1e-12; return { low: ch[0] / t, mid: ch[1] / t, high: ch[2] / t };
  }

  /* ---- grid refinement: put the grid exactly on the kick transients ----
   * The comb filter finds the tempo and a rough phase; here every beat's onset (steepest rise of the
   * full-band envelope) is measured and the grid is shifted by the median offset. All tracks then share
   * the same convention, so SYNC lines up kick on kick. */
  function refineGrid(wf, bpm, grid0) {
    var L = wf.low, M = wf.mid, H = wf.high, rate = wf.rate, B = 60 / bpm, n = L.length, thr = 0, offs = [];
    for (var i = 0; i < n; i += 7) if (L[i] > thr) thr = L[i]; thr *= 0.45;
    var nb = Math.floor((n / rate - grid0) / B);
    for (var k = 0; k < nb; k++) {
      var t = grid0 + k * B, s0 = Math.floor((t - 0.3 * B) * rate), s1 = Math.ceil((t + 0.3 * B) * rate), best = -1, bi = -1, mx = 0;
      if (s0 < 1 || s1 >= n - 1) continue;
      for (var j = s0; j < s1; j++) {
        var dv = (L[j + 1] - L[j - 1]) + 0.8 * (M[j + 1] - M[j - 1]) + 0.8 * (H[j + 1] - H[j - 1]);
        if (dv > best) { best = dv; bi = j; } if (L[j] > mx) mx = L[j];
      }
      if (bi >= 0 && mx >= thr && best > 6) offs.push(bi / rate - t);
    }
    if (offs.length < 16) return grid0;
    offs.sort(function (a, b) { return a - b; });
    var med = offs[offs.length >> 1], q1 = offs[Math.floor(offs.length * 0.25)], q3 = offs[Math.floor(offs.length * 0.75)];
    if (q3 - q1 > 0.03 || Math.abs(med) > 0.3 * B) return grid0; // kicks disagree: keep the comb result
    var g = grid0 + med; while (g - B > -0.001) g -= B; if (g < 0) g += B;
    return g;
  }

  /* ---- Rust core path: resample to 22.05 kHz stereo (native, fast), analyse in the worker ---- */
  // full-resolution peak / clip / width scan, in 1 M-sample slices so the UI never freezes on a phone
  function peakStats(buf) {
    var a = buf.getChannelData(0), b = buf.numberOfChannels > 1 ? buf.getChannelData(1) : a, pk = 0, clips = 0, run = 0, sm = 0, ss = 0, sl = 0, sr = 0, slr = 0, i = 0, N = a.length;
    return new Promise(function (res) {
      (function slice() {
        var end = Math.min(N, i + 1000000);
        for (; i < end; i++) {
          var x = a[i], y = b[i], ax = x < 0 ? -x : x, ay = y < 0 ? -y : y, m = ax > ay ? ax : ay;
          if (m > pk) pk = m;
          if (m >= 0.999) { run++; if (run === 3) clips++; } else run = 0;
          if ((i & 3) === 0) { var M = x + y, S = x - y; sm += M * M; ss += S * S; sl += x * x; sr += y * y; slr += x * y; }
        }
        if (i < N) { setTimeout(slice, 0); return; }
        res({ peak: Math.round(20 * Math.log(pk + 1e-9) / Math.LN10 * 10) / 10, clips: clips, width: ss / (sm + ss + 1e-12), corr: slr / Math.sqrt(sl * sr + 1e-12) });
      })();
    });
  }
  function analyzeCore(buf, onStage) {
    var CSR = 22050, len = Math.ceil(buf.duration * CSR), oc = new OfflineAudioContext(2, len, CSR), src = oc.createBufferSource();
    src.buffer = buf; src.connect(oc.destination); src.start(0);
    if (onStage) onStage('Előkészítés…');
    return oc.startRendering().then(function (rb) {
      if (onStage) onStage('Rust mag…');
      var L = new Float32Array(rb.getChannelData(0)), R = new Float32Array(rb.numberOfChannels > 1 ? rb.getChannelData(1) : rb.getChannelData(0));
      return Core.analyze(L, R, CSR);
    }).then(function (res) {
      return peakStats(buf).then(function (ps) { return { res: res, ps: ps }; });
    }).then(function (x) {
      var res = x.res, o = res.info, ps = x.ps;
      o.wf = { low: res.wf[0], mid: res.wf[1], high: res.wf[2], rms: res.wf[3], rate: o.rate, loud: o.loud };
      o.master = { lufs: o.lufs, lra: o.lra, peak: ps.peak, plr: Math.round((ps.peak - o.lufs) * 10) / 10, clips: ps.clips, width: ps.width, corr: ps.corr };
      o.engine = 'rust';
      return o;
    });
  }
  function analyze(buf, onStage) {
    if (!window.Core) return analyzeJS(buf, onStage);
    return Core.init().then(function (ok) {
      if (!ok) return analyzeJS(buf, onStage);
      return analyzeCore(buf, onStage).catch(function () { return analyzeJS(buf, onStage); });
    });
  }
  function analyzeJS(buf, onStage) {
    if (onStage) onStage('Hullámforma…');
    var R;
    return render(buf).then(function (r) { R = r; return tick(); })
      .then(function () { var wf = waveform(R); if (onStage) onStage('BPM…'); return tick().then(function () { return wf; }); })
      .then(function (wf) { var t = tempo(onsets(R)); if (onStage) onStage('Hangnem…'); return tick().then(function () { return { wf: wf, t: t }; }); })
      .then(function (x) { var k = key(R); if (onStage) onStage('Szerkezet…'); return tick().then(function () { return { wf: x.wf, t: x.t, k: k }; }); })
      .then(function (x) {
        try { x.t.grid0 = refineGrid(x.wf, x.t.bpm, x.t.grid0); } catch (e) {}
        var st = null; try { st = structure(R, x.t.bpm, x.t.grid0, x.wf.loud); } catch (e) { st = null; }
        var bal = null; try { bal = balance(R); } catch (e) { bal = null; }
        R = null;
        var o = { wf: x.wf, bpm: x.t.bpm, grid0: x.t.grid0, bpmConf: x.t.conf, key: x.k.key, camelot: x.k.camelot, keyConf: x.k.conf, keyAlt: x.k.alt, loud: x.wf.loud, energy: 5 };
        o.tempoCurve = x.t.curve; o.tempoStd = x.t.std; o.balance = bal;
        if (st) { o.grid0 = st.grid0; o.segs = st.segs; o.mixIn = st.mixIn; o.mixOut = st.mixOut; o.energy = st.energy; o.drop = st.drop; o.brk = st.brk; o.outro = st.outro; o.kick = st.kickDensity; }
        if (onStage) onStage('Mastering…');
        return mastering(buf).then(function (m) { o.master = m; return o; }, function () { return o; });
      });
  }

  function compatible(c1, c2) {
    if (!c1 || !c2) return false;
    var n1 = parseInt(c1, 10), n2 = parseInt(c2, 10), l1 = c1.slice(-1), l2 = c2.slice(-1);
    if (n1 === n2) return true;
    if (l1 === l2 && ((n1 % 12) + 1 === n2 || (n2 % 12) + 1 === n1)) return true;
    return false;
  }
  return { analyze: analyze, compatible: compatible };
})();
