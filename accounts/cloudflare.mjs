import { timingSafeEqual } from 'node:crypto';
import Credentials from '@alicloud/credentials';
import { Kysely } from 'kysely';
import { D1Dialect } from 'kysely-d1';
import { boundedBody } from '../server/worker.mjs';
import { createAccountsService } from './service.mjs';
import { createPnvs } from './pnvs.mjs';

const site = 'https://parrotbook.com';
const json = (error, status) => Response.json({ error }, { status, headers: {
  'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
} });

export function createCloudflareAccounts(env, sms) {
  const gateway = Buffer.from(env.ACCOUNTS_GATEWAY_SECRET ?? '');
  if (!env.ACCOUNTS_DB || gateway.length < 32) throw new Error('Configure the accounts database and private gateway secret.');
  if (!sms) {
    const { PNVS_ACCESS_KEY_ID: accessKeyId, PNVS_ACCESS_KEY_SECRET: accessKeySecret } = env;
    if (!accessKeyId || !accessKeySecret) throw new Error('Configure the scoped PNVS service identity.');
    sms = createPnvs({
      signName: env.ACCOUNTS_PNVS_SIGN_NAME, templateCode: env.ACCOUNTS_PNVS_TEMPLATE_CODE,
      credentials: new Credentials.default({ type: 'access_key', accessKeyId, accessKeySecret }),
    });
  }
  const service = createAccountsService({
    database: { db: new Kysely({ dialect: new D1Dialect({ database: env.ACCOUNTS_DB }) }), type: 'd1' },
    origin: site, secret: env.ACCOUNTS_AUTH_SECRET, sms, smsDailyLimit: Number(env.ACCOUNTS_PNVS_DAILY_LIMIT || 50),
  });
  return async request => {
    const supplied = Buffer.from(request.headers.get('x-parrotbook-gateway') ?? '');
    if (supplied.length !== gateway.length || !timingSafeEqual(supplied, gateway)) return json('request_rejected', 401);
    const target = new URL(site);
    const incoming = new URL(request.url);
    target.pathname = incoming.pathname;
    target.search = incoming.search;
    const headers = new Headers();
    for (const name of ['origin', 'cookie', 'content-type', 'x-parrotbook-account']) {
      const value = request.headers.get(name);
      if (value !== null) headers.set(name, value);
    }
    const { body, tooLarge } = await boundedBody(request, 128 * 1024);
    if (tooLarge) return json('request_too_large', 413);
    return service.fetch(new Request(target, { method: request.method, headers, body }), request.headers.get('x-parrotbook-ip'));
  };
}

const handlers = new WeakMap();
export default {
  async fetch(request, env) {
    try {
      let handle = handlers.get(env);
      if (!handle) {
        handle = createCloudflareAccounts(env);
        handlers.set(env, handle);
      }
      return await handle(request);
    } catch {
      return json('unavailable', 503);
    }
  },
};
