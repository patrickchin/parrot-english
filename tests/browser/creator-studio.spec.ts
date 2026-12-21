import { test, expect, catalogUrl } from './fixtures';
import { validateScene } from '../../src/scene';
import { validatePack } from '../../src/content-pack';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir } from 'node:fs/promises';

const owner = { id: 'usr_creatorFixture', canPublish: true };
const studioPath = '/en/owner/studio';
const sample = 'content/media/sintel/search-v1.mp4';
const uploadId = 'upl_creatorFixture';

test('guests and regular learners cannot open the creator', async ({ page }) => {
  let account: typeof owner | null = null;
  await page.route('**/api/account', route => route.fulfill({ json: { account } }));
  await page.goto(studioPath);
  await expect(page.getByText('Sign in to manage packs.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose video' })).toHaveCount(0);
  account = { ...owner, canPublish: false };
  await page.reload();
  await expect(page.getByText('Only publishers can manage packs.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Create a scene' })).toHaveCount(0);
  await page.goto('/en/owner/packs');
  await expect(page.getByRole('link', { name: 'Create a scene' })).toHaveCount(0);
});

test('an admin can save, preview and upload the same trimmed scene', async ({ page }, info) => {
  const files = new Map<string, Buffer>();
  let starts = 0;
  let didPublish = false;
  let previewHash = '';
  await page.route('**/api/account', route => route.fulfill({ json: { account: owner } }));
  await page.route('**/api/packs?view=manage', route => route.fulfill({ json: { packs: [], featuredSceneId: null } }));
  await page.route('**/api/packs/uploads', route => {
    starts++;
    expect(route.request().headers()['x-parrotbook-account']).toBe(owner.id);
    const { files } = route.request().postDataJSON() as { files: { path: string; type: string }[] };
    return route.fulfill({ json: { id: uploadId, uploads: files.map(file => ({
      path: file.path, url: new URL(`uploads/${uploadId}/files/${file.path}?signature=test`, catalogUrl).href,
      headers: { 'Content-Type': file.type, 'x-oss-object-acl': 'private' },
    })) } });
  });
  await page.addInitScript(() => {
    const open = XMLHttpRequest.prototype.open;
    const send = XMLHttpRequest.prototype.send;
    const sent = new Map<string, Promise<ArrayBuffer>>();
    Object.assign(window, { creatorUploads: sent });
    const paths = new WeakMap<XMLHttpRequest, string>();
    XMLHttpRequest.prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, async: boolean = true, username?: string | null, password?: string | null) {
      paths.set(this, String(url));
      return open.call(this, method, url, async, username, password);
    };
    XMLHttpRequest.prototype.send = function (...args: Parameters<typeof send>) {
      const [body] = args;
      if (body instanceof Blob) sent.set(paths.get(this)!, body.arrayBuffer());
      return send.apply(this, args);
    };
  });
  await page.route(`**/content/uploads/${uploadId}/files/**`, async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'PUT', 'Access-Control-Allow-Headers': 'content-type,x-oss-object-acl' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    const url = request.url();
    const path = new URL(url).pathname.split('/files/')[1];
    expect(request.headers()['x-oss-object-acl']).toBe('private');
    const bytes = request.postDataBuffer() ?? Buffer.from(await page.evaluate(async key => {
      const uploads = (window as unknown as { creatorUploads: Map<string, Promise<ArrayBuffer>> }).creatorUploads;
      const data = await uploads.get(key);
      if (!data) throw new Error('Missing upload body');
      return [...new Uint8Array(data)];
    }, url));
    files.set(path, bytes);
    return route.fulfill({ status: 200, headers });
  });
  await page.route(`**/api/packs/uploads/${uploadId}/publish`, async route => {
    didPublish = true;
    expect(files.size).toBe(4);
    const manifest = JSON.parse(files.get('pack.json')!.toString());
    const pack = validatePack(manifest, manifest.id);
    const [summary] = pack.scenes;
    const scene = validateScene(JSON.parse(files.get(summary.manifest)!.toString()), '');
    expect(scene.title).toBe('A short thank you');
    expect(scene.duration).toBeLessThan(20);
    expect(scene.lines.map(({ text }) => text)).toEqual(['Thank you.']);
    expect(scene.credit.attribution).toBe('Studio test author');
    const uploaded = files.get(summary.manifest.replace('scene.json', 'scene.mp4'))!;
    expect((await import('node:crypto')).createHash('sha256').update(uploaded).digest('hex')).toBe(previewHash);
    await route.fulfill({ json: { id: pack.id, title: pack.title, sceneCount: 1, manifest: new URL(`packs/${pack.id}/pack.json`, catalogUrl).href } });
  });

  await page.goto('/en/owner/packs');
  await page.getByRole('main').getByRole('link', { name: 'Create a scene', exact: true }).click();
  const choose = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose video', exact: true }).click();
  await (await choose).setFiles(sample);
  await expect(page.getByRole('button', { name: 'Edit scene', exact: false })).toHaveAttribute('aria-current', 'step');
  const editor = page.getByRole('region', { name: 'Video editor' });
  const inspector = page.getByRole('complementary', { name: 'Dialogue' });
  await expect(editor).toBeVisible();
  await expect(inspector).toBeVisible();
  await page.getByRole('slider', { name: 'Set clip end' }).press('ArrowLeft');
  await expect(page.getByRole('slider', { name: 'Set clip end' })).toHaveAttribute('aria-valuenow', '19.9');
  await page.getByRole('slider', { name: 'Set clip start' }).press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Set clip start' })).toHaveAttribute('aria-valuenow', '0.1');
  await page.getByRole('slider', { name: 'Timeline playhead' }).press('Home');
  await page.getByRole('button', { name: 'Add line at playhead' }).click();
  await inspector.getByRole('textbox', { name: 'Scene title' }).fill('A short thank you');
  await inspector.getByRole('textbox', { name: 'Speaker for line 1' }).fill('Sintel');
  await inspector.getByRole('textbox', { name: 'Text for line 1' }).fill('Thank you.');
  await page.getByRole('slider', { name: 'Line 1 end' }).press('ArrowRight');
  await expect(page.getByRole('slider', { name: 'Line 1 end' })).toHaveAttribute('aria-valuenow', '2.2');
  await page.getByText('Collection credits', { exact: true }).click();
  await inspector.getByLabel('Source URL', { exact: true }).fill('https://durian.blender.org/');
  await inspector.getByLabel('Creator or rights holder').fill('Studio test author');
  await inspector.getByLabel('Licence or permission', { exact: true }).fill('CC BY 3.0');
  await inspector.getByLabel('Licence or permission URL', { exact: true }).fill('https://creativecommons.org/licenses/by/3.0/');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(inspector.getByRole('status')).toHaveText('Draft saved on this device.');
  await page.reload();
  await expect(inspector.getByRole('textbox', { name: 'Text for line 1' })).toHaveValue('Thank you.');
  if (info.project.name === 'chromium') {
    const folder = join(homedir(), 'Pictures', 'Screenshots', 'Codex', 'parrot-english');
    await mkdir(folder, { recursive: true });
    await page.screenshot({ path: join(folder, 'admin-scene-studio.png') });
  }

  await inspector.getByRole('button', { name: 'Preview & upload' }).click();
  await expect(page.getByRole('heading', { name: 'A short thank you' })).toBeVisible({ timeout: 20_000 });
  const video = page.getByLabel('A short thank you', { exact: false }).and(page.locator('video'));
  await expect(video).toHaveAttribute('src', /^blob:/);
  previewHash = await video.evaluate(async element => {
    const data = await fetch((element as HTMLVideoElement).src).then(response => response.arrayBuffer());
    const hash = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(hash)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  });
  const upload = page.getByRole('button', { name: 'Upload collection', exact: true });
  await expect(upload).toBeEnabled();
  if (info.project.name === 'chromium') {
    await page.mouse.move(0, 0);
    await page.screenshot({ path: join(homedir(), 'Pictures', 'Screenshots', 'Codex', 'parrot-english', 'admin-scene-upload-preview.png') });
  }
  expect(starts).toBe(0);
  await upload.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Upload and publish', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open published collection' })).toBeVisible({ timeout: 15_000 });
  expect(didPublish).toBe(true);
  expect(starts).toBe(1);
});
