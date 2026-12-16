import { validateScene, type PracticeScene } from './scene.ts';
import { contentStorageOrigin } from './catalog.ts';

export const packCategories = ['speeches', 'poetry'] as const;
type PackCategory = typeof packCategories[number];
export const levels = ['starter', 'beginner', 'intermediate', 'advanced'] as const;
export type Level = typeof levels[number];

export type Clip = {
  id: string; slug: string; routeSlug?: string; title: string; english: string;
  note: string; source: string; cohort: string; poster: string; season?: number;
  tags: string[]; quotes: string[]; manifest: string; packId: string; level?: Level;
  notices?: Record<string, { library: string; scene: string }>;
};
type SceneText = { title: string; licence: string; changes: string; description?: string };
type RoleText = { name: string; hint: string };
export type PackLocales = Record<string, {
  scenes: Record<string, SceneText>; roles: Record<string, RoleText>;
  notices?: { library: string; scene: string };
}>;
export type UploaderAccount = { id: string; role: 'admin' | 'contributor' };
export type CatalogEntry = { id: string; manifest: string; uploader: string; uploaderAccount?: UploaderAccount };
export type PublishedPack = { id: string; title: string; franchise?: string; category?: PackCategory; uploader: string; uploaderAccount?: UploaderAccount; description: string; author: string; sceneCount: number; poster?: string };
export type ContentCatalog = { clips: Clip[]; packs: PublishedPack[]; locales: PackLocales; featuredScene?: Clip };
export type Catalog = { version: 1; packs: CatalogEntry[]; featuredSceneId?: string };
export type Pack = { version: 1; id: string; title: string; franchise?: string; category?: PackCategory; description: string; author: string; scenes: Omit<Clip, 'packId' | 'notices'>[]; locales?: PackLocales };

