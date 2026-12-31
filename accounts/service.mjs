import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { betterAuth } from 'better-auth';
import { APIError, createAuthEndpoint } from 'better-auth/api';
import { getMigrations } from 'better-auth/db/migration';
import { phoneNumber } from 'better-auth/plugins/phone-number';
import { challengePattern, createPhoneCodes, migratePhoneCodes, phonePattern } from './phone-codes.mjs';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { accountBodyLimit, faceReferencePath, referenceStorage } from '../server/worker.mjs';
import { handleFaceReferences } from './face-references.mjs';
import { createPasswordRegistration, createPracticeProfileStore, createProgressStore, migratePracticeProfile, migrateProgress } from './database.mjs';

const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
const json = (value, status = 200, extra) => Response.json(value, { status, headers: { ...headers, ...extra } });
const unusable = () => json({ error: 'unavailable' }, 503);
const rejected = status => json({ error: 'request_rejected' }, status);
const notFound = () => json({ error: 'not_found' }, 404);
const userIdPattern = /^usr_[A-Za-z0-9_-]{24}$/;
const scenePath = /^\/api\/me\/progress\/(scene_[A-Za-z0-9_-]{1,80})$/;
const savedScenePath = /^\/api\/me\/saved-scenes\/(scene_[A-Za-z0-9_-]{1,80})$/;
function readNickname(body) {
  if (!body || Object.keys(body).length !== 1) return undefined;
  if (body.nickname === null) return null;
  if (typeof body.nickname !== 'string') return undefined;
  const nickname = body.nickname.trim();
  return nickname.length <= 40 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(nickname) ? nickname || null : undefined;
}
const validPoint = value => value && typeof value === 'object' &&
  Object.keys(value).length === 3 &&
  typeof value.roleId === 'string' && /^role_[A-Za-z0-9_-]{1,80}$/.test(value.roleId) &&
  typeof value.lineId === 'string' && /^line_[A-Za-z0-9_-]{1,80}$/.test(value.lineId) &&
  typeof value.completed === 'boolean';
const internalEmailDomain = '@phone.parrotbook.invalid';
const usernameDomain = '@login.parrotbook.invalid';
const usernamePattern = /^[a-z0-9_]{3,32}$/;
const authId = prefix => prefix + randomBytes(18).toString('base64url');
const readEmail = value => typeof value === 'string' && value.length <= 254 &&
  ![internalEmailDomain, usernameDomain].some(domain => value.toLowerCase().endsWith(domain)) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  ? value.toLowerCase() : undefined;

function betterAuthResponse(response) {
  // The auth library handles session rotation and exposes a token in its
  // sign-in JSON. The browser only needs the HttpOnly session cookie.
  const result = response.ok ? json({ ok: true }) : rejected(response.status >= 500 ? 503 : response.status);
  for (const cookie of response.headers.getSetCookie()) result.headers.append('Set-Cookie', cookie);
  const retry = response.headers.get('Retry-After');
  if (retry) result.headers.set('Retry-After', retry);
  return result;
}

function ownerRoute(pathname, search, method) {
  if (pathname === '/api/packs') {
    return method === 'GET' && search === '?view=manage' ? '/packs' : undefined;
  }
  if (search || !pathname.startsWith('/api/packs/')) return;
  const route = pathname.slice('/api/packs'.length);
  if (method === 'GET' && (route === '/session' || /^\/uploads\/upl_[A-Za-z0-9_-]{1,80}$/.test(route))) return route;
  if (method === 'POST' && (/^\/(uploads|publish|catalog\/refresh)$/.test(route) ||
      /^\/uploads\/upl_[A-Za-z0-9_-]{1,80}\/publish$/.test(route))) return route;
  if (method === 'PATCH' && route === '/catalog/featured-scene') return route;
  if (['PATCH', 'DELETE'].includes(method) && /^\/pack_[A-Za-z0-9_-]{1,80}$/.test(route)) return '/packs' + route;
}

