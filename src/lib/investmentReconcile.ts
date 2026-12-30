/**
 * Investment scope filters and reconciliation against a platform's own figure.
 *
 * Every total here comes from `addActivity`, the same rule the Overview,
 * Platforms, Breakdown, statements and reports use, applied to the records
 * in scope. A scope can narrow by platform, investment type, currency and
 * dates. A type filter works on split parts: a $500 purchase split $400
 * Apple and $100 Bitcoin counts $400 under Stocks and $100 under Crypto.
 *
 * Nothing here changes data, looks up prices or estimates value. The
 * platform's figure is whatever the user types in.
 */
import type { Cents, InvestmentActivity, InvestmentActivityKind, ISODate } from '../types';
import { ACTIVITY_LABELS, addActivity, csvCell, investmentTypeList, ledgerDrift, linkCandidates, plain, recordOf, RECORD_LABELS, zeroFigures, type Figures, type InvestmentData, type LedgerDrift, type LinkCandidate, type LinkTable } from './investments';
import { activityAssetLabel, activityParts, assetIndex, type AssetIndex } from './investmentAssets';
import { nameKey } from './names';

/** Records with no investment type, for a type filter. */
export const NO_TYPE = '__none';

export interface InvestmentScope {
  platformId: string | null;
  /** A type id, NO_TYPE for records without one, or null for every type. */
  typeId: string | null;
  /** Null: every currency (each still kept apart). */
  currency: string | null;
  from: ISODate | '';
  to: ISODate | '';
}

export const ALL_SCOPE: InvestmentScope = { platformId: null, typeId: null, currency: null, from: '', to: '' };

export const scopeIsFiltered = (s: InvestmentScope) => !!(s.platformId || s.typeId || s.from || s.to);

const typeMatches = (partType: string | null, want: string) => (want === NO_TYPE ? !partType : partType === want);

/**
 * The part of an activity inside a scope's type: the whole amount, the
 * matching parts of a split, or zero. Without a type filter, the whole amount.
 */
export function inScopeAmount(a: InvestmentActivity, typeId: string | null, index: AssetIndex): { amount: Cents; partial: boolean } {
  if (!typeId) return { amount: a.amount, partial: false };
  const parts = activityParts(a, index);
  const hit = parts.filter((p) => typeMatches(p.typeId, typeId));
  const amount = hit.reduce((n, p) => n + p.amount, 0);
  return { amount, partial: amount > 0 && hit.length < parts.length };
}

/** Why a record is outside a scope, or null when it is inside. Checked in this order. */
export function outOfScope(a: InvestmentActivity, scope: InvestmentScope, index: AssetIndex, livePlatforms: Set<string>): string | null {
  if (a.deleted) return 'Deleted record';
  if (!livePlatforms.has(a.platformId)) return 'Its platform was deleted';
  if (scope.currency && a.currency !== scope.currency) return `In ${a.currency}`;
  if (scope.platformId && a.platformId !== scope.platformId && a.toPlatformId !== scope.platformId) return 'Another platform';
  if (scope.to && a.date > scope.to) return 'After the reporting date';
  if (scope.from && a.date < scope.from) return 'Before the start date';
  if (scope.typeId && inScopeAmount(a, scope.typeId, index).amount <= 0) {
    if (a.kind === 'deposit' || a.kind === 'move' || a.kind === 'adjustment') return 'Cash on the platform, not tied to a type';
    return scope.typeId === NO_TYPE ? 'Has a type' : 'Another investment type';
  }
  return null;
}

/**
 * The records inside a scope, ready for the usual figure functions. A split
 * cut by a type filter keeps only its matching parts and their amount, so
 * nothing outside the type is counted.
 */
