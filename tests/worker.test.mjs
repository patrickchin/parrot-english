import assert from 'node:assert/strict';
import test from 'node:test';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createWorker } from '../server/worker.mjs';
test('serves application assets, health, and HEAD requests without exposing unknown paths', async () => {
  const worker = createWorker({ '/index.html': { type: 'text/html', body: 'hello', encoding: 'utf8' } }, 'test-revision');
  const get = (path, options) => worker.fetch(new Request('https://parrotbook.test' + path, options));
  assert.equal((await get('/not-present')).status, 404);
  assert.equal((await get('/', { method: 'POST' })).status, 405);
  assert.equal(await (await get('/')).text(), 'hello');
  const head = await get('/', { method: 'HEAD' });
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), '5');
  const health = await get('/api/health');
  assert.equal(health.headers.get('cache-control'), 'no-store');
  assert.equal((await health.json()).revision, 'test-revision');
});

test('permanently redirects www to the root hostname with the path and query intact', async () => {
  const worker = createWorker({});
  const path = '/zh/library/all?show=Toy%20Story&tag=a%2Fb';
  const page = await worker.fetch(new Request(`https://www.parrotbook.com${path}`));
  assert.equal(page.status, 301);
  assert.equal(page.headers.get('location'), `https://parrotbook.com${path}`);
  const health = await worker.fetch(new Request('https://www.parrotbook.com/api/health', { method: 'HEAD' }));
  assert.equal(health.status, 301);
  assert.equal(health.headers.get('location'), 'https://parrotbook.com/api/health');
  assert.equal((await worker.fetch(new Request(health.headers.get('location')))).status, 200);
});

test('serves the app on page paths while missing assets and API routes stay 404', async () => {
  const worker = createWorker({ '/index.html': { type: 'text/html; charset=utf-8', body: 'app', encoding: 'utf8' } });
  const get = (path, method = 'GET') => worker.fetch(new Request('https://parrotbook.test' + path, { method }));
  for (const path of ['/dubs', '/dubs/', '/en/dubs', '/zh/dubs/', '/owner/packs', '/en/owner/packs', '/owner/studio', '/en/owner/studio', '/en/s/shr_ABCDEFGHIJKLMNOPQRSTUVWX', '/packs', '/en/packs', '/zh/packs/pack_test-AB_9', '/library/teens', '/scenes/patrick', '/scenes/patrick/dubs/dub_abc123', '/scenes/patrick/', '/en', '/zh/', '/en/library/teens', '/zh/scenes/toy-story-infinity', '/en/scenes/patrick/dubs/dub_abc123', '/es/', '/ja/library/teens', '/ko/dubs', '/es/scenes/patrick', '/ja/scenes/patrick/dubs/dub_abc123']) {
    const response = await get(path);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('cache-control'), 'no-cache');
    assert.equal(await response.text(), 'app');
    assert.equal(await (await get(path, 'HEAD')).text(), '');
  }
  for (const path of ['/assets/missing.js', '/packs/pack_test/pack.json', '/packs/invalid', '/scenes/missing/scene.json', '/api/missing', '/scenes/patrick/missing.js', '/en/assets/missing.js', '/zh/api/health', '/fr/scenes/patrick']) {
    assert.equal((await get(path)).status, 404);
  }
});



test('native text assets preserve Unicode JSON and byte lengths for GET and HEAD', async () => {
  const body = JSON.stringify({ title: '佩奇 🐷', line: 'Can we play?' });
  const bytes = new TextEncoder().encode(body);
  const worker = createWorker({ '/scene.json': { type: 'application/json', body, encoding: 'utf8' } });
  const get = options => worker.fetch(new Request('https://parrotbook.test/scene.json', options));
  const response = await get();
  assert.deepEqual(await response.json(), JSON.parse(body));
  assert.equal(response.headers.get('content-length'), String(bytes.length));
  const head = await get({ method: 'HEAD' });
  assert.equal(await head.text(), '');
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  const range = await get({ headers: { Range: 'bytes=0-17' } });
  assert.equal(range.status, 200, 'ESA serves complete code and metadata; OSS handles media ranges');
  assert.equal(range.headers.get('accept-ranges'), 'none');
  assert.deepEqual(new Uint8Array(await range.arrayBuffer()), bytes);
});


