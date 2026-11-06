/* DJ Studio 3.0 – compatibility layer for older Android System WebView versions (Android 5.0+) */
(function () {
  var EP = window.Element && Element.prototype;
  if (EP && !EP.matches) EP.matches = EP.webkitMatchesSelector || EP.msMatchesSelector;
  if (EP && !EP.closest) EP.closest = function (s) { var el = this; while (el && el.nodeType === 1) { if (el.matches(s)) return el; el = el.parentElement; } return null; };
  [window.Element, window.CharacterData, window.DocumentType].forEach(function (C) {
    if (C && C.prototype && !C.prototype.remove) C.prototype.remove = function () { if (this.parentNode) this.parentNode.removeChild(this); };
  });
  if (!window.requestAnimationFrame) window.requestAnimationFrame = window.webkitRequestAnimationFrame || function (f) { return setTimeout(function () { f(Date.now()); }, 16); };
  if (!Date.now) Date.now = function () { return new Date().getTime(); };
  if (!Math.log2) Math.log2 = function (x) { return Math.log(x) / Math.LN2; };
  if (!Math.sign) Math.sign = function (x) { x = +x; return x > 0 ? 1 : x < 0 ? -1 : x; };
  if (!Array.prototype.fill) Array.prototype.fill = function (v) { for (var i = 0; i < this.length; i++) this[i] = v; return this; };
  if (window.Float32Array && !Float32Array.prototype.fill) Float32Array.prototype.fill = Array.prototype.fill;
  if (!String.prototype.trim) String.prototype.trim = function () { return this.replace(/^\s+|\s+$/g, ''); };
  if (window.Blob && Blob.prototype && !Blob.prototype.slice) Blob.prototype.slice = Blob.prototype.webkitSlice;

  // old WebAudio names (Chrome < 36)
  var AC = window.AudioContext || window.webkitAudioContext;
  if (AC && !window.AudioContext) window.AudioContext = AC;
  if (AC) {
    var P = AC.prototype;
    if (!P.createGain && P.createGainNode) P.createGain = P.createGainNode;
    if (!P.createDelay && P.createDelayNode) P.createDelay = P.createDelayNode;
    if (!P.resume) P.resume = function () { return Promise.resolve(); };
  }

  // touch-only WebViews without Pointer Events (Chrome < 55): synthesise pointer events from touches
  if (!window.PointerEvent && 'ontouchstart' in window) {
    var map = { touchstart: 'pointerdown', touchmove: 'pointermove', touchend: 'pointerup', touchcancel: 'pointercancel' };
    Object.keys(map).forEach(function (t) {
      document.addEventListener(t, function (e) {
        for (var i = 0; i < e.changedTouches.length; i++) {
          var tc = e.changedTouches[i], ev = document.createEvent('Event');
          ev.initEvent(map[t], true, true);
          ev.pointerId = tc.identifier + 1; ev.clientX = tc.clientX; ev.clientY = tc.clientY; ev.pageX = tc.pageX; ev.pageY = tc.pageY; ev.pointerType = 'touch'; ev.isPrimary = i === 0;
          tc.target.dispatchEvent(ev); // touches stay on their start element = implicit pointer capture
        }
        if (t !== 'touchend') { var a = e.target; if (!(a.closest && a.closest('#libList,#settings,#help,#fxGrid,input'))) e.preventDefault(); }
      }, { passive: false });
    });
  }

  // feature check: tell the user exactly what to update instead of showing a broken screen
  var missing = [];
  if (!AC) missing.push('Web Audio');
  if (!window.Promise) missing.push('Promise');
  if (!window.fetch) missing.push('fetch');
  if (!window.ArrayBuffer || !window.Float32Array) missing.push('Typed Arrays');
  window.DJ_COMPAT = { ok: missing.length === 0, missing: missing, android: !!window.AndroidBridge };
  if (missing.length) {
    document.addEventListener('DOMContentLoaded', function () {
      var d = document.createElement('div');
      d.style.cssText = 'position:fixed;left:0;top:0;right:0;bottom:0;z-index:99;background:#0c0d10;color:#ddd;font:16px Roboto,Arial,sans-serif;padding:24px;overflow:auto';
      d.innerHTML = '<h2 style="color:#fff;margin-top:0">A telefon WebView komponense túl régi</h2>' +
        '<p>A DJ Studio-nak az <b>Android System WebView</b> (vagy Chrome) frissebb verziója kell.</p>' +
        '<p>Nyisd meg a <b>Play Áruházat</b>, keress rá: <b>Android System WebView</b> és <b>Chrome</b>, majd frissítsd mindkettőt, és indítsd újra az appot.</p>' +
        '<p style="color:#888;font-size:13px">Hiányzik: ' + missing.join(', ') + '</p>';
      document.body.appendChild(d);
    });
  }
})();
