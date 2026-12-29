/** Small key/value layer over IndexedDB. Everything stays in this browser. */
let opening: Promise<IDBDatabase> | undefined;
const open = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('voiceover-prompter', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { opening = undefined; no(r.error); };
}));

async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await open()).transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req.result);
    tx.onerror = tx.onabort = () => no(tx.error ?? req.error);
  });
}

export const dbGet = <T>(k: string) => run<T | undefined>('readonly', (s) => s.get(k));
export const dbSet = (k: string, v: unknown) => run('readwrite', (s) => s.put(v, k));
export const dbDelete = (k: string) => run('readwrite', (s) => s.delete(k));
export const dbKeys = () => run('readonly', (s) => s.getAllKeys()) as Promise<string[]>;
