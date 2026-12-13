import { test, expect, categoryCards, openShows, setLanguage, homeShows, escapeRegExp, homeLink, levelText, sceneItems, showCard, showsShelf, tagGroup } from './fixtures';
import { clips, packs } from '../content-fixtures';
import { browseCategoryPath, packPath } from '../../src/app/routes';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const memeScenes = clips.filter(clip => clip.tags.includes('meme') && clip.tags.includes('internet'));
const creators = [...new Set(memeScenes.map(clip => clip.note))];
const memesPack = packs.find(pack => pack.data.title === 'Memes')!;

test('home opens three category pages in order and fits desktop and phones', async ({ page }, info) => {
  await page.goto('/en/');
  await expect(page.getByRole('heading', { level: 1, name: 'Pick a scene to dub', exact: true })).toBeVisible();
  const cards = categoryCards(page);
  await expect(cards).toHaveCount(3);
  for (const [index, label] of ['TV & movies', 'Memes', 'Speeches & poetry'].entries()) {
    await expect(cards.nth(index)).toHaveAccessibleName(label);
  }
  await expect(page.getByRole('searchbox')).toHaveCount(0);
  const memeCover = page.getByRole('link', { name: 'Memes', exact: true }).locator('img');
  await expect(memeCover).toHaveAttribute('src', clips.find(clip => clip.slug === 'look-at-those-chickens')!.poster);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(tagGroup(page)).toHaveCount(0);
    const boxes = await Promise.all((await cards.all()).map(card => card.boundingBox()));
    const [first, second, third] = boxes.map(box => box!);
    expect(boxes.every(box => box && box.height >= (width < 900 ? 124 : 200))).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    if (width < 900) {
      expect(second.y).toBeGreaterThan(first.y + first.height);
      expect(third.y).toBeGreaterThan(second.y + second.height);
    } else {
      expect(second.y).toBe(first.y);
      expect(third.y).toBe(first.y);
      expect(second.x).toBeGreaterThan(first.x + first.width);
      expect(third.x).toBeGreaterThan(second.x + second.width);
    }
    if (info.project.name === 'chromium') {
      for (const image of await page.getByRole('navigation', { name: 'Browse by category' }).locator('img').all()) {
        await expect.poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
      }
      const directory = join(homedir(), 'Pictures/Screenshots/Codex/parrot-english');
      await mkdir(directory, { recursive: true });
      await page.screenshot({ path: join(directory, `browse-categories-${width}.png`), animations: 'disabled' });
    }
  }
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    const initialHeight = (await cards.first().boundingBox())!.height;
    await page.setViewportSize({ width, height: 1100 });
    await expect.poll(async () => (await cards.first().boundingBox())!.height).toBeGreaterThan(initialHeight + 40);
    const main = (await page.getByRole('main').boundingBox())!;
    expect(main.y + main.height).toBeCloseTo(1100, 0);
    await expect(page.getByRole('link', { name: 'All scenes', exact: true })).toBeInViewport();
  }
  await cards.first().focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('TV & movies');
  const shows = showsShelf(page);
  await expect(shows.getByRole('link')).toHaveCount(homeShows.length);
  await expect(showCard(shows, 'Friends')).toBeVisible();
  await expect(showCard(shows, 'Shrek')).toBeVisible();
  await page.getByRole('link', { name: 'All categories', exact: true }).click();
  await cards.nth(1).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Memes');
  await expect(sceneItems(page)).toHaveCount(memeScenes.length);
  const memeSearch = page.getByRole('searchbox', { name: 'Find a scene', exact: true });
  await memeSearch.fill('Steven He');
  await expect(page.getByRole('button', { name: 'Choose scene: Emotional damage!', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose scene: A corntastic day!', exact: true })).toHaveCount(0);
  await page.goBack();
  await cards.nth(2).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Speeches & poetry');
  for (const category of ['Speeches', 'Poetry']) {
    await expect(page.getByRole('region', { name: category, exact: true }).getByRole('button').first()).toBeVisible();
  }
});

for (const folder of ['teens', 'first-english', 'cartoons-and-films']) test(`the retired ${folder} section path shows a missing-page error`, async ({ page }) => {
  await page.goto(`/en/library/${folder}`);
  await expect(page.getByRole('heading', { level: 1, name: 'Page not found', exact: true })).toBeVisible();
  await expect(page.getByRole('searchbox')).toHaveCount(0);
});

test('TV and movies search finds shows by title and scenes by content, without uploader matches, and recovers from no results', async ({ page }) => {
  await page.goto('/en/');
  await openShows(page);
  const search = page.getByRole('searchbox', { name: 'Find a show or scene', exact: true });
  const shows = page.getByRole('region', { name: 'Shows', exact: true });
  const scenes = page.getByRole('region', { name: 'Scenes', exact: true });
  const status = page.getByRole('status');
  await search.fill('  FRIENDS  ');
  await expect(page).toHaveURL(/&q=/);
  await expect(shows.getByRole('link')).toHaveCount(1);
  await expect(showCard(shows, 'Friends')).toBeVisible();
  const total = await shows.getByRole('link').count() + await scenes.getByRole('button').count();
  await expect(status).toHaveText(`${total} result${total === 1 ? '' : 's'}`);
  await search.fill('Patrick');
  await expect(shows).toHaveCount(0);
  await expect(scenes.getByRole('button', { name: 'Choose scene: No, this is Patrick!', exact: true })).toBeVisible();
  await page.reload();
  await expect(search).toHaveValue('Patrick');
  await expect(scenes.getByRole('button', { name: 'Choose scene: No, this is Patrick!', exact: true })).toBeVisible();
  await search.fill('zxqvunfindable');
  await expect(status).toHaveText('0 results');
  await expect(shows).toHaveCount(0);
  await expect(scenes).toHaveCount(0);
  await expect(page.getByText('Try a title, character, tag, or a line you remember.', { exact: true })).toBeVisible();
  const clear = page.getByRole('button', { name: 'Clear search', exact: true });
  await clear.last().click();
  await expect(search).toHaveValue('');
  await expect(status).toHaveCount(0);
  await expect(shows.getByRole('link')).toHaveCount(homeShows.length);
  await search.fill('Shrek');
  await clear.first().click();
  await expect(search).toHaveValue('');
  await showCard(shows, 'Shrek').click();
  await expect(page.getByRole('heading', { level: 1, name: 'Shrek', exact: true })).toBeVisible();
  await expect(sceneItems(page)).toHaveCount(clips.filter(clip => clip.note === 'Shrek').length);
});

test('a scene found in TV and movies returns to its category search', async ({ page }) => {
  const clip = clips.find(clip => clip.slug === 'patrick')!;
  const resultsPath = browseCategoryPath('shows', 'en') + '&q=Patrick';
  await page.goto(resultsPath);
  await page.getByRole('region', { name: 'Scenes', exact: true }).getByRole('button', { name: 'Choose scene: No, this is Patrick!', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Start dubbing', exact: true })).toBeEnabled();
  expect(new URL(page.url()).searchParams.get('pack')).toBe(clip.packId);
  await page.getByRole('button', { name: 'Back to scenes', exact: true }).click();
  await expect(page).toHaveURL(new URL(resultsPath, page.url()).href);
  await expect(page.getByRole('searchbox')).toHaveValue('Patrick');
});

test('pack and all-scene pages support history, reload, language, scene search and playback', async ({ page }) => {
  await page.goto('/en/');
  const franchise = 'Peppa Pig', pack = packs.find(pack => pack.data.title === franchise)!;
  const scenes = pack.data.scenes;
  await openShows(page);
  const card = showCard(showsShelf(page), franchise);
  await card.focus(); await card.press('Enter');
  await expect(page).toHaveURL(new URL(packPath(pack.entry.id, 'en'), page.url()).href);
  await page.reload(); await expect(sceneItems(page)).toHaveCount(scenes.length);
  await page.getByRole('searchbox').fill('not-a-scene');
  await expect(page.getByRole('status')).toHaveText('No scenes found.');
  await page.getByRole('button', { name: 'Show all scenes', exact: true }).click();
  await expect(sceneItems(page)).toHaveCount(scenes.length);
  await setLanguage(page, 'zh-CN');
  await expect(page.getByRole('heading', { level: 1, name: franchise, exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^选择片段：/ }).first().click();
  await expect(page.getByRole('button', { name: '开始配音', exact: true })).toBeEnabled();
  await page.getByRole('button', { name: '返回片段', exact: true }).click();
  await expect(sceneItems(page)).toHaveCount(scenes.length);
  await homeLink(page, 'zh-CN').click();
  await page.getByRole('link', { name: '全部片段', exact: true }).click();
  await expect(sceneItems(page)).toHaveCount(clips.length);
  await expect(page.getByRole('searchbox', { name: '查找片段', exact: true })).toBeVisible();
  await page.goBack(); await expect(page.getByRole('heading', { level: 1, name: '选一个片段来配音', exact: true })).toBeVisible();
  await expect(categoryCards(page, 'zh-CN')).toHaveCount(3);
  await page.goForward(); await expect(sceneItems(page)).toHaveCount(clips.length);
});

test('the Memes collection retains original source names and searches its own scenes', async ({ page }) => {
  await page.goto('/en/');
  const memes = page.getByRole('link', { name: 'Memes', exact: true });
  await expect(memes).toHaveAttribute('href', packPath(memesPack.entry.id, 'en'));
  for (const creator of creators) await expect(page.getByRole('link', { name: new RegExp(`^${escapeRegExp(creator)}`) })).toHaveCount(0);
  await memes.click();
  await expect(page.getByRole('heading', { level: 1, name: 'Memes', exact: true })).toBeVisible();
  await expect(homeLink(page)).toHaveAttribute('href', '/en/');
  await expect(page.getByText(memesPack.data.description, { exact: true })).toBeVisible();
  await expect(page.getByText(`${memeScenes.length} scenes`, { exact: true })).toBeVisible();
  await expect(page.getByText(/Uploaded by/)).toHaveCount(0);
  await expect(sceneItems(page)).toHaveCount(memeScenes.length);
  for (const clip of memeScenes) await expect(page.getByRole('button', { name: `Choose scene: ${clip.english}`, exact: true }).getByText(`${clip.note} · ${levelText(clip)}`, { exact: true })).toBeVisible();
  await page.getByRole('searchbox').fill('Steven');
  await expect(page.getByRole('button', { name: 'Choose scene: Emotional damage!', exact: true })).toBeVisible();
  await page.reload(); await expect(sceneItems(page)).toHaveCount(memeScenes.length);
});

test('show back links, headings and scene search remain usable across viewport sizes', async ({ page }) => {
  const pack = packs.find(pack => pack.data.title === 'Shrek')!;
  await page.goto(packPath(pack.entry.id, 'en'));
  const home = homeLink(page);
  const heading = page.getByRole('heading', { name: 'Shrek', level: 1, exact: true });
  const search = page.getByRole('searchbox', { name: 'Find a scene', exact: true });
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toHaveCount(0);
  await expect(page.getByText(`${pack.data.scenes.length} scenes`, { exact: true })).toBeVisible();
  await expect(page.getByText(/Uploaded by/)).toHaveCount(0);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const control of [home, heading, search]) await expect(control).toBeVisible();
    const box = (await home.boundingBox())!;
    expect(Math.min(box.width, box.height), 'The Home link is a comfortable touch target').toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await search.fill('zxqvunfindable');
  await expect(page.getByRole('status')).toHaveText('No scenes found.');
  await expect(page.getByText('0 scenes', { exact: true })).toBeVisible();
  await home.focus(); await home.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Pick a scene to dub', exact: true })).toBeVisible();
  await page.goBack();
  await expect(heading).toBeVisible();
});
