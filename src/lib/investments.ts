/**
 * Investments: a record of money put into investment platforms and taken
 * out again. Recorded cash only: no prices, valuations, gains or losses, and
 * nothing here ever calls out to a market data service.
 *
 * The figures, per currency (amounts in different currencies are never added):
 *
 *   Invested (purchases)     direct investments + purchases from platform cash
 *                            + employer or other contributions
 *   Money put in             direct investments + deposits to platforms
 *                            + employer or other contributions
 *     yours                  ...funded from your own accounts (tracked here or not)
 *     from others            ...funded by an employer, family or someone else
 *   Withdrawn                money taken out of platforms (before fees)
 *   Net contributions        money put in − withdrawn. Not market value, not cost basis.
 *   Fees                     platform fee activities + fees entered on activities
 *   Platform cash            only for platforms with recorded deposits or sales:
 *                            deposits + sales + kept dividends + moves in − purchases
 *                            − withdrawals − fees − moves out. Never estimated.
 *
 * A deposit followed by a purchase is counted once as money put in and once
 * as invested ($500 put in, $500 invested), never $1,000. A move between
 * platforms changes neither total.
 *
 * Ledger rows. Wherever an investment moves one of your tracked accounts, the
 * movement is an ordinary transaction (planLedger below), created and kept in
 * step by the investments feature, or an existing transaction the user
 * linked. Balances therefore come from the ledger alone and change exactly
 * once. How those rows count (savings, not spending) is in lib/accounting.ts.
 *
 * Fees rule. A fee entered with a same-currency investment is a separate
 * "fee" expense from the funding account, in the investment budget category:
 * it is spending, and it is not part of the amount invested. Fees on a
 * withdrawal or a platform fee activity come out of the platform's tracked
 * account if it has one; otherwise they are recorded with the investment only.
 * A conversion fee on a cross-currency investment is spending too.
 */
import type {
  Account,
  Category,
  Cents,
  Expense,
  Income,
  IncomeCategory,
  InvestmentActivity,
  InvestmentActivityKind,
  InvestmentAsset,
  InvestmentPlatform,
  InvestmentType,
  ISODate,
  ISOMonth,
  PlatformType,
  RecurringEntry,
  Settings,
  Transfer,
} from '../types';
import { nameKey } from './names';
import { investmentLinkId, linkId } from './accounting';
import { activityAssetLabel, activityParts, assetIndex, assetSummaries, PURCHASE_KINDS, type AssetRef, type AssetSummary } from './investmentAssets';

/* --------------------------------- Types ---------------------------------- */

/** [id, name, icon, color]. Built into the app, never seeded, so no device can create a duplicate. */
const BUILTINS: Array<[string, string, string, string]> = [
  ['inv-stocks', 'Stocks', 'chart-candlestick', '#3B82F6'],
  ['inv-crypto', 'Crypto', 'bitcoin', '#F59E0B'],
  ['inv-etfs', 'ETFs', 'chart-pie', '#6366F1'],
  ['inv-mutual-funds', 'Mutual funds', 'chart-bar', '#10B981'],
  ['inv-index-funds', 'Index funds', 'chart-line', '#0EA5A4'],
  ['inv-bonds', 'Bonds', 'scroll-text', '#64748B'],
  ['inv-retirement', 'Retirement accounts', 'shield-check', '#8B5CF6'],
  ['inv-401k', '401(k)', 'shield', '#7C3AED'],
  ['inv-ira', 'IRA', 'shield', '#A855F7'],
  ['inv-roth-ira', 'Roth IRA', 'shield', '#C026D3'],
  ['inv-provident', 'Provident and pension funds (EPF, PPF, NPS)', 'shield-check', '#D97706'],
  ['inv-fd', 'Fixed deposits', 'landmark', '#0284C7'],
  ['inv-rd', 'Recurring deposits', 'vault', '#0891B2'],
  ['inv-gold', 'Gold', 'gem', '#CA8A04'],
  ['inv-silver', 'Silver', 'gem', '#94A3B8'],
  ['inv-real-estate', 'Real estate', 'home', '#B45309'],
  ['inv-reits', 'REITs', 'building-2', '#9A3412'],
  ['inv-private', 'Private investments', 'briefcase-business', '#475569'],
  ['inv-other', 'Other', 'trending-up', '#4F6D8C'],
];

export const BUILTIN_TYPE_IDS: ReadonlySet<string> = new Set(BUILTINS.map((b) => b[0]));

export interface ResolvedType {
  id: string;
  name: string;
  icon: string;
  color: string;
  order: number;
  categoryId: string | null;
  builtin: boolean;
  hidden: boolean;
}

/** Built-in types (with any changes the user made to them) and custom types, in display order. */
export function investmentTypeList(stored: InvestmentType[]): ResolvedType[] {
  const byId = new Map(stored.filter((t) => !t.deleted).map((t) => [t.id, t]));
  const out: ResolvedType[] = BUILTINS.map(([id, name, icon, color], i) => {
    const o = byId.get(id);
    return { id, name: o?.name || name, icon: o?.icon || icon, color: o?.color || color, order: o?.order ?? i, categoryId: o?.categoryId ?? null, builtin: true, hidden: !!o?.hidden };
  });
  for (const t of byId.values()) {
    if (BUILTIN_TYPE_IDS.has(t.id)) continue;
    out.push({ id: t.id, name: t.name, icon: t.icon, color: t.color, order: t.order, categoryId: t.categoryId ?? null, builtin: false, hidden: !!t.hidden });
  }
  return out.sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
}

/** "Stock", "stocks" and " STOCKS " are the same type. */
const typeKey = (name: string) => nameKey(name).replace(/s$/, '');

/** The existing type a new name would duplicate, if any. */
export function duplicateType(types: ResolvedType[], name: string, exceptId?: string): ResolvedType | null {
  const k = typeKey(name);
  return types.find((t) => t.id !== exceptId && typeKey(t.name) === k) ?? null;
}

/** The existing platform a name (and optional account name) would duplicate. Archived platforms count too. */
export function duplicatePlatform(platforms: InvestmentPlatform[], name: string, accountName: string, exceptId?: string): InvestmentPlatform | null {
  const k = `${nameKey(name)}|${nameKey(accountName)}`;
  return platforms.find((p) => !p.deleted && p.id !== exceptId && `${nameKey(p.name)}|${nameKey(p.accountName)}` === k) ?? null;
}

export const PLATFORM_TYPE_META: Record<PlatformType, { label: string; icon: string }> = {
  brokerage: { label: 'Brokerage', icon: 'chart-candlestick' },
  crypto: { label: 'Crypto exchange', icon: 'bitcoin' },
  mutual_fund: { label: 'Mutual fund platform', icon: 'chart-bar' },
  retirement: { label: 'Retirement plan', icon: 'shield-check' },
  bank: { label: 'Bank or deposits', icon: 'landmark' },
  real_estate: { label: 'Real estate', icon: 'home' },
  private: { label: 'Private or direct', icon: 'briefcase-business' },
  other: { label: 'Other', icon: 'trending-up' },
};

