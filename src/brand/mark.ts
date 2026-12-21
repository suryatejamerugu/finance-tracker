/**
 * The Finance Tracker orbital mark — the single source of truth for its
 * geometry. The header's <BrandMark> renders these exact shapes, and
 * scripts/build-brand.mjs turns them into every static asset (logo SVGs,
 * favicons, app icons, the portfolio card), so the mark can never drift
 * between the header, the browser tab and anywhere else it appears.
 *
 * Everything is drawn on a 32×32 grid: a glowing core, two orbital rings
 * (the front ring in the brand gradient, the back ring fainter) and a
 * satellite riding the front ring.
 */

export const MARK_VIEWBOX = 32;

export const BRAND_COLORS = {
  violet: '#8b5cf6',
  cyan: '#22d3ee',
  /** Darkest surface of the app's midnight theme — used behind app icons. */
  night: '#070910',
  tile: '#0d1020',
} as const;

export const MARK = {
  center: { x: 16, y: 16 },
  bloom: { r: 6, opacity: 0.55, blur: 2.2 },
  frontRing: { rx: 14, ry: 5.6, rotate: -30, stroke: 1.7 },
  backRing: { rx: 14, ry: 5.6, rotate: 38, stroke: 1.1, opacity: 0.45 },
  core: { r: 4.6 },
  satellite: { x: 27.4, y: 9.6, r: 1.9 },
} as const;

/**
 * The simplified small-size version (favicons, 16–48 px): no blur, one
 * strong ring plus a lighter back ring, a larger core and satellite, and
 * heavier strokes so it stays a recognisable planet-with-orbit at 16 px.
 */
export const MARK_SMALL = {
  center: { x: 16, y: 16 },
  frontRing: { rx: 13.2, ry: 5.4, rotate: -30, stroke: 2.5 },
  backRing: { rx: 13.2, ry: 5.4, rotate: 38, stroke: 1.6, opacity: 0.5 },
  core: { r: 5.4 },
  satellite: { x: 26.9, y: 9.4, r: 2.6 },
} as const;

export type MarkVariant = 'color' | 'mono' | 'favicon' | 'app-icon';

const n = (v: number) => String(Math.round(v * 1000) / 1000);

/**
 * Returns the mark as a standalone SVG document.
 *  - color:    full-colour violet → cyan, transparent background
 *  - mono:     white only, transparent background (rings are cut away
 *              around the core so it reads cleanly without colour)
 *  - favicon:  simplified geometry on a dark rounded tile
 *  - app-icon: full geometry, scaled down inside a dark rounded tile with a
 *              soft glow (apple-touch, PWA and maskable icons; content stays
 *              inside the maskable safe zone). Full-bleed square by default
 *              (iOS and maskable masks round it); `rounded` for "any" icons.
 */
