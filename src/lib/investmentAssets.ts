/**
 * Investment assets: the names (and optional tickers) of what you bought.
 * A label for grouping recorded purchases, never a price, valuation or
 * market data lookup.
 *
 * - Duplicates are caught by name after normalizing case and spacing
 *   ("apple", " Apple " and "APPLE" are one asset), and by ticker within a
 *   type. Different names are never merged automatically, however similar.
 * - An activity points at an asset by id, so renaming the asset renames it
 *   everywhere. Older activities that only have a free-text name keep it;
 *   it is grouped with an asset of exactly that name or ticker, else shown
 *   on its own. Activities with neither are "Asset not specified".
 * - A split investment stores its parts in `allocations`; the parts add up
 *   to the activity's amount and the activity is still counted once. Totals
 *   by asset add up the parts, never the activity and its parts.
 */
import type { Cents, InvestmentActivity, InvestmentActivityKind, InvestmentAsset, ISODate, ISOMonth } from '../types';
import { nameKey } from './names';

/** Activities that can name an asset. Deposits, moves and cash adjustments are platform cash, not an asset. */
export const ASSET_KINDS: ReadonlySet<InvestmentActivityKind> = new Set(['invest', 'buy', 'contribution', 'sale', 'withdrawal', 'dividend', 'fee']);
/** Purchases: what "recorded amount invested" in an asset adds up. Only these can be split. */
export const PURCHASE_KINDS: ReadonlySet<InvestmentActivityKind> = new Set(['invest', 'buy', 'contribution']);

export const NO_ASSET = 'Asset not specified';

export const tickerKey = (t: string) => t.replace(/\s+/g, '').toUpperCase();
/** The stored form of a ticker: no spaces, capitals, at most 15 characters. */
export const cleanTicker = (t: string) => tickerKey(t).slice(0, 15);

export function assetLabel(a: Pick<InvestmentAsset, 'name' | 'ticker'>): string {
  return a.ticker ? `${a.name} (${a.ticker})` : a.name;
}

/** A chosen asset, or a new one to create when the record is saved. */
export type AssetRef = { id: string } | { name: string; ticker?: string; typeId?: string | null };

export interface AssetDuplicate {
  asset: InvestmentAsset;
  by: 'name' | 'ticker';
}

/**
 * The existing asset a new or renamed one would duplicate, if any: the same
 * name ignoring case and spacing, or the same ticker unless both assets have
 * different types (a coin and a stock can share a symbol). Archived assets
 * count, so they are restored rather than recreated.
 */
export function duplicateAsset(assets: InvestmentAsset[], name: string, ticker: string, typeId: string | null, exceptId?: string): AssetDuplicate | null {
  const live = assets.filter((a) => !a.deleted && a.id !== exceptId);
  const k = nameKey(name);
  const byName = k ? live.find((a) => nameKey(a.name) === k) : undefined;
  if (byName) return { asset: byName, by: 'name' };
  const t = tickerKey(ticker);
  const sameType = (a: InvestmentAsset) => !a.typeId || !typeId || a.typeId === typeId;
  if (t) {
    const byTicker = live.find((a) => a.ticker && tickerKey(a.ticker) === t && sameType(a));
    return byTicker ? { asset: byTicker, by: 'ticker' } : null;
  }
  // A name typed as a ticker ("AAPL") is the asset with that ticker.
  const asTicker = tickerKey(name);
  const byNameAsTicker = asTicker && asTicker.length <= 6 ? live.find((a) => a.ticker && tickerKey(a.ticker) === asTicker && sameType(a)) : undefined;
  return byNameAsTicker ? { asset: byNameAsTicker, by: 'ticker' } : null;
}

/** Assets matching a search by name or ticker, best match first. Archived assets only when asked for. */
export function searchAssets(assets: InvestmentAsset[], query: string, includeArchived = false): InvestmentAsset[] {
  const live = assets.filter((a) => !a.deleted && (includeArchived || a.status !== 'archived'));
  const k = nameKey(query);
  const t = tickerKey(query);
  const byName = (a: InvestmentAsset, b: InvestmentAsset) => a.name.localeCompare(b.name);
  if (!k) return [...live].sort(byName);
  const score = (a: InvestmentAsset): number => {
    const n = nameKey(a.name);
    const at = a.ticker ? tickerKey(a.ticker) : '';
    if (at && at === t) return 0;
    if (n === k) return 1;
    if (at && at.startsWith(t)) return 2;
    if (n.startsWith(k)) return 3;
    if (n.split(/[\s/&+,-]+/).some((w) => w.startsWith(k))) return 4;
    if (n.includes(k)) return 5;
    if (at && at.includes(t)) return 6;
    return -1;
  };
  return live
    .map((a) => ({ a, s: score(a) }))
    .filter((x) => x.s >= 0)
    .sort((x, y) => x.s - y.s || byName(x.a, y.a))
    .map((x) => x.a);
}