export function scopedActivities(data: Pick<InvestmentData, 'investmentActivities' | 'investmentPlatforms' | 'investmentAssets'>, scope: InvestmentScope): InvestmentActivity[] {
  const index = assetIndex(data.investmentAssets);
  const live = new Set(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => p.id));
  const out: InvestmentActivity[] = [];
  for (const a of data.investmentActivities) {
    if (outOfScope(a, scope, index, live)) continue;
    if (!scope.typeId) {
      out.push(a);
      continue;
    }
    const { amount, partial } = inScopeAmount(a, scope.typeId, index);
    if (!partial) {
      out.push(a);
      continue;
    }
    const kept = (a.allocations ?? []).filter((p) => typeMatches(index.byId.get(p.assetId)?.typeId ?? a.typeId ?? null, scope.typeId!));
    out.push({ ...a, amount, allocations: kept.length ? kept : null, assetId: kept.length === 1 ? kept[0].assetId : a.assetId });
  }
  return out;
}

/* --------------------------------- Metrics -------------------------------- */

export type ReconcileMetric = 'invested' | 'putIn' | 'net';

export const METRIC_LABELS: Record<ReconcileMetric, string> = {
  invested: 'Recorded purchases',
  putIn: 'Money put in',
  net: 'Net contributions',
};

export const METRIC_HINTS: Record<ReconcileMetric, string> = {
  invested: 'Everything you recorded buying: direct investments, purchases from platform cash and contributions. Sales and withdrawals are not subtracted.',
  putIn: 'Money that went into the platform: direct investments, deposits and contributions from others.',
  net: 'Money put in minus withdrawals.',
};

/** How much one record adds to a metric, by the same rule as every other total. */
export function counted(a: InvestmentActivity, metric: ReconcileMetric, viewpoint?: string): Cents {
  const f: Figures = zeroFigures();
  addActivity(f, a, viewpoint);
  return f[metric];
}

const NOT_COUNTED: Record<ReconcileMetric, Partial<Record<InvestmentActivityKind, string>>> = {
  invested: {
    deposit: 'Cash put on the platform. Counted when you record buying with it.',
    withdrawal: 'A withdrawal, not a purchase. Not subtracted.',
    sale: 'A sale. Not subtracted from purchases.',
    dividend: 'A dividend, recorded apart.',
    fee: 'A fee, recorded apart.',
    move: 'A move between platforms, not a purchase.',
    adjustment: 'An adjustment note. Not counted.',
  },
  putIn: {
    buy: 'Bought with cash already on the platform. The cash was counted when it went in.',
    withdrawal: 'A withdrawal. Not subtracted from money put in.',
    sale: 'A sale. Not counted.',
    dividend: 'A dividend, recorded apart.',
    fee: 'A fee, recorded apart.',
    move: 'A move between platforms. Not new money.',
    adjustment: 'An adjustment note. Not counted.',
  },
  net: {
    buy: 'Bought with cash already on the platform. The cash was counted when it went in.',
    sale: 'A sale stays on the platform. Only withdrawals reduce net contributions.',
    dividend: 'A dividend, recorded apart.',
    fee: 'A fee, recorded apart.',
    adjustment: 'An adjustment note. Not counted.',
  },
};

/* ------------------------------ Reconciliation ----------------------------- */

export interface ReconcileRow {
  activity: InvestmentActivity;
  date: ISODate;
  id: string;
  platform: string;
  type: string;
  asset: string;
  kind: string;
  amount: Cents;
  currency: string;
  /** What it adds to the compared total (signed). */
  counted: Cents;
  included: boolean;
  /** Why it is not counted, when it isn't. */
  reason: string | null;
  record: string;
  tx: { table: LinkTable; id: string; name: string; amount: Cents; date: ISODate; deleted: boolean } | null;
  drift: LedgerDrift | null;
  /** Points worth a look. */
  flags: string[];
}

export type CheckLevel = 'issue' | 'look' | 'info';

export interface ReconcileCheck {
  id: string;
  level: CheckLevel;
  title: string;
  detail: string;
  /** Records it is about, to show in the table. */
  rowIds: string[];
}

export type Comparability = 'needs-figure' | 'likely' | 'not-equivalent';

export interface ReconcileResult {
  scope: InvestmentScope;
  metric: ReconcileMetric;
  currency: string;
  recorded: Cents;
  reported: Cents | null;
  /** reported − recorded. */
  difference: Cents | null;
  included: number;
  rows: ReconcileRow[];
  checks: ReconcileCheck[];
  comparability: Comparability;
  comparabilityText: string;
  /** Transactions in your history that look like this platform's but aren't linked to any record. */
  unlinked: LinkCandidate[];
  /** Figures for the scope, by the shared engine. */
  figures: Figures;
}

