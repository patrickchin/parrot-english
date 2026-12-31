const publicCatalog = 'https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com/content/catalog.json';
const accountApiPath = /^\/api\/(?:account|me\/(?:profile|progress|saved-scenes|face-reference)|packs)(?:\/|$)/;
const shareApiPath = /^\/api\/shares(?:\/shr_[A-Za-z0-9_-]{24}(?:\/publish)?)?$/;
const scanPage = /^\/face-scan(?:\/index\.html|\/)?$/;
const scanRuntime = /^\/face-scan\/runtime\/0\.10\.35\/(face_landmarker\.task|vision_wasm_(?:nosimd_)?internal\.wasm)$/;
const scanHeaders = {
  'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(self), microphone=()',
  'Content-Security-Policy': "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; connect-src 'self'; worker-src 'self'; img-src 'self' blob:; media-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
export const accountBodyLimit = 128 * 1024;
export const faceReferencePath = '/api/me/face-reference';
export const faceReferenceDownload = faceReferencePath + '/download';
export const faceReferenceLimit = 8 * 1024 * 1024;
export const faceReferenceFilename = 'face-references.zip';
const photoStorage = { path: faceReferencePath, filename: faceReferenceFilename, type: 'application/zip', prefix: 'face-references' };
const sheetStorage = { path: faceReferencePath + '/sheet', filename: 'character-sheet.png', type: 'image/png', prefix: 'character-sheets' };
export function referenceStorage(path) {
  return [photoStorage, sheetStorage].find(storage => path === storage.path || path === storage.path + '/download');
}
export const accountRequestLimit = (path, method) =>
  method === 'PUT' && referenceStorage(path)?.path === path ? faceReferenceLimit : accountBodyLimit;
const privateJson = (value, status) => Response.json(value, { status, headers: {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
} });

async function scanRuntimeRequest(file, method, headers) {
  const wasm = file.endsWith('.wasm');
  const url = wasm ? `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.35/wasm/${file}`
    : 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
  try {
    const asset = await fetch(url, { method, redirect: 'manual', signal: AbortSignal.timeout(18000) });
    if (asset.status === 200) return new Response(asset.body, { headers: {
      ...headers, 'Content-Type': wasm ? 'application/wasm' : 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
    } });
  } catch { /* The scan can retry if a pinned runtime asset is temporarily unavailable. */ }
  return new Response('Face tracking temporarily unavailable', { status: 503, headers });
}

function httpsEndpoint(configured) {
  try {
    const url = new URL(configured);
    if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) return url;
  } catch { /* The service is disabled until an endpoint is configured. */ }
}

export async function boundedBody(request, limit) {
  if (!request.body) return { body: undefined };
  if (Number(request.headers.get('content-length')) > limit) return { tooLarge: true };
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) { await reader.cancel(); return { tooLarge: true }; }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.byteLength; }
  return { body };
}

async function catalogRequest(request) {
  try {
    const headers = new Headers({ 'Cache-Control': 'no-cache' });
    for (const name of ['If-None-Match', 'If-Modified-Since']) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    }
    const upstream = await fetch(publicCatalog, { method: request.method, headers, redirect: 'manual' });
    if (upstream.status === 200 || upstream.status === 304) {
      const responseHeaders = new Headers({
        'Cache-Control': 'no-cache, must-revalidate', 'Content-Type': 'application/json; charset=utf-8',
        'X-Content-Type-Options': 'nosniff',
      });
      for (const name of ['ETag', 'Last-Modified']) {
        if (upstream.headers.has(name)) responseHeaders.set(name, upstream.headers.get(name));
      }
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    }
  } catch { /* Storage may be temporarily unavailable. */ }
  return privateJson({ error: 'unavailable' }, 503);
}

