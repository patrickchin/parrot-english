import { readFile } from 'node:fs/promises';
import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { expect, test, type Page } from '@playwright/test';

async function mockCamera(page: Page, denyFirst = false) {
  await page.addInitScript(denyFirst => {
    let tracks: MediaStreamTrack[] = [];
    let starts = 0;
    let trackingAllowed = !denyFirst;
    let onTrackingAllowed: (() => void) | undefined;
    Object.defineProperty(window, 'faceScanFixture', {
      value: {
        yaw: 0, pitch: 0, faces: 1,
        get recording() { return tracks.some(track => track.readyState === 'live'); },
        get cameraRequests() { return starts; },
        allowTracking() {
          trackingAllowed = true;
          onTrackingAllowed?.();
          onTrackingAllowed = undefined;
        },
      },
    });
    const browser = window as typeof window & { faceScanFixture: { yaw: number; pitch: number; faces: number } };
    Object.defineProperty(navigator, 'mediaDevices', { value: { async getUserMedia(constraints?: MediaStreamConstraints) {
      if (constraints?.audio !== false) throw new Error('Face scan asked for audio');
      if (starts++ === 0 && denyFirst) throw new DOMException('Camera denied', 'NotAllowedError');
      const canvas = document.createElement('canvas');
      canvas.width = 640;
      canvas.height = 640;
      const context = canvas.getContext('2d')!;
      let ticks = 0;
      const stream = canvas.captureStream(30);
      const running = stream.getTracks();
      tracks = running;
      const timer = setInterval(() => {
        if (running.every(track => track.readyState === 'ended')) {
          clearInterval(timer);
          return;
        }
        context.fillStyle = ticks++ % 2 ? '#55739a' : '#55749a';
        context.fillRect(0, 0, canvas.width, canvas.height);
      }, 34);
      return stream;
    } } });
    class FixtureTracker {
      onmessage?: (event: { data: object }) => void;
      constructor() {
        const ready = () => setTimeout(() => this.onmessage?.({ data: { type: 'ready' } }), 0);
        if (trackingAllowed) ready();
        else onTrackingAllowed = ready;
      }
      terminate() { this.onmessage = undefined; }
      postMessage({ frame }: { frame: ImageBitmap }) {
        frame.close();
        const { yaw, pitch, faces } = browser.faceScanFixture;
        setTimeout(() => this.onmessage?.({
          data: { type: 'reading', value: { count: faces, face: faces === 1 ? {
            x: .5, y: .5, width: .38, height: .50, light: 115, roll: 0, yaw, pitch, eyes: { x: .5, y: .42, span: .2 },
          } : undefined } },
        }), 0);
      }
    }
    window.Worker = FixtureTracker as unknown as typeof Worker;
    // OffscreenCanvas isn't needed by the fake tracker used in this browser test.
    if (!window.OffscreenCanvas) Object.defineProperty(window, 'OffscreenCanvas', { value: class {} });
  }, denyFirst);
}

