/** A tiny promise wrapper over IndexedDB: history and recordings (too big for chrome.storage). */
const DB_NAME = 'localpilot';
const VERSION = 1;
export type StoreName = 'conversations' | 'recordings';

let opening: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('conversations')) db.createObjectStore('conversations', { keyPath: 'id' }).createIndex('updatedAt', 'updatedAt');
      if (!db.objectStoreNames.contains('recordings')) db.createObjectStore('recordings', { keyPath: 'id' }).createIndex('createdAt', 'createdAt');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      opening = null;
      reject(req.error ?? new Error('Could not open IndexedDB'));
    };
  });
  return opening;
}

function done<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

export async function dbPut<T>(store: StoreName, value: T): Promise<void> {
  const db = await open();
  await done(db.transaction(store, 'readwrite').objectStore(store).put(value));
}

export async function dbGet<T>(store: StoreName, id: string): Promise<T | undefined> {
  const db = await open();
  return (await done(db.transaction(store).objectStore(store).get(id))) as T | undefined;
}

export async function dbAll<T>(store: StoreName): Promise<T[]> {
  const db = await open();
  return (await done(db.transaction(store).objectStore(store).getAll())) as T[];
}

export async function dbDelete(store: StoreName, id: string): Promise<void> {
  const db = await open();
  await done(db.transaction(store, 'readwrite').objectStore(store).delete(id));
}

export async function dbClear(store: StoreName): Promise<void> {
  const db = await open();
  await done(db.transaction(store, 'readwrite').objectStore(store).clear());
}
