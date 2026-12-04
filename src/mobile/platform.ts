import type { CapacitorGlobal, HttpResponse } from '@capacitor/core';
import { websiteOrigin } from './routes.ts';

export const mobileApp = import.meta.env?.MODE === 'mobile' && !!(window as Window & { Capacitor?: CapacitorGlobal }).Capacitor?.isNativePlatform();
export const publicOrigin = mobileApp ? websiteOrigin : globalThis.location?.origin ?? websiteOrigin;

// Use only for the two API clients. The catalog, video, and all other web
// requests retain their normal browser semantics.
export async function serviceRequest(path: string, options: RequestInit & { signal: AbortSignal }): Promise<Response> {
  if (import.meta.env.MODE !== 'mobile' || !mobileApp) return fetch(path, options);
  const { CapacitorHttp } = await import('@capacitor/core');
  const { signal } = options;
  signal.throwIfAborted();
  const url = new URL(path, websiteOrigin);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Invalid service URL');
  const response = await new Promise<HttpResponse>((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener('abort', abort, { once: true });
    void CapacitorHttp.request({
      url: url.href, method: options.method ?? 'GET', data: options.body,
      headers: { ...Object.fromEntries(new Headers(options.headers)), 'Cache-Control': 'no-store' },
      responseType: 'text', disableRedirects: true, connectTimeout: 15000, readTimeout: 30000,
    }).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
  });
  if (response.status >= 300 && response.status < 400) throw new Error('Unexpected service redirect');
  return new Response(response.status === 204 || response.status === 205 ? null :
    typeof response.data === 'string' ? response.data : JSON.stringify(response.data), { status: response.status });
}

export function copyText(text: string) {
  return import.meta.env.MODE === 'mobile' && mobileApp ? import('@capacitor/clipboard').then(({ Clipboard }) => Clipboard.write({ string: text })) : navigator.clipboard.writeText(text);
}

export function setMobileSystemBars(dark: boolean) {
  if (import.meta.env.MODE === 'mobile' && mobileApp) void import('@capacitor/core').then(({ SystemBars, SystemBarsStyle }) => SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light })).catch(() => {});
}