async function accountRequest(request, url, env, boundOrigin) {
  const unavailable = () => privateJson({ error: 'unavailable' }, 503);
  const binding = boundOrigin && env.ACCOUNTS;
  const endpoint = httpsEndpoint(boundOrigin || env.ACCOUNTS_ORIGIN);
  if (!endpoint || endpoint.href !== endpoint.origin + '/') return unavailable();
  if (boundOrigin) {
    if (!binding) return unavailable();
    // The preview can check readiness without access to production sessions or mutations.
    if (url.origin !== boundOrigin && !(request.method === 'GET' && url.pathname === '/api/account/health' && !url.search)) return unavailable();
  } else if (typeof env.ACCOUNTS_GATEWAY_SECRET !== 'string' || env.ACCOUNTS_GATEWAY_SECRET.length < 32) return unavailable();
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return privateJson({ error: 'method_not_allowed' }, 405);
  if (request.method !== 'GET' && request.headers.get('Origin') !== url.origin) return privateJson({ error: 'request_rejected' }, 403);
  try {
    const storage = referenceStorage(url.pathname);
    const { body, tooLarge } = await boundedBody(request, accountRequestLimit(url.pathname, request.method));
    if (tooLarge) return privateJson({ error: 'request_too_large' }, 413);
    const upstreamHeaders = new Headers();
    if (!binding) upstreamHeaders.set('x-parrotbook-gateway', env.ACCOUNTS_GATEWAY_SECRET);
    if (!boundOrigin || url.origin === boundOrigin) {
      for (const name of ['cookie', 'origin', 'content-type', 'x-parrotbook-account']) {
        if (request.headers.has(name)) upstreamHeaders.set(name, request.headers.get(name));
      }
      if (url.pathname === storage?.path && request.headers.has('if-match')) {
        upstreamHeaders.set('if-match', request.headers.get('if-match'));
      }
      // Cloudflare sets this header for external requests. ESA must opt in after configuring its equivalent.
      const ipHeader = binding ? 'cf-connecting-ip' : env.ACCOUNTS_TRUST_ESA_CLIENT_IP === 'true' && 'ali-real-client-ip';
      if (ipHeader && request.headers.has(ipHeader)) upstreamHeaders.set('x-parrotbook-ip', request.headers.get(ipHeader));
    }
    const upstream = new URL(endpoint);
    upstream.pathname = url.pathname;
    upstream.search = url.search;
    const options = {
      method: request.method, headers: upstreamHeaders, body, redirect: binding ? 'manual' : 'error',
    };
    const response = binding ? await binding.fetch(new Request(upstream, options)) : await fetch(upstream, options);
    const responseHeaders = new Headers({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    for (const header of ['Set-Cookie', 'Retry-After']) if (response.headers.has(header)) {
      const values = header === 'Set-Cookie' && response.headers.getSetCookie ? response.headers.getSetCookie() : [response.headers.get(header)];
      for (const value of values) responseHeaders.append(header, value);
    }
    const type = response.headers.get('content-type');
    if (storage && url.pathname === storage.path + '/download' && request.method === 'GET' && response.status === 200 && type === storage.type) {
      responseHeaders.set('Content-Type', type);
      responseHeaders.set('Content-Disposition', `attachment; filename="${storage.filename}"`);
    } else if ((response.status >= 300 && response.status < 400) || !type?.startsWith('application/json')) return unavailable();
    return new Response(response.body, { status: response.status, headers: responseHeaders });
  } catch { return unavailable(); }
}

async function shareRequest(request, url, env) {
  const unavailable = () => privateJson({ error: 'unavailable' }, 503);
  const endpoint = httpsEndpoint(env.SHARE_API_URL);
  if (!endpoint) return unavailable();
  const path = url.pathname;
  const allowedMethods = path === '/api/shares' || path.endsWith('/publish') ? ['POST'] : ['GET', 'DELETE'];
  if (!allowedMethods.includes(request.method)) return privateJson({ error: 'method_not_allowed' }, 405);
  try {
    const { body, tooLarge } = await boundedBody(request, 8 * 1024);
    if (tooLarge) return privateJson({ error: 'request_too_large' }, 413);
    const headers = new Headers();
    for (const name of ['Origin', 'Authorization', 'Content-Type']) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    }
    const response = await fetch(endpoint.href.replace(/\/$/, '') + path.slice(4), {
      method: request.method, headers, body, redirect: 'manual',
    });
    if ((response.status >= 300 && response.status < 400) ||
        (response.status !== 204 && !response.headers.get('Content-Type')?.startsWith('application/json'))) return unavailable();
    const resultHeaders = new Headers({ 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex', 'X-Content-Type-Options': 'nosniff' });
    for (const name of ['Content-Type', 'Retry-After']) if (response.headers.has(name)) resultHeaders.set(name, response.headers.get(name));
    return new Response(response.body, { status: response.status, headers: resultHeaders });
  } catch { return unavailable(); }
}

export function createWorker(assets, revision = null, { platform = 'Alibaba ESA', boundAccountOrigin, fetchAsset } = {}) {
  return {
    async fetch(request, context, env = {}) {
      const url = new URL(request.url);
      const path = url.pathname;
      const headers = { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' };
      const isRead = ['GET', 'HEAD'].includes(request.method);
      if (url.hostname === 'www.parrotbook.com' && isRead) return Response.redirect(`https://parrotbook.com${path}${url.search}`, 301);
      if (path === '/api/packs' && isRead && !url.search) return catalogRequest(request);
      if (accountApiPath.test(path)) return accountRequest(request, url, env, boundAccountOrigin);
      if (shareApiPath.test(path) && !url.search) {
        if (boundAccountOrigin && url.origin !== boundAccountOrigin && !isRead) return privateJson({ error: 'request_rejected' }, 403);
        return shareRequest(request, url, env);
      }
      if (!isRead) return new Response('Method not allowed', { status: 405, headers: { ...headers, Allow: 'GET, HEAD' } });
      if (path === '/api/health') return new Response(request.method === 'HEAD' ? null : JSON.stringify({ ok: true, platform, revision, serverTime: new Date().toISOString() }), { headers: { ...headers, 'Content-Type': 'application/json' } });
      if (path === '/api/share-config') {
        const apiBase = httpsEndpoint(env.SHARE_API_URL) ? url.origin + '/api' : undefined;
        return new Response(request.method === 'HEAD' ? null : JSON.stringify(apiBase ? { apiBase } : { error: 'not_configured' }), {
          status: apiBase ? 200 : 503, headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' },
        });
      }
      if (path === '/api/mobile-downloads') {
        const { ANDROID_APK_URL: apk, ANDROID_PLAY_URL: play, IOS_TESTFLIGHT_URL: testflight, IOS_APP_STORE_URL: appStore } = env;
        return new Response(request.method === 'HEAD' ? null : JSON.stringify({ apk, play, testflight, appStore }),
          { headers: { ...headers, 'Content-Type': 'application/json; charset=utf-8' } });
      }
      if (path === '/favicon.ico') return new Response(null, { status: 204, headers });
      const runtime = scanRuntime.exec(path);
      if (runtime) return scanRuntimeRequest(runtime[1], request.method, headers);
      const isScan = scanPage.test(path);
      const pagePath = path.replace(/^\/(?:en|zh|es|ja|ko)(?=\/|$)/, '') || '/';
      const appRoute = pagePath === '/' || /^\/s\/shr_[A-Za-z0-9_-]{24}\/?$/.test(pagePath) || /^\/(?:account|dubs|download|speaking)\/?$/.test(pagePath) || /^\/owner\/(?:packs|studio)\/?$/.test(pagePath) || /^\/packs(?:\/pack_[A-Za-z0-9_-]{1,80})?\/?$/.test(pagePath) || /^\/library\/[a-z0-9-]+\/?$/.test(pagePath) || /^\/scenes\/[a-z0-9-]+(?:\/dubs\/[A-Za-z0-9_-]+)?\/?$/.test(pagePath);
      const assetPath = isScan ? '/face-scan/index.html' : appRoute ? '/index.html' : path;
      const assetHeaders = { ...headers, ...(/^\/(?:s\/|owner\/|account(?:\/|$))/.test(pagePath) ? { 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' } : {}), 'Cache-Control': path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache' };
      if (isScan) Object.assign(assetHeaders, scanHeaders);
      if (fetchAsset) {
        const response = await fetchAsset(request, assetPath, env);
        if (response.status === 404) return new Response('Not found', { status: 404, headers });
        const resultHeaders = new Headers(response.headers);
        for (const [name, value] of Object.entries(assetHeaders)) resultHeaders.set(name, value);
        if (url.origin !== boundAccountOrigin) resultHeaders.set('X-Robots-Tag', 'noindex');
        return new Response(response.body, { status: response.status, headers: resultHeaders });
      }
      const file = assets[assetPath];
      if (!file) return new Response('Not found', { status: 404, headers });
      const bytes = file.encoding === 'utf8'
        ? new TextEncoder().encode(file.body)
        : Uint8Array.from(atob(file.body), char => char.charCodeAt(0));
      const responseHeaders = { ...assetHeaders, 'Content-Type': file.type, 'Content-Length': String(bytes.length), 'Accept-Ranges': 'none', ...(file.contentEncoding ? { 'Content-Encoding': file.contentEncoding } : {}) };
      return new Response(request.method === 'HEAD' ? null : bytes, { headers: responseHeaders });
    },
  };
}