export const COMPARABILITY_LABELS: Record<Comparability, string> = {
  'needs-figure': 'Enter the platform’s figure to compare',
  likely: 'Likely the same measure',
  'not-equivalent': 'Not the same measure',
};

const plainName = (s: string) => nameKey(s).replace(/[^a-z0-9]/g, '');

/**
 * Compares what a platform reports with what was recorded, for one scope and
 * currency, and lists every record with whether and how it counts.
 */
export function reconcile(
  data: InvestmentData & { loanEvents?: Array<{ id: string; deleted: boolean }> },
  scope: InvestmentScope & { currency: string },
  metric: ReconcileMetric,
  reported: Cents | null,
): ReconcileResult {
  const index = assetIndex(data.investmentAssets);
  const types = investmentTypeList(data.investmentTypes);
  const typeName = (id: string | null) => (id ? (types.find((t) => t.id === id)?.name ?? 'Removed type') : 'Not set');
  const platforms = new Map(data.investmentPlatforms.map((p) => [p.id, p]));
  const live = new Set(data.investmentPlatforms.filter((p) => !p.deleted).map((p) => p.id));
  const viewpoint = scope.platformId ?? undefined;
  const scoped = new Map(scopedActivities(data, scope).map((a) => [a.id, a]));
  const txOf = (a: InvestmentActivity): ReconcileRow['tx'] => {
    if (!a.txTable || !a.txId) return null;
    const list = (a.txTable === 'expenses' ? data.expenses : a.txTable === 'incomes' ? data.incomes : data.transfers) as Array<{ id: string; name: string; amount: Cents; date: ISODate; deleted: boolean }>;
    const r = list.find((x) => x.id === a.txId);
    return r ? { table: a.txTable, id: r.id, name: r.name, amount: r.amount, date: r.date, deleted: r.deleted } : { table: a.txTable, id: a.txId, name: 'Missing transaction', amount: 0, date: a.date, deleted: true };
  };

  // Rows: every record on the chosen platform (or all), so the excluded ones show too.
  const pool = data.investmentActivities.filter((a) => !scope.platformId || a.platformId === scope.platformId || a.toPlatformId === scope.platformId);
  const figures = zeroFigures();
  const rows: ReconcileRow[] = pool.map((a) => {
    const inScope = scoped.get(a.id);
    let reason = outOfScope(a, scope, index, live);
    let count = 0;
    if (inScope) {
      addActivity(figures, inScope, viewpoint);
      count = counted(inScope, metric, viewpoint);
      if (count === 0) reason = NOT_COUNTED[metric][a.kind] ?? 'Not part of this total.';
    }
    const parts = activityParts(a, index);
    const partTypes = [...new Set(parts.map((p) => p.typeId))];
    const drift = ledgerDrift(a, data);
    const tx = txOf(a);
    const flags: string[] = [];
    if (drift?.amountDiffers) flags.push(`Transaction now ${plain(drift.txAmount)}`);
    if (drift?.dateDiffers) flags.push(`Transaction dated ${drift.txDate}`);
    if (tx?.deleted) flags.push('Linked transaction deleted');
    if (inScope && scope.typeId && inScope.amount !== a.amount) flags.push(`Only ${plain(inScope.amount)} of this split is ${typeName(scope.typeId === NO_TYPE ? null : scope.typeId)}`);
    return {
      activity: a,
      date: a.date,
      id: a.id,
      platform: platforms.get(a.platformId)?.name ?? 'Deleted platform',
      type: partTypes.length > 1 ? partTypes.map(typeName).join(', ') : typeName(partTypes[0] ?? a.typeId ?? null),
      asset: activityAssetLabel(a, index),
      kind: ACTIVITY_LABELS[a.kind],
      amount: a.amount,
      currency: a.currency,
      counted: count,
      included: !!inScope && count !== 0,
      reason: inScope && count !== 0 ? null : reason,
      record: RECORD_LABELS[recordOf(a)],
      tx,
      drift,
      flags,
    };
  });
  rows.sort((x, y) => y.date.localeCompare(x.date) || y.activity.updatedAt - x.activity.updatedAt);

  const recorded = figures[metric];
  const difference = reported == null ? null : reported - recorded;
  const checks: ReconcileCheck[] = [];
  const add = (c: ReconcileCheck) => checks.push(c);
  const sameCur = rows.filter((r) => r.currency === scope.currency);
  const liveSameCur = sameCur.filter((r) => !r.activity.deleted && live.has(r.activity.platformId));
  const inDates = (r: ReconcileRow) => (!scope.to || r.date <= scope.to) && (!scope.from || r.date >= scope.from);

  // 1. Records that disagree with their transaction.
  const drifted = rows.filter((r) => r.drift && !r.activity.deleted);
  if (drifted.length)
    add({
      id: 'drift',
      level: 'issue',
      title: `${drifted.length === 1 ? 'A record differs' : `${drifted.length} records differ`} from the transaction behind ${drifted.length === 1 ? 'it' : 'them'}`,
      detail: 'The transaction was changed in your history after it was linked or created. Balances follow the transaction, investment totals follow the record. Review each one: you can correct the record to match, which changes no balance.',
      rowIds: drifted.map((r) => r.id),
    });
  const goneTx = rows.filter((r) => r.tx?.deleted && !r.activity.deleted);
  if (goneTx.length)
    add({ id: 'tx-deleted', level: 'issue', title: `${goneTx.length} linked ${goneTx.length === 1 ? 'transaction was' : 'transactions were'} deleted`, detail: 'The records still count in investment totals, but the money no longer shows in your balances.', rowIds: goneTx.map((r) => r.id) });

  // 2. A single record equal to the difference.
  if (difference) {
    const abs = Math.abs(difference);
    const equal = liveSameCur.filter((r) => inDates(r) && (r.amount === abs || (r.activity.allocations ?? []).some((p) => p.amount === abs)) && !(difference > 0 && r.included));
    if (equal.length)
      add({
        id: 'equal',
        level: 'look',
        title: `${equal.length === 1 ? 'A record' : `${equal.length} records`} of exactly ${plain(abs)} ${scope.currency} ${difference > 0 ? 'not counted here' : 'counted here'}`,
        detail: difference > 0 ? 'The platform shows more than you recorded. If one of these belongs in this total (for example a stock purchase recorded under another type or platform), correcting it would close the gap.' : 'You recorded more than the platform shows. Check whether one of these is a duplicate or belongs elsewhere.',
        rowIds: equal.map((r) => r.id),
      });
  }

  // 2b. ...or on another platform, when one is chosen.
  if (difference && difference > 0 && scope.platformId) {
    const abs = difference;
    const elsewhere = data.investmentActivities.filter((a) => !a.deleted && live.has(a.platformId) && a.platformId !== scope.platformId && a.currency === scope.currency && (!scope.to || a.date <= scope.to) && (a.amount === abs || (a.allocations ?? []).some((p) => p.amount === abs)));
    if (elsewhere.length)
      add({
        id: 'equal-elsewhere',
        level: 'look',
        title: `${elsewhere.length === 1 ? 'A record' : `${elsewhere.length} records`} of exactly ${plain(abs)} ${scope.currency} on other platforms`,
        detail: `${elsewhere.map((a) => `${a.date} on ${platforms.get(a.platformId)?.name ?? 'a platform'}`).join('; ')}. If one was really on this platform, change its platform: amounts and balances stay the same.`,
        rowIds: [],
      });
  }

  // 3. Type differs from the asset's own type.
  const mismatch = liveSameCur.filter((r) => {
    const a = r.activity;
    if (!a.typeId || a.allocations?.length || !a.assetId) return false;
    const at = index.byId.get(a.assetId)?.typeId;
    return !!at && at !== a.typeId;
  });
  if (mismatch.length)
    add({
      id: 'type-mismatch',
      level: 'look',
      title: `${mismatch.length} ${mismatch.length === 1 ? 'record has' : 'records have'} a type that differs from the asset’s type`,
      detail: 'The record’s own type is what counts. For example an Apple purchase recorded as Crypto counts under Crypto. Edit the record if that isn’t right.',
      rowIds: mismatch.map((r) => r.id),
    });

  // 4. Records with no type, when comparing a single type.
  if (scope.typeId && scope.typeId !== NO_TYPE) {
    const untyped = liveSameCur.filter((r) => inDates(r) && ['invest', 'buy', 'contribution'].includes(r.activity.kind) && activityParts(r.activity, index).some((p) => !p.typeId));
    if (untyped.length)
      add({ id: 'untyped', level: 'look', title: `${untyped.length} ${untyped.length === 1 ? 'purchase has' : 'purchases have'} no type`, detail: `${plain(untyped.reduce((n, r) => n + r.amount, 0))} ${scope.currency} not counted under ${typeName(scope.typeId)}. Give ${untyped.length === 1 ? 'it' : 'them'} a type if they belong here.`, rowIds: untyped.map((r) => r.id) });
  }

  // 5. Possible duplicates: same platform, date, amount and kind.
  const seen = new Map<string, ReconcileRow[]>();
  for (const r of liveSameCur) {
    const k = `${r.activity.platformId}|${r.date}|${r.amount}|${r.activity.kind}`;
    seen.set(k, [...(seen.get(k) ?? []), r]);
  }
  const dups = [...seen.values()].filter((g) => g.length > 1).flat();
  if (dups.length)
    add({ id: 'duplicates', level: 'look', title: `${dups.length} records share a date, amount and platform`, detail: 'They may be two real purchases, or the same one recorded twice.', rowIds: dups.map((r) => r.id) });

  // 6. Deleted records and records after the reporting date.
  const deleted = sameCur.filter((r) => r.activity.deleted && inDates(r));
  if (deleted.length)
    add({ id: 'deleted', level: 'info', title: `${deleted.length} deleted ${deleted.length === 1 ? 'record' : 'records'} in this period`, detail: 'Not counted. Listed in case one was deleted by mistake.', rowIds: deleted.map((r) => r.id) });
  const later = liveSameCur.filter((r) => scope.to && r.date > scope.to);
  if (later.length) add({ id: 'later', level: 'info', title: `${later.length} ${later.length === 1 ? 'record is' : 'records are'} after the reporting date`, detail: 'Not counted. Change the reporting date to include them.', rowIds: later.map((r) => r.id) });

  // 7. Records on a similarly named platform.
  const chosen = scope.platformId ? platforms.get(scope.platformId) : null;
  if (chosen) {
    const key = plainName(chosen.name);
    const twins = data.investmentPlatforms.filter((p) => !p.deleted && p.id !== chosen.id && key.length >= 3 && (plainName(p.name).includes(key) || key.includes(plainName(p.name))));
    for (const t of twins) {
      const n = data.investmentActivities.filter((a) => !a.deleted && a.platformId === t.id).length;
      if (n)
        add({ id: `twin-${t.id}`, level: 'look', title: `${t.name} has ${n} ${n === 1 ? 'record' : 'records'}`, detail: `Its name is close to ${chosen.name}. If they are the same account, merge it from the platform menu so its records count here.`, rowIds: [] });
    }
  }

  // 8. Transactions that look like this platform's but aren't recorded as investments.
  let unlinked: LinkCandidate[] = [];
  if (chosen) {
    const key = plainName(chosen.name);
    const abs = difference ? Math.abs(difference) : null;
    unlinked = linkCandidates(data).filter(
      (c) => c.currency === scope.currency && (!scope.to || c.date <= scope.to) && (!scope.from || c.date >= scope.from) && ((key.length >= 3 && plainName(c.name).includes(key)) || (abs != null && c.amount === abs && !!c.reason)),
    );
    if (unlinked.length)
      add({ id: 'unlinked', level: 'look', title: `${unlinked.length} ${unlinked.length === 1 ? 'transaction looks' : 'transactions look'} like ${chosen.name} but ${unlinked.length === 1 ? 'isn’t' : 'aren’t'} recorded as investing`, detail: 'If one is a purchase, link it with Link existing transactions. Linking changes no balance.', rowIds: [] });
  }

  // 9. What makes the platform's figure a different measure.
  const sold = liveSameCur.filter((r) => r.activity.kind === 'sale' && inDates(r) && scoped.has(r.id));
  const out = liveSameCur.filter((r) => r.activity.kind === 'withdrawal' && inDates(r) && scoped.has(r.id));
  const divs = liveSameCur.filter((r) => r.activity.kind === 'dividend' && inDates(r) && scoped.has(r.id));
  if (divs.length)
    add({ id: 'dividends', level: 'info', title: `${plain(divs.reduce((n, r) => n + r.amount, 0))} ${scope.currency} in dividends recorded`, detail: 'If the platform reinvested them, its “invested” figure may include them. They are not in recorded purchases.', rowIds: divs.map((r) => r.id) });

  let comparability: Comparability;
  let comparabilityText: string;
  if (reported == null) {
    comparability = 'needs-figure';
    comparabilityText = 'Type the amount the platform shows to compare it with what you recorded.';
  } else if (metric === 'invested' && (sold.length || out.length)) {
    comparability = 'not-equivalent';
    comparabilityText = `You recorded ${sold.length ? 'sales' : ''}${sold.length && out.length ? ' and ' : ''}${out.length ? 'withdrawals' : ''}. Platforms usually report “invested” as the cost of what you still hold, which drops the cost of what was sold. Recorded purchases never drop, so the two won’t match even when every record is right. Finance Tracker can’t work out the cost of what you still hold without the cost of each sale.`;
  } else if (metric === 'invested') {
    comparability = 'likely';
    comparabilityText = 'No sales or withdrawals are recorded here, so recorded purchases should equal what the platform calls “invested”, as long as the platform doesn’t also count reinvested dividends, rewards, free stock or round-ups. Neither figure is market value.';
  } else {
    comparability = 'not-equivalent';
    comparabilityText = `${METRIC_LABELS[metric]} is a cash-flow measure. A platform’s “invested” figure is usually the cost of what you bought or hold, so compare it with Recorded purchases instead.`;
  }

  return { scope, metric, currency: scope.currency, recorded, reported, difference, included: rows.filter((r) => r.included).length, rows, checks, comparability, comparabilityText, unlinked, figures };
}

