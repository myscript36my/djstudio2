/* DJ Studio 2.7 – STEM: on-device stem separation (vocals / drums / bass / melody), no internet needed.
 *
 * 1. Analysis (Web Worker): STFT of mid & side, harmonic/percussive separation by median filtering,
 *    centre-panned harmonic energy in the voice range = vocals, harmonic energy < 160 Hz = bass.
 *    The result is a compact energy-share map: 8 bands × ~86 frames/s (≈1.5 MB for 5 minutes).
 * 2. Playback (AudioWorklet, zero added latency): the deck signal is split into 8 bands (mid & side)
 *    with complementary filters that sum back exactly; each band follows the share map in real time,
 *    so muting a stem removes its energy band by band, frame by frame. All stems on = original sound.
 */
var Stems = (function () {
  var E = Engine, ctx = E.ctx, NAMES = ['vocal', 'drums', 'bass', 'melody'];
  var SR = 22050, N = 1024, HOP = 256, FPS = SR / HOP, NB = 8, XO = [90, 180, 350, 700, 1400, 2800, 5600], STRIDE = NB * 7;
  var ready = null, supported = !!(ctx.audioWorklet && window.AudioWorkletNode && window.Worker);
  var cache = {}, cacheKeys = [];

  /* ---------- realtime processor (runs on the audio thread) ---------- */
  function processorSource() {
    var NB_ = 8, XO_ = [90, 180, 350, 700, 1400, 2800, 5600], STRIDE_ = 56;
    function lpCoef(f) { // Butterworth low-pass biquad
      var w = 2 * Math.PI * f / sampleRate, c = Math.cos(w), s = Math.sin(w), a = s / (2 * Math.SQRT1_2), a0 = 1 + a;
      return [(1 - c) / 2 / a0, (1 - c) / a0, (1 - c) / 2 / a0, -2 * c / a0, (1 - a) / a0];
    }
    class StemProc extends AudioWorkletProcessor {
      constructor() {
        super();
        this.co = XO_.map(lpCoef);
        this.z = new Float64Array(7 * 2 * 2 * 4); // [xo][stage][M/S][x1,x2,y1,y2]
        this.masks = null; this.frames = 0; this.fps = 86.13; this.off = 0;
        this.g = [1, 1, 1, 1]; this.gm = new Float32Array(NB_).fill(1); this.gs = new Float32Array(NB_).fill(1);
        this.st = { t0: 0, p0: 0, rate: 1, playing: false, ls: 0, le: 0, loop: false };
        this.lp = new Float32Array(7); this.lpS = new Float32Array(7);
        this.tm = new Float32Array(NB_); this.ts = new Float32Array(NB_);
        var self = this;
        this.port.onmessage = function (e) {
          var m = e.data;
          if (m.masks !== undefined) { self.masks = m.masks; self.frames = m.frames || 0; self.fps = m.fps || self.fps; self.off = m.off || 0; }
          if (m.g) self.g = m.g;
          if (m.st) self.st = m.st;
        };
      }
      biq(v, k, ms) { // two cascaded Butterworth stages = Linkwitz-Riley 4th order
        var c = this.co[k], z = this.z;
        for (var st = 0; st < 2; st++) {
          var o = ((k * 2 + st) * 2 + ms) * 4;
          var y = c[0] * v + c[1] * z[o] + c[2] * z[o + 1] - c[3] * z[o + 2] - c[4] * z[o + 3];
          z[o + 1] = z[o]; z[o] = v; z[o + 3] = z[o + 2]; z[o + 2] = y; v = y;
        }
        return v;
      }
      targets() {
        var gm = this.tm, gs = this.ts, M = this.masks, st = this.st, g = this.g;
        gm.fill(1); gs.fill(1);
        if (!M || !st.playing) return;
        var pos = st.p0 + (currentTime - st.t0) * st.rate;
        if (st.loop && st.le > st.ls && pos > st.le) pos = st.ls + ((pos - st.ls) % (st.le - st.ls));
        var f = Math.round(pos * this.fps - this.off); if (f < 0) f = 0; if (f >= this.frames) f = this.frames - 1;
        if (f < 0) return;
        var g2 = [g[0] * g[0], g[1] * g[1], g[2] * g[2], g[3] * g[3]];
        for (var b = 0; b < NB_; b++) {
          var o = f * STRIDE_ + b * 7;
          var em = (M[o] * g2[0] + M[o + 1] * g2[1] + M[o + 2] * g2[2] + M[o + 3] * g2[3]) / 255;
          var es = (M[o + 4] * g2[1] + M[o + 5] * g2[2] + M[o + 6] * g2[3]) / 255;
          gm[b] = Math.sqrt(Math.min(1.2, em)); gs[b] = Math.sqrt(Math.min(1.2, es));
        }
      }
      process(inputs, outputs) {
        var inp = inputs[0], out = outputs[0];
        if (!out || !out.length) return true;
        var oL = out[0], oR = out[1] || out[0], n = oL.length;
        if (!inp || !inp.length) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
        var iL = inp[0], iR = inp[1] || inp[0];
        var allOn = this.g[0] === 1 && this.g[1] === 1 && this.g[2] === 1 && this.g[3] === 1;
        if (!this.masks) { oL.set(iL); if (oR !== oL) oR.set(iR); return true; }
        this.targets(); var tm = this.tm, ts = this.ts, gm = this.gm, gs = this.gs, lp = this.lp, lpS = this.lpS, a = 0.004;
        var settled = allOn;
        if (settled) for (var q = 0; q < NB_; q++) if (Math.abs(gm[q] - 1) > 0.001 || Math.abs(gs[q] - 1) > 0.001) { settled = false; break; }
        for (var i = 0; i < n; i++) {
          var m = (iL[i] + iR[i]) * 0.5, s = (iL[i] - iR[i]) * 0.5;
          for (var k = 0; k < 7; k++) { lp[k] = this.biq(m, k, 0); lpS[k] = this.biq(s, k, 1); }
          if (settled) { oL[i] = iL[i]; oR[i] = iR[i]; continue; } // keep filters warm, output untouched
          var mo = 0, so = 0, prevM = 0, prevS = 0;
          for (var b = 0; b < NB_; b++) {
            gm[b] += (tm[b] - gm[b]) * a; gs[b] += (ts[b] - gs[b]) * a;
            var bm = b < 7 ? lp[b] - prevM : m - prevM, bs = b < 7 ? lpS[b] - prevS : s - prevS;
            if (b < 7) { prevM = lp[b]; prevS = lpS[b]; }
            mo += bm * gm[b]; so += bs * gs[b];
          }
          oL[i] = mo + so; oR[i] = mo - so;
        }
        return true;
      }
    }
    registerProcessor('dj-stems', StemProc);
  }

  /* ---------- offline analysis (Web Worker) ---------- */
  function workerSource() {
    self.onmessage = function (e) {
      var L = e.data.L, R = e.data.R, SR = e.data.sr, N = 1024, HOP = 256, H = N / 2 + 1, XO = [90, 180, 350, 700, 1400, 2800, 5600];
      var F = Math.max(0, Math.floor((L.length - N) / HOP) + 1), out = new Uint8Array(F * 56), TW = 9, FW = 9, HALF = 4;
      var win = new Float32Array(N); for (var i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
      // FFT tables
      var re = new Float64Array(N), im = new Float64Array(N), rev = new Uint32Array(N), lg = 10;
      for (i = 0; i < N; i++) { var r = 0, x = i; for (var b = 0; b < lg; b++) { r = (r << 1) | (x & 1); x >>= 1; } rev[i] = r; }
      var cs = new Float64Array(N / 2), sn = new Float64Array(N / 2); for (i = 0; i < N / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / N); sn[i] = -Math.sin(2 * Math.PI * i / N); }
      function fft() {
        for (var i = 0; i < N; i++) { var j = rev[i]; if (j > i) { var t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
        for (var size = 2; size <= N; size <<= 1) {
          var hs = size >> 1, st = N / size;
          for (var s0 = 0; s0 < N; s0 += size) for (var k = 0; k < hs; k++) {
            var a = s0 + k, b2 = a + hs, wr = cs[k * st], wi = sn[k * st];
            var tr = re[b2] * wr - im[b2] * wi, ti = re[b2] * wi + im[b2] * wr;
            re[b2] = re[a] - tr; im[b2] = im[a] - ti; re[a] += tr; im[a] += ti;
          }
        }
      }
      // per-bin helpers
      var band = new Uint8Array(H), vw = new Float32Array(H), bw = new Float32Array(H);
      for (var k = 0; k < H; k++) {
        var f = k * SR / N, bb = 0; while (bb < 7 && f >= XO[bb]) bb++; band[k] = bb;
        vw[k] = f < 150 ? 0 : f < 250 ? (f - 150) / 100 : f < 4500 ? 1 : f < 8000 ? 1 - (f - 4500) / 3500 : 0; // voice range
        bw[k] = f < 140 ? 1 : f < 220 ? 1 - (f - 140) / 80 : 0; // bass range
      }
      // ring of magnitudes for the time median
      var ringM = [], ringS = [], ringX = [];
      for (i = 0; i < TW; i++) { ringM.push(new Float32Array(H)); ringS.push(new Float32Array(H)); ringX.push(new Float32Array(H)); }
      function spectrum(fr, slot) {
        var o = fr * HOP, M = ringM[slot], S = ringS[slot], X = ringX[slot];
        if (fr >= F) { M.fill(0); S.fill(0); X.fill(0); return; }
        for (var i = 0; i < N; i++) { var l = L[o + i], r = R[o + i]; re[i] = (l + r) * 0.5 * win[i]; im[i] = (l - r) * 0.5 * win[i]; }
        fft(); // z = mid + i·side  →  separate the two real spectra
        for (var k = 0; k < H; k++) {
          var nk = (N - k) % N, zr = re[k], zi = im[k], cr = re[nk], ci = -im[nk];
          var mr = (zr + cr) / 2, mi = (zi + ci) / 2, sr2 = (zi - ci) / 2, si = -(zr - cr) / 2;
          M[k] = Math.sqrt(mr * mr + mi * mi); S[k] = Math.sqrt(sr2 * sr2 + si * si); X[k] = M[k] + S[k];
        }
      }
      var tmp = new Float32Array(Math.max(TW, FW));
      function med(arr, n) { for (var i = 1; i < n; i++) { var v = arr[i], j = i - 1; while (j >= 0 && arr[j] > v) { arr[j + 1] = arr[j]; j--; } arr[j + 1] = v; } return arr[n >> 1]; }
      for (i = 0; i < HALF; i++) { ringM[i].fill(0); ringS[i].fill(0); ringX[i].fill(0); }
      for (i = 0; i <= HALF; i++) spectrum(i, (HALF + i) % TW);
      var acc = new Float64Array(56);
      for (var fr = 0; fr < F; fr++) {
        var c = (fr + HALF) % TW, Mc = ringM[c], Sc = ringS[c], Xc = ringX[c];
        acc.fill(0);
        for (k = 0; k < H; k++) {
          for (var t = 0; t < TW; t++) tmp[t] = ringX[t][k];
          var h = med(tmp, TW);
          var lo = Math.max(0, k - 4), hi = Math.min(H - 1, k + 4), n = 0;
          for (var q = lo; q <= hi; q++) tmp[n++] = Xc[q];
          var p = med(tmp, n);
          var mp = p * p / (p * p + h * h + 1e-12), mh = 1 - mp;
          var em = Mc[k] * Mc[k], es = Sc[k] * Sc[k];
          var cen = Mc[k] > 1e-9 ? Math.max(0, 1 - 1.3 * Sc[k] / Mc[k]) : 0;
          var vm = mh * em * cen * vw[k], bm = mh * em * bw[k] * (1 - vw[k]), dm = mp * em, om = Math.max(0, em - vm - bm - dm);
          var bs = mh * es * bw[k], ds = mp * es, os = Math.max(0, es - bs - ds);
          var o2 = band[k] * 7;
          acc[o2] += vm; acc[o2 + 1] += dm; acc[o2 + 2] += bm; acc[o2 + 3] += om; acc[o2 + 4] += ds; acc[o2 + 5] += bs; acc[o2 + 6] += os;
        }
        for (var bb2 = 0; bb2 < 8; bb2++) {
          var o3 = bb2 * 7, tm = acc[o3] + acc[o3 + 1] + acc[o3 + 2] + acc[o3 + 3], ts = acc[o3 + 4] + acc[o3 + 5] + acc[o3 + 6], w = fr * 56 + o3;
          if (tm > 1e-12) for (var j = 0; j < 4; j++) out[w + j] = Math.round(acc[o3 + j] / tm * 255); else { out[w + 3] = 255; }
          if (ts > 1e-12) for (j = 0; j < 3; j++) out[w + 4 + j] = Math.round(acc[o3 + 4 + j] / ts * 255); else { out[w + 6] = 255; }
        }
        // advance the ring: compute frame fr + HALF + 1 into the slot that leaves the window
        spectrum(fr + HALF + 1, (fr + HALF + 1 + HALF) % TW);
        if (fr % 400 === 0) self.postMessage({ progress: fr / F });
      }
      self.postMessage({ done: true, masks: out, frames: F, fps: SR / HOP, off: N / 2 / HOP }, [out.buffer]);
    };
  }

  function srcURL(fn) {
    var code = '(' + fn.toString() + ')();';
    return 'data:application/javascript;charset=utf-8,' + encodeURIComponent(code);
  }
  function blobURL(fn) { return URL.createObjectURL(new Blob(['(' + fn.toString() + ')();'], { type: 'application/javascript' })); }

  function init() {
    if (ready) return ready;
    if (!supported) { ready = Promise.reject(new Error('A WebView túl régi a sávbontáshoz (AudioWorklet kell) – frissítsd az Android System WebView-t')); ready.catch(function () {}); return ready; }
    ready = ctx.audioWorklet.addModule(srcURL(processorSource))
      .catch(function () { return ctx.audioWorklet.addModule(blobURL(processorSource)); })
      .then(function () { E.decks.forEach(attach); });
    ready.catch(function () { supported = false; });
    return ready;
  }

  /* ---------- deck integration ---------- */
  function attach(D) {
    if (D.stem) return;
    var node = new AudioWorkletNode(ctx, 'dj-stems', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2], channelCount: 2, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
    node.connect(D.input);
    D.stem = { node: node, g: [1, 1, 1, 1], masks: null, id: null, busy: false };
    if (D.srcGain) { try { D.srcGain.disconnect(); } catch (e) {} D.srcGain.connect(node); }
    post(D, { g: D.stem.g });
    sendPos(D);
  }
  function post(D, m) { if (D.stem) D.stem.node.port.postMessage(m); }
  function sendPos(D) {
    if (!D.stem) return;
    post(D, { st: { t0: D.startCtx, p0: D.startPos, rate: D.rate(), playing: !!(D.playing && D.src), loop: !!(D.loopOn && D.loop), ls: D.loop ? D.loop.s : 0, le: D.loop ? D.loop.e : 0 } });
  }
  var DP = Object.getPrototypeOf(E.decks[0]);
  var oStart = DP.startSrc, oStop = DP.stopSrc, oRate = DP.updateRate, oLoad = DP.load;
  DP.startSrc = function (at) {
    oStart.call(this, at);
    if (this.stem && this.srcGain) { try { this.srcGain.disconnect(); } catch (e) {} this.srcGain.connect(this.stem.node); sendPos(this); }
  };
  DP.stopSrc = function () { oStop.call(this); sendPos(this); };
  DP.updateRate = function () { oRate.apply(this, arguments); sendPos(this); };
  DP.load = function () {
    oLoad.apply(this, arguments);
    if (this.stem) { this.stem.g = [1, 1, 1, 1]; this.stem.masks = null; this.stem.id = null; post(this, { masks: null, g: this.stem.g }); }
    if (this.meta && cache[this.meta.id]) apply(this, cache[this.meta.id]);
  };
  setInterval(function () { E.decks.forEach(function (D) { if (D.stem && D.playing) sendPos(D); }); }, 200);

  function apply(D, r) {
    if (!D.stem) return;
    D.stem.masks = r; D.stem.id = D.meta && D.meta.id;
    post(D, { masks: r.masks, frames: r.frames, fps: r.fps, off: r.off });
    sendPos(D);
  }

  /* resample to 22.05 kHz stereo, then separate in a worker */
  function analyze(D, onProgress) {
    if (!D.buf || !D.meta) return Promise.reject(new Error('Üres deck'));
    var id = D.meta.id;
    if (cache[id]) { apply(D, cache[id]); return Promise.resolve(cache[id]); }
    if (D.stem && D.stem.busy) return D.stem.busy;
    var buf = D.buf;
    var p = init().then(function () {
      var len = Math.ceil(buf.duration * SR), oc = new OfflineAudioContext(2, len, SR), s = oc.createBufferSource();
      s.buffer = buf; s.connect(oc.destination); s.start(0);
      return oc.startRendering();
    }).then(function (rb) {
      function chan(c) { return new Float32Array(rb.getChannelData(rb.numberOfChannels > 1 ? c : 0)); } // fresh copy (buffers are transferred)
      // Rust core first (faster); the JavaScript worker below is the fallback
      var viaCore = window.Core ? Core.init().then(function (ok) {
        if (!ok) return null;
        return Core.stems(chan(0), chan(1), SR).then(function (r) { if (onProgress) onProgress(1); return { masks: r.masks, frames: r.frames, fps: FPS, off: N / 2 / HOP }; }, function () { return null; });
      }) : Promise.resolve(null);
      return viaCore.then(function (r) { return r || jsWorker(chan(0), chan(1)); });
    }).then(function (r) {
      cache[id] = r; cacheKeys.push(id); if (cacheKeys.length > 6) delete cache[cacheKeys.shift()];
      if (D.meta && D.meta.id === id) apply(D, r);
      return r;
    });
    function jsWorker(L, R) {
      return new Promise(function (res, rej) {
        var w;
        try { w = new Worker(srcURL(workerSource)); } catch (e) { w = new Worker(blobURL(workerSource)); }
        w.onmessage = function (e) {
          if (e.data.progress != null) { if (onProgress) onProgress(e.data.progress); return; }
          if (e.data.done) { w.terminate(); res({ masks: e.data.masks, frames: e.data.frames, fps: e.data.fps, off: e.data.off }); }
        };
        w.onerror = function (e) { w.terminate(); rej(new Error('Sávbontási hiba: ' + (e.message || e))); };
        w.postMessage({ L: L, R: R, sr: SR }, [L.buffer, R.buffer]);
      });
    }
    if (D.stem) { D.stem.busy = p; p.then(function () { D.stem.busy = false; }, function () { if (D.stem) D.stem.busy = false; }); }
    return p;
  }

  /* public: set a stem's level (0..1). Starts the analysis on first use. */
  function set(D, which, v, onProgress) {
    var i = typeof which === 'number' ? which : NAMES.indexOf(which); if (i < 0) return Promise.resolve();
    return init().then(function () {
      D.stem.g[i] = Math.max(0, Math.min(1, v)); post(D, { g: D.stem.g.slice() });
      var allOn = D.stem.g.every(function (x) { return x === 1; });
      if (D.buf && !allOn && (!D.stem.masks || D.stem.id !== (D.meta && D.meta.id))) return analyze(D, onProgress);
    });
  }
  function setAll(D, arr, onProgress) {
    return init().then(function () {
      D.stem.g = arr.slice(); post(D, { g: D.stem.g.slice() });
      var allOn = D.stem.g.every(function (x) { return x === 1; });
      if (D.buf && !allOn && (!D.stem.masks || D.stem.id !== (D.meta && D.meta.id))) return analyze(D, onProgress);
    });
  }
  function get(D, i) { return D.stem ? D.stem.g[i] : 1; }
  function busy(D) { return !!(D.stem && D.stem.busy); }
  function has(D) { return !!(D.stem && D.stem.masks); }

  return { NAMES: NAMES, supported: function () { return supported; }, init: init, set: set, setAll: setAll, get: get, analyze: analyze, busy: busy, has: has };
})();
