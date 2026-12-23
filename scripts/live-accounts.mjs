import { randomBytes } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const origin = 'https://parrotbook.com';
const usernamePattern = /^qa_[a-f0-9]{28}$/;
const accountIdPattern = /^usr_[A-Za-z0-9_-]{24}$/;
const databaseConfig = new URL('../accounts/wrangler.jsonc', import.meta.url);

async function verify(fixture) {
  const { chromium } = await import('@playwright/test');
  const username = 'qa_' + randomBytes(14).toString('hex');
  const password = randomBytes(24).toString('base64url');
  const browser = await chromium.launch({ timeout: 30000 });
  let stage = 'open the sign-in form';

  async function openAccount() {
    const page = await browser.newPage();
    page.setDefaultTimeout(15000);
    await page.goto(origin + '/en/account', { waitUntil: 'domcontentloaded' });
    if (new URL(page.url()).origin !== origin) throw new Error();
    return page;
  }
  const button = (page, name) => page.getByRole('button', { name, exact: true });
  async function enterCredentials(page) {
    await page.getByLabel('Username', { exact: true }).fill(username);
    await page.getByLabel('Password', { exact: true }).fill(password);
  }
  async function authenticatedAccount(page) {
    await page.getByRole('heading', { name: 'My practice', exact: true }).waitFor();
    const response = await page.request.get(origin + '/api/account', { maxRedirects: 0, timeout: 15000 });
    if (!response.ok()) throw new Error();
    const { account } = await response.json();
    if (account?.username !== username || !accountIdPattern.test(account.id) || account.canPublish !== false) throw new Error();
    return account.id;
  }

  try {
    const signup = await openAccount();
    await signup.getByRole('link', { name: 'Create account', exact: true }).or(button(signup, 'Create account')).click();
    await enterCredentials(signup);
    // Record the random username before submission so cleanup can recover from
    // a dropped response or a failure before the session can report its ID.
    await writeFile(fixture, JSON.stringify({ username }), { flag: 'wx', mode: 0o600 });
    stage = 'submit signup';
    const [registration] = await Promise.all([
      signup.waitForResponse(response => response.url() === origin + '/api/account/register' && response.request().method() === 'POST'),
      button(signup, 'Create account').click(),
    ]);
    if (registration.status() === 409) await unlink(fixture);
    if (!registration.ok()) throw new Error();
    stage = 'open My practice after signup';
    const id = await authenticatedAccount(signup);
    const identifiedFixture = fixture + '.identified';
    await writeFile(identifiedFixture, JSON.stringify({ username, id }), { flag: 'wx', mode: 0o600 });
    await rename(identifiedFixture, fixture);

    stage = 'sign out and close the first session';
    await signup.getByText('Profile', { exact: true }).click();
    await button(signup, /^(Log out|Sign out)$/).click();
    await signup.getByLabel('Username', { exact: true }).waitFor();
    const signedOut = await signup.request.get(origin + '/api/me/profile', { maxRedirects: 0, timeout: 15000 });
    if (signedOut.status() !== 401) throw new Error();
    await signup.close();

    stage = 'sign in again and open the same My practice account';
    const signin = await openAccount();
    await enterCredentials(signin);
    await button(signin, /^(Log in|Sign in)$/).click();
    if (await authenticatedAccount(signin) !== id) throw new Error();
    console.log('Live .com signup, sign-out, and returning sign-in passed.');
  } catch {
    // Never log browser call details containing credentials, cookies or a response body.
    throw new Error(`Live .com account check could not ${stage}.`);
  } finally {
    await browser.close();
  }
}

async function cleanup(fixture) {
  let record;
  try {
    record = JSON.parse(await readFile(fixture, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw new Error('Could not read the live account cleanup record.');
  }
  const { username, id } = record;
  if (!usernamePattern.test(username) || (id !== undefined && !accountIdPattern.test(id))) {
    throw new Error('Invalid live account cleanup record.');
  }
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token } = process.env;
  const config = JSON.parse(await readFile(databaseConfig, 'utf8'));
  const database = config.d1_databases.find(binding =>
    binding.binding === 'ACCOUNTS_DB' && binding.database_name === 'parrotbook-accounts')?.database_id;
  if (!/^[a-f0-9]{32}$/.test(account ?? '') || !token || !/^[a-f0-9-]{36}$/.test(database ?? '')) {
    throw new Error('Live account cleanup requires the Cloudflare accounts database and a D1 write token.');
  }

  const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${database}/query`;
  async function query(sql, params) {
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    });
    const body = await response.json();
    if (!response.ok || !body.success || !body.result?.[0]?.success) throw new Error();
    return body.result[0].results;
  }
  const email = username + '@login.parrotbook.invalid';
  const deleteAccount = `DELETE FROM "user" WHERE "email" = ? AND "name" = 'Learner'
    AND "emailVerified" = 0 AND "phoneNumber" IS NULL${id ? ' AND "id" = ?' : ''}`;
  for (const attempt of [1, 2, 3]) {
    try {
      await query(deleteAccount, id ? [email, id] : [email]);
      const [row] = await query('SELECT COUNT(*) AS remaining FROM "user" WHERE "email" = ?', [email]);
      if (row.remaining !== 0) throw new Error();
      await unlink(fixture);
      console.log('Confirmed the temporary .com account was removed.');
      return;
    } catch {
      if (attempt === 3) throw new Error(`Could not confirm deletion of temporary .com account ${username}.`);
      await delay(attempt * 2000);
    }
  }
}

try {
  const temp = process.env.RUNNER_TEMP ?? '';
  if (!isAbsolute(temp)) throw new Error('Set RUNNER_TEMP to an absolute path.');
  const fixture = join(temp, 'parrotbook-live-account.json');
  if (process.argv[2] === 'verify') await verify(fixture);
  else if (process.argv[2] === 'cleanup') await cleanup(fixture);
  else throw new Error('Use verify or cleanup to run the live account smoke test.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
