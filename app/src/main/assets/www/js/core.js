/* DJ Studio 2.7 – Rust core bridge.
 * The analysis and stem-separation maths are written in Rust (rust/djcore) and compiled to
 * WebAssembly (core/djcore.wasm). It runs in a Web Worker, so the UI never freezes while a track is
 * analysed. If WebAssembly or the file is not available, the JavaScript implementations are used. */
var Core = (function () {
  var bytes = null, worker = null, pend = {}, seq = 0, idleT = null, state = 'loading', version = 0;

  function loadBytes() {
    return new Promise(function (res, rej) {
      if (!window.WebAssembly || !window.Worker) return rej(new Error('nincs WebAssembly'));
      var x = new XMLHttpRequest(); // fetch() cannot read file:// URLs, XHR can
      x.open('GET', 'core/djcore.wasm', true); x.responseType = 'arraybuffer';
      x.onload = function () { if (x.response && x.response.byteLength > 1000) res(x.response); else rej(new Error('djcore.wasm hiányzik')); };
      x.onerror = function () { rej(new Error('djcore.wasm nem tölthető be')); };
      x.send();
    });
  }

  /* runs inside the worker */
  function workerSource() {
    var ex = null;
    function ascii(buf, ptr, len) { var a = new Uint8Array(buf, ptr, len), s = '', i = 0; for (; i < len; i += 8192) s += String.fromCharCode.apply(null, a.subarray(i, Math.min(len, i + 8192))); return s; }
    self.onmessage = function (e) {
      var m = e.data;
      if (m.init) {
        WebAssembly.instantiate(m.init, {}).then(function (r) { ex = r.instance.exports; self.postMessage({ ready: true, version: ex.dj_version() }); },
          function (err) { self.postMessage({ ready: false, error: String(err) }); });
        return;
      }
      try {
        var n = Math.min(m.L.length, m.R.length), pl = ex.dj_alloc(n), pr = ex.dj_alloc(n);
        new Float32Array(ex.memory.buffer, pl, n).set(m.L.subarray(0, n));
        new Float32Array(ex.memory.buffer, pr, n).set(m.R.subarray(0, n));
        m.L = m.R = null;
        var out = { id: m.id }, tr = [];
        if (m.cmd === 'analyze') {
          if (!ex.dj_analyze(pl, pr, n, m.sr)) throw new Error('elemzés sikertelen');
          out.json = ascii(ex.memory.buffer, ex.dj_json_ptr(), ex.dj_json_len());
          var wl = ex.dj_wf_len(); out.wf = [];
          for (var k = 0; k < 4; k++) { var c = new Uint8Array(ex.memory.buffer, ex.dj_wf_ptr(k), wl).slice(); out.wf.push(c); tr.push(c.buffer); }
        } else {
          var fr = ex.dj_stems(pl, pr, n, m.sr);
          out.frames = fr; out.masks = new Uint8Array(ex.memory.buffer, ex.dj_masks_ptr(), fr * 56).slice(); tr.push(out.masks.buffer);
        }
        ex.dj_free(pl, n); ex.dj_free(pr, n); ex.dj_release();
        self.postMessage(out, tr);
      } catch (err) { self.postMessage({ id: m.id, error: String(err && err.message ? err.message : err) }); }
    };
  }
  function src(fn) { return 'data:application/javascript;charset=utf-8,' + encodeURIComponent('(' + fn.toString() + ')();'); }

  function fail(err) { Object.keys(pend).forEach(function (k) { pend[k].rej(err); }); pend = {}; if (worker) { try { worker.terminate(); } catch (e) {} worker = null; } }
  function getWorker() {
    if (worker) return worker.readyP;
    var w;
    try { w = new Worker(src(workerSource)); } catch (e) { w = new Worker(URL.createObjectURL(new Blob(['(' + workerSource.toString() + ')();'], { type: 'application/javascript' }))); }
    worker = w;
    w.readyP = new Promise(function (res, rej) {
      w.onmessage = function (e) {
        var d = e.data;
        if (d.ready === true) { version = d.version; res(w); return; }
        if (d.ready === false) { rej(new Error(d.error)); return; }
        var p = pend[d.id]; if (!p) return; delete pend[d.id];
        if (d.error) p.rej(new Error(d.error)); else p.res(d);
      };
      w.onerror = function (e) { var err = new Error('Rust mag hiba: ' + (e.message || e)); rej(err); fail(err); };
    });
    w.postMessage({ init: bytes.slice(0) });
    return w.readyP;
  }
  // the worker (and its WebAssembly memory) is dropped after a while without work: phones are short on RAM
  function touchIdle() { clearTimeout(idleT); idleT = setTimeout(function () { if (!Object.keys(pend).length && worker) { worker.terminate(); worker = null; } }, 20000); }

  function call(cmd, L, R, sr) {
    if (state !== 'ready') return Promise.reject(new Error('A Rust mag nem érhető el'));
    return getWorker().then(function (w) {
      return new Promise(function (res, rej) {
        var id = ++seq; pend[id] = { res: res, rej: rej };
        w.postMessage({ id: id, cmd: cmd, L: L, R: R, sr: sr }, [L.buffer, R.buffer]);
      });
    }).then(function (d) { touchIdle(); return d; }, function (e) { touchIdle(); throw e; });
  }

  var initP = loadBytes().then(function (b) { bytes = b; state = 'ready'; return getWorker(); })
    .then(function () { touchIdle(); return true; })
    .catch(function (e) { state = 'off'; if (worker) { try { worker.terminate(); } catch (x) {} worker = null; } if (window.console) console.warn('Rust core off: ' + e.message); return false; });

  return {
    init: function () { return initP; },
    ready: function () { return state === 'ready'; },
    state: function () { return state; },
    version: function () { return version; },
    /* L, R: Float32Array (transferred, not copied) at `sr` Hz. Resolves { info, wf:[low,mid,high,rms] } */
    analyze: function (L, R, sr) { return call('analyze', L, R, sr).then(function (d) { return { info: JSON.parse(d.json), wf: d.wf }; }); },
    stems: function (L, R, sr) { return call('stems', L, R, sr).then(function (d) { return { masks: d.masks, frames: d.frames }; }); }
  };
})();
