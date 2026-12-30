# Production-readiness audit, December 30, 2026

Branch `audit/stabilization`, pushed to `claude/finance-tracker-ui-features-u0io7a`.
Rollback point: `ecc2525` (current `main`, local tag `checkpoint/pre-audit`).
Not merged to `main` and not deployed.

All testing used fictional data: the demo database, fresh test profiles and generated files.
No real records, browser storage or Drive backups were read, reset or changed.

## What could not be checked here

- **Screenshots:** none came with the request, so nothing in this report is based on them.
- **Your own data** lives in your browser and your Drive, which this environment cannot reach. The
  figures you asked about are explained from the code and reproduced with fictional data, but not
  confirmed against your records:
  - Cash App $10
  - net contributions of $1,923.99
  - two Entertainment/Shopping slices
  - Debt paid = Cash in = $4,240.08
  - the report totals
- **The live site** (finance-trackerlite.netlify.app) is blocked from this environment. The new
  security headers were tested by applying the same policy in the test browser, not on Netlify.
- **Real Google Drive sign-in.** Sync logic is covered by the existing merge tests only.

## Baseline vs. final

| | Before | After |
| --- | --- | --- |
| Type check | clean | clean |
| Unit suites | 14 suites, 0 failures | 17 suites, 1,115 checks, 0 failures |
| Browser tests (desktop + phone) | 119 passed, 3 skipped | 134 passed, 4 skipped |
| `npm audit` | 1 critical, 3 high | 0 vulnerabilities |
| Build | OK (chunk size warning) | OK (same warning) |

Skips are intentional: two viewport-only checks, the WebGL check on phone, and the backup test on phone
(the data menu is in the desktop top bar).

## Defects found and fixed

| ID | Severity | Defect | Fix | Proof |
| --- | --- | --- | --- | --- |
| AUD-04 | Critical | A loan payment entered through **New transfer** with its interest/fee split lost the split when the transfer type was left on the suggested one. The loan showed $380 owed instead of $410, while the form preview said $410. | `store.ts` gates the split on the effective transfer type, not only an explicitly chosen one. | `scenario.test.mjs`, `e2e/scenario.spec.ts` |
| AUD-05 | High | Double-clicking **Save** in the transaction form created two transactions. | In-flight guard and disabled button in `AddModal`; same guard added to the investment type and recurring investment dialogs. | `e2e/transactions.spec.ts` |
| AUD-01 | High | A category merged into a copy that was itself merged later (a chain) showed as a second slice and was missing from budget usage. | `canonicalAliases` follows chains (cycle-safe). | `audit.test.mjs` |
| AUD-07 | High | CSV exports (ledger, loan statement, investment statement, reconciliation) wrote names and notes starting with `=`, `+`, `-`, `@` as live spreadsheet formulas. | One shared `csvCell` that neutralizes formulas and keeps numbers numeric. | `audit.test.mjs` |
| AUD-06 | Medium | Amount parsing stripped letters, so `1e9` saved as $19.00; negative amounts were accepted for expenses and income. | Malformed amounts are refused; negatives are refused, with a pointer to Refund. | `audit.test.mjs`, `e2e/transactions.spec.ts` |
| AUD-08 | Medium | Restoring a backup file did no row validation, so a malformed or newer-version file failed partway with a raw database error. A file without a settings id could not be restored. | `snapshotProblem` checks ids, cent amounts and dates before anything is written; clear messages; settings always get their id. | `e2e/audit.spec.ts` |
| AUD-09 | Medium | No Content Security Policy or security headers. | Headers in `netlify.toml`; the CSP ships **report-only** until Drive sign-in is checked on a deploy preview. The inline theme script moved to `public/boot.js`. | `e2e/security.spec.ts` (policy enforced in the test, an injected script is blocked, no violations in normal use or PDF export) |
| AUD-10 | Medium | Dependency advisories: dompurify via jspdf, es-toolkit via recharts, vite and source-map-js (dev). | Non-forced `npm audit fix` (lockfile only, no major upgrades). | `npm audit`: 0 |
| AUD-02 | Low | A deleted category's slice, or two live categories with the same name, looked identical in the breakdown. | Labeled "(archived)" and "(duplicate)". | `audit.test.mjs` |
| AUD-11 | Low | Animated totals could sit a cent or two short of the real amount for over a second while looking settled (e.g. $6,902.42 vs $6,902.43). | The count snaps to the exact amount once within 0.2%. | `e2e/audit.spec.ts` |
| AUD-12 | Low | Copy: the guide listed only 4 of 7 repeat options; the privacy and storage pages omitted loans and investment records; the data health report used an em dash. | Copy corrected. | Read against the code |

## Questions for you (not changed)

