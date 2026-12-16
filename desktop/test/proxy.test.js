/* Unit test of the PC network layer (proxy.js) with a fake network. Run: npm test */
'use strict';
const assert = require('assert');
const { makeHandler } = require('../proxy');
let seen = null;
const fake = async (url, init) => {
  seen = { url, init };
  if (/fail/.test(url)) throw new Error('ECONNREFUSED');
  if (/nocontent/.test(url)) return new Response(null, { status: 204 });
  const r = new Response('{"ok":1}', { status: 200, headers: { 'content-type': 'application/json', 'content-encoding': 'gzip', 'access-control-allow-origin': 'https://soundcloud.com', 'set-cookie': 'a=b' } });
  Object.defineProperty(r, 'url', { value: url + '#final' });
  return r;
};
const h = makeHandler(fake);
(async () => {
  // preflight: Authorization must be allowed explicitly (wildcard does not cover it)
  let r = await h(new Request('https://api-v2.soundcloud.com/me', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'authorization' } }));
  assert.strictEqual(r.status, 204);
  assert.strictEqual(r.headers.get('access-control-allow-headers'), 'authorization');
  assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
  // direct request: header forwarded, origin stripped, CORS added, encoding/cookies dropped
  r = await h(new Request('https://api-v2.soundcloud.com/me', { headers: { Authorization: 'OAuth x', Origin: 'app://djstudio' } }));
  assert.strictEqual(seen.url, 'https://api-v2.soundcloud.com/me');
  assert.strictEqual(seen.init.headers.get('authorization'), 'OAuth x');
  assert.strictEqual(seen.init.headers.get('origin'), null);
  assert.strictEqual(seen.init.bypassCustomProtocolHandlers, true);
  assert.strictEqual(r.headers.get('access-control-allow-origin'), '*');
  assert.strictEqual(r.headers.get('content-encoding'), null);
  assert.strictEqual(r.headers.get('set-cookie'), null);
  assert.deepStrictEqual(await r.json(), { ok: 1 });
  // NET.fetch route: djproxy.local/f?u=… → target, final URL reported, Range forwarded
  r = await h(new Request('https://djproxy.local/f?u=' + encodeURIComponent('https://example.org/a.mp3'), { headers: { Range: 'bytes=0-99' } }));
  assert.strictEqual(seen.url, 'https://example.org/a.mp3');
  assert.strictEqual(seen.init.headers.get('range'), 'bytes=0-99');
  assert.strictEqual(r.headers.get('x-final-url'), 'https://example.org/a.mp3#final');
  // network error: 599 for NET.fetch, 502 otherwise
  r = await h(new Request('https://djproxy.local/f?u=' + encodeURIComponent('https://fail.example/')));
  assert.strictEqual(r.status, 599); assert.match(await r.text(), /ECONNREFUSED/);
  r = await h(new Request('https://fail.example/x'));
  assert.strictEqual(r.status, 502);
  // null-body status passes through
  r = await h(new Request('https://nocontent.example/'));
  assert.strictEqual(r.status, 204);
  // bad proxy URL
  r = await h(new Request('https://djproxy.local/f?u=javascript:alert(1)'));
  assert.strictEqual(r.status, 400);
  console.log('proxy tests: OK');
})().catch(e => { console.error(e); process.exit(1); });
