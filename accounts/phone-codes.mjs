import { createHmac, randomBytes } from 'node:crypto';
import { sql } from 'kysely';

export const phonePattern = /^\+861[3-9]\d{9}$/;
export const challengePattern = /^otp_[A-Za-z0-9_-]{24}$/;
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const lifetime = 5 * minute;
const attempts = 5;

export async function migratePhoneCodes(db) {
  await db.schema.createTable('phone_challenge').ifNotExists()
    .addColumn('key', 'varchar(64)', col => col.primaryKey())
    .addColumn('id', 'varchar(32)', col => col.notNull())
    .addColumn('state', 'varchar(12)', col => col.notNull())
    .addColumn('remaining', 'integer', col => col.notNull())
    .addColumn('sendAfter', 'bigint', col => col.notNull())
    .addColumn('expiresAt', 'bigint', col => col.notNull())
    .execute();
  await db.schema.createTable('phone_send_budget').ifNotExists()
    .addColumn('key', 'varchar(104)', col => col.primaryKey())
    .addColumn('used', 'integer', col => col.notNull())
    .addColumn('expiresAt', 'bigint', col => col.notNull())
    .execute();
}

export function createPhoneCodes({ db, type }, secret, sms, dailyLimit, now = Date.now) {
  const hash = (scope, value) => createHmac('sha256', secret).update(scope + ':' + value).digest('hex');
  const changed = result => Number(result.numUpdatedRows) === 1;
  let nextCleanup = 0;
  async function insertIfMissing(table, values) {
    const insert = db.insertInto(table).values(values);
    await (type === 'mysql' ? insert.onDuplicateKeyUpdate({ key: sql.ref('key') })
      : insert.onConflict(conflict => conflict.column('key').doNothing())).execute();
  }

  async function reserve(scope, identifier, window, limit, time) {
    const bucket = Math.floor(time / window);
    const key = scope + ':' + hash(scope, identifier) + ':' + bucket;
    await insertIfMissing('phone_send_budget', { key, used: 0, expiresAt: (bucket + 1) * window });
    const result = await db.updateTable('phone_send_budget').set({ used: sql`used + 1` })
      .where('key', '=', key).where('used', '<', limit).executeTakeFirst();
    return changed(result);
  }

  return {
    async send(phone, clientIp) {
      const time = now();
      if (time >= nextCleanup) {
        nextCleanup = time + hour;
        await db.deleteFrom('phone_send_budget').where('expiresAt', '<=', time).execute();
        await db.deleteFrom('phone_challenge').where('expiresAt', '<=', time).where('sendAfter', '<=', time).execute();
      }
      const key = hash('phone', phone);
      // Check IP before inserting recipient rows, so one client cannot fill the table.
      if (!await reserve('ip', clientIp, hour, 10, time)) return null;
      const id = 'otp_' + randomBytes(18).toString('base64url');
      const reserved = { id, state: 'sending', remaining: attempts, sendAfter: time + minute, expiresAt: time + lifetime };
      await insertIfMissing('phone_challenge', { key, ...reserved, sendAfter: 0, expiresAt: 0 });
      const result = await db.updateTable('phone_challenge').set(reserved)
        .where('key', '=', key).where('sendAfter', '<=', time)
        .where(eb => eb.or([eb('state', 'not in', ['sending', 'checking']), eb('expiresAt', '<=', time)]))
        .executeTakeFirst();
      if (!changed(result)) return null;

      const challenge = db.updateTable('phone_challenge').where('key', '=', key).where('id', '=', id);
      try {
        if (!await reserve('number', phone, day, 5, time) || !await reserve('site', 'all', day, dailyLimit, time)) return null;
        await sms.send(phone, id);
        await challenge.set({ state: 'ready' }).execute();
        return id;
      } finally {
        // A provider rejection or timeout retains the cooldown and budget reservation.
        await challenge.where('state', '=', 'sending').set({ state: 'spent' }).execute();
      }
    },
    async verify(phone, id, code) {
      if (!challengePattern.test(id ?? '')) return false;
      const challenge = db.updateTable('phone_challenge').where('key', '=', hash('phone', phone)).where('id', '=', id);
      const result = await challenge.where('state', '=', 'ready').where('expiresAt', '>', now())
        .where('remaining', '>', 0).set({ state: 'checking', remaining: sql`remaining - 1` }).executeTakeFirst();
      if (!changed(result)) return false;
      let accepted = false;
      try {
        accepted = await sms.verify(phone, id, code);
        if (!accepted) return false;
        const consumed = await challenge.where('state', '=', 'checking').where('expiresAt', '>', now())
          .set({ state: 'spent' }).executeTakeFirst();
        return changed(consumed);
      } finally {
        await challenge.where('state', '=', 'checking').set({ state: accepted ? 'spent' : 'ready' }).execute();
      }
    },
  };
}
