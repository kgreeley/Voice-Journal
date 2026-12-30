// All journal data lives in this one IndexedDB database on the device.
// entries: one record per recording. chunks: its audio, written every second while recording.
let opening;
const open = () => opening ??= new Promise((ok, no) => {
  const r = indexedDB.open('voice-journal', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('entries', { keyPath: 'id' });
    r.result.createObjectStore('chunks', { keyPath: ['entry', 'n'] });
  };
  r.onsuccess = () => { r.result.onclose = () => { opening = null; }; ok(r.result); };
  r.onerror = () => { opening = null; no(r.error); };
});

async function tx(stores, mode, work) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(stores, mode);
    const req = work(t);
    t.oncomplete = () => ok(req?.result);
    t.onabort = () => no(t.error || new Error('Storage write was cancelled'));
  });
}
const range = id => IDBKeyRange.bound([id, 0], [id, Infinity]);

export const allEntries = () => tx(['entries'], 'readonly', t => t.objectStore('entries').getAll());
export const putEntry = e => tx(['entries'], 'readwrite', t => t.objectStore('entries').put(e));
export const putChunk = (entry, n, data) => tx(['chunks'], 'readwrite', t => t.objectStore('chunks').put({ entry, n, data }));
export const removeEntry = id => tx(['entries', 'chunks'], 'readwrite', t => {
  t.objectStore('entries').delete(id);
  t.objectStore('chunks').delete(range(id));
});
export const putWhole = (entry, data) => tx(['entries', 'chunks'], 'readwrite', t => {
  t.objectStore('chunks').put({ entry: entry.id, n: 0, data });
  t.objectStore('entries').put(entry);
});
export async function audioBlob(entry) {
  const rows = await tx(['chunks'], 'readonly', t => t.objectStore('chunks').getAll(range(entry.id)));
  return new Blob(rows.map(r => r.data), { type: entry.mime });
}
