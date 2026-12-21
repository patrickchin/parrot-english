import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebsiteWorker } from '../server/cloudflare.mjs';

const site = 'https://parrotbook.com';
const preview = 'https://parrotbook-site.example.workers.dev';

test('Cloudflare serves localized app routes and static files with the shared cache and privacy behavior', async () => {
  const worker = createWebsiteWorker('test-revision');
  const assets = [];
  const env = {
    ASSETS: {
      fetch(request) {
        const { pathname } = new URL(request.url);
        assets.push(pathname);
        if (pathname === '/index.html') return new Response(request.method === 'HEAD' ? null : 'website');
        if (pathname === '/assets/app.js') return new Response('script', { headers: { 'Content-Type': 'text/javascript' } });
        if (pathname === '/studio-preview.html') return new Response('video preview');
        return new Response(null, { status: 404 });
      },
    },
  };
  const get = (path, options, origin = site) => worker.fetch(new Request(origin + path, options), env);
  const editor = await get('/en/owner/studio');
  assert.equal(await editor.text(), 'website');
  assert.equal(editor.headers.get('x-robots-tag'), 'noindex');
  assert.equal(editor.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(editor.headers.get('cache-control'), 'no-cache');
  assert.equal(await (await get('/en/account', { method: 'HEAD' })).text(), '');
  assert.equal((await get('/en/scenes/patrick', undefined, preview)).headers.get('x-robots-tag'), 'noindex');
  assert.equal((await get('/assets/app.js')).headers.get('cache-control'), 'public, max-age=31536000, immutable');
  assert.equal(await (await get('/studio-preview.html')).text(), 'video preview');
  assert.equal((await get('/assets/missing.js')).status, 404);
  assert.equal((await get('/en/does-not-exist')).status, 404);
  assert.equal((await get('/en/owner/studio?ref=direct', undefined, 'https://www.parrotbook.com')).headers.get('location'),
    site + '/en/owner/studio?ref=direct');
  const health = await (await get('/api/health')).json();
  assert.equal(health.platform, 'Cloudflare Workers');
  assert.equal(health.revision, 'test-revision');
  assert.deepEqual(assets, ['/index.html', '/index.html', '/index.html', '/assets/app.js', '/studio-preview.html', '/assets/missing.js', '/en/does-not-exist']);
});

test('only the canonical Cloudflare site can forward sessions and publisher requests', async () => {
  const worker = createWebsiteWorker('test-revision');
  const forwarded = [];
  const env = {
    ACCOUNTS: {
      async fetch(request) {
        forwarded.push(request);
        return Response.json({ ok: true }, { headers: { 'Set-Cookie': 'session=example; Secure; HttpOnly' } });
      },
    },
  };
  const headers = {
    Origin: site, 'Content-Type': 'application/json', Cookie: 'session=example', 'CF-Connecting-IP': '192.0.2.10',
    'X-Parrotbook-IP': '192.0.2.11', 'X-Parrotbook-Gateway': 'injected', Authorization: 'Bearer excluded',
  };
  const call = (path, { origin = site, ...options } = {}) => worker.fetch(new Request(origin + path, options), env);
  assert.equal((await call('/api/account', { origin: preview, headers })).status, 503);
  assert.equal((await call('/api/packs/uploads', { origin: preview, method: 'POST', headers, body: '{}' })).status, 503);
  assert.equal((await call('/api/packs/uploads', { method: 'POST', headers: { ...headers, Origin: preview }, body: '{}' })).status, 403);
  assert.equal((await call('/api/packs/uploads', { method: 'POST', headers, body: 'a'.repeat(129 * 1024) })).status, 413);
  assert.equal(forwarded.length, 0);
  assert.equal((await call('/api/account/health', { origin: preview, headers })).status, 200);
  assert.deepEqual([...forwarded[0].headers], []);
  const response = await call('/api/packs/uploads', { method: 'POST', headers, body: '{}' });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  assert.match(response.headers.get('set-cookie'), /HttpOnly/);
  const upload = forwarded[1];
  assert.equal(upload.url, site + '/api/packs/uploads');
  assert.equal(upload.headers.get('cookie'), 'session=example');
  assert.equal(upload.headers.get('x-parrotbook-ip'), '192.0.2.10');
  assert.equal(upload.headers.get('x-parrotbook-gateway'), null);
  assert.equal(upload.headers.get('authorization'), null);
  assert.deepEqual(await upload.json(), {});
});
