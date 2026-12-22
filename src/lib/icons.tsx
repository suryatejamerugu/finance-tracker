import {
  ArrowLeftRight,
  Award,
  Banknote,
  Briefcase,
  Car,
  Coffee,
  CreditCard,
  Dumbbell,
  Film,
  Gift,
  Globe,
  GraduationCap,
  HandCoins,
  HeartHandshake,
  HeartPulse,
  Home,
  Landmark,
  Laptop,
  Percent,
  PiggyBank,
  Plane,
  Repeat,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  ShoppingCart,
  Smartphone,
  Tag,
  TrendingUp,
  Undo2,
  Users,
  Wallet,
  type LucideIcon,
  type LucideProps,
} from 'lucide-react';
import { forwardRef, useSyncExternalStore } from 'react';
import type { AccountType } from '../types';
import type * as Catalog from './iconCatalog';

/**
 * Account types are a bounded list — each gets exactly one fixed icon, since
 * "credit card" already tells you what icon to expect. Categories and income
 * categories are free-text instead, so those get an open picker (ICON_OPTIONS
 * below) and store the chosen icon as a string key rather than a component
 * reference, so swapping the icon library later doesn't need a migration.
 */
export const ACCOUNT_TYPES: Array<{ value: AccountType; label: string; icon: LucideIcon }> = [
  { value: 'checking', label: 'Checking', icon: Wallet },
  { value: 'savings', label: 'Savings', icon: PiggyBank },
  { value: 'credit_card', label: 'Credit Card', icon: CreditCard },
  { value: 'nro', label: 'NRO', icon: Landmark },
  { value: 'nre', label: 'NRE', icon: Globe },
  { value: 'loan', label: 'Loan', icon: HandCoins },
  { value: 'investment', label: 'Investment', icon: TrendingUp },
  { value: 'cash', label: 'Cash', icon: Banknote },
  { value: 'other', label: 'Other', icon: Wallet },
];

const ACCOUNT_TYPE_BY_VALUE = new Map(ACCOUNT_TYPES.map((t) => [t.value, t]));

/** The library key that matches each account type's built-in icon. */
export const ACCOUNT_TYPE_ICON_KEY: Record<AccountType, string> = {
  checking: 'wallet',
  savings: 'piggy-bank',
  credit_card: 'credit-card',
  nro: 'landmark',
  nre: 'globe',
  loan: 'hand-coins',
  investment: 'trending-up',
  cash: 'banknote',
  other: 'wallet',
};

/** An account's icon: the one the user picked, else its type's. */
export function accountIcon(account: { type: string; icon?: string }): LucideIcon {
  return account.icon ? iconFor(account.icon) : accountTypeMeta(account.type).icon;
}

export function accountTypeMeta(type: string): { value: AccountType; label: string; icon: LucideIcon } {
  return ACCOUNT_TYPE_BY_VALUE.get(type as AccountType) ?? ACCOUNT_TYPES[ACCOUNT_TYPES.length - 1];
}

/** The curated set categories and income categories pick from — covers common personal-finance concepts, plus a "tag" fallback for anything else. */
export const ICON_OPTIONS: Array<{ key: string; label: string; icon: LucideIcon }> = [
  { key: 'piggy-bank', label: 'Savings', icon: PiggyBank },
  { key: 'cart', label: 'Groceries', icon: ShoppingCart },
  { key: 'coffee', label: 'Dining', icon: Coffee },
  { key: 'receipt', label: 'Bills', icon: Receipt },
  { key: 'car', label: 'Transport', icon: Car },
  { key: 'heart-pulse', label: 'Health', icon: HeartPulse },
  { key: 'film', label: 'Entertainment', icon: Film },
  { key: 'shield-alert', label: 'Emergency', icon: ShieldAlert },
  { key: 'plane', label: 'Travel', icon: Plane },
  { key: 'trending-up', label: 'Investment', icon: TrendingUp },
  { key: 'graduation-cap', label: 'Education', icon: GraduationCap },
  { key: 'repeat', label: 'Subscriptions', icon: Repeat },
  { key: 'home', label: 'Home/Rent', icon: Home },
  { key: 'shield-check', label: 'Insurance', icon: ShieldCheck },
  { key: 'gift', label: 'Gifts', icon: Gift },
  { key: 'users', label: 'Family', icon: Users },
  { key: 'dumbbell', label: 'Fitness', icon: Dumbbell },
  { key: 'smartphone', label: 'Phone/Internet', icon: Smartphone },
  { key: 'heart-handshake', label: 'Charity', icon: HeartHandshake },
  { key: 'briefcase', label: 'Salary/Work', icon: Briefcase },
  { key: 'arrow-left-right', label: 'Transfer', icon: ArrowLeftRight },
  { key: 'credit-card', label: 'Credit', icon: CreditCard },
  { key: 'hand-coins', label: 'Debt', icon: HandCoins },
  { key: 'award', label: 'Rewards', icon: Award },
  { key: 'undo', label: 'Refund', icon: Undo2 },
  { key: 'percent', label: 'Interest', icon: Percent },
  { key: 'laptop', label: 'Freelance', icon: Laptop },
  { key: 'landmark', label: 'Bank/Tax', icon: Landmark },
  { key: 'tag', label: 'Other', icon: Tag },
];

