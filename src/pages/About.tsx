const TOPICS = [
  { id: 'guide-start', title: 'Getting started' },
  { id: 'guide-dashboard', title: 'Dashboard customization' },
  { id: 'guide-transactions', title: 'Transactions' },
  { id: 'guide-accounts', title: 'Accounts and credit cards' },
  { id: 'guide-budgets', title: 'Budgets and categories' },
  { id: 'guide-investments', title: 'Investments' },
  { id: 'guide-loans', title: 'Loans and repayments' },
  { id: 'guide-goals', title: 'Savings goals' },
  { id: 'guide-recurring', title: 'Recurring payments' },
  { id: 'guide-reports', title: 'Reports and PDF exports' },
  { id: 'guide-privacy', title: 'Privacy and data management' },
];

function Section({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} tabIndex={-1} aria-labelledby={`${id}-title`} className="spatial intro-rise mb-4 scroll-mt-6 p-5 outline-none sm:p-6">
      <h2 id={`${id}-title`} className="mb-2.5 text-[17px] font-semibold text-ink">{title}</h2>
      <div className="space-y-2.5 text-[13.5px] leading-relaxed text-muted">{children}</div>
    </section>
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <span className="rounded-md border border-rule-strong bg-raised/60 px-1.5 py-0.5 text-[12px] font-medium text-ink">{children}</span>;
}

function B({ children }: { children: React.ReactNode }) {
  return <strong className="font-medium text-ink">{children}</strong>;
}

/**
 * The Guide: short answers to the questions people actually have, in the
 * order they tend to have them. Every factual claim here (especially about
 * privacy and storage) should match the code; update both together.
 */
