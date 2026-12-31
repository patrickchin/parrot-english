import type { Shot } from './capture';
import { characterSheetName } from './expression-sheet';
import { poses, type PoseId } from './pose';

export type Reference = Shot & { url: string };
export type References = Partial<Record<PoseId, Reference>>;
export const scanArchiveName = 'face-scan.zip';

export function referenceName(id: PoseId) {
  return `${String(poses.findIndex(pose => pose.id === id) + 1).padStart(2, '0')}-${id}.jpg`;
}

export async function archive(references: References, sheet?: Blob) {
  const { BlobReader, BlobWriter, ZipWriter } = await import('@zip.js/zip.js');
  const zip = new ZipWriter(new BlobWriter('application/zip'), { useWebWorkers: false, level: 0 });
  for (const pose of poses) {
    const shot = references[pose.id];
    if (shot) await zip.add(referenceName(pose.id), new BlobReader(shot.blob));
  }
  if (sheet) await zip.add(characterSheetName, new BlobReader(sheet));
  return zip.close();
}
