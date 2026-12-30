/**
 * The dashboard's layout: which sections show, in what order, and how they
 * pack into rows. Presentation only. Nothing here reads or changes financial
 * records, and every function is pure so the rules can be tested on their own.
 *
 * Sizes:
 *  - 'full': a row of its own (the overview, the budget grid).
 *  - 'main': the wide left column of a two-column row.
 *  - 'side': the narrower right column; several in a row stack vertically.
 *
 * Packing (packRows): sections are read in order. A full section is its own
 * row. A main section starts a row, or fills the left column of a row that so
 * far holds only side sections. Side sections join the current row's right
 * stack. A row with no main section spreads its side sections across the
 * width, and a main section with nothing beside it takes the full width, so a
 * hidden neighbor never leaves an empty column. A row's side stack is
 * either all before or all after its main section, so on narrow screens,
 * where everything is one column in DOM order, sections read in your order.
 */

export const SECTION_KEYS = ['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals'] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];
export type SectionSize = 'full' | 'main' | 'side';

export const SECTIONS: Record<SectionKey, { label: string; size: SectionSize; description: string }> = {
  overview: { label: 'Financial overview', size: 'full', description: 'Income minus spending, income, spending and budget remaining' },
  activity: { label: 'Recent activity', size: 'main', description: 'Your latest transactions' },
  bills: { label: 'Upcoming payments', size: 'side', description: 'Recurring payments, income and schedules' },
  orbit: { label: 'Financial Orbit', size: 'main', description: 'This month at a glance, in 3D' },
  breakdown: { label: 'Spending breakdown', size: 'side', description: 'Spending by category this month' },
  budget: { label: 'Monthly budgets', size: 'full', description: 'Budget categories and income sources' },
  wallet: { label: 'Wallet', size: 'main', description: 'Accounts and credit cards' },
  investments: { label: 'Investments', size: 'side', description: 'Recorded contributions by platform' },
  loans: { label: 'Loans and repayments', size: 'side', description: 'What you owe and what is due' },
  goals: { label: 'Savings goals', size: 'side', description: 'Progress toward each goal' },
};

/** Always shown, never collapsed: the figures the rest of the dashboard explains. */
export const REQUIRED: ReadonlySet<SectionKey> = new Set(['overview']);

export const PRESET_KEYS = ['balanced', 'daily', 'debt', 'wealth', 'minimal'] as const;
export type PresetKey = (typeof PRESET_KEYS)[number];

export interface DashboardLayout {
  version: 1;
  /** The preset last chosen. The arrangement may have been changed since; see isModified. */
  preset: PresetKey;
  order: SectionKey[];
  hidden: SectionKey[];
  collapsed: SectionKey[];
}

export const PRESETS: Record<PresetKey, { label: string; description: string; order: SectionKey[]; hidden: SectionKey[] }> = {
  balanced: {
    label: 'Balanced',
    description: 'Overview, then what needs attention, then the bigger picture',
    order: ['overview', 'activity', 'bills', 'orbit', 'breakdown', 'budget', 'wallet', 'investments', 'loans', 'goals'],
    hidden: [],
  },
  daily: {
    label: 'Daily Finance',
    description: 'Activity, payments due, budgets and accounts first',
    order: ['overview', 'activity', 'bills', 'budget', 'wallet', 'goals', 'orbit', 'breakdown', 'investments', 'loans'],
    hidden: [],
  },
  debt: {
    label: 'Debt Focus',
    description: 'Payments due, loans and card balances first',
    order: ['overview', 'bills', 'loans', 'wallet', 'budget', 'activity', 'breakdown', 'orbit', 'investments', 'goals'],
    hidden: [],
  },
  wealth: {
    label: 'Wealth Building',
    description: 'Investments, savings goals and accounts first',
    order: ['overview', 'investments', 'goals', 'wallet', 'loans', 'budget', 'activity', 'bills', 'orbit', 'breakdown'],
    hidden: [],
  },
  minimal: {
    label: 'Minimal',
    description: 'The essentials, without the Orbit or the breakdown chart',
    order: ['overview', 'activity', 'bills', 'budget', 'wallet', 'investments', 'loans', 'goals', 'orbit', 'breakdown'],
    hidden: ['orbit', 'breakdown'],
  },
};

export function presetLayout(preset: PresetKey): DashboardLayout {
  const p = PRESETS[preset];
  return { version: 1, preset, order: [...p.order], hidden: [...p.hidden], collapsed: [] };
}

export const DEFAULT_LAYOUT: DashboardLayout = presetLayout('balanced');

const isKey = (v: unknown): v is SectionKey => typeof v === 'string' && (SECTION_KEYS as readonly string[]).includes(v);

/**
 * A usable layout from whatever was stored: missing, older or damaged values
 * fall back to the defaults. Unknown sections are dropped, duplicates removed,
 * and a section added in a later version is inserted where the default puts it.
 */