/** The reconciliation as CSV, for checking line by line elsewhere. */
export function reconcileCsv(r: ReconcileResult, labels: { platform: string; type: string }): string {
  const head = [
    ['# Investment reconciliation'],
    [`# Platform: ${labels.platform}; type: ${labels.type}; currency: ${r.currency}; reporting date: ${r.scope.to || 'today'}${r.scope.from ? `; from ${r.scope.from}` : ''}`],
    [`# Compared: ${METRIC_LABELS[r.metric]}. Recorded ${plain(r.recorded)}${r.reported != null ? `; platform reports ${plain(r.reported)}; difference ${plain(r.difference ?? 0)}` : ''}; ${r.included} records counted.`],
    ['# Recorded amounts only. Not market value, cost basis or performance.'],
    ['Date', 'Record ID', 'Platform', 'Type', 'Asset', 'Activity', 'Amount', 'Currency', 'Counted', 'Included', 'Reason not counted', 'Record', 'Linked transaction', 'Linked transaction ID', 'Linked transaction amount', 'Notes'],
  ];
  const body = r.rows.map((x) => [
    x.date,
    x.id,
    x.platform,
    x.type,
    x.asset,
    x.kind,
    plain(x.amount),
    x.currency,
    plain(x.counted),
    x.included ? 'yes' : 'no',
    x.reason ?? '',
    x.record,
    x.tx?.name ?? '',
    x.tx?.id ?? '',
    x.tx && !x.tx.deleted ? plain(x.tx.amount) : '',
    x.flags.join('; '),
  ]);
  return [...head, ...body].map((line) => line.map(csvCell).join(',')).join('\n');
}