const ICON_BY_KEY = new Map(ICON_OPTIONS.map((o) => [o.key, o.icon]));
const LABEL_BY_KEY = new Map(ICON_OPTIONS.map((o) => [o.key, o.label]));

/* ------------------------- The lazily loaded library ------------------------- */

let catalog: typeof Catalog | null = null;
let catalogPromise: Promise<typeof Catalog> | null = null;
const catalogListeners = new Set<() => void>();

/** Loads the full icon library (lib/iconCatalog.ts, its own chunk) once. */
export function loadIconCatalog(): Promise<typeof Catalog> {
  catalogPromise ??= import('./iconCatalog').then((m) => {
    catalog = m;
    catalogListeners.forEach((l) => l());
    return m;
  });
  return catalogPromise;
}

export function useIconCatalog(): typeof Catalog | null {
  return useSyncExternalStore(
    (l) => {
      catalogListeners.add(l);
      return () => catalogListeners.delete(l);
    },
    () => catalog,
  );
}

const lazyIcons = new Map<string, LucideIcon>();

/**
 * Any stored icon key as a component. The original core set renders
 * immediately; a key from the larger library renders an empty box of the
 * same size until that chunk arrives (it is fetched the first time such a
 * key is drawn). A key nobody recognizes, from an older or newer version,
 * falls back to the "Other" tag icon instead of failing.
 */
export function iconFor(key: string): LucideIcon {
  const core = ICON_BY_KEY.get(key);
  if (core) return core;
  if (catalog) return catalog.catalogIcon(key)?.icon ?? Tag;
  let lazy = lazyIcons.get(key);
  if (!lazy) {
    lazy = forwardRef<SVGSVGElement, LucideProps>(function LazyIcon(props, ref) {
      const mod = useIconCatalog();
      if (!mod) {
        void loadIconCatalog();
        const size = props.size ?? 24;
        return <svg ref={ref} width={size} height={size} className={props.className} aria-hidden="true" />;
      }
      const Icon = mod.catalogIcon(key)?.icon ?? Tag;
      return <Icon ref={ref} {...props} />;
    }) as LucideIcon;
    lazyIcons.set(key, lazy);
  }
  return lazy;
}

/** A readable name for a stored icon key (core labels are available right away). */
export function iconLabel(key: string): string {
  if (!ICON_BY_KEY.has(key) && !catalog) void loadIconCatalog();
  return LABEL_BY_KEY.get(key) ?? catalog?.catalogIcon(key)?.label ?? 'Icon';
}

/** A small tinted-circle badge — the "logo" look for an account type or category, using its own color rather than one fixed brand color. */
export function IconBadge({
  icon: Icon,
  color,
  size = 26,
}: {
  icon: LucideIcon;
  color: string;
  size?: number;
}) {
  return (
    <span
      className="inline-flex shrink-0 items-center justify-center rounded-md"
      style={{ width: size, height: size, background: `${color}26`, color }}
      aria-hidden="true"
    >
      <Icon size={Math.round(size * 0.56)} strokeWidth={2} />
    </span>
  );
}
