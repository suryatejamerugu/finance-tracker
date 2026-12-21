#!/usr/bin/env node
// Generates every brand asset from the one geometry in src/brand/mark.ts:
//
//   node scripts/build-brand.mjs            SVGs + PNGs + favicon.ico + portfolio card
//
// SVGs need nothing but Node. PNG/ICO/WebP rendering uses a headless
// Chromium through Playwright (`npm i -D playwright && npx playwright install chromium`
// if you don't have it); without it the script writes the SVGs and stops.
// Output is committed, so nobody needs to run this unless the mark changes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from '../tests/_load.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pub = resolve(root, 'public');
// High-resolution brand files live outside public/ so they aren't shipped
// with every deploy of the app; public/ only gets what browsers request.
const brandDir = resolve(root, 'brand');
mkdirSync(brandDir, { recursive: true });
const target = (f) => (f.startsWith('brand/') ? resolve(root, f) : resolve(pub, f));
const { markSvg } = load(resolve(root, 'src/brand/mark.ts'));

// ---- SVGs ----------------------------------------------------------------
const svgs = {
  'brand/finance-tracker-logo.svg': markSvg('color', { size: 512, idPrefix: 'ftl' }),
  'brand/finance-tracker-logo-monochrome.svg': markSvg('mono', { size: 512, idPrefix: 'ftm' }),
  'brand/finance-tracker-favicon.svg': markSvg('favicon', { size: 32, idPrefix: 'ftf' }),
  'brand/finance-tracker-app-icon.svg': markSvg('app-icon', { size: 1024, idPrefix: 'fta', rounded: true }),
  'favicon.svg': markSvg('favicon', { size: 32, idPrefix: 'ftf' }),
  // Legacy filename from the old bar-chart icon, kept (with the new art) so
  // an installed app or a cached manifest that still points at it updates too.
  'icon.svg': markSvg('app-icon', { size: 512, idPrefix: 'fti', rounded: true }),
};
for (const [f, s] of Object.entries(svgs)) writeFileSync(target(f), s);
console.log('SVGs written');

// ---- Raster ----------------------------------------------------------------
let chromium;
try {
  ({ chromium } = createRequire(import.meta.url)('playwright'));
} catch {
  console.log('Playwright not found — skipping PNG/ICO/WebP. SVGs are up to date.');
  process.exit(0);
}
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ deviceScaleFactor: 1 });

async function png(svgText, size, background = 'transparent') {
  await page.setViewportSize({ width: size, height: size });
  const sized = svgText.replace(/width="\d+" height="\d+"/, `width="${size}" height="${size}"`);
  await page.setContent(`<!doctype html><html><body style="margin:0;background:${background}">${sized}</body></html>`);
  return page.screenshot({ type: 'png', omitBackground: background === 'transparent', clip: { x: 0, y: 0, width: size, height: size } });
}

const fav = svgs['favicon.svg'];
const appSquare = markSvg('app-icon', { size: 1024, idPrefix: 'fts' });
const appRounded = svgs['brand/finance-tracker-app-icon.svg'];
const out = {
  'favicon-16x16.png': await png(fav, 16),
  'favicon-32x32.png': await png(fav, 32),
  'favicon-48x48.png': await png(fav, 48),
  'apple-touch-icon.png': await png(appSquare, 180),
  'icon-180.png': await png(appSquare, 180), // legacy filename, new art
  'icon-192.png': await png(appRounded, 192),
  'icon-512.png': await png(appRounded, 512),
  'icon-maskable-512.png': await png(appSquare, 512),
  'brand/finance-tracker-app-icon-1024.png': await png(appRounded, 1024),
  'brand/finance-tracker-logo-2048.png': await png(svgs['brand/finance-tracker-logo.svg'], 2048),
  'brand/finance-tracker-logo-monochrome-2048.png': await png(svgs['brand/finance-tracker-logo-monochrome.svg'], 2048),
};
for (const [f, b] of Object.entries(out)) writeFileSync(target(f), b);