export function createAccountsService({
  database, origin, secret, sendCode, sms, passwordSignIn = false, smsDailyLimit = 50, publisherIds = [], allowPhonePublishers = false, invokeOwner,
  faceReferences,
}) {
  const appUrl = new URL(origin);
  const loopback = appUrl.protocol === 'http:' && appUrl.hostname === '127.0.0.1';
  if (appUrl.href !== appUrl.origin + '/' || appUrl.username || appUrl.password ||
      (appUrl.protocol !== 'https:' && !loopback)) {
    throw new Error('An HTTPS app origin (or IPv4 loopback in development) is required.');
  }
  if (typeof secret !== 'string' || secret.length < 32 || (!sms && !sendCode && !passwordSignIn) ||
      (sendCode !== undefined && typeof sendCode !== 'function') ||
      !publisherIds.every(id => userIdPattern.test(id))) {
    throw new Error('Account secret, at least one verification provider, and valid publisher IDs are required.');
  }
  if (!Number.isSafeInteger(smsDailyLimit) || smsDailyLimit < 1) throw new Error('An SMS daily send limit is required.');
  const publishers = new Set(publisherIds);
  const phoneCodes = sms && createPhoneCodes(database, secret, sms, smsDailyLimit);
  const registerPassword = passwordSignIn && createPasswordRegistration(database);
  const config = {
    appName: 'Parrotbook',
    baseURL: appUrl.origin,
    basePath: '/api/account/internal',
    secret,
    trustedOrigins: [appUrl.origin],
    database: { db: database.db, type: database.type === 'd1' ? 'sqlite' : database.type, transaction: database.type !== 'd1' },
    emailAndPassword: { enabled: passwordSignIn, disableSignUp: true, minPasswordLength: 1, maxPasswordLength: accountBodyLimit },
    user: { modelName: 'user' },
    session: { disableSessionRefresh: true, expiresIn: 14 * 24 * 3600 },
    advanced: {
      cookiePrefix: 'parrotbook',
      useSecureCookies: appUrl.protocol === 'https:',
      defaultCookieAttributes: { sameSite: 'lax' },
      ipAddress: { ipAddressHeaders: ['x-parrotbook-ip'] },
      database: { generateId: ({ model }) => authId(model === 'user' ? 'usr_' : 'auth_') },
    },
    rateLimit: {
      enabled: true, storage: 'database', window: 60, max: 40,
      customRules: {
        '/email-otp/send-verification-otp': { window: 60, max: 4 },
        '/sign-in/email-otp': { window: 60, max: 10 },
        '/phone-number/verify': { window: 60, max: 10 },
        '/sign-up/learner': { window: 60, max: 5 },
        '/sign-in/email': { window: 60, max: 10 },
      },
    },
    logger: { disabled: true },
    onAPIError: { onError() { /* Do not log email addresses, codes, or SQL parameters. */ } },
    plugins: [...(registerPassword ? [{
      id: 'learner-registration',
      endpoints: {
        registerLearner: createAuthEndpoint('/sign-up/learner', { method: 'POST' }, async ctx => {
          const { email, password } = ctx.body;
          const created = await registerPassword({
            email, password: await ctx.context.password.hash(password), id: authId('usr_'), credentialId: authId('auth_'),
          });
          if (!created) throw new APIError('CONFLICT', { message: 'Username unavailable.' });
          return ctx.json({ ok: true });
        }),
      },
    }] : []), ...(sendCode ? [emailOTP({
      otpLength: 6, expiresIn: 600, allowedAttempts: 5, storeOTP: 'encrypted', resendStrategy: 'reuse',
      async sendVerificationOTP({ email, otp }) { await sendCode({ email, code: otp }); },
    })] : []), phoneNumber({
      async verifyOTP({ phoneNumber: number, code }, ctx) {
        return !!phoneCodes && phoneCodes.verify(number, ctx.headers?.get('x-parrotbook-phone-challenge'), code);
      },
      signUpOnVerification: {
        getTempEmail: () => randomBytes(24).toString('hex') + internalEmailDomain,
        getTempName: () => 'Learner',
      },
    })],
  };
  const auth = betterAuth(config);
  const progress = createProgressStore(database);
  const practiceProfile = createPracticeProfileStore(database);

  async function authCall(request, path, fields, clientIp, challenge) {
    const target = new URL(config.basePath + path, appUrl.origin);
    const outgoing = new Headers(request.headers);
    if (challenge) outgoing.set('x-parrotbook-phone-challenge', challenge);
    outgoing.set('Content-Type', 'application/json');
    outgoing.set('x-parrotbook-ip', isIP(clientIp) ? clientIp : '127.0.0.1');
    const response = await auth.handler(new Request(target, { method: 'POST', headers: outgoing, body: JSON.stringify(fields) }));
    return betterAuthResponse(response);
  }

  async function handle(request, clientIp = '') {
    const { pathname, search, origin: requestOrigin } = new URL(request.url);
    if (requestOrigin !== appUrl.origin) return rejected(403);
    const { method } = request;
    const packPath = ownerRoute(pathname, search, method);
    const progressMatch = scenePath.exec(pathname);
    const savedSceneMatch = savedScenePath.exec(pathname);
    const learnerRoute = pathname === '/api/me/profile' && ['GET', 'PUT'].includes(method) ? 'profile'
      : pathname === '/api/me/saved-scenes' && method === 'GET' || savedSceneMatch && method === 'PUT' ? 'saved-scenes'
        : pathname === '/api/me/progress' && method === 'GET' || progressMatch && ['GET', 'PUT'].includes(method) ? 'progress' : undefined;
    const storage = referenceStorage(pathname);
    const download = !!storage && pathname !== storage.path;
    const referenceRoute = !!storage && (download ? method === 'GET' :
      method === 'GET' || method === 'DELETE' || method === 'PUT' && pathname === faceReferencePath);
    const route = pathname === '/api/account' && method === 'GET' ? 'account'
      : method === 'POST' && ['/api/account/register', '/api/account/password', '/api/account/code', '/api/account/sign-in', '/api/account/sign-out'].includes(pathname) ? pathname.split('/').at(-1)
        : learnerRoute ?? (referenceRoute ? 'face-reference' : packPath ? 'pack' : undefined);
    if (!route || (search && route !== 'pack')) return notFound();
    let body;
    if (method !== 'GET') {
      if (request.headers.get('Origin') !== appUrl.origin) return rejected(403);
      if (request.body && !referenceRoute) {
        if (request.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return rejected(415);
        try { body = await request.json(); } catch { return rejected(400); }
        if (!body || typeof body !== 'object' || Array.isArray(body)) return rejected(400);
      }
    }
    if (route === 'register' || route === 'password') {
      if (!passwordSignIn) return notFound();
      const username = typeof body?.username === 'string' ? body.username.trim().toLowerCase() : '';
      const password = body?.password;
      if (!usernamePattern.test(username) || typeof password !== 'string' || !password ||
          password.length > accountBodyLimit || Object.keys(body).length !== 2) return rejected(400);
      const fields = { email: username + usernameDomain, password };
      return authCall(request, route === 'register' ? '/sign-up/learner' : '/sign-in/email', fields, clientIp);
    }
    if (route === 'code' || route === 'sign-in') {
      if (body && Object.hasOwn(body, 'phone')) {
        if (typeof body.phone !== 'string' || !phonePattern.test(body.phone)) return rejected(400);
        if (!phoneCodes) return unusable();
        if (route === 'code') {
          if (Object.keys(body).length !== 1) return rejected(400);
          const challengeId = await phoneCodes.send(body.phone, isIP(clientIp) ? clientIp : 'shared');
          return challengeId ? json({ challengeId }) : json({ error: 'try_later' }, 429);
        }
        if (Object.keys(body).length !== 3 || typeof body.code !== 'string' || !/^\d{6}$/.test(body.code) ||
            typeof body.challengeId !== 'string' || !challengePattern.test(body.challengeId)) return rejected(400);
        return authCall(request, '/phone-number/verify', { phoneNumber: body.phone, code: body.code }, clientIp, body.challengeId);
      }
      const email = readEmail(body?.email);
      if (!email) return rejected(400);
      if (!sendCode) return unusable();
      if (route === 'code') return authCall(request, '/email-otp/send-verification-otp', { email, type: 'sign-in' }, clientIp);
      if (typeof body.code !== 'string' || !/^\d{6}$/.test(body.code)) return rejected(400);
      return authCall(request, '/sign-in/email-otp', { email, otp: body.code }, clientIp);
    }
    const session = await auth.api.getSession({ headers: new Headers({ Cookie: request.headers.get('Cookie') ?? '' }) });
    const user = session?.user;
    const username = passwordSignIn && user?.email.endsWith(usernameDomain) ? user.email.slice(0, -usernameDomain.length) : undefined;
    const account = user && (username || user.emailVerified || user.phoneNumberVerified) ? {
      id: user.id,
      ...(username ? { username } : user.emailVerified ? { email: user.email } : { phoneLastFour: user.phoneNumber.slice(-4) }),
      canPublish: publishers.has(user.id) && !!(username || user.emailVerified || allowPhonePublishers && user.phoneNumberVerified),
    } : null;
    if (route === 'account') return json({
      account, ...(passwordSignIn ? { passwordSignIn: true } : {}), ...(phoneCodes ? { phoneSignIn: true } : {}), ...(!sendCode ? { emailSignIn: false } : {}),
    });
    if (!account) return rejected(401);
    const expectedAccount = request.headers.get('X-Parrotbook-Account');
    if (expectedAccount && expectedAccount !== account.id) return json({ error: 'account_changed' }, 409);
    if (route === 'face-reference') {
      if (!faceReferences) return unusable();
      if ((method !== 'GET' || download) && !expectedAccount) return rejected(403);
      return handleFaceReferences(request, faceReferences, account.id, storage, download);
    }
    if (route === 'sign-out') return authCall(request, '/sign-out', {}, clientIp);
    if (route === 'profile') {
      if (method === 'GET') return json({ nickname: await practiceProfile.readNickname(account.id) });
      const nickname = readNickname(body);
      if (nickname === undefined) return rejected(400);
      await practiceProfile.writeNickname(account.id, nickname);
      return json({ nickname });
    }
    if (route === 'saved-scenes') {
      if (!savedSceneMatch) return json({ sceneIds: await practiceProfile.listSavedScenes(account.id) });
      if (!body || typeof body.saved !== 'boolean' || Object.keys(body).length !== 1) return rejected(400);
      await practiceProfile.setSavedScene(account.id, savedSceneMatch[1], body.saved);
      return json({ saved: body.saved });
    }
    if (route === 'pack') {
      if (!account.canPublish) return rejected(403);
      if (!invokeOwner) return unusable();
      const result = await invokeOwner(method, packPath, body);
      return json(result.data, result.status);
    }

    const sceneId = progressMatch?.[1];
    if (!sceneId) return json({ progress: await progress.list(account.id) });
    if (method === 'GET') return json({ progress: await progress.read(account.id, sceneId) });
    if (!validPoint(body)) return rejected(400);
    return json({ progress: await progress.write(account.id, sceneId, body) });
  }

  return {
    async migrate() {
      const migration = await getMigrations(config);
      await migration.runMigrations();
      await migrateProgress(database.db);
      await migratePracticeProfile(database.db);
      await migratePhoneCodes(database.db);
    },
    async fetch(request, clientIp) {
      try { return await handle(request, clientIp); }
      catch { return unusable(); }
    },
  };
}
