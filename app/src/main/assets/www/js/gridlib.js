/* DJ Studio 2.7 – Grid quality check (GridQ), grid library (GridLib) and the standalone Grid manager.
 *
 * GridQ.check   measures every kick against the beatgrid of a track: average offset, spread (rhythm
 *               accuracy), tempo drift over the whole track, and proposes a corrected BPM + grid start.
 * GridLib       remembers the grid of every analysed track with a status:
 *                 auto        – default analysis, untouched            → list "Alap elemzés"
 *                 verified    – checked by the AI, found accurate      ┐
 *                 fixed       – corrected by the AI                    │ list "Utólag elemzett / javított"
 *                 manual      – edited by hand in the grid editor      │
 *                 reanalyzed  – analysed again on request              │
 *                 unverifiable– no steady kick to check against        ┘
 * Grid manager  (📐 button) lists both groups, shows the measured accuracy and opens the editor. */
var GridQ = (function () {
  function median(a) { var s = a.slice().sort(function (x, y) { return x - y; }); return s.length ? s[s.length >> 1] : 0; }
  /* onset of the kick near every beat k in [from, to): steepest rise of the full-band envelope */
  function offsets(an, from, to) {
    var wf = an.wf, L = wf.low, Mi = wf.mid, Hi = wf.high, rate = wf.rate, B = 60 / an.bpm, out = [], n = L.length;
    if (an._thr == null) { var th = 0; for (var i = 0; i < n; i += 7) if (L[i] > th) th = L[i]; an._thr = th * 0.45; }
    var thr = an._thr;
    function rise(j) { return (L[j + 1] - L[j - 1]) + 0.8 * (Mi[j + 1] - Mi[j - 1]) + 0.8 * (Hi[j + 1] - Hi[j - 1]); }
    for (var k = from; k < to; k++) {
      var t = an.grid0 + k * B, s0 = Math.floor((t - 0.3 * B) * rate), s1 = Math.ceil((t + 0.3 * B) * rate), best = -1, bi = -1, mx = 0;
      if (s0 < 1 || s1 >= n - 1) continue;
      for (var j = s0; j < s1; j++) {
        var dv = rise(j);
        if (dv > best) { best = dv; bi = j; } if (L[j] > mx) mx = L[j];
      }
      if (bi >= 0 && mx >= thr && best > 6) {
        // sub-frame position: parabola through the steepest rise and its neighbours (frames are 3.3 ms apart)
        var y0 = bi > 1 ? rise(bi - 1) : best, y2 = bi < n - 2 ? rise(bi + 1) : best, dn = y0 - 2 * best + y2, fr = dn < 0 ? 0.5 * (y0 - y2) / dn : 0;
        if (fr > 0.5) fr = 0.5; else if (fr < -0.5) fr = -0.5;
        out.push({ k: k, off: (bi + fr) / rate - t });
      }
    }
    return out;
  }
  function slope(pts) {
    var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0; if (n < 8) return 0;
    pts.forEach(function (q) { sx += q.k; sy += q.off; sxx += q.k * q.k; sxy += q.k * q.off; });
    var den = n * sxx - sx * sx; return den ? (n * sxy - sx * sy) / den : 0;
  }
  /* whole-track check. Returns { ok, n, cover, off, spread, drift (all ms), grade, bpm, grid0 (proposed) } */
  function check(an, dur) {
    var B = 60 / an.bpm, nb = Math.max(0, Math.floor((dur - an.grid0) / B)), o = offsets(an, 0, nb);
    if (o.length < 16) return { ok: false, n: o.length, cover: nb ? o.length / nb : 0, grade: 'unverifiable' };
    var pts = o, c = 0, s = 0;
    for (var it = 0; it < 3; it++) { // robust line fit offset(k) = c + s·k, dropping outliers
      var n = pts.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
      pts.forEach(function (q) { sx += q.k; sy += q.off; sxx += q.k * q.k; sxy += q.k * q.off; });
      var den = n * sxx - sx * sx; s = den ? (n * sxy - sx * sy) / den : 0; c = (sy - s * sx) / n;
      var res = pts.map(function (q) { return Math.abs(q.off - (c + s * q.k)); }), md = median(res) * 2.5 + 0.002;
      var keep = pts.filter(function (q, i) { return res[i] <= md; });
      if (keep.length < 12) break; pts = keep;
    }
    var offs = o.map(function (q) { return q.off; }), med = median(offs);
    var spreadC = median(offs.map(function (x) { return Math.abs(x - med); })) * 1.4826 * 1000; // around a constant offset
    var spreadL = median(pts.map(function (q) { return Math.abs(q.off - (c + s * q.k)); })) * 1.4826 * 1000; // around the drift line
    var drift = s * nb * 1000, bpm = an.bpm, g0, spread, model;
    // a tempo correction is only justified when a steady drift explains the kicks clearly better than a
    // constant offset does (a section that is merely played late must not change the BPM)
    // … and when both halves of the track drift the same way (a single late section is a step, not a drift)
    var h1 = slope(pts.slice(0, pts.length >> 1)), h2 = slope(pts.slice(pts.length >> 1));
    var steady = h1 * s > 0 && h2 * s > 0 && Math.abs(h1) > Math.abs(s) * 0.5 && Math.abs(h2) > Math.abs(s) * 0.5;
    var useDrift = Math.abs(drift) > 6 && spreadL < spreadC * 0.6 && steady && Math.abs(60 / (B + s) - an.bpm) <= 1;
    if (useDrift) {
      bpm = 60 / (B + s); if (Math.abs(bpm - Math.round(bpm)) < 0.015) bpm = Math.round(bpm); bpm = Math.round(bpm * 1000) / 1000;
      g0 = an.grid0 + c; spread = spreadL; model = function (q) { return c + s * q.k; };
    } else { drift = 0; g0 = an.grid0 + med; spread = spreadC; model = function () { return med; }; }
    var off = med * 1000;
    // share of beats whose kick sits within 10 ms of the model = rhythm accuracy
    var tight = o.filter(function (q) { return Math.abs(q.off - model(q)) <= 0.010; }).length / o.length;
    var grade = spread > 12 || tight < 0.6 ? 'unverifiable' : (Math.abs(off) <= 3 && Math.abs(drift) <= 6) ? 'good' : 'off';
    return { ok: grade !== 'unverifiable', n: pts.length, cover: nb ? o.length / nb : 0, off: off, spread: spread, drift: drift, tight: tight, grade: grade, bpm: bpm, grid0: g0 };
  }
  /* local kick lateness (s) around beat kc: used by the AI mixer to line up kick on kick */
  function local(an, kc, back, ahead) {
    var o = offsets(an, kc - back, kc + ahead); if (o.length < 6) return null;
    var v = o.map(function (q) { return q.off; }), m = median(v), dev = median(v.map(function (x) { return Math.abs(x - m); })) * 1.4826;
    return dev > 0.008 ? null : m;
  }
  return { offsets: offsets, check: check, local: local, median: median };
})();

