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

// Public service endpoints only. Owner authentication stays in the private page.
function apiConfiguration(): Plugin {
  const middleware = (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, next: () => void) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname;
    if (path === '/api/mobile-downloads') {
      const { ANDROID_APK_URL: apk, ANDROID_PLAY_URL: play, IOS_TESTFLIGHT_URL: testflight, IOS_APP_STORE_URL: appStore } = process.env;
      response.setHeader('Content-Type', 'application/json');
      response.setHeader('Cache-Control', 'no-store');
      response.end(JSON.stringify({ apk, play, testflight, appStore }));
      return;
    }
    if (!['/api/owner-config', '/api/share-config'].includes(path)) return next();
    let apiBase: string | undefined;
    try {
      const url = new URL(process.env[path === '/api/owner-config' ? 'OWNER_API_URL' : 'SHARE_API_URL'] ?? '');
      if (url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash) apiBase = url.href.replace(/\/$/, '');
    } catch { /* The page explains that this service has not been configured. */ }
    response.statusCode = apiBase ? 200 : 503;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    response.end(JSON.stringify(apiBase ? { apiBase } : { error: 'not_configured' }));
  };
  return { name: 'public-api-configuration', configureServer(server) { server.middlewares.use(middleware); }, configurePreviewServer(server) { server.middlewares.use(middleware); } };
}
export default defineConfig({ define: { __APP_REVISION__: JSON.stringify(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()) }, plugins: [react(), apiConfiguration(), authoringPreview()], resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } } });
