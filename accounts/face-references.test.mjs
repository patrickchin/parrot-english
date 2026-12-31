import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import test from 'node:test';
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from '@zip.js/zip.js';
import { createWorker, faceReferenceDownload, faceReferenceLimit, faceReferencePath } from '../server/worker.mjs';
import { createDatabase } from './node-database.mjs';
import { createAccountsService } from './service.mjs';

const origin = 'https://parrotbook.test';
const core = ['01-front.jpg', '02-left.jpg', '03-right.jpg'];
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aW4YAAAAASUVORK5CYII=', 'base64');

async function archive(names, sheet = png) {
  const zip = new ZipWriter(new Uint8ArrayWriter(), { level: 0, useWebWorkers: false });
  const jpeg = new Uint8Array(48 * 1024);
  jpeg.set([0xff, 0xd8, 0xff]);
  jpeg.set([0xff, 0xd9], jpeg.length - 2);
  for (const name of names) await zip.add(name, new Uint8ArrayReader(jpeg));
  if (sheet) await zip.add('character-sheet.png', new Uint8ArrayReader(sheet));
  return zip.close();
}

test('private scans save angles and the sheet atomically and remain isolated, versioned, and deletable', async t => {
  const database = createDatabase();
  t.after(() => database.db.destroy());
  const entries = new Map();
  const bucket = {
    async head(key) { return entries.get(key) ?? null; },
    async get(key) { return entries.get(key) ?? null; },
    async put(key, body, { onlyIf, customMetadata }) {
      const current = entries.get(key);
      if (current ? onlyIf.etagMatches !== current.etag : onlyIf.etagDoesNotMatch !== '*') return null;
      const etag = createHash('sha256').update(body).digest('hex');
      const item = { body, size: body.length, etag, httpEtag: `"${etag}"`, uploaded: new Date(), customMetadata };
      entries.set(key, item);
      return item;
    },
  };
  const service = createAccountsService({
    database, origin, secret: randomBytes(32).toString('base64url'), passwordSignIn: true, faceReferences: bucket,
  });
  await service.migrate();
  const worker = createWorker({}, null, { boundAccountOrigin: origin });
  const call = (path, options = {}) => worker.fetch(new Request(origin + path, options), null, { ACCOUNTS: service });

  async function register(username) {
    const options = {
      method: 'POST', body: JSON.stringify({ username, password: 'test password' }),
      headers: { Origin: origin, 'Content-Type': 'application/json' },
    };
    assert.equal((await call('/api/account/register', options)).status, 200);
    const response = await call('/api/account/password', options);
    assert.equal(response.status, 200);
    const cookie = response.headers.getSetCookie()[0].split(';')[0];
    const { accountId, saved } = await (await call(faceReferencePath, { headers: { Cookie: cookie } })).json();
    assert.equal(saved, null);
    return { Cookie: cookie, 'X-Parrotbook-Account': accountId };
  }

  const first = await register('first');
  const second = await register('second');
  const photos = await archive(core);
  const put = (body, revision = '"empty"', headers = {}) => call(faceReferencePath, {
    method: 'PUT', body,
    headers: { ...first, Origin: origin, 'If-Match': revision, 'Content-Type': 'application/zip', ...headers },
  });
  assert.equal((await call(faceReferencePath)).status, 401);
  assert.equal((await put(photos, '"empty"', { Origin: 'https://another.test' })).status, 403);
  assert.equal((await put(photos, '"empty"', { 'X-Parrotbook-Account': second['X-Parrotbook-Account'] })).status, 409);
  assert.equal((await put(new Uint8Array(faceReferenceLimit + 1))).status, 413);
  assert.equal((await put(await archive(['01-front.jpg', '02-left.jpg', '../03-right.jpg']))).status, 400);
  const priorAngles = await archive(core, null);
  assert.equal((await put(priorAngles)).status, 400);
  assert.equal((await put(await archive(core, new Uint8Array(64)))).status, 400);

  const previous = await bucket.put(`face-references/${first['X-Parrotbook-Account']}.zip`, priorAngles, {
    onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { count: '3' },
  });
  assert.deepEqual(await (await call(faceReferenceDownload, { headers: first })).bytes(), priorAngles);
  const { saved: earlier } = await (await call(faceReferencePath, { headers: first })).json();
  assert.equal(earlier.includesSheet, false);
  const storedResponse = await put(photos, previous.httpEtag);
  assert.equal(storedResponse.status, 200);
  const { saved } = await storedResponse.json();
  assert.equal(saved.count, 3);
  assert.equal(saved.includesSheet, true);
  assert.equal((await put(photos)).status, 409);
  assert.equal((await call(faceReferenceDownload)).status, 401);
  assert.equal((await call(faceReferenceDownload, { headers: second })).status, 404);
  const download = await call(faceReferenceDownload, { headers: first });
  assert.equal(download.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(download.headers.get('Content-Disposition'), 'attachment; filename="face-scan.zip"');
  assert.deepEqual(await download.bytes(), photos);

  const replacement = await put(await archive([...core, '04-up.jpg']), saved.revision);
  assert.equal(replacement.status, 200);
  const { saved: updated } = await replacement.json();
  assert.equal(updated.count, 4);
  const remove = revision => call(faceReferencePath, {
    method: 'DELETE', headers: { ...first, Origin: origin, 'If-Match': revision },
  });
  assert.equal((await remove(saved.revision)).status, 409);
  assert.equal((await (await remove(updated.revision)).json()).saved, null);
  assert.equal((await call(faceReferenceDownload, { headers: first })).status, 404);
  assert.equal([...entries.values()][0].size, 0);
  assert.equal((await put(photos)).status, 200);

  const sheetPath = faceReferencePath + '/sheet';
  const standaloneSheet = await call(sheetPath, {
    method: 'PUT', body: png,
    headers: { ...first, Origin: origin, 'If-Match': '"empty"', 'Content-Type': 'image/png' },
  });
  assert.equal(standaloneSheet.status, 404);
  await bucket.put(`character-sheets/${first['X-Parrotbook-Account']}.png`, png, {
    onlyIf: { etagDoesNotMatch: '*' }, customMetadata: { count: '1' },
  });
  const sheetDownload = await call(sheetPath + '/download', { headers: first });
  assert.equal(sheetDownload.headers.get('Cache-Control'), 'private, no-store');
  assert.equal(sheetDownload.headers.get('Content-Type'), 'image/png');
  assert.equal(sheetDownload.headers.get('Content-Disposition'), 'attachment; filename="character-sheet.png"');
  assert.deepEqual(Buffer.from(await sheetDownload.bytes()), png);
  assert.equal((await call(sheetPath + '/download', { headers: second })).status, 404);
  assert.equal((await call(sheetPath + '/download')).status, 401);
  assert.deepEqual(await (await call(faceReferenceDownload, { headers: first })).bytes(), photos);
});
