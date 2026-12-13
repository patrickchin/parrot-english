import { DatabaseSync } from 'node:sqlite';
import { Kysely, MysqlDialect, sql } from 'kysely';
import { NodeSqliteDialect } from '@better-auth/kysely-adapter/node-sqlite-dialect';
import mysql from 'mysql2';

export function createDatabase({ mysqlUrl, mysqlCa, sqlitePath = ':memory:' } = {}) {
  if (mysqlUrl) {
    const url = new URL(mysqlUrl);
    if (url.protocol !== 'mysql:' || !url.hostname || !url.pathname.slice(1) || url.search || url.hash) {
      throw new Error('Set ACCOUNTS_MYSQL_URL to a MySQL database URL.');
    }
    const pool = mysql.createPool({
      host: url.hostname, port: url.port ? Number(url.port) : 3306,
      database: decodeURIComponent(url.pathname.slice(1)), user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password), charset: 'utf8mb4_bin', connectionLimit: 4,
      connectTimeout: 10000, ssl: { rejectUnauthorized: true, verifyIdentity: true, ...(mysqlCa && { ca: mysqlCa }) },
    });
    return { db: new Kysely({ dialect: new MysqlDialect({ pool }) }), type: 'mysql' };
  }
  const sqlite = new DatabaseSync(sqlitePath);
  sqlite.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  return { db: new Kysely({ dialect: new NodeSqliteDialect({ database: sqlite }) }), type: 'sqlite' };
}

export async function migrateProgress(db) {
  await db.schema.createTable('practice_progress').ifNotExists()
    .addColumn('userId', 'varchar(36)', column => column.notNull().references('user.id').onDelete('cascade'))
    .addColumn('sceneId', 'varchar(96)', column => column.notNull())
    .addColumn('roleId', 'varchar(96)', column => column.notNull())
    .addColumn('lineId', 'varchar(96)', column => column.notNull())
    .addColumn('completed', 'integer', column => column.notNull())
    .addColumn('updatedAt', 'bigint', column => column.notNull())
    .addPrimaryKeyConstraint('practice_progress_pk', ['userId', 'sceneId'])
    .execute();
}

const publicColumns = ['sceneId', 'roleId', 'lineId', 'completed', 'updatedAt'];
const fromRow = row => ({ ...row, completed: row.completed === 1, updatedAt: new Date(Number(row.updatedAt)).toISOString() });

export function createProgressStore({ db, type }) {
  const select = userId => db.selectFrom('practice_progress').select(publicColumns).where('userId', '=', userId);
  async function read(userId, sceneId) {
    const row = await select(userId).where('sceneId', '=', sceneId).executeTakeFirst();
    return row ? fromRow(row) : null;
  }
  return {
    read,
    async list(userId) {
      const rows = await select(userId).orderBy('updatedAt', 'desc').orderBy('sceneId').limit(1000).execute();
      return rows.map(fromRow);
    },
    async write(userId, sceneId, { roleId, lineId, completed }) {
      const values = { roleId, lineId, completed: Number(completed), updatedAt: Date.now() };
      const update = { ...values, completed: sql`case when completed = 1 then 1 else ${values.completed} end` };
      const insert = db.insertInto('practice_progress').values({ userId, sceneId, ...values });
      await (type === 'mysql' ? insert.onDuplicateKeyUpdate(update)
        : insert.onConflict(conflict => conflict.columns(['userId', 'sceneId']).doUpdateSet(update))).execute();
      return read(userId, sceneId);
    },
  };
}
