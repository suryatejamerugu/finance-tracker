import { useId } from 'react';
import type { OrbitKey } from './palette';

const W = 360;
const H = 250;
const CX = W / 2;
const CY = H / 2;
const TILTS = [-16, 10, -6, 18, -24];

function ellipsePath(rx: number, ry: number): string {
  return `M ${CX + rx} ${CY} A ${rx} ${ry} 0 1 1 ${CX - rx} ${CY} A ${rx} ${ry} 0 1 1 ${CX + rx} ${CY}`;
}

/**
 * The Financial Orbit as plain SVG — used on phones, at minimal motion, and
 * wherever WebGL isn't available (and as the placeholder while the 3D chunk
 * loads). Same composition as the 3D version: a glowing core, five tilted
 * orbits, and a trail on each whose length is that figure's share of the
 * largest. Rings pass behind the core and back in front of it (a clipped
 * front copy of each ring is drawn over the core). Trails travel their
 * orbit with a node riding at the head unless motion is minimal.
 */
export function OrbitFallback({
  data,
  active,
  animate,
  onHover,
  onSelect,
}: {
  data: Array<{ key: OrbitKey; share: number; color: string; label: string }>;
  active: OrbitKey | null;
  animate: boolean;
  onHover: (key: OrbitKey | null) => void;
  onSelect: (key: OrbitKey) => void;
}) {
  const id = useId().replace(/:/g, '');

  const rings = data.map((d, i) => {
    const rx = 74 + i * 19;
    const ry = rx * 0.3;
    const len = Math.max(4, d.share * 85);
    const dur = 26 + i * 7;
    const dim = active !== null && active !== d.key;
    const lit = active === d.key;
    return { ...d, i, rx, ry, len, dur, dim, lit, path: ellipsePath(rx, ry), tilt: TILTS[i % TILTS.length] };
  });

  const ringLayer = (front: boolean) =>
    rings.map((r) => (
      <g
        key={`${r.key}-${front ? 'f' : 'b'}`}
        transform={`rotate(${r.tilt} ${CX} ${CY})`}
        clipPath={front ? `url(#${id}-front)` : undefined}
        style={{ opacity: r.dim ? 0.22 : 1, transition: 'opacity 0.4s ease' }}
      >
        <path d={r.path} fill="none" stroke={r.color} strokeOpacity={0.22} strokeWidth={1} />
        <path
          d={r.path}
          fill="none"
          stroke={r.color}
          strokeWidth={r.lit ? 3.4 : 2.4}
          strokeLinecap="round"
          pathLength={100}
          strokeDasharray={`${r.len} ${100 - r.len}`}
          style={{
            filter: `drop-shadow(0 0 4px ${r.color})`,
            animation: animate ? `orbit-travel ${r.dur}s linear infinite` : undefined,
            transition: 'stroke-width 0.3s ease',
          }}
        />
      </g>
    ));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-full w-full" aria-hidden="true">
      <defs>
        <radialGradient id={`${id}-core`} cx="36%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.95" />
          <stop offset="28%" stopColor="var(--color-glow-2)" stopOpacity="0.85" />
          <stop offset="70%" stopColor="var(--color-glow-1)" stopOpacity="0.9" />
          <stop offset="100%" stopColor="var(--color-glow-3)" stopOpacity="0.95" />
        </radialGradient>
        <radialGradient id={`${id}-halo`}>
          <stop offset="0%" stopColor="var(--color-glow-1)" stopOpacity="0.55" />
          <stop offset="100%" stopColor="var(--color-glow-1)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-shine`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" stopOpacity="0.7" />
          <stop offset="60%" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
        {/* In each ring's own (rotated) frame: the half nearer the viewer. */}
        <clipPath id={`${id}-front`}>
          <rect x={0} y={CY} width={W} height={H} />
        </clipPath>
      </defs>

      <circle cx={CX} cy={CY} r={110} fill={`url(#${id}-halo)`} />
      {ringLayer(false)}
      <circle cx={CX} cy={CY} r={44} fill={`url(#${id}-core)`} />
      <ellipse cx={CX} cy={CY - 20} rx={26} ry={14} fill={`url(#${id}-shine)`} />
      <circle cx={CX} cy={CY} r={44} fill="none" stroke="#ffffff" strokeOpacity={0.25} />
      {ringLayer(true)}

      {rings.map((r) => {
        const head = Math.min(0.999, r.len / 100);
        return (
          <g key={`${r.key}-node`} transform={`rotate(${r.tilt} ${CX} ${CY})`} style={{ opacity: r.dim ? 0.25 : 1, transition: 'opacity 0.4s ease' }}>
            <circle
              r={r.lit ? 6 : 4.2}
              fill={r.color}
              style={{ filter: `drop-shadow(0 0 6px ${r.color})`, cursor: 'pointer' }}
              cx={animate ? 0 : CX + r.rx * Math.cos(head * Math.PI * 2)}
              cy={animate ? 0 : CY + r.ry * Math.sin(head * Math.PI * 2)}
              onPointerEnter={() => onHover(r.key)}
              onPointerLeave={() => onHover(null)}
              onClick={() => onSelect(r.key)}
            >
              {animate && (
                <animateMotion
                  dur={`${r.dur}s`}
                  repeatCount="indefinite"
                  path={r.path}
                  keyPoints={`${head};1;0;${head}`}
                  keyTimes={`0;${(1 - head).toFixed(4)};${(1 - head).toFixed(4)};1`}
                  calcMode="linear"
                />
              )}
            </circle>
          </g>
        );
      })}
    </svg>
  );
}