test('one face scan automatically captures angles and expressions, then reviews and saves both results', async ({ page, browserName }) => {
  test.setTimeout(80000);
  const requests: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'GET') requests.push(request.url());
  });
  await mockCamera(page, true);
  async function angle(yaw: number, pitch = 0, faces = 1) {
    await page.evaluate(values => Object.assign(Reflect.get(window, 'faceScanFixture'), values), { yaw, pitch, faces });
  }
  const recording = () => page.evaluate(() => Reflect.get(window, 'faceScanFixture').recording as boolean);

  await page.goto('/face-scan');
  await expect(page.getByRole('heading', { name: 'Face scan' })).toBeVisible();
  await page.getByRole('button', { name: 'Start scan' }).click();
  await expect(page.getByRole('status')).toContainText('Allow camera access');
  await angle(0, 0, 2);
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('status')).toContainText('Preparing face tracking');
  const spinnerOffsets = await page.evaluate(async () => {
    const [animation] = document.getAnimations();
    const spinner = (animation.effect as KeyframeEffect).target!;
    const lens = spinner.parentElement!.getBoundingClientRect();
    animation.pause();
    await animation.ready;
    return [0, 187.5, 375, 562.5].map(time => {
      animation.currentTime = time;
      const ring = spinner.getBoundingClientRect();
      return Math.hypot(ring.left + ring.width / 2 - lens.left - lens.width / 2,
        ring.top + ring.height / 2 - lens.top - lens.height / 2);
    });
  });
  expect(Math.max(...spinnerOffsets)).toBeLessThan(1);
  await page.evaluate(() => Reflect.get(window, 'faceScanFixture').allowTracking());
  await expect(page.getByRole('status')).toContainText('Keep just your face in view');
  await expect(page.getByText('Angle 1 of 3')).toBeVisible();
  await angle(0);
  await expect(page.getByRole('heading', { name: 'Turn to your left' })).toBeVisible();
  await page.getByRole('button', { name: 'Pause scan' }).click();
  await expect.poll(recording).toBe(false);
  await expect(page.getByText('1 of 12 captured')).toBeVisible();

  await angle(-32);
  await page.getByRole('button', { name: 'Resume scan' }).click();
  await expect(page.getByRole('status')).toContainText('Turn the other way');
  await angle(32);
  await expect(page.getByRole('heading', { name: 'Turn to your right' })).toBeVisible();
  const cameraRequests = () => page.evaluate(() => Reflect.get(window, 'faceScanFixture').cameraRequests as number);
  const angleSession = await cameraRequests();
  await angle(-32);
  await expect(page.getByRole('heading', { name: 'Neutral', exact: true })).toBeVisible();
  await expect(page.getByRole('status')).toContainText('Face the camera directly');
  await angle(0, 0, 2);
  await expect(page.getByRole('status')).toContainText('Keep just your face in view');
  await angle(0);
  for (const label of ['Neutral', 'Soft smile', 'Big smile', 'Laughing', 'Surprised', 'Skeptical', 'Concerned', 'Sad', 'Annoyed']) {
    await expect(page.getByRole('heading', { name: label, exact: true })).toBeVisible();
  }
  await expect(page.getByRole('heading', { name: 'Your face scan' })).toBeVisible();
  expect(await cameraRequests()).toBe(angleSession);
  await expect.poll(recording).toBe(false);
  expect(requests).toEqual([]);
  await verifyExpressionReview(page);

  await page.getByRole('button', { name: 'Angle photos', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Download all 3 photos' })).toBeVisible();
  await expect.poll(recording).toBe(false);
  await page.getByRole('button', { name: 'Add chin angles' }).click();
  await expect(page.getByRole('heading', { name: 'Lift your chin' })).toBeVisible();
  await angle(0, -20);
  await expect(page.getByRole('heading', { name: 'Lower your chin' })).toBeVisible();
  await angle(0, 20);
  await expect(page.getByRole('heading', { name: 'Your face scan' })).toBeVisible();
  await expect.poll(recording).toBe(false);

  await page.getByRole('button', { name: 'View right photo' }).click();
  const right = page.getByRole('img', { name: 'Right face reference' });
  const oldPhoto = await right.getAttribute('src');
  await page.getByRole('button', { name: 'Retake right' }).click();
  await expect(page.getByRole('heading', { name: 'Turn to your right' })).toBeVisible();
  await angle(-31);
  await expect(right).toBeVisible();
  await expect(right).not.toHaveAttribute('src', oldPhoto!);

  const jpeg = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Save this photo' }).click();
  expect((await jpeg).suggestedFilename()).toBe('03-right.jpg');
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download all 5 photos' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('face-references.zip');
  const original = await readFile((await file.path())!);
  const zip = new ZipReader(new BlobReader(new Blob([original])));
  const entries = await zip.getEntries();
  expect(entries.map(entry => entry.filename)).toEqual(['01-front.jpg', '02-left.jpg', '03-right.jpg', '04-up.jpg', '05-down.jpg']);
  for (const entry of entries) {
    if (entry.directory) throw new Error('Unexpected directory in face scan ZIP');
    const photo = await entry.getData(new BlobWriter(), { useWebWorkers: false });
    expect(Array.from(new Uint8Array(await photo.slice(0, 3).arrayBuffer()))).toEqual([0xff, 0xd8, 0xff]);
  }
  await zip.close();
  expect(requests).toEqual([]);

  await page.getByRole('button', { name: 'Character sheet', exact: true }).click();
  const sheetDownload = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download sheet', exact: true }).click();
  const sheet = await readFile((await (await sheetDownload).path())!);
  const completeDownload = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download full scan' }).click();
  const complete = await completeDownload;
  expect(complete.suggestedFilename()).toBe('face-scan.zip');
  const bundle = await readFile((await complete.path())!);
  const bundleZip = new ZipReader(new BlobReader(new Blob([bundle])));
  const bundled = await bundleZip.getEntries();
  expect(bundled.map(entry => entry.filename)).toEqual([...entries.map(entry => entry.filename), 'character-sheet.png']);
  const bundledSheet = bundled.at(-1)!;
  if (bundledSheet.directory) throw new Error('Expected the character sheet PNG');
  expect(Buffer.from(await (await bundledSheet.getData(new BlobWriter())).arrayBuffer())).toEqual(sheet);
  await bundleZip.close();

  const accountId = 'usr_demo';
  const saved = { count: 5, includesSheet: true, revision: '"uploaded"', uploadedAt: '2026-12-31T12:00:00Z' };
  let signedIn = false;
  let stored = false;
  let uploadAttempts = 0;
  await page.route('**/api/me/face-reference**', async route => {
    const request = route.request();
    if (!signedIn) return route.fulfill({ status: 401, json: { error: 'request_rejected' } });
    if (request.url().endsWith('/sheet')) return route.fulfill({ json: { accountId, saved: {
      count: 1, includesSheet: false, revision: '"earlier"', uploadedAt: saved.uploadedAt,
    } } });
    if (request.url().endsWith('/sheet/download')) {
      expect(request.headers()['x-parrotbook-account']).toBe(accountId);
      return route.fulfill({ contentType: 'image/png', body: sheet });
    }
    if (request.url().endsWith('/download')) {
      expect(request.headers()['x-parrotbook-account']).toBe(accountId);
      return route.fulfill({ contentType: 'application/zip', body: bundle });
    }
    if (request.method() === 'PUT') {
      expect(request.headers()['x-parrotbook-account']).toBe(accountId);
      expect(request.headers()['if-match']).toBe('"empty"');
      expect(request.headers()['content-type']).toBe('application/zip');
      // WebKit's request interception does not expose Blob-backed bodies.
      if (browserName !== 'webkit') expect(request.postDataBuffer()).toEqual(bundle);
      if (++uploadAttempts === 1) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
      stored = true;
    }
    if (request.method() === 'DELETE') {
      expect(request.headers()['if-match']).toBe(saved.revision);
      stored = false;
    }
    return route.fulfill({ json: { accountId, saved: stored ? saved : null } });
  });
  await page.getByRole('button', { name: 'Save scan privately' }).click();
  const storage = page.getByRole('dialog', { name: 'Private face scan' });
  const login = storage.getByRole('link', { name: /Sign in to Parrotbook/ });
  await expect(login).toHaveAttribute('href', '/en/account');
  await expect(login).toHaveAttribute('target', '_blank');
  expect(uploadAttempts).toBe(0);
  signedIn = true;
  await storage.getByRole('button', { name: 'I’m signed in' }).click();
  const save = storage.getByRole('button', { name: 'Save to Parrotbook' });
  await save.click();
  await expect(storage.getByRole('alert')).toHaveText('Upload didn’t finish. Try again.');
  await save.click();
  await expect(storage.getByRole('status')).toHaveText('Face scan saved');
  await storage.getByRole('button', { name: 'Close saved scan' }).click();
  await expect(page.getByRole('button', { name: 'Face scan saved' })).toBeFocused();
  await page.getByRole('button', { name: 'Discard and start over' }).click();
  await expect(page.getByRole('heading', { name: 'Face scan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start scan' })).toBeVisible();
  await page.getByRole('button', { name: 'Saved scan', exact: true }).click();
  const privateDownload = page.waitForEvent('download');
  await storage.getByRole('button', { name: 'Download saved scan' }).click();
  expect(await readFile((await (await privateDownload).path())!)).toEqual(bundle);
  const deletePhotos = storage.getByRole('button', { name: 'Delete saved scan' });
  await deletePhotos.click();
  await expect(storage.getByText('Delete the scan saved to your Parrotbook account?')).toBeVisible();
  expect(stored).toBe(true);
  await deletePhotos.click();
  await expect(storage.getByRole('status')).toHaveText('Saved scan deleted');
  const earlier = page.waitForEvent('download');
  await storage.getByRole('button', { name: 'Download earlier sheet' }).click();
  expect((await earlier).suggestedFilename()).toBe('character-sheet.png');
});

