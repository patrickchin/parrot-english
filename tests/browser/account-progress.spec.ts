import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Account, PracticeProgress, ProgressPoint } from '../../src/app/account-client';
import type { Scene } from '../../src/scene';
import { clips } from '../content-fixtures';
import { expect, routeContent, test } from './fixtures';
import { routeShortScene } from './short-scene';

const learner = { id: 'usr_fixtureMary', email: 'mary@example.test', canPublish: false } satisfies Account;
const otherLearner = { id: 'usr_fixtureBob', email: 'bob@example.test', canPublish: false } satisfies Account;
const emailCode = '374691';
const phone = '+8613900000000';
const phoneLearner = { id: 'usr_fixturePhone', phoneLastFour: '0000', canPublish: false } satisfies Account;
const phoneChallenge = 'otp_' + '0'.repeat(24);

test.use({ sampleScene: true });

test('learners can create a password account and open My practice', async ({ page }) => {
  const username = 'practice_learner';
  const password = '#';
  let registered = false;
  let signedIn = false;
  await page.route('**/api/account', route => route.fulfill({ json: {
    account: signedIn ? { id: learner.id, username, canPublish: false } : null,
    passwordSignIn: true, emailSignIn: false,
  } }));
  await page.route('**/api/account/register', async route => {
    registered = true;
    expect(route.request().postDataJSON()).toEqual({ username, password });
    await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/api/account/password', route => {
    const credentials = route.request().postDataJSON();
    signedIn = registered && credentials.username === username && credentials.password === password;
    return route.fulfill({ status: signedIn ? 200 : 401, json: { ok: signedIn } });
  });
  await page.route('**/api/me/profile', route => route.fulfill({ json: { nickname: null } }));
  await page.route('**/api/me/progress', route => route.fulfill({ json: { progress: [] } }));
  await page.route('**/api/me/saved-scenes', route => route.fulfill({ json: { sceneIds: [] } }));

  const originalViewport = page.viewportSize()!;
  const header = page.getByRole('banner');
  await page.setViewportSize({ width: 320, height: originalViewport.height });
  await page.goto('/es/');
  await expect(header.getByRole('link', { name: 'Iniciar sesión', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(header.getByRole('link', { name: 'Crear cuenta', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(header.getByRole('link', { name: 'Inicio de Parrotbook', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  await page.goto('/en/');
  const signIn = header.getByRole('link', { name: 'Log in', exact: true });
  const createAccount = header.getByRole('link', { name: 'Create account', exact: true });
  for (const width of [320, 390, 1440]) {
    await page.setViewportSize({ width, height: originalViewport.height });
    await expect(signIn).toBeInViewport({ ratio: 1 });
    await expect(createAccount).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.setViewportSize(originalViewport);
  await createAccount.click();
  await expect(page).toHaveURL(/\/en\/account\?mode=create$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Create account', exact: true })).toBeVisible();
  await page.getByRole('main').getByRole('link', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Log in', exact: true })).toBeFocused();
  await page.goBack();
  await expect(page.getByRole('heading', { name: 'Create account', exact: true })).toBeVisible();
  await page.goto('/en/');
  await signIn.click();
  await expect(page).toHaveURL(/\/en\/account$/);
  await expect(signIn).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Log in', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send code' })).toHaveCount(0);
  const passwordInput = page.getByLabel('Password', { exact: true });
  await page.getByLabel('Username', { exact: true }).fill(username);
  await passwordInput.fill(password);
  await expect(passwordInput).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(passwordInput).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('The username or password is incorrect.');
  await expect(passwordInput).toHaveAttribute('type', 'password');
  await page.getByRole('main').getByRole('link', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Create account', exact: true })).toBeVisible();
  await expect(page.getByText(/parent or guardian|password reset|use at least/i)).toHaveCount(0);
  await expect(page.getByText('Log in to keep your practice progress across devices.', { exact: true })).toHaveCount(0);
  await expect(passwordInput).toHaveValue('');
  await passwordInput.fill(password);
  await page.getByRole('button', { name: 'Show password', exact: true }).click();
  await expect(passwordInput).toHaveValue(password);
  await expect(passwordInput).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Hide password', exact: true }).click();
  await expect(passwordInput).toHaveAttribute('type', 'password');
  await page.getByRole('button', { name: 'Create account', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'My practice', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/\/en\/account$/);
  await expect(page.getByRole('region', { name: 'Saved scenes' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Practice history' })).toBeVisible();
});

async function practiceScene(page: Page) {
  const scene: Scene = JSON.parse(await readFile('tests/fixtures/sintel/scene.json', 'utf8'));
  delete scene.backing;
  scene.duration = 3.2;
  scene.lines = scene.lines.slice(0, 3).map((line, index) => ({ ...line, start: 0.2 + index, end: 1.2 + index, words: undefined }));
  await page.route('**/scenes/patrick/scene.json', route => route.fulfill({ json: scene }));
  await routeShortScene(page);
  return scene;
}

async function accountApi(context: BrowserContext, account: Account | null = null, phoneSignIn = false, emailSignIn = true) {
  const state = {
    account, reads: 0, codes: [] as string[], signOuts: [] as string[],
    writes: [] as ({ accountId: string } & ProgressPoint)[],
    progress: new Map<string, PracticeProgress>(),
    nicknames: new Map<string, string | null>(),
    savedScenes: new Map<string, string[]>(),
    refuseBookmark: false,
  };
  await context.route(url => url.pathname === '/api/account' || url.pathname.startsWith('/api/account/') ||
    url.pathname.startsWith('/api/me/'), async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/account') {
      state.reads++;
      return route.fulfill({ json: { account: state.account, phoneSignIn, emailSignIn } });
    }
    if (path === '/api/account/code') {
      const destination = request.postDataJSON();
      if (destination.phone === phone && phoneSignIn) {
        state.codes.push(phone);
        return route.fulfill({ json: { challengeId: phoneChallenge } });
      }
      state.codes.push(destination.email);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/account/sign-in') {
      const { email, phone: number, challengeId, code } = request.postDataJSON();
      const person = number === phone && challengeId === phoneChallenge && phoneSignIn ? phoneLearner
        : [learner, otherLearner].find(user => user.email === email);
      if (code !== emailCode || !person) return route.fulfill({ status: 400, json: { error: 'invalid_code' } });
      state.account = person;
      return route.fulfill({ json: { ok: true } });
    }
    if (!state.account) return route.fulfill({ status: 401, json: { error: 'sign_in_required' } });
    const accountId = state.account.id;
    if (request.headers()['x-parrotbook-account'] !== accountId) return route.fulfill({ status: 409, json: { error: 'account_changed' } });
    if (path === '/api/account/sign-out') {
      state.signOuts.push(accountId);
      state.account = null;
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/me/progress') return route.fulfill({ json: { progress: [...state.progress]
      .filter(([key]) => key.startsWith(accountId + '/')).map(([, value]) => value)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) } });
    if (path === '/api/me/profile') {
      if (request.method() === 'PUT') state.nicknames.set(accountId, request.postDataJSON().nickname);
      return route.fulfill({ json: { nickname: state.nicknames.get(accountId) ?? null } });
    }
    const savedScenes = state.savedScenes.get(accountId) ?? [];
    if (path === '/api/me/saved-scenes') return route.fulfill({ json: { sceneIds: savedScenes } });
    const sceneId = path.split('/').at(-1)!;
    if (path.startsWith('/api/me/saved-scenes/')) {
      if (state.refuseBookmark) return route.fulfill({ status: 503, json: { error: 'unavailable' } });
      const { saved } = request.postDataJSON();
      const otherScenes = savedScenes.filter(id => id !== sceneId);
      state.savedScenes.set(accountId, saved ? [sceneId, ...otherScenes] : otherScenes);
      return route.fulfill({ json: { saved } });
    }
    const key = accountId + '/' + sceneId;
    if (request.method() === 'PUT') {
      const point = request.postDataJSON();
      expect(Object.keys(point).sort()).toEqual(['completed', 'lineId', 'roleId']);
      state.writes.push({ accountId, ...point });
      state.progress.set(key, { ...point, sceneId, updatedAt: new Date().toISOString() });
    }
    return route.fulfill({ json: { progress: state.progress.get(key) ?? null } });
  });
  return state;
}

async function enterCode(page: Page, email: string) {
  await page.getByRole('textbox', { name: 'Email address', exact: true }).fill(email);
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  const code = page.getByRole('textbox', { name: 'Verification code', exact: true });
  await expect(code).toBeFocused();
  return code;
}

test('email sign-in saves line progress and resumes it without loading or replacing an earlier dub', async ({ page, context }) => {
  const state = await accountApi(context);
  const scene = await practiceScene(page);
  const role = scene.roles[0];
  const lines = scene.lines.filter(line => line.roleId === role.id);
  await page.goto('/en/');
  await page.getByRole('banner').getByRole('link', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  const code = await enterCode(page, learner.email);
  await code.fill('000000');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('incorrect or has expired');
  await code.fill(emailCode);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByText('Your practice will show up here.')).toBeVisible();
  expect(state.codes).toEqual([learner.email]);

  await page.goto('/en/scenes/patrick');
  await page.getByRole('button', { name: 'Start dubbing', exact: true }).click();
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page).toHaveURL(/\/dubs\/dub_[a-f0-9]{30}$/);
  await expect(page.getByText('Saved on this device', { exact: true })).toBeAttached();
  const originalDraft = page.url();
  await expect.poll(() => state.writes).toEqual(lines.map(line => ({
    accountId: learner.id, roleId: role.id, lineId: line.id, completed: false,
  })));

  await page.goto('/en/account');
  await page.getByRole('region', { name: 'Continue practicing' }).getByRole('link', { name: /^Continue / }).click();
  await expect(page.getByText(lines[1].text, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'My recording (You)', exact: true })).toBeDisabled();
  await expect(page.getByRole('status').filter({ hasText: 'You’re continuing from your saved line.' })).toBeVisible();
  await expect(page).toHaveURL(/\/scenes\/patrick\?from=account&resume=1$/);
  expect(state.writes).toHaveLength(2);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeAttached();
  expect(page.url()).not.toBe(originalDraft);
  await expect.poll(() => state.writes.at(-1)?.completed).toBe(true);
  await page.goto(originalDraft);
  await expect(page.getByText(lines[1].text, { exact: true })).toBeVisible();
  expect(state.writes).toHaveLength(3);
});

test('switching accounts in a second tab never syncs the old attempt to the new account', async ({ page, context }) => {
  const state = await accountApi(context, learner);
  const scene = await practiceScene(page);
  await page.goto('/en/');
  await expect(page.getByRole('banner').getByRole('link', { name: 'My practice', exact: true })).toBeInViewport();
  await page.goto('/en/scenes/patrick');
  await page.getByRole('button', { name: 'Start dubbing', exact: true }).click();
  await expect.poll(() => state.writes).toHaveLength(1);

  const second = await context.newPage();
  await routeContent(second, true);
  await second.goto('/en/account');
  await second.getByText('Profile', { exact: true }).click();
  await expect(second.getByText(learner.email, { exact: true })).toBeVisible();
  await second.getByRole('button', { name: 'Log out', exact: true }).click();
  const code = await enterCode(second, otherLearner.email);
  await code.fill(emailCode);
  await second.getByRole('button', { name: 'Log in', exact: true }).click();
  await second.getByText('Profile', { exact: true }).click();
  await expect(second.getByText(otherLearner.email, { exact: true })).toBeVisible();
  await expect(second.getByText('Your practice will show up here.')).toBeVisible();
  expect(state.signOuts).toEqual([learner.id]);
  await second.close();

  const previousReads = state.reads;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect.poll(() => state.reads).toBeGreaterThan(previousReads);
  await page.getByRole('button', { name: 'Next', exact: true }).click();
  const nextLine = scene.lines.find(line => line.roleId === scene.roles[0].id && line.id !== state.writes[0].lineId)!;
  await expect(page.getByText(nextLine.text, { exact: true })).toBeVisible();
  await expect(page.getByText('Saved on this device', { exact: true })).toBeAttached();
  expect([...state.progress.keys()]).toEqual([learner.id + '/' + scene.id]);
});

test('My practice saves scenes and an optional nickname, and opens completed scenes for another practice', async ({ page, context }) => {
  const state = await accountApi(context, learner);
  const scene = await practiceScene(page);
  const title = 'Who are you looking for?';
  state.progress.set(learner.id + '/' + scene.id, {
    sceneId: scene.id, roleId: scene.roles[0].id, lineId: scene.lines[0].id, completed: true, updatedAt: new Date().toISOString(),
  });
  const packId = clips.find(clip => clip.slug === 'patrick')!.packId;
  await page.goto('/en/packs/' + packId);
  const bookmark = page.getByRole('button', { name: 'Save ' + title, exact: true });
  await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
  state.refuseBookmark = true;
  await bookmark.click();
  await expect(page.getByRole('alert')).toHaveText('Couldn’t update this bookmark. Try again.');
  await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
  state.refuseBookmark = false;
  await bookmark.click();
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('banner').getByRole('link', { name: 'My practice', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'My practice' })).toBeVisible();
  const saved = page.getByRole('region', { name: 'Saved scenes' });
  const history = page.getByRole('region', { name: 'Practice history' });
  await expect(saved.getByRole('link', { name: title })).toBeVisible();
  await expect(history.getByText('Complete', { exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Continue practicing' })).toHaveCount(0);

  await page.getByText('Profile', { exact: true }).click();
  const nickname = page.getByRole('textbox', { name: 'Nickname (optional)' });
  await nickname.fill('  Mary  ');
  await page.getByRole('button', { name: 'Save nickname' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Nickname saved.' })).toBeVisible();
  await expect(nickname).toHaveValue('Mary');
  await page.reload();
  await expect(saved.getByRole('link', { name: title })).toBeVisible();
  await page.getByText('Profile', { exact: true }).click();
  await expect(nickname).toHaveValue('Mary');
  await nickname.clear();
  await page.getByRole('button', { name: 'Save nickname' }).click();
  await expect.poll(() => state.nicknames.get(learner.id)).toBeNull();

  await saved.getByRole('button', { name: 'Remove ' + title + ' from saved scenes', exact: true }).click();
  await expect(saved.getByText('Save a scene to find it here later.')).toBeVisible();
  await expect(saved.getByRole('heading')).toBeFocused();
  await history.getByRole('link', { name: 'Practice ' + title + ' again' }).click();
  await expect(page.getByRole('button', { name: 'Start dubbing', exact: true })).toBeVisible();
  await expect(bookmark).toHaveAttribute('aria-pressed', 'false');
  await bookmark.click();
  await expect(bookmark).toHaveAttribute('aria-pressed', 'true');
  expect(state.savedScenes.get(learner.id)).toEqual([scene.id]);
});

test('a mainland SMS code opens My practice and keeps the learner signed in after reload', async ({ page, context }) => {
  const state = await accountApi(context, null, true);
  await page.goto('/en/account');
  const phoneField = page.getByRole('textbox', { name: 'Mainland China mobile number' });
  await expect(phoneField).toBeVisible();
  await page.getByRole('button', { name: 'Use email instead' }).click();
  await expect(page.getByRole('textbox', { name: 'Email address' })).toBeVisible();
  await page.getByRole('button', { name: 'Use phone number instead' }).click();
  await phoneField.fill('123');
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Enter a valid mainland China mobile number.');
  expect(state.codes).toEqual([]);
  await phoneField.fill('+86 139-0000-0000');
  await page.getByRole('button', { name: 'Send code', exact: true }).click();
  const code = page.getByRole('textbox', { name: 'Verification code' });
  await expect(code).toBeFocused();
  await code.fill('000000');
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('incorrect or has expired');
  await code.fill(emailCode);
  await page.getByRole('button', { name: 'Log in', exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'My practice' })).toBeVisible();
  expect(state.codes).toEqual([phone]);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: 'My practice' })).toBeVisible();
  await page.getByText('Profile', { exact: true }).click();
  await expect(page.getByText('+86 •••• 0000', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Log out', exact: true }).click();
  await expect(phoneField).toBeVisible();
  expect(state.signOuts).toEqual([phoneLearner.id]);
});

test('an SMS-only site offers phone sign-in without an email action', async ({ page, context }) => {
  await accountApi(context, null, true, false);
  await page.goto('/en/account');
  await expect(page.getByRole('textbox', { name: 'Mainland China mobile number' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use email instead' })).toHaveCount(0);
});
