import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import test from 'node:test';
import { createDatabase } from './node-database.mjs';
import { createAccountsService } from './service.mjs';

const origin = 'https://parrotbook.test';
const progressPath = '/api/me/progress/scene_sample';
const secret = randomBytes(32).toString('base64url');
const point = { roleId: 'role_sample', lineId: 'line_first', completed: false };

test('password registration admits one credential and isolates learner sessions and progress', async t => {
  const database = createDatabase();
  t.after(() => database.db.destroy());
  const service = createAccountsService({ database, origin, secret, passwordSignIn: true });
  await service.migrate();
  const password = '#';
  const register = '/api/account/register';
  const signIn = '/api/account/password';
  const credentials = { username: 'Practice_Friend', password };
  function call(path, { method = 'GET', body, cookie, from = origin } = {}) {
    return service.fetch(new Request(origin + path, {
      method, body: body && JSON.stringify(body),
      headers: { Origin: from, ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
    }), '192.0.2.42');
  }
  const post = (path, body) => call(path, { method: 'POST', body });
  assert.deepEqual(await (await call('/api/account')).json(), { account: null, passwordSignIn: true, emailSignIn: false });
  assert.equal((await call(register, { method: 'POST', body: credentials, from: 'https://other.test' })).status, 403);
  assert.equal((await post(register, { ...credentials, password: '' })).status, 400);
  const attempts = await Promise.all([post(register, credentials), post(register, credentials)]);
  assert.deepEqual(attempts.map(response => response.status).sort(), [200, 409]);
  const [stored] = await database.db.selectFrom('account').select(['password']).execute();
  assert.ok(stored.password && stored.password !== password);
  assert.equal((await call(progressPath)).status, 401);
  assert.equal((await post(signIn, { ...credentials, password: password + 'wrong' })).status, 401);
  const login = await post(signIn, credentials);
  assert.deepEqual(await login.json(), { ok: true });
  const token = login.headers.getSetCookie()[0];
  assert.match(token, /; HttpOnly/);
  assert.match(token, /; Secure/);
  const cookie = token.split(';')[0];
  const { account } = await (await call('/api/account', { cookie })).json();
  assert.deepEqual(account, { id: account.id, username: 'practice_friend', canPublish: false });
  assert.match(account.id, /^usr_[A-Za-z0-9_-]{24}$/);
  assert.equal((await call('/api/packs?view=manage', { cookie })).status, 403);
  assert.equal((await call(progressPath, { method: 'PUT', body: point, cookie })).status, 200);
  assert.equal((await call('/api/account/sign-out', { method: 'POST', cookie })).status, 200);
  assert.equal((await call(progressPath, { cookie })).status, 401);
  const secondLogin = await post(signIn, { ...credentials, username: 'practice_friend' });
  const restored = await call(progressPath, { cookie: secondLogin.headers.getSetCookie()[0].split(';')[0] });
  assert.equal((await restored.json()).progress.lineId, point.lineId);

  const longCredentials = { username: 'Long_Practice', password: 'é !'.repeat(50) };
  assert.equal((await post(register, longCredentials)).status, 200);
  assert.equal((await post(signIn, longCredentials)).status, 200);
});

test('verified accounts resume on another device, keep completion, and isolate progress and publishing', async t => {
  const database = createDatabase();
  t.after(() => database.db.destroy());
  const inbox = new Map();
  const publisherCalls = [];
  const settings = {
    origin, database, secret,
    sendCode: async ({ email, code }) => inbox.set(email, code),
    invokeOwner: async (method, path, body) => {
      publisherCalls.push({ method, path, body });
      return { status: 200, data: { packs: [] } };
    },
  };
  let service = createAccountsService(settings);
  await service.migrate();

  const get = (path, cookie, headers) => call(path, { cookie, headers });
  async function call(path, { method = 'GET', body, cookie, headers } = {}) {
    return service.fetch(new Request(origin + path, {
      method,
      headers: { Origin: origin, ...(cookie && { Cookie: cookie }), ...(body && { 'Content-Type': 'application/json' }), ...headers },
      body: body && JSON.stringify(body),
    }), '192.0.2.21');
  }
  async function authenticate(email, tryWrongCode = false) {
    const sent = await call('/api/account/code', { method: 'POST', body: { email } });
    assert.equal(sent.status, 200);
    assert.deepEqual(await sent.json(), { ok: true });
    const code = inbox.get(email);
    assert.match(code, /^\d{6}$/);
    if (tryWrongCode) {
      const wrong = code === '000000' ? '111111' : '000000';
      assert.equal((await call('/api/account/sign-in', { method: 'POST', body: { email, code: wrong } })).status, 400);
    }
    const signedIn = await call('/api/account/sign-in', { method: 'POST', body: { email, code } });
    assert.equal(signedIn.status, 200);
    assert.deepEqual(await signedIn.json(), { ok: true });
    const [setCookie] = signedIn.headers.getSetCookie();
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /Secure/i);
    assert.match(setCookie, /SameSite=Lax/i);
    assert.doesNotMatch(setCookie, /Domain=/i);
    const cookie = setCookie.split(';')[0];
    const { account } = await (await get('/api/account', cookie)).json();
    assert.match(account.id, /^usr_[A-Za-z0-9_-]{24}$/);
    assert.equal(account.email, email);
    return { cookie, account };
  }
  const write = (cookie, next, headers) => call(progressPath, { method: 'PUT', cookie, body: next, headers });

  assert.equal((await get(progressPath)).status, 401);
  assert.equal((await call('/api/account/code', { method: 'POST', body: { email: 'a@example.test' }, headers: { Origin: 'https://another.test' } })).status, 403);
  assert.equal(inbox.size, 0);
  assert.equal((await get('/api/account/internal/get-session')).status, 404);
  const first = await authenticate('learner@example.test', true);
  const profilePath = '/api/me/profile';
  const savedScenesPath = '/api/me/saved-scenes';
  const favoritePath = savedScenesPath + '/scene_sample';
  const put = (path, cookie, body, headers) => call(path, { method: 'PUT', cookie, body, headers });
  assert.equal((await get(profilePath)).status, 401);
  assert.equal((await get(savedScenesPath)).status, 401);
  assert.equal((await put(favoritePath, undefined, { saved: true })).status, 401);
  assert.deepEqual(await (await get(profilePath, first.cookie)).json(), { nickname: null });
  assert.equal((await put(profilePath, first.cookie, { nickname: 'a'.repeat(41) })).status, 400);
  assert.equal((await put(profilePath, first.cookie, { nickname: 'Mary', userId: first.account.id })).status, 400);
  assert.deepEqual(await (await put(profilePath, first.cookie, { nickname: '  小明  ' })).json(), { nickname: '小明' });
  assert.equal((await put(favoritePath, first.cookie, { saved: true }, { Origin: 'https://another.test' })).status, 403);
  assert.equal((await put(favoritePath, first.cookie, { saved: 'true' })).status, 400);
  const duplicateSaves = await Promise.all([true, true].map(savedScene => put(favoritePath, first.cookie, { saved: savedScene })));
  for (const response of duplicateSaves) assert.deepEqual(await response.json(), { saved: true });
  assert.equal((await get('/api/packs?view=manage', first.cookie)).status, 403);
  assert.equal((await write(first.cookie, point, { Origin: 'https://another.test' })).status, 403);
  assert.equal((await write(first.cookie, { ...point, recording: 'audio' })).status, 400);
  const saved = await write(first.cookie, { ...point, completed: true });
  assert.equal(saved.status, 200);
  assert.equal((await saved.json()).progress.completed, true);
  const latest = { ...point, lineId: 'line_second' };
  assert.equal((await write(first.cookie, latest)).status, 200);
  const resumed = await authenticate('learner@example.test');
  assert.equal(resumed.account.id, first.account.id);
  assert.deepEqual(await (await get(profilePath, resumed.cookie)).json(), { nickname: '小明' });
  assert.deepEqual(await (await get(savedScenesPath, resumed.cookie)).json(), { sceneIds: ['scene_sample'] });
  const { progress } = await (await get(progressPath, resumed.cookie)).json();
  assert.deepEqual(progress, { sceneId: 'scene_sample', ...latest, completed: true, updatedAt: progress.updatedAt });
  assert.deepEqual((await (await get('/api/me/progress', resumed.cookie)).json()).progress, [progress]);

  const second = await authenticate('publisher@example.test');
  assert.deepEqual(await (await get(profilePath, second.cookie)).json(), { nickname: null });
  assert.deepEqual(await (await get(savedScenesPath, second.cookie)).json(), { sceneIds: [] });
  assert.equal((await put(favoritePath, second.cookie, { saved: false }, { 'X-Parrotbook-Account': first.account.id })).status, 409);
  assert.deepEqual(await (await put(profilePath, resumed.cookie, { nickname: null })).json(), { nickname: null });
  assert.deepEqual(await (await put(favoritePath, resumed.cookie, { saved: false })).json(), { saved: false });
  assert.deepEqual(await (await get(savedScenesPath, first.cookie)).json(), { sceneIds: [] });
  assert.deepEqual(await (await get(progressPath, second.cookie)).json(), { progress: null });
  assert.equal((await write(second.cookie, latest, { 'X-Parrotbook-Account': first.account.id })).status, 409);
  assert.equal((await call('/api/account/sign-out', { method: 'POST', cookie: second.cookie,
    body: {}, headers: { 'X-Parrotbook-Account': first.account.id } })).status, 409);
  const publish = cookie => call('/api/packs/publish', {
    method: 'POST', cookie, body: { uploads: ['upl_stage'] },
  });
  assert.equal((await publish(second.cookie)).status, 403);
  assert.equal(publisherCalls.length, 0);

  service = createAccountsService({ ...settings, publisherIds: [second.account.id] });
  assert.equal((await (await get('/api/account', second.cookie)).json()).account.canPublish, true);
  assert.equal((await get('/api/packs?view=manage', second.cookie)).status, 200);
  assert.equal((await publish(second.cookie)).status, 200);
  assert.deepEqual(publisherCalls, [
    { method: 'GET', path: '/packs', body: undefined },
    { method: 'POST', path: '/publish', body: { uploads: ['upl_stage'] } },
  ]);
  const signedOut = await call('/api/account/sign-out', { method: 'POST', cookie: resumed.cookie, body: {} });
  assert.equal(signedOut.status, 200);
  assert.equal((await get(progressPath, resumed.cookie)).status, 401);
  assert.equal((await get(progressPath, first.cookie)).status, 200);
});

