// Backups are plain store-only zip files, so any computer can open them without this app.
import { allEntries, audioBlob, putWhole } from './db.js';

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const enc = new TextEncoder();
const ext = mime => mime.includes('webm') ? 'webm' : mime.includes('ogg') ? 'ogg' : 'm4a';
const LIMIT = 0xffffffff;

function header(central, name, crc, size, at) {
  const v = new DataView(new ArrayBuffer(central ? 46 : 30));
  let p = 0;
  const u16 = x => { v.setUint16(p, x, true); p += 2; }, u32 = x => { v.setUint32(p, x, true); p += 4; };
  u32(central ? 0x02014b50 : 0x04034b50);
  if (central) u16(20);
  u16(20); u16(0x0800); u16(0); u16(0); u16(0x5a21); u32(crc); u32(size); u32(size); u16(name.length); u16(0);
  if (central) { u16(0); u16(0); u16(0); u32(0); u32(at); }
  return v.buffer;
}

export async function createBackup(onProgress) {
  const entries = (await allEntries()).filter(e => e.status === 'saved').sort((a, b) => a.createdAt - b.createdAt);
  if (!entries.length) throw new Error('There is nothing to back up yet.');
  const parts = [], central = [], listed = [];
  let at = 0, dirSize = 0;
  const add = async (filename, blob) => {
    const name = enc.encode(filename), crc = crc32(new Uint8Array(await blob.arrayBuffer()));
    if (at + blob.size + dirSize + 1e6 > LIMIT) throw new Error('This journal is over 4 GB, which is too large for one backup file.');
    parts.push(header(false, name, crc, blob.size), name, blob);
    central.push(header(true, name, crc, blob.size, at), name);
    at += 30 + name.length + blob.size;
    dirSize += 46 + name.length;
  };
  for (const [i, e] of entries.entries()) {
    onProgress(i + 1, entries.length);
    const time = new Date(e.createdAt - e.offset * 60000).toISOString().slice(11, 19).replaceAll(':', '-');
    const file = `${e.day}_${time}_${e.id.slice(0, 8)}.${ext(e.mime)}`;
    await add(file, await audioBlob(e));
    listed.push({ ...e, file });
  }
  await add('journal.json', new Blob([JSON.stringify({ app: 'voice-journal', version: 1, entries: listed }, null, 1)]));
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, listed.length + 1, true); end.setUint16(10, listed.length + 1, true);
  end.setUint32(12, dirSize, true); end.setUint32(16, at, true);
  const d = new Date(), stamp = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  return new File([...parts, ...central, end.buffer], `voice-journal-${stamp}.zip`, { type: 'application/zip' });
}

const BAD = 'That file is not a Voice Journal backup, or it is damaged. Nothing in it was added.';
async function readZip(file) {
  const tailAt = Math.max(0, file.size - 65557);
  const tail = new DataView(await file.slice(tailAt).arrayBuffer());
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error(BAD);
  const count = tail.getUint16(e + 10, true), size = tail.getUint32(e + 12, true), at = tail.getUint32(e + 16, true);
  const dir = new DataView(await file.slice(at, at + size).arrayBuffer());
  const files = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    if (dir.getUint32(p, true) !== 0x02014b50 || dir.getUint16(p + 10, true) !== 0) throw new Error(BAD);
    const len = dir.getUint16(p + 28, true);
    files.set(new TextDecoder().decode(new Uint8Array(dir.buffer, p + 46, len)),
      { crc: dir.getUint32(p + 16, true), size: dir.getUint32(p + 24, true), at: dir.getUint32(p + 42, true) });
    p += 46 + len + dir.getUint16(p + 30, true) + dir.getUint16(p + 32, true);
  }
  return async name => {
    const f = files.get(name);
    if (!f) throw new Error(BAD);
    const h = new DataView(await file.slice(f.at, f.at + 30).arrayBuffer());
    const start = f.at + 30 + h.getUint16(26, true) + h.getUint16(28, true);
    const data = await file.slice(start, start + f.size).arrayBuffer();
    if (data.byteLength !== f.size || crc32(new Uint8Array(data)) !== f.crc) throw new Error(BAD);
    return data;
  };
}
function clean(e) {
  const ok = e && typeof e.id === 'string' && e.id && Number.isFinite(e.createdAt) && Number.isFinite(e.offset) &&
    /^\d{4}-\d\d-\d\d$/.test(e.day) && Number.isFinite(e.duration) && /^audio\//.test(e.mime) && Array.isArray(e.peaks) && typeof e.file === 'string';
  if (!ok) throw new Error(BAD);
  return { id: e.id, createdAt: e.createdAt, offset: e.offset, day: e.day, duration: e.duration, mime: e.mime,
    peaks: e.peaks.map(Number).filter(Number.isFinite), title: String(e.title ?? ''), notes: String(e.notes ?? ''), status: 'saved' };
}

// Adds entries that are missing here. Entries already on this phone are left untouched.
export async function restoreBackup(file, onProgress) {
  let read, list;
  try {
    read = await readZip(file);
    const j = JSON.parse(new TextDecoder().decode(await read('journal.json')));
    if (j.app !== 'voice-journal' || j.version !== 1) throw 0;
    list = j.entries.map(e => [clean(e), e.file]);
    // Check every file before writing any of them.
    for (const [i, [, f]] of list.entries()) { onProgress(i + 1, list.length); await read(f); }
  } catch { throw new Error(BAD); }
  const have = new Set((await allEntries()).map(e => e.id));
  let added = 0;
  for (const [e, f] of list) {
    if (have.has(e.id)) continue;
    await putWhole(e, await read(f));
    added++;
  }
  return { added, skipped: list.length - added };
}