export const ACTIVITY_LABELS: Record<InvestmentActivityKind, string> = {
  invest: 'Investment',
  deposit: 'Deposit to platform',
  buy: 'Purchase from platform cash',
  contribution: 'Contribution from others',
  withdrawal: 'Withdrawal',
  sale: 'Sale proceeds',
  fee: 'Platform fee',
  dividend: 'Dividend or interest',
  move: 'Move between platforms',
  adjustment: 'Cash adjustment',
};

export const CONTRIBUTOR_LABELS = { employer: 'Employer', family: 'Family', other: 'Someone else' } as const;

/* ------------------------------ Budget category --------------------------- */

/** The budget category investments count toward by default: the one chosen in settings, else the one named "Investment(s)". */
export function defaultInvestmentCategory(categories: Category[], settings: Pick<Settings, 'investmentCategoryId'>): Category | null {
  const live = categories.filter((c) => !c.deleted);
  if (settings.investmentCategoryId) {
    const chosen = live.find((c) => c.id === settings.investmentCategoryId);
    if (chosen) return chosen;
  }
  return live.find((c) => ['investment', 'investments', 'investing'].includes(nameKey(c.name))) ?? null;
}

/** Type's category, else the platform's, else the default. */
export function categoryFor(typeId: string | null, platform: InvestmentPlatform | null, types: ResolvedType[], fallback: Category | null): string | null {
  const t = typeId ? types.find((x) => x.id === typeId) : null;
  return t?.categoryId ?? platform?.categoryId ?? fallback?.id ?? null;
}

/* -------------------------------- Ledger plan ----------------------------- */

export type PlannedTransfer = Omit<Transfer, 'id' | 'updatedAt' | 'deleted'>;
export type PlannedExpense = Omit<Expense, 'id' | 'updatedAt' | 'deleted'>;
export type PlannedIncome = Omit<Income, 'id' | 'updatedAt' | 'deleted'>;

export interface LedgerPlan {
  transfer: PlannedTransfer | null;
  /** A separate fee expense (see the fees rule above). */
  fee: PlannedExpense | null;
  /** A dividend recorded as income. */
  income: PlannedIncome | null;
  /** In words, for the preview: which balances move and by how much. */
  effects: Array<{ accountId: string; delta: Cents; currency: string }>;
  /** Parts of the activity that are kept with the investment only (no account to move). */
  recordOnly: string[];
}

const EMPTY: LedgerPlan = { transfer: null, fee: null, income: null, effects: [], recordOnly: [] };

/**
 * The ledger rows an activity needs so that every tracked balance it touches
 * moves exactly once. Pure: the store writes what this returns. Historical
 * and linked activities never get rows (their effect is already in the
 * balances, or in the linked transaction).
 */
export function planLedger(
  a: Pick<
    InvestmentActivity,
    | 'kind' | 'date' | 'amount' | 'fees' | 'funding' | 'accountId' | 'payer' | 'contributor' | 'asset' | 'note' | 'reference'
    | 'sourceAmount' | 'fxRate' | 'fxFee' | 'received' | 'toPlatformId' | 'sourceId' | 'historical' | 'recurringId' | 'occurrence'
  > & { txTable?: InvestmentActivity['txTable']; managed?: boolean },
  platform: InvestmentPlatform,
  accounts: Account[],
  categoryId: string | null,
  toPlatform?: InvestmentPlatform | null,
): LedgerPlan {
  if (a.historical || (a.txTable && !a.managed)) return EMPTY;
  const liveAccount = (id: string | null | undefined) => (id ? (accounts.find((x) => x.id === id && !x.deleted) ?? null) : null);
  const platformAccount = liveAccount(platform.accountId);
  const own = liveAccount(a.accountId);
  const label = `${platform.name}${a.asset ? ` · ${a.asset}` : ''}`;
  const common = { date: a.date, note: a.note || undefined, reference: a.reference || undefined, recurringId: a.recurringId ?? null, occurrence: a.occurrence ?? null };
  // Expenses and incomes keep a note in `text` and have no reference field.
  const plainRow = { date: a.date, text: a.note || '', recurringId: a.recurringId ?? null, occurrence: a.occurrence ?? null };
  const fees = Math.max(0, a.fees ?? 0);
  const plan: LedgerPlan = { transfer: null, fee: null, income: null, effects: [], recordOnly: [] };

  switch (a.kind) {
    case 'invest':
    case 'deposit': {
      if (a.funding === 'third_party') {
        if (!platformAccount) {
          plan.recordOnly.push('money from someone else');
          break;
        }
        plan.transfer = { ...common, name: `Contribution · ${label}`, amount: a.amount, fromAccountId: null, toAccountId: platformAccount.id, kind: 'transfer', funding: 'third_party', payer: a.payer || undefined, categoryId: null };
        plan.effects.push({ accountId: platformAccount.id, delta: a.amount, currency: platformAccount.currency });
        break;
      }
      if (a.funding === 'tracked' && own) {
        const cross = own.currency !== platform.currency;
        const out = cross ? Math.max(0, a.sourceAmount ?? 0) : a.amount;
        const t: PlannedTransfer = {
          ...common,
          name: `${a.kind === 'deposit' ? 'Deposit' : 'Investment'} · ${label}`,
          amount: out,
          fromAccountId: own.id,
          toAccountId: platformAccount?.id ?? null,
          kind: 'transfer',
          categoryId,
        };
        if (cross && platformAccount) {
          t.toAmount = a.amount;
          t.fxRate = a.fxRate ?? null;
          t.fxFee = a.fxFee ?? null;
        } else if (cross) {
          t.fxRate = a.fxRate ?? null;
        }
        plan.transfer = t;
        plan.effects.push({ accountId: own.id, delta: -out, currency: own.currency });
        if (platformAccount) plan.effects.push({ accountId: platformAccount.id, delta: a.amount, currency: platformAccount.currency });
        else plan.recordOnly.push(`${platform.name} has no tracked account, so only ${own.name} changes`);
        if (fees > 0) {
          if (cross) plan.recordOnly.push('fees (enter cross-currency fees as the conversion fee)');
          else {
            plan.fee = { ...plainRow, name: `Fee · ${label}`, amount: fees, accountId: own.id, categoryId, kind: 'fee' };
            plan.effects.push({ accountId: own.id, delta: -fees, currency: own.currency });
          }
        }
        break;
      }
      // Your own money from an account that isn't tracked here: none of your tracked balances move, except the platform's own account.
      if (platformAccount) {
        plan.transfer = { ...common, name: `${a.kind === 'deposit' ? 'Deposit' : 'Investment'} · ${label}`, amount: a.amount, fromAccountId: null, toAccountId: platformAccount.id, kind: 'transfer', funding: 'untracked', categoryId };
        plan.effects.push({ accountId: platformAccount.id, delta: a.amount, currency: platformAccount.currency });
      } else plan.recordOnly.push('the whole investment (no tracked account is involved)');
      if (fees > 0) plan.recordOnly.push('fees');
      break;
    }
    case 'contribution': {
      if (!platformAccount) {
        plan.recordOnly.push('the contribution (the platform has no tracked account)');
        break;
      }
      plan.transfer = { ...common, name: `${a.contributor === 'employer' ? 'Employer contribution' : 'Contribution'} · ${label}`, amount: a.amount, fromAccountId: null, toAccountId: platformAccount.id, kind: 'transfer', funding: 'third_party', payer: a.payer || undefined, categoryId: null };
      plan.effects.push({ accountId: platformAccount.id, delta: a.amount, currency: platformAccount.currency });
      break;
    }
    case 'withdrawal': {
      const net = Math.max(0, a.amount - fees);
      if (!own && !platformAccount) {
        plan.recordOnly.push('the withdrawal (no tracked account is involved)');
        break;
      }
      const cross = !!own && own.currency !== platform.currency;
      const arrived = cross ? Math.max(0, a.received ?? 0) : net;
      if (own || platformAccount) {
        const t: PlannedTransfer = { ...common, name: `Withdrawal · ${label}`, amount: platformAccount ? net : own ? arrived : net, fromAccountId: platformAccount?.id ?? null, toAccountId: own?.id ?? null, kind: 'transfer', categoryId: null };
        if (cross && platformAccount && own) {
          t.toAmount = arrived;
          t.fxRate = a.fxRate ?? null;
        }
        plan.transfer = t;
        if (platformAccount) plan.effects.push({ accountId: platformAccount.id, delta: -net, currency: platformAccount.currency });
        if (own) plan.effects.push({ accountId: own.id, delta: arrived, currency: own.currency });
      }
      if (fees > 0) {
        if (platformAccount) {
          plan.fee = { ...plainRow, name: `Withdrawal fee · ${label}`, amount: fees, accountId: platformAccount.id, categoryId, kind: 'fee' };
          plan.effects.push({ accountId: platformAccount.id, delta: -fees, currency: platformAccount.currency });
        } else plan.recordOnly.push('withdrawal fees');
      }
      break;
    }
    case 'fee': {
      if (platformAccount) {
        plan.fee = { ...plainRow, name: `Fee · ${label}`, amount: a.amount, accountId: platformAccount.id, categoryId, kind: 'fee' };
        plan.effects.push({ accountId: platformAccount.id, delta: -a.amount, currency: platformAccount.currency });
      } else plan.recordOnly.push('the fee (the platform has no tracked account)');
      break;
    }
    case 'dividend': {
      const dest = own ?? platformAccount;
      if (!dest || !a.sourceId) {
        plan.recordOnly.push('the dividend (not recorded as income)');
        break;
      }
      const cross = dest.currency !== platform.currency;
      const amount = cross ? Math.max(0, a.received ?? 0) : a.amount;
      plan.income = { date: a.date, recurringId: a.recurringId ?? null, occurrence: a.occurrence ?? null, name: `Dividend · ${label}`, amount, accountId: dest.id, sourceId: a.sourceId };
      plan.effects.push({ accountId: dest.id, delta: amount, currency: dest.currency });
      break;
    }
    case 'move': {
      const toAccount = liveAccount(toPlatform?.accountId);
      if (!platformAccount && !toAccount) {
        plan.recordOnly.push('the move (neither platform has a tracked account)');
        break;
      }
      const cross = !!platformAccount && !!toAccount && platformAccount.currency !== toAccount.currency;
      const arrived = cross ? Math.max(0, a.received ?? 0) : a.amount;
      const t: PlannedTransfer = { ...common, name: `Move · ${platform.name} to ${toPlatform?.name ?? 'platform'}`, amount: platformAccount ? a.amount : arrived, fromAccountId: platformAccount?.id ?? null, toAccountId: toAccount?.id ?? null, kind: 'transfer', categoryId: null };
      if (cross) t.toAmount = arrived;
      plan.transfer = t;
      if (platformAccount) plan.effects.push({ accountId: platformAccount.id, delta: -a.amount, currency: platformAccount.currency });
      if (toAccount) plan.effects.push({ accountId: toAccount.id, delta: arrived, currency: toAccount.currency });
      break;
    }
    case 'buy':
    case 'sale':
    case 'adjustment':
      break;
  }
  return plan;
}