test('verified mainland phone numbers own one durable practice profile and cannot replay a challenge', async t => {
  const database = createDatabase();
  t.after(() => database.db.destroy());
  const sent = new Map();
  const settings = {
    origin, database, secret,
    sms: {
      async send(phone, reference) { sent.set(phone, reference); },
      async verify(phone, reference, code) { return sent.get(phone) === reference && code === '612345'; },
    },
  };
  const firstService = createAccountsService(settings);
  await firstService.migrate();
  const freshService = createAccountsService(settings);
  const phone = '+8613900000000';
  const phonePath = '/api/account/code';
  const signInPath = '/api/account/sign-in';
  const request = (path, { service = firstService, method = 'GET', body, cookie, ip = '192.0.2.5' } = {}) => service.fetch(new Request(origin + path, {
    method, headers: { Origin: origin, ...(body && { 'Content-Type': 'application/json' }), ...(cookie && { Cookie: cookie }) },
    body: body && JSON.stringify(body),
  }), ip);
  const post = (path, body, options) => request(path, { method: 'POST', body, ...options });
  async function issue(number, service) {
    const response = await post(phonePath, { phone: number }, { service });
    assert.equal(response.status, 200);
    const { challengeId } = await response.json();
    assert.match(challengeId, /^otp_[A-Za-z0-9_-]{24}$/);
    return challengeId;
  }

  assert.deepEqual(await (await request('/api/account')).json(), { account: null, phoneSignIn: true, emailSignIn: false });
  assert.equal((await post(phonePath, { email: 'learner@example.test' })).status, 503);
  assert.equal((await post(phonePath, { phone: '+85292345678' })).status, 400);
  assert.equal((await post(phonePath, { email: 'fake@phone.parrotbook.invalid' })).status, 400);
  assert.equal((await post(signInPath, { phone, challengeId: 'otp_' + 'a'.repeat(24), code: '612345' })).status, 400);
  const challengeId = await issue(phone);
  assert.equal((await post(phonePath, { phone }, { service: freshService })).status, 429);
  assert.equal((await post(signInPath, { phone, challengeId, code: '111111' })).status, 400);
  const parallel = await Promise.all([firstService, freshService].map(service =>
    post(signInPath, { phone, challengeId, code: '612345' }, { service })));
  assert.equal(parallel.filter(response => response.ok).length, 1);
  const granted = parallel.find(response => response.ok);
  assert.deepEqual(await granted.json(), { ok: true });
  const [cookieHeader] = granted.headers.getSetCookie();
  assert.match(cookieHeader, /HttpOnly/i);
  assert.match(cookieHeader, /Secure/i);
  const cookie = cookieHeader.split(';')[0];
  const { account } = await (await request('/api/account', { cookie, service: freshService })).json();
  assert.deepEqual(account, { id: account.id, phoneLastFour: '0000', canPublish: false });
  assert.match(account.id, /^usr_[A-Za-z0-9_-]{24}$/);
  assert.equal((await request('/api/me/profile', { cookie, method: 'PUT', body: { nickname: 'Mary' } })).status, 200);
  assert.equal((await request(progressPath, { cookie, method: 'PUT', body: point })).status, 200);
  assert.equal((await request('/api/me/saved-scenes/scene_sample', { cookie, method: 'PUT', body: { saved: true } })).status, 200);
  assert.equal((await post('/api/account/sign-out', {}, { cookie })).status, 200);
  assert.equal((await request(progressPath, { cookie })).status, 401);
  await database.db.updateTable('phone_challenge').set({ sendAfter: 0 }).execute();
  const returningChallenge = await issue(phone, freshService);
  const again = await post(signInPath, { phone, challengeId: returningChallenge, code: '612345' }, { service: freshService });
  assert.equal(again.status, 200);
  const returning = again.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await (await request('/api/account', { cookie: returning })).json()).account.id, account.id);
  assert.deepEqual(await (await request('/api/me/profile', { cookie: returning })).json(), { nickname: 'Mary' });
  assert.deepEqual(await (await request('/api/me/saved-scenes', { cookie: returning })).json(), { sceneIds: ['scene_sample'] });
  assert.equal((await (await request(progressPath, { cookie: returning })).json()).progress.lineId, point.lineId);
  const ownerCalls = [];
  const publishing = createAccountsService({
    ...settings, allowPhonePublishers: true, publisherIds: [account.id],
    async invokeOwner(method, path, body) {
      ownerCalls.push({ method, path, body });
      return { status: 200, data: { ok: true } };
    },
  });
  assert.equal((await request('/api/packs/session', { service: publishing })).status, 401);
  assert.equal((await (await request('/api/account', { cookie: returning, service: publishing })).json()).account.canPublish, true);
  const upload = { name: 'Patrick' };
  assert.equal((await post('/api/packs/uploads', upload, { cookie: returning, service: publishing })).status, 200);
  const another = '+8613800000000';
  const anotherChallenge = await issue(another);
  const second = await post(signInPath, { phone: another, challengeId: anotherChallenge, code: '612345' });
  assert.equal(second.status, 200);
  const secondCookie = second.headers.getSetCookie()[0].split(';')[0];
  assert.notEqual((await (await request('/api/account', { cookie: secondCookie })).json()).account.id, account.id);
  assert.deepEqual(await (await request('/api/me/saved-scenes', { cookie: secondCookie })).json(), { sceneIds: [] });
  assert.equal((await post('/api/packs/uploads', upload, { cookie: secondCookie, service: publishing })).status, 403);
  assert.deepEqual(ownerCalls, [{ method: 'POST', path: '/uploads', body: upload }]);
});
