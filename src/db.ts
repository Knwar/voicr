/** Small key/value layer over IndexedDB. Everything stays in this browser. */
let opening: Promise<IDBDatabase> | undefined;
const open = () => (opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('voiceover-prompter', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { opening = undefined; no(r.error); };
}));

/** Everything `fn` does either happens completely or not at all. */
async function run<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
  const tx = (await open()).transaction('kv', mode);
  const req = fn(tx.objectStore('kv'));
  return new Promise((ok, no) => {
    tx.oncomplete = () => ok(req?.result as T);
    tx.onerror = tx.onabort = () => no(tx.error ?? req?.error);
  });
}
const startingWith = (prefix: string) => IDBKeyRange.bound(prefix, prefix + '\uffff');

export const dbGet = <T>(k: string) => run<T | undefined>('readonly', (s) => s.get(k));
export const dbAll = <T>(prefix: string) => run<T[]>('readonly', (s) => s.getAll(startingWith(prefix)));
export const dbKeys = () => run('readonly', (s) => s.getAllKeys()) as Promise<string[]>;
export const dbSet = (k: string, v: unknown) => dbChange({ [k]: v });
/** Writes the values, then deletes the keys and everything under the prefixes. */
export const dbChange = (put: Record<string, unknown>, remove: string[] = [], prefixes: string[] = []) => run<void>('readwrite', (s) => {
  for (const [k, v] of Object.entries(put)) s.put(v, k);
  for (const k of remove) s.delete(k);
  for (const p of prefixes) s.delete(startingWith(p));
});
export const dbDelete = (k: string) => dbChange({}, [k]);
