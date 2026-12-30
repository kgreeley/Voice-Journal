import { allEntries, putEntry, removeEntry, audioBlob } from './db.js';
import { startRecording, dayOf } from './recorder.js';
import { drawStrand, drawLive, hueAt, hourOf } from './strand.js';
import { createBackup, restoreBackup } from './backup.js';

const $ = id => document.getElementById(id);
const audio = $('audio');
let entries = [], rec = null, current = null;

const clock = s => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`; };
const dayDate = day => new Date(`${day}T12:00:00Z`);
const longDay = day => dayDate(day).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC',
  ...(day.slice(0, 4) !== String(new Date().getFullYear()) && { year: 'numeric' }) });
const timeOf = e => new Date(e.createdAt - e.offset * 60000).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
const nameOf = e => e.title || `Log ${entries.length - entries.indexOf(e)}`;
const size = b => b < 1e6 ? 'less than 1 MB' : b < 1e9 ? `${Math.round(b / 1e6)} MB` : `${(b / 1e9).toFixed(1)} GB`;
const problem = err => err?.name === 'QuotaExceededError' ? 'This phone is out of storage. Free some space, then try again.' : err?.message || 'Something went wrong.';

function el(tag, props, ...kids) { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; }
function show(id) { for (const s of ['home', 'recording', 'entry']) $(s).hidden = s !== id; }
function notice(text) { $('notice').textContent = text; $('notice').hidden = !text; if (text) scrollTo(0, 0); }

function ask(text, yes) {
  $('confirm-text').textContent = text; $('confirm-yes').textContent = yes;
  const d = $('confirm'); d.returnValue = ''; d.showModal();
  return new Promise(ok => d.addEventListener('close', () => ok(d.returnValue === 'yes'), { once: true }));
}
$('confirm-yes').onclick = () => $('confirm').close('yes');
$('confirm-no').onclick = () => $('confirm').close();

async function load() {
  entries = (await allEntries()).filter(e => e.status === 'saved').sort((a, b) => b.createdAt - a.createdAt);
}

// ---------- Home ----------
function renderHome() {
  const today = dayOf(new Date()), mine = entries.filter(e => e.day === today);
  $('today').textContent = longDay(today);
  $('today-status').textContent = mine.length
    ? `${mine.length} ${mine.length === 1 ? 'entry' : 'entries'} today, ${clock(mine.reduce((s, e) => s + e.duration, 0))} recorded`
    : 'Nothing recorded today yet.';
  $('search').hidden = !entries.length;
  const q = $('search').value.trim().toLocaleLowerCase();
  const found = q ? entries.filter(e => `${nameOf(e)}\n${e.notes}`.toLocaleLowerCase().includes(q)) : entries;
  const log = $('log');
  log.replaceChildren();
  if (!found.length) {
    log.append(el('p', { className: 'empty', textContent: q ? 'No titles or notes match that search.'
      : 'Tap Record and say what happened today. Each entry is kept here under its date, on this phone only.' }));
    return;
  }
  const strands = [];
  let day, list;
  for (const e of found) {
    if (e.day !== day) {
      day = e.day; list = el('ul');
      log.append(el('section', { className: 'day' }, el('h2', { textContent: day === today ? 'Today' : longDay(day) }), list));
    }
    const canvas = el('canvas'); canvas.setAttribute('aria-hidden', 'true');
    const b = el('button', { className: 'item', type: 'button', onclick: () => openEntry(e) },
      el('strong', { textContent: nameOf(e) }), el('span', { textContent: `${timeOf(e)}, ${clock(e.duration)}` }), canvas);
    list.append(el('li', {}, b));
    strands.push([canvas, e]);
  }
  for (const [c, e] of strands) seen.observe(Object.assign(c, { entry: e }));
}
const seen = new IntersectionObserver(list => {
  for (const i of list) if (i.isIntersecting) { drawStrand(i.target, i.target.entry); seen.unobserve(i.target); }
}, { rootMargin: '300px' });
$('search').oninput = renderHome;

async function home() {
  audio.pause(); audio.removeAttribute('src'); audio.load();
  if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null; }
  current = null;
  await load(); show('home'); renderHome();
}

// ---------- Recording ----------
const still = matchMedia('(prefers-reduced-motion: reduce)');
let unlock = null;
$('record').onclick = async () => {
  if (rec || $('record').disabled) return;
  $('record').disabled = true; notice('');
  navigator.storage?.persist?.().catch(() => {});
  try {
    rec = await startRecording(changed);
    // Lets a second open window know this recording is live, so it is not "recovered".
    navigator.locks?.request('recording', { mode: 'shared' }, () => new Promise(ok => { unlock = ok; }));
    $('rec-day').textContent = longDay(rec.entry.day);
    recState(''); show('recording'); $('stop').focus({ preventScroll: true });
    requestAnimationFrame(frame);
  } catch (err) {
    rec = null;
    notice(err.name === 'NotAllowedError' ? 'The microphone is blocked. Allow microphone access for Voice Journal in your phone’s settings. If it is already allowed, close the app fully and open it again.'
      : err.name === 'NotFoundError' ? 'No microphone was found on this device.' : `Recording could not start. ${problem(err)}`);
  } finally { $('record').disabled = false; }
};
function recState(text) {
  $('rec-state').textContent = text || (rec.paused ? 'Paused' : 'Recording');
  $('pause').textContent = rec.paused ? 'Resume' : 'Pause';
}
function changed(why) {
  if (!rec) return;
  if (why === 'interrupted') recState('Your phone took the microphone. Resume when you are ready.');
  else finish(why);
}
function frame(t) {
  if (!rec) return;
  $('rec-time').textContent = clock(rec.seconds());
  drawLive($('live'), rec.levels, hueAt(hourOf(rec.entry)), t, still.matches);
  requestAnimationFrame(frame);
}
$('pause').onclick = () => {
  if (!rec.paused) { rec.pause(); recState(''); }
  else recState(rec.resume() ? '' : 'The microphone is still in use. Try again in a moment, or save what you have.');
};
async function finish(why) {
  if (!rec || rec.closing) return;
  rec.closing = true;
  const r = rec;
  $('stop').disabled = $('pause').disabled = $('discard').disabled = true;
  let text = '', saved = null;
  try {
    const { entry, failure } = await r.save();
    saved = entry;
    if (!entry) text = 'The microphone produced no sound, so there was nothing to save.';
    else if (failure) text = `Recording stopped early. ${problem(failure)} Everything up to that point is saved.`;
    else if (why === 'ended') text = 'Your phone turned the microphone off. Everything up to that point is saved.';
  } catch (err) { text = `The entry could not be finished. ${problem(err)} Open the app again to recover it.`; }
  endRecording();
  await home();
  notice(text);
  if (saved && !text) openEntry(entries.find(e => e.id === saved.id));
}
function endRecording() {
  rec = null; unlock?.(); unlock = null;
  $('stop').disabled = $('pause').disabled = $('discard').disabled = false;
}
$('stop').onclick = () => finish();
$('discard').onclick = async () => {
  const r = rec;
  if (!r.paused) { r.pause(); recState(''); }
  if (!await ask('Discard this recording? It cannot be recovered.', 'Discard') || rec !== r || r.closing) return;
  r.closing = true;
  try { await r.discard(); } catch (err) { notice(problem(err)); }
  endRecording(); home();
};

// ---------- Entry ----------
let audioUrl = null, saving = Promise.resolve(), saveTimer = null, pos = 0;
async function openEntry(e) {
  current = e; pos = 0;
  $('entry-day').textContent = longDay(e.day);
  $('title').value = e.title; $('title').placeholder = nameOf(e); $('notes').value = e.notes; $('save-state').textContent = '';
  $('entry-meta').textContent = `Log ${entries.length - entries.indexOf(e)}, recorded at ${timeOf(e)}`;
  show('entry'); scrollTo(0, 0); progress();
  $('play').disabled = true;
  const blob = await audioBlob(e);
  if (current !== e) return;
  audioUrl = URL.createObjectURL(blob);
  $('play').disabled = !blob.size;
  if (!blob.size) $('save-state').textContent = 'The audio for this entry is missing.';
}
function progress() {
  if (!current) return;
  const total = current.duration || 1;
  $('seek').value = Math.round(pos / total * 1000);
  $('seek').setAttribute('aria-valuetext', `${clock(pos)} of ${clock(total)}`);
  $('play-time').textContent = `${clock(Math.min(pos, total))} of ${clock(total)}`;
  $('play').textContent = audio.paused ? 'Play' : 'Pause';
  drawStrand($('entry-strand'), current, pos ? pos / total : 1);
}
$('play').onclick = async () => {
  if (!audio.paused) return audio.pause();
  if (pos >= current.duration - .15) pos = 0;
  // Reset the source every time: home-screen apps on iOS 26 can otherwise play silence (WebKit 295518).
  const from = pos;
  audio.src = audioUrl;
  if (from) audio.addEventListener('loadedmetadata', () => { audio.currentTime = from; }, { once: true });
  try { await audio.play(); } catch (err) { if (err.name !== 'AbortError') $('save-state').textContent = 'This phone could not play the recording. Its audio is still in your backup.'; }
};
audio.ontimeupdate = () => { if (!audio.paused && !audio.seeking) { pos = audio.currentTime; progress(); } };
audio.onplay = progress;
audio.onpause = progress;
audio.onended = () => { pos = 0; progress(); };
$('seek').oninput = () => {
  pos = $('seek').value / 1000 * current.duration;
  if (!audio.paused) audio.currentTime = pos;
  progress();
};
function store() {
  clearTimeout(saveTimer); saveTimer = null;
  const e = current;
  if (!e) return saving;
  e.title = $('title').value.trim(); e.notes = $('notes').value;
  return saving = saving.then(() => putEntry(e)).then(() => { if (current === e) $('save-state').textContent = 'Saved'; },
    err => { $('save-state').textContent = `Not saved. ${problem(err)}`; throw err; });
}
$('title').oninput = $('notes').oninput = () => { $('save-state').textContent = ''; clearTimeout(saveTimer); saveTimer = setTimeout(() => store().catch(() => {}), 400); };
document.addEventListener('visibilitychange', () => { if (document.hidden && saveTimer) store().catch(() => {}); });
$('back').onclick = async () => { try { if (saveTimer) await store(); else await saving; } catch { saving = Promise.resolve(); return; } home(); };
$('delete').onclick = async () => {
  if (!await ask('Delete this entry and its audio? It cannot be recovered.', 'Delete')) return;
  clearTimeout(saveTimer); saveTimer = null;
  try { await saving.catch(() => {}); saving = Promise.resolve(); await removeEntry(current.id); home(); }
  catch (err) { $('save-state').textContent = `Not deleted. ${problem(err)}`; }
};

// ---------- Backup ----------
let file = null;
const say = t => { $('backup-state').textContent = t; };
$('open-backup').onclick = async () => {
  file = null; $('make-backup').hidden = false; $('save-backup').hidden = true; say(''); $('storage').textContent = '';
  $('backup').showModal();
  const s = navigator.storage, est = await s?.estimate?.().catch(() => null), kept = await s?.persisted?.().catch(() => false);
  if (est) $('storage').textContent = `Using ${size(est.usage)} on this phone. ` + (kept ? 'Your phone will not clear it automatically.' : 'Your phone may clear it if storage runs very low, so back up regularly.');
};
$('close-backup').onclick = () => $('backup').close();
async function busy(work) {
  const all = [$('make-backup'), $('restore')];
  all.forEach(b => { b.disabled = true; });
  try { await work(); } catch (err) { say(problem(err)); } finally { all.forEach(b => { b.disabled = false; }); }
}
$('make-backup').onclick = () => busy(async () => {
  file = await createBackup((i, n) => say(`Packing entry ${i} of ${n}`));
  // A second tap is needed because iOS only opens the share sheet directly from a tap.
  $('make-backup').hidden = true; $('save-backup').hidden = false; say(`Ready: ${file.name}, ${size(file.size)}.`);
});
$('save-backup').onclick = async () => {
  if (navigator.canShare?.({ files: [file] }) && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ files: [file] }); say('Handed to the app you chose. Check that the file is there.'); }
    catch (err) { say(err.name === 'AbortError' ? 'Not saved yet.' : `Not saved. ${problem(err)}`); }
    return;
  }
  const url = URL.createObjectURL(file);
  el('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
  say('Check your downloads for the file.');
};
$('restore').onchange = () => busy(async () => {
  const f = $('restore').files[0];
  $('restore').value = '';
  if (!f) return;
  try {
    const { added, skipped } = await restoreBackup(f, (i, n) => say(`Checking entry ${i} of ${n}`));
    say(`${added} added, ${skipped} already here.`);
  } finally { await load(); renderHome(); }
});

// ---------- Launch ----------
async function recover() {
  const run = async lock => {
    if (!lock) return 0;
    let n = 0;
    for (const e of (await allEntries()).filter(x => x.status === 'recording')) {
      if ((await audioBlob(e)).size) { await putEntry({ ...e, status: 'saved' }); n++; } else await removeEntry(e.id);
    }
    return n;
  };
  return navigator.locks ? navigator.locks.request('recording', { ifAvailable: true }, run) : run(true);
}
function installHint() {
  const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (matchMedia('(display-mode: standalone)').matches || navigator.standalone || !ios) return;
  $('install').textContent = 'Install this before you record. In Safari, tap Share, then Add to Home Screen, and open it from there. Recordings made in this browser tab do not carry over to the installed app.';
  $('install').hidden = false;
}
addEventListener('resize', () => { if (!$('home').hidden) renderHome(); else if (current) progress(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && !$('home').hidden) renderHome(); });
installHint();
try {
  const n = await recover();
  await home();
  if (n) notice(n === 1 ? 'A recording was cut off last time. What it captured is saved below.' : `${n} recordings were cut off. What they captured is saved below.`);
} catch (err) { show('home'); notice(`Your journal could not be opened. ${problem(err)} If you are in a private window, open a normal one.`); }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => notice('Offline use is not set up yet. Open the app once more while you are online.'));
