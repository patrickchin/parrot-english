import { contentPath } from '../locale.ts';

export const websiteOrigin = 'https://parrotbook.com';

export function mobileDestination(value: string): string | undefined {
  try {
    const url = new URL(value);
    const schemeLink = url.protocol === 'parrotbook:' && url.hostname === 'open' && !url.port;
    if (!(schemeLink || url.origin === websiteOrigin || url.origin === 'https://www.parrotbook.com') || url.username || url.password) return;
    const path = contentPath(url.pathname);
    const supported = path === '/' || path === '/library/all' ||
      /^\/packs(?:\/pack_[A-Za-z0-9_-]{1,80})?$/.test(path) ||
      /^\/scenes\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(path) ||
      /^\/s\/shr_[A-Za-z0-9_-]{24}$/.test(path) ||
      (schemeLink && ['/dubs', '/owner/packs'].includes(path));
    if (supported) return url.pathname + url.search;
  } catch { /* An unrelated URL does not change the active screen. */ }
}
