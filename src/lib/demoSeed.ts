import type {
  Account,
  AccountType,
  Category,
  CategoryKind,
  Cents,
  Expense,
  Income,
  IncomeCategory,
  IncomeTreatment,
  ISODate,
  RecurringEntry,
  SavingsGoal,
  Snapshot,
  Transfer,
  TransferKind,
} from '../types';
import { SCHEMA_VERSION } from '../types';

/**
 * The demo mode dataset: entirely fictional people, accounts, merchants and
 * amounts, covering the six months up to `today` (later dates are left for
 * the Upcoming view to show as scheduled). Deterministic for a given date,
 * so the demo looks the same on every visit and the tests can check it.
 *
 * Only ever written to the demo database (lib/mode.ts). Every id starts
 * with "demo-" so a demo row is recognizable anywhere it could turn up.
 */

const T = 1; // seeded rows: oldest possible timestamp
const pad = (n: number) => String(n).padStart(2, '0');
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** Small deterministic PRNG (mulberry32), so "random" amounts are stable. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const ACCOUNTS: Array<[key: string, name: string, type: AccountType, initial: number, color: string, extra?: Partial<Account>]> = [
  ['checking', 'Everyday Checking', 'checking', 4200, '#3B37C4'],
  ['savings', 'High-Yield Savings', 'savings', 12000, '#2F7A55'],
  ['card', 'Aurora Rewards Card', 'credit_card', 0, '#C0654B', { creditLimit: 800000, statementDay: 20, paymentDueDay: 15 }],
  ['travelcard', 'Atlas Travel Card', 'credit_card', 0, '#9B5FA8', { creditLimit: 500000, statementDay: 5, paymentDueDay: 1 }],
  ['loan', 'Car Loan', 'loan', -14500, '#4F6D8C'],
  ['brokerage', 'Index Brokerage', 'investment', 8500, '#4C8FB5'],
  ['nre', 'Mumbai NRE Savings', 'nre', 250000, '#B5734C', { currency: 'INR' }],
];

const CATEGORIES: Array<[key: string, name: string, budget: number, color: string, icon: string, kind?: CategoryKind, inrBudget?: number]> = [
  ['rent', 'Rent', 1750, '#3B37C4', 'home'],
  ['bills', 'Bills/Utilities', 260, '#6E63D8', 'receipt'],
  ['subs', 'Subscriptions', 60, '#8A63D8', 'repeat'],
  ['groceries', 'Groceries', 480, '#2F7A55', 'cart', undefined, 6000],
  ['transport', 'Transportation/Fuel', 180, '#4C8FB5', 'fuel'],
  ['dining', 'Dining Out/Coffee', 220, '#C0654B', 'coffee'],
  ['health', 'Health & Self Care', 120, '#B5734C', 'heart-pulse'],
  ['fun', 'Entertainment/Shopping', 200, '#9B5FA8', 'film'],
  ['family', 'Family Support', 0, '#D08C2C', 'users', undefined, 15000],
  ['travel', 'Travel Fund', 300, '#7FA8C4', 'plane', 'savings'],
  ['education', 'Education/Learning', 80, '#8A8F98', 'graduation-cap'],
];

const SOURCES: Array<[key: string, name: string, color: string, icon: string, treatment?: IncomeTreatment]> = [
  ['salary', 'Salary', '#2F7A55', 'briefcase'],
  ['freelance', 'Freelance', '#4C8FB5', 'laptop'],
  ['dividend', 'Dividend', '#4F6D8C', 'trending-up'],
  ['interest', 'Interest', '#7FA8C4', 'percent'],
  ['refunds', 'Return / Refund Credits', '#C0654B', 'undo'],
  ['rewards', 'Credit Rewards', '#9B5FA8', 'award'],
  ['split', 'Splitwise', '#D08C2C', 'users'],
];

const id = (table: string, key: string) => `demo-${table}-${key}`;