var GridLib = (function () {
  var E = Engine, DK = E.decks, U = UI, LET = U.LET, esc = U.esc;
  var lib = store('grids') || {};
  var LATER = { verified: 1, fixed: 1, manual: 1, reanalyzed: 1, unverifiable: 1 };
  var ST = { auto: 'Automatikus', verified: 'AI ✓ ellenőrizve', fixed: 'AI javította', manual: 'Kézi szerkesztés', reanalyzed: 'Újraelemzett', unverifiable: '⚠ nincs egyenletes dob' };
  function $(s) { return document.querySelector(s); }
  function $$(s) { return [].slice.call(document.querySelectorAll(s)); }
  var saveT = null;
  function save() {
    clearTimeout(saveT); saveT = setTimeout(function () {
      var ks = Object.keys(lib); if (ks.length > 600) { ks.sort(function (a, b) { return lib[a].ts - lib[b].ts; }); ks.slice(0, ks.length - 600).forEach(function (k) { delete lib[k]; }); }
      store('grids', lib); if (U.isOpen('gridLib')) render();
    }, 150);
  }
  function locked(id) { var l = store('gridlock') || {}; return !!l[id]; }
  function metrics(e, q) { e.n = q.n; e.cover = q.cover; if (q.off != null) { e.off = q.off; e.spread = q.spread; e.drift = q.drift; e.tight = q.tight; } e.grade = q.grade; }
  function entryFor(D) {
    var id = D.meta.id, e = lib[id];
    if (!e) { e = lib[id] = { id: id, st: 'auto' }; }
    e.title = D.meta.title; e.artist = D.meta.artist; e.dur = D.duration(); e.file = id.indexOf('sc') !== 0;
    e.bpm = D.an.bpm; e.grid0 = D.an.grid0;
    if (D.an.orig) { e.abpm = D.an.orig.bpm; e.agrid0 = D.an.orig.grid0; } else { e.abpm = D.an.bpm; e.agrid0 = D.an.grid0; }
    return e;
  }

  /* called when a track has been loaded and analysed on a deck */
  function onLoad(D) {
    if (!D.meta || !D.an) return;
    var id = D.meta.id, e = lib[id];
    if (e && (e.st === 'fixed' || e.st === 'manual') && e.bpm && e.grid0 != null && e.abpm) {
      // a corrected grid is on file: it replaces the fresh analysis
      if (!D.an.orig) D.an.orig = { bpm: D.an.bpm, grid0: D.an.grid0 };
      D.an.bpm = e.bpm; D.an.grid0 = e.grid0; D.an._thr = null;
    } else if (D.an.orig && (!e || e.st === 'auto')) { // edited before the library existed
      e = entryFor(D); e.st = 'manual';
    }
    e = entryFor(D); if (!e.ts) e.ts = Date.now();
    metrics(e, GridQ.check(D.an, D.duration())); save();
  }
  /* a track analysed in the background (⚡ Lista elemzése): record it as default-analysed */
  function record(id, title, artist, an, dur) {
    if (lib[id]) return;
    var e = lib[id] = { id: id, st: 'auto', title: title, artist: artist, dur: dur, bpm: an.bpm, grid0: an.grid0, abpm: an.bpm, agrid0: an.grid0, ts: Date.now(), file: id.indexOf('sc') !== 0 };
    try { metrics(e, GridQ.check(an, dur)); } catch (x) {}
    save();
  }
  function mark(D, st) { if (!D.meta || !D.an) return; var e = entryFor(D); e.st = st; e.ts = Date.now(); metrics(e, GridQ.check(D.an, D.duration())); save(); }

  /* AI verification: measure, and (unless the grid is locked or hand-made) correct it.
   * Returns { st, msg, q } */
  function verify(D, opt) {
    opt = opt || {};
    if (!D.meta || !D.an) return null;
    var id = D.meta.id, e = entryFor(D), q = GridQ.check(D.an, D.duration()), L = LET[D.i], msg;
    if (!q.ok) {
      if (e.st === 'auto') e.st = 'unverifiable';
      msg = L + ': nincs egyenletes dob a grid ellenőrzéséhez (' + q.n + ' kick) – a BPM az elemzésből marad';
    } else if (q.grade === 'good') {
      if (e.st === 'auto' || e.st === 'unverifiable') e.st = 'verified';
      msg = L + ' ✓ dob a griden: ' + sg(q.off) + ' ms · szórás ' + q.spread.toFixed(1) + ' ms · ' + D.an.bpm + ' BPM';
    } else if (opt.fix !== false && !locked(id) && e.st !== 'manual') {
      var before = { off: q.off, drift: q.drift, bpm: D.an.bpm };
      if (!D.an.orig) D.an.orig = { bpm: D.an.bpm, grid0: D.an.grid0 };
      if (q.bpm !== D.an.bpm) D.setBpm(q.bpm);
      var bar = 4 * 60 / D.an.bpm, g = q.grid0; g = ((g % bar) + bar) % bar; D.an.grid0 = g; D.an._thr = null;
      e = entryFor(D); e.st = 'fixed'; e.fix = before; q = GridQ.check(D.an, D.duration());
      msg = L + ' javítva: ' + sg(before.off) + ' ms' + (before.bpm !== D.an.bpm ? ', BPM ' + before.bpm + ' → ' + D.an.bpm : '') + ' → most ' + sg(q.off) + ' ms';
    } else {
      msg = L + ': a grid ' + sg(q.off) + ' ms-mal eltér' + (Math.abs(q.drift) > 6 ? ', csúszás ' + sg(q.drift) + ' ms' : '') + (locked(id) ? ' (zárolva, nem javítom)' : ' (kézi grid, nem írom felül)');
    }
    e.ts = Date.now(); metrics(e, q); save();
    return { st: e.st, msg: msg, q: q };
  }
  function sg(v) { return (v >= 0 ? '+' : '') + v.toFixed(1); }
  /* back to the default analysis */
  function revert(id) {
    var e = lib[id]; if (!e) return;
    DK.forEach(function (D) { if (D.meta && D.meta.id === id && D.an && D.an.orig) { D.setBpm(D.an.orig.bpm); D.an.grid0 = D.an.orig.grid0; D.an.orig = null; D.an._thr = null; metrics(e, GridQ.check(D.an, D.duration())); } });
    if (e.abpm) { e.bpm = e.abpm; e.grid0 = e.agrid0; }
    e.st = 'auto'; e.fix = null; e.ts = Date.now(); if (U.forgetGrid) U.forgetGrid(id); save();
  }

  /* ================= Grid manager ================= */
  var tab = 'auto', sortBy = 'new', filter = '';
  var sheet = document.createElement('div'); sheet.id = 'gridLib'; sheet.className = 'sheet';
  sheet.innerHTML = '<div class="shead"><h2>📐 Grid-kezelő</h2><input class="txt" id="glQ" placeholder="Szűrés cím szerint…" style="margin-left:12px;max-width:240px"><div class="sp"></div><button class="sb" id="glSort">Sorrend: legújabb</button><button class="sb close" id="glClose">✕</button></div>' +
    '<div id="glDecks"></div>' +
    '<div class="shead2"><button class="sb on" data-gt="auto">Alap elemzés</button><button class="sb" data-gt="later">Utólag elemzett / javított</button><div class="sp"></div><span class="hintl" id="glSum"></span></div>' +
    '<div id="glList"></div>';
  $('#app').appendChild(sheet);
  $('#glClose').onclick = function () { sheet.classList.remove('show'); };
  $('#glSort').onclick = function () { sortBy = sortBy === 'new' ? 'worst' : sortBy === 'worst' ? 'name' : 'new'; this.textContent = 'Sorrend: ' + { new: 'legújabb', worst: 'legpontatlanabb elöl', name: 'cím' }[sortBy]; render(); };
  $('#glQ').addEventListener('input', function () { filter = this.value.toLowerCase(); render(); });
  $$('#gridLib [data-gt]').forEach(function (b) { b.onclick = function () { tab = b.getAttribute('data-gt'); $$('#gridLib [data-gt]').forEach(function (x) { x.classList.toggle('on', x === b); }); render(); }; });

  function badge(e) {
    if (e.grade === 'unverifiable' || e.off == null) return '<span class="glB" style="background:#555">?</span>';
    var a = Math.max(Math.abs(e.off), Math.abs(e.drift || 0) / 2), col = a <= 3 ? '#1f9d3a' : a <= 10 ? '#c79a00' : '#c0392b';
    return '<span class="glB" style="background:' + col + '">' + sg(e.off) + '</span>';
  }
  function badness(e) { return e.off == null ? 5 : Math.max(Math.abs(e.off), Math.abs(e.drift || 0) / 2, (e.spread || 0) / 2); }
  function onDeck(id) { for (var i = 0; i < 4; i++) if (DK[i].meta && DK[i].meta.id === id && DK[i].an) return i; return -1; }
  function openEditor(id, d) {
    var cur = onDeck(id); if (cur >= 0) { U.closeSheets(); GridEd.open(cur); return; }
    var a = U.analyzed()[id]; if (!a || !a.sc) { U.toast('Ez saját fájl: töltsd be újra a 📁 Saját zene gombbal, utána szerkeszthető', 3500); return; }
    U.loadTrack(d, a.sc).then(function (ok) { if (ok) GridEd.open(d); });
  }
  function render() {
    // decks
    var vis = U.side(), h = '';
    vis.forEach(function (d) {
      var D = DK[d], e = D.meta && lib[D.meta.id];
      h += '<div class="lr glDeck" style="border-left:4px solid ' + U.COL[d] + '"><b style="color:' + U.COL[d] + ';width:22px">' + LET[d] + '</b>';
      if (D.an && e) h += badge(e) + '<span class="c1"><div>' + esc(D.meta.title) + '</div><div class="a">' + D.an.bpm + ' BPM · ' + ST[e.st] + (e.spread != null ? ' · szórás ' + e.spread.toFixed(1) + ' ms · csúszás ' + sg(e.drift) + ' ms · ' + Math.round((e.tight || 0) * 100) + '% pontos ütés' : '') + '</div></span>' +
        '<button class="sb pri" data-gv="' + d + '">🤖 AI ellenőrzés</button><button class="sb" data-ge="' + d + '">✎ Szerkesztés</button>';
      else h += '<span class="c1"><div class="a">üres deck</div></span>';
      h += '</div>';
    });
    $('#glDecks').innerHTML = h;
    $$('#glDecks [data-gv]').forEach(function (b) { b.onclick = function () { var r = verify(DK[+b.getAttribute('data-gv')], { fix: true }); if (r) U.toast('🤖 ' + r.msg, 4500); render(); }; });
    $$('#glDecks [data-ge]').forEach(function (b) { b.onclick = function () { U.closeSheets(); GridEd.open(+b.getAttribute('data-ge')); }; });
    // lists
    var all = Object.keys(lib).map(function (k) { return lib[k]; }), nA = 0, nL = 0;
    all.forEach(function (e) { if (LATER[e.st]) nL++; else nA++; });
    $$('#gridLib [data-gt]').forEach(function (b) { var t = b.getAttribute('data-gt'); b.textContent = (t === 'auto' ? 'Alap elemzés (' + nA + ')' : 'Utólag elemzett / javított (' + nL + ')'); });
    var arr = all.filter(function (e) { return (tab === 'later') === !!LATER[e.st] && (!filter || (e.title || '').toLowerCase().indexOf(filter) >= 0); });
    arr.sort(sortBy === 'new' ? function (a, b) { return (b.ts || 0) - (a.ts || 0); } : sortBy === 'worst' ? function (a, b) { return badness(b) - badness(a); } : function (a, b) { return (a.title || '').localeCompare(b.title || ''); });
    var bad = arr.filter(function (e) { return badness(e) > 3; }).length;
    $('#glSum').textContent = arr.length + ' szám' + (bad ? ' · ' + bad + ' pontatlan vagy ellenőrizetlen' : arr.length ? ' · mind pontos' : '');
    var L = $('#glList');
    if (!arr.length) { L.innerHTML = '<div class="msg">' + (tab === 'auto' ? 'Itt jelennek meg az alapból (automatikusan) elemzett számok. Tölts be egy számot, vagy használd a ☰ Zenék → ⚡ Lista elemzése gombot.' : 'Ide kerülnek azok a számok, amelyeket az AI ellenőrzött vagy javított, amelyeket kézzel szerkesztettél, vagy újraelemeztél.') + '</div>'; return; }
    L.innerHTML = arr.slice(0, 300).map(function (e) {
      var det = e.st === 'fixed' && e.fix ? ' (előtte ' + sg(e.fix.off) + ' ms' + (e.fix.bpm !== e.bpm ? ', ' + e.fix.bpm + ' BPM' : '') + ')' : '';
      return '<div class="lr" data-id="' + esc(e.id) + '">' + badge(e) + '<span class="c1"><div>' + (locked(e.id) ? '🔒 ' : '') + esc(e.title || e.id) + '</div><div class="a">' + esc(e.artist || '') + ' · ' + ST[e.st] + det + (e.spread != null ? ' · szórás ' + e.spread.toFixed(1) + ' ms' + (Math.abs(e.drift) > 6 ? ' · csúszás ' + sg(e.drift) + ' ms' : '') : '') + (e.file ? ' · saját fájl' : '') + '</div></span>' +
        '<span class="c2">' + (e.bpm % 1 ? (+e.bpm).toFixed(2) : e.bpm) + '</span>' +
        (LATER[e.st] && e.st !== 'verified' && e.st !== 'unverifiable' ? '<button class="sb" data-rv="1">↺ Alap</button>' : '') +
        vis.map(function (d) { return '<button class="ld" data-d="' + d + '" style="color:' + U.COL[d] + '">' + LET[d] + '</button>'; }).join('') + '</div>';
    }).join('');
    $$('#glList .lr').forEach(function (row) {
      row.addEventListener('click', function (ev) {
        var id = row.getAttribute('data-id');
        if (ev.target.closest('[data-rv]')) { revert(id); U.toast('Visszaállítva az alap elemzésre'); return; }
        var b = ev.target.closest('.ld'); openEditor(id, b ? +b.getAttribute('data-d') : U.sel());
      });
    });
  }
  function open() { U.openSheet('gridLib'); render(); }
  U.C.gridlib = { type: 'btn', press: open, on: function () { return U.isOpen('gridLib'); } };
  U.collect();

  return { onLoad: onLoad, record: record, mark: mark, verify: verify, revert: revert, open: open, get: function (id) { return lib[id]; }, isLater: function (st) { return !!LATER[st]; } };
})();