/* ------------------------------- Asset parts ------------------------------ */

export interface AssetIndex {
  byId: Map<string, InvestmentAsset>;
  byName: Map<string, InvestmentAsset>;
  byTicker: Map<string, InvestmentAsset>;
}

export function assetIndex(assets: InvestmentAsset[] = []): AssetIndex {
  const live = assets.filter((a) => !a.deleted);
  return {
    byId: new Map(assets.map((a) => [a.id, a])),
    byName: new Map(live.map((a) => [nameKey(a.name), a])),
    byTicker: new Map(live.filter((a) => a.ticker).map((a) => [tickerKey(a.ticker), a])),
  };
}

/** The group key for a free-text asset name: an asset with exactly that name or ticker, else the text itself. */
function textKey(text: string, index: AssetIndex): string {
  const k = nameKey(text);
  if (!k) return '';
  const hit = index.byName.get(k) ?? index.byTicker.get(tickerKey(text));
  return hit ? hit.id : `text:${k}`;
}

export interface AssetPart {
  /** Asset id, "text:<name>" for a free-text name, or "" when no asset is specified. */
  key: string;
  amount: Cents;
  typeId: string | null;
}

/**
 * How an activity's amount divides between assets: its split parts, or the
 * whole amount for its one asset (or for "not specified"). The parts always
 * add up to the activity's amount, so nothing is counted twice.
 */
export function activityParts(a: Pick<InvestmentActivity, 'amount' | 'assetId' | 'allocations' | 'asset' | 'typeId'>, index: AssetIndex): AssetPart[] {
  if (a.allocations?.length) {
    const parts = a.allocations.map((p) => ({ key: p.assetId, amount: p.amount, typeId: index.byId.get(p.assetId)?.typeId ?? a.typeId ?? null }));
    // A split whose parts don't reach the amount (not possible through the app) keeps the rest as "not specified".
    const rest = a.amount - parts.reduce((n, p) => n + p.amount, 0);
    return rest > 0 ? [...parts, { key: '', amount: rest, typeId: a.typeId ?? null }] : parts;
  }
  if (a.assetId) return [{ key: a.assetId, amount: a.amount, typeId: a.typeId ?? index.byId.get(a.assetId)?.typeId ?? null }];
  const key = a.asset ? textKey(a.asset, index) : '';
  const typeId = a.typeId ?? (key && !key.startsWith('text:') ? (index.byId.get(key)?.typeId ?? null) : null);
  return [{ key, amount: a.amount, typeId }];
}

/** Display name for a part key. */
export function partLabel(key: string, index: AssetIndex, texts?: Map<string, string>): { name: string; ticker: string } {
  if (!key) return { name: NO_ASSET, ticker: '' };
  if (key.startsWith('text:')) return { name: texts?.get(key) ?? key.slice(5), ticker: '' };
  const a = index.byId.get(key);
  return a ? { name: a.deleted ? `${a.name} (removed)` : a.name, ticker: a.ticker } : { name: 'Removed asset', ticker: '' };
}

/** The label for an activity's asset column: one asset, a split summary, or empty. */
export function activityAssetLabel(a: InvestmentActivity, index: AssetIndex): string {
  if (a.allocations?.length) return a.allocations.map((p) => assetLabel(partLabel(p.assetId, index))).join(', ');
  if (a.assetId) return assetLabel(partLabel(a.assetId, index));
  const text = a.asset?.trim() ?? '';
  if (!text) return '';
  // Text from before the asset list that exactly matches an asset shows as that asset.
  const key = textKey(text, index);
  return key.startsWith('text:') ? text : assetLabel(partLabel(key, index));
}

/* -------------------------------- Summaries ------------------------------- */

export interface AssetSummary {
  key: string;
  assetId: string | null;
  name: string;
  ticker: string;
  typeId: string | null;
  archived: boolean;
  currency: string;
  /** Recorded purchases (direct investments, purchases from platform cash, contributions). Not market value. */
  invested: Cents;
  /** Number of purchase records. */
  count: number;
  /** Per platform, same currency. */
  platforms: Array<{ platformId: string; amount: Cents; count: number }>;
  first: ISODate | null;
  last: ISODate | null;
  /** Recorded withdrawals and sale proceeds naming this asset. */
  withdrawn: Cents;
  sales: Cents;
  dividends: Cents;
  fees: Cents;
}

/**
 * Recorded amounts per asset and currency (never combined across
 * currencies). The same asset bought on two platforms is one row with a
 * per-platform breakdown. Purchases add up the split parts.
 */