/** The fields that decide an activity's transactions. Equal signatures: the transactions don't need rewriting. */
export function ledgerSignature(a: Partial<InvestmentActivity>): string {
  return JSON.stringify([
    a.kind, a.platformId, a.typeId ?? null, a.date, a.amount, a.fees ?? null, a.funding ?? null, a.accountId ?? null, a.payer ?? null, a.contributor ?? null,
    a.note ?? '', a.reference ?? null, a.sourceAmount ?? null, a.fxRate ?? null, a.fxFee ?? null, a.received ?? null, a.toPlatformId ?? null, a.direction ?? null, a.sourceId ?? null, !!a.historical,
  ]);
}

/* --------------------------------- Figures -------------------------------- */

export interface Figures {
  /** Direct investments, purchases from platform cash and contributions from others. */
  invested: Cents;
  /** Money put into platforms from outside: direct investments, deposits and contributions. */
  putIn: Cents;
  /** ...of which from your own accounts. */
  yours: Cents;
  /** ...of which from an employer or someone else. */
  fromOthers: Cents;
  withdrawn: Cents;
  /** putIn − withdrawn (plus moves in, minus moves out, for one platform). */
  net: Cents;
  fees: Cents;
  dividends: Cents;
  count: number;
}

export const zeroFigures = (): Figures => ({ invested: 0, putIn: 0, yours: 0, fromOthers: 0, withdrawn: 0, net: 0, fees: 0, dividends: 0, count: 0 });

/** Adds one activity to a set of figures. `platformId` set: from that platform's point of view (moves count). */
export function addActivity(f: Figures, a: InvestmentActivity, platformId?: string): void {
  const amt = a.amount;
  f.count++;
  f.fees += Math.max(0, a.fees ?? 0);
  switch (a.kind) {
    case 'invest':
      f.invested += amt;
      f.putIn += amt;
      if (a.funding === 'third_party') f.fromOthers += amt;
      else f.yours += amt;
      f.net += amt;
      break;
    case 'deposit':
      f.putIn += amt;
      if (a.funding === 'third_party') f.fromOthers += amt;
      else f.yours += amt;
      f.net += amt;
      break;
    case 'contribution':
      f.invested += amt;
      f.putIn += amt;
      f.fromOthers += amt;
      f.net += amt;
      break;
    case 'buy':
      f.invested += amt;
      break;
    case 'withdrawal':
      f.withdrawn += amt;
      f.net -= amt;
      break;
    case 'fee':
      f.fees += amt;
      break;
    case 'dividend':
      f.dividends += amt;
      break;
    case 'move':
      if (platformId === a.platformId) f.net -= amt;
      else if (platformId && platformId === a.toPlatformId) f.net += a.received ?? amt;
      break;
    case 'sale':
    case 'adjustment':
      break;
  }
}

