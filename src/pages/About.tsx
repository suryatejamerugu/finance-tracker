function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="spatial intro-rise mb-4 p-5 sm:p-6">
      <h2 className="mb-2.5 text-[17px] font-semibold text-ink">{title}</h2>
      <div className="space-y-2.5 text-[13.5px] leading-relaxed text-muted">{children}</div>
    </section>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <span className="rounded-md border border-rule-strong bg-raised/60 px-1.5 py-0.5 text-[12px] font-medium text-ink">
      {children}
    </span>
  );
}

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="list-decimal space-y-1.5 pl-5">{children}</ol>;
}

/**
 * A note from the developer, not API docs — organized around the things
 * you're actually trying to do, in roughly the order you'd do them. Same
 * shell as the dashboard, so it inherits the same top bar, dock, footer and
 * theme automatically.
 */
export function About() {
  return (
    <div className="mx-auto max-w-[820px] px-4 pb-6 pt-4 sm:px-6">
      <div className="eyebrow mb-2">How it works</div>
      <h1 className="mb-2 font-display text-[34px] font-semibold leading-none tracking-[-0.035em] text-ink sm:text-[42px]">Guide</h1>
      <p className="mb-7 text-[13.5px] text-faint">
        A note from the developer on what this is and how to use it — not a manual, just the
        things that aren't obvious from clicking around.
      </p>

      <Section title="What this actually is">
        <p>
          Finance Tracker is a static site with no backend. There's no server holding your
          numbers, no account to sign up for, and no company reading your spending. The app runs
          entirely in your browser.
        </p>
        <p>
          That has one real consequence worth understanding up front: your data lives{' '}
          <strong className="text-ink">on this device</strong>, in this browser, unless you turn
          on Drive backup. Open the app in a different browser or a different device and you'll
          see a fresh, empty ledger — not an error, just a separate local copy.
        </p>
      </Section>

      <Section title="Get around">
        <p>
          The <strong className="text-ink">dock</strong> floating at the bottom of the screen is the
          main navigation: Overview, Activity, Budget, Wallet, Goals and Bills jump to those parts of
          the dashboard (the highlight follows you as you scroll), and Reports and Guide open those
          pages. On a phone it's Home, Activity, Wallet and <strong className="text-ink">More</strong>,
          which holds everything else.
        </p>
        <p>
          The <Kbd>+</Kbd> in the middle of the dock is the fastest way to log anything — it opens
          New expense, income, transfer, account or category from any page.
        </p>
        <p>
          The <strong className="text-ink">Financial Orbit</strong> on the dashboard draws this
          month's income, spending, savings, accounts and debt as orbits around a glass core — each
          orbit's trail as long as that figure's share of the largest. The exact amounts are listed
          beside it; click a figure (or an orbit) to jump to where it comes from.
        </p>
      </Section>

      <Section title="Add an expense">
        <p>Logging a purchase takes a few fields, all on one screen.</p>
        <Steps>
          <li>
            Click <Kbd>New expense</Kbd> (or <Kbd>+</Kbd> in the dock).
          </li>
          <li>Give it a short name — "Groceries," "Coffee," whatever you'll recognize later.</li>
          <li>Enter the amount, date, category, and the account you paid from.</li>
          <li>
            Click <Kbd>Save</Kbd>.
          </li>
        </Steps>
        <p>
          Made a mistake? Tap any row in <strong className="text-ink">Recent activity</strong> to
          expand it — its full details, plus <Kbd>Edit</Kbd> and <Kbd>Delete</Kbd>, are right
          there. In Full history each row has an edit pencil and a delete × (on a mouse they appear
          on hover; on touch they're always there). And if you edit or delete anything (an expense, income, transfer, category, or
          account), an{' '}
          <strong className="text-ink">Undo</strong> link appears at the bottom of the screen for
          a few seconds afterward — click it to put back exactly what was there before.
        </p>
      </Section>

      <Section title="Record income">
        <p>Same shape as an expense, with a source instead of a category.</p>
        <Steps>
          <li>
            Click <Kbd>New income</Kbd>.
          </li>
          <li>Name it, enter the amount and date, pick a source (Salary, Freelance, etc.) and an account.</li>
          <li>
            Click <Kbd>Save</Kbd>.
          </li>
        </Steps>
        <p>
          Income sources are their own editable list — rename, recolor, or delete one from the{' '}
          <strong className="text-ink">Categories</strong> link above the Income trend chart on the{' '}
          <strong className="text-ink">Reports</strong> page.
        </p>
        <p>
          Not every deposit is income. The <strong className="text-ink">Counts as</strong> field says what a deposit really is: earned
          income (salary, dividends), a refund or statement credit, a reimbursement (Splitwise, a friend paying you back), a reward or
          cashback, money moved from yourself, borrowed money, a balance correction, or a credit-limit change. Each source has a default
          (set it per source in Categories), and you can override it on any single entry. Refunds, reimbursements and rewards lower your
          spending instead of inflating your income — link a refund to the purchase it reverses and it comes off that purchase's
          category.
        </p>
      </Section>

      <Section title="Transfer money">
        <p>
          A transfer moves money between two of your own accounts — it's never counted as spending or income. The form suggests
          what kind of move it is from the two account types — between bank accounts it's an internal transfer, into a credit card
          it's a card payment, into a loan it's a loan payment, out of a loan it's loan proceeds — and asks you when it can't tell
          (money from a card into a bank account could be a cash advance or a refund of a card credit). Before you save it shows
          each account's balance before and after.
        </p>
        <Steps>
          <li>
            Click <Kbd>New transfer</Kbd>.
          </li>
          <li>Pick a from-account and a to-account, then the amount.</li>
          <li>
            Click <Kbd>Save</Kbd>.
          </li>
        </Steps>
        <p>
          Both accounts need to share a currency — there's no exchange rate applied, so a transfer
          can't cross currencies. Moving money between an INR and a USD account isn't a transfer;
          log it as an expense on one and an income on the other for whatever amount actually
          landed.
        </p>
        <p>
          Paying off a credit card works the same way: a transfer from your bank account to the
          card account. The purchases were already counted as spending when you made them, so the
          payment isn't counted again — it only lowers your bank balance and what you owe. A loan
          payment can be split into principal and interest: the principal reduces the loan, and the
          interest (plus any fees) counts as spending. Leave the split empty if you don't know it — the
          app never guesses. See <strong className="text-ink">Understand credit-card balances</strong>{' '}
          below for what that does to the numbers.
        </p>
      </Section>

      <Section title="Set a monthly budget">
        <p>
          On the <strong className="text-ink">Budget</strong> card, each category is a capsule that
          fills up, in its own color, as you spend against its budget — with marks at the halfway
          point and the limit, amber when you're close and red (with the amount you're over) past
          it. Type an amount into the field at the bottom of a capsule and click elsewhere to save
          it — that's the category's monthly budget.
        </p>
        <p>
          A budget isn't tied to one month: once set, the same amount applies every month until
          you change it. There's no separate "reset" step, and nothing carries over from a month
          you came in under or over — unused budget is just yours to use however you want outside
          the budget system, and overspending doesn't shrink next month's number.
        </p>
        <p>
          A category with no budget set shows <span className="text-faint">no budget</span>{' '}
          instead of a percentage — spending still shows up on the dashboard and on the Reports
          page's charts, it's just not measured against a limit until you give it one.
        </p>
        <p>
          New categories (and income sources, from the Categories link on the Reports page) get a
          color from a 16-color palette and an icon guessed from the name you type — pick a
          different one from the icon picker if you'd rather. Two categories never end up visually
          indistinguishable in a chart even if they somehow share a stored color; the charts
          resolve that automatically. A budget is per currency, too: the same "Dining Out"
          category can carry a separate number for each currency you spend in.
        </p>
        <p>
          To change the order of the capsules, click <Kbd>Reorder</Kbd> on the Budget card, drag
          the cards where you want them (on a phone, press and hold a card first; with a keyboard,
          Tab to a card, Space to pick it up, arrow keys to move, Space to drop) and click{' '}
          <Kbd>Done</Kbd>. The order is saved, synced, and the same every month; new categories are
          added at the end. Income sources reorder the same way from their drag handles in Categories.
        </p>
        <p>
          A category's type can be <em>Spending</em>, <em>Debt repayment</em> or{' '}
          <em>Savings &amp; investing</em> (set it in Categories). Debt and savings categories can carry
          a budget, but their amounts are shown as debt paid and money saved rather than as spending.
          Category names are unique: "Health &amp; Self Care", "health & self care" and "Health&amp;Self
          Care" are the same category, so the app won't create a second one.
        </p>
      </Section>

      <Section title="Manage accounts">
        <p>
          Click <Kbd>New account</Kbd>, name it, and pick a type — Checking, Savings, Credit Card,
          NRO, NRE, Loan, Investment, or Cash. Typing a name like "HDFC NRE" or "Chase Credit Card"
          pre-selects a sensible type automatically; change it if it guesses wrong.
        </p>
        <p>
          The <strong className="text-ink">Wallet</strong> shows each account as a card, stacked —
          tap one to slide it open for the details (a credit card's utilization, current statement
          and due date; money allocated to goals) and its <Kbd>Edit</Kbd> (rename, recolor, change
          type or currency) and <Kbd>Delete</Kbd> buttons (its past transactions stay in your
          history, just without an account name attached). Switch to <Kbd>List</Kbd> for a compact
          list, where you drag the grip handle to reorder. No card numbers are shown anywhere — the
          app never asks for or stores them. An account's currency locks once it has its first transaction, so a real
          historical amount can never get silently relabeled into a different currency.
        </p>
      </Section>

      <Section title="Understand credit-card balances">
        <p>For a credit-card account, the dashboard shows three different numbers — they answer three different questions.</p>
        <p>
          <strong className="text-ink">Owed</strong> is what you currently owe in total, right
          now — every charge minus every payment, for as long as you've had the account. This is
          the big number on the card.
        </p>
        <p>
          <strong className="text-ink">Available</strong> is your credit limit minus what you
          owe. Set the limit from the account's edit pencil; until you do, this reads "set a limit
          in edit" instead of guessing.
        </p>
        <p>
          <strong className="text-ink">This cycle</strong> is what's actually due by your next
          payment date — not everything you owe, just what was on your last statement, reduced by
          any payment you've made since. It needs a statement day and a payment due day (day of
          the month, set in the edit pencil) to appear at all. Once a statement is fully paid it
          reads "paid" instead of a due date; if the due date passes with a balance still
          outstanding, it reads "overdue" instead of quietly looking like a normal upcoming
          payment.
        </p>
        <p>
          A credit limit increase or decrease, or a partial payment, all just change these numbers
          directly — there's nothing extra to configure. If the owed amount ever looks wrong (most
          commonly: a card you set up before using this app had its starting balance entered under
          the old, unsigned convention), open its edit pencil and use{' '}
          <em>"Owed/available not matching your card? Set what you owe right now"</em> — type the
          actual balance from your bank's app, and everything recalculates from there. It doesn't
          touch any past expense, income, or transfer.
        </p>
      </Section>

      <Section title="How income and spending are counted">
        <p>
          <strong className="text-ink">Income</strong> is money you earned — salary, dividends, interest
          you received. Transfers between your own accounts, credit-card payments, borrowed money,
          credit-limit increases, refunds, reimbursements and rewards are not income.
        </p>
        <p>
          <strong className="text-ink">Spending</strong> is what you bought or were charged — on any
          account, including credit cards, counted on the day of the purchase — minus refunds,
          reimbursements and rewards received that month (a refund lowers spending in the month it
          arrives, even when the purchase was in an earlier month). Card payments, internal transfers
          and loan principal are not spending; loan interest and fees are.
        </p>
        <p>
          The hero number on the overview is <strong className="text-ink">Income − spending</strong>.
          It's different from <strong className="text-ink">net cash</strong> — what actually came into
          and went out of your bank and cash accounts. Buy $500 on a card in December and pay the card
          in January: December shows $500 of spending and no cash out; January shows no spending and
          $500 of cash out as a debt payment. Budget remaining only looks at categories that have a
          budget.
        </p>
      </Section>

      <Section title="Use USD and INR">
        <p>
          Each account has a fixed currency, set when you create it — a bank account in real life
          is always one currency, so this app treats it the same way. An expense or income you log
          against an account is automatically in that account's currency; nothing to pick each
          time you enter something.
        </p>
        <p>
          Once you have more than one currency across your accounts — USD and INR, say — a small
          switcher appears next to the month picker. It scopes the summary cards, the donut, the
          charts, and Recent Activity to one currency at a time, so nothing ever gets summed across
          currencies by accident. <strong className="text-ink">Full History</strong> and its
          exports are the exception — they show everything at once, each row in its own currency,
          with their own separate currency filter.
        </p>
        <p>
          There's no automatic exchange-rate conversion anywhere — every number stays exactly what
          you entered, in the currency you entered it in.
        </p>
      </Section>

      <Section title="View reports">
        <p>
          Choose <strong className="text-ink">Reports</strong> in the dock for totals over a range,
          an income-vs-spending cash-flow curve, and spending-by-category and income-by-source
          charts.
        </p>
        <p>
          Pick a range at the top — <strong className="text-ink">Week</strong>,{' '}
          <strong className="text-ink">Month</strong>, <strong className="text-ink">6 months</strong>,{' '}
          <strong className="text-ink">12 months</strong>, or <strong className="text-ink">Year</strong>{' '}
          (this calendar year to date) — and everything on the page updates to match. Week and Month bucket by
          day; the others bucket by month. Hover a bar, or click a name in the legend below each
          chart, to isolate one category/source at a time.
        </p>
      </Section>

      <Section title="Find a transaction">
        <p>
          <strong className="text-ink">Recent activity</strong> on the dashboard has its own
          All/Expenses/Income/Transfers filter for a quick look at what's recent.
        </p>
        <p>
          For anything further back, click <Kbd>Full history</Kbd> (or "View all transactions").
          It opens every expense, income, and transfer merged into one chronological table — search
          by name, category, or account, filter by type, and narrow to a date range.
          <strong className="text-ink"> More filters</strong> adds account, category, and a min/max
          amount range on top of that, for when you're hunting a specific charge in a long history.
        </p>
        <p>
          From there you can export what you're looking at:{' '}
          <strong className="text-ink">CSV</strong> downloads exactly the rows the filter
          currently shows. <strong className="text-ink">PDF</strong> gives you a couple of ways to
          get a report — a specific month's budget-vs-spend summary, or everything matching your
          current search/filter/date range as a plain transaction list.
        </p>
      </Section>

      <Section title="Back up and restore data">
        <p>
          Click the database icon in the top bar (on a phone: <strong className="text-ink">More</strong>{' '}
          → <strong className="text-ink">Your data</strong> in the dock) for{' '}
          <strong className="text-ink">Save a backup file</strong> and{' '}
          <strong className="text-ink">Restore from a backup file</strong> — a plain JSON file with
          everything in it. Worth doing before clearing your browser's site data, switching
          browsers, or moving to a new device, since none of that carries your local data over on
          its own.
        </p>
        <p>
          If you want the same numbers on your phone and your laptop, click{' '}
          <strong className="text-ink">"Back up to Drive"</strong> in the top bar (the cloud icon, on a phone) and sign in with
          Google. It backs up to one hidden, private file inside <em>your own</em> Google Drive —
          not a folder you pick, not visible in your normal Drive file list, and the app can't see
          or touch anything else in your Drive. Sign in with the same Google account on another
          device and it pulls the same file down, merging changes rather than overwriting either
          side. Changes save automatically a couple of seconds after you make them — the badge in
          the top bar shows "Saving…" while that's in progress and "Saved just now" (or how long ago)
          once it's done, so you can tell at a glance whether the last thing you typed actually went
          up. If a save genuinely fails — no connection, a Drive hiccup — the badge says "Sync
          problem" instead of quietly pretending it worked, and keeps showing the time of your last
          real save next to it. The app retries a few times on its own before giving up; click the
          badge for the specific error and a "Sync now" button to try again immediately. Either way
          nothing on this device is lost — a failed backup just means this device and Drive are
          temporarily out of step, not that anything was deleted.
        </p>
        <p>
          This app is early — if signing in shows an "unverified app" warning, that's Google
          flagging that the OAuth review hasn't finished (or hasn't been requested) yet, not a
          problem with your data. Depending on where things stand when you're reading this, you
          may need to be added as an approved tester first; the sync badge in the top bar will tell
          you plainly whether Drive backup is even configured for this deployment ("Saved on this
          device" means it isn't).
        </p>
        <p>
          <strong className="text-ink">Check data health</strong>, in the same place, looks for
          duplicate categories or income sources (for example the same category created on two
          devices), transactions left pointing at a deleted category, and entries worth a second look
          (a credit-limit increase logged as income, a card payment logged as an expense plus an
          income). It's a dry run with a downloadable report; nothing changes until you tick what you
          want and press Apply. A full backup is saved on the device first, duplicates are archived
          rather than deleted, and any repair can be undone from the same screen.
        </p>
        <p>
          None of this is required. Everything works fully offline, forever, without ever signing
          in — Drive only matters if you specifically want cross-device sync.
        </p>
      </Section>

      <Section title="Switch to a different Google account">
        <p>
          Signing in once doesn't lock you into that account forever. Click the sync badge in the
          top bar and choose <strong className="text-ink">Switch account</strong> — it signs out of
          the current one and immediately opens Google's sign-in so you can pick a different
          account (or the same one under a different email, if that's what changed).
        </p>
        <p>
          This is also how you'd move everything to a new account on purpose: your data lives on
          this device, not inside the Google account — the account is just which Drive it backs up
          to. The moment you switch, the next backup uploads exactly what's already on this device
          to the newly chosen account's Drive, with nothing to export or re-import by hand. Nothing
          already backed up to the old account is touched or deleted; it simply stops receiving new
          changes.
        </p>
        <p>
          If you'd rather stop Drive backup entirely instead of switching, <strong className="text-ink">Disconnect</strong>{' '}
          does that — same badge, next to Switch account.
        </p>
      </Section>

      <Section title="Themes and motion">
        <p>
          The palette icon in the top bar opens <strong className="text-ink">Appearance</strong>.
          Pick a theme — <strong className="text-ink">Midnight Aurora</strong> (the default),{' '}
          <strong className="text-ink">Pearl Glass</strong> (light), or{' '}
          <strong className="text-ink">Emerald Luxe</strong> — remembered on this device.
        </p>
        <p>
          <strong className="text-ink">Motion</strong> has three levels: Immersive (the cinematic
          entrance, the live 3D orbit and drifting background light), Balanced (a still background,
          with all the interactive feedback) and Minimal (quick, plain transitions only). If your
          device is set to reduce motion, Minimal is always used. You can also pause just the
          ambient animation — the drifting light and glowing edges — while keeping everything else.
        </p>
      </Section>

      <Section title="Set up a recurring bill or income">
        <p>
          Click <Kbd>New recurring entry</Kbd> above the Upcoming bills card. Give it a name,
          whether it's a bill or income, an amount, an account, a category or source, and a day of
          the month — rent on the 2nd, a subscription on the 15th, a paycheck on the 1st.
        </p>
        <p>
          This doesn't log anything by itself — nothing posts in the background, ever. Each month,
          once that day comes up, it shows up on the Upcoming bills card ("overdue" if the day's
          already passed and it's not logged yet, "due today," or just the date if it's still
          ahead). Click <Kbd>Log it</Kbd> to turn it into a real expense or income, exactly as if
          you'd typed it in by hand — the dashboard, budgets, and charts treat it the same as
          anything else from that point on. Ignore a month and it just quietly rolls forward to
          the next one instead of piling up.
        </p>
      </Section>

      <Section title="Track a savings goal">
        <p>
          Click <Kbd>New goal</Kbd> on the Savings goals card, give it a name and a target amount.
          From there you have two ways to track progress.
        </p>
        <p>
          <strong className="text-ink">Unlinked</strong> (the default): "saved so far" is a plain
          number you type in yourself, the same way you'd type in a category's budget. Nothing
          here moves money or affects any balance — it's just a target to update by hand as you
          set money aside elsewhere.
        </p>
        <p>
          <strong className="text-ink">Linked to an account</strong>: pick an account in the
          goal's edit pencil and progress is derived automatically from that account's real
          balance, instead of typed in. A pre-existing balance counts right away, and any
          transaction you log against that account — a deposit, a transfer in, a withdrawal —
          updates the goal's progress the next time you look, with no extra step. If more than one
          goal is linked to the same account, they're funded in list order: the goal higher up the
          list claims money toward its target first, then the next one gets what's left, so the
          same dollar is never counted toward two goals at once. The goal card names which account
          it's linked to, right under the numbers, so it's never a mystery where the figure comes
          from.
        </p>
        <p>
          Either way, reaching 100% marks the goal "reached" instead of just showing a percentage —
          with a small celebration the moment it actually crosses the line (once, not every time
          you open the app).
        </p>
      </Section>

      <Section title="Hide balances">
        <p>
          The eye icon in the top bar blanks out every dollar figure on the dashboard, in Full
          history and on Reports — summary cards, budgets, recent activity, the breakdown, account
          balances; the Financial Orbit even draws every trail the same length so proportions don't
          give figures away —
          for when someone's looking over your shoulder. It's a glance-level toggle, not a lock:
          clicking edit on any row still shows that row's real amount, since you're opening it on
          purpose, and CSV/PDF exports are never masked either. The setting is remembered on this
          device.
        </p>
      </Section>

      <p className="mt-8 text-center text-[12.5px] text-faint">
        Still stuck, or something looks wrong?{' '}
        <a
          href="mailto:stylishsurya35@gmail.com?subject=Finance%20Tracker%20feedback"
          className="text-muted underline decoration-rule underline-offset-2 hover:text-brand"
        >
          Email the developer
        </a>
        .
      </p>
    </div>
  );
}
