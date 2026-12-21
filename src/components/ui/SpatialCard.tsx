import type { ElementType, HTMLAttributes, ReactNode, Ref } from 'react';

/**
 * The bento surface. Visual depth (fill, lit edge, cursor spotlight and rim
 * light) is all CSS in `.spatial`; lib/spatial.ts feeds it the pointer
 * position. `tilt` opts a card into the 3D pointer tilt — reserved for
 * headline metric tiles and wallet cards, never long lists where tilting
 * would fight precise clicks. `glow` adds the travelling gradient edge,
 * meant for at most one or two hero surfaces on a page.
 */
export function SpatialCard({
  as: Tag = 'section',
  tilt,
  glow,
  className = '',
  children,
  ...rest
}: {
  as?: ElementType;
  tilt?: boolean | number;
  glow?: boolean;
  className?: string;
  children: ReactNode;
  /** React 19 passes refs as a plain prop; forwarded to the rendered element. */
  ref?: Ref<HTMLElement>;
} & HTMLAttributes<HTMLElement>) {
  return (
    <Tag
      {...rest}
      data-tilt={tilt === true ? '' : tilt ? String(tilt) : undefined}
      className={`spatial ${glow ? 'edge-flow' : ''} ${className}`}
    >
      {children}
    </Tag>
  );
}

/** A card's title row: an optional eyebrow, the heading, and a right-aligned action slot. */
export function CardHeader({
  eyebrow,
  title,
  action,
  id,
  className = '',
}: {
  eyebrow?: ReactNode;
  title: ReactNode;
  action?: ReactNode;
  /** For aria-labelledby on the enclosing section. */
  id?: string;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-end justify-between gap-x-3 gap-y-2 ${className}`}>
      <div className="min-w-0">
        {eyebrow && <div className="eyebrow mb-1">{eyebrow}</div>}
        <h2 id={id} className="text-[17px] font-semibold leading-tight text-ink">
          {title}
        </h2>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}

/** A soft empty state with an icon halo and an optional next step, centered in whatever space its card has. */
export function EmptyState({ icon, children, action }: { icon?: ReactNode; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-9 text-center">
      {icon && (
        <span className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-rule bg-brand-soft text-brand">
          <span className="absolute inset-0 rounded-2xl bg-brand/15 blur-lg" aria-hidden="true" />
          <span className="relative">{icon}</span>
        </span>
      )}
      <p className="max-w-[30ch] text-[13px] leading-relaxed text-faint">{children}</p>
      {action}
    </div>
  );
}
