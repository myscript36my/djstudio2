/* DJ Studio PC – network layer for the page (counterpart of NetProxy.java + scProxy on Android).
 *
 * The page talks to SoundCloud, Audius, Openverse, Archive.org, Jamendo and Hugging Face from its own
 * app:// origin. Browsers block most of those cross-origin requests (CORS). On Android the Java side
 * performs them; here the Electron main process does: every https request of the DJ window goes through
 * makeHandler(), which runs it with the main process's own network stack and hands the answer back
 * with permissive CORS headers. The shared NET.fetch() wrapper addresses the same layer through
 * https://djproxy.local/f?u=<url> (it also reports the final URL after redirects in X-Final-Url).
 */
'use strict';

const EXPOSE = 'Content-Length, Content-Type, Content-Range, Accept-Ranges, X-Final-Url, X-Proxy-Error';
const NULL_BODY = new Set([101, 103, 204, 205, 304]);
// hop-by-hop / encoding headers: the body we pass on is already decoded and re-chunked
const DROP = ['content-encoding', 'content-length', 'transfer-encoding', 'connection', 'keep-alive',
  'access-control-allow-origin', 'access-control-allow-credentials', 'access-control-allow-headers',
  'access-control-allow-methods', 'access-control-expose-headers', 'set-cookie', 'strict-transport-security',
  'content-security-policy', 'cross-origin-resource-policy', 'cross-origin-embedder-policy', 'cross-origin-opener-policy'];

function corsHeaders(reqHeaders) {
  const h = new Headers();
  h.set('Access-Control-Allow-Origin', '*');
  h.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  // "*" does not cover Authorization, so echo exactly what the preflight asked for
  const asked = reqHeaders && reqHeaders.get('access-control-request-headers');
  h.set('Access-Control-Allow-Headers', asked || 'Authorization, Range, Content-Type');
  h.set('Access-Control-Expose-Headers', EXPOSE);
  h.set('Access-Control-Max-Age', '600');
  return h;
}

/**
 * @param {(url: string, init: object) => Promise<Response>} fetchImpl  network fetch (Electron: net.fetch)
 * @param {{ userAgent?: string }} [opt]
 * @returns {(req: Request) => Promise<Response>}
 */
function makeHandler(fetchImpl, opt) {
  opt = opt || {};
  return async function handle(req) {
    const url = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req.headers) });

    let target = req.url, proxied = false;
    if (url.hostname === 'djproxy.local') {
      proxied = true;
      target = url.searchParams.get('u') || '';
      if (!/^https?:\/\//i.test(target)) return new Response('bad url', { status: 400, headers: corsHeaders() });
    }

    const headers = new Headers();
    req.headers.forEach((v, k) => {
      const kl = k.toLowerCase();
      if (kl === 'origin' || kl === 'referer' || kl === 'host' || kl.startsWith('sec-fetch') || kl === 'accept-encoding') return;
      headers.set(k, v);
    });
    if (opt.userAgent && !headers.has('user-agent')) headers.set('User-Agent', opt.userAgent);

    const init = { method: req.method, headers, redirect: 'follow', bypassCustomProtocolHandlers: true };
    if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.from(await req.arrayBuffer());

    let res;
    try {
      res = await fetchImpl(target, init);
    } catch (e) {
      const msg = String((e && e.message) || e);
      const h = corsHeaders(); h.set('X-Proxy-Error', msg.slice(0, 200)); h.set('Content-Type', 'text/plain; charset=utf-8');
      // NET.fetch turns 599 into a readable "hálózati hiba" message
      return new Response(msg, { status: proxied ? 599 : 502, headers: h });
    }

    const out = corsHeaders();
    res.headers.forEach((v, k) => { if (DROP.indexOf(k.toLowerCase()) < 0) out.set(k, v); });
    out.set('Access-Control-Allow-Origin', '*');
    if (proxied) out.set('X-Final-Url', res.url || target);
    const body = NULL_BODY.has(res.status) || req.method === 'HEAD' ? null : res.body;
    return new Response(body, { status: res.status, statusText: res.statusText, headers: out });
  };
}

module.exports = { makeHandler, corsHeaders };
