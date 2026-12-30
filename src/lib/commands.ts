import { useEffect, useRef, useSyncExternalStore } from 'react';
import { getRoute, navigate } from './router';
import { isMinimalMotion } from './prefs';

/**
 * The floating dock lives in the app shell, but the things it triggers —
 * "new expense", "show full history", "jump to Budget" — belong to the
 * dashboard, which owns those modals and sections. This is the small bridge
 * between them: dispatch a command from anywhere; if you're on another page,
 * it navigates to the dashboard first and the command runs once the
 * dashboard has mounted and subscribed.
 */
export type AddCommandKind = 'expense' | 'income' | 'transfer' | 'account';
export type SectionId = 'overview' | 'activity' | 'budget' | 'wallet' | 'investments' | 'loans' | 'goals' | 'bills' | 'orbit' | 'breakdown';

export type Command =
  /** `toAccountId` pre-selects the destination, e.g. a credit card for "Pay a card". */
  | { type: 'add'; kind: AddCommandKind; toAccountId?: string }
  | { type: 'categories' }
  /** `query` opens Full history already searching for it. */
  | { type: 'history'; query?: string }
  /** Open one transaction's edit form. */
  | { type: 'edit'; table: 'expenses' | 'incomes' | 'transfers'; id: string }
  | { type: 'new-goal' }
  | { type: 'new-recurring' }
  | { type: 'reconcile'; accountId?: string }
  /** Loans: new loan, log a payment (optionally for one loan and due date), open a loan, or the full list. */
  | { type: 'loan'; action: 'new' | 'pay' | 'open' | 'all'; loanId?: string; dueDate?: string }
  /**
   * Investments: log one (optionally an occurrence of a recurring investment), add a
   * historical record, link transactions, record a withdrawal, add a platform, open
   * the detail view (optionally on a platform), or the full list.
   */
  | { type: 'investment'; action: 'log' | 'historical' | 'link' | 'withdraw' | 'platform' | 'open' | 'all'; platformId?: string; entryId?: string; dueDate?: string }
  | { type: 'section'; id: SectionId }
  /** Show one account in the wallet (from a transaction's details). */
  | { type: 'account'; accountId: string }
  | { type: 'customize' };

type Handler = (cmd: Command) => void;

let handler: Handler | null = null;
let pending: Command | null = null;

export function dispatchCommand(cmd: Command) {
  if (getRoute() === '/' && handler) {
    handler(cmd);
    return;
  }
  pending = cmd;
  void navigate('/');
}

/** The dashboard registers itself here; a command queued while on another page runs right after it mounts. */
export function useCommandHandler(fn: Handler) {
  const latest = useRef(fn);
  latest.current = fn;
  useEffect(() => {
    const stable: Handler = (cmd) => latest.current(cmd);
    handler = stable;
    if (pending) {
      const cmd = pending;
      pending = null;
      // Let the page paint (and its sections measure) before acting.
      requestAnimationFrame(() => stable(cmd));
    }
    return () => {
      if (handler === stable) handler = null;
    };
  }, []);
}

export function scrollToSection(id: SectionId) {
  pinned = id;
  pinnedUntil = performance.now() + 1400;
  setActiveSection(id);
  const behavior = isMinimalMotion() ? 'auto' : 'smooth';
  if (id === 'overview') {
    window.scrollTo({ top: 0, behavior });
    return;
  }
  document.getElementById(`sec-${id}`)?.scrollIntoView({ behavior, block: 'start' });
}

/* ------------------------- Active section (scroll-spy) ------------------------- */

let activeSection: SectionId = 'overview';
/**
 * Sections can share a grid row (Activity and Bills sit side by side), so a
 * pure scroll position can't tell which one you meant. A section you jumped
 * to from the dock stays "pinned" as active until it scrolls out of the
 * reading line.
 */
let pinned: SectionId | null = null;
/** While the smooth scroll toward a pinned section is still in flight, keep it pinned even before it reaches the line. */
let pinnedUntil = 0;
const sectionListeners = new Set<() => void>();

export function setActiveSection(id: SectionId) {
  if (id === activeSection) return;
  activeSection = id;
  sectionListeners.forEach((l) => l());
}

export function useActiveSection(): SectionId {
  return useSyncExternalStore(
    (l) => {
      sectionListeners.add(l);
      return () => sectionListeners.delete(l);
    },
    () => activeSection,
  );
}

/**
 * Scroll-spy for the dashboard: whichever `[data-section]` element crosses a
 * reading line ~38% down the viewport is the active one (the pinned section
 * wins ties). rAF-throttled, passive.
 */
export function useScrollSpy() {
  useEffect(() => {
    let frame = 0;
    const compute = () => {
      frame = 0;
      if (pinned && performance.now() < pinnedUntil) {
        setActiveSection(pinned);
        return;
      }
      if (window.scrollY < 48 && pinned !== 'overview') {
        pinned = null;
        setActiveSection('overview');
        return;
      }
      const line = window.innerHeight * 0.38;
      const hits: SectionId[] = [];
      document.querySelectorAll<HTMLElement>('[data-section]').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.top <= line && r.bottom > line) hits.push(el.dataset.section as SectionId);
      });
      if (pinned && hits.includes(pinned)) {
        setActiveSection(pinned);
        return;
      }
      pinned = null;
      if (hits.length) setActiveSection(hits[0]);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(compute);
    };
    compute();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
}