export interface InvestmentData {
  accounts: Account[];
  categories: Category[];
  incomeCategories: IncomeCategory[];
  expenses: Expense[];
  incomes: Income[];
  transfers: Transfer[];
  recurringEntries: RecurringEntry[];
  investmentPlatforms: InvestmentPlatform[];
  investmentTypes: InvestmentType[];
  investmentActivities: InvestmentActivity[];
  /** Missing in data from before assets existed: no assets. */
  investmentAssets?: InvestmentAsset[];
  settings: Settings;
}

/** Live activities on live platforms. */
export function liveActivities(data: Pick<InvestmentData, 'investmentActivities' | 'investmentPlatforms'>): InvestmentActivity[] {
  const platforms = new Set(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => p.id));
  return data.investmentActivities.filter((a) => !a.deleted && platforms.has(a.platformId));
}

/** Where an activity's ledger effect lives, and whether something needs attention. */
export type ActivityRecord = 'created' | 'linked' | 'historical' | 'record';

export function recordOf(a: InvestmentActivity): ActivityRecord {
  if (a.historical) return 'historical';
  if (a.txTable && a.txId) return a.managed ? 'created' : 'linked';
  return 'record';
}

export const RECORD_LABELS: Record<ActivityRecord, string> = {
  created: 'Moved your accounts',
  linked: 'Linked transaction',
  historical: 'Historical record',
  record: 'Record only',
};

export interface PlatformSummary {
  platform: InvestmentPlatform;
  account: Account | null;
  currency: string;
  all: Figures;
  month: Figures;
  year: Figures;
  /** Uninvested cash on the platform, only when deposits or sales are recorded and it doesn't go negative. */
  cash: Cents | null;
  last: ISODate | null;
  byType: Map<string, Cents>;
}

/** `platformAccountId`: the platform's own wallet account, if any; a dividend paid into it stays on the platform. */
export function platformCash(activities: InvestmentActivity[], platformId: string, platformAccountId: string | null = null): Cents | null {
  let known = false;
  let cash = 0;
  for (const a of activities) {
    const here = a.platformId === platformId;
    const into = a.kind === 'move' && a.toPlatformId === platformId;
    if (!here && !into) continue;
    if (here && (a.kind === 'deposit' || a.kind === 'sale')) known = true;
    if (into) {
      cash += a.received ?? a.amount;
      continue;
    }
    switch (a.kind) {
      case 'deposit':
      case 'sale':
        cash += a.amount;
        break;
      case 'dividend':
        if (!a.accountId || a.accountId === platformAccountId) cash += a.amount;
        break;
      case 'adjustment':
        cash += a.direction === 'out' ? -a.amount : a.amount;
        break;
      case 'buy':
      case 'withdrawal':
      case 'fee':
      case 'move':
        cash -= a.amount;
        break;
    }
  }
  return known && cash >= 0 ? cash : null;
}

export function summarizePlatforms(data: InvestmentData, today: ISODate): PlatformSummary[] {
  const acts = liveActivities(data);
  const month = today.slice(0, 7);
  const year = today.slice(0, 4);
  return data.investmentPlatforms
    .filter((p) => !p.deleted)
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
    .map((platform) => {
      const s: PlatformSummary = {
        platform,
        account: platform.accountId ? (data.accounts.find((x) => x.id === platform.accountId && !x.deleted) ?? null) : null,
        currency: platform.currency,
        all: zeroFigures(),
        month: zeroFigures(),
        year: zeroFigures(),
        cash: platformCash(acts, platform.id, platform.accountId),
        last: null,
        byType: new Map(),
      };
      for (const a of acts) {
        if (a.platformId !== platform.id && !(a.kind === 'move' && a.toPlatformId === platform.id)) continue;
        addActivity(s.all, a, platform.id);
        if (a.date.startsWith(year)) addActivity(s.year, a, platform.id);
        if (a.date.startsWith(month)) addActivity(s.month, a, platform.id);
        if (!s.last || a.date > s.last) s.last = a.date;
        if (a.platformId === platform.id && (a.kind === 'invest' || a.kind === 'buy' || a.kind === 'contribution')) {
          const k = a.typeId ?? '';
          s.byType.set(k, (s.byType.get(k) ?? 0) + a.amount);
        }
      }
      return s;
    });
}

/** Figures per currency (never mixed) for activities matching `keep`. */
/**
 * Figures per currency. With `viewpoint` (a platform id), moves to and from
 * that platform count, as they do on the Platforms tab.
 */
export function figuresByCurrency(acts: InvestmentActivity[], keep: (a: InvestmentActivity) => boolean = () => true, viewpoint?: string): Map<string, Figures> {
  const out = new Map<string, Figures>();
  for (const a of acts) {
    if (!keep(a)) continue;
    const f = out.get(a.currency) ?? zeroFigures();
    addActivity(f, a, viewpoint);
    out.set(a.currency, f);
  }
  return out;
}

export interface InvestmentOverview {
  all: Map<string, Figures>;
  month: Map<string, Figures>;
  year: Map<string, Figures>;
  platforms: PlatformSummary[];
  activePlatforms: number;
  currencies: string[];
}

export function investmentOverview(data: InvestmentData, today: ISODate, month: ISOMonth = today.slice(0, 7), viewpoint?: string): InvestmentOverview {
  const acts = liveActivities(data);
  const platforms = summarizePlatforms(data, today);
  const all = figuresByCurrency(acts, undefined, viewpoint);
  const currencies = [...new Set([...platforms.filter((p) => p.platform.status === 'active').map((p) => p.currency), ...all.keys()])];
  return {
    all,
    month: figuresByCurrency(acts, (a) => a.date.startsWith(month), viewpoint),
    year: figuresByCurrency(acts, (a) => a.date.startsWith(month.slice(0, 4)), viewpoint),
    platforms,
    activePlatforms: platforms.filter((p) => p.platform.status === 'active').length,
    currencies,
  };
}

/* ------------------------------- Breakdowns ------------------------------- */

export interface Slice {
  key: string;
  label: string;
  color: string;
  icon: string;
  amount: Cents;
}

/**
 * Invested amounts in one currency by investment type. Deposits not yet
 * invested are shown apart as platform cash. A split investment counts each
 * part under its asset's type, so the parts add up to the investment once.
 */
export function byType(acts: InvestmentActivity[], types: ResolvedType[], currency: string, assets: InvestmentAsset[] | undefined): Slice[] {
  const map = new Map<string, Cents>();
  const index = assetIndex(assets);
  for (const a of acts) {
    if (a.currency !== currency || !PURCHASE_KINDS.has(a.kind)) continue;
    for (const part of activityParts(a, index)) map.set(part.typeId ?? '', (map.get(part.typeId ?? '') ?? 0) + part.amount);
  }
  return [...map.entries()]
    .map(([key, amount]) => {
      const t = types.find((x) => x.id === key);
      return { key, label: t?.name ?? 'No type', color: t?.color ?? '#8A8F98', icon: t?.icon ?? 'tag', amount };
    })
    .filter((s) => s.amount > 0)
    .sort((a, b) => b.amount - a.amount);
}

