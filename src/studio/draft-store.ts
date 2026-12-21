import type { PublishedUpload } from '../owner-upload';
import type { Draft } from './scene-draft';

type StoredDraft = { draft: Draft; source: ArrayBuffer; type: string; published?: PublishedUpload };

async function transaction<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('parrotbook-studio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('drafts');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction('drafts', mode);
      const request = work(tx.objectStore('drafts'));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally { db.close(); }
}

export async function readDraft(accountId: string) {
  const row: StoredDraft | undefined = await transaction('readonly', store => store.get(accountId));
  if (row) return { draft: row.draft, published: row.published, file: new Blob([row.source], { type: row.type }) };
}

export async function saveDraft(accountId: string, draft: Draft, file: Blob) {
  const record: StoredDraft = { draft, source: await file.arrayBuffer(), type: file.type };
  await transaction('readwrite', store => store.put(record, accountId));
}

export async function deleteDraft(accountId: string) {
  await transaction('readwrite', store => store.delete(accountId));
}

export async function rememberPublished(accountId: string, packId: string, published: PublishedUpload) {
  await transaction('readwrite', store => {
    const request: IDBRequest<StoredDraft | undefined> = store.get(accountId);
    request.onsuccess = () => {
      if (request.result?.draft.packId === packId) store.put({ ...request.result, published }, accountId);
    };
    return request;
  });
}