export function About() {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  return (
    <div className="mx-auto max-w-[820px] px-4 pb-6 pt-4 sm:px-6">
      <div className="eyebrow mb-2">Help</div>
      <h1 className="mb-2 font-display text-[34px] font-semibold leading-none tracking-[-0.035em] text-ink sm:text-[42px]">Guide</h1>
      <p className="mb-7 text-[13.5px] text-faint">How Finance Tracker works and where to find things.</p>

      <nav aria-label="Guide topics" className="mb-6 grid grid-cols-2 gap-x-4 gap-y-1.5 text-[13px] sm:grid-cols-3">
        {TOPICS.map((t) => (
          <a
            key={t.id}
            href={`#${t.id}`}
            onClick={(e) => {
              e.preventDefault();
              document.getElementById(t.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              document.getElementById(t.id)?.focus({ preventScroll: true });
            }}
            className="truncate text-muted underline-offset-2 hover:text-brand hover:underline"
          >
            {t.title}
          </a>
        ))}
      </nav>

      <Section id="guide-start" title="Getting started">
        <p>
          Finance Tracker is a budget app that runs in your browser. There is no Finance Tracker server and no account to create. Your entries are stored in this
          browser on this device.
        </p>
        <p>
          That means a different browser or device starts with an empty ledger. To use the same data in more than one place, turn on Drive backup or move a
          backup file. Both are explained below.
        </p>
        <p>
          Want to look around first? {/* A full page load: demo mode is chosen at startup (lib/mode.ts). */}
          <a href="/demo" className="text-brand underline-offset-2 hover:underline">
            Open the demo
          </a>. It uses fictional data
          in a separate database and never touches your own records.
        </p>
        <p>
          The dock at the bottom of the screen jumps to each dashboard section and opens Reports and this Guide. Hover over or focus an icon to see its
          name. On a phone, less-used items are under <B>More</B>. A section you hid from the dashboard still opens from the dock or the search menu.
        </p>
        <p>
          The <Kbd>+</Kbd> button adds an expense, income, transfer, account or category from any page.
        </p>
        <p>
          Press <Kbd>{isMac ? '⌘ K' : 'Ctrl K'}</Kbd> or select the search button in the top bar to search transactions, accounts, categories and recurring
          entries, jump to any section, or start a new entry.
        </p>
        <p>
          Each account has one currency, and entries use their account's currency. With more than one currency, a switcher appears next to the month. The
          dashboard, reports and monthly review show one currency at a time and never add different currencies together. There is no currency conversion.
        </p>
      </Section>

      <Section id="guide-dashboard" title="Dashboard customization">
        <p>
          Select the sliders button next to the month, or search for <B>Customize dashboard</B>, to choose which sections show and in what order. Drag a
          section by its handle, or use the arrow buttons. With a keyboard, focus a handle, press <Kbd>Space</Kbd> to pick it up, move it with the arrow
          keys and press <Kbd>Space</Kbd> again to drop it.
        </p>
        <p>
          Each section can be hidden, or collapsed to its title so it takes little space. Presets arrange everything at once: <B>Balanced</B> (the default), 
          <B>Daily Finance</B>, <B>Debt Focus</B>, <B>Wealth Building</B> and <B>Minimal</B>. You can still change anything after picking one. Changes apply
          when you select <Kbd>Save layout</Kbd>, and <Kbd>Restore default</Kbd> brings back the original arrangement.
        </p>
        <p>
          The layout is saved with your settings, so it is kept after a reload and included in backups and Drive sync. It only changes how the dashboard
          looks. Hiding or moving a section never changes a balance, a total or any record.
        </p>
      </Section>

      <Section id="guide-transactions" title="Transactions">
        <p>
          Choose <Kbd>New expense</Kbd>, give it a name, then enter the amount, date, category and the account you paid from. As you type a name you have used
          before, the category you usually pick is suggested, with the reason shown under the field. A suggestion never replaces a category you chose.
        </p>
        <p>
          Income works the same way, with a source instead of a category. The <B>Counts as</B> field says what a deposit really is: earned income, a refund, a
          reimbursement, a reward, money from your own account, a loan, a balance correction or a credit limit change. Only earned income counts as income.
          Refunds, reimbursements and rewards reduce spending instead. Link a refund to its purchase and the credit goes to that purchase's category.
        </p>
        <p>
          A <B>transfer</B> moves money between two of your own accounts, so it is never income or spending. The form suggests the kind of move from the
          account types (internal transfer, card payment, loan payment) and asks when it can't tell. It shows each balance before and after. Both accounts
          must use the same currency, because no exchange rates are applied.
        </p>
        <p>
          To change an entry, open it from Recent activity or Full history. After an edit or delete, an <B>Undo</B> button appears for a few seconds.
        </p>
        <p>
          <Kbd>Full history</Kbd> lists every expense, income and transfer. Search by name, category or account, and filter by type, date, account,
          category or amount.
        </p>
        <p>
          <B>Income</B> is money you earned, such as salary, dividends and interest. Transfers, card payments, loans, refunds and credit limit changes are not
          income.
        </p>
        <p>
          <B>Spending</B> is what you bought or were charged on any account, on the day of the purchase, minus refunds, reimbursements and rewards received
          that month. Card payments, transfers and loan principal are not spending. Loan interest and fees are.
        </p>
        <p>
          <B>Income − spending</B> is not the same as money saved. <B>Net cash</B> shows what actually moved in and out of your bank and cash accounts, and{' '}
          <B>To savings</B> shows transfers into savings and investment accounts. For example, a $500 card purchase in December is December spending. Paying
          the card in January is January cash out, not spending.
        </p>
      </Section>

      <Section id="guide-accounts" title="Accounts and credit cards">
        <p>
          Choose <Kbd>New account</Kbd> and pick a type: checking, savings, credit card, NRO, NRE, loan, investment or cash. The Wallet shows each account
          with its balance. Tap one for details and actions. The app never asks for card numbers.
        </p>
        <p>
          The dashboard shows a preview of a few accounts. Select <Kbd>Show all</Kbd> to see every account, optionally grouped by type. <B>Pin</B> an
          account to keep it at the top of the preview, or hide it from the preview. Hiding only changes what the preview shows: the account still counts
          in every balance and total, and nothing is archived. Drag accounts in the list view to change their order.
        </p>
        <p>
          For a credit card, <B>Owed</B> is your full balance today, <B>Available</B> is your limit minus what you owe, and <B>This cycle</B> is what is due
          from your last statement after any payments since. Set the limit, statement day and due day by editing the card.
        </p>
        <p>
          To check an account against a statement, select <Kbd>Reconcile</Kbd>. Enter the statement date and balance to see your recorded balance, the
          difference and the transactions most likely to explain it. Nothing changes unless you choose to add a balance adjustment, write why, and confirm.
          An adjustment changes only the balance. It is never counted as income or spending.
        </p>
      </Section>

      <Section id="guide-budgets" title="Budgets and categories">
        <p>
          Each category on the Budget card fills as you spend against its monthly budget. Type an amount at the bottom of a category to set its budget. The
          same budget applies every month until you change it. Unused budget does not carry over.
        </p>
        <p>
          A category can be <em>Spending</em>, <em>Debt repayment</em> or <em>Savings and investing</em>. Debt and savings categories can have budgets, but
          their amounts count as debt paid or money saved, not as spending. Budgets are set per currency.
        </p>
        <p>
          Manage categories and income sources from <Kbd>New category</Kbd>. You can rename, recolor, pick from more than 250 icons, reorder and delete.
          Names are unique, so "Health &amp; Self Care" and "health &amp; self care" are the same category. Rules you saved for category suggestions are
          listed there too.
        </p>
      </Section>

      <Section id="guide-investments" title="Investments">
        <p>
          The Investments card tracks the money you put into investment platforms and take out of them: how much, when, where and from which account. It
          records cash only. There are no prices, market values, gains or performance, and nothing is looked up online.
        </p>
        <p>
          Add a platform, then <Kbd>Log investment</Kbd>. Paid from an account you track, that account goes down once and the money counts toward your
          Investment budget, not your spending. Paid from an account you don't track, or by an employer, no balance of yours changes and your budget is not affected. Withdrawals back to
          your account are not income, and fees are spending.
        </p>
        <p>
          For older investments, add a past investment (a record only) or link transactions you already have. Linking never changes or deletes a
          transaction, and unlinking keeps it. You choose whether a linked purchase counts as investing instead of spending.
        </p>
        <p>
          <B>Net contributions</B> is money put in minus money withdrawn. It is not what your investments are worth. Investment accounts in your Wallet show
          their recorded balance, which is what the <B>Accounts</B> figure adds up, not their market value. Platforms without a Wallet account are not in it.
        </p>
      </Section>

      <Section id="guide-loans" title="Loans and repayments">
        <p>
          Choose <Kbd>New loan</Kbd> on the Loans card. Enter the lender, what you owe now, the interest rate and the regular payment. For a loan you already
          had, you can also enter what was repaid before you started tracking it.
        </p>
        <p>
          Select <Kbd>Log payment</Kbd> to record a payment from one of your accounts. Split it into principal, interest and fees: principal lowers what you
          owe, while interest and fees count as spending. If you don't know the split yet, the payment is saved and marked as needing one.
        </p>
        <p>
          Open a loan to see its payments, repayment schedule, rate history and statement. <B>What if</B> tries extra or larger payments without changing
          your records. Schedules and payoff dates are estimates, not figures from your lender. Older payments can be added or linked to transactions you
          already have.
        </p>
        <p>
          Overdue loan payments are listed first on the Loans card and on Upcoming payments.
        </p>
      </Section>

      <Section id="guide-goals" title="Savings goals">
        <p>
          Choose <Kbd>New goal</Kbd> and set a target. Track progress by typing the amount saved, or link the goal to an account so progress follows that
          account's balance. When several goals share one account, the goal higher in the list is funded first, so the same money is never counted twice.
        </p>
        <p>
          The dashboard shows your first three goals, with how much is left to reach each target. Select <Kbd>View all</Kbd> to see the rest.
        </p>
      </Section>

      <Section id="guide-recurring" title="Recurring payments">
        <p>
          Choose <Kbd>New recurring entry</Kbd> on the Upcoming payments card for rent, subscriptions, paychecks or regular transfers such as card payments and
          savings. Entries can repeat weekly, every two weeks, monthly, every three months, every few months or yearly, or happen once. A monthly entry on the 31st falls on the last day of shorter months.
        </p>
        <p>
          Nothing is logged automatically. When an entry comes due, select <Kbd>Log</Kbd> to record it, or <Kbd>Log with changes</Kbd> if the amount or date
          was different. You can also skip one occurrence. Logging the same occurrence twice still creates only one transaction.
        </p>
        <p>
          Overdue payments are listed first, then payments due today, then the rest by date. A loan or investment schedule opens that loan or investment when
          you select its name, and logging it opens the matching payment form.
        </p>
        <p>
          Switch the Upcoming payments card to <B>7</B>, <B>15</B> or <B>30 days</B> to see what is expected in and out of your bank accounts, and projected balances.
          Projections use only the entries you set up. Card statement balances coming due are listed for reference.
        </p>
      </Section>

      <Section id="guide-reports" title="Reports and PDF exports">
        <p>
          <B>Reports</B> shows, in this order, a summary of income and spending, income against spending over time, spending by category and income by
          source, investment contributions, loan repayments and savings. Choose a week, a month, 6 or 12 months, or this year. The dates covered are shown
          under the title, and sections with nothing recorded in the period are left out. Reports use your selected currency.
        </p>
        <p>
          The <B>Monthly review</B> (from Reports, the search menu or the overview's <B>⋯</B> menu) summarizes one month: income, spending, cash movement,
          savings, debt payments, budgets, the largest expenses, recurring entries and anything that needs attention. It compares each figure with the
          previous month. A month that is still running is labeled in progress.
        </p>
        <p>
          <B>CSV</B> downloads the rows you are looking at. <B>Export PDF</B>, here or on the monthly review, creates a report on your device for the period
          and currency you choose, with a summary, charts, budgets, a transaction statement and entries worth checking. Your name and email are not
          included unless you turn that on.
        </p>
      </Section>

      <Section id="guide-privacy" title="Privacy and data management">
        <p>
          The eye icon hides amounts on screen, for when someone can see your screen. Opening an entry to edit it still shows its amount. Exports ask before
          including amounts while amounts are hidden.
        </p>
        <p>
          The palette icon opens <B>Appearance</B>: choose Midnight Aurora, Pearl Glass or Emerald Luxe, and how much motion you want. If your device is set to
          reduce motion, the app uses minimal motion.
        </p>
        <p>
          Fonts load from Google Fonts on each visit. Google sign-in loads only if you use Drive backup. The app has no analytics or ads. Details are in the{' '}
          <a href="/privacy.html" className="text-brand underline-offset-2 hover:underline">
            Privacy Policy
          </a>
          .
        </p>
        <p>
          Open <B>Your data</B> (the database icon in the top bar, or <B>More</B> on a phone) to save a backup file or restore from one. Save a backup before
          clearing site data or changing browsers.
        </p>
        <p>
          <B>Back up to Drive</B> signs in with Google and keeps one hidden backup file in your Google Drive. The app can only access its own hidden app
          folder, not your other Drive files. Changes save a few seconds after you make them, and other devices signed in to the same account merge them.
          The badge in the top bar shows when the last save finished, or a sync problem if one failed. Data on this device is not lost when a sync fails.
        </p>
        <p>
          Select the badge to <B>Switch account</B> or <B>Disconnect</B>. Disconnecting stops syncing and signs out, but does not delete the backup file in
          Drive. To delete it, open Google Drive settings, then Manage apps, and delete this app's hidden data.
        </p>
        <p>
          <B>Check data health</B>, in the same menu, finds duplicate categories, entries pointing at deleted categories, and entries that may be classified
          wrong. It changes nothing until you choose what to fix. A backup is saved first, and each repair can be undone.
        </p>
      </Section>

      <p className="mt-8 text-center text-[12.5px] text-faint">
        Found a problem or have an idea?{' '}
        <a href="mailto:stylishsurya35@gmail.com?subject=Finance%20Tracker%20feedback" className="text-muted underline decoration-rule underline-offset-2 hover:text-brand">
          Send feedback
        </a>
        .
      </p>
    </div>
  );
}
