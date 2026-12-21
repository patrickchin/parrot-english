import { timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
import mailer from 'nodemailer';
import { createDatabase } from './node-database.mjs';
import { createAccountsService } from './service.mjs';

const env = process.env;
const origin = new URL(env.ACCOUNTS_APP_ORIGIN || 'http://127.0.0.1:5173');
const local = origin.protocol === 'http:' && origin.hostname === '127.0.0.1';
const gateway = Buffer.from(env.ACCOUNTS_GATEWAY_SECRET || '');
if (!local && (!env.ACCOUNTS_MYSQL_URL || gateway.length < 32)) {
  throw new Error('Production accounts require MySQL and a private gateway secret.');
}
const localMail = local && !env.ACCOUNTS_PNVS_SIGN_NAME;
const mailUrl = env.ACCOUNTS_SMTP_URL || (localMail ? 'smtp://127.0.0.1:1025' : '');
const mailFrom = env.ACCOUNTS_MAIL_FROM || (localMail ? 'Parrotbook <practice@example.test>' : '');

function createMailSender() {
  if (!mailUrl && !mailFrom) return undefined;
  if (!mailUrl || !mailFrom || /[\r\n]/.test(mailFrom)) throw new Error('Set the SMTP URL and mail sender together.');
  const mail = new URL(mailUrl);
  if (!['smtp:', 'smtps:'].includes(mail.protocol) || !mail.hostname || mail.search || mail.hash || mail.pathname && mail.pathname !== '/') {
    throw new Error('Use an SMTP or SMTPS mail server URL.');
  }
  const transport = mailer.createTransport({
    host: mail.hostname, port: Number(mail.port || (mail.protocol === 'smtps:' ? 465 : 587)),
    secure: mail.protocol === 'smtps:', requireTLS: !local || mail.hostname !== '127.0.0.1',
    auth: mail.username ? { user: decodeURIComponent(mail.username), pass: decodeURIComponent(mail.password) } : undefined,
    tls: { rejectUnauthorized: true }, connectionTimeout: 12000, socketTimeout: 20000,
  });
  return async ({ email, code }) => {
    const result = await transport.sendMail({
      from: mailFrom, to: email, subject: 'Your Parrotbook sign-in code',
      text: `Your Parrotbook code is ${code}. It expires in 10 minutes.\n\nIf you did not request this code, you can ignore this email.`,
    });
    if (result.rejected.length || !result.accepted.length) throw new Error('Sign-in email delivery failed.');
  };
}

const sqlitePath = env.ACCOUNTS_SQLITE_PATH || '.cache/parrotbook/accounts.sqlite';
if (!env.ACCOUNTS_MYSQL_URL && sqlitePath !== ':memory:') await mkdir(dirname(sqlitePath), { recursive: true, mode: 0o700 });
process.umask(0o077);
const database = createDatabase({ mysqlUrl: env.ACCOUNTS_MYSQL_URL, mysqlCa: env.ACCOUNTS_MYSQL_CA, sqlitePath });
const invokeOwner = env.ACCOUNTS_OWNER_FC_ENDPOINT
  ? (await import('./owner-invoker.mjs')).createOwnerInvoker(env.ACCOUNTS_OWNER_FC_ENDPOINT) : undefined;
const service = createAccountsService({
  database, origin: origin.href, secret: env.ACCOUNTS_AUTH_SECRET,
  publisherIds: (env.ACCOUNTS_PUBLISHER_IDS || '').split(',').map(id => id.trim()).filter(Boolean),
  invokeOwner,
  sms: env.ACCOUNTS_PNVS_SIGN_NAME
    ? (await import('./pnvs.mjs')).createPnvs({ signName: env.ACCOUNTS_PNVS_SIGN_NAME, templateCode: env.ACCOUNTS_PNVS_TEMPLATE_CODE })
    : undefined,
  smsDailyLimit: Number(env.ACCOUNTS_PNVS_DAILY_LIMIT || 50),
  sendCode: createMailSender(),
});

if (process.argv.includes('--migrate')) {
  await service.migrate();
  await database.db.destroy();
  console.log('Account and practice tables are ready.');
} else {
  const port = Number(env.ACCOUNTS_PORT || 8788);
  const maxBody = 128 * 1024;
  const server = createServer(async (incoming, outgoing) => {
    function reject(status) {
      outgoing.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' });
      outgoing.end('{"error":"request_rejected"}');
    }
    const supplied = Buffer.from(incoming.headers['x-parrotbook-gateway'] ?? '');
    const trusted = gateway.length > 0 && supplied.length === gateway.length && timingSafeEqual(supplied, gateway);
    if (!local && !trusted) return reject(401);
    try {
      const url = new URL(incoming.url, origin);
      if (url.origin !== origin.origin) return reject(403);
      const headers = new Headers();
      for (const name of ['origin', 'cookie', 'content-type', 'x-parrotbook-account']) {
        if (typeof incoming.headers[name] === 'string') headers.set(name, incoming.headers[name]);
      }
      let body;
      if (!['GET', 'HEAD'].includes(incoming.method)) {
        if (Number(incoming.headers['content-length']) > maxBody) return reject(413);
        const chunks = [];
        let bytes = 0;
        for await (const chunk of incoming) {
          bytes += chunk.length;
          if (bytes > maxBody) { reject(413); return; }
          chunks.push(chunk);
        }
        if (bytes) body = Buffer.concat(chunks);
      }
      const ip = trusted ? incoming.headers['x-parrotbook-ip'] : incoming.socket.remoteAddress;
      const response = await service.fetch(new Request(url, { method: incoming.method, headers, body }), ip);
      for (const [key, value] of response.headers) if (key !== 'set-cookie') outgoing.setHeader(key, value);
      const cookies = response.headers.getSetCookie();
      if (cookies.length) outgoing.setHeader('Set-Cookie', cookies);
      outgoing.statusCode = response.status;
      outgoing.end(Buffer.from(await response.arrayBuffer()));
    } catch { reject(503); }
  });
  server.listen(port, local ? '127.0.0.1' : (env.ACCOUNTS_BIND || '0.0.0.0'), () => {
    console.log(`Parrotbook accounts service listening on port ${port}.`);
  });
}
