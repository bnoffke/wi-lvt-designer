// Tiny IndexedDB key/value cache. Entries are tagged with the catalog version
// they were computed from, so a nightly build invalidates them.

const DB_NAME = 'wi-lvt-designer';
const STORE = 'kv';
const SCHEMA = 1; // bump when cached shapes change

let dbPromise: Promise<IDBDatabase | null> | null = null;

function open(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null);
    const req = indexedDB.open(DB_NAME, SCHEMA);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (db.objectStoreNames.contains(STORE)) db.deleteObjectStore(STORE);
      db.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => resolve(null);
    req.onblocked = () => resolve(null);
  });
  return dbPromise;
}

interface Entry<T> { version: string; savedAt: number; value: T }

export async function cacheGet<T>(key: string, version: string): Promise<T | null> {
  const db = await open();
  if (!db) return null;
  return new Promise((resolve) => {
    const req = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
    req.onsuccess = () => {
      const e = req.result as Entry<T> | undefined;
      resolve(e && e.version === version ? e.value : null);
    };
    req.onerror = () => resolve(null);
  });
}

export async function cacheSet<T>(key: string, version: string, value: T): Promise<void> {
  const db = await open();
  if (!db) return;
  await new Promise<void>((resolve) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put({ version, savedAt: Date.now(), value } satisfies Entry<T>, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}
