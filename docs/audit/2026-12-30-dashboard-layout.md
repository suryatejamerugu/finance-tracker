# Dashboard layout and customization

Branch: `dashboard/layout`, pushed to `claude/finance-tracker-ui-features-u0io7a`.
Rollback checkpoint: tag `checkpoint/pre-dashboard` (commit b3ac668, the current `main`).
Not merged into `main` and not deployed.

All development and testing used the built-in demo (fictional data in its own
`ledgerlight-demo` database). No real records were read or changed.

## What changed

### Layout, defined in one place

`src/lib/dashboardLayout.ts` holds the section list, sizes, presets and the
packing rules. Every function there is pure and unit-tested.

| Section | Id | Size |
| --- | --- | --- |
| Financial overview (hero, Income, Spending, Budget remaining) | `overview` | full, always shown |
| Recent activity | `activity` | main (wide) |
| Upcoming payments | `bills` | side |
| Financial Orbit | `orbit` | main |
| Spending breakdown | `breakdown` | side |
| Monthly budgets | `budget` | full |
| Wallet | `wallet` | main |
| Investments | `investments` | side |
| Loans and repayments | `loans` | side |
| Savings goals | `goals` | side |

Default order: overview, then Recent activity beside Upcoming payments, then
Orbit beside the Spending breakdown, then Budgets, then Wallet beside a stack
of Investments, Loans and Savings goals.

Packing rules (`packRows`):

- A full section is its own row.
- A main section takes the wide left column (7 of 12), with the side sections
  that follow it stacked on the right (5 of 12).
- A main section with nothing beside it takes the full width.
- Side sections with no main section spread across the row (up to 3 columns).
- A row's side stack is either all before or all after its main section. On
  phones and narrow tablets everything is one column in DOM order, so the
  reading order is always your order. This is unit-tested for every preset and
  for an arbitrary order.

Cards size to their own content. Heights are not forced to match.

### Customize dashboard

To open it, use the sliders button next to the month (every screen size) or
search for "Customize dashboard".

- **Presets:** Balanced (default), Daily Finance, Debt Focus, Wealth Building,
  and Minimal (hides the Orbit and the breakdown). A preset you changed shows
  "(changed)".
- **Preview:** a schematic of the desktop arrangement, which updates as you
  edit.
- **Sections:**
  - Drag by the handle with a mouse or touch.
  - With a keyboard, press Space to lift, use the arrow keys to move, and press
    Space to drop. Screen-reader announcements come from the existing dnd
    setup.
  - Each row also has move up and move down buttons; focus stays on the button
    after a move.
  - Each row has hide/show and collapse/expand toggles.
  - The overview is always shown.
- **Saving:** Save layout, Cancel (discards the draft) and Restore default.
- **Collapsed sections** render only a title bar with Expand; their contents are
  not mounted.
- **Hidden sections** are not rendered at all. Hiding the Orbit unmounts it, and
  its existing `dispose()` frees the WebGL context.

The dock, search menu and other cards can still open a hidden or collapsed
section. It is shown for this visit with a note: "Keep it on the dashboard" or
"Hide again". This also covers commands that open a loan, an investment, a
goal form or reconciliation inside a hidden section.

### Persistence

The layout and wallet preferences are two optional fields on the existing
settings row: `settings.dashboard` and `settings.wallet`, typed in `types.ts`.
That means:

- It survives reloads, updates and navigation, and switching theme or currency
  (these use separate keys).
- It is included in backup files and Drive sync, since both already carry the
  settings row. Merge keeps the newer settings row, as before.
- It is kept separate in demo mode, which uses its own database.
- Older data with no such fields, and damaged values, get safe defaults through
  `normalizeLayout` and `normalizeWalletPrefs`:
  - unknown ids are dropped and duplicates removed;
  - a missing section is inserted next to its preset neighbor;
  - an unknown preset falls back to Balanced.
- The earlier `ft.walletView` local preference is still read as the starting
  value and is still written.

Writes go through `src/lib/presentation.ts`. That file only reads and writes
the settings row and touches no other table. Restore default resets the layout
fields only.

No new storage, library, dependency or deployment setting was added.

### Cards

- **Upcoming payments** (renamed from "Upcoming"):
  - Overdue, then due today, then the rest by date, under group headings, with
    a count of overdue and due-today items.
  - Shows 6 rows plus every overdue or due-today row, then "Show all".
  - The inner scroll box is gone.
  - Selecting a name opens the loan or investment behind that schedule, or the
    entry itself.
  - Logging is unchanged: nothing posts until you select Log.
  - The 7, 15 and 30 day views, due-date sorting and custom order are
    unchanged.
- **Recent activity:**
  - 8 rows instead of 14, and no inner scroll box.
  - Filters and classifications are unchanged.
  - A row's details now include Open account, All in <category> (Full history
    filtered by it), Open loan and Open investment where they apply, plus the
    full description when the name is long.
- **Wallet:**
  - Shows a preview of 5 accounts (4 on phones): pinned accounts first, then
    your order, leaving out accounts hidden from the preview.
  - "Show all N accounts" lists every account, with optional grouping by type:
    Checking, Savings (incl. NRE and NRO), Credit cards, Cash, Investment,
    Loans, Other.
  - Pin, unpin and hide-from-preview buttons are in each card's details and in
    the list view.
  - Drag reordering is in the list view when it is expanded and not grouped.
  - Hiding from the preview never archives an account or changes a total. The
    Net figures are computed from every account, as before. An E2E test checks
    this.
