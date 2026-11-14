/* Offline library (IndexedDB) + download queue + ID3 tagging + export to the phone's Music folder */
var Offline = (function () {
  var dbp = null, index = {}, ready;
  function db() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open('djstudio-offline', 1);
      r.onupgradeneeded = function () { var d = r.result; d.createObjectStore('meta', { keyPath: 'id' }); d.createObjectStore('audio'); };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function tx(stores, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(stores, mode), out; t.oncomplete = function () { res(out); }; t.onerror = t.onabort = function () { rej(t.error || new Error('IndexedDB hiba')); };
        out = fn(t);
      });
    });
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  ready = db().then(function (d) {
    return new Promise(function (res) {
      var r = d.transaction('meta').objectStore('meta').openCursor();
      r.onsuccess = function () { var c = r.result; if (c) { index[c.value.id] = c.value; c.continue(); } else res(); };
      r.onerror = function () { res(); };
    });
  }).catch(function () {});
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}

  function put(rec, data) {
    rec.size = data.byteLength; rec.ts = rec.ts || Date.now();
    var blob = new Blob([data], { type: rec.mime || 'audio/mpeg' });
    return tx(['meta', 'audio'], 'readwrite', function (t) { t.objectStore('meta').put(rec); t.objectStore('audio').put(blob, rec.id); }).then(function () { index[rec.id] = rec; return rec; });
  }
  function update(id, patch) { var r = index[id]; if (!r) return Promise.resolve(); for (var k in patch) r[k] = patch[k]; return tx(['meta'], 'readwrite', function (t) { t.objectStore('meta').put(r); }); }
  function getData(id) {
    return db().then(function (d) { return req(d.transaction('audio').objectStore('audio').get(id)); }).then(function (b) {
      if (!b) throw new Error('Az offline fájl nem található');
      if (b.arrayBuffer) return b.arrayBuffer();
      return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.onerror = function () { rej(fr.error); }; fr.readAsArrayBuffer(b); });
    });
  }
  function del(id) { return tx(['meta', 'audio'], 'readwrite', function (t) { t.objectStore('meta').delete(id); t.objectStore('audio').delete(id); }).then(function () { delete index[id]; }); }
  function list() { return Object.keys(index).map(function (k) { return index[k]; }).sort(function (a, b) { return b.ts - a.ts; }); }
  function bytes() { return list().reduce(function (a, r) { return a + (r.size || 0); }, 0); }
  function estimate() { return navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().catch(function () { return {}; }) : Promise.resolve({}); }
  return { ready: ready, has: function (id) { return !!index[id]; }, rec: function (id) { return index[id]; }, put: put, update: update, getData: getData, del: del, list: list, bytes: bytes, estimate: estimate };
})();

