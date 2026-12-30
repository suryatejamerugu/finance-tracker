import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import {
  ClipboardCheck,
  ArrowLeftRight,
  BarChart3,
  ChartNoAxesCombined,
  BookOpen,
  CalendarClock,
  Database,
  HandCoins,
  History,
  Landmark,
  LayoutDashboard,
  MoreHorizontal,
  Palette,
  PieChart,
  Plus,
  Receipt,
  Shapes,
  Target,
  TrendingUp,
  WalletCards,
  type LucideIcon,
} from 'lucide-react';
import { useRoute } from '../../hooks/useRoute';
import { usePrefs } from '../../hooks/usePrefs';
import { dispatchCommand, useActiveSection, type Command, type SectionId } from '../../lib/commands';
import { navigate, preloadRoute } from '../../lib/router';
import { Spring, SPRING } from '../../lib/spring';
import { Sheet } from '../Sheet';

type ItemKey = SectionId | 'reports' | 'guide';

const SECTIONS: Array<{ key: SectionId; label: string; icon: LucideIcon }> = [
  { key: 'overview', label: 'Overview', icon: LayoutDashboard },
  { key: 'activity', label: 'Recent activity', icon: ArrowLeftRight },
  { key: 'bills', label: 'Upcoming payments', icon: CalendarClock },
  { key: 'budget', label: 'Budget', icon: PieChart },
  { key: 'wallet', label: 'Wallet', icon: WalletCards },
  { key: 'investments', label: 'Investments', icon: ChartNoAxesCombined },
  { key: 'loans', label: 'Loans', icon: HandCoins },
  { key: 'goals', label: 'Savings goals', icon: Target },
];

const PAGES: Array<{ key: 'reports' | 'guide'; href: string; label: string; icon: LucideIcon }> = [
  { key: 'reports', href: '/reports', label: 'Reports', icon: BarChart3 },
  { key: 'guide', href: '/about', label: 'Guide', icon: BookOpen },
];

const QUICK_ADD: Array<{ label: string; icon: LucideIcon; command: Command; tone: string }> = [
  { label: 'Expense', icon: Receipt, command: { type: 'add', kind: 'expense' }, tone: 'text-over' },
  { label: 'Income', icon: TrendingUp, command: { type: 'add', kind: 'income' }, tone: 'text-under' },
  { label: 'Transfer', icon: ArrowLeftRight, command: { type: 'add', kind: 'transfer' }, tone: 'text-brand-2' },
  { label: 'Account', icon: Landmark, command: { type: 'add', kind: 'account' }, tone: 'text-brand' },
  { label: 'Category', icon: Shapes, command: { type: 'categories' }, tone: 'text-amber' },
];

function useActiveKey(): ItemKey {
  const route = useRoute();
  const section = useActiveSection();
  if (route === '/reports') return 'reports';
  if (route === '/about') return 'guide';
  return section;
}

/** Spring-slides an indicator element to whichever child carries `data-key={activeKey}`. */
function useSlidingIndicator(activeKey: string) {
  const containerRef = useRef<HTMLDivElement>(null);
  const indicatorRef = useRef<HTMLSpanElement>(null);
  const spring = useRef<Spring | null>(null);
  const placed = useRef(false);

  useLayoutEffect(() => {
    const ind = indicatorRef.current;
    const container = containerRef.current;
    if (!ind || !container) return;
    spring.current ??= new Spring(0, (x) => (ind.style.transform = `translateX(${x}px)`));
    const place = (animate: boolean) => {
      const target = container.querySelector<HTMLElement>(`[data-key="${activeKey}"]`);
      if (!target) {
        ind.style.opacity = '0';
        return;
      }
      ind.style.opacity = '1';
      ind.style.width = `${target.offsetWidth}px`;
      const x = target.offsetLeft;
      if (animate) spring.current!.set(x, SPRING.indicator);
      else spring.current!.jump(x);
    };
    place(placed.current);
    placed.current = true;
    const ro = new ResizeObserver(() => place(false));
    ro.observe(container);
    return () => ro.disconnect();
  }, [activeKey]);

  return { containerRef, indicatorRef };
}