- **Investments:** only the "View all" link now says how many platforms there
  are. The card already showed net contributions, period contributions,
  platform and asset counts, top platforms, the type breakdown, and "not market
  value".
- **Loans:** unchanged. The card already met the brief: active count, owed by
  currency, overdue first, progress, next date and amount, Log payment, View
  all.
- **Savings goals:**
  - Compact one-line empty state with "Create a goal".
  - Shows the first 3 goals, then "View all N goals".
  - Each goal now shows the amount left to go.
- **Financial Orbit:** the canvas is slightly shorter (260 px instead of
  300 px on desktop).

### Dock and search menu

- The dock's order now matches the default layout. Its icons and style are
  unchanged.
- Labels are now "Recent activity", "Upcoming payments" and "Savings goals",
  in tooltips and accessible names.
- In-page sections use `aria-current="location"` and pages use `"page"`.
- The phone's More sheet lists Upcoming payments first.
- The search menu gains Financial Orbit, Spending breakdown and Customize
  dashboard.

### Reports

Order: filters, summary, income vs spending, spending by category and income
by source, investment contributions, loan repayments, then a new **Savings**
section.

The Savings section shows:

- Money moved to savings in the period, using the same rule as the dashboard's
  "To savings" figure.
- Each goal's progress, using the same `goalAllocations` as the dashboard.

The exact dates covered now show under the title, for example
"Jan 2026 to Dec 2026". Sections with nothing recorded in the period are left
out, as the investment and loan sections already were.

### Guide

The Guide is reorganized into the requested topics, with a compact table of
contents:

1. Getting started
2. Dashboard customization (new)
3. Transactions
4. Accounts and credit cards
5. Budgets and categories
6. Investments
7. Loans and repayments (new)
8. Savings goals
9. Recurring payments
10. Reports and PDF exports
11. Privacy and data management

Existing text was moved, not rewritten, except where the dashboard changes
made it out of date.

## What did not change

- No calculation:
  - Income, spending, balances, budgets, card figures, loan rules, interest,
    opening balances, repayment history and investment figures all come from
    the same functions as before.
  - The Reports savings figure reuses the existing `Movement.savings` field
    and `goalAllocations`.
- No financial record is written by any layout, preset, pin or preview action.
  E2E tests compare every stored record before and after (ignoring timestamps
  a restore rewrites).
- No market prices, paid APIs, profit and loss tracking or brokerage links.
- No dependency upgrades, and no changes to storage architecture, Drive sync,
  import/export or deployment configuration.

## Tests

- Unit (`npm test`): 1,167 checks passed, 0 failed, across 18 suites (the 1,115 from before this change plus 52 new ones).
- New `tests/dashboardLayout.test.mjs` (52 checks) covers:
  - default order and rows;
  - no gaps when a neighbor is hidden;
  - reordering;
  - presets;
  - reading order;
  - migration of old and damaged values;
  - the wallet preview and pins;
  - account grouping.
- New `e2e/dashboard.spec.ts` (13 tests, desktop and phone) covers:
  - the default hierarchy and column geometry;
  - hide, collapse and reorder, saved across a reload;
  - keyboard reorder, Cancel and Save;
  - mouse drag;
  - presets and Restore default;
  - hidden sections opened from the dock and the search menu;
  - migration of old and damaged saved layouts;
  - the wallet preview, pin, hide-from-preview and grouping, saved across a
    reload;
  - backup and restore carrying the layout;
  - theme, currency and navigation keeping the layout;
  - Recent activity's Open account link;
  - no network requests and amounts kept hidden while customizing;
  - every dock item;
  - unchanged stored records and on-screen figures after every layout change.
- Existing E2E tests that read every wallet card now open "Show all" first,
  through a shared helper. The Guide smoke test checks the new first heading.
- Full E2E: 157 passed, 0 failed, 7 skipped (desktop-only flows on the phone project), out of 164 tests on desktop (1440 px) and phone (390 px) Chromium. The full run showed 2 failures in the scenario test: it adds accounts to a fresh profile that already has some, so one account fell outside the wallet preview. After adding the Show all step, both pass. The new dashboard suite also passed twice in a row (`--repeat-each=2`).
- Build: `npm run build` succeeds. The existing warning about chunks over 500 kB (OrbitCanvas, exportPdf) is unchanged.

## Limitations

- Savings goals have no target date field, so none is shown. Adding one would
  change the data model and was out of scope.
- The investment and loan sections in Reports keep their existing period
  rules. For the week and month ranges they show the last 12 months, while the
  charts above show the selected range. This was not changed, to avoid
  altering report figures.
- The layout preview in Customize dashboard is a schematic of the desktop
  arrangement, not a live render.
- Reordering inside a grouped wallet list is off. Turn grouping off to drag.
- Testing used headless Chromium at desktop (1440 px) and phone (390 px)
  sizes, plus tablet-width layout rules from the same breakpoints. Safari and
  Firefox were not run. Your real data was not available here, so results come
  from the demo data only.
