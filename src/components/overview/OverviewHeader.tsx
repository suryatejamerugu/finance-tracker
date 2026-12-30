import { navigate } from '../../lib/router';
import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ClipboardCheck, ChevronRight, History, Landmark, MoreHorizontal, Plus, Shapes, SlidersHorizontal } from 'lucide-react';
import { monthLabel } from '../../lib/money';
import type { ISOMonth } from '../../types';
import type { AddKind } from '../AddModal';
import { SegmentedControl } from '../ui/SegmentedControl';

function greeting(): string {
  const h = new Date().getHours();
  if (h < 5) return 'Good night';
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

/**
 * The overview's command bar: the month being viewed (large, with glass
 * prev/next controls), the currency lens, and the everyday actions. "New
 * expense" stays the one unmissable button; account/category/history sit
 * one click behind "More". On phones the actions live in the dock's "+".
 */
export function OverviewHeader({
  month,
  onShiftMonth,
  locale,
  currencies,
  currency,
  onCurrency,
  onAdd,
  onCategories,
  onHistory,
  onCustomize,
}: {
  month: ISOMonth;
  onShiftMonth: (delta: number) => void;
  locale: string;
  currencies: string[];
  currency: string;
  onCurrency: (c: string) => void;
  onAdd: (kind: AddKind) => void;
  onCategories: () => void;
  onHistory: () => void;
  onCustomize: () => void;
}) {
  const [moreOpen, setMoreOpen] = useState(false);
  const moreRef = useRef<HTMLDivElement>(null);
  const [dir, setDir] = useState(0);

  useEffect(() => {
    if (!moreOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!moreRef.current?.contains(e.target as Node)) setMoreOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMoreOpen(false);
    window.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [moreOpen]);

  function shift(delta: number) {
    setDir(delta);
    onShiftMonth(delta);
  }

  const [monthName, year] = monthLabel(month, locale).split(' ');

  return (
    <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4 pb-5 pt-3 sm:pt-5">
      <div className="intro-rise min-w-0" style={{ ['--i' as string]: 0 }}>
        <div className="eyebrow mb-2">{greeting()} · Your overview</div>
        <div className="flex items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={() => shift(-1)}
            aria-label="Previous month"
            className="btn-glass press flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
          >
            <ChevronLeft size={18} aria-hidden="true" />
          </button>
          <h1 className="min-w-0 overflow-hidden">
            <span
              key={month}
              className="block whitespace-nowrap font-display text-[30px] font-semibold leading-none tracking-[-0.035em] text-ink sm:text-[40px]"
              style={{ animation: `${dir >= 0 ? 'month-in-right' : 'month-in-left'} 0.5s var(--ease-out-expo)` }}
            >
              {monthName} <span className="text-faint">{year}</span>
            </span>
          </h1>
          <button
            type="button"
            onClick={() => shift(1)}
            aria-label="Next month"
            className="btn-glass press flex h-10 w-10 shrink-0 items-center justify-center rounded-full"
          >
            <ChevronRight size={18} aria-hidden="true" />
          </button>
        </div>
      </div>

      <div className="intro-rise flex flex-wrap items-center gap-2" style={{ ['--i' as string]: 1 }}>
        {currencies.length > 1 && (
          <SegmentedControl
            ariaLabel="Currency"
            options={currencies.map((c) => ({ value: c, label: c }))}
            value={currency}
            onChange={onCurrency}
          />
        )}
        <button
          type="button"
          onClick={onCustomize}
          aria-label="Customize dashboard"
          title="Customize dashboard"
          className="btn-glass press flex h-[38px] w-[38px] items-center justify-center rounded-full md:order-last"
        >
          <SlidersHorizontal size={16} aria-hidden="true" />
        </button>
        <div className="hidden items-center gap-2 md:flex">
          <button
            type="button"
            onClick={() => onAdd('expense')}
            className="press flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta"
          >
            <Plus size={15} strokeWidth={2.4} aria-hidden="true" />
            New expense
          </button>
          <button type="button" onClick={() => onAdd('income')} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
            New income
          </button>
          <button type="button" onClick={() => onAdd('transfer')} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
            New transfer
          </button>
          <div ref={moreRef} className="relative">
            <button
              type="button"
              onClick={() => setMoreOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={moreOpen}
              aria-label="More actions"
              className="btn-glass press flex h-[38px] w-[38px] items-center justify-center rounded-full"
            >
              <MoreHorizontal size={17} aria-hidden="true" />
            </button>
            <div
              role="menu"
              aria-label="More actions"
              inert={!moreOpen}
              aria-hidden={!moreOpen}
              className={`glass absolute right-0 top-full z-30 mt-2 w-52 origin-top-right rounded-2xl p-1.5 transition-[opacity,transform] duration-200 ease-[var(--ease-out-expo)] ${
                moreOpen ? 'opacity-100' : 'pointer-events-none -translate-y-1 scale-95 opacity-0'
              }`}
            >
              {(
                [
                  { label: 'New category', icon: Shapes, run: onCategories },
                  { label: 'New account', icon: Landmark, run: () => onAdd('account') },
                  { label: 'Full history', icon: History, run: onHistory },
                  { label: 'Monthly review', icon: ClipboardCheck, run: () => void navigate(`/review?month=${month}`) },
                ] as const
              ).map((item) => (
                <button
                  key={item.label}
                  type="button"
                  role="menuitem"
                  tabIndex={moreOpen ? 0 : -1}
                  onClick={() => {
                    setMoreOpen(false);
                    item.run();
                  }}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[13px] text-muted transition-colors hover:bg-brand-soft hover:text-ink"
                >
                  <item.icon size={15} className="text-brand" aria-hidden="true" />
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
