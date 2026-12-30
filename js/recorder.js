import { putChunk, putEntry, removeEntry } from './db.js';

// WebM/Opus first: iOS 26 shipped a bug that cut the end off MP4 recordings (WebKit 299164).
const TYPES = ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm'];
// Shorter slices produce empty data on Safari 26 (WebKit 301507).
const SLICE = 1000;
const BINS = 160;

export function dayOf(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function squeeze(levels) {
  if (levels.length <= BINS) return levels.map(v => Math.round(v * 100) / 100);
  return Array.from({ length: BINS }, (_, i) => {
    const part = levels.slice(Math.floor(i * levels.length / BINS), Math.floor((i + 1) * levels.length / BINS));
    return Math.round(Math.max(...part) * 100) / 100;
  });
}

// onChange(reason) fires when recording pauses, resumes, is interrupted, or fails.
export async function startRecording(onChange) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: true, autoGainControl: true } });
  let ctx, wake, timer, media, entry;
  const track = stream.getAudioTracks()[0];
  const release = () => {
    clearInterval(timer);
    stream.getTracks().forEach(t => t.stop());
    ctx?.close().catch(() => {});
    wake?.release().catch(() => {});
    document.removeEventListener('visibilitychange', holdScreen);
  };
  // iOS stops the microphone when the screen locks, so keep it awake while recording.
  async function holdScreen() {
    if (document.visibilityState !== 'visible') return;
    try { wake = await navigator.wakeLock?.request('screen'); } catch { /* low battery: recording still works */ }
  }

  try {
    const mimeType = TYPES.find(t => MediaRecorder.isTypeSupported(t));
    media = new MediaRecorder(stream, { ...(mimeType && { mimeType }), audioBitsPerSecond: 64000 });
    const now = new Date();
    entry = { id: crypto.randomUUID(), createdAt: now.getTime(), offset: now.getTimezoneOffset(), day: dayOf(now),
      duration: 0, mime: media.mimeType || mimeType || 'audio/mp4', peaks: [], title: '', notes: '', status: 'recording' };
    await putEntry(entry);
  } catch (err) { release(); throw err; }

  const levels = [];
  let read = () => 0;
  try {
    ctx = new AudioContext();
    ctx.resume().catch(() => {});
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Uint8Array(an.fftSize);
    read = () => {
      an.getByteTimeDomainData(buf);
      let s = 0;
      for (const v of buf) s += ((v - 128) / 128) ** 2;
      return Math.min(1, Math.sqrt(s / buf.length) * 5);
    };
  } catch { /* the level display is optional */ }

  let n = 0, bytes = 0, elapsed = 0, since = 0, failure = null, finished = false;
  let writes = Promise.resolve();
  const seconds = () => elapsed + (since ? (performance.now() - since) / 1000 : 0);
  const running = on => {
    if (on && !since) since = performance.now();
    if (!on && since) { elapsed = seconds(); since = 0; }
  };
  const fail = err => {
    if (failure) return;
    failure = err;
    if (media.state !== 'inactive') media.stop();
    onChange('failed');
  };

  media.ondataavailable = ({ data }) => {
    if (!data.size) return;
    const i = n++;
    const snapshot = { ...entry, duration: seconds(), peaks: squeeze(levels) };
    bytes += data.size;
    writes = writes.then(async () => {
      if (failure) return;
      await putChunk(entry.id, i, await data.arrayBuffer());
      if (!finished) await putEntry(snapshot);
    }).catch(fail);
  };
  media.onerror = e => fail(e.error || new Error('Recording failed'));
  const stopped = new Promise(ok => { media.onstop = () => { running(false); ok(); }; });
  track.onended = () => { if (!finished) onChange('ended'); };
  track.onmute = () => { if (media.state === 'recording') { media.pause(); running(false); onChange('interrupted'); } };

  try { media.start(SLICE); } catch (err) { release(); await removeEntry(entry.id); throw err; }
  running(true);
  timer = setInterval(() => { if (since) levels.push(read()); }, 100);
  document.addEventListener('visibilitychange', holdScreen);
  holdScreen();

  async function close() {
    finished = true;
    if (media.state !== 'inactive') media.stop();
    await stopped;
    release();
    await writes;
  }
  return {
    entry, levels, seconds,
    get paused() { return media.state === 'paused'; },
    pause() { if (media.state === 'recording') { media.pause(); running(false); } },
    resume() { if (media.state === 'paused' && !track.muted) { media.resume(); running(true); ctx?.resume().catch(() => {}); return true; } return false; },
    // Resolves to the saved entry, or null when the microphone produced nothing.
    async save() {
      await close();
      if (!bytes) { await removeEntry(entry.id); return { entry: null, failure }; }
      const done = { ...entry, duration: seconds(), peaks: squeeze(levels), status: 'saved' };
      await putEntry(done);
      return { entry: done, failure };
    },
    async discard() { await close(); await removeEntry(entry.id); },
  };
}