export function assetSummaries(acts: InvestmentActivity[], assets: InvestmentAsset[] | undefined): AssetSummary[] {
  const index = assetIndex(assets);
  const texts = new Map<string, string>();
  const out = new Map<string, AssetSummary & { byPlatform: Map<string, { amount: Cents; count: number }> }>();
  const touch = (key: string, currency: string, typeId: string | null) => {
    const k = `${key}|${currency}`;
    let s = out.get(k);
    if (!s) {
      const label = partLabel(key, index, texts);
      const asset = key && !key.startsWith('text:') ? index.byId.get(key) : undefined;
      s = { key, assetId: asset?.id ?? null, name: label.name, ticker: label.ticker, typeId: asset?.typeId ?? typeId, archived: asset?.status === 'archived', currency, invested: 0, count: 0, platforms: [], first: null, last: null, withdrawn: 0, sales: 0, dividends: 0, fees: 0, byPlatform: new Map() };
      out.set(k, s);
    }
    if (!s.typeId && typeId) s.typeId = typeId;
    return s;
  };
  for (const a of acts) {
    if (!ASSET_KINDS.has(a.kind)) continue;
    if (!a.assetId && !a.allocations?.length && a.asset) texts.set(textKey(a.asset, index), a.asset.trim());
    for (const part of activityParts(a, index)) {
      const s = touch(part.key, a.currency, part.typeId);
      if (PURCHASE_KINDS.has(a.kind)) {
        s.invested += part.amount;
        s.count++;
        const p = s.byPlatform.get(a.platformId) ?? { amount: 0, count: 0 };
        p.amount += part.amount;
        p.count++;
        s.byPlatform.set(a.platformId, p);
        if (!s.first || a.date < s.first) s.first = a.date;
        if (!s.last || a.date > s.last) s.last = a.date;
      } else if (a.kind === 'withdrawal') s.withdrawn += part.amount;
      else if (a.kind === 'sale') s.sales += part.amount;
      else if (a.kind === 'dividend') s.dividends += part.amount;
      else if (a.kind === 'fee') s.fees += part.amount;
    }
  }
  return [...out.values()]
    .map(({ byPlatform, ...s }) => ({ ...s, platforms: [...byPlatform.entries()].map(([platformId, v]) => ({ platformId, ...v })).sort((x, y) => y.amount - x.amount) }))
    .sort((x, y) => Number(!x.key) - Number(!y.key) || x.currency.localeCompare(y.currency) || y.invested - x.invested || x.name.localeCompare(y.name));
}

/** The part of an activity that belongs to one asset key, or null when it has none. */
export function partFor(a: InvestmentActivity, key: string, index: AssetIndex): Cents | null {
  if (!ASSET_KINDS.has(a.kind)) return null;
  const parts = activityParts(a, index).filter((p) => p.key === key);
  return parts.length ? parts.reduce((n, p) => n + p.amount, 0) : null;
}

/** How many different assets have recorded activity (not counting "not specified"). */
export function distinctAssetCount(acts: InvestmentActivity[], assets: InvestmentAsset[] | undefined): number {
  const index = assetIndex(assets);
  const keys = new Set<string>();
  for (const a of acts) if (ASSET_KINDS.has(a.kind)) for (const p of activityParts(a, index)) if (p.key) keys.add(p.key);
  return keys.size;
}

/** Recorded purchases of one asset per month, in one currency. */
export function assetMonthly(acts: InvestmentActivity[], key: string, currency: string, months: ISOMonth[], assets: InvestmentAsset[] | undefined): Array<{ month: ISOMonth; amount: Cents; cumulative: Cents }> {
  const index = assetIndex(assets);
  const per = new Map<ISOMonth, Cents>();
  for (const a of acts) {
    if (a.currency !== currency || !PURCHASE_KINDS.has(a.kind)) continue;
    const part = partFor(a, key, index);
    if (part) per.set(a.date.slice(0, 7), (per.get(a.date.slice(0, 7)) ?? 0) + part);
  }
  const start = months[0];
  let cumulative = [...per.entries()].filter(([m]) => m < start).reduce((n, [, v]) => n + v, 0);
  return months.map((month) => {
    const amount = per.get(month) ?? 0;
    cumulative += amount;
    return { month, amount, cumulative };
  });
}

/** Problem with a split, or null: at least two parts, each above zero, each a different asset, adding up to the amount exactly. */
export function splitProblem(total: Cents, parts: Array<{ key: string; amount: Cents | null }>): string | null {
  if (parts.length < 2) return 'A split needs at least two assets.';
  if (parts.some((p) => !p.key)) return 'Choose an asset for each part.';
  if (parts.some((p) => !(p.amount && p.amount > 0))) return 'Each part needs an amount above zero.';
  if (new Set(parts.map((p) => p.key)).size !== parts.length) return 'Each asset can appear only once in a split.';
  const sum = parts.reduce((n, p) => n + (p.amount ?? 0), 0);
  if (sum !== total) return sum < total ? 'The parts add up to less than the amount.' : 'The parts add up to more than the amount.';
  return null;
}
