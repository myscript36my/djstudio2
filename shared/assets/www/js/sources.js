/* Multi-source music search: SoundCloud + Audius + Internet Archive + Jamendo (+ direct links).
 * Every non-SoundCloud track is normalised to:
 *   { src, id, title, artist, art, artBig, dur (s), genre, bpm, key, camelot, url, exportable, link }
 * SoundCloud tracks stay raw API objects (no `src`) so the existing SC code keeps working. */
var Sources = (function () {
  var APP = 'DJStudio';
  var NAMES = { sc: 'SoundCloud', au: 'Audius', ov: 'Openverse', ia: 'Archive.org', ja: 'Jamendo', url: 'Link', off: 'Offline' };

  function getJSON(u) { return NET.fetch(u).then(function (r) { if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; } return r.json(); }); }
  function enc(s) { return encodeURIComponent(s); }

  /* ---------- key helpers ---------- */
  var PC = { C: 0, 'C#': 1, DB: 1, D: 2, 'D#': 3, EB: 3, E: 4, F: 5, 'F#': 6, GB: 6, G: 7, 'G#': 8, AB: 8, A: 9, 'A#': 10, BB: 10, B: 11 };
  var KN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  /* "A minor", "F# major", "Am", "Ebm", "8A" -> { key, camelot } */
  function parseKey(s) {
    if (!s) return null; s = String(s).trim();
    var c = s.match(/^(\d{1,2})\s*([AB])$/i); if (c) return { key: '', camelot: +c[1] + c[2].toUpperCase() };
    var m = s.match(/^([A-Ga-g])\s*(#|♯|b|♭|-?sharp|-?flat)?\s*(.*)$/); if (!m) return null;
    var acc = (m[2] || '').toLowerCase(), name = m[1].toUpperCase() + (/#|♯|sharp/.test(acc) ? '#' : /b|♭|flat/.test(acc) ? 'B' : '');
    var pc = PC[name]; if (pc == null) return null;
    var minor = /^(m\b|m$|min|minor|moll)/i.test(m[3].trim());
    var rel = minor ? (pc + 3) % 12 : pc, n = ((rel * 7) % 12 + 7) % 12 + 1;
    return { key: KN[pc] + (minor ? 'm' : ''), camelot: n + (minor ? 'A' : 'B') };
  }

  /* ---------- generic info ---------- */
  function idOf(t) {
    if (t.local) return t.id;
    if (!t.src) return 'sc' + t.id;
    if (t.src === 'au') return 'au' + t.id;
    if (t.src === 'ja') return 'ja' + t.id;
    return t.src + ':' + t.id;
  }
  function info(t) {
    if (t.local) return { id: t.id, title: t.title, artist: 'Saját zene', dur: 0, src: 'local' };
    if (!t.src) return { id: 'sc' + t.id, title: t.title, artist: t.user ? t.user.username : '', dur: (t.full_duration || t.duration || 0) / 1000, art: t.artwork_url ? t.artwork_url.replace('-large', '-t67x67') : '', artBig: t.artwork_url ? t.artwork_url.replace('-large', '-t500x500') : '', genre: t.genre, src: 'sc', exportable: !!t.downloadable, link: t.permalink_url };
    return { id: idOf(t), title: t.title, artist: t.artist || '', dur: t.dur || 0, art: t.art, artBig: t.artBig || t.art, genre: t.genre, src: t.src, exportable: !!t.exportable, link: t.link, license: t.license || '', album: !!t.album, bpm: t.bpm, key: t.key, camelot: t.camelot };
  }
  /* small copy of a track that is safe to keep in localStorage / IndexedDB */
  function slim(t) {
    if (!t.src) return { id: t.id, title: t.title, artwork_url: t.artwork_url, user: t.user ? { username: t.user.username } : null, full_duration: t.full_duration || t.duration, genre: t.genre, downloadable: t.downloadable, permalink_url: t.permalink_url };
    var o = {}; for (var k in t) if (typeof t[k] !== 'object' && typeof t[k] !== 'function') o[k] = t[k]; return o;
  }

  /* ---------- fetch with progress ---------- */
  function fetchProgress(u, onP) {
    return NET.fetch(u).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      var total = +r.headers.get('content-length') || 0, mime = (r.headers.get('content-type') || '').split(';')[0];
      if (!r.body || !r.body.getReader || !total) return r.arrayBuffer().then(function (ab) { if (onP) onP(1); return { data: ab, mime: mime }; });
      var rd = r.body.getReader(), parts = [], got = 0;
      return (function pump() {
        return rd.read().then(function (x) {
          if (x.done) { var out = new Uint8Array(got), o = 0; parts.forEach(function (p) { out.set(p, o); o += p.length; }); return { data: out.buffer, mime: mime }; }
          parts.push(x.value); got += x.value.length; if (onP) onP(Math.min(1, got / total)); return pump();
        });
      })();
    });
  }

  /* ---------- Audius (decentralised, free, no key) ---------- */
  var auHost = null, AU_FALLBACK = 'https://api.audius.co';
  function audiusHost() {
    if (auHost) return Promise.resolve(auHost);
    return getJSON('https://api.audius.co').then(function (d) {
      var l = (d && d.data) || []; if (!l.length) throw new Error('no hosts');
      auHost = l[Math.floor(Math.random() * l.length)]; return auHost;
    }).catch(function () { auHost = AU_FALLBACK; return auHost; });
  }
  function auUrl(path) { return audiusHost().then(function (h) { return h + '/v1' + path + (path.indexOf('?') < 0 ? '?' : '&') + 'app_name=' + APP; }); }
  function au(path) {
    return auUrl(path).then(getJSON).catch(function (e) {
      if (auHost === AU_FALLBACK) throw e;
      auHost = AU_FALLBACK; return auUrl(path).then(getJSON);
    });
  }
  function auTrack(x) {
    if (!x || !x.id) return null;
    var k = parseKey(x.musical_key || x.key), aw = x.artwork || {};
    return {
      src: 'au', id: x.id, title: x.title, artist: x.user ? x.user.name : '', dur: x.duration || 0, genre: x.genre || '',
      art: aw['150x150'] || aw['480x480'] || '', artBig: aw['1000x1000'] || aw['480x480'] || '',
      bpm: x.bpm ? Math.round(x.bpm * 10) / 10 : null, key: k ? k.key : '', camelot: k ? k.camelot : '',
      plays: x.play_count || 0, exportable: !!(x.is_downloadable || (x.download && x.download.is_downloadable)),
      link: x.permalink ? 'https://audius.co' + x.permalink : ''
    };
  }
  function auList(d) { return ((d && d.data) || []).map(auTrack).filter(function (t) { return t && t.title; }); }

  /* ---------- Internet Archive (free / CC / public domain) ---------- */
  var IA_FMT = ['VBR MP3', '320Kbps MP3', '256Kbps MP3', '192Kbps MP3', '160Kbps MP3', '128Kbps MP3', 'MP3', '96Kbps MP3', '64Kbps MP3', 'Ogg Vorbis', 'Flac', '24bit Flac', 'WAVE'];
  function iaAlbum(doc) {
    return { src: 'ia', album: true, id: doc.identifier, ident: doc.identifier, title: [].concat(doc.title || doc.identifier)[0], artist: [].concat(doc.creator || '')[0] || 'Archive.org',
      art: 'https://archive.org/services/img/' + doc.identifier, dur: 0, plays: doc.downloads || 0, exportable: true, link: 'https://archive.org/details/' + doc.identifier };
  }
  function parseLen(l) { if (!l) return 0; if (String(l).indexOf(':') >= 0) return String(l).split(':').reduce(function (a, b) { return a * 60 + (+b || 0); }, 0); return +l || 0; }
  function iaTracks(ident) {
    return getJSON('https://archive.org/metadata/' + enc(ident)).then(function (d) {
      var files = d.files || [], md = d.metadata || {}, fmt = null;
      for (var i = 0; i < IA_FMT.length && !fmt; i++) if (files.some(function (f) { return f.format === IA_FMT[i]; })) fmt = IA_FMT[i];
      if (!fmt) throw new Error('Ebben az elemben nincs lejátszható hangfájl');
      var list = files.filter(function (f) { return f.format === fmt; });
      list.sort(function (a, b) { return (parseInt(a.track, 10) || 0) - (parseInt(b.track, 10) || 0) || (a.name < b.name ? -1 : 1); });
      var album = [].concat(md.title || ident)[0], artist = [].concat(md.creator || '')[0];
      return {
        title: album,
        items: list.map(function (f) {
          return { src: 'ia', id: ident + '/' + f.name, ident: ident, title: f.title || f.name.replace(/^.*\//, '').replace(/\.[^.]+$/, ''), artist: f.creator || f.artist || artist || album,
            art: 'https://archive.org/services/img/' + ident, dur: parseLen(f.length), genre: [].concat(md.subject || '')[0] || '',
            url: 'https://archive.org/download/' + enc(ident) + '/' + f.name.split('/').map(enc).join('/'), exportable: true, link: 'https://archive.org/details/' + ident };
        })
      };
    });
  }

  /* ---------- Jamendo (Creative Commons, needs a free client_id) ---------- */
  function jaKey() { return (store('jamendoId') || '').trim(); }
  function jaTrack(x) {
    var g = x.musicinfo && x.musicinfo.tags && x.musicinfo.tags.genres;
    return { src: 'ja', id: x.id, title: x.name, artist: x.artist_name, art: x.album_image || x.image, artBig: (x.image || '').replace(/width=\d+/, 'width=500'), dur: x.duration || 0, genre: g && g[0] || '',
      url: x.audio, dl: x.audiodownload, exportable: !!x.audiodownload_allowed, link: x.shareurl || '' };
  }

  /* ---------- Openverse (Creative Commons music from Jamendo, Freesound, ccMixter, Wikimedia… – no key) ---------- */
  function ovTrack(x) {
    if (!x || !x.url) return null;
    var lic = (x.license || '').toLowerCase();
    return { src: 'ov', id: x.id, title: x.title || 'Névtelen', artist: x.creator || x.source || '', art: x.thumbnail || (x.audio_set && x.audio_set.thumbnail) || '',
      dur: (x.duration || 0) / 1000, genre: (x.genres || [])[0] || '', url: x.url, exportable: true,
      license: lic === 'cc0' || lic === 'pdm' ? lic.toUpperCase() : 'CC ' + lic.toUpperCase() + (x.license_version ? ' ' + x.license_version : ''), link: x.foreign_landing_url || '' };
  }

  /* ---------- per-source paged search ---------- */
  var DUR = { any: [0, 1e9], short: [0, 120], track: [120, 600], long: [600, 1e9] };
  function scSearchPath(q, o) {
    var p = '/search/tracks?q=' + enc(q || '*') + '&limit=30';
    if (o.genre) p += '&filter.genre_or_tag=' + enc(o.genre);
    if (o.dur === 'short') p += '&filter.duration=short'; else if (o.dur === 'track') p += '&filter.duration=medium'; else if (o.dur === 'long') p += '&filter.duration=long';
    if (o.downloadable) p += '&filter.downloadable=true';
    return p;
  }
  var SEARCH = {
    sc: function (q, st, o) {
      return SC.api(st.sc || scSearchPath(q, o)).then(function (d) { st.sc = d.next_href || null; return { items: d.collection || [], more: !!st.sc }; });
    },
    au: function (q, st, o) {
      var off = st.au || 0, p = '/tracks/search?query=' + enc(q) + '&limit=30&offset=' + off;
      if (o.genre) p += '&genre=' + enc(o.genre);
      if (o.sort && o.sort !== 'relevant') p += '&sort_method=' + o.sort;
      if (o.downloadable) p += '&only_downloadable=true';
      if (o.bpmMin) p += '&bpm_min=' + o.bpmMin; if (o.bpmMax) p += '&bpm_max=' + o.bpmMax;
      return au(p).then(function (d) { var it = auList(d); st.au = off + 30; return { items: it, more: it.length >= 20 }; });
    },
    ov: function (q, st, o) {
      var pg = st.ov || 1, u = 'https://api.openverse.org/v1/audio/?q=' + enc(q + (o.genre ? ' ' + o.genre : '')) + '&page_size=20&page=' + pg + '&category=music';
      if (o.dur === 'short') u += '&length=short'; else if (o.dur === 'track') u += '&length=medium'; else if (o.dur === 'long') u += '&length=long';
      return getJSON(u).then(function (d) { var it = (d.results || []).map(ovTrack).filter(Boolean); st.ov = pg + 1; return { items: it, more: pg < (d.page_count || 1) && pg < 12 }; });
    },
    ia: function (q, st, o) {
      var pg = st.ia || 1, qq = '(' + q + ')' + (o.genre ? ' AND subject:(' + o.genre + ')' : '') + ' AND mediatype:(audio)';
      var u = 'https://archive.org/advancedsearch.php?q=' + enc(qq) + '&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=downloads&rows=25&page=' + pg + '&output=json&sort[]=' + enc(o.sort === 'recent' ? 'publicdate desc' : 'downloads desc');
      return getJSON(u).then(function (d) { var docs = (d.response && d.response.docs) || []; st.ia = pg + 1; return { items: docs.map(iaAlbum), more: docs.length >= 25 }; });
    },
    ja: function (q, st, o) {
      var k = jaKey(); if (!k) return Promise.resolve({ items: [], more: false });
      var off = st.ja || 0, u = 'https://api.jamendo.com/v3.0/tracks/?client_id=' + enc(k) + '&format=json&limit=30&offset=' + off + '&search=' + enc(q) + '&include=musicinfo&audioformat=mp32&imagesize=100';
      if (o.genre) u += '&tags=' + enc(o.genre.toLowerCase());
      if (o.sort === 'popular') u += '&order=popularity_total'; else if (o.sort === 'recent') u += '&order=releasedate_desc';
      if (o.downloadable) u += '&audiodlformat=mp32';
      return getJSON(u).then(function (d) { var it = (d.results || []).map(jaTrack); st.ja = off + 30; return { items: it, more: it.length >= 30 }; });
    }
  };

  /* interleave results of several sources into one paged list (UI lister contract: fn(next) -> {items, next}) */
  function combined(fetchers, o) {
    o = o || {};
    return function (st) {
      st = st || { seen: {}, done: {}, round: 0 };
      var tries = 0;
      function once() {
        var keys = Object.keys(fetchers).filter(function (k) { return !st.done[k]; });
        if (!keys.length) return Promise.resolve({ items: [], next: null });
        var errs = [];
        return Promise.all(keys.map(function (k) {
          return fetchers[k](st).then(function (r) { if (!r.more || !r.items.length) st.done[k] = true; return r.items; })
            .catch(function (e) { st.done[k] = true; errs.push(NAMES[k] + ': ' + e.message); return []; });
        })).then(function (lists) {
          var out = [], max = Math.max.apply(null, lists.map(function (l) { return l.length; }).concat(0));
          for (var i = 0; i < max; i++) lists.forEach(function (l) { if (l[i]) out.push(l[i]); });
          out = out.filter(function (t) { var id = idOf(t); if (st.seen[id]) return false; st.seen[id] = 1; return pass(t, o); });
          if (!out.length && errs.length === keys.length && !st.round) throw new Error(errs.join(' · '));
          st.round++;
          var more = Object.keys(fetchers).some(function (k) { return !st.done[k]; });
          if (!out.length && more && ++tries < 3) return once();
          return { items: out, next: more ? st : null, errs: errs };
        });
      }
      return once();
    };
  }
  function pass(t, o) {
    var m = info(t);
    if (o.dur && o.dur !== 'any' && m.dur && !m.album) { var r = DUR[o.dur]; if (m.dur < r[0] || m.dur > r[1]) return false; }
    if (o.downloadable && !m.exportable) return false;
    if ((o.bpmMin || o.bpmMax) && m.bpm) { var b = m.bpm; if (o.bpmMin && b < o.bpmMin && b * 2 < o.bpmMin) return false; if (o.bpmMax && b > o.bpmMax && b / 2 > o.bpmMax) return false; }
    return true;
  }

  function search(q, o) {
    var f = {};
    (o.sources || ['sc', 'au']).forEach(function (s) { if (SEARCH[s] && (s !== 'ja' || jaKey())) f[s] = function (st) { return SEARCH[s](q, st, o); }; });
    return combined(f, o);
  }

  /* trending / charts per genre */
  var SC_CHART = { Electronic: 'electronic', House: 'house', Techno: 'techno', 'Deep House': 'deephouse', 'Drum & Bass': 'drumbass', Dubstep: 'dubstep', Trance: 'trance', 'Hip-Hop/Rap': 'hiphoprap', Pop: 'pop', 'Dance & EDM': 'danceedm', Disco: 'disco', 'R&B/Soul': 'rbsoul', Latin: 'latin', Reggaeton: 'reggaeton' };
  var GENRES = ['Electronic', 'House', 'Tech House', 'Deep House', 'Techno', 'Trance', 'Drum & Bass', 'Dubstep', 'Trap', 'Disco', 'Hip-Hop/Rap', 'Pop', 'Latin', 'Lo-Fi', 'Downtempo', 'Progressive House', 'Future House', 'Hardstyle', 'Jersey Club', 'Moombahton'];
  function trending(genre, time, o) {
    var f = {};
    f.au = function (st) {
      var off = st.au || 0;
      return au('/tracks/trending?time=' + (time || 'week') + '&limit=40&offset=' + off + (genre ? '&genre=' + enc(genre) : '')).then(function (d) { var it = auList(d); st.au = off + 40; return { items: it, more: it.length >= 30 && off < 160 }; });
    };
    var scg = SC_CHART[genre] || (genre ? null : 'all-music');
    if (scg) f.sc = function (st) {
      return SC.api(st.sc || '/charts?kind=' + (time === 'month' ? 'top' : 'trending') + '&genre=' + enc('soundcloud:genres:' + scg) + '&limit=40').then(function (d) {
        st.sc = d.next_href || null; return { items: (d.collection || []).map(function (x) { return x.track; }).filter(Boolean), more: !!st.sc };
      });
    };
    return combined(f, o);
  }

  /* tracks that suit a loaded track: SoundCloud "related" + Audius tracks in the same BPM window */
  function related(t, an) {
    var f = {}, m = info(t);
    if (!t.src && !t.local) f.sc = function (st) { return SC.api(st.sc || '/tracks/' + t.id + '/related?limit=40').then(function (d) { st.sc = d.next_href || null; return { items: d.collection || [], more: !!st.sc }; }); };
    if (t.src === 'au') f.au0 = function () { return au('/tracks/' + t.id + '/related?limit=40').catch(function () { return au('/tracks/trending?genre=' + enc(t.genre || 'Electronic')); }).then(function (d) { return { items: auList(d), more: false }; }); };
    var q = (m.genre && m.genre.length < 30 ? m.genre : '') || m.artist || m.title;
    if (an && an.bpm && q) f.au = function (st) {
      var off = st.au || 0, lo = Math.floor(an.bpm - 4), hi = Math.ceil(an.bpm + 4);
      return au('/tracks/search?query=' + enc(q) + '&bpm_min=' + lo + '&bpm_max=' + hi + '&limit=40&offset=' + off).then(function (d) { st.au = off + 40; var it = auList(d); return { items: it, more: it.length >= 30 && off < 120 }; });
    };
    return combined(f, {});
  }

  /* connection test for every source: Promise<[{name, ok, ms, err}]> */
  function diag() {
    function t(name, fn) {
      var t0 = Date.now();
      return fn().then(function (n) { return { name: name, ok: true, ms: Date.now() - t0, n: n }; }, function (e) { return { name: name, ok: false, ms: Date.now() - t0, err: e && e.message ? e.message : String(e) }; });
    }
    var tests = [
      t('SoundCloud', function () { return SC.ensureCid(true).then(function () { return SC.api('/search/tracks?q=house&limit=1'); }).then(function (d) { return (d.collection || []).length; }); }),
      t('Audius', function () { auHost = null; return au('/tracks/search?query=house&limit=1').then(function (d) { return auList(d).length; }); }),
      t('Openverse', function () { return getJSON('https://api.openverse.org/v1/audio/?q=house&page_size=1').then(function (d) { return (d.results || []).length; }); }),
      t('Archive.org', function () { return getJSON('https://archive.org/advancedsearch.php?q=house+AND+mediatype%3Aaudio&fl[]=identifier&rows=1&output=json').then(function (d) { return d.response.docs.length; }); })
    ];
    if (jaKey()) tests.push(t('Jamendo', function () { return getJSON('https://api.jamendo.com/v3.0/tracks/?client_id=' + enc(jaKey()) + '&format=json&limit=1').then(function (d) { if (d.headers && d.headers.status === 'failed') throw new Error(d.headers.error_message); return (d.results || []).length; }); }));
    return Promise.all(tests);
  }

  /* SoundCloud search suggestions */
  function suggest(q) {
    if (!q || q.length < 2) return Promise.resolve([]);
    return SC.api('/search/queries?q=' + enc(q) + '&limit=8').then(function (d) { return (d.collection || []).map(function (x) { return x.output || x.query; }).filter(Boolean); }).catch(function () { return []; });
  }

  /* ---------- paste a link ---------- */
  function isLink(s) { return /^(https?:\/\/|www\.|(m\.|on\.)?soundcloud\.com\/|audius\.co\/|archive\.org\/)/i.test(s.trim()); }
  function scFull(ids) {
    var chunks = []; for (var i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
    return Promise.all(chunks.map(function (c) { return SC.api('/tracks?ids=' + c.join(',')); })).then(function (rs) {
      var by = {}; rs.forEach(function (r) { (r || []).forEach(function (x) { by[x.id] = x; }); });
      return ids.map(function (id) { return by[id]; }).filter(Boolean);
    });
  }
  function scResolve(u) {
    return SC.api('/resolve?url=' + enc(u)).then(function (o) {
      if (o.kind === 'track') return { title: o.title, items: [o] };
      if (o.kind === 'playlist' || o.kind === 'system-playlist') {
        var tr = o.tracks || [], full = tr.filter(function (x) { return x.title; }), need = tr.filter(function (x) { return !x.title; }).map(function (x) { return x.id; });
        return (need.length ? scFull(tr.map(function (x) { return x.id; })) : Promise.resolve(full)).then(function (items) { return { title: '▤ ' + o.title, items: items }; });
      }
      if (o.kind === 'user') return { title: '👤 ' + o.username, lister: SC.lister('/users/' + o.id + '/tracks?limit=50') };
      throw new Error('Ismeretlen SoundCloud link');
    });
  }
  function resolve(raw) {
    var u = raw.trim(); if (!/^https?:/i.test(u)) u = 'https://' + u;
    if (/on\.soundcloud\.com|soundcloud\.app\.goo\.gl/i.test(u)) {
      return NET.fetch(u).then(function (r) {
        if (r.url && !/on\.soundcloud\.com|goo\.gl/.test(r.url)) return r.url;
        return r.text().then(function (h) { var m = h.match(/https:\/\/soundcloud\.com\/[\w-]+(\/[\w-]+)*(\/sets\/[\w-]+)?/); if (!m) throw new Error('A rövid link nem oldható fel'); return m[0]; });
      }).then(function (full) { return scResolve(full.split('?')[0]); });
    }
    if (/soundcloud\.com/i.test(u)) return scResolve(u.replace('://m.', '://').split('?')[0]);
    if (/audius\.co/i.test(u)) {
      return au('/resolve?url=' + enc(u.split('?')[0])).then(function (d) {
        var x = d.data || d;
        if (x.playlist_name) return au('/playlists/' + x.id + '/tracks').then(function (p) { return { title: '▤ ' + x.playlist_name, items: auList(p) }; });
        if (x.handle && !x.title) return au('/users/' + x.id + '/tracks?limit=100').then(function (p) { return { title: '👤 ' + x.name, items: auList(p) }; });
        var t = auTrack(x); if (!t) throw new Error('Ismeretlen Audius link'); return { title: t.title, items: [t] };
      });
    }
    var ia = u.match(/archive\.org\/(?:details|download)\/([^/?#]+)/i);
    if (ia) return iaTracks(decodeURIComponent(ia[1])).then(function (r) { return { title: '📂 ' + r.title, items: r.items }; });
    if (/\.(mp3|m4a|aac|wav|flac|ogg|opus|webm)(\?|$)/i.test(u)) {
      var name = decodeURIComponent(u.split('?')[0].replace(/^.*\//, '')).replace(/\.[^.]+$/, '');
      return Promise.resolve({ title: name, items: [{ src: 'url', id: u, title: name, artist: u.replace(/^https?:\/\/([^/]+).*/, '$1'), url: u, exportable: true, link: u }] });
    }
    return Promise.reject(new Error('Ez a link nem támogatott (SoundCloud, Audius, archive.org vagy közvetlen hangfájl)'));
  }

  /* ---------- download: Promise<{data: ArrayBuffer, mime, snip}> ---------- */
  function download(t, onP, onPartial) {
    if (!t.src) return SC.download(t, onP, onPartial);
    if (t.album) return Promise.reject(new Error('Ez egy album – nyisd meg, és válassz számot'));
    if (t.src === 'au') return auUrl('/tracks/' + t.id + '/stream').then(function (u) { return fetchProgress(u, onP); }).then(fixMime);
    if (t.url) return fetchProgress(t.url, onP).then(fixMime);
    return Promise.reject(new Error('Nincs letölthető forrás'));
  }
  function fixMime(r) { r.mime = sniff(r.data) || r.mime || 'audio/mpeg'; return r; }
  /* detect container from magic bytes */
  function sniff(ab) {
    var b = new Uint8Array(ab, 0, Math.min(12, ab.byteLength)), s = String.fromCharCode.apply(null, b);
    if (s.slice(0, 3) === 'ID3' || (b[0] === 0xFF && (b[1] & 0xE0) === 0xE0 && (b[1] & 0x06) !== 0)) return 'audio/mpeg';
    if (s.slice(4, 8) === 'ftyp' || s.slice(4, 8) === 'styp') return 'audio/mp4';
    if (s.slice(0, 4) === 'OggS') return 'audio/ogg';
    if (s.slice(0, 4) === 'fLaC') return 'audio/flac';
    if (s.slice(0, 4) === 'RIFF') return 'audio/wav';
    if (b[0] === 0x1A && b[1] === 0x45) return 'audio/webm';
    if (b[0] === 0xFF && (b[1] & 0xF6) === 0xF0) return 'audio/aac';
    return '';
  }

  /* ---------- quick preview URL (streams without decoding the whole file) ---------- */
  function previewUrl(t) {
    if (t.src === 'au') return auUrl('/tracks/' + t.id + '/stream');
    if (t.url) return Promise.resolve(t.url);
    if (!t.src) {
      var p = t.media && t.media.transcodings ? Promise.resolve(t) : SC.api('/tracks/' + t.id);
      return p.then(function (x) {
        var tcs = ((x.media && x.media.transcodings) || []).filter(function (c) { return c.format && c.format.protocol.indexOf('encrypted') < 0; });
        var tc = tcs.filter(function (c) { return c.format.protocol === 'progressive'; })[0] || tcs.filter(function (c) { return c.format.protocol === 'hls' && /mpeg/.test(c.format.mime_type); })[0] || tcs[0];
        if (!tc) return null;
        return SC.api(tc.url + (x.track_authorization ? '&track_authorization=' + x.track_authorization : '')).then(function (j) { return j.url; });
      });
    }
    return Promise.resolve(null);
  }

  return {
    NAMES: NAMES, GENRES: GENRES, idOf: idOf, info: info, slim: slim, parseKey: parseKey, sniff: sniff,
    search: search, trending: trending, related: related, suggest: suggest, isLink: isLink, resolve: resolve,
    album: iaTracks, download: download, previewUrl: previewUrl, combined: combined, diag: diag, hasJamendo: function () { return !!jaKey(); }
  };
})();