export function markSvg(variant: MarkVariant, opts: { size?: number; idPrefix?: string; rounded?: boolean } = {}): string {
  const size = opts.size ?? 512;
  const p = opts.idPrefix ?? 'ft';
  const { violet, cyan, tile } = BRAND_COLORS;
  const c = MARK.center;
  const ellipse = (r: { rx: number; ry: number; rotate: number }, extra: string) =>
    `<ellipse cx="${c.x}" cy="${c.y}" rx="${n(r.rx)}" ry="${n(r.ry)}" transform="rotate(${r.rotate} ${c.x} ${c.y})" fill="none" ${extra}/>`;

  const ringGradient = `<linearGradient id="${p}-ring" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${violet}"/><stop offset="1" stop-color="${cyan}"/></linearGradient>`;
  const coreGradient = `<radialGradient id="${p}-core" cx="38%" cy="32%" r="70%"><stop offset="0" stop-color="#ffffff"/><stop offset=".45" stop-color="${cyan}"/><stop offset="1" stop-color="${violet}"/></radialGradient>`;

  if (variant === 'color') {
    const m = MARK;
    return svg(size, `0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`, 'Finance Tracker logo', [
      `<defs>${ringGradient}${coreGradient}<filter id="${p}-bloom" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${m.bloom.blur}"/></filter></defs>`,
      `<circle cx="${c.x}" cy="${c.y}" r="${m.bloom.r}" fill="${violet}" opacity="${m.bloom.opacity}" filter="url(#${p}-bloom)"/>`,
      ellipse(m.frontRing, `stroke="url(#${p}-ring)" stroke-width="${m.frontRing.stroke}"`),
      ellipse(m.backRing, `stroke="url(#${p}-ring)" stroke-width="${m.backRing.stroke}" opacity="${m.backRing.opacity}"`),
      `<circle cx="${c.x}" cy="${c.y}" r="${m.core.r}" fill="url(#${p}-core)"/>`,
      `<circle cx="${m.satellite.x}" cy="${m.satellite.y}" r="${m.satellite.r}" fill="${cyan}"/>`,
    ]);
  }

  if (variant === 'mono') {
    const m = MARK;
    const gap = m.core.r + 1.1;
    return svg(size, `0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`, 'Finance Tracker logo', [
      `<defs><mask id="${p}-cut" maskUnits="userSpaceOnUse" x="0" y="0" width="32" height="32"><rect width="32" height="32" fill="#fff"/><circle cx="${c.x}" cy="${c.y}" r="${n(gap)}" fill="#000"/><circle cx="${m.satellite.x}" cy="${m.satellite.y}" r="${n(m.satellite.r + 0.9)}" fill="#000"/></mask></defs>`,
      `<g mask="url(#${p}-cut)" fill="none" stroke="#fff">`,
      // One colour has no gradient or glow to carry weight, so strokes are
      // optically heavier here (same rings, same positions).
      ellipse(m.frontRing, `stroke-width="${n(m.frontRing.stroke * 1.35)}"`),
      ellipse(m.backRing, `stroke-width="${n(m.backRing.stroke * 1.4)}" opacity="${m.backRing.opacity + 0.15}"`),
      `</g>`,
      `<circle cx="${c.x}" cy="${c.y}" r="${m.core.r}" fill="#fff"/>`,
      `<circle cx="${m.satellite.x}" cy="${m.satellite.y}" r="${m.satellite.r}" fill="#fff"/>`,
    ]);
  }

  if (variant === 'favicon') {
    const m = MARK_SMALL;
    return svg(size, `0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`, 'Finance Tracker', [
      `<defs>${ringGradient}${coreGradient}</defs>`,
      `<rect width="32" height="32" rx="7.5" fill="${tile}"/>`,
      `<g transform="translate(16 16) scale(1.04) translate(-16 -16)">`,
      ellipse(m.backRing, `stroke="url(#${p}-ring)" stroke-width="${m.backRing.stroke}" opacity="${m.backRing.opacity}"`),
      ellipse(m.frontRing, `stroke="url(#${p}-ring)" stroke-width="${m.frontRing.stroke}" stroke-linecap="round"`),
      `<circle cx="${c.x}" cy="${c.y}" r="${m.core.r}" fill="url(#${p}-core)"/>`,
      `<circle cx="${m.satellite.x}" cy="${m.satellite.y}" r="${m.satellite.r}" fill="${cyan}"/>`,
      `</g>`,
    ]);
  }

  // app-icon: full mark inside the maskable safe zone (inner 80%), on a tile with a soft glow.
  const m = MARK;
  return svg(size, `0 0 ${MARK_VIEWBOX} ${MARK_VIEWBOX}`, 'Finance Tracker', [
    `<defs>${ringGradient}${coreGradient}`,
    `<radialGradient id="${p}-tile" cx="50%" cy="38%" r="75%"><stop offset="0" stop-color="#1a1740"/><stop offset=".55" stop-color="${tile}"/><stop offset="1" stop-color="${BRAND_COLORS.night}"/></radialGradient>`,
    `<filter id="${p}-bloom" x="-60%" y="-60%" width="220%" height="220%"><feGaussianBlur stdDeviation="${m.bloom.blur}"/></filter></defs>`,
    `<rect width="32" height="32" ${opts.rounded ? 'rx="7"' : ''} fill="url(#${p}-tile)"/>`,
    `<g transform="translate(16 16) scale(.74) translate(-16 -16)">`,
    `<circle cx="${c.x}" cy="${c.y}" r="${m.bloom.r + 1}" fill="${violet}" opacity="${m.bloom.opacity}" filter="url(#${p}-bloom)"/>`,
    ellipse(m.frontRing, `stroke="url(#${p}-ring)" stroke-width="${n(m.frontRing.stroke + 0.2)}"`),
    ellipse(m.backRing, `stroke="url(#${p}-ring)" stroke-width="${n(m.backRing.stroke + 0.1)}" opacity="${m.backRing.opacity}"`),
    `<circle cx="${c.x}" cy="${c.y}" r="${m.core.r}" fill="url(#${p}-core)"/>`,
    `<circle cx="${m.satellite.x}" cy="${m.satellite.y}" r="${m.satellite.r}" fill="${cyan}"/>`,
    `</g>`,
  ]);
}

function svg(size: number, viewBox: string, title: string, body: string[]) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${viewBox}" role="img" aria-label="${title}"><title>${title}</title>${body.join('')}</svg>\n`;
}