test('gzip text assets preserve Unicode content and ignore byte ranges of the compressed representation', async () => {
  const body = JSON.stringify({ title: '英语启蒙', lines: ['Good morning.', 'How are you?'] });
  const bytes = gzipSync(body);
  const worker = createWorker({ '/scene.json': { type: 'application/json; charset=utf-8', body: bytes.toString('base64'), encoding: 'base64', contentEncoding: 'gzip' } });
  const get = options => worker.fetch(new Request('https://parrotbook.test/scene.json', options));
  for (const options of [undefined, { headers: { Range: 'bytes=0-17' } }]) {
    const response = await get(options);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-encoding'), 'gzip');
    assert.equal(response.headers.get('content-length'), String(bytes.length));
    assert.equal(response.headers.get('accept-ranges'), 'none');
    assert.equal(response.headers.get('content-range'), null);
    assert.equal(gunzipSync(Buffer.from(await response.arrayBuffer())).toString(), body);
  }
  const head = await get({ method: 'HEAD' });
  assert.equal(head.headers.get('content-encoding'), 'gzip');
  assert.equal(head.headers.get('content-length'), String(bytes.length));
  assert.equal(await head.text(), '');
});


test('share configuration uses the site API when the provider endpoint is valid and private pages avoid indexing', async () => {
  const worker = createWorker({ '/index.html': { type: 'text/html', body: 'app', encoding: 'utf8' } });
  for (const [path, key] of [['/api/share-config', 'SHARE_API_URL']]) {
    const get = (value) => worker.fetch(new Request('https://parrotbook.test' + path), undefined, { [key]: value });
    for (const value of [undefined, '', 'http://example.com', 'https://secret@example.com', 'https://example.com/?key=secret', 'https://example.com/#secret']) assert.equal((await get(value)).status, 503);
    const response = await get('https://api.example.com/');
    assert.deepEqual(await response.json(), { apiBase: 'https://parrotbook.test/api' });
    assert.equal(response.headers.get('cache-control'), 'no-store');
  }
  for (const path of ['/en/owner/packs', '/en/owner/studio', '/en/account', '/en/s/shr_ABCDEFGHIJKLMNOPQRSTUVWX']) {
    const response = await worker.fetch(new Request('https://parrotbook.test' + path));
    assert.equal(response.headers.get('x-robots-tag'), 'noindex');
    assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  }
});

test('guest sharing uses the site API and forwards creator tokens without account cookies', async t => {
  const origin = 'https://parrotbook.test';
  const provider = 'https://guest.example.test';
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  const url = '/api/shares/shr_ABCDEFGHIJKLMNOPQRSTUVWX';
  const worker = createWorker({});
  const response = await worker.fetch(new Request(origin + url, {
    method: 'DELETE', headers: { Origin: origin, Authorization: 'Bearer cap_test', Cookie: 'unused=session' },
  }), undefined, { SHARE_API_URL: provider });
  const [target, options] = request.mock.calls[0].arguments;
  assert.equal(target, provider + url.slice(4));
  assert.equal(options.headers.has('Cookie'), false);
  assert.equal(options.headers.get('Authorization'), 'Bearer cap_test');
  assert.equal(options.headers.get('Origin'), origin);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get('x-robots-tag'), 'noindex');
});

