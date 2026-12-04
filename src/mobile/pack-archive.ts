import { BlobReader, BlobWriter, ZipReader, type FileEntry } from '@zip.js/zip.js';
import { relativeContentPath } from '../content-pack.ts';
import { OwnerUploadError, packFileLimit, uploadLimits } from '../owner-upload.ts';

export async function readPackArchive(file: File) {
  if (file.size > uploadLimits.total) throw new OwnerUploadError('size');
  const zip = new ZipReader(new BlobReader(file));
  try {
    const files: FileEntry[] = [];
    let bytes = 0;
    let metadata = 0;
    let entryCount = 0;
    for await (const entry of zip.getEntriesGenerator()) {
      if (++entryCount > uploadLimits.files * 4) throw new OwnerUploadError('size');
      if (entry.symlink || entry.encrypted) throw new OwnerUploadError('path', entry.filename);
      if (entry.directory || entry.filename.startsWith('__MACOSX/') || entry.filename.split('/').at(-1) === '.DS_Store') continue;
      if (files.length >= uploadLimits.files) throw new OwnerUploadError('size');
      files.push(entry);
    }
    const manifest = files.find(entry => entry.filename === 'pack.json') ?? files.find(entry => /^[^/]+\/pack\.json$/.test(entry.filename));
    if (!manifest) throw new OwnerUploadError('missing', 'pack.json');
    const root = manifest.filename.slice(0, -'pack.json'.length);
    if (root === '../' || root === './' || /[\\\u0000-\u001f]/.test(root)) throw new OwnerUploadError('path', root);
    const paths = new Set<string>();
    const entries = files.map(entry => {
      const path = entry.filename.slice(root.length);
      if (!entry.filename.startsWith(root) || !relativeContentPath(path, 'json|mp4|m4a|jpg') || paths.has(path)) throw new OwnerUploadError('path', entry.filename);
      paths.add(path);
      const size = entry.uncompressedSize;
      bytes += size;
      if (path.endsWith('.json')) metadata += size;
      if (!Number.isSafeInteger(size) || size < 0 || size > packFileLimit(path) || bytes > uploadLimits.total || metadata > uploadLimits.metadata) throw new OwnerUploadError('size', path);
      return { path, entry };
    });
    const unpacked = [];
    for (const { path, entry } of entries) {
      // zip.js limits writes to the declared size and verifies it and the CRC on close.
      const blob = await entry.getData(new BlobWriter(), { useWebWorkers: false, checkSignature: true });
      if (blob.size !== entry.uncompressedSize) throw new OwnerUploadError('size', path);
      unpacked.push({ path, file: new File([blob], path.split('/').at(-1)!) });
    }
    return unpacked;
  } finally { await zip.close(); }
}
