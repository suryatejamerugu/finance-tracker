# Finance Tracker brand assets

All of these are generated from one source of truth, `src/brand/mark.ts` (the
same geometry the app header's `<BrandMark>` renders), by `npm run brand`.
Regenerate them only when the mark changes; then bump the `?v=` suffix on the
icon links in `index.html`, the static pages and `public/manifest.webmanifest`.

| File | Use |
|---|---|
| `finance-tracker-logo.svg` / `-2048.png` | Full-colour violet → cyan mark, transparent background |
| `finance-tracker-logo-monochrome.svg` / `-2048.png` | White one-colour mark, transparent background (dark surfaces) |
| `finance-tracker-favicon.svg` | Simplified small-size mark on a dark tile (same as `public/favicon.svg`) |
| `finance-tracker-app-icon.svg` / `-1024.png` | High-resolution app icon (rounded tile) |
| `finance-tracker-portfolio-card.webp` / `.png` | 2048 × 2048 portfolio project thumbnail (monochrome, charcoal) |

Served by the app from `public/`: `favicon.ico` (16/32/48), `favicon.svg`,
`favicon-16x16.png`, `favicon-32x32.png`, `favicon-48x48.png`,
`apple-touch-icon.png` (180), `icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`, plus `icon.svg` / `icon-180.png` (old file names, new
art, for installs that cached them).

The PNGs were losslessly recompressed after rendering (Pillow `optimize=True`).
