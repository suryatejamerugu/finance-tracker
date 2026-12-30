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
  InvestmentActivity,
  InvestmentAsset,
  InvestmentPlatform,
  ISODate,
  Loan,
  LoanEvent,
  RecurringEntry,
  SavingsGoal,
  Snapshot,
  Transfer,
  TransferKind,
} from '../types';
import { SCHEMA_VERSION } from '../types';
import { occurrenceActivityId, planLedger } from './investments';
import { investmentLinkId } from './accounting';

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
  ['k401', 'Acme 401(k)', 'investment', 18000, '#7C3AED', { icon: 'shield' }],
  ['nre', 'Mumbai NRE Savings', 'nre', 250000, '#B5734C', { currency: 'INR' }],
  ['student', 'Grad school loan', 'loan', -24850, '#6D5DF6', { icon: 'graduation-cap' }],
  ['edu', 'Pune MTech loan', 'loan', 0, '#3B82F6', { currency: 'INR', icon: 'book-open' }],
  ['mortgage', 'Lakeview condo mortgage', 'loan', -186400, '#0EA5A4', { icon: 'home' }],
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
  ['travel', 'Travel', 300, '#7FA8C4', 'plane'],
  ['education', 'Education/Learning', 80, '#8A8F98', 'graduation-cap'],
  ['loans', 'Loan payments', 1500, '#4F6D8C', 'hand-coins', 'debt', 16000],
  ['invest', 'Investment', 900, '#0E9F6E', 'trending-up', 'savings', 10000],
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
      onCard(D(Math.min(td, 4)), 'Winter jacket', 8900, 'fun', 'Northwind Outfitters');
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

  /* ---------------------------------- Loans --------------------------------- */
  // Three fictional loans, each with its own lender figures (interest is the
  // lender's monthly figure, balance × rate ÷ 12, rounded to the cent):
  //  - a fixed-rate USD student loan opened from a statement balance, with one
  //    older payment already inside that balance and a gift from a relative;
  //  - a floating-rate INR education loan tracked from its first disbursement
  //    (paid straight to the institute), with a rate cut and one payment sent
  //    from the US account in dollars;
  //  - a fixed-rate USD mortgage opened from a statement balance.
  const first = months[0];
  const opened = (k: number) => {
    const mm = months[k];
    return day(mm.y, mm.m, lastDay(mm.y, mm.m));
  };
  const studentOpen = opened(0);
  const mortgageOpen = opened(1);
  const eduStart = day(first.y, first.m, 3);
  const rateCut = day(months[3].y, months[3].m, 16);
  const owed = { student: 2485000, edu: 0, mortgage: 18640000 };
  const interestOf = (balance: Cents, rate: number) => Math.round((balance * rate) / 100 / 12);
  const loanPay = (date: ISODate, name: string, amount: Cents, from: string | null, to: 'student' | 'edu' | 'mortgage', interest: Cents, extra: Partial<Transfer> = {}) => {
    if (!due(date)) return;
    transfers.push({ id: id('t', String(++n)), name, amount, date, fromAccountId: from ? A(from) : null, toAccountId: A(to), kind: 'loan_repayment', interest, fees: 0, updatedAt: T, deleted: false, ...extra });
    owed[to] -= (extra.toAmount ?? amount) - interest;
  };
  // An older student loan payment, before tracking began: part of the opening balance, offered as a match.
  exp(day(first.y, first.m, 12), 'Brightpath student loan payment', 31245, null, 'checking', 'Autopay');
  // Past payments to try linking: an older autopay already linked, and a wire from the US for the INR loan, not linked yet.
  expenses.push({ id: id('e', 'bp-linked'), name: 'Brightpath autopay', amount: 31245, date: day(first.y, first.m, 2), categoryId: null, accountId: A('checking'), text: 'Autopay', updatedAt: T, deleted: false });
  transfers.push({ id: id('t', 'wire-edu'), name: 'Wire to India for MTech loan', amount: 61000, date: day(first.y, first.m, 26), fromAccountId: A('checking'), toAccountId: null, kind: 'transfer', note: 'Remittance', updatedAt: T, deleted: false });
  for (const { y, m, i } of months) {
    const D = (d: number) => day(y, m, d);
    if (i >= 1) {
      const date = D(12);
      loanPay(date, 'Grad school loan payment', 31245, 'checking', 'student', interestOf(owed.student, 5.5), { recurringId: id('rec', 'student'), occurrence: date, categoryId: C('loans') });
    }
    if (i === 4) loanPay(D(20), 'Grad school loan payment by Aunt Mira', 50000, null, 'student', 0, { funding: 'third_party', payer: 'Aunt Mira', payerTerms: 'gift', paymentType: 'extra', note: 'Birthday gift toward the loan' });
    if (i >= 2) {
      const date = D(1);
      loanPay(date, 'Condo mortgage payment', 114800, 'checking', 'mortgage', interestOf(owed.mortgage, 6.25), { recurringId: id('rec', 'mortgage'), occurrence: date, categoryId: C('loans') });
    }
    if (i === 0 && due(D(3))) {
      transfers.push({ id: id('t', String(++n)), name: 'Pune MTech loan disbursement to Pune Institute of Technology', amount: 60000000, date: D(3), fromAccountId: A('edu'), toAccountId: null, kind: 'loan_disbursement', recipient: 'Pune Institute of Technology', note: 'First semester fees', updatedAt: T, deleted: false });
      owed.edu += 60000000;
    }
    if (i === 3 && due(D(3))) {
      transfers.push({ id: id('t', String(++n)), name: 'Pune MTech loan disbursement to Pune Institute of Technology', amount: 25000000, date: D(3), fromAccountId: A('edu'), toAccountId: null, kind: 'loan_disbursement', recipient: 'Pune Institute of Technology', note: 'Second semester fees', updatedAt: T, deleted: false });
      owed.edu += 25000000;
    }
    if (i >= 1) {
      const date = D(7);
      loanPay(date, 'Pune MTech loan EMI', 1500000, 'nre', 'edu', interestOf(owed.edu, D(7) >= rateCut ? 12 : 12.4), { recurringId: id('rec', 'edu'), occurrence: date, categoryId: C('loans') });
    }
    if (i === 4) {
      // Sent from the US account: $250 including a $5 fee, ₹20,300 credited, all to principal.
      loanPay(D(23), 'Pune MTech loan prepayment from US', 25000, 'checking', 'edu', 0, { toAmount: 2030000, fxFee: 500, fxRate: 82.86, paymentType: 'extra', reference: 'WIRE-4471', categoryId: C('loans') });
    }
  }
  const addMonthsISO = (date: ISODate, months: number, dayOfMonth: number) => {
    const [y, m] = date.split('-').map(Number);
    const d = new Date(Date.UTC(y, m - 1 + months, 1));
    return day(d.getUTCFullYear(), d.getUTCMonth() + 1, dayOfMonth);
  };
  const ev = (key: string, loanId: string, date: ISODate, extra: Partial<LoanEvent>): LoanEvent => ({ id: id('lev', key), loanId, type: 'rate', date, note: '', updatedAt: T, deleted: false, ...extra });
  const loanBase = {
    approvedAmount: null,
    borrowedBefore: null,
    startDate: null,
    history: null,
    rateType: 'fixed' as const,
    fixedUntil: null,
    benchmark: '',
    spread: null,
    reviewDate: null,
    resetDate: null,
    convention: 'monthly' as const,
    termMonths: null,
    maturityDate: null,
    defaultAccountId: null,
    categoryId: C('loans'),
    status: 'repaying' as const,
    tracking: 'estimate' as const,
    accrued: null,
    notes: '',
    accountRef: '',
    reminderDays: 3,
    refinancedFrom: null,
    refinancedInto: null,
    dismissedMatches: [],
    updatedAt: T,
    deleted: false,
  };
  const addYears = (d: ISODate, n: number) => `${Number(d.slice(0, 4)) + n}${d.slice(4)}`;
  const loans: Loan[] = [
    {
      ...loanBase,
      id: id('loan', 'student'),
      accountId: A('student'),
      loanType: 'student',
      lender: 'Brightpath Loan Servicing',
      origin: 'existing',
      borrowedBefore: 3200000,
      startDate: addYears(studentOpen, -3),
      recurringId: id('rec', 'student'),
      defaultAccountId: A('checking'),
      maturityDate: addYears(studentOpen, 8),
      termMonths: 120,
      accountRef: '••••4821',
      order: 0,
    },
    {
      ...loanBase,
      id: id('loan', 'edu'),
      accountId: A('edu'),
      loanType: 'education',
      lender: 'Western Coast Bank',
      origin: 'new',
      approvedAmount: 120000000,
      startDate: eduStart,
      rateType: 'floating',
      benchmark: 'Repo rate',
      spread: 5.5,
      reviewDate: day(tm === 12 ? ty + 1 : ty, (tm % 12) + 1, 16),
      recurringId: id('rec', 'edu'),
      defaultAccountId: A('nre'),
      maturityDate: addYears(eduStart, 7),
      termMonths: 84,
      notes: 'Moratorium ended after the first semester; EMIs from the NRE account.',
      order: 1,
    },
    {
      ...loanBase,
      id: id('loan', 'mortgage'),
      accountId: A('mortgage'),
      loanType: 'mortgage',
      lender: 'Harborline Mortgage',
      origin: 'existing',
      borrowedBefore: 21000000,
      startDate: addYears(mortgageOpen, -4),
      fixedUntil: addYears(mortgageOpen, 1),
      recurringId: id('rec', 'mortgage'),
      defaultAccountId: A('checking'),
      maturityDate: addYears(mortgageOpen, 30),
      termMonths: 360,
      order: 2,
    },
  ];
  const loanEvents: LoanEvent[] = [
    ev('student-rate', id('loan', 'student'), studentOpen, { rate: 5.5, note: 'Starting rate' }),
    ev('edu-rate', id('loan', 'edu'), eduStart, { rate: 12.4, note: 'Starting rate' }),
    ev('edu-cut', id('loan', 'edu'), rateCut, { rate: 12, note: 'Lender reset after a repo rate cut' }),
    ev('mortgage-rate', id('loan', 'mortgage'), mortgageOpen, { rate: 6.25, note: 'Starting rate' }),
    // Historical student loan payments entered by hand from the servicer's history (fictional), already in the opening balance.
    ...[14, 13, 12].map((back, k) =>
      ev(`student-past-${k + 1}`, id('loan', 'student'), addMonthsISO(studentOpen, -back, 12), {
        type: 'payment',
        amount: 31245,
        principal: 19600 + k * 55,
        interest: 11645 - k * 55,
        fees: 0,
        reflected: 'opening',
        source: 'untracked',
        reference: `BP-${2400 + k}`,
        note: 'From the servicer’s payment history',
      }),
    ),
    ev('student-past-4', id('loan', 'student'), addMonthsISO(studentOpen, -11, 12), { type: 'payment', amount: 31245, principal: null, interest: null, fees: null, reflected: 'opening', source: 'untracked', note: 'Split not on the old statement' }),
    {
      id: `link_expenses_${id('e', 'bp-linked')}`,
      loanId: id('loan', 'student'),
      type: 'link',
      date: day(first.y, first.m, 2),
      amount: 31245,
      principal: 20210,
      interest: 11035,
      fees: 0,
      reflected: 'opening',
      txTable: 'expenses',
      txId: id('e', 'bp-linked'),
      allocated: 31245,
      note: '',
      updatedAt: T,
      deleted: false,
    },
  ];
  for (const a of accounts) {
    if (a.id === A('student')) a.openingDate = studentOpen;
    if (a.id === A('mortgage')) a.openingDate = mortgageOpen;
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
    rec('student', 'Grad school loan payment', 'transfer', 31245, 'checking', null, 12, 'graduation-cap', '#6D5DF6', 7, { toAccountId: A('student'), transferKind: 'loan_repayment', anchorDate: day(months[1].y, months[1].m, 12) }),
    rec('edu', 'Pune MTech loan EMI', 'transfer', 1500000, 'nre', null, 7, 'book-open', '#3B82F6', 8, { toAccountId: A('edu'), transferKind: 'loan_repayment', anchorDate: day(months[1].y, months[1].m, 7) }),
    rec('mortgage', 'Condo mortgage payment', 'transfer', 114800, 'checking', null, 1, 'home', '#0EA5A4', 9, { toAccountId: A('mortgage'), transferKind: 'loan_repayment', anchorDate: day(months[2].y, months[2].m, 1) }),
    rec('insurance', 'Car insurance', 'expense', 114000, 'checking', C('transport'), 9, 'shield-check', '#4C8FB5', 6, {
      frequency: 'yearly',
      monthOfYear: ((tm % 12) + 1),
    }),
  ];

  /* ------------------------------- Investments ------------------------------ */
  // Four fictional platforms, recorded cash only (no prices):
  //  - Index Brokerage (USD, tracked by the brokerage account): the existing
  //    "Monthly investing" transfers and quarterly dividends linked from
  //    history, a deposit then a purchase from that cash, and a pre-tracking
  //    record;
  //  - Comet Exchange (crypto, USD, no wallet account): monthly purchases from
  //    checking with a small fee, one withdrawal back to checking, and a
  //    historical purchase;
  //  - Kaveri Mutual Fund (INR): a monthly SIP from the NRE account;
  //  - Acme 401(k) (USD): payroll contributions (not tracked here) with an
  //    employer match, and a rollover recorded as history.
  const platform = (key: string, name: string, accountName: string, currency: string, platformType: InvestmentPlatform['platformType'], icon: string, color: string, accountId: string | null, order: number): InvestmentPlatform => ({
    id: id('iplat', key),
    name,
    accountName,
    currency,
    platformType,
    icon,
    color,
    notes: '',
    status: 'active',
    accountId,
    categoryId: null,
    order,
    updatedAt: T,
    deleted: false,
  });
  const investmentPlatforms: InvestmentPlatform[] = [
    platform('index', 'Index Brokerage', 'Individual', 'USD', 'brokerage', 'chart-candlestick', '#4C8FB5', A('brokerage'), 0),
    platform('comet', 'Comet Exchange', '', 'USD', 'crypto', 'bitcoin', '#F59E0B', null, 1),
    platform('kaveri', 'Kaveri Mutual Fund', 'SIP folio', 'INR', 'mutual_fund', 'chart-bar', '#10B981', null, 2),
    platform('k401', 'Acme 401(k)', 'Traditional', 'USD', 'retirement', 'shield', '#7C3AED', A('k401'), 3),
  ];
  const P = (key: string) => investmentPlatforms.find((x) => x.id === id('iplat', key))!;
  // Assets: names and tickers only, never prices. One record below keeps a
  // free-text name from before the asset list, and the 401(k) has none.
  const asset = (key: string, name: string, ticker: string, typeId: string): InvestmentAsset => ({ id: id('asset', key), name, ticker, typeId, notes: '', status: 'active', updatedAt: T, deleted: false });
  const investmentAssets: InvestmentAsset[] = [
    asset('vti', 'Vanguard Total Stock Market ETF', 'VTI', 'inv-etfs'),
    asset('aapl', 'Apple', 'AAPL', 'inv-stocks'),
    asset('nvda', 'NVIDIA', 'NVDA', 'inv-stocks'),
    asset('btc', 'Bitcoin', 'BTC', 'inv-crypto'),
    asset('eth', 'Ethereum', 'ETH', 'inv-crypto'),
    asset('flexi', 'Kaveri Flexi Cap Fund', '', 'inv-mutual-funds'),
  ];
  const AS = (key: string) => id('asset', key);
  recurringEntries.push(
    rec('sip', 'Kaveri SIP', 'transfer', 1000000, 'nre', null, 10, 'chart-bar', '#10B981', 10, { toAccountId: null, transferKind: 'transfer', anchorDate: day(first.y, first.m, 10), investment: { platformId: id('iplat', 'kaveri'), typeId: 'inv-mutual-funds', funding: 'tracked' } }),
    rec('k401', 'Acme 401(k) payroll', 'transfer', 50000, 'k401', null, 15, 'shield', '#7C3AED', 11, { accountId: null, toAccountId: A('k401'), transferKind: 'transfer', anchorDate: day(first.y, first.m, 15), investment: { platformId: id('iplat', 'k401'), typeId: 'inv-401k', funding: 'untracked' } }),
  );
  const investmentActivities: InvestmentActivity[] = [];
  const activity = (activityId: string, platformKey: string, a: Partial<InvestmentActivity> & Pick<InvestmentActivity, 'kind' | 'date' | 'amount'>, ledgerKey?: string) => {
    if (!due(a.date)) return;
    const pl = P(platformKey);
    const row: InvestmentActivity = { id: activityId, platformId: pl.id, typeId: null, currency: pl.currency, asset: '', note: '', updatedAt: T, deleted: false, ...a };
    if (ledgerKey) {
      const plan = planLedger({ ...row, asset: row.assetId ? (investmentAssets.find((x) => x.id === row.assetId)?.name ?? '') : row.asset }, pl, accounts, C('invest'));
      if (plan.transfer) {
        const txId = id('t', `inv-${ledgerKey}`);
        transfers.push({ ...plan.transfer, id: txId, updatedAt: T, deleted: false });
        row.txTable = 'transfers';
        row.txId = txId;
        row.managed = true;
      }
      if (plan.fee) {
        const feeId = id('e', `invfee-${ledgerKey}`);
        expenses.push({ ...plan.fee, id: feeId, updatedAt: T, deleted: false });
        row.feeTxId = feeId;
      }
    }
    investmentActivities.push(row);
  };
  const link = (table: 'transfers' | 'incomes', txId: string, platformKey: string, a: Partial<InvestmentActivity> & Pick<InvestmentActivity, 'kind' | 'date' | 'amount'>) =>
    activity(investmentLinkId(table, txId), platformKey, { txTable: table, txId, managed: false, batch: id('batch', 'history'), ...a });

  // History linked from existing transactions: nothing about them changes.
  for (const t of transfers.filter((x) => x.name === 'Monthly investing')) link('transfers', t.id, 'index', { kind: 'invest', date: t.date, amount: t.amount, typeId: 'inv-etfs', assetId: AS('vti'), funding: 'tracked', accountId: t.fromAccountId });
  for (const i of incomes.filter((x) => x.name === 'Quarterly dividend')) link('incomes', i.id, 'index', { kind: 'dividend', date: i.date, amount: i.amount, typeId: 'inv-etfs', assetId: AS('vti'), sourceId: i.sourceId, accountId: i.accountId });
  // Records from before tracking began: no balance changes.
  const back = (months_: number) => { const d = new Date(Date.UTC(first.y, first.m - 1 - months_, 6)); return day(d.getUTCFullYear(), d.getUTCMonth() + 1, 6); };
  activity(id('inv', 'index-past'), 'index', { kind: 'invest', date: back(20), amount: 850000, typeId: 'inv-index-funds', asset: 'Total market index', funding: 'untracked', historical: true, note: 'Opening investments, before tracking here' });
  activity(id('inv', 'comet-past'), 'comet', { kind: 'invest', date: back(10), amount: 100000, typeId: 'inv-crypto', assetId: AS('btc'), funding: 'untracked', historical: true, reference: 'CX-1187' });
  activity(id('inv', 'k401-rollover'), 'k401', { kind: 'invest', date: back(14), amount: 1800000, typeId: 'inv-401k', funding: 'untracked', historical: true, note: 'Rollover from a previous employer plan' });

  for (const { y, m, i } of months) {
    const D = (d: number) => day(y, m, d);
    // Crypto: $150 from checking each month after the first, with a $1.50 fee.
    if (i >= 1) activity(id('inv', `comet-${i}`), 'comet', { kind: 'invest', date: D(8), amount: 15000, fees: 150, typeId: 'inv-crypto', assetId: AS(i % 2 ? 'btc' : 'eth'), funding: 'tracked', accountId: A('checking') }, `comet-${i}`);
    // SIP: ₹10,000 from the NRE account, logged from the recurring entry.
    const sipDue = D(10);
    activity(occurrenceActivityId(id('rec', 'sip'), sipDue), 'kaveri', { kind: 'invest', date: sipDue, amount: 1000000, typeId: 'inv-mutual-funds', assetId: AS('flexi'), funding: 'tracked', accountId: A('nre'), recurringId: id('rec', 'sip'), occurrence: sipDue }, `sip-${i}`);
    // 401(k): $500 from payroll (not tracked here) and a $250 employer match.
    const k401Due = D(15);
    activity(occurrenceActivityId(id('rec', 'k401'), k401Due), 'k401', { kind: 'invest', date: k401Due, amount: 50000, typeId: 'inv-401k', funding: 'untracked', note: 'Payroll deduction', recurringId: id('rec', 'k401'), occurrence: k401Due }, `k401-${i}`);
    activity(id('inv', `match-${i}`), 'k401', { kind: 'contribution', date: k401Due, amount: 25000, typeId: 'inv-401k', funding: 'third_party', contributor: 'employer', payer: 'Acme Corp' }, `match-${i}`);
  }
  // A deposit then a purchase from that cash: $500 invested, not $1,000.
  const m3 = months[3];
  activity(id('inv', 'index-deposit'), 'index', { kind: 'deposit', date: day(m3.y, m3.m, 4), amount: 50000, funding: 'tracked', accountId: A('checking') }, 'index-deposit');
  // The purchase is split across three assets: $200 + $200 + $100 = the $500, counted once.
  activity(id('inv', 'index-buy'), 'index', { kind: 'buy', date: day(m3.y, m3.m, 5), amount: 50000, typeId: 'inv-stocks', allocations: [{ assetId: AS('aapl'), amount: 20000 }, { assetId: AS('nvda'), amount: 20000 }, { assetId: AS('btc'), amount: 10000 }] });
  // Some crypto taken back out to checking. Not income.
  const m4 = months[4];
  activity(id('inv', 'comet-out'), 'comet', { kind: 'withdrawal', date: day(m4.y, m4.m, 21), amount: 30000, typeId: 'inv-crypto', assetId: AS('btc'), accountId: A('checking') }, 'comet-out');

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
    loans,
    loanEvents,
    investmentPlatforms,
    investmentTypes: [],
    investmentActivities: investmentActivities.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    investmentAssets,
    settings: { id: 'settings', currency: 'USD', locale: 'en-US', updatedAt: T },
  };
}