/** Net contributions in one currency by platform. */
export function byPlatform(platforms: PlatformSummary[], currency: string, field: keyof Figures = 'net'): Slice[] {
  return platforms
    .filter((p) => p.currency === currency)
    .map((p) => ({ key: p.platform.id, label: p.platform.name, color: p.platform.color, icon: p.platform.icon, amount: p.all[field] as Cents }))
    .filter((s) => s.amount !== 0)
    .sort((a, b) => b.amount - a.amount);
}

/** Money put in, by the account it came from (in that account's currency), plus contributions from others. */
export function byFundingAccount(acts: InvestmentActivity[], accounts: Account[]): Array<{ key: string; label: string; currency: string; amount: Cents }> {
  const map = new Map<string, { key: string; label: string; currency: string; amount: Cents }>();
  for (const a of acts) {
    if (a.kind !== 'invest' && a.kind !== 'deposit' && a.kind !== 'contribution') continue;
    let key: string;
    let label: string;
    let currency = a.currency;
    let amount = a.amount;
    if (a.funding === 'third_party' || a.kind === 'contribution') {
      key = `others:${a.currency}`;
      label = 'Employer or others';
    } else if (a.accountId) {
      const acc = accounts.find((x) => x.id === a.accountId);
      key = `acc:${a.accountId}`;
      label = acc?.name ?? 'Deleted account';
      if (acc && acc.currency !== a.currency && a.sourceAmount) {
        currency = acc.currency;
        amount = a.sourceAmount;
      }
    } else {
      key = `untracked:${a.currency}`;
      label = 'Accounts not tracked here';
    }
    const cur = map.get(key) ?? { key, label, currency, amount: 0 };
    cur.amount += amount;
    map.set(key, cur);
  }
  return [...map.values()].sort((a, b) => b.amount - a.amount);
}

export interface MonthRow {
  month: ISOMonth;
  putIn: Cents;
  yours: Cents;
  fromOthers: Cents;
  invested: Cents;
  withdrawn: Cents;
  /** Net contributions to date at the end of the month (all history, not just the window). */
  cumulative: Cents;
}

export function monthlySeries(acts: InvestmentActivity[], currency: string, months: ISOMonth[], viewpoint?: string): MonthRow[] {
  const inCur = acts.filter((a) => a.currency === currency);
  return months.map((month) => {
    const f = figuresByCurrency(inCur, (a) => a.date.startsWith(month), viewpoint).get(currency) ?? zeroFigures();
    const toDate = figuresByCurrency(inCur, (a) => a.date.slice(0, 7) <= month, viewpoint).get(currency) ?? zeroFigures();
    return { month, putIn: f.putIn, yours: f.yours, fromOthers: f.fromOthers, invested: f.invested, withdrawn: f.withdrawn, cumulative: toDate.net };
  });
}

/* ------------------------------ Activity rows ----------------------------- */

export interface ActivityRow {
  activity: InvestmentActivity;
  platform: string;
  type: string;
  typeColor: string;
  account: string;
  label: string;
  /** The asset, the parts of a split, or the free-text name; empty when not specified. */
  asset: string;
  record: ActivityRecord;
  /** The linked or created transaction's name, if any. */
  tx: string | null;
  /** Something that needs a look: the linked or created transaction was deleted, or changed in the ledger. */
  warning: string | null;
}

export function activityRows(data: InvestmentData): ActivityRow[] {
  const types = investmentTypeList(data.investmentTypes);
  const platforms = new Map(data.investmentPlatforms.map((p) => [p.id, p]));
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const index = assetIndex(data.investmentAssets);
  const rows = (t: 'expenses' | 'transfers' | 'incomes') => (t === 'expenses' ? data.expenses : t === 'transfers' ? data.transfers : data.incomes) as Array<{ id: string; name: string; amount: Cents; deleted: boolean }>;
  return liveActivities(data)
    .map((a) => {
      const p = platforms.get(a.platformId);
      const t = a.typeId ? types.find((x) => x.id === a.typeId) : null;
      const record = recordOf(a);
      let tx: string | null = null;
      let warning: string | null = null;
      if (a.txTable && a.txId) {
        const row = rows(a.txTable).find((r) => r.id === a.txId);
        if (!row || row.deleted) warning = record === 'created' ? 'Its transaction was deleted from your history, so your balances no longer include it.' : 'The linked transaction was deleted.';
        else {
          tx = row.name;
          const drift = ledgerDrift(a, data);
          if (drift?.amountDiffers) warning = `The ${record === 'created' ? 'transaction it created' : 'linked transaction'} now says ${plain(drift.txAmount)}, this record ${plain(drift.expectedAmount ?? a.amount)}. Totals use this record. Check it in Reconcile.`;
          else if (drift?.dateDiffers) warning = `The ${record === 'created' ? 'transaction it created' : 'linked transaction'} is dated ${drift.txDate}, this record ${a.date}.`;
        }
      }
      const to = a.kind === 'move' && a.toPlatformId ? platforms.get(a.toPlatformId) : null;
      const account = a.funding === 'third_party' || a.kind === 'contribution' ? a.payer || (a.contributor ? CONTRIBUTOR_LABELS[a.contributor] : 'Someone else') : a.accountId ? (accounts.get(a.accountId)?.name ?? 'Deleted account') : to ? `To ${to.name}` : a.funding === 'untracked' ? 'Not tracked here' : '';
      return { activity: a, platform: p?.name ?? 'Deleted platform', type: t?.name ?? '', typeColor: t?.color ?? p?.color ?? '#8A8F98', account, label: ACTIVITY_LABELS[a.kind], asset: activityAssetLabel(a, index), record, tx, warning };
    })
    .sort((x, y) => y.activity.date.localeCompare(x.activity.date) || y.activity.updatedAt - x.activity.updatedAt);
}

/* ------------------------------ Ledger drift ------------------------------ */

export interface LedgerDrift {
  table: LinkTable;
  txId: string;
  /** The transaction as it is in your history now. */
  txAmount: Cents;
  txDate: ISODate;
  /** What the investment record expects it to be. */
  expectedAmount: Cents | null;
  amountDiffers: boolean;
  dateDiffers: boolean;
  /** The record can be corrected to the transaction without touching any balance. */
  fixable: boolean;
}

type LedgerRow = { id: string; date: ISODate; amount: Cents; deleted: boolean; accountId?: string | null; fromAccountId?: string | null; toAccountId?: string | null };

function ledgerRows(data: Pick<InvestmentData, 'expenses' | 'incomes' | 'transfers'>, t: LinkTable): LedgerRow[] {
  return (t === 'expenses' ? data.expenses : t === 'incomes' ? data.incomes : data.transfers) as unknown as LedgerRow[];
}

/**
 * Whether the transaction behind an investment record still says what the
 * record says. Balances come from the transaction and investment totals from
 * the record, so when a linked or created transaction is edited in your
 * history afterwards the two can quietly disagree. Null when there is
 * nothing to compare (no transaction, or it was deleted: that has its own
 * warning).
 */
