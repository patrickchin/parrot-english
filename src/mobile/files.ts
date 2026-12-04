import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { registerPlugin } from '@capacitor/core';

const NativeFiles = registerPlugin<{
  save(options: { path: string }): Promise<{ saved: boolean }>;
  upload(options: { id: string; path: string; url: string; headers: Record<string, string> }): Promise<{ status: number }>;
  cancelUpload(options: { id: string }): Promise<void>;
  addListener(event: 'uploadProgress', callback: (data: { id: string; bytes: number }) => void): Promise<{ remove(): Promise<void> }>;
}>('ParrotbookFiles');

const folder = 'parrotbook-files';
const chunkSize = 1024 * 1024;

async function erase(path: string) {
  await Filesystem.rmdir({ path, directory: Directory.Cache, recursive: true }).catch(() => {});
}

function readBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',', 2)[1] ?? '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function stage(file: Blob, filename: string, signal?: AbortSignal) {
  // Each action has its own directory. The original filename is retained for
  // Files and share recipients, and cleanup can never affect a different action.
  const directory = `${folder}/${crypto.randomUUID()}`;
  const extension = filename.match(/\.[a-z0-9]{1,5}$/i)?.[0] ?? '';
  const name = filename.slice(0, filename.length - extension.length).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-');
  const path = `${directory}/${Array.from(name).slice(0, 60).join('') || 'parrotbook'}${extension}`;
  try {
    signal?.throwIfAborted();
    await Filesystem.writeFile({ path, data: await readBase64(file.slice(0, chunkSize)), directory: Directory.Cache, recursive: true });
    for (let offset = chunkSize; offset < file.size; offset += chunkSize) {
      signal?.throwIfAborted();
      await Filesystem.appendFile({ path, data: await readBase64(file.slice(offset, offset + chunkSize)), directory: Directory.Cache });
    }
    signal?.throwIfAborted();
    return { path, directory, uri: (await Filesystem.getUri({ path, directory: Directory.Cache })).uri };
  } catch (error) {
    await erase(directory);
    throw error;
  }
}

export async function cleanSharedFiles() {
  try {
    const list = await Filesystem.readdir({ path: folder, directory: Directory.Cache });
    await Promise.all(list.files.filter(file => Date.now() - file.mtime > 24 * 60 * 60 * 1000).map(file => erase(`${folder}/${file.name}`)));
  } catch { /* The export cache does not exist before the first export. */ }
}

export async function saveFile(file: Blob, filename: string): Promise<boolean> {
  const { path, directory } = await stage(file, filename);
  try { return (await NativeFiles.save({ path })).saved; }
  finally { await erase(directory); }
}

export async function shareFile(file: File) {
  const { uri, directory } = await stage(file, file.name);
  try { await Share.share({ files: [uri] }); }
  catch (error) {
    await erase(directory);
    if (/cancel/i.test((error as Error)?.message ?? '')) return false;
    throw error;
  }
  // Android receivers can read the URI after the share chooser has closed.
  return true;
}

export async function uploadFile(file: File, url: string, headers: Record<string, string>, signal: AbortSignal, progress?: (bytes: number) => void) {
  const { directory, path } = await stage(file, file.name, signal);
  const id = crypto.randomUUID();
  let listener: Awaited<ReturnType<typeof NativeFiles.addListener>> | undefined;
  const abort = () => { void NativeFiles.cancelUpload({ id }).catch(() => {}); };
  try {
    if (progress) listener = await NativeFiles.addListener('uploadProgress', event => { if (event.id === id && !signal.aborted) progress(event.bytes); });
    signal.throwIfAborted();
    signal.addEventListener('abort', abort, { once: true });
    const { status } = await NativeFiles.upload({ id, path, url, headers });
    signal.throwIfAborted();
    return status >= 200 && status < 300;
  } finally {
    signal.removeEventListener('abort', abort);
    await listener?.remove().catch(() => {});
    await erase(directory);
  }
}