export function normalizeLayout(raw: unknown): DashboardLayout {
  if (!raw || typeof raw !== 'object') return presetLayout('balanced');
  const r = raw as Partial<Record<keyof DashboardLayout, unknown>>;
  const preset: PresetKey = typeof r.preset === 'string' && (PRESET_KEYS as readonly string[]).includes(r.preset) ? (r.preset as PresetKey) : 'balanced';
  const order: SectionKey[] = [];
  for (const k of Array.isArray(r.order) ? r.order : []) if (isKey(k) && !order.includes(k)) order.push(k);
  if (!order.length) order.push(...PRESETS[preset].order);
  const reference = PRESETS[preset].order;
  for (const k of reference) {
    if (order.includes(k)) continue;
    // After the nearest section that comes before it in the preset, or first.
    const before = reference.slice(0, reference.indexOf(k)).reverse().find((x) => order.includes(x));
    order.splice(before ? order.indexOf(before) + 1 : 0, 0, k);
  }
  const keys = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter(isKey))].filter((k) => !REQUIRED.has(k));
  return { version: 1, preset, order, hidden: keys(r.hidden), collapsed: keys(r.collapsed) };
}

/** True when the arrangement differs from the chosen preset's. Collapsing a section doesn't count. */
export function isModified(layout: DashboardLayout): boolean {
  const p = PRESETS[layout.preset];
  return layout.order.join() !== p.order.join() || [...layout.hidden].sort().join() !== [...p.hidden].sort().join();
}

export type LayoutRow =
  | { kind: 'full'; key: SectionKey }
  /** `sideFirst`: the right stack came first in your order, so it comes first on narrow screens too. */
  | { kind: 'pair'; main: SectionKey | null; side: SectionKey[]; sideFirst: boolean };

export function packRows(layout: Pick<DashboardLayout, 'order' | 'hidden'>): LayoutRow[] {
  const hidden = new Set(layout.hidden.filter((k) => !REQUIRED.has(k)));
  const rows: LayoutRow[] = [];
  let cur: { main: SectionKey | null; side: SectionKey[]; sideFirst: boolean } | null = null;
  const flush = () => {
    if (cur) rows.push({ kind: 'pair', ...cur });
    cur = null;
  };
  for (const key of layout.order) {
    if (hidden.has(key)) continue;
    const size = SECTIONS[key].size;
    if (size === 'full') {
      flush();
      rows.push({ kind: 'full', key });
    } else if (size === 'main') {
      if (cur && cur.main === null) cur.main = key;
      else {
        flush();
        cur = { main: key, side: [], sideFirst: false };
      }
    } else {
      // A row's side stack sits wholly before or wholly after its main section,
      // so the reading order on narrow screens is always your order.
      if (cur && cur.sideFirst && cur.main !== null) flush();
      if (!cur) cur = { main: null, side: [], sideFirst: true };
      cur.side.push(key);
    }
  }
  flush();
  return rows;
}

export function moveSection(order: SectionKey[], key: SectionKey, delta: number): SectionKey[] {
  const i = order.indexOf(key);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  next.splice(i, 1);
  next.splice(j, 0, key);
  return next;
}

export function toggle(list: SectionKey[], key: SectionKey, on: boolean): SectionKey[] {
  if (REQUIRED.has(key)) return list.filter((k) => k !== key);
  return on ? [...new Set([...list, key])] : list.filter((k) => k !== key);
}

/* ------------------------------- Wallet preview ------------------------------- */

export type WalletView = 'wallet' | 'list';

export interface WalletPrefs {
  view: WalletView;
  /** Shown first in the compact preview, in this order. */
  pinned: string[];
  /** Left out of the compact preview only. Still in every total and in Show all. */
  hidden: string[];
  grouped: boolean;
}

export function normalizeWalletPrefs(raw: unknown, legacyView?: string | null): WalletPrefs {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof WalletPrefs, unknown>>;
  const ids = (v: unknown) => [...new Set((Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && x.length > 0))];
  const view = r.view === 'list' || r.view === 'wallet' ? r.view : legacyView === 'list' ? 'list' : 'wallet';
  return { view, pinned: ids(r.pinned), hidden: ids(r.hidden), grouped: r.grouped === true };
}

/**
 * The accounts in the compact preview: pinned ones first, then
 * the rest in your account order, leaving out ones hidden from the preview,
 * up to `limit`. Pinning wins over hiding.
 */
export function walletPreview(ids: string[], prefs: Pick<WalletPrefs, 'pinned' | 'hidden'>, limit: number): string[] {
  const pins = new Set(prefs.pinned);
  const pinned = ids.filter((id) => pins.has(id));
  const hidden = new Set(prefs.hidden);
  const rest = ids.filter((id) => !pinned.includes(id) && !hidden.has(id));
  return [...pinned, ...rest].slice(0, Math.max(limit, pinned.length));
}

export const ACCOUNT_GROUPS = [
  { key: 'checking', label: 'Checking accounts', types: ['checking'] },
  { key: 'savings', label: 'Savings accounts', types: ['savings', 'nre', 'nro'] },
  { key: 'credit', label: 'Credit cards', types: ['credit_card'] },
  { key: 'cash', label: 'Cash', types: ['cash'] },
  { key: 'investment', label: 'Investment accounts', types: ['investment'] },
  { key: 'loan', label: 'Loans', types: ['loan'] },
  { key: 'other', label: 'Other accounts', types: [] as string[] },
] as const;

export function accountGroup(type: string): (typeof ACCOUNT_GROUPS)[number] {
  return ACCOUNT_GROUPS.find((g) => (g.types as readonly string[]).includes(type)) ?? ACCOUNT_GROUPS[ACCOUNT_GROUPS.length - 1];
}