export function ledgerDrift(a: InvestmentActivity, data: Pick<InvestmentData, 'expenses' | 'incomes' | 'transfers' | 'accounts' | 'investmentPlatforms'>): LedgerDrift | null {
  if (!a.txTable || !a.txId || a.deleted) return null;
  const row = ledgerRows(data, a.txTable).find((r) => r.id === a.txId);
  if (!row || row.deleted) return null;
  let expected: Cents | null = null;
  let simple = false;
  if (a.managed) {
    const platform = data.investmentPlatforms.find((p) => p.id === a.platformId);
    if (!platform) return null;
    const toPlatform = a.toPlatformId ? (data.investmentPlatforms.find((p) => p.id === a.toPlatformId) ?? null) : null;
    const plan = planLedger(a, platform, data.accounts, null, toPlatform);
    expected = a.txTable === 'transfers' ? (plan.transfer?.amount ?? null) : a.txTable === 'incomes' ? (plan.income?.amount ?? null) : (plan.fee?.amount ?? null);
    simple = (a.kind === 'invest' || a.kind === 'deposit') && !(a.fees && a.fees > 0) && a.sourceAmount == null && !a.allocations?.length;
  } else if (a.allocated != null) {
    // Only part of the transaction was invested: it can't be smaller than that part.
    expected = row.amount < a.allocated ? a.allocated : null;
  } else if ((a.kind === 'invest' || a.kind === 'deposit' || a.kind === 'contribution' || a.kind === 'dividend') && a.sourceAmount == null && !(a.fees && a.fees > 0)) {
    const accId = row.accountId ?? row.fromAccountId ?? row.toAccountId ?? null;
    const acc = accId ? data.accounts.find((x) => x.id === accId) : null;
    if (!acc || acc.currency === a.currency) {
      expected = a.amount;
      simple = !a.allocations?.length;
    }
  }
  const amountDiffers = expected != null && expected !== row.amount;
  const dateDiffers = row.date !== a.date;
  if (!amountDiffers && !dateDiffers) return null;
  return { table: a.txTable, txId: a.txId, txAmount: row.amount, txDate: row.date, expectedAmount: expected, amountDiffers, dateDiffers, fixable: simple || (!amountDiffers && dateDiffers) };
}

/* ---------------------------- Linking transactions ------------------------ */

export type LinkTable = 'expenses' | 'transfers' | 'incomes';

export interface LinkCandidate {
  table: LinkTable;
  id: string;
  date: ISODate;
  name: string;
  amount: Cents;
  currency: string;
  accountId: string | null;
  account: string;
  categoryId: string | null;
  category: string;
  /** Money leaving your accounts (an investment) or arriving (a withdrawal). */
  direction: 'out' | 'in';
  /** Why it is suggested, when it is. */
  reason: string | null;
  /** Counts as spending today (an expense in a spending category). */
  spending: boolean;
}

const KEYWORDS = /\b(invest|investment|sip|mutual|fund|brokerage|stock|shares|etf|crypto|bitcoin|401k|ira|roth|ppf|epf|nps|retirement|fixed deposit|recurring deposit|gold)\b/i;

/**
 * Transactions that could be linked to an investment: not already linked to
 * an investment or a loan, not created by the investments feature, not
 * reversed. Suggested first: anything in the investment budget category,
 * into an investment account, or naming a platform or an investment word.
 */
export function linkCandidates(data: InvestmentData & { loanEvents?: Array<{ id: string; deleted: boolean }> }): LinkCandidate[] {
  const linked = new Set(data.investmentActivities.filter((a) => !a.deleted && a.txTable && a.txId).map((a) => `${a.txTable}:${a.txId}`));
  const loanLinked = new Set((data.loanEvents ?? []).filter((e) => !e.deleted).map((e) => e.id));
  const accounts = new Map(data.accounts.map((a) => [a.id, a]));
  const cats = new Map(data.categories.map((c) => [c.id, c]));
  const srcs = new Map(data.incomeCategories.map((c) => [c.id, c]));
  const invCat = defaultInvestmentCategory(data.categories, data.settings);
  const platformWords = data.investmentPlatforms.filter((p) => !p.deleted).map((p) => nameKey(p.name)).filter((w) => w.length >= 3);
  const invAccounts = new Set(data.accounts.filter((a) => a.type === 'investment').map((a) => a.id));
  const reasonFor = (name: string, categoryId: string | null, accountIds: Array<string | null>): string | null => {
    if (invCat && categoryId === invCat.id) return `In ${invCat.name}`;
    const typeCat = categoryId ? investmentTypeList(data.investmentTypes).some((t) => t.categoryId === categoryId) : false;
    if (typeCat) return 'In an investment category';
    if (accountIds.some((id) => id && invAccounts.has(id))) return 'Investment account';
    const key = nameKey(name);
    const hit = platformWords.find((w) => key.includes(w));
    if (hit) return 'Names a platform';
    if (KEYWORDS.test(name)) return 'Looks like investing';
    return null;
  };
  const out: LinkCandidate[] = [];
  for (const e of data.expenses) {
    if (e.deleted || linked.has(`expenses:${e.id}`) || loanLinked.has(linkId('expenses', e.id)) || e.loanAccountId) continue;
    if (e.kind && e.kind !== 'purchase') continue;
    const acc = e.accountId ? accounts.get(e.accountId) : null;
    if (acc?.type === 'loan') continue;
    const cat = e.categoryId ? cats.get(e.categoryId) : null;
    out.push({ table: 'expenses', id: e.id, date: e.date, name: e.name, amount: e.amount, currency: acc?.currency ?? data.settings.currency, accountId: e.accountId, account: acc?.name ?? 'No account', categoryId: e.categoryId, category: cat?.name ?? '', direction: 'out', reason: reasonFor(e.name, e.categoryId, [e.accountId]), spending: !cat?.kind || cat.kind === 'spending' });
  }
  for (const t of data.transfers) {
    if (t.deleted || t.reversed || linked.has(`transfers:${t.id}`) || loanLinked.has(linkId('transfers', t.id))) continue;
    if (t.kind && t.kind !== 'transfer') continue;
    const from = t.fromAccountId ? accounts.get(t.fromAccountId) : null;
    const to = t.toAccountId ? accounts.get(t.toAccountId) : null;
    if (from?.type === 'loan' || to?.type === 'loan') continue;
    const intoInvestment = !!to && to.type === 'investment';
    const outOfInvestment = !!from && from.type === 'investment';
    const direction: 'out' | 'in' = outOfInvestment && !intoInvestment ? 'in' : !from && to ? 'in' : 'out';
    const acc = direction === 'out' ? (from ?? to) : (to ?? from);
    out.push({ table: 'transfers', id: t.id, date: t.date, name: t.name, amount: direction === 'in' && t.toAmount ? t.toAmount : t.amount, currency: acc?.currency ?? data.settings.currency, accountId: acc?.id ?? null, account: `${from?.name ?? 'Not tracked'} → ${to?.name ?? 'Not tracked'}`, categoryId: t.categoryId ?? null, category: t.categoryId ? (cats.get(t.categoryId)?.name ?? '') : '', direction, reason: reasonFor(t.name, t.categoryId ?? null, [t.fromAccountId, t.toAccountId]), spending: false });
  }
  for (const i of data.incomes) {
    if (i.deleted || linked.has(`incomes:${i.id}`)) continue;
    if (i.kind && i.kind !== 'income') continue;
    const acc = i.accountId ? accounts.get(i.accountId) : null;
    const src = i.sourceId ? srcs.get(i.sourceId) : null;
    out.push({ table: 'incomes', id: i.id, date: i.date, name: i.name, amount: i.amount, currency: acc?.currency ?? data.settings.currency, accountId: i.accountId, account: acc?.name ?? 'No account', categoryId: i.sourceId, category: src?.name ?? '', direction: 'in', reason: KEYWORDS.test(i.name) || /dividend|interest/i.test(src?.name ?? '') ? 'Looks like an investment payout' : null, spending: false });
  }
  return out.sort((a, b) => Number(!!b.reason) - Number(!!a.reason) || b.date.localeCompare(a.date));
}