var DL = (function () {
  var jobs = [], active = 0, subs = [], tmr = null;
  function cfg() { return store('settings_m') || {}; }
  function max() { return +(cfg().dlPar || 2); }
  function emit() { if (tmr) return; tmr = setTimeout(function () { tmr = null; subs.forEach(function (f) { try { f(); } catch (e) {} }); }, 120); }
  function find(id) { for (var i = 0; i < jobs.length; i++) if (jobs[i].id === id) return jobs[i]; return null; }

  /* add a track to the queue; opts.analyze (default true) runs BPM/key analysis after download */
  function add(t, opts) {
    var m = Sources.info(t);
    if (t.local) return 'local';
    if (m.album) return 'album';
    if (Offline.has(m.id)) return 'have';
    var j = find(m.id); if (j && j.state !== 'err' && j.state !== 'cancel') return 'queued';
    if (j) jobs.splice(jobs.indexOf(j), 1);
    jobs.push({ id: m.id, t: t, title: m.title, artist: m.artist, state: 'wait', p: 0, opts: opts || {} });
    emit(); pump(); return 'ok';
  }
  function pump() {
    while (active < max()) {
      var j = null; for (var i = 0; i < jobs.length; i++) if (jobs[i].state === 'wait') { j = jobs[i]; break; }
      if (!j) break; run(j);
    }
  }
  function run(j) {
    active++; j.state = 'dl'; j.p = 0; emit();
    var mime;
    Sources.download(j.t, function (f) { j.p = f; emit(); }).then(function (r) {
      if (j.state === 'cancel') throw 0;
      if (r.snip) j.snip = true;
      var rec = makeRec(j.t, r); mime = rec.mime;
      if (j.opts.analyze === false || !window.Analysis) return Offline.put(rec, r.data);
      j.state = 'ana'; emit();
      return Offline.put(rec, r.data.slice(0)).then(function () {
        return Engine.decode(r.data).then(function (buf) { rec.dur = buf.duration; return Analysis.analyze(buf); }).then(function (an) {
          var a = { bpm: an.bpm, key: an.key, camelot: an.camelot, loud: an.loud };
          if (window.UI && UI.remember) UI.remember(j.t, a, rec.dur);
          return Offline.update(j.id, { an: a, dur: rec.dur });
        }).catch(function () {});
      });
    }).then(function () {
      if (j.state === 'cancel') return; j.state = 'done'; j.p = 1;
      if (window.UI) UI.toast('⬇ Letöltve: ' + j.title + (j.snip ? ' (csak 30 mp előnézet)' : ''), 1800);
    }).catch(function (e) {
      if (j.state === 'cancel') { Offline.del(j.id).catch(function () {}); return; }
      j.state = 'err'; j.err = e && e.message ? e.message : 'hiba';
    }).then(function () { active--; emit(); pump(); });
  }
  function makeRec(t, r) {
    var m = Sources.info(r.track || t), mime = Sources.sniff(r.data) || (r.mime || '').split(';')[0] || 'audio/mpeg';
    var rec = { id: Sources.idOf(t), t: Sources.slim(r.track || t), title: m.title, artist: m.artist, dur: m.dur, art: m.art, artBig: m.artBig, genre: m.genre, src: m.src, exportable: m.exportable, mime: mime, snip: !!r.snip, link: m.link, license: m.license || '' };
    if (m.bpm) rec.an = { bpm: m.bpm, key: m.key, camelot: m.camelot, src: 'meta' };
    return rec;
  }
  /* store audio that was already downloaded for a deck (auto-offline) */
  function keep(t, r, an, dur) {
    if (Offline.has(Sources.idOf(t))) return Promise.resolve();
    var rec = makeRec(t, r); if (an) rec.an = an; if (dur) rec.dur = dur;
    return Offline.put(rec, r.data).then(function () { emit(); }).catch(function () {});
  }
  function cancel(id) { var j = find(id); if (!j) return; if (j.state === 'wait' || j.state === 'dl' || j.state === 'ana') j.state = 'cancel'; emit(); }
  function retry(id) { var j = find(id); if (j && (j.state === 'err' || j.state === 'cancel')) { j.state = 'wait'; j.err = null; emit(); pump(); } }
  function clearDone() { jobs = jobs.filter(function (j) { return j.state === 'wait' || j.state === 'dl' || j.state === 'ana'; }); emit(); }
  function busy() { return jobs.filter(function (j) { return j.state === 'wait' || j.state === 'dl' || j.state === 'ana'; }).length; }
  function stateOf(id) { if (Offline.has(id)) return 'have'; var j = find(id); return j ? j.state : null; }

  /* ---------- ID3v2.3 tag writer (title, artist, genre, BPM, key, Camelot comment, cover) ---------- */
  function u16(s) { var a = [0xFF, 0xFE]; for (var i = 0; i < s.length; i++) { var c = s.charCodeAt(i); a.push(c & 255, c >> 8); } return a; }
  function frame(id, body) {
    var n = body.length, h = [id.charCodeAt(0), id.charCodeAt(1), id.charCodeAt(2), id.charCodeAt(3), (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255, 0, 0];
    var out = new Uint8Array(10 + n); out.set(h, 0); out.set(body, 10); return out;
  }
  function text(id, s) { return s ? frame(id, [1].concat(u16(String(s)))) : null; }
  function comm(s) { return frame('COMM', [1, 0x65, 0x6E, 0x67].concat(u16(''), [0, 0], u16(s))); }
  function apic(img) {
    var head = [0].concat('image/jpeg'.split('').map(function (c) { return c.charCodeAt(0); }), [0, 3, 0]);
    var body = new Uint8Array(head.length + img.byteLength); body.set(head, 0); body.set(new Uint8Array(img), head.length); return frame('APIC', body);
  }
  function stripId3(ab) {
    var b = new Uint8Array(ab);
    if (b.length > 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
      var sz = ((b[6] & 127) << 21) | ((b[7] & 127) << 14) | ((b[8] & 127) << 7) | (b[9] & 127);
      return b.subarray(10 + sz + ((b[5] & 0x10) ? 10 : 0));
    }
    return b;
  }
  function tagMp3(ab, rec, cover) {
    var an = rec.an || {}, frames = [
      text('TIT2', rec.title), text('TPE1', rec.artist), text('TCON', rec.genre),
      an.bpm ? text('TBPM', String(Math.round(an.bpm))) : null, an.key ? text('TKEY', an.key) : null,
      an.camelot || rec.license ? comm([an.camelot ? an.camelot + (an.key ? ' – ' + an.key : '') : '', rec.license ? 'Licenc: ' + rec.license + (rec.link ? ' ' + rec.link : '') : '', 'DJ Studio'].filter(Boolean).join(' · ')) : null,
      cover ? apic(cover) : null
    ].filter(Boolean);
    var len = frames.reduce(function (a, f) { return a + f.length; }, 0), pad = 256, size = len + pad;
    var audio = stripId3(ab), out = new Uint8Array(10 + size + audio.length);
    out.set([0x49, 0x44, 0x33, 3, 0, 0, (size >> 21) & 127, (size >> 14) & 127, (size >> 7) & 127, size & 127], 0);
    var o = 10; frames.forEach(function (f) { out.set(f, o); o += f.length; });
    out.set(audio, 10 + size);
    return out.buffer;
  }
  function fetchCover(u) {
    if (!u) return Promise.resolve(null);
    return NET.fetch(u).then(function (r) { if (!r.ok) return null; var ct = r.headers.get('content-type') || ''; if (ct && ct.indexOf('jpeg') < 0 && ct.indexOf('jpg') < 0) return null; return r.arrayBuffer(); }).catch(function () { return null; });
  }
  var EXT = { 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/flac': 'flac', 'audio/wav': 'wav', 'audio/webm': 'webm', 'audio/aac': 'aac' };
  function fname(rec, ext) {
    var an = rec.an || {}, base = (rec.artist ? rec.artist + ' - ' : '') + rec.title;
    if ((store('settings_m') || {}).expBpm !== '0' && an.bpm) base += ' [' + Math.round(an.bpm) + ' ' + (an.camelot || '') + ']';
    return base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120) + '.' + ext;
  }
  function toB64(u8) {
    var s = '', CH = 0x8000; for (var i = 0; i < u8.length; i += CH) s += String.fromCharCode.apply(null, u8.subarray(i, i + CH)); return btoa(s);
  }
  /* save a downloaded track as a real file (Music/DJ Studio). Only for tracks whose rights holder allows downloads. */
  function exportTrack(id, onP) {
    var rec = Offline.rec(id); if (!rec) return Promise.reject(new Error('Nincs letöltve'));
    if (!rec.exportable) return Promise.reject(new Error('A jogtulajdonos nem engedélyezte a letöltést – csak az appon belül, offline játszható'));
    return Offline.getData(id).then(function (ab) {
      var mime = rec.mime || Sources.sniff(ab) || 'audio/mpeg', ext = EXT[mime] || 'mp3';
      var p = mime === 'audio/mpeg' ? fetchCover(rec.artBig || rec.art).then(function (c) { return tagMp3(ab, rec, c); }) : Promise.resolve(ab);
      return p.then(function (data) {
        var name = fname(rec, ext), u8 = new Uint8Array(data), B = window.AndroidBridge;
        if (B && B.beginAudio) {
          B.beginAudio(name, mime);
          var CH = 384 * 1024, i = 0;
          return new Promise(function (res) {
            (function step() {
              if (i >= u8.length) { res(B.endFile()); return; }
              B.appendChunk(toB64(u8.subarray(i, i + CH))); i += CH; if (onP) onP(Math.min(1, i / u8.length));
              setTimeout(step, 0);
            })();
          }).then(function (where) { if (/^hiba/.test(where)) throw new Error(where); return where; });
        }
        var a = document.createElement('a'), url = URL.createObjectURL(new Blob([data], { type: mime }));
        a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 30000);
        return name;
      });
    });
  }

  return { add: add, keep: keep, cancel: cancel, retry: retry, clearDone: clearDone, jobs: function () { return jobs; }, busy: busy, stateOf: stateOf, sub: function (f) { subs.push(f); }, exportTrack: exportTrack, tagMp3: tagMp3 };
})();
