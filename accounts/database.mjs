import { sql } from 'kysely';

export function createPasswordRegistration({ db, batch }) {
  return async ({ id, email, credentialId, password }) => {
    const now = new Date().toISOString();
    const user = db.insertInto('user').values({
      id, email, name: 'Learner', emailVerified: 0, createdAt: now, updatedAt: now,
    }).onConflict(conflict => conflict.column('email').doNothing());
    // The SELECT inserts a credential only for the new user, even when two
    // sign-ups for the same username race.
    const credential = db.insertInto('account')
      .columns(['id', 'accountId', 'providerId', 'userId', 'password', 'createdAt', 'updatedAt'])
      .expression(db.selectFrom('user').where('id', '=', id).select([
        sql.val(credentialId).as('credentialId'), 'id', sql.val('credential').as('providerId'),
        'id as userId', sql.val(password).as('password'), 'createdAt', 'updatedAt',
      ]));
    if (batch) return await batch(user.compile(), credential.compile());
    return db.transaction().execute(async transaction => {
      const result = await transaction.executeQuery(user.compile());
      if (!result.numAffectedRows) return false;
      await transaction.executeQuery(credential.compile());
      return true;
    });
  };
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

export async function migratePracticeProfile(db) {
  await db.schema.createTable('learner_profile').ifNotExists()
    .addColumn('userId', 'varchar(36)', column => column.primaryKey().references('user.id').onDelete('cascade'))
    .addColumn('nickname', 'varchar(80)')
    .execute();
  await db.schema.createTable('saved_scene').ifNotExists()
    .addColumn('userId', 'varchar(36)', column => column.notNull().references('user.id').onDelete('cascade'))
    .addColumn('sceneId', 'varchar(96)', column => column.notNull())
    .addColumn('savedAt', 'bigint', column => column.notNull())
    .addPrimaryKeyConstraint('saved_scene_pk', ['userId', 'sceneId'])
    .execute();
}

export function createPracticeProfileStore({ db, type }) {
  return {
    async readNickname(userId) {
      const row = await db.selectFrom('learner_profile').select('nickname').where('userId', '=', userId).executeTakeFirst();
      return row?.nickname ?? null;
    },
    async writeNickname(userId, nickname) {
      const insert = db.insertInto('learner_profile').values({ userId, nickname });
      await (type === 'mysql' ? insert.onDuplicateKeyUpdate({ nickname })
        : insert.onConflict(conflict => conflict.column('userId').doUpdateSet({ nickname }))).execute();
    },
    async listSavedScenes(userId) {
      const rows = await db.selectFrom('saved_scene').select('sceneId').where('userId', '=', userId)
        .orderBy('savedAt', 'desc').orderBy('sceneId').execute();
      return rows.map(row => row.sceneId);
    },
    async setSavedScene(userId, sceneId, saved) {
      if (!saved) {
        await db.deleteFrom('saved_scene').where('userId', '=', userId).where('sceneId', '=', sceneId).execute();
        return;
      }
      const insert = db.insertInto('saved_scene').values({ userId, sceneId, savedAt: Date.now() });
      await (type === 'mysql' ? insert.onDuplicateKeyUpdate({ savedAt: sql.ref('savedAt') })
        : insert.onConflict(conflict => conflict.columns(['userId', 'sceneId']).doNothing())).execute();
    },
  };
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