export interface CandidateFilter {
  query?: string;
  from?: ISODate | '';
  to?: ISODate | '';
  accountId?: string;
  categoryId?: string;
  currency?: string;
  min?: Cents | null;
  max?: Cents | null;
  table?: LinkTable | '';
  direction?: 'out' | 'in' | '';
  suggestedOnly?: boolean;
}

export function filterCandidates(rows: LinkCandidate[], f: CandidateFilter): LinkCandidate[] {
  const q = f.query?.trim().toLocaleLowerCase();
  return rows.filter(
    (r) =>
      (!q || r.name.toLocaleLowerCase().includes(q) || r.category.toLocaleLowerCase().includes(q) || r.account.toLocaleLowerCase().includes(q)) &&
      (!f.from || r.date >= f.from) &&
      (!f.to || r.date <= f.to) &&
      (!f.accountId || r.accountId === f.accountId) &&
      (!f.categoryId || r.categoryId === f.categoryId) &&
      (!f.currency || r.currency === f.currency) &&
      (f.min == null || r.amount >= f.min) &&
      (f.max == null || r.amount <= f.max) &&
      (!f.table || r.table === f.table) &&
      (!f.direction || r.direction === f.direction) &&
      (!f.suggestedOnly || !!r.reason),
  );
}

export interface LinkDraft {
  table: LinkTable;
  id: string;
  /** What kind of investment activity the transaction was. */
  kind: InvestmentActivityKind;
  /** In the platform's currency. */
  amount: Cents;
  /** The part of the transaction that was this investment, in its currency. Null: all of it. */
  allocated: Cents | null;
  typeId: string | null;
  /** Free-text asset (older callers). Ignored when assetRef is set. */
  asset: string;
  /** The asset, chosen or new. */
  assetRef?: AssetRef | null;
  /** Count it as investing rather than spending (expenses in a spending category only). */
  reclassify: boolean;
}

export interface LinkPreview {
  count: number;
  /** Added to the platform's totals, in its currency. */
  putIn: Cents;
  withdrawn: Cents;
  /** Per currency: spending that becomes investing (only when the user chose to). */
  spendingDown: Map<string, Cents>;
  /** Transactions that already count as spending and will keep counting, because "count as investing" is off. */
  staysSpending: number;
  /** Possible duplicates: a hand-entered record on the same platform, same date and amount. */
  maybeDuplicates: Array<{ draft: LinkDraft; activity: InvestmentActivity }>;
}

/**
 * What linking will change. Balances never change (the transactions already
 * moved them). Budgets never change (the transactions already count toward
 * their categories). Spending changes only for transactions the user chose
 * to count as investing.
 */
export function linkPreview(drafts: LinkDraft[], candidates: LinkCandidate[], platformId: string, activities: InvestmentActivity[]): LinkPreview {
  const p: LinkPreview = { count: drafts.length, putIn: 0, withdrawn: 0, spendingDown: new Map(), staysSpending: 0, maybeDuplicates: [] };
  for (const d of drafts) {
    const c = candidates.find((x) => x.table === d.table && x.id === d.id);
    if (d.kind === 'withdrawal') p.withdrawn += d.amount;
    else if (d.kind === 'invest' || d.kind === 'deposit' || d.kind === 'contribution') p.putIn += d.amount;
    if (c?.spending && (d.kind === 'invest' || d.kind === 'deposit')) {
      if (d.reclassify) p.spendingDown.set(c.currency, (p.spendingDown.get(c.currency) ?? 0) + Math.min(d.allocated ?? c.amount, c.amount));
      else p.staysSpending++;
    }
    if (c) {
      const dup = activities.find((a) => !a.deleted && a.platformId === platformId && !a.txId && a.date === c.date && a.amount === d.amount && a.kind === d.kind);
      if (dup) p.maybeDuplicates.push({ draft: d, activity: dup });
    }
  }
  return p;
}

/** Problem with a link draft, or null. */
export function linkDraftProblem(d: LinkDraft, txAmount: Cents): string | null {
  if (!(d.amount > 0)) return 'Enter the amount in the platform’s currency.';
  if (d.allocated != null && (d.allocated <= 0 || d.allocated > txAmount)) return 'The part that was invested must be more than zero and no more than the transaction.';
  if (!['invest', 'deposit', 'withdrawal', 'contribution', 'fee', 'dividend'].includes(d.kind)) return 'That kind of activity can’t be linked to a transaction.';
  return null;
}

export { investmentLinkId };

/* -------------------------------- Recurring ------------------------------- */

/** Recurring entries that are investments, by entry id → platform id. */
export function investmentEntryMap(entries: RecurringEntry[], platforms: InvestmentPlatform[]): Map<string, string> {
  const live = new Set(platforms.filter((p) => !p.deleted).map((p) => p.id));
  return new Map(entries.filter((e) => !e.deleted && e.investment && live.has(e.investment.platformId)).map((e) => [e.id, e.investment!.platformId]));
}

/** The stable id of the investment logged for one occurrence of a recurring investment. */
export const occurrenceActivityId = (entryId: string, dueDate: ISODate) => `invocc_${entryId}_${dueDate}`;

/* -------------------------------- Statement ------------------------------- */

export const csvCell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const plain = (c: Cents) => (c / 100).toFixed(2);

/** CSV of investment activity (one platform or all), with the definitions in a header block. */
export function statementCsv(rows: ActivityRow[], title: string): string {
  const head = [
    [`# ${title}`],
    ['# Recorded cash contributions and withdrawals. Not market value, cost basis or performance.'],
    ['Date', 'Platform', 'Activity', 'Type', 'Asset', 'Quantity', 'Amount', 'Currency', 'Fees', 'Account or contributor', 'Record', 'Linked transaction', 'Reference', 'Note'],
  ];
  const body = rows.map((r) => [
    r.activity.date,
    r.platform,
    r.label,
    r.type,
    r.asset,
    r.activity.quantity ?? '',
    plain(r.activity.amount),
    r.activity.currency,
    r.activity.fees ? plain(r.activity.fees) : '',
    r.account,
    RECORD_LABELS[r.record],
    r.tx ?? '',
    r.activity.reference ?? '',
    r.activity.note,
  ]);
  return [...head, ...body].map((line) => line.map(csvCell).join(',')).join('\n');
}

