import { readFile } from 'node:fs/promises';
import { BlobReader, BlobWriter, ZipReader } from '@zip.js/zip.js';
import { expect, test } from '@playwright/test';

test('face scan keeps capture local, resumes a partial set, and exports retaken JPEGs', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'GET') requests.push(request.url());
  });
  await page.addInitScript(() => {
    let tracks: MediaStreamTrack[] = [];
    let starts = 0;
    let trackingAllowed = false;
    let onTrackingAllowed: (() => void) | undefined;
    Object.defineProperty(window, 'faceScanFixture', {
      value: {
        yaw: 0, pitch: 0, faces: 1,
        get recording() { return tracks.some(track => track.readyState === 'live'); },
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
      if (starts++ === 0) throw new DOMException('Camera denied', 'NotAllowedError');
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
            x: .5, y: .5, width: .38, height: .50, light: 115, roll: 0, yaw, pitch,
          } : undefined } },
        }), 0);
      }
    }
    window.Worker = FixtureTracker as unknown as typeof Worker;
    // OffscreenCanvas isn't needed by the fake tracker used in this browser test.
    if (!window.OffscreenCanvas) Object.defineProperty(window, 'OffscreenCanvas', { value: class {} });
  });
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
  await expect(page.getByText('1 of 3 captured')).toBeVisible();

  await angle(-32);
  await page.getByRole('button', { name: 'Resume scan' }).click();
  await expect(page.getByRole('status')).toContainText('Turn the other way');
  await angle(32);
  await expect(page.getByRole('heading', { name: 'Turn to your right' })).toBeVisible();
  await angle(-32);
  await expect(page.getByRole('link', { name: 'Download all 3 photos' })).toBeVisible();
  await expect.poll(recording).toBe(false);
  await page.getByRole('button', { name: 'Add chin angles' }).click();
  await expect(page.getByRole('heading', { name: 'Lift your chin' })).toBeVisible();
  await angle(0, -20);
  await expect(page.getByRole('heading', { name: 'Lower your chin' })).toBeVisible();
  await angle(0, 20);
  await expect(page.getByRole('heading', { name: 'Your reference photos' })).toBeVisible();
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
  const zip = new ZipReader(new BlobReader(new Blob([await readFile((await file.path())!)])));
  const entries = await zip.getEntries();
  expect(entries.map(entry => entry.filename)).toEqual(['01-front.jpg', '02-left.jpg', '03-right.jpg', '04-up.jpg', '05-down.jpg']);
  for (const entry of entries) {
    if (entry.directory) throw new Error('Unexpected directory in face scan ZIP');
    const photo = await entry.getData(new BlobWriter(), { useWebWorkers: false });
    expect(Array.from(new Uint8Array(await photo.slice(0, 3).arrayBuffer()))).toEqual([0xff, 0xd8, 0xff]);
  }
  await zip.close();
  await page.getByRole('button', { name: 'Discard and start over' }).click();
  await expect(page.getByRole('heading', { name: 'Face scan' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start scan' })).toBeVisible();
  expect(requests).toEqual([]);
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
