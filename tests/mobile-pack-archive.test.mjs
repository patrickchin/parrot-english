import test from 'node:test';
import assert from 'node:assert/strict';
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js';
import { readPackArchive } from '../src/mobile/pack-archive.ts';
import { uploadLimits } from '../src/owner-upload.ts';

async function archive(files) {
  const writer = new ZipWriter(new BlobWriter());
  for (const [name, content] of Object.entries(files)) await writer.add(name, new TextReader(content), { useWebWorkers: false });
  return new File([await writer.close()], 'pack.zip');
}

test('mobile owner ZIPs preserve content paths and enforce the same pack file limits', async () => {
  for (const root of ['', 'My pack/']) {
    const selected = await readPackArchive(await archive({
      [`${root}pack.json`]: '{}', [`${root}clips/scene.json`]: '{"title":"Scene"}', [`${root}.DS_Store`]: 'ignored',
    }));
    assert.deepEqual(selected.map(({ path }) => path), ['pack.json', 'clips/scene.json']);
    assert.equal(await selected[1].file.text(), '{"title":"Scene"}');
  }
  await assert.rejects(readPackArchive(await archive({ 'pack.json': 'x'.repeat(uploadLimits.json + 1) })), { code: 'size' });
  await assert.rejects(readPackArchive(await archive({ 'pack.json': '{}', 'subfolder/unexpected.exe': 'x' })), { code: 'path' });
  await assert.rejects(readPackArchive(new File(['Not a ZIP'], 'pack.zip')));
});
