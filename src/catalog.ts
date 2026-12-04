export const contentStorageOrigin = 'https://parrotbook-media-f6e09412.oss-cn-hongkong.aliyuncs.com';
export const contentCatalogUrl = import.meta.env?.VITE_CONTENT_CATALOG_URL ?? (import.meta.env?.DEV
  ? new URL('/__content/catalog.json', window.location.origin).href
  : contentStorageOrigin + '/content/catalog.json');

