// Draws a recording as a strand of light. Bead size is loudness; colour is the hour it was spoken.
const STOPS = [[0, 300], [5, 262], [7, 158], [12, 188], [17, 222], [20, 268], [24, 300]];
export function hueAt(hour) {
  const i = STOPS.findIndex(([h]) => h > hour);
  const [h0, a] = STOPS[i - 1], [h1, b] = STOPS[i];
  return a + (b - a) * (hour - h0) / (h1 - h0);
}
export const hourOf = e => { const d = new Date(e.createdAt - e.offset * 60000); return d.getUTCHours() + d.getUTCMinutes() / 60; };

function prepare(canvas) {
  const r = Math.min(devicePixelRatio || 1, 3), w = canvas.clientWidth, h = canvas.clientHeight;
  if (canvas.width !== Math.round(w * r) || canvas.height !== Math.round(h * r)) { canvas.width = w * r; canvas.height = h * r; }
  const c = canvas.getContext('2d');
  c.setTransform(r, 0, 0, r, 0, 0);
  c.clearRect(0, 0, w, h);
  return [c, w, h];
}
function bead(c, x, y, size, hue, alpha) {
  c.fillStyle = `hsl(${hue} 85% 72% / ${alpha * .16})`;
  c.beginPath(); c.arc(x, y, size * 2.3, 0, 7); c.fill();
  c.fillStyle = `hsl(${hue} 90% 82% / ${alpha})`;
  c.beginPath(); c.arc(x, y, size, 0, 7); c.fill();
}

// progress: 0..1 dims what has not been played yet; omit to show the strand fully lit.
export function drawStrand(canvas, entry, progress = 1) {
  const [c, w, h] = prepare(canvas);
  if (!w) return;
  const hue = hueAt(hourOf(entry)), gap = h > 60 ? 7 : 6, count = Math.floor(w / gap);
  const src = entry.peaks.length ? entry.peaks : [0];
  const top = Math.max(.15, ...src);
  const phase = entry.createdAt % 628 / 100;
  const y = x => h / 2 + Math.sin(x / 58 + phase) * h * .1;
  c.strokeStyle = `hsl(${hue} 60% 70% / .4)`;
  c.lineWidth = 1;
  c.beginPath();
  for (let x = 0; x <= w; x += 4) c.lineTo(x, y(x));
  c.stroke();
  for (let i = 0; i < count; i++) {
    const from = Math.floor(i / count * src.length), to = Math.max(from + 1, Math.floor((i + 1) / count * src.length));
    const v = Math.max(...src.slice(from, to)) / top, x = (i + .5) * gap;
    const lit = i / count <= progress;
    const reach = v * h * .34, size = 1 + v * 1.5;
    if (reach > 4) {
      c.strokeStyle = `hsl(${hue} 80% 75% / ${lit ? .55 : .18})`;
      c.beginPath(); c.moveTo(x, y(x) - reach); c.lineTo(x, y(x) + reach); c.stroke();
      bead(c, x, y(x) - reach, size, hue, lit ? 1 : .3);
      bead(c, x, y(x) + reach, size, hue, lit ? 1 : .3);
    } else bead(c, x, y(x), size, hue, lit ? .9 : .3);
  }
}

// The live strand hangs down the screen; the newest sound is at the top.
export function drawLive(canvas, levels, hue, time, still) {
  const [c, w, h] = prepare(canvas);
  const gap = 9, top = 210, bottom = h - 190, rows = Math.max(0, Math.floor((bottom - top) / gap));
  const sway = still ? 0 : time / 1600;
  const cx = y => w / 2 + Math.sin(y / 110 + sway) * 14;
  c.strokeStyle = `hsl(${hue} 60% 70% / .4)`;
  c.beginPath();
  for (let y = top; y <= bottom; y += 6) c.lineTo(cx(y), y);
  c.stroke();
  for (let i = 0; i < rows; i++) {
    const v = levels[levels.length - 1 - i] ?? 0, y = top + i * gap, x = cx(y), fade = 1 - i / rows * .75;
    const reach = v * w * .38;
    if (reach < 5) { bead(c, x, y, 1.4, hue, fade * .8); continue; }
    c.strokeStyle = `hsl(${hue} 80% 75% / ${fade * .5})`;
    c.beginPath(); c.moveTo(x - reach, y + reach * .12); c.quadraticCurveTo(x, y - reach * .12, x + reach, y + reach * .12); c.stroke();
    bead(c, x - reach, y + reach * .12, 1.6 + v * 2, hue, fade);
    bead(c, x + reach, y + reach * .12, 1.6 + v * 2, hue, fade);
  }
}
