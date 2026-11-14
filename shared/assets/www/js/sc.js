/* SoundCloud: client_id, own-account login (OAuth token from the sign-in page), search, likes,
 * own tracks, playlists, reposts, feed, download + decode */
var SC = (function () {
  var API = 'https://api-v2.soundcloud.com';
  var CID = store('cid'), TOKEN = store('sctoken');

  function authHdr(u) { return TOKEN && /^https:\/\/api-v2\.soundcloud\.com\//.test(u) ? { Authorization: 'OAuth ' + TOKEN } : {}; }
  // NET.fetch (shared/net.js) routes through the app's native HTTP layer when available
  // (signed-in requests keep their Authorization header: they go direct, the DJ app's native SoundCloud path forwards it)
  function nf(u, o) { var auth = o && o.headers && o.headers.Authorization; return window.NET && !auth ? NET.fetch(u, o) : fetch(u, o); }
  function getText(u) { return nf(u).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.text(); }); }
  function getJSON(u) { return nf(u, { headers: authHdr(u) }).then(function (r) { if (!r.ok) { var e = new Error('HTTP ' + r.status); e.status = r.status; throw e; } return r.json(); }); }

  // the id appears as client_id:"…" / client_id=… in the desktop site's scripts and as "clientId":"…" inside
  // the HTML of the mobile site (which is what phones get)
  function idIn(txt) {
    var m = txt.match(/["']?client_?[iI]d["']?\s*[:=]\s*\\?["']([a-zA-Z0-9]{32})\\?["']/) || txt.match(/client_id=([a-zA-Z0-9]{32})/);
    return m ? m[1] : null;
  }
  // last resort when the site cannot be read at all: the public web-player ids (re-discovered on 401/403)
  var FALLBACK_IDS = ['KKzJxmw11tYpCs6T24P4uUYhqmjalG6M', '39AVoiZVrdvJEMFLH8T0c5WGshQaAPRJ'], fbI = 0;
  function findId(pages) {
    var i = 0, lastErr = null;
    function nextPage(e) {
      if (e && e.message) lastErr = e;
      if (i >= pages.length) return Promise.reject(new Error('A SoundCloud nem érhető el' + (lastErr ? ' (' + lastErr.message + ')' : '') + ' – ellenőrizd az internetet'));
      var base = pages[i++];
      return getText(base[0]).then(function (html) {
        /* the desktop page embeds the API client in its hydration data; the mobile page has "clientId" */
        var hy = html.match(/"hydratable"\s*:\s*"apiClient"\s*,\s*"data"\s*:\s*\{\s*"id"\s*:\s*"([a-zA-Z0-9]{32})"/);
        if (hy) return hy[1];
        var inHtml = idIn(html); if (inHtml) return inHtml;
        var re = /<script[^>]+src="([^"]+\.js)"/g, m, srcs = [];
        while ((m = re.exec(html))) srcs.push(m[1].indexOf('http') === 0 ? m[1] : base[1] + m[1]);
        srcs.reverse(); var j = 0;
        function nextJs() {
          if (j >= srcs.length) return nextPage();
          return getText(srcs[j++]).then(function (js) {
            return idIn(js) || nextJs();
          }, nextJs);
        }
        return nextJs();
      }, nextPage);
    }
    return nextPage();
  }
  function ensureCid(force) {
    if (CID && !force) return Promise.resolve(CID);
    return findId([
      ['https://soundcloud.com/', 'https://soundcloud.com'],
      ['https://w.soundcloud.com/player/?url=https%3A//soundcloud.com/', 'https://w.soundcloud.com'],
      ['https://m.soundcloud.com/', 'https://m.soundcloud.com']
    ]).catch(function (e) {
      if (fbI < FALLBACK_IDS.length) return FALLBACK_IDS[fbI++];
      fbI = 0; throw e;
    }).then(function (id) { CID = id; store('cid', id); return id; });
  }
  function withCid(u) { return u + (u.indexOf('?') < 0 ? '?' : '&') + 'client_id=' + CID; }
  function api(path, retried) {
    return ensureCid(false).then(function () {
      return getJSON(withCid(path.indexOf('http') === 0 ? path : API + path)).catch(function (e) {
        if (e.status === 401 && TOKEN && !retried) { // login expired: continue as a guest
          TOKEN = null; store('sctoken', null); if (window.UI && UI.toast) UI.toast('A SoundCloud bejelentkezés lejárt – jelentkezz be újra a 👤 Profil fülön', 4500);
          return api(path, true);
        }
        if ((e.status === 401 || e.status === 403) && !retried) {
          CID = null; store('cid', null);
          return ensureCid(true).then(function () { return api(path, true); });
        }
        throw e;
      });
    });
  }

  /* paged list: returns {items, next} ; next = absolute next_href or null */
  var pcache = {};
  function page(pathOrUrl, map) {
    var key = pathOrUrl;
    if (pcache[key]) return Promise.resolve(pcache[key]);
    return api(pathOrUrl).then(function (d) {
      var items = (d.collection || []); if (map) items = items.map(map).filter(Boolean);
      var res = { items: items, next: d.next_href || null };
      pcache[key] = res; var ks = Object.keys(pcache); if (ks.length > 80) delete pcache[ks[0]];
      return res;
    });
  }
  function likeTrack(x) { return x.track || null; }
  function lister(path, map) { return function (next) { return page(next || path, map); }; }
  function search(q) { return api('/search/tracks?q=' + encodeURIComponent(q) + '&limit=50').then(function (d) { return d.collection || []; }); }
  function likes(uid) { return api('/users/' + uid + '/track_likes?limit=100').then(function (d) { return (d.collection || []).map(function (x) { return x.track; }).filter(Boolean); }); }
  function userTracks(uid) { return api('/users/' + uid + '/tracks?limit=100').then(function (d) { return d.collection || []; }); }

  /* ---- own account ---- */
  function setToken(t) { TOKEN = t || null; store('sctoken', TOKEN); pcache = {}; }
  function me() { return api('/me'); }
  function login() {
    if (window.AndroidBridge && AndroidBridge.scLogin) { AndroidBridge.scLogin(); return true; }
    return false;
  }
  function logout() { setToken(null); store('user', null); if (window.AndroidBridge && AndroidBridge.scLogout) AndroidBridge.scLogout(); }
  /* full track objects of a playlist (the API returns only ids after the first few) */
  function playlistTracks(id) {
    return api('/playlists/' + id + '?representation=full').then(function (pl) {
      var tr = pl.tracks || [], full = [], ids = [];
      tr.forEach(function (t) { if (t.title) full.push(t); else ids.push(t.id); });
      var chunks = []; for (var i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
      return Promise.all(chunks.map(function (c) { return api('/tracks?ids=' + c.join(',')); })).then(function (rs) {
        var byId = {}; full.forEach(function (t) { byId[t.id] = t; }); rs.forEach(function (r) { (r || []).forEach(function (t) { byId[t.id] = t; }); });
        return { title: pl.title, tracks: tr.map(function (t) { return byId[t.id]; }).filter(Boolean) };
      });
    });
  }
  function streamTrack(x) { return x && x.track ? x.track : null; }

  function toUser(o) {
    if (o.kind === 'user') return o;
    if (o.user && o.user.id) return api('/users/' + o.user.id);
    throw new Error('A link nem profilra mutat');
  }
  function resolveProfile(v) {
    var url = /^https?:\/\//.test(v) ? v : (v.indexOf('soundcloud.com') >= 0 ? 'https://' + v : 'https://soundcloud.com/' + v.replace(/^@/, ''));
    url = url.split('?')[0];
    return api('/resolve?url=' + encodeURIComponent(url)).then(toUser).catch(function (e) {
      if (url.indexOf('on.soundcloud.com') < 0) throw new Error('Nem található ilyen profil');
      return nf(url).then(function (r) {
        if (r.url && r.url.indexOf('on.soundcloud.com') < 0) return r.url;
        return r.text().then(function (h) { var m = h.match(/https:\/\/soundcloud\.com\/[\w-]+(\/[\w-]+)?/); if (!m) throw e; return m[0]; });
      }).then(function (full) { return api('/resolve?url=' + encodeURIComponent(full.split('?')[0])).then(toUser); });
    });
  }

  function fetchBuf(u) { return nf(u).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.arrayBuffer(); }); }
  function concat(bufs) {
    var n = 0, i; for (i = 0; i < bufs.length; i++) n += bufs[i].byteLength;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < bufs.length; i++) { out.set(new Uint8Array(bufs[i]), o); o += bufs[i].byteLength; }
    return out.buffer;
  }
  function absUrl(u, base) { if (/^https?:/.test(u)) return u; var b = base.split('?')[0]; return u.charAt(0) === '/' ? b.replace(/^(https?:\/\/[^/]+).*/, '$1') + u : b.replace(/[^/]*$/, '') + u; }

  function downloadHls(m3uUrl, onP, onPartial) {
    return getText(m3uUrl).then(function (txt) {
      var lines = txt.split(/\r?\n/), segs = [], init = null, durs = [], curDur = 0;
      lines.forEach(function (l) {
        l = l.trim(); if (!l) return;
        var m = l.match(/^#EXT-X-MAP:.*URI="([^"]+)"/); if (m) { init = absUrl(m[1], m3uUrl); return; }
        if (/^#EXT-X-KEY:.*METHOD=(?!NONE)/.test(l)) throw new Error('Titkosított stream');
        var di = l.match(/^#EXTINF:([\d.]+)/); if (di) { curDur = parseFloat(di[1]); return; }
        if (l.charAt(0) !== '#') { segs.push(absUrl(l, m3uUrl)); durs.push(curDur || 10); }
      });
      // how many leading segments give ~25 s of audio (fast start)
      var need = 0, acc = 0; while (need < durs.length && acc < 25) acc += durs[need++];
      if (init) { segs.unshift(init); need++; }
      var partialSent = !onPartial || need >= segs.length;
      var out = new Array(segs.length), done = 0, next = 0;
      return new Promise(function (res, rej) {
        var active = 0, failed = false;
        function pump() {
          if (failed) return;
          if (done === segs.length) { res(concat(out)); return; }
          while (active < 6 && next < segs.length) {
            (function (k) {
              active++;
              fetchBuf(segs[k]).then(function (b) {
                out[k] = b; active--; done++; if (onP) onP(done / segs.length);
                if (!partialSent) { var ok = true; for (var z = 0; z < need; z++) if (!out[z]) { ok = false; break; } if (ok) { partialSent = true; try { onPartial(concat(out.slice(0, need))); } catch (e) {} } }
                pump();
              })
                .catch(function (e) { failed = true; rej(e); });
            })(next++);
          }
        }
        pump();
      });
    });
  }

  function scoreT(x) {
    var f = x.format || {}, m = f.mime_type || '', p = f.protocol || '';
    if (p.indexOf('encrypted') >= 0) return -1;
    if (p === 'progressive') return 6;
    if (p === 'hls' && m.indexOf('mpeg') >= 0) return 5;
    if (p === 'hls' && m.indexOf('mp4') >= 0) return 4;
    if (p === 'hls' && m.indexOf('ogg') >= 0) return 2;
    return 0;
  }

  /* returns Promise<ArrayBuffer of encoded audio> ; onP(fraction, label) */
  function download(track, onP, onPartial) {
    var fresh = !(track.media && track.track_authorization);
    var tp = fresh ? api('/tracks/' + track.id) : Promise.resolve(track);
    return tp.then(function (t) {
      var list = ((t.media && t.media.transcodings) || []).filter(function (x) { return scoreT(x) > 0; })
        .sort(function (a, b) { return scoreT(b) - scoreT(a); });
      if (!list.length) throw new Error('Ehhez a számhoz nincs letölthető stream');
      var snip = t.policy === 'SNIP' || list.every(function (x) { return x.snipped; });
      var i = 0, lastErr;
      function tryNext() {
        if (i >= list.length) throw lastErr || new Error('Letöltés sikertelen');
        var x = list[i++];
        var u = withCid(x.url) + (t.track_authorization ? '&track_authorization=' + t.track_authorization : '') + (t.secret_token ? '&secret_token=' + t.secret_token : '');
        return getJSON(u).then(function (j) {
          if (x.format.protocol === 'progressive') { if (onP) onP(0.5); return fetchBuf(j.url); }
          return downloadHls(j.url, onP, onPartial);
        }).then(function (ab) { return { data: ab, track: t, snip: snip, mime: x.format.mime_type }; })
          .catch(function (e) { lastErr = e; return tryNext(); });
      }
      return ensureCid(false).then(tryNext);
    }).catch(function (e) {
      if (fresh) throw e; // stale stream authorisation: fetch the track again once
      var t2 = {}; for (var k in track) t2[k] = track[k]; t2.media = null; t2.track_authorization = null;
      return download(t2, onP, onPartial);
    });
  }

  window.SC_onLogin = function (tok) {
    setToken(tok);
    me().then(function (u) { store('user', { id: u.id, name: u.username, permalink: u.permalink, avatar: u.avatar_url, followers: u.followers_count, me: true }); if (window.UI && UI.onScLogin) UI.onScLogin(u); })
      .catch(function (e) { if (window.UI) UI.toast('Bejelentkezés sikertelen: ' + e.message, 4000); });
  };
  return { setToken: setToken, hasToken: function () { return !!TOKEN; }, me: me, login: login, logout: logout, playlistTracks: playlistTracks, streamTrack: streamTrack,
    page: page, lister: lister, likeTrack: likeTrack, clearCache: function () { pcache = {}; }, ensureCid: ensureCid, search: search, likes: likes, userTracks: userTracks, resolveProfile: resolveProfile, download: download, api: api };
})();
