/* DJ Studio PC – Hungarian voice commands without Google: a drop-in window.SpeechRecognition that records
 * one command from the microphone and transcribes it with OpenAI Whisper running locally (transformers.js +
 * ONNX Runtime WebAssembly). The model (Whisper small, ~240 MB) is downloaded from Hugging Face on first use and cached.
 * The AI module (ai.js) uses it exactly like the browser's speech API. */
(function () {
  if (!window.DJ_DESKTOP) return;
  var MODEL = 'Xenova/whisper-small', pipe = null, loading = null;

  function toast(m, ms) { if (window.UI && UI.toast) UI.toast(m, ms); }
  function load() {
    if (pipe) return Promise.resolve(pipe);
    if (loading) return loading;
    var lastPc = -10;
    loading = import(new URL('js/vendor/transformers.min.js', location.href).href).then(function (T) {
      T.env.allowLocalModels = false;
      T.env.useBrowserCache = true;
      T.env.backends.onnx.wasm.wasmPaths = new URL('js/vendor/ort/', location.href).href;
      T.env.backends.onnx.wasm.numThreads = typeof SharedArrayBuffer !== 'undefined' ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
      return T.pipeline('automatic-speech-recognition', MODEL, {
        dtype: 'q8', device: 'wasm',
        progress_callback: function (p) {
          if (p && p.status === 'progress' && p.total > 2e6) {
            var pc = Math.round(p.progress || 0);
            if (pc - lastPc >= 10 || pc === 100) { lastPc = pc; toast('🎤 Hangfelismerő letöltése (csak első alkalommal): ' + pc + '%', 4000); }
          }
        }
      });
    }).then(function (p) { pipe = p; return p; }, function (e) { loading = null; throw e; });
    return loading;
  }

  /* record one utterance: stops after ~0.8 s of silence following speech, or after 6 s */
  function record(rec) {
    return navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }).then(function (stream) {
      return new Promise(function (res, rej) {
        var ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser(), buf = new Float32Array(2048);
        an.fftSize = 2048; src.connect(an);
        var mr = new MediaRecorder(stream), chunks = [], t0 = performance.now(), spoke = false, quietSince = 0, noise = 0.004, iv;
        mr.ondataavailable = function (e) { if (e.data.size) chunks.push(e.data); };
        mr.onstop = function () {
          clearInterval(iv); stream.getTracks().forEach(function (t) { t.stop(); });
          var c = ctx; c.close().catch(function () {});
          if (rec._aborted) { rej({ error: 'aborted' }); return; }
          if (!spoke) { rej({ error: 'no-speech' }); return; }
          new Blob(chunks).arrayBuffer().then(function (ab) { return new AudioContext().decodeAudioData(ab); }).then(function (b) {
            var oc = new OfflineAudioContext(1, Math.ceil(b.duration * 16000), 16000), s = oc.createBufferSource();
            s.buffer = b; s.connect(oc.destination); s.start(); return oc.startRendering();
          }).then(function (r) { res(r.getChannelData(0)); }, function () { rej({ error: 'audio-capture' }); });
        };
        rec._stop = function () { if (mr.state !== 'inactive') mr.stop(); };
        mr.start(250);
        iv = setInterval(function () {
          an.getFloatTimeDomainData(buf); var e = 0; for (var i = 0; i < buf.length; i++) e += buf[i] * buf[i];
          var rms = Math.sqrt(e / buf.length), now = performance.now();
          if (now - t0 < 300) { noise = Math.max(noise, rms); return; }       // learn the room level first
          if (rms > noise * 2.5 + 0.01) { spoke = true; quietSince = 0; }
          else if (spoke) { if (!quietSince) quietSince = now; else if (now - quietSince > 800) rec._stop(); }
          if (now - t0 > 6000) rec._stop();
        }, 50);
      });
    }, function () { throw { error: 'not-allowed' }; });
  }

  function WhisperRecognition() { this.lang = 'hu-HU'; this.maxAlternatives = 1; this.interimResults = false; this.onresult = this.onerror = this.onend = this.onstart = null; }
  WhisperRecognition.prototype.start = function () {
    var self = this; self._aborted = false;
    var modelP = load(); modelP.catch(function () {});   // starts downloading / loading while the user speaks
    if (self.onstart) self.onstart({});
    record(self).then(function (audio) {
      if (!pipe) toast('🎤 Hangfelismerő betöltése…', 3000);
      return modelP.then(function (p) { return p(audio, { language: 'hungarian', task: 'transcribe' }); }, function () { throw { error: 'network' }; });
    }).then(function (out) {
      var text = String((out && out.text) || '').trim();
      if (!text) throw { error: 'no-speech' };
      if (self.onresult) self.onresult({ results: [[{ transcript: text, confidence: 1 }]] });
    }).catch(function (e) {
      var code = e && e.error ? e.error : 'network';
      if (code !== 'aborted' && self.onerror) self.onerror({ error: code });
    }).then(function () { if (self.onend) self.onend({}); });
  };
  WhisperRecognition.prototype.stop = function () { if (this._stop) this._stop(); };
  WhisperRecognition.prototype.abort = function () { this._aborted = true; if (this._stop) this._stop(); };

  window.SpeechRecognition = WhisperRecognition;
  window.webkitSpeechRecognition = WhisperRecognition;
  window.DesktopVoice = { load: load, model: MODEL };
})();