1. **Investment budget ($95.80 recorded vs. $0 used).** This is working as designed. The budget counts
   only investments logged in the app and paid from an account you track. Linked bank transactions
   keep their own category unless you choose "counts as investing". Past entries and money from
   untracked accounts have no effect on balances or budgets. I added an (i) note on the budget that
   shows how much was recorded and how much isn't counted. Should linked or untracked contributions
   count toward the Investment budget instead? That changes budget rules, so it needs your decision.
2. **Past loan payments affected by AUD-04.** Any loan payment entered through New transfer before
   this fix lost its interest split. It cannot be recovered automatically. Those payments appear in
   the loan's Payments tab without a confirmed principal; edit each one to re-enter the split.
   Nothing was changed in your data.
3. **Switching the CSP to enforced** once a deploy preview confirms Drive sign-in works under it.

## Explained, not confirmed against your data

- **Two Entertainment/Shopping slices:** there are three possible causes.
  - A merge chain. This is fixed.
  - Two live categories with the same name. These are now labeled "(duplicate)", and Data health merges them.
  - An archived category. This is now labeled "(archived)".
- **Debt paid = Cash in = $4,240.08:** the two figures come from separate fields
  (`debtPayment` and `cashIn`). The scenario test gives $240.00 and $1,000.00 for them, so equal
  values are a coincidence in your data, not shared wiring.
- **Cash App $10 / net contributions:** the reconcile sheet from the previous release shows which
  records each figure includes. A combined total alone does not prove it is resolved.

## Audit matrix

PASS means exercised by an automated test or a recorded run. NOT TESTED means not run in this environment.

| Area | Result | Evidence |
| --- | --- | --- |
| Independent scenario (section 33), engine and UI | PASS | `scenario.test.mjs` (59 checks), `e2e/scenario.spec.ts` desktop and phone |
| Credit cards (purchase, payment, refund, overpay, fees, interest, cash advance, limit change not income, credit balance kept) | PASS | `scenario.test.mjs` |
| Transfers keep total cash; card payments are not spending (300 random sequences) | PASS | `scenario.test.mjs` |
| Refunds are not income; spending is net of refunds | PASS | `scenario.test.mjs`, `pdfText.test.mjs` |
| Categories: idempotent setup, merges, chains | PASS | existing suites, `audit.test.mjs` |
| Budgets | PASS (policy question above) | `audit.test.mjs` |
| Transaction lifecycle and validation (edit, delete, reload, double save, negative, malformed) | PASS | `e2e/scenario.spec.ts`, `e2e/transactions.spec.ts` |
| Loans, history, simulator never writes | PASS | existing suites |
| Investments (deposit + buy counted once, recurring once per date, reconcile) | PASS | existing suites |
| Recurring entries (month-end, leap years, logged once after a double click and reload) | PASS | `recurrence.test.mjs`, `e2e/audit.spec.ts` |
| Upcoming ranges (7/15/30 days, this month) | PASS | `cashflow.test.mjs` |
| USD/INR kept apart, cross-currency transfers | PASS | `scenario.test.mjs`, loan history tests |
| Reports and PDF text (scenario figures, redacted, empty, 2,400 rows) | PASS | `pdfText.test.mjs` (pdftotext) |
| Backup and restore round trip, twice, bad files refused | PASS | `e2e/audit.spec.ts` |
| CSV formula injection | PASS | `audit.test.mjs` |
| Privacy mode on every page, sheet and search | PASS | `e2e/audit.spec.ts` |
| Demo isolation (database, storage keys, Drive off) | PASS | `e2e/demo.spec.ts` |
| CSP and security headers | PASS in test browser; NOT TESTED on Netlify | `e2e/security.spec.ts` |
| Accessibility (axe WCAG 2.1 AA: 4 pages × 3 themes, 18 forms and sheets, desktop and phone) | PASS | `e2e/quality.spec.ts` |
| Responsive (320 and 390 px), dock never covers the page end | PASS | `e2e/quality.spec.ts` |
| Performance at 10,440 transactions | PASS | dashboard 0.65 s, history 0.68 s, search 0.16 s, reports 0.94 s, longest task 225 ms (headless Chromium) |
| Save indicator honesty | PASS (code review: "Saved" only after a successful upload; form errors keep the form open) | inspected |
| Google Drive sign-in and live sync | NOT TESTED | no Google account here |
| Live production site | NOT TESTED | host blocked |
| Your own records | NOT TESTED | not accessible |

## Known limitations

- The 527 kB Orbit (three.js) and 455 kB PDF chunks are loaded lazily; the build warning remains.
- Privacy mode hides amounts on screen. It is not encryption, and browser storage is not encrypted.

## Release recommendation

**READY WITH DOCUMENTED LIMITATIONS.** Merge after you review this branch, decide question 1, and
re-enter the affected loan splits (question 2). After deploying, check Drive sign-in on a deploy
preview before enforcing the CSP. This does not mean the app is free of bugs.
