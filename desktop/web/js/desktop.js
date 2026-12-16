/* DJ Studio PC – mouse wheel on every knob and slider, keyboard control, drag & drop of audio files.
 * Everything goes through the same control registry (UI.C) the touch screen and MIDI use. */
(function () {
  if (!window.DJ_DESKTOP || !window.UI) return;
  var C = UI.C, DK = Engine.decks;
  function sel() { return UI.sel(); }
  function ctl(id) { return C[id]; }
  function press(id) { var c = ctl(id); if (c && c.press) c.press(); }
  function nudgeCtl(id, delta) { var c = ctl(id); if (!c || !c.set) return; var v = c.get() + delta; c.set(Math.max(c.min, Math.min(c.max, v))); }
  function typing(e) { var t = e.target; return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable); }

  /* ---- mouse wheel: knobs, faders, crossfader, tempo ---- */
  document.addEventListener('wheel', function (e) {
    var el = e.target.closest ? e.target.closest('[data-c]') : null; if (!el) return;
    var c = ctl(el.getAttribute('data-c')); if (!c || !c.set || c.type === 'btn') return;
    e.preventDefault();
    var span = c.max - c.min, step = span / (e.shiftKey ? 400 : e.altKey ? 20 : 80), dir = e.deltaY < 0 ? 1 : -1;
    nudgeCtl(el.getAttribute('data-c'), dir * step);
  }, { passive: false });

  /* ---- keyboard ---- */
  var held = {};
  document.addEventListener('keydown', function (e) {
    if (typing(e) || e.ctrlKey || e.metaKey) {
      if ((e.ctrlKey || e.metaKey) && (e.key === 'o' || e.key === 'O')) { e.preventDefault(); UI.openSheet('lib'); var f = document.getElementById('file'); if (f) f.click(); }
      return;
    }
    var d = sel(), p = 'd' + d + '.', k = e.key, code = e.code;
    if (held[code]) { if (/^Arrow/.test(k)) {} else return; } held[code] = true;
    var D = DK[d];
    if (/^Digit[1-8]$/.test(code)) { var h = +code.slice(5) - 1; UI.shift[d] = e.shiftKey; press(p + 'hot' + h); UI.shift[d] = false; e.preventDefault(); return; }
    switch (code) {
      case 'Tab': { var s = UI.side(); UI.selectDeck(s[0] === d ? s[1] : s[0]); e.preventDefault(); break; }
      case 'KeyC': press(p + 'cue'); break;
      case 'KeyS': press(p + 'sync'); break;
      case 'KeyM': press(p + 'master'); break;
      case 'KeyQ': press(p + 'quant'); break;
      case 'KeyL': press(p + 'loop'); break;
      case 'Comma': press(p + 'loopHalf'); break;
      case 'Period': press(p + 'loopDouble'); break;
      case 'ArrowLeft': press(p + 'jumpB'); e.preventDefault(); break;
      case 'ArrowRight': press(p + 'jumpF'); e.preventDefault(); break;
      case 'ArrowUp': if (D && D.range) nudgeCtl(p + 'pitch', (e.shiftKey ? 0.01 : 0.001) / D.range); e.preventDefault(); break;
      case 'ArrowDown': if (D && D.range) nudgeCtl(p + 'pitch', -(e.shiftKey ? 0.01 : 0.001) / D.range); e.preventDefault(); break;
      case 'KeyZ': press(p + 'bendDown'); break;
      case 'KeyX': press(p + 'bendUp'); break;
      case 'KeyF': press(p + 'fxOn'); break;
      case 'KeyK': press(p + 'keySync'); break;
      case 'KeyG': press(p + 'grid'); break;
      case 'KeyA': nudgeCtl('xfader', e.shiftKey ? -2 : -0.1); break;
      case 'KeyD': nudgeCtl('xfader', e.shiftKey ? 2 : 0.1); break;
      case 'KeyR': press('rec'); break;
      case 'KeyI': press('ai'); break;
      case 'KeyV': press('voice'); break;
      case 'KeyB': press('analyzer'); break;
      case 'KeyN': press('gridlib'); break;
      case 'F1': UI.openSheet('help'); e.preventDefault(); break;
    }
  });
  document.addEventListener('keyup', function (e) {
    var code = e.code; held[code] = false; if (typing(e)) return;
    var p = 'd' + sel() + '.', c;
    if (code === 'KeyC') { c = ctl(p + 'cue'); if (c && c.release) c.release(); }
    if (code === 'KeyZ') { c = ctl(p + 'bendDown'); if (c && c.release) c.release(); }
    if (code === 'KeyX') { c = ctl(p + 'bendUp'); if (c && c.release) c.release(); }
  });
  window.addEventListener('blur', function () { held = {}; });

  /* ---- drag & drop audio files: onto a deck = load there; anywhere else = into the library list ---- */
  function audioFiles(dt) { return [].slice.call(dt.files || []).filter(function (f) { return /^audio\//.test(f.type) || /\.(mp3|wav|flac|ogg|oga|opus|m4a|aac|aif|aiff|webm)$/i.test(f.name); }); }
  function asTrack(f) { return { local: true, file: f, id: 'f:' + f.name + ':' + f.size, title: f.name.replace(/\.[^.]+$/, '') }; }
  document.addEventListener('dragover', function (e) { if (e.dataTransfer && [].indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
  document.addEventListener('drop', function (e) {
    if (!e.dataTransfer) return; var fs = audioFiles(e.dataTransfer); if (!fs.length) return;
    e.preventDefault();
    var deckEl = e.target.closest ? e.target.closest('.deck') : null, sw = deckEl && deckEl.querySelector('[data-c$=".swap"]');
    if (sw && fs.length === 1) { UI.loadTrack(+sw.getAttribute('data-c').charAt(1), asTrack(fs[0])); return; }
    var inp = document.getElementById('file'); if (!inp) return;
    try { var dt = new DataTransfer(); fs.forEach(function (f) { dt.items.add(f); }); inp.files = dt.files; inp.dispatchEvent(new Event('change')); UI.openSheet('lib'); }
    catch (x) { UI.toast('A fájlokat a 📁 Saját zene gombbal nyisd meg', 3000); }
  });

  /* ---- audio output unplugged (Android: „noisy” broadcast) / window back in focus ---- */
  var outs = -1;
  function countOuts() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) return;
    navigator.mediaDevices.enumerateDevices().then(function (l) {
      var n = l.filter(function (d) { return d.kind === 'audiooutput'; }).length;
      if (outs >= 0 && n < outs && window.onAndroidEvent) window.onAndroidEvent('noisy');
      outs = n;
    }).catch(function () {});
  }
  countOuts();
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', countOuts);
  window.addEventListener('focus', function () { if (window.Engine && Engine.resume) Engine.resume(); });

  /* ---- help: PC controls ---- */
  var help = document.querySelector('#help .hcols');
  if (help) {
    var div = document.createElement('div');
    div.innerHTML = '<p><b>PC – billentyűk</b> (a kiválasztott decken): <b>Space</b> lejátszás · <b>Tab</b> deck váltás · <b>1–8</b> hot cue (<b>Shift</b> = törlés) · <b>C</b> CUE · <b>S</b> SYNC · <b>M</b> MASTER · <b>Q</b> kvantálás · <b>L</b> loop · <b>, / .</b> loop ½ / 2× · <b>← →</b> ugrás · <b>↑ ↓</b> tempó (Shift: nagyobb lépés) · <b>Z / X</b> lassít / gyorsít · <b>F</b> Beat FX · <b>K</b> K-SYNC · <b>G</b> grid · <b>A / D</b> crossfader (Shift: teljesen) · <b>R</b> felvétel · <b>I</b> MI · <b>V</b> hangparancs · <b>B</b> analizátor · <b>N</b> grid-kezelő · <b>Ctrl+O</b> fájlok · <b>F11</b> teljes képernyő · <b>Esc</b> vissza.</p>' +
      '<p><b>Egér:</b> a görgő minden tekerőn és csúszkán állít (Shift: finom, Alt: durva). <b>Fájlok:</b> húzd a zenét egy deckre (betölti) vagy bárhová (listába kerül).</p>';
    help.appendChild(div);
  }
})();
