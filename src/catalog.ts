export const contentStorageOrigin = 'https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com';
export const contentCatalogUrl = import.meta.env?.VITE_CONTENT_CATALOG_URL ?? (import.meta.env?.DEV
  ? new URL('/__content/catalog.json', window.location.origin).href
  : contentStorageOrigin + '/content/catalog.json');

export const catalogRequestUrl = import.meta.env?.PROD && import.meta.env.MODE !== 'mobile' && !import.meta.env.VITE_CONTENT_CATALOG_URL
  ? '/api/packs' : contentCatalogUrl;