/** Activity kinds in display order, for filters. */
export const INVESTMENT_ACTIVITY_KINDS_LIST: InvestmentActivityKind[] = ['invest', 'deposit', 'buy', 'contribution', 'withdrawal', 'sale', 'fee', 'dividend', 'move', 'adjustment'];

export interface StatementModel {
  title: string;
  subtitle: string;
  from: ISODate | '';
  to: ISODate | '';
  /** Figures per currency for the rows in the statement. Never combined. */
  totals: Array<{ currency: string; figures: Figures }>;
  /** Recorded purchases per asset and currency for the rows in the statement, with the platforms' names. */
  assets: Array<AssetSummary & { platformNames: string[] }>;
  rows: ActivityRow[];
}

/** A statement for one platform (or all), optionally limited to a date range. Pure: the PDF and CSV both draw from it. */
export function statementModel(data: InvestmentData, opts: { platformId: string | null; from: ISODate | ''; to: ISODate | '' }): StatementModel {
  const platform = opts.platformId ? data.investmentPlatforms.find((p) => p.id === opts.platformId) : null;
  const rows = activityRows(data)
    .filter((r) => (!platform || r.activity.platformId === platform.id || r.activity.toPlatformId === platform.id) && (!opts.from || r.activity.date >= opts.from) && (!opts.to || r.activity.date <= opts.to))
    .sort((a, b) => a.activity.date.localeCompare(b.activity.date));
  const totals = new Map<string, Figures>();
  for (const r of rows) {
    const f = totals.get(r.activity.currency) ?? zeroFigures();
    addActivity(f, r.activity, platform?.id);
    totals.set(r.activity.currency, f);
  }
  return {
    title: platform ? platform.name : 'All investments',
    subtitle: platform ? [platform.accountName, platform.currency, PLATFORM_TYPE_META[platform.platformType].label].filter(Boolean).join(' · ') : `${data.investmentPlatforms.filter((p) => !p.deleted).length} platforms`,
    from: opts.from,
    to: opts.to,
    totals: [...totals.entries()].map(([currency, figures]) => ({ currency, figures })),
    assets: assetSummaries(
      rows.map((r) => r.activity).filter((a) => !platform || a.platformId === platform.id),
      data.investmentAssets,
    )
      .filter((x) => x.invested > 0)
      .map((x) => ({ ...x, platformNames: x.platforms.map((p) => data.investmentPlatforms.find((pl) => pl.id === p.platformId)?.name ?? 'Deleted platform') })),
    rows,
  };
}

/* ------------------------- Moving records between platforms ------------------------- */

export interface ReassignPlan {
  /** Activities recorded on the platform (including moves to or from it). */
  activities: number;
  /** Recurring investments scheduled on it. */
  recurring: number;
  /** Activities whose transactions stay on the platform's old wallet account. */
  ledgerRows: number;
  /** Why it can't be done, if it can't. */
  problem: string | null;
}

/** What moving every record from one platform to another would touch. Pure: the store does the same checks. */
export function reassignPlan(data: Pick<InvestmentData, 'investmentActivities' | 'investmentPlatforms' | 'recurringEntries'>, fromId: string, toId: string | null): ReassignPlan {
  const acts = data.investmentActivities.filter((a) => !a.deleted && (a.platformId === fromId || a.toPlatformId === fromId));
  const recurring = data.recurringEntries.filter((e) => !e.deleted && e.investment?.platformId === fromId).length;
  const from = data.investmentPlatforms.find((p) => p.id === fromId);
  const to = toId ? data.investmentPlatforms.find((p) => p.id === toId && !p.deleted) : null;
  let problem: string | null = null;
  if (!from || from.deleted) problem = 'That platform no longer exists.';
  else if (toId && !to) problem = 'Choose the platform to move the records to.';
  else if (to && to.id === from.id) problem = 'Choose a different platform.';
  else if (to && to.currency !== from.currency) problem = `${to.name} is in ${to.currency}. Records in ${from.currency} can only move to a ${from.currency} platform, so no amount changes.`;
  else if (to && acts.some((a) => a.kind === 'move' && (a.toPlatformId === to.id || a.platformId === to.id))) problem = `There are moves between ${from.name} and ${to.name}. Delete those first, since a platform can’t move money to itself.`;
  return { activities: acts.length, recurring, ledgerRows: acts.filter((a) => a.managed && a.txId).length, problem };
}

/* ------------------------------ Budget notes ------------------------------ */

/**
 * Why an investment budget can show less than the month's recorded
 * investments. Budgets read ledger rows: a historical or record-only entry has
 * none, and a linked transaction keeps the category it already had. Nothing is
 * reclassified here; this only explains the gap on the budget card.
 */
export function investmentBudgetNotes(
  data: Pick<InvestmentData, 'categories' | 'expenses' | 'transfers' | 'investmentActivities' | 'investmentPlatforms' | 'investmentTypes' | 'settings'>,
  statuses: Array<{ category: Category; expenseThisMonth: Cents }>,
  month: ISOMonth,
  currency: string,
  money: (c: Cents) => string,
): Map<string, string> {
  const types = investmentTypeList(data.investmentTypes);
  const fallback = defaultInvestmentCategory(data.categories, data.settings);
  const platforms = new Map(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => [p.id, p]));
  const txCategory = (a: InvestmentActivity): string | null | undefined => {
    if (!a.txTable || !a.txId) return undefined;
    const rows: Array<{ id: string; deleted: boolean; categoryId?: string | null }> = a.txTable === 'expenses' ? data.expenses : a.txTable === 'transfers' ? data.transfers : [];
    const tx = rows.find((r) => r.id === a.txId && !r.deleted);
    return tx ? (tx.categoryId ?? null) : undefined;
  };
  const missed = new Map<string, { total: Cents; outside: Cents }>();
  for (const a of data.investmentActivities) {
    if (a.deleted || !INVESTING_KINDS_SET.has(a.kind) || a.funding === 'third_party' || a.currency !== currency || !a.date.startsWith(month)) continue;
    const platform = platforms.get(a.platformId);
    if (!platform) continue;
    const cat = categoryFor(a.typeId ?? null, platform, types, fallback);
    if (!cat) continue;
    const m = missed.get(cat) ?? { total: 0, outside: 0 };
    m.total += a.amount;
    const counted = !a.historical && (a.managed || a.reclassify) && txCategory(a) === cat;
    if (!counted) m.outside += a.amount;
    missed.set(cat, m);
  }
  const out = new Map<string, string>();
  for (const s of statuses) {
    const m = missed.get(s.category.id);
    if (!m || m.outside <= 0) continue;
    out.set(
      s.category.id,
      `${money(m.total)} was recorded in Investments this month. ${money(m.outside)} of it isn’t counted in this budget: past entries, linked transactions and money from accounts not tracked here keep their own classification. Edit a linked transaction’s category if it belongs here.`,
    );
  }
  return out;
}

const INVESTING_KINDS_SET: ReadonlySet<InvestmentActivity['kind']> = new Set(['invest', 'deposit']);
