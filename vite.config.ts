import { defineConfig, normalizePath, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { relativeContentPath, validateCatalog } from './src/content-pack.ts';

function authoringPreview(): Plugin {
  const root = new URL('./content/', import.meta.url);
  return { name: 'authoring-preview', configureServer(server) {
    server.middlewares.use(async (request, response, next) => {
      const prefix = '/__content/';
      if (!request.url?.startsWith(prefix) || (request.method !== 'GET' && request.method !== 'HEAD')) return next();
      const path = request.url.slice(prefix.length);
      if (path === 'catalog.json') {
        try {
          const read = async (name: string) => JSON.parse(await readFile(new URL(name, root), 'utf8'));
          const catalog = validateCatalog(await read('catalog.json'));
          const packData = Object.fromEntries(await Promise.all(catalog.packs.map(async pack => [pack.id, await read(pack.manifest)])));
          response.setHeader('Content-Type', 'application/json');
          response.setHeader('Cache-Control', 'no-store');
          response.end(JSON.stringify({ ...catalog, packData }));
        } catch (error) { next(error); }
      } else if (path.startsWith('packs/') && relativeContentPath(path, 'json|mp4|m4a|jpg')) {
        // Vite's normal file middleware serves range requests for native media.
        request.url = '/@fs/' + normalizePath(fileURLToPath(new URL(path, root))).replace(/^\//, '');
        next();
      } else next();
    });
  } };
}

const accountsRoute = /^\/api\/(?:account|me\/(?:profile|progress|saved-scenes|face-reference)|packs)(?:\/|$)/;
function localAccountsOrigin() {
  const configured = process.env.ACCOUNTS_DEV_ORIGIN;
  if (!configured) return;
  const url = new URL(configured);
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || url.href !== url.origin + '/' || url.username || url.password) {
    throw new Error('ACCOUNTS_DEV_ORIGIN must be a loopback HTTP origin.');
  }
  return url.origin;
}

function apiConfiguration(): Plugin {
  const middleware = (preview: boolean) => async (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, next: () => void) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const path = url.pathname;
    if (path === '/face-scan' && (request.method === 'GET' || request.method === 'HEAD')) {
      request.url = '/face-scan/index.html' + url.search;
      return next();
    }
    if (path === '/api/packs' && !url.search && (request.method === 'GET' || request.method === 'HEAD')) {
      if (!preview) {
        request.url = '/__content/catalog.json';
        return next();
      }
      try {
        const upstream = await fetch('https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com/content/catalog.json', {
          method: request.method, redirect: 'error', signal: AbortSignal.timeout(10000),
        });
        if (upstream.ok) {
          const body = request.method === 'HEAD' ? undefined : Buffer.from(await upstream.arrayBuffer());
          response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' });
          response.end(body);
          return;
        }
      } catch { /* Report an unavailable local preview catalog. */ }
      response.writeHead(503, { 'Cache-Control': 'no-store' });
      response.end();
      return;
    }
    if (accountsRoute.test(path) && !localAccountsOrigin()) {
      response.writeHead(503, { 'Cache-Control': 'private, no-store', 'Content-Type': 'application/json' });
      response.end('{"error":"unavailable"}');
      return;
    }
    if (path === '/api/mobile-downloads') {
      const { ANDROID_APK_URL: apk, ANDROID_PLAY_URL: play, IOS_TESTFLIGHT_URL: testflight, IOS_APP_STORE_URL: appStore } = process.env;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify({ apk, play, testflight, appStore }));
      return;
    }
    if (path !== '/api/share-config') return next();
    let apiBase: string | undefined;
    try {
      const url = new URL(process.env.SHARE_API_URL ?? '');
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) apiBase = url.href.replace(/\/$/, '');
    } catch { /* The page explains that this service has not been configured. */ }
    response.statusCode = apiBase ? 200 : 503;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(apiBase ? { apiBase } : { error: 'not_configured' }));
  };
  return { name: 'public-api-configuration', configureServer(server) { server.middlewares.use(middleware(false)); }, configurePreviewServer(server) { server.middlewares.use(middleware(true)); } };
}
const accountsOrigin = localAccountsOrigin();
const faceRuntime = '/face-scan/runtime/0.10.35/';
const proxy = {
  ...(accountsOrigin ? { [accountsRoute.source]: accountsOrigin } : {}),
  [`^${faceRuntime.replaceAll('.', '\\.')}vision_wasm_(?:nosimd_)?internal\\.wasm$`]: {
    target: 'https://cdn.jsdelivr.net', changeOrigin: true,
    rewrite: (path: string) => path.replace(faceRuntime, '/npm/@mediapipe/tasks-vision@0.10.35/wasm/'),
  },
  [`^${faceRuntime.replaceAll('.', '\\.')}face_landmarker\\.task$`]: {
    target: 'https://storage.googleapis.com', changeOrigin: true,
    rewrite: () => '/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
  },
};
export default defineConfig(({ mode }) => ({
  define: { __APP_REVISION__: JSON.stringify(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()) },
  plugins: [react(), apiConfiguration(), authoringPreview()],
  server: { proxy }, preview: { proxy },
  build: mode === 'mobile' ? {} : { rolldownOptions: { input: ['index.html', 'face-scan/index.html'] } },
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
}));
