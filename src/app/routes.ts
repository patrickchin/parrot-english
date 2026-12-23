import type { Clip } from '../content-pack';
import { languagePath, pathLanguage, type Language } from '../locale';
import { generatePath, matchRoutes } from 'react-router';

export const pageRoutes = [
  { id: 'home', path: '/:language' },
  { id: 'library', path: '/:language/library/:folder' },
  { id: 'packs', path: '/:language/packs' },
  { id: 'pack', path: '/:language/packs/:packId' },
  { id: 'owner-studio', path: '/:language/owner/studio' },
  { id: 'owner', path: '/:language/owner/packs' },
  { id: 'share', path: '/:language/s/:shareId' },
  { id: 'download', path: '/:language/download' },
  { id: 'dubs', path: '/:language/dubs' },
  { id: 'account', path: '/:language/account' },
  { id: 'speaking', path: '/:language/speaking' },
  { id: 'scene', path: '/:language/scenes/:sceneName' },
  { id: 'dub', path: '/:language/scenes/:sceneName/dubs/:draftId' },
  { id: 'not-found', path: '*' },
];

export const libraryPath = (folder: string, language: Language) => languagePath(generatePath('/library/:folder', { folder: encodeURIComponent(folder) }), language);
export const downloadPath = (language: Language) => languagePath('/download', language);
export const dubsPath = (language: Language) => languagePath('/dubs', language);
export const accountPath = (language: Language) => languagePath('/account', language);
export const createAccountPath = (language: Language) => `${accountPath(language)}?mode=create`;
export const speakingPath = (language: Language) => languagePath('/speaking', language);
export const packsPath = (language: Language) => languagePath('/packs', language);
export const browseCategoryPath = (category: 'shows' | 'memes', language: Language) => `${packsPath(language)}?category=${category}`;
export const ownerStudioPath = (language: Language) => languagePath('/owner/studio', language);
export const ownerPacksPath = (language: Language) => languagePath('/owner/packs', language);
export const packPath = (id: string, language: Language) => languagePath(generatePath('/packs/:packId', { packId: encodeURIComponent(id) }), language);
export const scenePath = (slug: string, draftId?: string, language: Language = 'zh-CN', clips: readonly Clip[] = []) => {
  const clip = clips.find(clip => clip.slug === slug);
  const sceneName = encodeURIComponent(clip?.routeSlug ?? slug);
  return languagePath(draftId
    ? generatePath('/scenes/:sceneName/dubs/:draftId', { sceneName, draftId: encodeURIComponent(draftId) })
    : generatePath('/scenes/:sceneName', { sceneName }), language);
};

export function readRoute(href: string, clips: readonly Clip[] = []) {
  const url = new URL(href, 'https://parrotbook.invalid');
  const match = matchRoutes(pageRoutes, url.pathname)?.at(-1);
  const params = match?.params ?? {};
  const clip = clips.find(clip => (clip.routeSlug ?? clip.slug) === params.sceneName);
  const route = match?.route.id;
  const sceneRoute = (route === 'scene' || route === 'dub') && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(params.sceneName ?? '');
  const packRoute = route === 'pack' && /^pack_[A-Za-z0-9_-]{1,80}$/.test(params.packId ?? '');
  const shareRoute = route === 'share' && /^shr_[A-Za-z0-9_-]{24}$/.test(params.shareId ?? '');
  return {
    shareId: shareRoute ? params.shareId : undefined,
    page: shareRoute ? 'share' : route === 'download' || route === 'dubs' || route === 'account' || route === 'speaking' || route === 'owner' || route === 'owner-studio' || route === 'packs' ? route : packRoute ? 'pack' : sceneRoute ? 'scene' : route === 'home' || route === 'library' && params.folder === 'all' ? 'library' : 'not-found',
    directory: route === 'home',
    language: pathLanguage(url.pathname) ?? 'zh-CN',
    slug: clip?.slug ?? (sceneRoute ? params.sceneName! : ''),
    draftId: sceneRoute ? params.draftId : undefined,
    resume: sceneRoute && url.searchParams.get('resume') === '1',
    packId: packRoute ? params.packId : sceneRoute && clip?.packId === url.searchParams.get('pack') ? clip.packId : undefined,
    folder: 'all',
  };
}