const invalid = () => new Error('errors.contentLoad');
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 1000): v is string => typeof v === 'string' && v.length <= max;
const id = (v: unknown, prefix: string): v is string => typeof v === 'string' && new RegExp(`^${prefix}_[A-Za-z0-9_-]{1,80}$`).test(v);
const slug = (v: unknown): v is string => typeof v === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v) && v.length <= 120;
const list = (v: unknown, max: number, size: number): v is string[] => Array.isArray(v) && v.length <= max && v.every(s => text(s, size));
export function isUploaderAccount(value: unknown): value is UploaderAccount {
  return record(value) && Object.keys(value).length === 2 && id(value.id, 'usr') && (value.role === 'admin' || value.role === 'contributor');
}
export function relativeContentPath(path: unknown, extension = 'json'): path is string {
  return typeof path === 'string' && path.length <= 300 && new RegExp(`^(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_-]+\\.(${extension})$`).test(path);
}
export function validateCatalog(value: unknown): Catalog {
  if (!record(value) || value.version !== 1 || !Array.isArray(value.packs) || value.packs.length > 100 ||
      (value.featuredSceneId !== undefined && !id(value.featuredSceneId, 'scene'))) throw invalid();
  const ids = new Set();
  for (const pack of value.packs) {
    if (!record(pack) || !id(pack.id, 'pack') || ids.has(pack.id) || !relativeContentPath(pack.manifest) || !text(pack.uploader, 200) || !pack.uploader.trim() ||
        (pack.uploaderAccount !== undefined && !isUploaderAccount(pack.uploaderAccount))) throw invalid();
    ids.add(pack.id);
  }
  return value as Catalog;
}
function validateLocales(value: unknown, sceneIds: Set<string>): asserts value is PackLocales {
  if (!record(value) || Object.keys(value).length > 5) throw invalid();
  for (const [language, resource] of Object.entries(value)) {
    if (!['en', 'zh-CN', 'es', 'ja', 'ko'].includes(language) || !record(resource) || !record(resource.scenes) || !record(resource.roles) || Object.keys(resource.roles).length > 4000) throw invalid();
    for (const [key, fields] of Object.entries(resource.scenes)) {
      if (!sceneIds.has(key) || !record(fields) || !['title', 'licence', 'changes'].every(field => text(fields[field]))) throw invalid();
      if ((fields.description !== undefined && !text(fields.description)) || Object.keys(fields).some(field => !['title', 'licence', 'changes', 'description'].includes(field))) throw invalid();
    }
    for (const [key, fields] of Object.entries(resource.roles)) {
      if (!id(key, 'role') || !record(fields) || !text(fields.name, 120) || !text(fields.hint, 120)) throw invalid();
      if (Object.keys(fields).some(field => !['name', 'hint'].includes(field))) throw invalid();
    }
    const notices = resource.notices;
    if (notices !== undefined && (!record(notices) ||
        !['library', 'scene'].every(key => text(notices[key], 2000)) ||
        Object.keys(notices).some(key => !['library', 'scene'].includes(key)))) throw invalid();
    if (Object.keys(resource).some(key => !['scenes', 'roles', 'notices'].includes(key))) throw invalid();
  }
}
export function validatePack(value: unknown, expectedId: string): Pack {
  if (!record(value) || value.version !== 1 || value.id !== expectedId || !id(value.id, 'pack') ||
      !text(value.title, 200) || !value.title.trim() || !text(value.description) || !text(value.author, 200) ||
      (value.franchise !== undefined && (!text(value.franchise, 200) || !value.franchise.trim())) ||
      (value.category !== undefined && !packCategories.some(category => category === value.category)) ||
      !Array.isArray(value.scenes) || value.scenes.length > 500) throw invalid();
  const ids = new Set<string>(), routes = new Set<string>();
  for (const scene of value.scenes) {
    if (!record(scene) || !id(scene.id, 'scene') || ids.has(scene.id) || !slug(scene.slug) ||
        (scene.routeSlug !== undefined && !slug(scene.routeSlug)) || routes.has(scene.routeSlug ?? scene.slug) ||
        !['title', 'english', 'note', 'source'].every(key => text(scene[key])) ||
        !['older-audience', 'younger-age-5', 'older-children', 'teens'].includes(String(scene.cohort)) ||
        (scene.level !== undefined && !levels.some(level => level === scene.level)) ||
        (scene.season !== undefined && (typeof scene.season !== 'number' || !Number.isSafeInteger(scene.season) || scene.season < 1)) ||
        !relativeContentPath(scene.manifest) || !text(scene.poster, 1000) ||
        !list(scene.tags, 32, 80) || !list(scene.quotes, 120, 300) ||
        typeof scene.source !== 'string' || !/^https:\/\//.test(scene.source)) throw invalid();
    ids.add(scene.id); routes.add(scene.routeSlug ?? scene.slug);
  }
  if (value.locales !== undefined) validateLocales(value.locales, ids);
  return value as Pack;
}
// The local authoring preview may use the same existing OSS assets as production.
const localPreview = (url: URL) => import.meta.env?.DEV && url.origin === globalThis.location?.origin && url.pathname.startsWith('/__content/');
const storageOrigin = (url: URL, base: URL) => url.origin === base.origin || localPreview(base) && url.origin === contentStorageOrigin;

// Pack assets use the catalog's storage origin; remote trackers and executable URLs cannot be imported.
export function storageUrl(path: string, base: string, extension: string): string {
  const root = new URL(base);
  const url = new URL(path, root);
  if ((url.protocol !== 'https:' && !localPreview(url)) || !storageOrigin(url, root) || url.search || url.hash || url.username || url.password ||
      !relativeContentPath(url.pathname.slice(1), extension)) throw invalid();
  return url.href;
}
class ContentRequestError extends Error {
  readonly retryable: boolean;
  constructor(cause: unknown, retryable = true) {
    super('errors.contentLoad', { cause });
    this.retryable = retryable;
  }
}
async function readJson(url: string, signal?: AbortSignal, max = 2 * 1024 * 1024, cache: RequestCache = 'default'): Promise<unknown> {
  let response: Response;
  try { response = await fetch(url, { signal, cache, credentials: 'omit', redirect: 'error' }); }
  catch (error) { throw new ContentRequestError(error); }
  if (!response.ok || Number(response.headers.get('content-length')) > max) {
    await response.body?.cancel();
    throw new ContentRequestError(new Error(response.ok ? 'Content exceeds its size limit' : `HTTP ${response.status}`),
      !response.ok && [408, 500, 502, 503, 504].includes(response.status));
  }
  const reader = response.body?.getReader();
  if (!reader) throw invalid();
  const decoder = new TextDecoder(); let body = '', bytes = 0;
  try {
    while (true) {
      const chunk = await reader.read().catch(error => { throw new ContentRequestError(error); });
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > max) { await reader.cancel(); throw invalid(); }
      body += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } finally { reader.releaseLock(); }
}
async function readCatalog(url: string, signal?: AbortSignal): Promise<unknown> {
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException('Catalog request timed out', 'TimeoutError')), 12000);
    const requestSignal = signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal;
    try { return await readJson(url, requestSignal, 2 * 1024 * 1024, 'no-cache'); }
    catch (error) {
      if (signal?.aborted || attempt >= 1 || !(error instanceof ContentRequestError) || !error.retryable) throw error;
    } finally { clearTimeout(timer); }
    await new Promise(resolve => setTimeout(resolve, 300));
  }
}
export async function loadContent(url: string, signal?: AbortSignal, requestUrl = url): Promise<ContentCatalog> {
  const catalogUrl = storageUrl(url, url, 'json');
  const value = await readCatalog(requestUrl === url ? catalogUrl : requestUrl, signal);
  const catalog = validateCatalog(value);
  if (!record(value) || !record(value.packData) || Object.keys(value.packData).length !== catalog.packs.length) throw invalid();
  const packData = value.packData;
  const packs = catalog.packs.map(entry => {
    const manifest = storageUrl(entry.manifest, catalogUrl, 'json');
    return { pack: validatePack(packData[entry.id], entry.id), manifest, uploader: entry.uploader, uploaderAccount: entry.uploaderAccount };
  });
  const clips: Clip[] = [], publishedPacks: PublishedPack[] = [], locales: PackLocales = {};
  const ids = new Set(), slugs = new Set(), routes = new Set();
  for (const { pack, manifest, uploader, uploaderAccount } of packs) {
    publishedPacks.push({ id: pack.id, title: pack.title, franchise: pack.franchise, ...(pack.category && { category: pack.category }), uploader, description: pack.description, author: pack.author,
      ...(uploaderAccount && { uploaderAccount }),
      sceneCount: pack.scenes.length, poster: pack.scenes[0] ? storageUrl(pack.scenes[0].poster, manifest, 'jpg') : undefined });
    const notices: Clip['notices'] = {};
    for (const [language, resource] of Object.entries(pack.locales ?? {})) {
      if (resource.notices) notices[language] = resource.notices;
    }
    for (const scene of pack.scenes) {
      if (ids.has(scene.id) || slugs.has(scene.slug) || routes.has(scene.routeSlug ?? scene.slug)) throw invalid();
      ids.add(scene.id); slugs.add(scene.slug); routes.add(scene.routeSlug ?? scene.slug);
      clips.push({ ...scene, packId: pack.id, notices, manifest: storageUrl(scene.manifest, manifest, 'json'), poster: storageUrl(scene.poster, manifest, 'jpg') });
    }
    for (const [language, resource] of Object.entries(pack.locales ?? {})) {
      const target = locales[language] ??= { scenes: {}, roles: {} };
      for (const field of ['scenes', 'roles'] as const) {
        if (Object.keys(resource[field]).some(key => Object.hasOwn(target[field], key))) throw invalid();
        Object.assign(target[field], resource[field]);
      }
    }
  }
  const featuredScene = clips.find(clip => clip.id === catalog.featuredSceneId);
  return { clips, packs: publishedPacks, locales, ...(featuredScene && { featuredScene }) };
}

export async function loadScene(clip: Clip, signal?: AbortSignal): Promise<PracticeScene> {
  let data: unknown;
  try { data = await readJson(clip.manifest, signal, 512 * 1024); }
  catch (error) { if (signal?.aborted) throw error; throw new Error('errors.sceneLoad'); }
  const scene = validateScene(data, new URL('.', clip.manifest).href);
  if (scene.id !== clip.id || scene.mediaBase && !storageOrigin(new URL(scene.mediaBase), new URL(clip.manifest))) throw new Error('errors.sceneInvalid');
  return scene;
}
