# Finance Tracker — data repair dry run

Generated 2026-12-21T19:24:06.816Z. Nothing has been changed.

- Duplicate groups: 11 (10 ready, 1 need a decision)
- Transactions whose category/source id would be rewritten: 2
- Orphaned references: 1 (0 reconnectable)
- Transactions to review: 2
- Unresolved items needing you: 2

## Duplicate groups

### Budget category: Dining Out / Coffee — NEEDS DECISION
Canonical id: `dine-2`
- archive `dine-1` "Dining Out/Coffee" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; $50.00
- **keep** `dine-2` "Dining Out / Coffee" — 1 expenses, 0 incomes, 0 transfers, 0 recurring; $75.00
  - recent: 2026-12 $8.50
- After merge: 2026-12 $8.50
- CONFLICT: USD budgets differ ($50.00 vs $75.00) — choose one before merging.

### Budget category: Groceries — ready
Canonical id: `category-6a5f9564483c49ab`
- **keep** `category-6a5f9564483c49ab` "Groceries" — 1 expenses, 0 incomes, 0 transfers, 0 recurring; $300.00
  - recent: 2026-12 ₹1,500.00
- archive `devB-groc` "groceries" — 1 expenses, 0 incomes, 0 transfers, 0 recurring; $300.00
  - recent: 2026-12 $64.20
- After merge: 2026-12 $64.20 · 2026-12 ₹1,500.00
- Budget after merge: $300.00

### Budget category: Health & Self Care — ready
Canonical id: `category-44c895864d6ca0a6`
- **keep** `category-44c895864d6ca0a6` "Health & Self Care" — 2 expenses, 0 incomes, 0 transfers, 0 recurring; $100.00
  - recent: 2026-12 $90.85
- archive `devB-health` "Health & Self Care" — 1 expenses, 0 incomes, 0 transfers, 0 recurring; $100.00
  - recent: 2026-12 $29.13
- After merge: 2026-12 $119.98
- Budget after merge: $100.00

### Income source: Credit Limit Increased — ready
Canonical id: `income-source-184089d35b74889e`
- **keep** `income-source-184089d35b74889e` "Credit Limit Increased" — 0 expenses, 1 incomes, 0 transfers, 0 recurring; credit_limit
- archive `devB-src-6` "Credit Limit Increased" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; credit_limit

### Income source: Credit Rewards — ready
Canonical id: `income-source-2b5f0c983800805b`
- **keep** `income-source-2b5f0c983800805b` "Credit Rewards" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; reward
- archive `devB-src-3` "Credit Rewards" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; reward

### Income source: Debt Repayment — ready
Canonical id: `income-source-f56ae0e19a32002e`
- **keep** `income-source-f56ae0e19a32002e` "Debt Repayment" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; reimbursement
- archive `devB-src-2` "Debt Repayment" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; reimbursement

### Income source: Dividend — ready
Canonical id: `income-source-89c8c2fa2bcc9059`
- **keep** `income-source-89c8c2fa2bcc9059` "Dividend" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; income
- archive `devB-src-5` "Dividend" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; income

### Income source: Money Transfer — ready
Canonical id: `devB-src-1`
- archive `income-source-cb864d6ec2b05425` "Money Transfer" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; transfer
- **keep** `devB-src-1` "Money Transfer" — 0 expenses, 1 incomes, 0 transfers, 0 recurring; transfer

### Income source: Return / Refund Credits — ready
Canonical id: `income-source-2f39beb8a3cf639b`
- **keep** `income-source-2f39beb8a3cf639b` "Return / Refund Credits" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; refund
- archive `devB-src-4` "Return / Refund Credits" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; refund

### Income source: Salary — ready
Canonical id: `devB-src-0`
- archive `income-source-5e3d73430293b718` "Salary" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; income
- **keep** `devB-src-0` "Salary" — 0 expenses, 1 incomes, 0 transfers, 0 recurring; income
  - recent: 2026-12 $4,000.00
- After merge: 2026-12 $4,000.00

### Income source: Splitwise — ready
Canonical id: `devB-src-7`
- archive `income-source-691e9c03d294f896` "Splitwise" — 0 expenses, 0 incomes, 0 transfers, 0 recurring; reimbursement
- **keep** `devB-src-7` "Splitwise" — 0 expenses, 1 incomes, 0 transfers, 0 recurring; reimbursement
  - recent: 2026-12 $30.00
- After merge: 2026-12 $30.00

## Orphaned references

- expenses "Vet" 2026-11-20 → deleted "Pets": UNRESOLVED — needs your review

## Transactions to review

### credit-limit-as-income 
- incomes "Limit increase" 2026-12-10 $2,000.00 · Card A
- Now: Income (source: Credit Limit Increased)
- Proposed: Credit limit change — not money, moves no balance
- Why: A higher limit is not money arriving. It is already excluded from income; confirming also stops it adding to this account’s balance. Check the card’s credit limit in its settings afterwards.
- Impact: income $0.00, spending $0.00, budget $0.00, balances Card A -$2,000.00
- Requires your approval: yes

### paired-entries 
- expenses "Card payment" 2026-12-15 $200.00 · Bank A Checking
- incomes "Card payment received" 2026-12-15 $200.00 · Card A
- Now: Expense from Bank A Checking + Transfer in into Card A
- Proposed: One credit card payment
- Why: Same amount left Bank A Checking and arrived in Card A the same day — one movement recorded twice, counted as both spending and money in.
- Impact: income $0.00, spending -$200.00, budget -$200.00, balances unchanged
- Requires your approval: yes

## Income sources that are no longer counted as income

- Money Transfer: treated as transfer (built-in default — change it per source if this is wrong); 1 row(s); $200.00
- Credit Limit Increased: treated as credit_limit (built-in default — change it per source if this is wrong); 1 row(s); $2,000.00
- Splitwise: treated as reimbursement (built-in default — change it per source if this is wrong); 1 row(s); $30.00

## Totals before → after repair (ready groups and reconnections only)

- USD: income $4,000.00 → $4,000.00; spending $482.68 → $482.68; net cash $3,830.00 → $3,830.00
- INR: income ₹0.00 → ₹0.00; spending ₹1,500.00 → ₹1,500.00; net cash -₹1,500.00 → -₹1,500.00

## Headline cards: old rules → corrected rules (last 6 months per currency)

- INR 2026-12: income ₹0.00 → ₹0.00; spending ₹1,500.00 → ₹1,500.00
- USD 2026-12: income $6,230.00 → $4,000.00; spending $392.68 → $362.68
- USD 2026-11: income $0.00 → $0.00; spending $120.00 → $120.00
