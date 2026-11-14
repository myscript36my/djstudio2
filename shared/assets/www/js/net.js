/* shared: localStorage helper + native network layer (see NetProxy.java) */
/* every network request goes through the app's native HTTP layer when available (NetProxy.java) */
var NET = (function () {
  var px = false; try { px = !!(window.AndroidBridge && AndroidBridge.hasProxy && AndroidBridge.hasProxy()); } catch (e) {}
  function wrap(u) { return px && /^https?:\/\//.test(u) && u.indexOf('djproxy.local') < 0 ? 'https://djproxy.local/f?u=' + encodeURIComponent(u) : u; }
  function xfetch(u, o) {
    return fetch(wrap(u), o).then(function (r) {
      if (!px) return r;
      var f = r.headers.get('X-Final-Url'); if (f) try { Object.defineProperty(r, 'url', { value: f }); } catch (e) {}
      if (r.status === 599) return r.text().then(function (t) { throw new Error('hálózati hiba: ' + t); });
      return r;
    }, function (e) { throw new Error('nincs kapcsolat' + (e && e.message ? ' (' + e.message + ')' : '')); });
  }
  return { fetch: xfetch, wrap: wrap, proxied: px };
})();
function store(k, v) { try { if (v === undefined) return JSON.parse(localStorage.getItem(k)); localStorage.setItem(k, JSON.stringify(v)); } catch (e) { return null; } }
