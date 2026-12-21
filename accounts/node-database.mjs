import { DatabaseSync } from 'node:sqlite';
import { Kysely, MysqlDialect } from 'kysely';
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