/**
 * The floating glass dock — every section and page, one tap away from
 * anywhere. On desktop it behaves like the macOS dock: icons near the cursor
 * magnify (scale + lift only, so nothing reflows), a highlight springs to the
 * active section as you scroll (scroll-spy from the dashboard), and the
 * center "+" fans out the five "new …" actions. Arrow keys move focus along
 * it. On phones it becomes a five-slot bar — Overview, Activity, +, Wallet,
 * More — with everything else one level down in the More sheet.
 */
export function FloatingDock({ onOpenAppearance, onOpenData }: { onOpenAppearance: () => void; onOpenData: () => void }) {
  const activeKey = useActiveKey();
  const prefs = usePrefs();
  const [moreOpen, setMoreOpen] = useState(false);
  const desktop = useSlidingIndicator(activeKey);
  const mobile = useSlidingIndicator(activeKey === 'overview' || activeKey === 'activity' || activeKey === 'wallet' ? activeKey : 'more');
  const magnify = prefs.effectiveMotion !== 'minimal';

  function go(key: ItemKey) {
    if (key === 'reports') void navigate('/reports');
    else if (key === 'guide') void navigate('/about');
    else dispatchCommand({ type: 'section', id: key });
  }

  function onPointerMove(e: ReactPointerEvent<HTMLDivElement>) {
    if (!magnify || e.pointerType !== 'mouse') return;
    e.currentTarget.querySelectorAll<HTMLElement>('[data-dock-item]').forEach((el) => {
      const r = el.getBoundingClientRect();
      const d = Math.abs(e.clientX - (r.left + r.width / 2));
      const falloff = d < 120 ? (Math.cos((d / 120) * Math.PI) + 1) / 2 : 0;
      el.style.setProperty('--mag', (1 + 0.26 * falloff).toFixed(3));
    });
  }

  function resetMagnify(e: ReactPointerEvent<HTMLDivElement>) {
    e.currentTarget.querySelectorAll<HTMLElement>('[data-dock-item]').forEach((el) => el.style.setProperty('--mag', '1'));
  }

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-dock-item]')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i === -1) return;
    e.preventDefault();
    items[(i + (e.key === 'ArrowRight' ? 1 : -1) + items.length) % items.length].focus();
  }

  return (
    <>
      {/* Desktop / tablet */}
      <nav aria-label="Main" className="dock intro-dock fixed bottom-5 left-1/2 z-40 hidden -translate-x-1/2 md:block">
        <div
          ref={desktop.containerRef}
          onPointerMove={onPointerMove}
          onPointerLeave={resetMagnify}
          onKeyDown={onKeyDown}
          className="glass relative flex items-center gap-1 rounded-[26px] px-2 py-2"
        >
          <span
            ref={desktop.indicatorRef}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-2 bottom-2 rounded-[18px] border border-[var(--glass-edge-hi)] bg-gradient-to-b from-brand/25 to-brand/5"
          >
            <span className="absolute -bottom-[5px] left-1/2 h-[3px] w-3 -translate-x-1/2 rounded-full bg-brand-2 shadow-[0_0_10px_2px_var(--color-glow-2)]" />
          </span>

          {SECTIONS.map((s) => (
            <DockButton key={s.key} itemKey={s.key} label={s.label} icon={s.icon} active={activeKey === s.key} onClick={() => go(s.key)} />
          ))}

          <span className="mx-1 h-7 w-px bg-rule-strong/60" aria-hidden="true" />
          <QuickAdd />
          <span className="mx-1 h-7 w-px bg-rule-strong/60" aria-hidden="true" />

          {PAGES.map((p) => (
            <DockButton
              key={p.key}
              itemKey={p.key}
              label={p.label}
              icon={p.icon}
              active={activeKey === p.key}
              onClick={() => go(p.key)}
              onHover={() => preloadRoute(p.href)}
            />
          ))}
        </div>
      </nav>

      {/* Phone */}
      <nav aria-label="Main" className="dock intro-dock fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 md:hidden">
        <div ref={mobile.containerRef} className="glass relative grid grid-cols-5 items-center rounded-[24px] px-1 py-1.5">
          <span
            ref={mobile.indicatorRef}
            aria-hidden="true"
            className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 rounded-[18px] bg-gradient-to-b from-brand/25 to-brand/5"
          />
          <MobileItem itemKey="overview" label="Home" icon={LayoutDashboard} active={activeKey === 'overview'} onClick={() => go('overview')} />
          <MobileItem itemKey="activity" label="Activity" icon={ArrowLeftRight} active={activeKey === 'activity'} onClick={() => go('activity')} />
          <div className="flex justify-center">
            <QuickAdd mobile />
          </div>
          <MobileItem itemKey="wallet" label="Wallet" icon={WalletCards} active={activeKey === 'wallet'} onClick={() => go('wallet')} />
          <MobileItem
            itemKey="more"
            label="More"
            icon={MoreHorizontal}
            active={!['overview', 'activity', 'wallet'].includes(activeKey)}
            onClick={() => setMoreOpen(true)}
          />
        </div>
      </nav>

      {moreOpen && (
        <Sheet variant="sheet" ariaLabel="More" onClose={() => setMoreOpen(false)} surfaceClassName="w-full max-w-md p-5 safe-bottom">
          {(close) => (
            <>
              <div className="mb-4 mt-1 flex items-center justify-between">
                <h2 className="text-[18px] font-semibold">Go to</h2>
                <button type="button" onClick={close} className="px-2 text-[14px] text-muted">
                  Done
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { label: 'Upcoming payments', icon: CalendarClock, run: () => go('bills') },
                    { label: 'Budget', icon: PieChart, run: () => go('budget') },
                    { label: 'Investments', icon: ChartNoAxesCombined, run: () => go('investments') },
                    { label: 'Loans', icon: HandCoins, run: () => go('loans') },
                    { label: 'Goals', icon: Target, run: () => go('goals') },
                    { label: 'Reports', icon: BarChart3, run: () => go('reports') },
                    { label: 'Monthly review', icon: ClipboardCheck, run: () => void navigate('/review') },
                    { label: 'Guide', icon: BookOpen, run: () => go('guide') },
                    { label: 'Full history', icon: History, run: () => dispatchCommand({ type: 'history' }) },
                    { label: 'Your data', icon: Database, run: onOpenData },
                    { label: 'Appearance', icon: Palette, run: onOpenAppearance },
                  ] as Array<{ label: string; icon: LucideIcon; run: () => void }>
                ).map((t, i) => (
                  <button
                    key={t.label}
                    type="button"
                    onClick={() => {
                      setMoreOpen(false);
                      t.run();
                    }}
                    className="stagger-in spatial flex flex-col items-center gap-2 rounded-2xl px-2 py-4 text-[12.5px] text-muted"
                    style={{ ['--i' as string]: i }}
                  >
                    <t.icon size={20} strokeWidth={1.8} className="text-brand" aria-hidden="true" />
                    {t.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </Sheet>
      )}
    </>
  );
}

function DockButton({
  itemKey,
  label,
  icon: Icon,
  active,
  onClick,
  onHover,
}: {
  itemKey: ItemKey;
  label: string;
  icon: LucideIcon;
  active: boolean;
  onClick: () => void;
  onHover?: () => void;
}) {
  return (
    <button
      type="button"
      data-dock-item
      data-key={itemKey}
      aria-label={label}
      aria-current={active ? (itemKey === 'reports' || itemKey === 'guide' ? 'page' : 'location') : undefined}
      onClick={onClick}
      onMouseEnter={onHover}
      onFocus={onHover}
      className={`dock-item group relative flex h-11 w-11 items-center justify-center rounded-[16px] transition-[transform,color] duration-200 ease-out ${
        active ? 'text-ink' : 'text-faint hover:text-ink'
      }`}
    >
      <Icon size={19} strokeWidth={1.8} aria-hidden="true" />
      <Tooltip>{label}</Tooltip>
    </button>
  );
}

function Tooltip({ children }: { children: ReactNode }) {
  return (
    <span
      aria-hidden="true"
      className="glass pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 translate-y-1 whitespace-nowrap rounded-lg px-2.5 py-1 text-[11.5px] font-medium text-ink opacity-0 transition-[opacity,translate] duration-200 group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100"
    >
      {children}
    </span>
  );
}

function MobileItem({
  itemKey,
  label,
  icon: Icon,
  active,
  onClick,
}: {
  itemKey: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      data-key={itemKey}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      onClick={onClick}
      className={`relative z-10 flex flex-col items-center gap-0.5 rounded-[18px] py-1.5 text-[10.5px] font-medium transition-colors ${
        active ? 'text-ink' : 'text-faint'
      }`}
    >
      <Icon size={20} strokeWidth={1.8} aria-hidden="true" />
      {label}
    </button>
  );
}

/**
 * The center "+": a gradient button that rotates into a ✕ and fans the five
 * creation actions up out of the dock, each one sliding in a beat after the
 * last. Escape, an outside click, or picking one closes it.
 */
function QuickAdd({ mobile }: { mobile?: boolean }) {
  // Each instance (dock and phone bar) owns its own state — sharing one would
  // let the hidden instance's outside-click listener close the visible one.
  const [open, onOpenChange] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const firstRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    firstRef.current?.focus();
    const onKey = (e: globalThis.KeyboardEvent) => e.key === 'Escape' && onOpenChange(false);
    const onDown = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) onOpenChange(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [open, onOpenChange]);

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        data-dock-item={mobile ? undefined : ''}
        aria-label={open ? 'Close quick add' : 'Quick add'}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => onOpenChange(!open)}
        className={`dock-item group press relative flex items-center justify-center rounded-full bg-brand-gradient text-on-cta transition-[transform] duration-200 ${
          mobile ? 'h-12 w-12 -translate-y-3 shadow-[0_10px_30px_-8px_var(--color-accent)]' : 'h-11 w-11'
        }`}
      >
        <Plus
          size={22}
          strokeWidth={2.2}
          aria-hidden="true"
          className="transition-transform duration-300 ease-[var(--ease-out-expo)]"
          style={{ transform: open ? 'rotate(135deg)' : 'none' }}
        />
        {!mobile && !open && <Tooltip>Quick add</Tooltip>}
      </button>

      <div
        role="menu"
        aria-label="Quick add"
        inert={!open}
        aria-hidden={!open}
        className={`absolute bottom-full left-1/2 mb-4 flex w-max -translate-x-1/2 flex-col gap-1.5 ${open ? '' : 'pointer-events-none'}`}
      >
        {QUICK_ADD.map((q, i) => (
          <button
            key={q.label}
            ref={i === 0 ? firstRef : undefined}
            type="button"
            role="menuitem"
            tabIndex={open ? 0 : -1}
            onClick={() => {
              onOpenChange(false);
              dispatchCommand(q.command);
            }}
            className="glass flex items-center gap-2.5 rounded-2xl py-2 pl-2.5 pr-4 text-[13px] font-medium text-ink transition-[opacity,transform] duration-300 ease-[var(--ease-out-expo)] hover:border-[var(--glass-edge-hi)]"
            style={{
              opacity: open ? 1 : 0,
              transform: open ? 'none' : `translateY(${(QUICK_ADD.length - i) * 10}px) scale(0.9)`,
              transitionDelay: open ? `${(QUICK_ADD.length - 1 - i) * 35}ms` : '0ms',
            }}
          >
            <span className={`flex h-7 w-7 items-center justify-center rounded-xl bg-raised/70 ${q.tone}`}>
              <q.icon size={15} strokeWidth={2} aria-hidden="true" />
            </span>
            New {q.label.toLowerCase()}
          </button>
        ))}
      </div>
    </div>
  );
}
