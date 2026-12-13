import { clips, packs, readScene } from '../content-fixtures';
import type { AudioScene } from '../../src/scene';
import { packPath } from '../../src/app/routes';
import { prepareMediaTest, type MediaAudit } from './media-fixture';
import { catalogUrl, expect, headerDestination, test } from './fixtures';

const moon = readScene('moon') as AudioScene;
const summer = readScene('summer') as AudioScene;

test('speeches and poems open from the landing card and keep the selected search on Back', async ({ page }) => {
  await page.goto('/en/packs');
  await expect(page.getByRole('heading', { level: 1, name: 'Pick a scene to dub' })).toBeVisible();
  await page.getByRole('navigation', { name: 'Browse by category' }).getByRole('link', { name: 'Speeches & poetry', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Speeches & poetry');
  const poetry = page.getByRole('region', { name: 'Poetry', exact: true });
  const speech = page.getByRole('region', { name: 'Speeches', exact: true });
  await expect(speech.getByRole('button', { name: 'Choose scene: We Choose to Go to the Moon' })).toContainText('John F. Kennedy · Advanced');
  await expect(poetry.getByRole('button', { name: 'Choose scene: Shall I Compare Thee to a Summer’s Day?' })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Text of / })).toHaveCount(0);

  const search = page.getByRole('searchbox', { name: 'Find a speech or poem' });
  await search.fill('Shelley');
  await page.getByRole('region', { name: 'Scenes', exact: true }).getByRole('button', { name: 'Choose scene: Ozymandias', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Ozymandias', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start dubbing' })).toBeEnabled();
  await page.getByRole('button', { name: 'Back to scenes' }).click();
  await expect(page).toHaveURL(/\/en\/speaking\?q=Shelley$/);
  await expect(search).toHaveValue('Shelley');
  await page.getByRole('button', { name: 'Clear search', exact: true }).click();
  await poetry.getByRole('link', { name: /See all/ }).click();
  await expect(page.getByRole('heading', { name: 'Poetry', level: 1 })).toBeVisible();
  await expect(page).toHaveURL(new URL(packPath(clips.find(clip => clip.slug === 'ozymandias')!.packId, 'en'), page.url()).href);
  await expect(page.getByRole('button', { name: /^Choose scene:/ })).toHaveCount(6);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => innerWidth));
});

test('speech and poetry preview loads the published scene and reports a missing audio file', async ({ page }) => {
  const clip = clips.find(clip => clip.slug === 'moon')!;
  const pack = packs.find(pack => pack.entry.id === clip.packId)!;
  const manifest = new URL(clip.manifest, new URL(pack.entry.manifest, catalogUrl));
  await page.route(new URL(moon.audio, manifest).href, route => route.abort());
  await page.goto('/en/speaking');
  await expect(page.getByRole('searchbox', { name: 'Find a speech or poem' })).toBeVisible();
  const loaded = page.waitForResponse(manifest.href);
  await page.getByRole('button', { name: 'Choose scene: We Choose to Go to the Moon', exact: true }).click();
  expect((await loaded).ok()).toBe(true);
  await expect(page.getByRole('alert')).toHaveText('The reference audio could not play. Try again.');
  await expect(page.getByRole('button', { name: 'Reload audio' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Text of We Choose to Go to the Moon' })).toBeVisible();
});

test('the shared preview highlights the current line when seeking a speech or poem', async ({ page }) => {
  for (const selection of [moon, summer]) {
    await page.goto('/en/speaking');
    await page.getByRole('button', { name: `Choose scene: ${selection.title}`, exact: true }).click();
    const seek = page.getByRole('slider', { name: 'Seek in scene' });
    await expect(seek).toBeEnabled();
    const passage = page.getByRole('region', { name: `Text of ${selection.title}`, exact: true });
    const [first, second] = selection.lines;
    const firstLine = passage.getByText(first.text, { exact: true });
    const secondLine = passage.getByText(second.text, { exact: true });
    await expect(firstLine).not.toHaveAttribute('aria-current');
    for (const cue of [second, first]) {
      const box = (await seek.boundingBox())!;
      const time = (cue.start + cue.end) / 2;
      await seek.click({ position: { x: 7 + (box.width - 14) * time / selection.duration, y: box.height / 2 } });
      await expect(passage.getByText(cue.text, { exact: true })).toHaveAttribute('aria-current', 'true');
    }
    await expect(secondLine).not.toHaveAttribute('aria-current');
  }
});

test('a speech and poem use the clip recorder, replay and saved progress', async ({ page }) => {
  test.setTimeout(75_000);
  await prepareMediaTest(page);

  for (const [slug, selection] of [['moon', moon], ['summer', summer]] as const) {
    await page.goto('/en/speaking');
    await page.getByRole('button', { name: `Choose scene: ${selection.title}`, exact: true }).click();
    await expect(page.getByRole('heading', { name: selection.title, level: 1 })).toBeVisible();
    await page.getByRole('button', { name: 'Start dubbing', exact: true }).click();
    const [first, second] = selection.lines;
    const dialogue = page.getByRole('region', { name: 'Dialogue' });
    await expect(dialogue.getByText(first.text, { exact: true })).toBeVisible();
    await expect(dialogue.getByText(`Line 1 of ${selection.lines.length}`)).toBeVisible();
    const original = page.getByRole('button', { name: 'Listen to the original line', exact: true });
    await original.click();
    await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
    const take = page.getByRole('button', { name: 'My recording', exact: true });
    await expect(take).toBeDisabled();
    await page.getByRole('button', { name: 'Record', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Stop recording', exact: true })).toBeVisible();
    await expect(take).toBeEnabled({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: /^Record this line again/ })).toBeVisible();
    await take.click();
    await expect.poll(() => page.evaluate(() => (window as unknown as { mediaAudit: MediaAudit }).mediaAudit.voiceOffsets.length)).toBeGreaterThan(0);
    await page.getByRole('button', { name: 'Stop playback', exact: true }).click();
    await page.getByRole('button', { name: 'Next', exact: true }).click();
    await expect(dialogue.getByText(second.text, { exact: true })).toBeVisible();
    await expect(take).toBeDisabled();
    await expect(page.getByText('Saved on this device', { exact: true })).toBeAttached();
    await expect(page).toHaveURL(new RegExp(`/en/scenes/${slug}/dubs/dub_[a-f0-9]{30}\\?`));
    await page.getByRole('button', { name: 'Back to scenes' }).click();
    await expect(page).toHaveURL(/\/en\/speaking$/);
    await (await headerDestination(page, 'My dubs')).click();
    await page.getByRole('button', { name: `Continue dub: ${selection.title}, ${selection.roles[0].name}` }).click();
    await expect(dialogue.getByText(second.text, { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Previous line', exact: true }).click();
    await expect(take).toBeEnabled();
  }
});
