import { useId } from 'react';

/** Catmull-Rom → cubic Bézier, so a handful of monthly points reads as a smooth trend rather than a jagged polyline. */
function smoothPath(points: Array<[number, number]>): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M${points[0][0]},${points[0][1]}`;
  let d = `M${points[0][0]},${points[0][1]}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;
    const c1x = p1[0] + (p2[0] - p0[0]) / 6;
    const c1y = p1[1] + (p2[1] - p0[1]) / 6;
    const c2x = p2[0] - (p3[0] - p1[0]) / 6;
    const c2y = p2[1] - (p3[1] - p1[1]) / 6;
    d += ` C${c1x},${c1y} ${c2x},${c2y} ${p2[0]},${p2[1]}`;
  }
  return d;
}

/**
 * A small trend line from real values (oldest → newest), with a soft area
 * fill and a marker on the latest point. Purely presentational: the exact
 * figures live in the surrounding card, and `label` describes the trend for
 * screen readers. Values are scaled to the series' own min/max (with a zero
 * baseline when every value is non-negative), so shape is honest but the
 * line is not an axis-labelled chart.
 */
export function Sparkline({
  values,
  color = 'var(--color-accent)',
  height = 44,
  label,
  className = '',
  baselineZero = true,
}: {
  values: number[];
  color?: string;
  height?: number;
  label: string;
  className?: string;
  baselineZero?: boolean;
}) {
  const gid = useId();
  const W = 160;
  const H = height;
  const pad = 4;
  if (values.length < 2) return null;

  const min = baselineZero ? Math.min(0, ...values) : Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = (W - pad * 2) / (values.length - 1);
  const pts: Array<[number, number]> = values.map((v, i) => [pad + i * step, pad + (H - pad * 2) * (1 - (v - min) / span)]);
  const line = smoothPath(pts);
  const area = `${line} L${pts[pts.length - 1][0]},${H} L${pts[0][0]},${H} Z`;
  const last = pts[pts.length - 1];
  const zeroY = pad + (H - pad * 2) * (1 - (0 - min) / span);

  return (
    <div className={`relative ${className}`} style={{ height: H }}>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        className="block h-full w-full overflow-visible"
        role="img"
        aria-label={label}
      >
        <defs>
          <linearGradient id={`${gid}-fill`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.32" />
            <stop offset="100%" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {min < 0 && (
          <line x1={pad} x2={W - pad} y1={zeroY} y2={zeroY} stroke="var(--color-rule-strong)" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        )}
        <g className="spark-reveal">
          <path d={area} fill={`url(#${gid}-fill)`} />
          <path d={line} fill="none" stroke={color} strokeWidth="2" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </g>
      </svg>
      {/* HTML, not SVG: the chart stretches horizontally, which would squash an SVG circle into an ellipse. */}
      <span
        aria-hidden="true"
        className="spark-dot absolute h-[7px] w-[7px] -translate-x-1/2 -translate-y-1/2 rounded-full"
        style={{ left: `${(last[0] / W) * 100}%`, top: `${(last[1] / H) * 100}%`, background: color, boxShadow: `0 0 0 4px color-mix(in srgb, ${color} 22%, transparent)` }}
      />
    </div>
  );
}
