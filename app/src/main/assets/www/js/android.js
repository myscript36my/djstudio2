/* DJ Studio 2.7 – Android integration: background playback service, headphone unplug, app resume, low memory */
(function () {
  var B = window.AndroidBridge;
  function has(fn) { return !!(B && typeof B[fn] === 'function'); }

  // keep the app alive in the background while something plays or records (foreground service)
  var last = null;
  function poll() {
    var playing = Engine.decks.filter(function (d) { return d.playing; }).length, rec = !!Engine.rec;
    var active = playing > 0 || rec;
    var text = rec ? '● Felvétel · ' + playing + ' deck szól' : playing + ' deck szól';
    var sig = active + '|' + text;
    if (sig !== last) { last = sig; if (has('setActive')) { try { B.setActive(active, text); } catch (e) {} } }
  }
  if (has('setActive')) setInterval(poll, 1000);

  window.onAndroidEvent = function (what) {
    if (what === 'resume') { Engine.resume(); window.dispatchEvent(new Event('resize')); }
    else if (what === 'noisy') { if (window.UI) UI.toast('🎧 Fejhallgató / USB hang leválasztva – a hang most a hangszóróra megy', 4500); }
    else if (what === 'lowmem') { if (window.UI && !lowmemShown) { lowmemShown = true; UI.toast('Kevés a memória – zárj be más appokat a zavartalan mixhez', 4000); } }
  };
  var lowmemShown = false;

  // portrait hint (Android 16 lets tablets / foldables ignore the landscape lock)
  var hinted = false;
  function orient() {
    if (!hinted && window.innerHeight > window.innerWidth * 1.15 && window.UI) { hinted = true; UI.toast('Tipp: fekvő (vízszintes) módban a legkényelmesebb', 3500); }
  }
  window.addEventListener('resize', function () { setTimeout(orient, 300); });
  setTimeout(orient, 1500);

  // device info in Settings
  var di = document.getElementById('devInfo');
  if (di) di.textContent = (has('device') ? B.device() : navigator.userAgent.replace(/^.*?\(|\).*$/g, '')) +
    ' · WebView ' + ((navigator.userAgent.match(/Chrome\/([\d.]+)/) || [])[1] || '?') +
    (has('version') ? ' · App ' + B.version() : '');
  if (di && window.Core) Core.init().then(function (ok) { di.textContent += ok ? ' · Mag: Rust/WASM ' + (Core.version() / 100).toFixed(2) : ' · Mag: JavaScript (tartalék)'; });
})();