test('face scan phone handoff opens the same unlisted route in a new session', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 760 });
  await page.goto('/face-scan');
  const open = page.getByRole('button', { name: 'Open on a phone' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Open on your phone' });
  await expect(dialog.getByRole('img', { name: 'QR code for parrotbook.com/face-scan' })).toBeVisible();
  await expect(dialog.getByRole('textbox', { name: 'Face scan address' })).toHaveValue('https://parrotbook.com/face-scan');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(open).toBeFocused();
});

async function verifyExpressionReview(page: Page) {
  const picker = page.getByRole('group', { name: 'Review an expression' });
  await expect(picker.getByRole('button')).toHaveCount(9);
  const laughing = picker.getByRole('button', { name: 'Review laughing' });
  await laughing.click();
  const choices = page.getByRole('group', { name: 'Choose a laughing shot' });
  await expect(choices.getByRole('button')).toHaveCount(3);
  await choices.getByRole('button', { name: 'Select shot 1' }).click();
  await expect(choices.getByRole('button', { name: 'Select shot 1' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Retake laughing' }).click();
  await expect(page.getByRole('heading', { name: 'Laughing', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Your face scan' })).toBeVisible();
  await expect(laughing).toHaveAttribute('aria-pressed', 'true');
  await expect(choices.getByRole('button', { name: 'Select shot 2' })).toHaveAttribute('aria-pressed', 'true');
  const original = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Save this photo' }).click();
  expect((await original).suggestedFilename()).toBe('laughing.jpg');
  const png = page.waitForEvent('download');
  await page.getByRole('link', { name: 'Download sheet' }).click();
  const download = await png;
  expect(download.suggestedFilename()).toBe('character-sheet.png');
  const exported = await readFile((await download.path())!);
  expect(exported.subarray(0, 8)).toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  expect([exported.readUInt32BE(16), exported.readUInt32BE(20)]).toEqual([1264, 1594]);
}
