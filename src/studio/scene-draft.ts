import { contentStorageOrigin } from '../catalog';
import { preparePack, uploadLimits } from '../owner-upload';
import { validateScene, type Role, type Scene } from '../scene';

export const clipLimit = 20;
export const minimumWindow = 0.1;
export const roundTime = (value: number) => Math.round(value * 100) / 100;
export const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));
export const clock = (value: number) => {
  const ticks = Math.max(0, Math.round(value * 100));
  return `${Math.floor(ticks / 6000)}:${String(Math.floor(ticks / 100) % 60).padStart(2, '0')}.${String(ticks % 100).padStart(2, '0')}`;
};
export function id(prefix: 'scene' | 'pack' | 'role' | 'line') {
  return prefix + '_' + Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
}

export type Cue = { id: string; speaker: string; text: string; start: number; end: number };
export type Draft = {
  sceneId: string; packId: string; title: string; filename: string; sample: boolean;
  duration: number; start: number; end: number; lines: Cue[];
  source: string; attribution: string; licence: string; licenceUrl: string;
};

const sampleTitle = 'No, this is Patrick!';
const sampleSource = 'https://www.youtube.com/watch?v=dwifOuuMkfo';
const sampleVideo = contentStorageOrigin + '/clips/patrick/patrick-v1.mp4';
const previewUrl = 'https://parrotbook.com/';
const sampleLines: [string, string, number, number][] = [
  ['Caller', 'Is this the Krusty Krab?', 3, 4.95],
  ['Patrick', 'No, this is Patrick.', 4.95, 7.8],
  ['Caller', 'Is this the Krusty Krab?', 8.6, 10.7],
  ['Patrick', 'No! This is Patrick!', 10.7, 14.2],
];

export function newDraft(filename: string, duration: number, sample = false): Draft {
  const end = Math.min(clipLimit, duration);
  return {
    sceneId: id('scene'), packId: id('pack'), title: sample ? sampleTitle : filename.replace(/\.[^.]+$/, '').slice(0, 120),
    filename, sample, duration, start: 0, end,
    lines: sample ? sampleLines.filter(([, , start]) => start < end).map(([speaker, text, start, stop]) =>
      ({ id: id('line'), speaker, text, start, end: Math.min(stop, end) })) : [],
    source: sample ? sampleSource : '', attribution: sample ? 'Nickelodeon / Viacom' : '',
    licence: '', licenceUrl: '',
  };
}

export async function loadSample(signal: AbortSignal) {
  const response = await fetch(sampleVideo, { signal });
  if (!response.ok) throw new Error('creator.mediaError');
  return response.blob();
}

export function httpsUrl(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch { return false; }
}

export function hasPublishCredits(draft: Draft) {
  return !!draft.attribution.trim() && !!draft.licence.trim() && httpsUrl(draft.source) && httpsUrl(draft.licenceUrl);
}

export function lineBounds(draft: Draft, index: number, edge: 'start' | 'end') {
  const line = draft.lines[index];
  const lower = Math.max(draft.start, draft.lines[index - 1]?.end ?? draft.start);
  const upper = Math.min(draft.end, draft.lines[index + 1]?.start ?? draft.end);
  return edge === 'start'
    ? [lower, roundTime(Math.min(line.end, upper) - minimumWindow)] as const
    : [roundTime(Math.max(line.start, lower) + minimumWindow), upper] as const;
}

export function studioError(draft: Draft) {
  if (!draft.title.trim()) return 'creator.titleRequired';
  if (draft.source.trim() && !httpsUrl(draft.source) || draft.licenceUrl.trim() && !httpsUrl(draft.licenceUrl)) return 'creator.creditUrlError';
  if (roundTime(draft.end - draft.start) < minimumWindow || roundTime(draft.end - draft.start) > clipLimit) return 'creator.clipError';
  if (!draft.lines.length || draft.lines.some(line => !line.speaker.trim() || !line.text.trim())) return 'creator.lineRequired';
  if (new Set(draft.lines.map(line => line.speaker.trim())).size > 8) return 'creator.rolesError';
  if (draft.lines.some((line, index) => line.start < draft.start || line.end > draft.end ||
      roundTime(line.end - line.start) < minimumWindow || (index > 0 && line.start < draft.lines[index - 1].end))) return 'creator.lineRangeError';
}

function sceneManifest(draft: Draft, duration: number): Omit<Scene, 'base'> {
  const roles = new Map<string, Role>();
  const title = draft.title.trim();
  const lines = draft.lines.map(cue => {
    const name = cue.speaker.trim();
    let role = roles.get(name);
    if (!role) {
      role = { id: id('role'), name, label: '', hint: '' };
      roles.set(name, role);
    }
    return { id: cue.id, roleId: role.id, text: cue.text.trim(), hint: '', start: roundTime(cue.start - draft.start), end: roundTime(cue.end - draft.start) };
  });
  return {
    version: 1, id: draft.sceneId, title, description: '', duration, roles: [...roles.values()], lines,
    video: 'scene.mp4', poster: 'poster.jpg',
    credit: { title, source: draft.source.trim() || previewUrl, attribution: draft.attribution.trim(),
      licence: draft.licence.trim(), licenceUrl: draft.licenceUrl.trim() || previewUrl, changes: '' },
  };
}

export async function makeStudioPack(draft: Draft, video: Blob, poster: Blob, duration: number) {
  const manifest = sceneManifest(draft, duration);
  const scene = validateScene(manifest, '') as Scene;
  const slug = 'studio-' + draft.sceneId.slice('scene_'.length);
  const folder = `scenes/${slug}/`;
  const json = (value: unknown, name: string) => new File([JSON.stringify(value)], name, { type: 'application/json' });
  const pack = await preparePack([
    { path: 'pack.json', file: json({
      version: 1, id: draft.packId, title: scene.title, description: '', author: scene.credit.attribution || 'Parrotbook',
      scenes: [{ id: scene.id, slug, title: scene.title, english: scene.title, note: '', source: scene.credit.source,
        cohort: 'older-audience', poster: folder + 'poster.jpg', manifest: folder + 'scene.json',
        quotes: scene.lines.map(line => line.text), tags: [] }],
    }, 'pack.json') },
    { path: folder + 'scene.json', file: json(manifest, 'scene.json') },
    { path: folder + scene.video, file: new File([video], scene.video, { type: 'video/mp4' }) },
    { path: folder + scene.poster, file: new File([poster], scene.poster!, { type: 'image/jpeg' }) },
  ]);
  return { pack, scene, video, poster, slug, canUpload: !draft.sample && hasPublishCredits(draft) };
}
export type StudioPack = Awaited<ReturnType<typeof makeStudioPack>>;

export function validSource(file: File) {
  return file.size > 0 && file.size <= uploadLimits.media && /\.(mp4|webm|mov)$/i.test(file.name);
}
