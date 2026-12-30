// End-to-end check in Chromium with a simulated microphone: node tests/e2e.cjs [screenshot-dir]
const { chromium } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const root = path.join(__dirname, '..'), shots = process.argv[2];
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };
const serve = () => new Promise(ok => { const s = http.createServer((q, r) => {
  const f = path.join(root, q.url === '/' ? 'index.html' : q.url.split('?')[0]);
  if (!f.startsWith(root) || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': mime[path.extname(f)] || 'application/octet-stream' }).end(fs.readFileSync(f)); }).listen(8123, () => ok(s)); });
const wait = ms => new Promise(r => setTimeout(r, ms));
const step = m => console.log('ok  ' + m);
(async () => {
  let server = await serve();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vj-'));
  const ctx = await chromium.launchPersistentContext(dir, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: false, permissions: ['microphone'], acceptDownloads: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'] });
  const urls = new Set(), errors = [];
  ctx.on('request', r => urls.add(new URL(r.url()).protocol + '//' + new URL(r.url()).host));
  const open = async () => { const p = await ctx.newPage(); p.on('pageerror', e => errors.push(e.message)); p.on('console', m => m.type() === 'error' && errors.push(m.text())); await p.goto('http://localhost:8123/'); await p.waitForSelector('#log > *'); return p; };
  const shot = (p, n) => shots && p.screenshot({ path: path.join(shots, n + '.png') });
  let p = await open();
  await p.evaluate(() => navigator.serviceWorker.ready); await shot(p, '1-empty');

  await p.click('#record'); await p.waitForSelector('#recording:not([hidden])'); await wait(4200); await shot(p, '2-recording');
  await p.click('#pause'); const t1 = await p.textContent('#rec-time'); await wait(1500); assert.equal(await p.textContent('#rec-time'), t1);
  await p.click('#pause'); await wait(2000); await p.click('#stop'); await p.waitForSelector('#entry:not([hidden])');
  step('records, pauses, resumes, saves');
  const rows = p => p.evaluate(async () => { const db = await import('./js/db.js'); const out = [];
    for (const e of await db.allEntries()) { const b = await (await db.audioBlob(e)).arrayBuffer(); const h = [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].join();
      const a = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(b.slice(0)); const d = a.getChannelData(0); let max = 0; for (const v of d) max = Math.max(max, Math.abs(v));
      out.push({ ...e, hash: h, bytes: b.byteLength, decoded: a.duration, max }); } return out; });
  let [e] = await rows(p);
  assert(Math.abs(e.decoded - e.duration) < .7 && e.max > .01, JSON.stringify([e.decoded, e.duration, e.max])); assert(e.duration > 5.5 && e.duration < 7.5);
  step(`audio decodes in full: ${e.decoded.toFixed(1)} s heard, ${e.duration.toFixed(1)} s shown, ${e.mime}`);
  await p.fill('#title', 'First night in the forest'); await p.fill('#notes', 'Everything glows.'); await p.waitForFunction(() => document.getElementById('save-state').textContent === 'Saved');
  await p.click('#play'); await wait(1200); assert(await p.evaluate(() => document.getElementById('audio').currentTime) > .5);
  await p.evaluate(() => { const s = document.getElementById('seek'); s.value = 700; s.dispatchEvent(new Event('input')); }); await wait(700);
  const at = await p.evaluate(() => document.getElementById('audio').currentTime); assert(at > e.duration * .65, 'seek ' + at); await shot(p, '3-entry');
  await p.click('#play'); await p.click('#back'); await p.waitForSelector('.item'); step('plays, seeks, keeps title and notes');

  await p.click('#record'); await p.waitForSelector('#recording:not([hidden])'); await wait(4500);
  const other = await open(); assert.equal(await other.locator('.item').count(), 1); await other.close(); step('a second window leaves a live recording alone');
  await p.close(); p = await open(); await p.waitForSelector('#notice:not([hidden])');
  assert.equal(await p.locator('.item').count(), 2); const r = (await rows(p)).find(x => x.id !== e.id); assert(r.decoded > 2.5, 'recovered ' + r.decoded); assert(Math.abs(r.decoded - r.duration) < 1.2, 'recovered length shown ' + r.duration);
  step(`app killed mid-recording: ${r.decoded.toFixed(1)} s of about 4.5 recovered`);

  await p.click('#record'); await p.waitForSelector('#recording:not([hidden])'); await wait(1200); await p.click('#discard'); await p.click('#confirm-yes'); await p.waitForSelector('#home:not([hidden])');
  assert.equal((await rows(p)).length, 2); step('discard leaves nothing behind');
  await p.fill('#search', 'glows'); assert.equal(await p.locator('.item').count(), 1); await p.fill('#search', '');

  const before = await rows(p);
  await p.click('#open-backup'); await p.click('#make-backup'); await p.waitForSelector('#save-backup:not([hidden])'); await shot(p, '4-backup');
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#save-backup')]); const zip = path.join(dir, 'b.zip'); await dl.saveAs(zip);
  require('child_process').execFileSync('python3', ['-I', '-c', 'import zipfile,sys;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;print("    zip holds",z.namelist())', zip], { stdio: 'inherit' });
  await p.click('#close-backup'); await p.click('.item >> nth=1'); await p.click('#delete'); await p.click('#confirm-yes'); await p.waitForSelector('.item'); assert.equal(await p.locator('.item').count(), 1);
  const bad = path.join(dir, 'bad.zip'), raw = fs.readFileSync(zip); raw[200] ^= 255; fs.writeFileSync(bad, raw);
  await p.click('#open-backup'); await p.setInputFiles('#restore', bad); await p.waitForFunction(() => /damaged/.test(document.getElementById('backup-state').textContent)); assert.equal((await rows(p)).length, 1);
  await p.setInputFiles('#restore', zip); await p.waitForFunction(() => /1 added, 1 already/.test(document.getElementById('backup-state').textContent));
  const k = l => JSON.stringify(l.sort((a, b) => a.createdAt - b.createdAt)); assert.equal(k(await rows(p)), k(before)); step('backup opens as a normal zip, restores byte for byte, damaged file refused');

  // evaluate runs under the page policy, so these are the same rules the app lives with.
  for (const how of ['fetch', 'beacon', 'image', 'socket']) {
    const blocked = await p.evaluate(how => new Promise(ok => { document.addEventListener('securitypolicyviolation', () => ok(true), { once: true }); setTimeout(() => ok(false), 1500);
      const u = 'https://example.com/x'; if (how === 'fetch') fetch(u).catch(() => {}); if (how === 'beacon') navigator.sendBeacon(u, 'x'); if (how === 'image') new Image().src = u; if (how === 'socket') { try { new WebSocket('wss://example.com'); } catch {} } }), how);
    assert(blocked, how + ' was not blocked'); }
  errors.length = 0; step('browser blocks fetch, beacon, image and socket calls out of the app');

  await p.close(); server.closeAllConnections(); await new Promise(r => server.close(r));
  p = await open(); assert.equal(await p.locator('.item').count(), 2); await p.evaluate(() => document.fonts.ready); assert(await p.evaluate(() => [...document.fonts].some(f => f.status === 'loaded'))); await shot(p, '5-home'); 
  await p.click('.item'); await p.click('#play'); await wait(800); assert(await p.evaluate(() => document.getElementById('audio').currentTime) > .2); step('with the server switched off: opens, lists, plays');
  await ctx.setOffline(true); await p.click('#back'); await p.click('#record'); await p.waitForSelector('#recording:not([hidden])'); await wait(2500); await p.click('#stop'); await p.waitForSelector('#entry:not([hidden])'); step('records with no connection');
  const outside = [...urls].filter(u => !/localhost:8123|^blob:|example\.com/.test(u)); assert.deepEqual(outside, []); assert.deepEqual(errors, []); step('no outside requests, no page errors');
  await ctx.close(); fs.rmSync(dir, { recursive: true, force: true });
})().catch(e => { console.error('FAILED', e); process.exit(1); });