test('one packs API serves the public catalog without credentials and forwards private requests to the accounts service', async t => {
  const app = 'https://parrotbook.test';
  const upstream = 'https://accounts.example.test';
  const worker = createWorker({});
  const env = { ACCOUNTS_ORIGIN: upstream, ACCOUNTS_GATEWAY_SECRET: 'gateway-test-value'.repeat(3) };
  const call = (path, options, bindings = env) => worker.fetch(new Request(app + path, options), undefined, bindings);
  const requests = t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (String(url).startsWith(upstream)) {
      const headers = new Headers({ 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public' });
      headers.append('Set-Cookie', 'session=example; Secure; HttpOnly');
      headers.append('Set-Cookie', 'other=example; Secure; HttpOnly');
      return new Response('{"ok":true}', { headers });
    }
    if (options.headers.get('If-None-Match')) return new Response(null, { status: 304, headers: { ETag: '"test"' } });
    return Response.json({ version: 1, packs: [] }, { headers: { ETag: '"test"' } });
  });
  assert.equal((await call('/api/owner-config')).status, 404);
  assert.equal((await call('/api/account', undefined, {})).status, 503);
  assert.equal((await call('/api/packs?view=manage', undefined, {})).status, 503);
  const publicResponse = await call('/api/packs', { headers: { Cookie: 'session=client', Authorization: 'Bearer excluded' } }, {});
  assert.deepEqual(await publicResponse.json(), { version: 1, packs: [] });
  assert.equal(publicResponse.headers.get('etag'), '"test"');
  const [catalogUrl, catalogOptions] = requests.mock.calls[0].arguments;
  assert.match(String(catalogUrl), /oss-cn-hongkong\.aliyuncs\.com\/content\/catalog\.json$/);
  assert.equal(catalogOptions.headers.has('Cookie'), false);
  assert.equal(catalogOptions.headers.has('Authorization'), false);
  assert.equal((await call('/api/packs', { headers: { 'If-None-Match': '"test"' } })).status, 304);
  const options = {
    method: 'POST', body: '{"uploads":["upl_sample"]}',
    headers: { 'Content-Type': 'application/json', Origin: app, Cookie: 'session=client', 'X-Parrotbook-Gateway': 'client-value' },
  };
  assert.equal((await call('/api/packs/publish', { ...options, headers: { ...options.headers, Origin: 'https://other.test' } })).status, 403);
  const result = await call('/api/packs/publish', options);
  const [target, forwarded] = requests.mock.calls[2].arguments;
  assert.equal(target.href, upstream + '/api/packs/publish');
  assert.equal(forwarded.headers.get('x-parrotbook-gateway'), env.ACCOUNTS_GATEWAY_SECRET);
  assert.equal(forwarded.headers.get('cookie'), 'session=client');
  assert.equal(forwarded.redirect, 'error');
  assert.equal(Buffer.from(forwarded.body).toString(), options.body);
  assert.equal(result.headers.get('access-control-allow-origin'), null);
  assert.equal(result.headers.get('cache-control'), 'private, no-store');
  assert.equal(result.headers.getSetCookie().length, 2);
  for (const path of ['/api/me/profile', '/api/me/saved-scenes', '/api/me/saved-scenes/scene_sample']) {
    const privateResponse = await call(path, { headers: { Cookie: 'session=client', 'X-Parrotbook-Account': 'usr_learner' } });
    const [privateTarget, privateOptions] = requests.mock.calls.at(-1).arguments;
    assert.equal(privateTarget.href, upstream + path);
    assert.equal(privateOptions.headers.get('x-parrotbook-account'), 'usr_learner');
    assert.equal(privateResponse.headers.get('cache-control'), 'private, no-store');
  }
});

test('face scan is an independent, unindexed camera page with a read-only runtime asset path', async () => {
  const entry = { type: 'text/html', body: '<title>Face scan</title>', encoding: 'utf8' };
  const worker = createWorker({ '/face-scan/index.html': entry });
  const get = (path, method = 'GET') => worker.fetch(new Request('https://parrotbook.test' + path, { method }));
  for (const path of ['/face-scan', '/face-scan/', '/face-scan/index.html']) {
    const response = await get(path);
    assert.equal(await response.text(), entry.body);
    assert.match(response.headers.get('x-robots-tag'), /noindex/);
    assert.equal(response.headers.get('permissions-policy'), 'camera=(self), microphone=()');
    assert.match(response.headers.get('content-security-policy'), /connect-src 'self'/);
    assert.match(response.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  }
  assert.equal((await get('/face-scan/runtime/user.jpg', 'POST')).status, 405);
  assert.equal((await get('/face-scan/runtime/user.jpg')).status, 404);
  assert.equal((await get('/en/face-scan')).status, 404);
});

test('face scan serves pinned runtime assets and rejects redirects across edge runtimes', async t => {
  const upstream = t.mock.method(globalThis, 'fetch', async (_url, options) => {
    assert.equal(options.redirect, 'manual');
    if (options.method === 'HEAD') return new Response(null, { status: 200 });
    return new Response(null, { status: 302, headers: { Location: 'https://example.com/unexpected' } });
  });
  const worker = createWorker({});
  const asset = 'https://parrotbook.test/face-scan/runtime/0.10.35/vision_wasm_internal.wasm';
  const head = await worker.fetch(new Request(asset, { method: 'HEAD' }));
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-type'), 'application/wasm');
  assert.match(head.headers.get('cache-control'), /immutable/);
  assert.equal(upstream.mock.calls[0].arguments[0], 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/vision_wasm_internal.wasm');
  assert.equal((await worker.fetch(new Request(asset))).status, 503);
  assert.equal(upstream.mock.callCount(), 2);
});