// favicon.ico with PNG-encoded 16/32/48 entries (supported by every current browser).
const icoImages = [16, 32, 48].map((s) => ({ s, data: out[`favicon-${s}x${s}.png`] }));
const header = Buffer.alloc(6 + 16 * icoImages.length);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(icoImages.length, 4);
let offset = header.length;
icoImages.forEach(({ s, data }, i) => {
  const e = 6 + i * 16;
  header.writeUInt8(s, e);
  header.writeUInt8(s, e + 1);
  header.writeUInt8(0, e + 2);
  header.writeUInt8(0, e + 3);
  header.writeUInt16LE(1, e + 4);
  header.writeUInt16LE(32, e + 6);
  header.writeUInt32LE(data.length, e + 8);
  header.writeUInt32LE(offset, e + 12);
  offset += data.length;
});
writeFileSync(resolve(pub, 'favicon.ico'), Buffer.concat([header, ...icoImages.map((i) => i.data)]));
console.log('PNGs and favicon.ico written');

// ---- Portfolio project card ------------------------------------------------
// Matches the portfolio's other thumbnails: square, dark charcoal, white mark
// on the left, two-line bold wordmark on the right, soft studio lighting.
const CARD = 2048;
const mono = svgs['brand/finance-tracker-logo-monochrome.svg'].replace(/width="\d+" height="\d+"/, 'width="100%" height="100%"');
await page.setViewportSize({ width: CARD, height: CARD });
await page.setContent(`<!doctype html><html><head><style>
  html,body{margin:0;width:${CARD}px;height:${CARD}px;overflow:hidden}
  body{
    background:
      radial-gradient(120% 90% at 18% 8%, rgba(255,255,255,.075), transparent 55%),
      radial-gradient(90% 70% at 85% 100%, rgba(0,0,0,.45), transparent 60%),
      linear-gradient(155deg, #2b2c2f 0%, #232426 45%, #1b1c1e 100%);
    display:flex;align-items:center;justify-content:center;
    font-family:'Inter','Inter Display',system-ui,sans-serif;
  }
  .grain{position:absolute;inset:0;opacity:.045;mix-blend-mode:overlay}
  .lockup{display:flex;align-items:center;gap:${CARD * 0.03}px;
    filter: drop-shadow(0 ${CARD * 0.012}px ${CARD * 0.022}px rgba(0,0,0,.55)) drop-shadow(0 1px 0 rgba(255,255,255,.06));}
  .mark{width:${CARD * 0.3}px;height:${CARD * 0.3}px;flex:none}
  .word{color:#fff;font-weight:700;font-size:${CARD * 0.1}px;line-height:.98;letter-spacing:-.025em}
  .word span{display:block}
  .word span:last-child{color:#f1f2f4}
</style></head><body>
  <svg class="grain" width="100%" height="100%"><filter id="n"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 0 .9 0"/></filter><rect width="100%" height="100%" filter="url(#n)"/></svg>
  <div class="lockup"><div class="mark">${mono}</div><div class="word"><span>Finance</span><span>Tracker</span></div></div>
</body></html>`);
await page.evaluate(() => document.fonts.ready);
const fit = await page.evaluate((target) => {
  const l = document.querySelector('.lockup');
  const w = l.getBoundingClientRect().width;
  const k = target / w;
  l.style.transform = `scale(${k})`;
  return { w, k };
}, CARD * 0.8);
const cardPng = await page.screenshot({ type: 'png', clip: { x: 0, y: 0, width: CARD, height: CARD } });
writeFileSync(resolve(brandDir, 'finance-tracker-portfolio-card.png'), cardPng);
const webp = await page.evaluate(async (b64) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + b64;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  c.getContext('2d').drawImage(img, 0, 0);
  return c.toDataURL('image/webp', 0.9).split(',')[1];
}, cardPng.toString('base64'));
writeFileSync(resolve(brandDir, 'finance-tracker-portfolio-card.webp'), Buffer.from(webp, 'base64'));
console.log('Portfolio card written', fit);
await browser.close();
