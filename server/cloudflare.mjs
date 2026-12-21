import { createWorker } from './worker.mjs';

export function createWebsiteWorker(revision) {
  const worker = createWorker(undefined, revision, {
    platform: 'Cloudflare Workers',
    boundAccountOrigin: 'https://parrotbook.com',
    fetchAsset(request, path, env) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = path;
      assetUrl.search = '';
      return env.ASSETS.fetch(new Request(assetUrl, { method: request.method, headers: request.headers }));
    },
  });
  return {
    fetch(request, env, context) {
      return worker.fetch(request, context, env);
    },
  };
}
