import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader } from '@zip.js/zip.js';
import { boundedBody, faceReferenceFilename, faceReferenceLimit } from '../server/worker.mjs';

const core = ['01-front.jpg', '02-left.jpg', '03-right.jpg'];
const filenames = new Set([...core, '04-up.jpg', '05-down.jpg']);
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const error = (code, status) => Response.json({ error: code }, { status, headers });

async function photoCount(bytes) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { useWebWorkers: false });
  try {
    const names = new Set();
    let size = 0;
    for await (const entry of reader.getEntriesGenerator()) {
      size += entry.uncompressedSize;
      if (!filenames.has(entry.filename) || names.has(entry.filename) || entry.directory || entry.symlink ||
          entry.encrypted || entry.compressionMethod !== 0 || size > bytes.length ||
          entry.uncompressedSize !== entry.compressedSize || entry.uncompressedSize < 5) return 0;
      const photo = await entry.getData(new Uint8ArrayWriter(), { checkSignature: true });
      if (photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff ||
          photo.at(-2) !== 0xff || photo.at(-1) !== 0xd9) return 0;
      names.add(entry.filename);
    }
    return core.every(name => names.has(name)) ? names.size : 0;
  } catch {
    return 0;
  } finally {
    await reader.close();
  }
}

const metadata = object => object?.size ? {
  count: Number(object.customMetadata.count), uploadedAt: object.uploaded.toISOString(), revision: object.httpEtag,
} : null;
const state = (accountId, object) => Response.json({ accountId, saved: metadata(object) }, { headers });

export async function handleFaceReferences(request, bucket, accountId, download) {
  const key = `face-references/${accountId}.zip`;
  if (download) {
    const object = await bucket.get(key);
    if (!object?.size) return error('not_found', 404);
    return new Response(object.body, { headers: {
      ...headers, 'Content-Type': 'application/zip', 'Content-Disposition': `attachment; filename="${faceReferenceFilename}"`,
    } });
  }

  const current = await bucket.head(key);
  if (request.method === 'GET') return state(accountId, current);
  const expected = request.headers.get('If-Match');
  if (expected !== (current?.size ? current.httpEtag : '"empty"')) return error('photos_changed', 409);
  if (request.method === 'DELETE' && !current?.size) return state(accountId, current);

  let bytes = new Uint8Array();
  let count = 0;
  if (request.method === 'PUT') {
    if (request.headers.get('Content-Type') !== 'application/zip') return error('invalid_archive', 415);
    const { body, tooLarge } = await boundedBody(request, faceReferenceLimit);
    if (tooLarge) return error('request_too_large', 413);
    count = body?.length ? await photoCount(body) : 0;
    if (!count) return error('invalid_archive', 400);
    bytes = body;
  }
  // An empty object deletes the photo bytes with the same revision check as an upload.
  const result = await bucket.put(key, bytes, {
    onlyIf: current ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' },
    customMetadata: { count: String(count) },
  });
  return result ? state(accountId, result) : error('photos_changed', 409);
}
