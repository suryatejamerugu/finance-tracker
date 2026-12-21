# Data integrity, categories and accounting — engineering notes

Branch `feature/data-integrity-accounting`, checkpoint tag `checkpoint/pre-data-integrity` (= main at `df30af1`).
No row migration: every new field is optional, so the app reads old data unchanged and old builds ignore the new fields.

## 1. Root cause of duplicate categories and income sources

1. **Random ids for seeded defaults.** On a device's first start (before its first sync), and in the Dexie v3 upgrade
   that created the eight default income sources, every default row got a fresh random `uid()`. Sync merges rows by id
   (last write wins), so two devices produced two "Health & Self Care" rows (each with the seed budget of $100) and two of
   each default income source: Salary, Debt Repayment, Dividend, Credit Rewards, Return / Refund Credits, Money Transfer,
   Splitwise and Credit Limit Increased. Each device then logged expenses against its own copy, which split the spending
   ($90.85 on one card, $29.13 on the other).
2. **Restore and Notion import were not authoritative.** `replaceWithSnapshot` cleared local tables, but Drive still held
   the old rows with newer timestamps. The next sync merged them back, which brought back old seeded rows next to the
   restored ones (and could bring back old transactions too).
3. **The Notion import script used `randomUUID()` per run**, so importing the same export twice created new ids.
4. **Deleting one copy by hand orphaned its transactions.** Those expenses still counted in the totals but appeared in no
   category card.

## 2. Prevention

* `src/lib/names.ts`: `nameKey()` normalises names (NFKC, quote/dash/space variants, collapsed whitespace, trimmed,
  case-folded, spacing around `/ & + , -` ignored). `stableId(table, name)` derives a deterministic id from that key.
  "and" ≠ "&" and "Dining" ≠ "Dining Out" — similar names are never merged.
* Seeds and the v3 upgrade use stable ids and `SEED_TIMESTAMP = 1`, so any real edit or deletion wins every merge. A
  deleted default is never brought back by initialisation or sync.
* `store.addCategory` / `addIncomeCategory` / renames check for an equivalent name inside a transaction and throw
  `DuplicateNameError`; the UI shows the reason. Budgets stay per currency.
* Sync (`merge.ts → retireSeededCopies`) archives an untouched seeded copy that duplicates a real row. Real duplicates
  are merged only through the reviewed repair.
* Restore is now authoritative: restored rows get a fresh timestamp, and local rows missing from the file are kept as
  soft-deleted tombstones, so sync can't bring them back.
* The Notion import uses the same stable ids for names and deterministic transaction ids, so a re-import adds nothing.
* Archived duplicates carry `mergedInto`. All reads resolve aliases, so a transaction from a device that hasn't synced
  yet still lands in the surviving category.

## 3. Migration and rollback (Data health)

*Your data → Check data health* runs `integrity.buildRepairPlan` read-only and shows:

* duplicate groups, the canonical row and the counts affected;
* budget reconciliation: identical budgets are kept once ($100 + $100 → $100), and differing budgets block the group
  until you choose one;
* orphaned references (reconnected only when a live row has an equivalent name);
* transactions to review;
* totals before and after.

Every item can be declined. *Download report* gives the same Markdown that `npm run integrity:report -- backup.json`
prints offline.

Apply = `repair.applyRepair`, in this order:

1. A full snapshot is saved to the local `repairBackups` table.
2. The plan is rebuilt from current data.
3. Only the changed rows are written, in one transaction.

Only id fields of transactions change. Duplicates are archived (`deleted + mergedInto`), never removed. *Undo* rewrites
every backed-up row with a fresh timestamp, so the undo also wins on other devices, and archives rows the repair created.
Each backup can also be downloaded as a normal restorable backup file. Running the repair a second time changes nothing
(tested).

## 4. Classification rules (`src/lib/accounting.ts`)

| Record | Income | Spending | Budget | Balances |
|---|---|---|---|---|
| Expense on bank/cash | — | +amount | category | bank −amount |
| Expense on card | — | +amount | category | owed +amount, available −amount |
| Expense kind interest / fee | — | +amount | category | as above |
| Expense kind adjustment | — | — | — | account −amount |
| Income treated as *income* (Salary, Dividend…) | +amount | — | — | account +amount |
| Refund / reimbursement / reward | — | −amount (month received) | linked purchase's or chosen category | account +amount |
| Transfer from outside / loan proceeds / adjustment | — | — | — | account +amount |
| Credit-limit change (reviewed) | — | — | — | none |
| Transfer bank→bank (internal) | — | — | — | from −, to + |
| Card payment (bank→card) | — | — | — (optional) | bank −, owed − |
| Loan repayment, split | — | interest + fees | optional category (full payment) | bank −amount, loan −principal |
| Loan repayment, no split | — | — | optional | bank −amount, loan −amount ("unspecified") |
| Loan disbursement (loan→bank) | — | — | — | loan owed +, bank + |
| Cash advance / card credit refund (card→bank) | — | — | — | card −, bank + (must be chosen) |
| Reversed transfer | — | — | — | none (kept in history) |

Default treatments of the built-in sources: Salary and Dividend → income; Credit Rewards → reward; Return / Refund Credits
→ refund; Splitwise and Debt Repayment → reimbursement; Money Transfer → transfer; Credit Limit Increased → credit limit.
Unknown sources → income. Each can be overridden per source and per entry.

Existing credit-limit "incomes" are already left out of income, but keep their old balance effect until you confirm them
in Data health, so no historical balance changes silently. Overpaid cards keep their credit (not clamped).

**Definitions.**

* *Income*: earned money only.
* *Spending*: purchases, charges, interest and fees, minus refunds, reimbursements and rewards received that month
  (cross-month policy: a refund lowers spending in the month it arrives).
* *Income − spending*: the hero number.
* *Cash in / out / net cash*: movements on bank and cash accounts.
* *Debt paid*: card payments plus loan principal.
* *Saved*: transfers into savings, investment or NRE accounts, plus savings-type categories.
* *Budget remaining*: budgeted categories only.

## 5. Before → after examples (all in tests/accounting.test.mjs)

* **$100 Chase purchase, then $100 BofA payment.** Spending 100, then still 100. Bank 0, then −100. Owed 100, then 0.
  Income is 0 throughout. The payment shows as "Card payment".
* **Dec $500 card purchase, Jan payment.** Dec: spending 500, cash out 0. Jan: spending 0, cash out 500, debt paid 500.
* **Amazon $200, refund $50.** Spending 150 and Shopping category 150. Income unchanged.
* **Loan $700 = $550 principal + $150 interest.** Bank −700, loan −550, spending 150, budget 700 when a category is set.
* **Credit limit $5,000 → $7,000.** Only the limit and available credit change.
* **Duplicate Health & Self Care.** Before: $90.85 and $29.13 on two cards, each with a $100 budget. After: one card at
  $119.98 against $100. All-time totals are unchanged.

## 6. Unresolved items that need the owner

* The production dry run must be run in the app (or on a downloaded backup with `npm run integrity:report`). The data only
  exists in the owner's browser and Drive.
* Orphans without an equivalent live name, and "review only" findings (a card-payment-like name with no matching
  income, positive opening balances on card or loan accounts), are listed and never changed automatically.
* Paired bank/card entries are proposed only when exactly one candidate matches (same amount and currency, ≤3 days apart,
  different accounts, the income going into a card or marked as a transfer).
