// Regenerates icons/: node tests/icons.cjs
const { chromium } = require('playwright');
(async () => {
  const b = await chromium.launch();
  for (const s of [180, 192, 512]) {
    const p = await b.newPage({ viewport: { width: s, height: s } });
    const v = [.12, .3, .62, .4, .95, .7, .34, .55, .2, .1];
    const g = v.map((a, i) => { const x = 22 + i * 6.2, r = a * 25, y = 50 + Math.sin(i / 1.6) * 3;
      return `<path d="M${x} ${y - r}V${y + r}" stroke="#7fe9dc" stroke-width="1.6" opacity=".6"/><circle cx="${x}" cy="${y - r}" r="${1.7 + a}" fill="#c9fff6"/><circle cx="${x}" cy="${y + r}" r="${1.7 + a}" fill="#c9fff6"/>`; }).join('');
    await p.setContent(`<style>body{margin:0}svg{display:block}</style><svg width="${s}" height="${s}" viewBox="0 0 100 100"><rect width="100" height="100" fill="#14264a"/>${g}</svg>`);
    await p.screenshot({ path: `${__dirname}/../icons/icon-${s}.png` });
  }
  await b.close();
})();
