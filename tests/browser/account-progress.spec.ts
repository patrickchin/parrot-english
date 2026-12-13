import type { BrowserContext, Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Account, PracticeProgress, ProgressPoint } from '../../src/app/account-client';
import type { Scene } from '../../src/scene';
import { expect, headerDestination, routeContent, test } from './fixtures';
import { routeShortScene } from './short-scene';

const learner: Account = { id: 'usr_fixtureMary', email: 'mary@example.test', canPublish: false };
const otherLearner: Account = { id: 'usr_fixtureBob', email: 'bob@example.test', canPublish: false };
const emailCode = '374691';

test.use({ sampleScene: true });

async function practiceScene(page: Page) {
  const scene: Scene = JSON.parse(await readFile('tests/fixtures/sintel/scene.json', 'utf8'));
  delete scene.backing;
  scene.duration = 3.2;
  scene.lines = scene.lines.slice(0, 3).map((line, index) => ({ ...line, start: 0.2 + index, end: 1.2 + index, words: undefined }));
  await page.route('**/scenes/patrick/scene.json', route => route.fulfill({ json: scene }));
  await routeShortScene(page);
  return scene;
}

async function accountApi(context: BrowserContext, account: Account | null = null) {
  const state = {
    account, reads: 0, codes: [] as string[], signOuts: [] as string[],
    writes: [] as ({ accountId: string } & ProgressPoint)[],
    progress: new Map<string, PracticeProgress>(),
  };
  await context.route(url => url.pathname === '/api/account' || url.pathname.startsWith('/api/account/') ||
    url.pathname === '/api/me/progress' || url.pathname.startsWith('/api/me/progress/'), async route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (path === '/api/account') {
      state.reads++;
      return route.fulfill({ json: { account: state.account } });
    }
    if (path === '/api/account/code') {
      state.codes.push(request.postDataJSON().email);
      return route.fulfill({ json: { ok: true } });
    }
    if (path === '/api/account/sign-in') {
      const { email, code } = request.postDataJSON();
      const person = [learner, otherLearner].find(user => user.email === email);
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
      .filter(([key]) => key.startsWith(accountId + '/')).map(([, value]) => value) } });
    const sceneId = path.split('/').at(-1)!;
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
  await (await headerDestination(page, 'Sign in')).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Account' })).toBeVisible();
  const code = await enterCode(page, learner.email);
  await code.fill('000000');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('incorrect or has expired');
  await code.fill(emailCode);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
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
  await page.getByRole('link', { name: /^Continue / }).click();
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
  await expect(await headerDestination(page, 'Account')).toBeVisible();
  await page.goto('/en/scenes/patrick');
  await page.getByRole('button', { name: 'Start dubbing', exact: true }).click();
  await expect.poll(() => state.writes).toHaveLength(1);

  const second = await context.newPage();
  await routeContent(second, true);
  await second.goto('/en/account');
  await expect(second.getByText(learner.email, { exact: true })).toBeVisible();
  await second.getByRole('button', { name: 'Sign out', exact: true }).click();
  const code = await enterCode(second, otherLearner.email);
  await code.fill(emailCode);
  await second.getByRole('button', { name: 'Sign in', exact: true }).click();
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
