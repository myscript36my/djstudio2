/* Zene Kereső – standalone music search, player and downloader */
(function () {
  var $ = function (s, r) { return (r || document).querySelector(s); };
  var $$ = function (s, r) { return [].slice.call((r || document).querySelectorAll(s)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fmt(s) { if (!(s > 0) || !isFinite(s)) return ''; s = Math.floor(s); var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = ('0' + s % 60).slice(-2); return h ? h + ':' + ('0' + m).slice(-2) + ':' + x : m + ':' + x; }
  function toast(t, ms) { var e = $('#toast'); e.textContent = t; e.style.display = 'block'; clearTimeout(toast.t); toast.t = setTimeout(function () { e.style.display = 'none'; }, ms || 2400); }
  var info = Sources.info;

  /* ---------- settings ---------- */
  var S = store('settings_m') || {};
  var DEF = { dlPar: '2', expBpm: '0', ana: '0' };
  Object.keys(DEF).forEach(function (k) { if (S[k] == null) S[k] = DEF[k]; });
  function saveS() { store('settings_m', S); }
  saveS();
  var analyzed = store('analyzed') || {};
  window.UI = {
    toast: toast,
    remember: function (t, an) { analyzed[info(t).id] = { bpm: an.bpm, key: an.key, camelot: an.camelot, ts: Date.now() }; store('analyzed', analyzed); }
  };
  function anOf(t) {
    var m = info(t), a = analyzed[m.id]; if (a) return a;
    var r = Offline.rec(m.id); if (r && r.an) return r.an;
    if (m.bpm || m.camelot) return { bpm: m.bpm, key: m.key, camelot: m.camelot };
    return null;
  }
  $('#netDot').classList.toggle('ok', NET.proxied);

  /* ---------- views ---------- */
  var view = 'search', listItems = [], listNext = null, listLoader = null, albumBack = null, moreBusy = false;
  var V = $('#list'), H = $('#vhead'), M = $('#main');
  function setView(v) {
    view = v; albumBack = null; listLoader = null; listNext = null;
    $$('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === v); });
    H.innerHTML = ''; V.innerHTML = ''; M.scrollTop = 0;
    if (v === 'search') showSearchHome();
    else if (v === 'trend') showTrend();
    else if (v === 'queue') showQueue();
    else if (v === 'lib') showLib();
    else if (v === 'settings') showSettings();
  }
  $$('#nav button').forEach(function (b) { b.addEventListener('click', function () { setView(b.getAttribute('data-v')); }); });

  /* ---------- track list ---------- */
  function dlState(id) {
    var s = DL.stateOf(id), j = null;
    if (s === 'have') return ['✓', 'have'];
    if (s === 'dl') { DL.jobs().forEach(function (x) { if (x.id === id) j = x; }); return [Math.round((j ? j.p : 0) * 100) + '%', 'busy']; }
    if (s === 'wait') return ['…', 'busy'];
    if (s === 'ana') return ['⚙', 'busy'];
    if (s === 'err') return ['!', 'err'];
    return ['⬇', ''];
  }
  var SRC_L = { sc: 'SC', au: 'AUDIUS', ov: 'CC', ia: 'ARCHIVE', ja: 'JAMENDO', url: 'LINK' };
  function rowHTML(t, i) {
    var m = info(t), a = anOf(t), rec = Offline.rec(m.id), st = dlState(m.id);
    var sub = '<span class="src ' + m.src + '">' + (SRC_L[m.src] || '') + '</span>' + esc(m.artist) +
      (m.dur ? ' · ' + fmt(m.dur) : '') + (a && a.bpm ? ' · <span class="k">' + Math.round(a.bpm) + ' BPM' + (a.camelot ? ' ' + a.camelot : '') + '</span>' : '') +
      (m.license ? ' · <span class="lic">' + esc(m.license) + '</span>' : '') + (rec && rec.size ? ' · ' + (rec.size / 1048576).toFixed(1) + ' MB' : '');
    var art = m.artBig && m.src !== 'sc' ? m.art : m.art;
    return '<div class="row' + (cur && cur.id === m.id ? ' playing' : '') + '" data-i="' + i + '" data-id="' + esc(m.id) + '">' +
      '<div class="art"' + (art ? ' style="background-image:url(\'' + esc(art).replace(/'/g, '%27') + '\')"' : '') + '>' + (art ? '' : m.album ? '📂' : '♪') + '</div>' +
      '<div class="tx"><div class="t1">' + (m.album ? '📂 ' : '') + esc(m.title) + '</div><div class="t2">' + sub + '</div></div>' +
      (m.album ? '<button class="b" data-a="open">›</button>' : '<button class="b dl ' + st[1] + '" data-a="dl">' + st[0] + '</button>') +
      '<button class="b" data-a="menu">⋮</button></div>';
  }
  function renderList(items, append) {
    if (!append) { listItems = []; V.innerHTML = ''; }
    var start = listItems.length; listItems = listItems.concat(items);
    var html = ''; for (var i = start; i < listItems.length; i++) html += rowHTML(listItems[i], i);
    var more = $('.more', V); if (more) more.remove();
    V.insertAdjacentHTML('beforeend', html + (listNext ? '<div class="more">Görgess a további találatokért…</div>' : ''));
    if (!listItems.length) V.innerHTML = '<div class="msg">Nincs találat. Próbálj más kulcsszót, vagy kapcsolj be több forrást fent.</div>';
  }
  function msg(t) { V.innerHTML = '<div class="msg">' + t + '</div>'; }
  function startList(loader, title) {
    listLoader = loader; listNext = null; msg('Betöltés…');
    if (title != null) H.innerHTML = '<div class="vtitle">' + title + '</div>';
    loader(null).then(function (r) {
      if (listLoader !== loader) return; listNext = r.next; renderList(r.items);
      if (r.errs && r.errs.length) toast('Nem elérhető: ' + r.errs.join(' · '), 4000);
    }).catch(function (e) { if (listLoader === loader) msg('Hiba: ' + esc(e.message) + '<br><br>Nézd meg: ⚙ Beállítások → 🔌 Kapcsolat teszt'); });
  }
  M.addEventListener('scroll', function () {
    if (moreBusy || !listNext || !listLoader || M.scrollTop + M.clientHeight < M.scrollHeight - 600) return;
    moreBusy = true; var ld = listLoader;
    ld(listNext).then(function (r) { if (listLoader !== ld) return; listNext = r.next; renderList(r.items, true); }).catch(function () {}).then(function () { moreBusy = false; });
  });
  V.addEventListener('click', function (e) {
    var r = e.target.closest('.row'); if (!r) { var bk = e.target.closest('.back'); if (bk) closeAlbum(); var ch = e.target.closest('[data-q]'); if (ch) doSearch(ch.getAttribute('data-q')); return; }
    var i = +r.getAttribute('data-i'), t = listItems[i]; if (!t) return;
    var b = e.target.closest('[data-a]'), a = b && b.getAttribute('data-a'), m = info(t);
    if (a === 'dl') { download(t); return; }
    if (a === 'menu') { openMenu(t, i); return; }
    if (m.album) { openAlbum(t); return; }
    playList(listItems, i);
  });
  function refreshRows() {
    $$('.row', V).forEach(function (r) {
      var b = $('.dl', r); if (b) { var s = dlState(r.getAttribute('data-id')); if (b.textContent !== s[0]) { b.textContent = s[0]; b.className = 'b dl ' + s[1]; } }
      r.classList.toggle('playing', !!cur && cur.id === r.getAttribute('data-id'));
    });
  }

  /* ---------- search ---------- */
  var srcOn = store('srcOn') || { sc: true, au: true, ov: true, ia: false, ja: false };
  var F = store('filters') || {}; ['dur', 'sort', 'genre', 'bpmMin', 'bpmMax', 'dl'].forEach(function (k) { if (F[k] == null) F[k] = { dur: 'any', sort: 'relevant', dl: '0' }[k] || ''; });
  var hist = store('qHist') || [], lastQ = '';
  function syncChips() {
    $$('#srcChips [data-src]').forEach(function (c) { c.classList.toggle('on', !!srcOn[c.getAttribute('data-src')]); });
    var n = (F.dur !== 'any') + (F.sort !== 'relevant') + !!F.genre + !!(F.bpmMin || F.bpmMax) + (F.dl === '1');
    $('#filtBtn').textContent = '⚙ Szűrők' + (n ? ' (' + n + ')' : ''); $('#filtBtn').classList.toggle('on', !!n);
  }
  $$('#srcChips [data-src]').forEach(function (c) {
    c.addEventListener('click', function () {
      var k = c.getAttribute('data-src');
      if (k === 'ja' && !srcOn.ja && !Sources.hasJamendo()) { toast('A Jamendóhoz add meg az ingyenes client ID-t a ⚙ Beállításokban', 3500); return; }
      srcOn[k] = !srcOn[k]; store('srcOn', srcOn); syncChips();
      if (view === 'search' && lastQ && !albumBack) doSearch(lastQ);
    });
  });
  function opts() { return { sources: Object.keys(srcOn).filter(function (k) { return srcOn[k] && (k !== 'ja' || Sources.hasJamendo()); }), dur: F.dur, sort: F.sort, genre: F.genre, bpmMin: +F.bpmMin || 0, bpmMax: +F.bpmMax || 0, downloadable: F.dl === '1' }; }
  function doSearch(qv) {
    var q = (qv != null ? qv : $('#q').value).trim(); if (!q) return;
    $('#q').value = q; hideSugg(); $('#q').blur();
    hist = [q].concat(hist.filter(function (x) { return x !== q; })).slice(0, 20); store('qHist', hist);
    if (view !== 'search') { view = 'search'; $$('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === 'search'); }); }
    albumBack = null; M.scrollTop = 0;
    if (Sources.isLink(q)) { openLink(q); return; }
    var o = opts(); if (!o.sources.length) { toast('Kapcsolj be legalább egy forrást'); return; }
    lastQ = q;
    startList(Sources.search(q, o), '<b>„' + esc(q) + '”</b> · ' + o.sources.map(function (s) { return Sources.NAMES[s]; }).join(', '));
  }
  function openLink(u) {
    lastQ = ''; listLoader = null; H.innerHTML = '<div class="vtitle">Link megnyitása…</div>'; msg('Betöltés…');
    Sources.resolve(u).then(function (r) {
      if (r.lister) { startList(r.lister, '<b>' + esc(r.title) + '</b>'); return; }
      listNext = null; H.innerHTML = '<div class="vtitle"><b>' + esc(r.title) + '</b> · ' + r.items.length + ' szám</div><div class="tools"><button class="btn pri" id="lPlay">▶ Lejátszás</button><button class="btn" id="lDl">⬇ Mind letöltése</button></div>';
      renderList(r.items);
      $('#lPlay').onclick = function () { if (listItems.length) playList(listItems, 0); };
      $('#lDl').onclick = function () { downloadAll(listItems); };
    }).catch(function (e) { H.innerHTML = ''; msg(/404/.test(e.message) ? 'A link nem található – lehet, hogy törölték vagy privát.' : 'Hiba: ' + esc(e.message)); });
  }
  function showSearchHome() {
    if (lastQ) { doSearch(lastQ); return; }
    var g = ['House', 'Techno', 'Deep House', 'Drum & Bass', 'Lo-Fi', 'Hip-Hop', 'Chill', 'Pop', 'Trance', 'Jazz'];
    V.innerHTML = '<div class="msg"><b style="color:var(--tx);font-size:17px">Mit hallgatnál?</b><br>Egyszerre keres a SoundCloudon, Audiuson, Openverse-en (ingyenes Creative Commons zenék), Archive.org-on és Jamendón.<br>Linket is beilleszthetsz 📋, vagy megoszthatsz egy linket más appból a Zene Keresővel.' +
      (hist.length ? '<div class="chips">' + hist.slice(0, 10).map(function (h) { return '<button class="chip" data-q="' + esc(h) + '">🕘 ' + esc(h) + '</button>'; }).join('') + '</div>' : '') +
      '<div class="chips">' + g.map(function (x) { return '<button class="chip" data-q="' + esc(x) + '">' + esc(x) + '</button>'; }).join('') + '</div></div>';
  }
  $('#go').onclick = function () { doSearch(); };
  $('#q').addEventListener('keydown', function (e) { if (e.keyCode === 13) doSearch(); });
  /* suggestions */
  var sugg = $('#sugg'), suggT = null, suggN = 0;
  function hideSugg() { sugg.style.display = 'none'; clearTimeout(suggT); suggN++; }
  function showSugg(list) {
    if (!list.length || document.activeElement !== $('#q')) { sugg.style.display = 'none'; return; }
    sugg.innerHTML = list.map(function (x) { return '<button class="' + (x.h ? 'h' : '') + '" data-s="' + esc(x.q) + '">' + esc(x.q) + '</button>'; }).join('');
    sugg.style.display = 'block';
  }
  function updSugg() {
    var q = $('#q').value.trim(), n = ++suggN, ql = q.toLowerCase();
    var hl = hist.filter(function (h) { return !q || h.toLowerCase().indexOf(ql) >= 0; }).slice(0, q ? 3 : 8).map(function (h) { return { q: h, h: 1 }; });
    showSugg(hl);
    if (q.length < 2 || Sources.isLink(q)) return;
    clearTimeout(suggT);
    suggT = setTimeout(function () {
      Sources.suggest(q).then(function (s) { if (n !== suggN) return; showSugg(hl.concat(s.filter(function (x) { return !hl.some(function (h) { return h.q === x; }); }).map(function (x) { return { q: x }; })).slice(0, 10)); });
    }, 200);
  }
  $('#q').addEventListener('input', updSugg); $('#q').addEventListener('focus', updSugg);
  $('#q').addEventListener('blur', function () { setTimeout(function () { sugg.style.display = 'none'; }, 200); });
  sugg.addEventListener('pointerdown', function (e) { var b = e.target.closest('button'); if (b) { e.preventDefault(); doSearch(b.getAttribute('data-s')); } });
  $('#paste').onclick = function () {
    var fb = function () { $('#q').focus(); toast('Tartsd lenyomva a keresőmezőt → Beillesztés, majd 🔍', 3000); };
    try { navigator.clipboard.readText().then(function (t) { t = (t || '').trim(); if (!t) return fb(); var m = t.match(/https?:\/\/\S+/); doSearch(m ? m[0] : t); }, fb); } catch (e) { fb(); }
  };
  window.onShared = function (text) { var m = String(text).match(/https?:\/\/\S+/); doSearch(m ? m[0] : String(text).slice(0, 200)); };

  /* filters sheet */
  function openSheet(id) { $('#shade').classList.add('show'); $('#' + id).classList.add('show'); }
  function closeSheets() { $('#shade').classList.remove('show'); $$('.sheet').forEach(function (s) { s.classList.remove('show'); }); }
  $('#shade').onclick = closeSheets;
  $$('[data-close]').forEach(function (b) { b.onclick = closeSheets; });
  $('#genreList').innerHTML = Sources.GENRES.map(function (g) { return '<option value="' + esc(g) + '">'; }).join('');
  function syncFilters() {
    $$('#filters .seg').forEach(function (s) { var k = s.getAttribute('data-f'); $$('button', s).forEach(function (b) { b.classList.toggle('on', String(F[k]) === b.getAttribute('data-v')); }); });
    $('#fGenre').value = F.genre; $('#fBpmMin').value = F.bpmMin; $('#fBpmMax').value = F.bpmMax; syncChips();
  }
  $$('#filters .seg button').forEach(function (b) { b.onclick = function () { F[b.parentNode.getAttribute('data-f')] = b.getAttribute('data-v'); syncFilters(); }; });
  $('#filtBtn').onclick = function () { syncFilters(); openSheet('filters'); };
  $('#fReset').onclick = function () { F = { dur: 'any', sort: 'relevant', genre: '', bpmMin: '', bpmMax: '', dl: '0' }; syncFilters(); };
  $('#fApply').onclick = function () {
    F.genre = $('#fGenre').value.trim(); F.bpmMin = $('#fBpmMin').value; F.bpmMax = $('#fBpmMax').value; store('filters', F); syncChips(); closeSheets();
    var q = $('#q').value.trim() || lastQ || F.genre; if (q) doSearch(q);
  };

  /* ---------- trend ---------- */
  var trG = '', trT = 'week';
  function showTrend() {
    H.innerHTML = '<div class="chips">' + ['week', 'month', 'year'].map(function (x) { return '<button class="chip' + (trT === x ? ' on' : '') + '" data-t="' + x + '">' + { week: 'Heti', month: 'Havi', year: 'Éves' }[x] + '</button>'; }).join('') + '</div>' +
      '<div class="chips">' + [''].concat(Sources.GENRES).map(function (g) { return '<button class="chip' + (trG === g ? ' on' : '') + '" data-g="' + esc(g) + '">' + esc(g || 'Minden műfaj') + '</button>'; }).join('') + '</div>' +
      '<div class="tools"><button class="btn pri" id="tPlay">▶ Lejátszás</button><button class="btn" id="tDl">⬇ Mind letöltése</button></div>';
    $('#tPlay').onclick = function () { if (listItems.length) playList(listItems, 0); };
    $('#tDl').onclick = function () { downloadAll(listItems); };
    listLoader = Sources.trending(trG, trT, {}); var ld = listLoader; listNext = null; msg('Toplista betöltése…');
    ld(null).then(function (r) { if (listLoader !== ld) return; listNext = r.next; renderList(r.items); }).catch(function (e) { msg('Hiba: ' + esc(e.message)); });
  }
  H.addEventListener('click', function (e) {
    if (view !== 'trend') return; var b = e.target.closest('.chip'); if (!b) return;
    if (b.hasAttribute('data-t')) trT = b.getAttribute('data-t'); else trG = b.getAttribute('data-g'); showTrend();
  });

  /* ---------- albums (archive.org) ---------- */
  function openAlbum(t) {
    var back = { items: listItems, next: listNext, loader: listLoader, head: H.innerHTML, top: M.scrollTop };
    listLoader = null; listNext = null; msg('📂 ' + esc(t.title) + ' megnyitása…');
    Sources.album(t.ident).then(function (r) {
      albumBack = back; M.scrollTop = 0;
      H.innerHTML = '<div class="back">‹ Vissza</div><div class="vtitle"><b>📂 ' + esc(r.title) + '</b> · ' + r.items.length + ' szám</div><div class="tools"><button class="btn pri" id="aPlay">▶ Lejátszás</button><button class="btn" id="aDl">⬇ Album letöltése</button></div>';
      $('.back', H).onclick = closeAlbum;
      $('#aPlay').onclick = function () { playList(listItems, 0); };
      $('#aDl').onclick = function () { downloadAll(listItems); };
      renderList(r.items);
    }).catch(function (e) { albumBack = back; msg('Hiba: ' + esc(e.message)); });
  }
  function closeAlbum() {
    var b = albumBack; if (!b) return; albumBack = null;
    H.innerHTML = b.head; listLoader = b.loader; listNext = b.next; renderList(b.items); M.scrollTop = b.top;
    if (view === 'trend') { $('#tPlay').onclick = function () { playList(listItems, 0); }; $('#tDl').onclick = function () { downloadAll(listItems); }; }
  }

  /* ---------- downloads ---------- */
  function download(t) {
    var r = DL.add(t, { analyze: S.ana === '1' });
    if (r === 'have') toast('Már letöltve – a 📁 Könyvtárban találod');
    else if (r === 'queued') toast('Már a letöltési sorban van');
    else if (r === 'album') openAlbum(t);
    else if (r === 'ok') toast('⬇ Letöltés: ' + info(t).title, 1500);
    refreshRows();
  }
  function downloadAll(items) {
    var n = 0; (items || []).forEach(function (t) { if (DL.add(t, { analyze: S.ana === '1' }) === 'ok') n++; });
    toast(n ? '⬇ ' + n + ' szám a letöltési sorban' : 'Nincs új letölthető szám'); refreshRows();
  }
  var lastDone = 0;
  DL.sub(function () {
    var n = DL.busy(); $('#badge').textContent = n ? String(n) : '';
    refreshRows();
    if (view === 'queue') renderQueue();
    var done = DL.jobs().filter(function (j) { return j.state === 'done'; }).length;
    if (done !== lastDone) { lastDone = done; if (view === 'lib') showLib(true); }
  });
  function showQueue() {
    H.innerHTML = '<div class="vtitle"><b>Letöltések</b><div class="sp"></div><button class="btn" id="qClr">Befejezettek törlése</button></div>';
    $('#qClr').onclick = function () { DL.clearDone(); };
    renderQueue();
  }
  function renderQueue() {
    var js = DL.jobs();
    if (!js.length) { msg('Nincs folyamatban lévő letöltés.<br>A találatoknál a ⬇ gombbal tölthetsz le – a számok a 📁 Könyvtárba kerülnek, és internet nélkül is lejátszhatók.'); return; }
    var ST = { wait: 'Várakozik', dl: 'Letöltés', ana: 'Elemzés (BPM, hangnem)…', done: 'Kész ✓', err: 'Hiba', cancel: 'Megszakítva' };
    V.innerHTML = js.slice().reverse().map(function (j) {
      var p = j.state === 'done' ? 100 : Math.round(j.p * 100);
      return '<div class="job" data-id="' + esc(j.id) + '"><div class="tx"><div class="t1">' + esc(j.title) + '</div><div class="bar"><div style="width:' + p + '%"></div></div><div class="st' + (j.state === 'err' ? ' err' : '') + '">' +
        esc(ST[j.state]) + (j.state === 'dl' ? ' ' + p + '%' : '') + (j.err ? ': ' + esc(j.err) : '') + ' · ' + esc(j.artist) + '</div></div>' +
        (j.state === 'err' || j.state === 'cancel' ? '<button class="ic" data-j="retry">↻</button>' : j.state === 'done' ? '' : '<button class="ic" data-j="cancel">✕</button>') + '</div>';
    }).join('');
  }
  V.addEventListener('click', function (e) {
    var b = e.target.closest('[data-j]'); if (!b) return; var id = b.closest('.job').getAttribute('data-id');
    if (b.getAttribute('data-j') === 'retry') DL.retry(id); else DL.cancel(id);
  });

  /* ---------- library (offline) ---------- */
  var libSort = 'new', libQ = '';
  function libItems() {
    var q = libQ.toLowerCase(), list = Offline.list().filter(function (r) { return !q || (r.title + ' ' + r.artist + ' ' + (r.genre || '')).toLowerCase().indexOf(q) >= 0; });
    var by = { new: function (a, b) { return b.ts - a.ts; }, title: function (a, b) { return a.title.localeCompare(b.title); }, artist: function (a, b) { return (a.artist || '').localeCompare(b.artist || ''); }, bpm: function (a, b) { return ((a.an && a.an.bpm) || 999) - ((b.an && b.an.bpm) || 999); } };
    return list.sort(by[libSort]).map(function (r) { return r.t; });
  }
  function showLib(keep) {
    var top = M.scrollTop;
    if (!keep || !$('#libQ')) {
      H.innerHTML = '<div class="vtitle"><b>Könyvtár</b> <span id="libInfo"></span></div>' +
        '<div class="tools"><input id="libQ" type="search" placeholder="Keresés a könyvtárban" value="' + esc(libQ) + '"><button class="btn" id="libSort"></button></div>' +
        '<div class="tools"><button class="btn pri" id="libPlay">▶ Mind</button><button class="btn" id="libShuf">🔀 Keverés</button><button class="btn" id="libExp">💾 Letölthetők mentése</button></div>';
      $('#libQ').addEventListener('input', function () { libQ = this.value; showLib(true); });
      $('#libSort').onclick = function () { var o = ['new', 'title', 'artist', 'bpm']; libSort = o[(o.indexOf(libSort) + 1) % o.length]; showLib(true); };
      $('#libPlay').onclick = function () { if (listItems.length) playList(listItems, 0); };
      $('#libShuf').onclick = function () { var a = listItems.slice(); for (var i = a.length - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } if (a.length) playList(a, 0); };
      $('#libExp').onclick = exportAll;
    }
    $('#libSort').textContent = 'Rendezés: ' + { new: 'legújabb', title: 'cím', artist: 'előadó', bpm: 'BPM' }[libSort];
    var all = Offline.list();
    $('#libInfo').textContent = ' · ' + all.length + ' szám · ' + (Offline.bytes() / 1048576).toFixed(0) + ' MB';
    listLoader = null; listNext = null;
    var items = libItems();
    if (!all.length) { listItems = []; msg('A könyvtárad még üres.<br>Keress zenét, és nyomd meg a ⬇ gombot – a számok ide kerülnek, és internet nélkül is lejátszhatók.'); return; }
    renderList(items); if (keep) M.scrollTop = top;
  }
  function exportAll() {
    var ids = Offline.list().filter(function (r) { return r.exportable; }).map(function (r) { return r.id; });
    if (!ids.length) { toast('Nincs olyan szám, amelynek a mentését a szerző engedélyezi'); return; }
    var i = 0, ok = 0; toast('💾 Mentés: ' + ids.length + ' fájl…');
    (function next() {
      if (i >= ids.length) { toast('💾 ' + ok + ' fájl mentve: Zene/Zene Kereső', 4000); return; }
      DL.exportTrack(ids[i++]).then(function () { ok++; }, function () {}).then(function () { setTimeout(next, 50); });
    })();
  }

  /* ---------- per-track menu ---------- */
  function openMenu(t, i) {
    var m = info(t), rec = Offline.rec(m.id), have = !!rec, a = anOf(t);
    var items = [
      ['▶', 'Lejátszás', 'play'],
      m.album ? ['📂', 'Album megnyitása', 'open'] : have ? null : ['⬇', 'Letöltés a könyvtárba', 'dl'],
      have ? ['💾', rec.exportable ? 'Mentés a telefonra (Zene mappa)' : 'Mentés a telefonra – a szerző nem engedi', rec.exportable ? 'exp' : 'nope'] : null,
      !m.album && !t.local ? ['✨', 'Hasonló zenék', 'rel'] : null,
      m.artist ? ['👤', 'Több ettől: ' + m.artist, 'artist'] : null,
      m.link ? ['🔗', 'Link megosztása', 'share'] : null,
      m.link ? ['🌐', 'Megnyitás: ' + (Sources.NAMES[m.src] || 'forrás'), 'web'] : null,
      have ? ['🗑', 'Törlés a könyvtárból', 'del'] : null
    ].filter(Boolean);
    var art = m.art ? 'background-image:url(\'' + esc(m.art).replace(/'/g, '%27') + '\')' : '';
    $('#menu').innerHTML = '<div class="mh"><div class="art" style="' + art + '"></div><div><div class="t1">' + esc(m.title) + '</div><div class="t2">' + esc(m.artist) +
      (m.dur ? ' · ' + fmt(m.dur) : '') + (a && a.bpm ? ' · ' + Math.round(a.bpm) + ' BPM ' + (a.camelot || '') + ' ' + (a.key || '') : '') + (m.license ? '<br>Licenc: ' + esc(m.license) : '') + '</div></div></div>' +
      items.map(function (x) { return '<button class="mi' + (x[2] === 'nope' ? ' dis' : '') + '" data-m="' + x[2] + '"><i>' + x[0] + '</i>' + esc(x[1]) + '</button>'; }).join('');
    $$('#menu .mi').forEach(function (b) {
      b.onclick = function () {
        var k = b.getAttribute('data-m'); closeSheets();
        if (k === 'play') { if (m.album) openAlbum(t); else playList(listItems, i); }
        else if (k === 'open') openAlbum(t);
        else if (k === 'dl') download(t);
        else if (k === 'exp') DL.exportTrack(m.id).then(function (w) { toast('💾 Mentve: ' + w, 4000); }, function (e) { toast(e.message, 4000); });
        else if (k === 'nope') toast('Ezt a számot a szerző nem tette letölthetővé – a 📁 Könyvtárban offline lejátszható', 4000);
        else if (k === 'rel') { setNavSearch(); H.innerHTML = ''; startList(Sources.related(t, a), '<b>✨ Hasonló:</b> ' + esc(m.title)); }
        else if (k === 'artist') doSearch(m.artist);
        else if (k === 'share') { if (window.AndroidBridge && AndroidBridge.share) AndroidBridge.share(m.title + ' – ' + m.artist + ' ' + m.link); else if (navigator.share) navigator.share({ title: m.title, url: m.link }).catch(function () {}); }
        else if (k === 'web') window.location.href = m.link;
        else if (k === 'del') Offline.del(m.id).then(function () { toast('Törölve'); if (view === 'lib') showLib(true); else refreshRows(); });
      };
    });
    openSheet('menu');
  }
  function setNavSearch() { view = 'search'; albumBack = null; $$('#nav button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-v') === 'search'); }); M.scrollTop = 0; }

  /* ---------- player ---------- */
  var A = $('#audio'), queue = [], qi = -1, cur = null, blobUrl = null, playTok = 0;
  function setPlayIcon() { $('#pPlay').textContent = A.paused ? '▶' : '⏸'; }
  function playList(list, i) { queue = list.filter(function (t) { return !info(t).album; }); var t = list[i]; qi = queue.indexOf(t); if (qi < 0) qi = 0; playCur(); }
  function playCur() {
    var t = queue[qi]; if (!t) return;
    var m = info(t), tok = ++playTok; cur = m; $('#player').classList.add('active');
    $('#pTitle').textContent = m.title; $('#pSub').textContent = 'Betöltés… · ' + m.artist;
    if (m.art) $('#pArt').src = m.artBig || m.art; else $('#pArt').removeAttribute('src');
    refreshRows(); mediaMeta(m);
    try { A.pause(); } catch (e) {}
    if (blobUrl) { URL.revokeObjectURL(blobUrl); blobUrl = null; }
    var p;
    if (Offline.has(m.id)) p = Offline.getData(m.id).then(function (ab) { return (blobUrl = URL.createObjectURL(new Blob([ab], { type: Offline.rec(m.id).mime || 'audio/mpeg' }))); });
    else p = Sources.previewUrl(t);
    p.then(function (u) {
      if (tok !== playTok) return;
      if (!u) throw new Error('no stream');
      return tryPlay(u, tok);
    }).catch(function () { if (tok === playTok) fullDownloadPlay(t, tok); });
  }
  function tryPlay(u, tok) {
    A.src = u;
    return A.play().then(function () { if (tok === playTok) { $('#pSub').textContent = cur.artist + (Offline.has(cur.id) ? ' · offline' : ''); setPlayIcon(); } });
  }
  /* streams the browser can't play directly (e.g. HLS) are downloaded first, then played from memory */
  function fullDownloadPlay(t, tok) {
    $('#pSub').textContent = 'Betöltés…';
    Sources.download(t, function (f) { if (tok === playTok) $('#pSub').textContent = 'Betöltés ' + Math.round(f * 100) + '%'; }).then(function (r) {
      if (tok !== playTok) return;
      if (r.snip) toast('Csak 30 mp-es előnézet érhető el (SoundCloud Go+ szám)', 3500);
      blobUrl = URL.createObjectURL(new Blob([r.data], { type: Sources.sniff(r.data) || 'audio/mpeg' }));
      return tryPlay(blobUrl, tok);
    }).catch(function (e) {
      if (tok !== playTok) return;
      $('#pSub').textContent = 'Nem játszható le'; toast('Lejátszási hiba: ' + (e && e.message ? e.message : 'ismeretlen'), 3500); setPlayIcon();
    });
  }
  A.addEventListener('ended', function () { next(1); });
  A.addEventListener('play', setPlayIcon); A.addEventListener('pause', setPlayIcon);
  A.addEventListener('error', function () { if (cur && !A.paused) return; });
  A.addEventListener('timeupdate', function () {
    if (!A.duration || !isFinite(A.duration)) return;
    var p = A.currentTime / A.duration; if (!seeking) $('#pSeek').value = Math.round(p * 1000);
    $('#pSeek').style.setProperty('--p', (p * 100).toFixed(2) + '%');
    if (cur && !/Betöltés/.test($('#pSub').textContent)) $('#pSub').textContent = fmt(A.currentTime) + ' / ' + fmt(A.duration) + ' · ' + cur.artist;
  });
  var seeking = false;
  $('#pSeek').addEventListener('input', function () { seeking = true; $('#pSeek').style.setProperty('--p', (this.value / 10) + '%'); });
  $('#pSeek').addEventListener('change', function () { seeking = false; if (A.duration && isFinite(A.duration)) A.currentTime = this.value / 1000 * A.duration; });
  function next(d) { if (!queue.length) return; if (d < 0 && A.currentTime > 4) { A.currentTime = 0; return; } qi += d; if (qi >= queue.length) { qi = queue.length - 1; A.pause(); return; } if (qi < 0) qi = 0; playCur(); }
  $('#pPlay').onclick = function () { if (!cur) { if (listItems.length) playList(listItems, 0); return; } if (A.paused) A.play().catch(function () { playCur(); }); else A.pause(); };
  $('#pNext').onclick = function () { next(1); };
  $('#pPrev').onclick = function () { next(-1); };
  function mediaMeta(m) {
    if (!('mediaSession' in navigator) || !window.MediaMetadata) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: m.title, artist: m.artist, artwork: m.artBig || m.art ? [{ src: m.artBig || m.art, sizes: '500x500' }] : [] });
      navigator.mediaSession.setActionHandler('nexttrack', function () { next(1); });
      navigator.mediaSession.setActionHandler('previoustrack', function () { next(-1); });
      navigator.mediaSession.setActionHandler('play', function () { A.play(); });
      navigator.mediaSession.setActionHandler('pause', function () { A.pause(); });
    } catch (e) {}
  }

  /* ---------- settings ---------- */
  function seg(k, opts) { return '<div class="seg" data-s="' + k + '">' + opts.map(function (o) { return '<button data-v="' + o[0] + '"' + (String(S[k]) === o[0] ? ' class="on"' : '') + '>' + o[1] + '</button>'; }).join('') + '</div>'; }
  function showSettings() {
    V.innerHTML = '<div class="set">' +
      '<h4>Kapcsolat</h4><div class="sr"><div class="l">Natív hálózat: ' + (NET.proxied ? '<span style="color:var(--acc)">bekapcsolva</span>' : 'böngésző mód') + '<small>Minden forrás elérhetőségét ellenőrzi</small></div><button class="btn pri" id="netTest">🔌 Kapcsolat teszt</button><div id="netRes"></div></div>' +
      '<h4>Letöltés</h4>' +
      '<div class="sr"><div class="l">Párhuzamos letöltések</div>' + seg('dlPar', [['1', '1'], ['2', '2'], ['3', '3'], ['4', '4']]) + '</div>' +
      '<div class="sr"><div class="l">BPM és hangnem elemzése<small>Letöltés után kiszámolja a tempót és a hangnemet (DJ-knek)</small></div>' + seg('ana', [['0', 'Ki'], ['1', 'Be']]) + '</div>' +
      '<div class="sr"><div class="l">BPM a fájlnévben<small>pl. „Előadó - Cím [124 8A].mp3”</small></div>' + seg('expBpm', [['0', 'Ki'], ['1', 'Be']]) + '</div>' +
      '<h4>Források</h4>' +
      '<div class="sr"><div class="l">Jamendo client ID<small>Ingyenes: devportal.jamendo.com → My Applications</small></div><input id="jaKey" placeholder="client_id" value="' + esc(store('jamendoId') || '') + '"><button class="btn" id="jaSave">Mentés</button></div>' +
      '<h4>Tárhely</h4><div class="sr"><div class="l" id="stor">…</div><button class="btn danger" id="offClear">Könyvtár törlése</button></div>' +
      '<div class="sr"><div class="l">Keresési előzmények</div><button class="btn" id="histClr">Törlés</button></div>' +
      '<h4>Névjegy</h4><p class="note">Zene Kereső 1.0 · SoundCloud, Audius, Openverse (Creative Commons), Archive.org és Jamendo egy helyen.<br>' +
      'A letöltött számok az appon belül, a 📁 Könyvtárban internet nélkül is lejátszhatók. Fájlként (Zene/Zene Kereső mappába, ID3 címkékkel és borítóval) azok menthetők, amelyek letöltését a szerző engedélyezi: Openverse és Archive.org zenék, Jamendo, Audius és SoundCloud „letölthető” számok, saját linkek.</p></div>';
    $$('.set .seg button').forEach(function (b) { b.onclick = function () { var k = b.parentNode.getAttribute('data-s'); S[k] = b.getAttribute('data-v'); saveS(); $$('button', b.parentNode).forEach(function (x) { x.classList.toggle('on', x === b); }); }; });
    $('#netTest').onclick = function () {
      var out = $('#netRes'); out.innerHTML = '<div>Tesztelés…</div>';
      Sources.diag().then(function (rs) { out.innerHTML = rs.map(function (r) { return '<div class="' + (r.ok ? 'ok' : 'bad') + '">' + (r.ok ? '✓ ' : '✗ ') + esc(r.name) + ' – ' + (r.ok ? r.ms + ' ms' : esc(r.err)) + '</div>'; }).join(''); });
    };
    $('#jaSave').onclick = function () { var v = $('#jaKey').value.trim(); store('jamendoId', v); if (!v) srcOn.ja = false; else srcOn.ja = true; store('srcOn', srcOn); syncChips(); toast(v ? 'Jamendo bekapcsolva' : 'Jamendo kikapcsolva'); };
    $('#histClr').onclick = function () { hist = []; store('qHist', hist); toast('Előzmények törölve'); };
    var clr = $('#offClear');
    clr.onclick = function () {
      if (!clr.classList.contains('sure')) { clr.classList.add('sure'); clr.textContent = 'Biztos? Koppints újra'; setTimeout(function () { clr.classList.remove('sure'); clr.textContent = 'Könyvtár törlése'; }, 3000); return; }
      Promise.all(Offline.list().map(function (r) { return Offline.del(r.id); })).then(function () { toast('Könyvtár törölve'); showSettings(); });
    };
    Offline.estimate().then(function (e) { var el = $('#stor'); if (el) el.innerHTML = Offline.list().length + ' szám · ' + (Offline.bytes() / 1048576).toFixed(0) + ' MB' + (e && e.quota ? '<small>Szabad hely az appnak: ~' + ((e.quota - (e.usage || 0)) / 1073741824).toFixed(1) + ' GB</small>' : ''); });
  }

  /* ---------- back button ---------- */
  window.onAndroidBack = function () {
    if ($('.sheet.show')) { closeSheets(); return true; }
    if (sugg.style.display === 'block') { hideSugg(); return true; }
    if (albumBack) { closeAlbum(); return true; }
    if (view !== 'search') { setView('search'); return true; }
    return false;
  };
  document.addEventListener('keydown', function (e) { if (e.keyCode === 27) window.onAndroidBack(); });

  /* ---------- init ---------- */
  syncChips();
  Offline.ready.then(function () { setView('search'); });
  SC.ensureCid().catch(function () {});
})();