export function buildDemoSnapshot(today: ISODate): Snapshot {
  const [ty, tm, td] = today.split('-').map(Number);
  const accounts: Account[] = ACCOUNTS.map(([key, name, type, initial, color, extra], order) => ({
    id: id('acct', key),
    name,
    type,
    initialAmount: Math.round(initial * 100),
    currency: 'USD',
    creditLimit: null,
    statementDay: null,
    paymentDueDay: null,
    color,
    order,
    updatedAt: T,
    deleted: false,
    ...extra,
  }));
  const A = (key: string) => id('acct', key);
  const categories: Category[] = CATEGORIES.map(([key, name, budget, color, icon, kind, inr], order) => ({
    id: id('cat', key),
    name,
    budgets: { ...(budget ? { USD: budget * 100 } : {}), ...(inr ? { INR: inr * 100 } : {}) },
    icon,
    color,
    order,
    ...(kind ? { kind } : {}),
    updatedAt: T,
    deleted: false,
  }));
  const C = (key: string) => id('cat', key);
  const incomeCategories: IncomeCategory[] = SOURCES.map(([key, name, color, icon, treatment], order) => ({
    id: id('src', key),
    name,
    color,
    icon,
    order,
    ...(treatment ? { treatment } : {}),
    updatedAt: T,
    deleted: false,
  }));
  const S = (key: string) => id('src', key);

  const expenses: Expense[] = [];
  const incomes: Income[] = [];
  const transfers: Transfer[] = [];
  let n = 0;
  const due = (date: ISODate) => date <= today;
  const exp = (date: ISODate, name: string, amount: Cents, cat: string | null, acct: string, text = '', extra: Partial<Expense> = {}) => {
    if (!due(date)) return;
    expenses.push({ id: id('e', String(++n)), name, amount, date, categoryId: cat ? C(cat) : null, accountId: A(acct), text, updatedAt: T, deleted: false, ...extra });
  };
  const inc = (date: ISODate, name: string, amount: Cents, src: string, acct: string, extra: Partial<Income> = {}) => {
    if (!due(date)) return;
    incomes.push({ id: id('i', String(++n)), name, amount, date, sourceId: S(src), accountId: A(acct), updatedAt: T, deleted: false, ...extra });
  };
  const trf = (date: ISODate, name: string, amount: Cents, from: string, to: string, kind?: TransferKind, extra: Partial<Transfer> = {}) => {
    if (!due(date)) return;
    transfers.push({ id: id('t', String(++n)), name, amount, date, fromAccountId: A(from), toAccountId: A(to), ...(kind ? { kind } : {}), updatedAt: T, deleted: false, ...extra });
  };

  const months: Array<{ y: number; m: number; i: number }> = [];
  for (let i = 5; i >= 0; i--) {
    const d = new Date(Date.UTC(ty, tm - 1 - i, 1));
    months.push({ y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, i: 5 - i });
  }
  const day = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(Math.min(d, lastDay(y, m)))}`;
  const groceryStores = ['Green Basket Market', 'Fieldstone Grocers', 'Harbor Co-op', 'Maple Street Market'];
  const cafes = ['Copper Kettle Cafe', 'Northside Coffee', 'Little Lantern Bistro', 'Saffron Table', 'Blue Door Diner', 'Pho Corner'];

  let cardCarry = 0; // previous month's Aurora card purchases, paid next month
  for (const { y, m, i } of months) {
    const r = rng(1000 + y * 12 + m);
    const amt = (lo: number, hi: number) => Math.round((lo + r() * (hi - lo)) * 100);
    const D = (d: number) => day(y, m, d);
    let cardThisMonth = 0;
    const onCard = (date: ISODate, name: string, amount: Cents, cat: string, text = '') => {
      if (!due(date)) return;
      exp(date, name, amount, cat, 'card', text);
      cardThisMonth += amount;
    };

    // Income: two paychecks, an occasional freelance invoice, interest.
    inc(D(1), 'Paycheck', 310000, 'salary', 'checking', { recurringId: id('rec', 'pay1'), occurrence: D(1) });
    inc(D(15), 'Paycheck', 310000, 'salary', 'checking', { recurringId: id('rec', 'pay2'), occurrence: D(15) });
    if (i % 2 === 1) inc(D(22), 'Logo design invoice', amt(450, 900), 'freelance', 'checking');
    inc(D(28), 'Savings interest', amt(38, 46), 'interest', 'savings');
    if (m % 3 === 0) inc(D(25), 'Quarterly dividend', amt(120, 160), 'dividend', 'brokerage');

    // Fixed costs.
    exp(D(1), 'Rent', 175000, 'rent', 'checking', 'Lakeview Apartments', { recurringId: id('rec', 'rent'), occurrence: D(1) });
    exp(D(12), 'Internet', 6500, 'bills', 'checking', 'Lumen Fiber', { recurringId: id('rec', 'internet'), occurrence: D(12) });
    exp(D(9), 'Electric bill', amt(70, 135), 'bills', 'checking', 'City Power & Light');
    exp(D(18), 'Phone plan', 4500, 'bills', 'card');
    cardThisMonth += due(D(18)) ? 4500 : 0;
    onCard(D(18), 'Streaming bundle', 1549, 'subs');
    onCard(D(5), 'Gym membership', 4000, 'health', 'Peak Fitness');
    onCard(D(21), 'Music subscription', 1099, 'subs');

    // Groceries and dining, varying each month.
    for (let k = 0; k < 4; k++) onCard(D(3 + k * 7), 'Groceries', amt(62, 138), 'groceries', groceryStores[(k + i) % groceryStores.length]);
    const meals = i === 4 ? 9 : 5 + (i % 3);
    for (let k = 0; k < meals; k++) onCard(D(2 + k * 3), cafes[(k + i) % cafes.length], amt(9, i === 4 ? 68 : 46), 'dining');
    onCard(D(11), 'Fuel', amt(38, 58), 'transport', 'Riverside Gas');
    onCard(D(24), 'Fuel', amt(38, 58), 'transport', 'Riverside Gas');
    exp(D(16), 'Transit pass', 3500, 'transport', 'checking');
    if (i % 2 === 0) onCard(D(19), 'Bookstore', amt(18, 64), 'fun', 'Paper Lantern Books');
    if (i === 2) onCard(D(13), 'Wireless headphones', 14999, 'fun', 'Brightline Electronics');
    if (i === 3) {
      onCard(D(8), 'Pharmacy', 2875, 'health', 'Cornerstone Pharmacy');
      exp(D(14), 'Online course', 4900, 'education', 'travelcard');
    }
    if (i === 4) {
      // A weekend trip: travel card, then a hotel refund for a cancelled night.
      exp(D(6), 'Weekend flights', 32800, 'travel', 'travelcard', 'Skyline Air');
      exp(D(7), 'Lakeside Inn', 41200, 'travel', 'travelcard', '3 nights');
      inc(D(12), 'Lakeside Inn refund', 13700, 'refunds', 'travelcard', { categoryId: C('travel') });
      inc(D(20), 'Concert tickets split', 4500, 'split', 'checking', { categoryId: C('fun') });
      onCard(D(17), 'Concert tickets', 9000, 'fun', 'Echo Hall');
    }
    if (i === 5) {
      // This month: an uncategorized charge and a return, for the review.
      onCard(D(Math.min(td, 4)), 'Returned jacket', 8900, 'fun', 'Northwind Outfitters');
      inc(D(Math.min(td, 6)), 'Northwind Outfitters return', 8900, 'refunds', 'card', { categoryId: C('fun') });
      exp(D(Math.min(td, 3)), 'Hardware store', 2316, null, 'checking', 'Unsorted receipt');
    }
    if (i === 1) exp(D(26), 'Parking', 1800, null, 'checking');
    const cashback = amt(8, 16);
    inc(D(26), 'Card cashback', cashback, 'rewards', 'card', { categoryId: null });
    if (due(D(26))) cardThisMonth -= cashback;

    // Moving money around.
    trf(D(2), 'To savings', 60000, 'checking', 'savings', 'transfer', { recurringId: id('rec', 'save'), occurrence: D(2) });
    trf(D(20), 'Car loan payment', 38500, 'checking', 'loan', 'loan_repayment', { interest: amt(52, 61), recurringId: id('rec', 'loan'), occurrence: D(20) });
    if (cardCarry > 0) trf(D(15), 'Aurora card payment', cardCarry, 'checking', 'card', 'card_payment');
    if (i === 5 && due(D(1))) trf(D(1), 'Atlas card payment', 32800 + 41200 - 13700 + 4900, 'checking', 'travelcard', 'card_payment');
    if (i % 3 === 2) trf(D(27), 'Monthly investing', 25000, 'savings', 'brokerage', 'transfer');

    // INR: the NRE account earns interest and pays family support.
    inc(D(1), 'NRE interest', amt(1700, 2100), 'interest', 'nre');
    exp(D(5), 'Family support', 1500000, 'family', 'nre', 'Monthly transfer home');
    if (i % 2 === 0) exp(D(19), 'Groceries for parents', amt(2800, 4600), 'groceries', 'nre');

    cardCarry = cardThisMonth;
  }

  const rec = (key: string, name: string, type: RecurringEntry['type'], amount: Cents, accountId: string, categoryId: string | null, dayOfMonth: number, icon: string, color: string, order: number, extra: Partial<RecurringEntry> = {}): RecurringEntry => ({
    id: id('rec', key),
    name,
    type,
    amount,
    accountId: A(accountId),
    categoryId,
    dayOfMonth,
    icon,
    color,
    order,
    frequency: 'monthly',
    skipped: [],
    updatedAt: T,
    deleted: false,
    ...extra,
  });
  const recurringEntries: RecurringEntry[] = [
    rec('pay1', 'Paycheck', 'income', 310000, 'checking', S('salary'), 1, 'briefcase', '#2F7A55', 0),
    rec('pay2', 'Paycheck', 'income', 310000, 'checking', S('salary'), 15, 'briefcase', '#2F7A55', 1),
    rec('rent', 'Rent', 'expense', 175000, 'checking', C('rent'), 1, 'home', '#3B37C4', 2),
    rec('internet', 'Internet', 'expense', 6500, 'checking', C('bills'), 12, 'wifi', '#6E63D8', 3),
    rec('save', 'To savings', 'transfer', 60000, 'checking', null, 2, 'piggy-bank', '#2F7A55', 4, { toAccountId: A('savings'), transferKind: 'transfer' }),
    rec('loan', 'Car loan payment', 'transfer', 38500, 'checking', null, 20, 'car-front', '#4F6D8C', 5, { toAccountId: A('loan'), transferKind: 'loan_repayment' }),
    rec('insurance', 'Car insurance', 'expense', 114000, 'checking', C('transport'), 9, 'shield-check', '#4C8FB5', 6, {
      frequency: 'yearly',
      monthOfYear: ((tm % 12) + 1),
    }),
  ];

  const savingsGoals: SavingsGoal[] = [
    { id: id('goal', 'emergency'), name: 'Emergency fund', targetAmount: 2000000, savedAmount: 0, currency: 'USD', icon: 'shield-alert', color: '#2F7A55', order: 0, accountId: A('savings'), updatedAt: T, deleted: false },
    { id: id('goal', 'japan'), name: 'Kyoto trip', targetAmount: 450000, savedAmount: 182000, currency: 'USD', icon: 'plane', color: '#7FA8C4', order: 1, accountId: null, updatedAt: T, deleted: false },
    { id: id('goal', 'laptop'), name: 'New laptop', targetAmount: 220000, savedAmount: 220000, currency: 'USD', icon: 'laptop', color: '#8A63D8', order: 2, accountId: null, updatedAt: T, deleted: false },
  ];

  const sort = <R extends { date: string; id: string }>(rows: R[]) => rows.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: 0,
    accounts,
    categories,
    incomeCategories,
    expenses: sort(expenses),
    incomes: sort(incomes),
    transfers: sort(transfers),
    savingsGoals,
    recurringEntries,
    settings: { id: 'settings', currency: 'USD', locale: 'en-US', updatedAt: T },
  };
}
