import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FileDown, ShieldCheck } from 'lucide-react';
import { db, DEFAULT_SETTINGS } from '../lib/db';
import { availableCurrencies } from '../lib/selectors';
import { monthLabel, todayISO } from '../lib/money';
import { getPrefs } from '../lib/prefs';
import { buildReport, periodLabel, presetPeriod, type PeriodPreset, type ReportPeriod } from '../lib/pdfReport';
import { PDF_SECTIONS, PDF_THEMES, type PdfPaper, type PdfSection, type PdfTheme } from '../lib/pdfOptions';
import { Sheet } from './Sheet';

const FIELD = 'w-full rounded-lg border border-rule bg-paper px-3 py-2 text-[15px] outline-none focus:border-brand';

const PRESETS: Array<{ value: PeriodPreset; label: string }> = [
  { value: 'month', label: 'One month' },
  { value: 'last3', label: 'Last 3 months' },
  { value: 'ytd', label: 'Year to date' },
  { value: 'last12', label: 'Last 12 months' },
  { value: 'custom', label: 'Custom dates' },
];

const THEME_SWATCH: Record<PdfTheme, [string, string]> = {
  midnight: ['#0d1020', '#8b5cf6'],
  pearl: ['#eef2ff', '#6366f1'],
  emerald: ['#071510', '#10b981'],
  print: ['#ffffff', '#111111'],
};

export interface StatementFilter {
  /** `${table}:${id}` keys of the rows Full history is showing. */
  keys: ReadonlySet<string>;
  label: string | null;
  count: number;
}

/**
 * Choose what goes into a PDF report, then build it on this device. The
 * name and email are left out unless the person turns them on, and while
 * amounts are hidden on screen the PDF hides them too unless the person
 * confirms otherwise.
 */
export function ExportPdfDialog({
  initialMonth,
  initialCurrency,
  hideBalances,
  userLabel,
  filter,
  onClose,
}: {
  initialMonth: string;
  initialCurrency: string;
  hideBalances: boolean;
  userLabel?: string | null;
  filter?: StatementFilter | null;
  onClose: () => void;
}) {
  const data = useLiveQuery(async () => {
    const [accounts, categories, incomeCategories, expenses, incomes, transfers, loans, loanEvents, recurringEntries, investmentPlatforms, investmentTypes, investmentActivities, investmentAssets, settings] = await Promise.all([
      db.accounts.toArray(),
      db.categories.toArray(),
      db.incomeCategories.toArray(),
      db.expenses.toArray(),
      db.incomes.toArray(),
      db.transfers.toArray(),
      db.loans.toArray(),
      db.loanEvents.toArray(),
      db.recurringEntries.toArray(),
      db.investmentPlatforms.toArray(),
      db.investmentTypes.toArray(),
      db.investmentActivities.toArray(),
      db.investmentAssets.toArray(),
      db.settings.get('settings'),
    ]);
    return { accounts, categories, incomeCategories, expenses, incomes, transfers, loans, loanEvents, recurringEntries, investmentPlatforms, investmentTypes, investmentActivities, investmentAssets, settings: settings ?? DEFAULT_SETTINGS };
  });
  const today = todayISO();
  const settings = data?.settings ?? DEFAULT_SETTINGS;
  const locale = settings.locale;

  const [preset, setPreset] = useState<PeriodPreset>('month');
  const [month, setMonth] = useState(initialMonth);
  const [from, setFrom] = useState(`${initialMonth}-01`);
  const [to, setTo] = useState(today);
  const [currency, setCurrency] = useState(initialCurrency);
  const [theme, setTheme] = useState<PdfTheme>(() => {
    const t = getPrefs().theme;
    return t === 'pearl' || t === 'emerald' ? t : 'midnight';
  });
  const [paper, setPaper] = useState<PdfPaper>(() => (/^en-(US|CA)$|^es-(US|MX)$/.test(locale) ? 'letter' : 'a4'));
  const [sections, setSections] = useState<Set<PdfSection>>(() => new Set(PDF_SECTIONS.map((s) => s.value)));
  const [identity, setIdentity] = useState(false);
  const [showAmounts, setShowAmounts] = useState(!hideBalances);
  const [amountsConfirmed, setAmountsConfirmed] = useState(false);
  const [onlyFiltered, setOnlyFiltered] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  const currencies = useMemo(() => (data ? availableCurrencies(data.accounts, settings.currency) : [initialCurrency]), [data, settings.currency, initialCurrency]);
  const months = useMemo(() => {
    const set = new Set<string>([today.slice(0, 7), initialMonth]);
    for (const r of [...(data?.expenses ?? []), ...(data?.incomes ?? []), ...(data?.transfers ?? [])]) if (!r.deleted) set.add(r.date.slice(0, 7));
    return [...set].sort().reverse();
  }, [data, today, initialMonth]);

  const period: ReportPeriod | null =
    preset === 'custom' ? (from && to && from <= to ? { from, to } : null) : presetPeriod(preset, month, today);
  const needsConfirm = hideBalances && showAmounts && !amountsConfirmed;
  const canCreate = !!data && !!period && sections.size > 0 && !needsConfirm && !busy;

  function toggleSection(s: PdfSection) {
    setSections((prev) => {
      const next = new Set(prev);
      if (next.has(s)) next.delete(s);
      else next.add(s);
      return next;
    });
  }

  async function create() {
    if (!data || !period) return;
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      const [{ renderReportPdf, reportFileName }, { loadPdfFonts }] = await Promise.all([
        import('../lib/exportPdf'),
        import('../lib/pdfFonts'),
      ]);
      const model = buildReport(data, {
        period,
        currency,
        homeCurrency: settings.currency,
        today,
        onlyKeys: onlyFiltered && filter ? filter.keys : null,
      });
      const fonts = await loadPdfFonts();
      const doc = renderReportPdf(
        model,
        {
          theme,
          paper,
          sections: PDF_SECTIONS.map((s) => s.value).filter((s) => sections.has(s)),
          locale,
          periodLabel: periodLabel(period, locale),
          identity: identity && userLabel ? userLabel : null,
          redact: !showAmounts,
          filterLabel: onlyFiltered ? (filter?.label ?? null) : null,
        },
        fonts,
      );
      const name = reportFileName(model);
      doc.save(name);
      setDone(fonts ? `Saved ${name} to your downloads.` : `Saved ${name}. The report font couldn't load, so ₹ is written as "Rs".`);
    } catch (e) {
      setError(e instanceof Error ? `Could not create the PDF: ${e.message}` : 'Could not create the PDF.');
    } finally {
      setBusy(false);
    }
  }

  const label = 'mb-1 block text-[12.5px] text-muted';

  return (
    <Sheet onClose={onClose} ariaLabel="Export a PDF report" variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[92dvh]">
      {(close) => (
        <>
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">Export a PDF report</h2>
            <p className="mt-1 text-[13px] text-faint">The report is created on this device. Nothing is uploaded.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className={label}>Period</span>
                <select className={FIELD} value={preset} onChange={(e) => setPreset(e.target.value as PeriodPreset)}>
                  {PRESETS.map((p) => (
                    <option key={p.value} value={p.value}>
                      {p.label}
                    </option>
                  ))}
                </select>
              </label>
              {preset === 'month' ? (
                <label className="block">
                  <span className={label}>Month</span>
                  <select className={FIELD} value={month} onChange={(e) => setMonth(e.target.value)}>
                    {months.map((m) => (
                      <option key={m} value={m}>
                        {monthLabel(m, locale)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <label className="block">
                  <span className={label}>Currency</span>
                  <select className={FIELD} value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={currencies.length < 2}>
                    {currencies.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            {preset === 'custom' && (
              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className={label}>From</span>
                  <input type="date" className={FIELD} value={from} onChange={(e) => setFrom(e.target.value)} />
                </label>
                <label className="block">
                  <span className={label}>To</span>
                  <input type="date" className={FIELD} value={to} onChange={(e) => setTo(e.target.value)} />
                </label>
              </div>
            )}
            {preset === 'month' && currencies.length > 1 && (
              <label className="block">
                <span className={label}>Currency</span>
                <select className={FIELD} value={currency} onChange={(e) => setCurrency(e.target.value)}>
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <p className="text-[12px] text-faint" aria-live="polite">
              {period ? (
                <>
                  {periodLabel(period, locale)} · {currency}
                  {period.to >= today ? '. This period is not over, so the report is marked as in progress.' : ''}
                </>
              ) : (
                'Choose a start date on or before the end date.'
              )}
            </p>

            <fieldset>
              <legend className={label}>Style</legend>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {PDF_THEMES.map((t) => (
                  <label
                    key={t.value}
                    className={`flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-2 text-[12.5px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${theme === t.value ? 'border-brand text-ink' : 'border-rule text-muted'}`}
                  >
                    <input type="radio" name="pdf-theme" className="sr-only" checked={theme === t.value} onChange={() => setTheme(t.value)} />
                    <span className="flex h-4 w-4 shrink-0 overflow-hidden rounded-full border border-rule" aria-hidden="true">
                      <span className="h-full w-1/2" style={{ background: THEME_SWATCH[t.value][0] }} />
                      <span className="h-full w-1/2" style={{ background: THEME_SWATCH[t.value][1] }} />
                    </span>
                    {t.label}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className={label}>Paper size</legend>
              <div className="flex gap-2">
                {(['letter', 'a4'] as const).map((p) => (
                  <label key={p} className={`cursor-pointer rounded-full border px-3 py-1.5 text-[12.5px] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand ${paper === p ? 'border-brand text-ink' : 'border-rule text-muted'}`}>
                    <input type="radio" name="pdf-paper" className="sr-only" checked={paper === p} onChange={() => setPaper(p)} />
                    {p === 'a4' ? 'A4' : 'US Letter'}
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className={label}>Include</legend>
              <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                {PDF_SECTIONS.filter((s) => (s.value !== 'loans' || (data?.loans ?? []).some((l) => !l.deleted)) && (s.value !== 'investments' || (data?.investmentActivities ?? []).some((a) => !a.deleted))).map((s) => (
                  <label key={s.value} className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="checkbox" checked={sections.has(s.value)} onChange={() => toggleSection(s.value)} />
                    {s.label}
                  </label>
                ))}
              </div>
              {sections.size === 0 && <p className="mt-1 text-[12px] text-over">Choose at least one section.</p>}
              {filter && sections.has('statement') && (
                <label className="mt-2 flex items-start gap-2 text-[12.5px] text-muted">
                  <input type="checkbox" className="mt-0.5" checked={onlyFiltered} onChange={(e) => setOnlyFiltered(e.target.checked)} />
                  <span>
                    In the statement, only list the {filter.count} {filter.count === 1 ? 'entry' : 'entries'} that match your Full history filters. Totals still
                    cover the whole period.
                  </span>
                </label>
              )}
            </fieldset>

            <fieldset className="space-y-2 rounded-xl border border-rule p-3">
              <legend className="px-1 text-[12.5px] text-muted">Privacy</legend>
              {userLabel ? (
                <label className="flex items-start gap-2 text-[13px] text-ink">
                  <input type="checkbox" className="mt-0.5" checked={identity} onChange={(e) => setIdentity(e.target.checked)} />
                  <span>
                    Show my Google account on the report
                    <span className="block text-[11.5px] text-faint">Off by default. When on, the report shows {userLabel}.</span>
                  </span>
                </label>
              ) : (
                <p className="text-[12px] text-faint">The report does not include your name or email.</p>
              )}
              {hideBalances && (
                <div className="space-y-1.5">
                  <p className="flex items-center gap-1.5 text-[12.5px] text-ink">
                    <ShieldCheck size={14} aria-hidden="true" /> Amounts are hidden on screen.
                  </p>
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input type="radio" name="pdf-amounts" checked={!showAmounts} onChange={() => setShowAmounts(false)} />
                    Hide amounts in the PDF
                  </label>
                  <label className="flex items-center gap-2 text-[13px] text-ink">
                    <input
                      type="radio"
                      name="pdf-amounts"
                      checked={showAmounts}
                      onChange={() => {
                        setShowAmounts(true);
                        setAmountsConfirmed(false);
                      }}
                    />
                    Show amounts in the PDF
                  </label>
                  {showAmounts && (
                    <label className="ml-6 flex items-start gap-2 rounded-lg bg-amber-soft px-2.5 py-2 text-[12.5px] text-ink">
                      <input type="checkbox" className="mt-0.5" checked={amountsConfirmed} onChange={(e) => setAmountsConfirmed(e.target.checked)} />
                      I understand the PDF will show every amount, even though they are hidden on screen.
                    </label>
                  )}
                </div>
              )}
            </fieldset>

            {error && (
              <p role="alert" className="text-[12.5px] text-over">
                {error}
              </p>
            )}
            {done && (
              <p role="status" className="text-[12.5px] text-under">
                {done}
              </p>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
              {done ? 'Done' : 'Cancel'}
            </button>
            <button
              type="button"
              onClick={() => void create()}
              disabled={!canCreate}
              className="press inline-flex items-center gap-1.5 rounded-full bg-brand-gradient px-4 py-2 text-[13px] font-medium text-on-cta shadow-card disabled:opacity-50"
            >
              <FileDown size={14} aria-hidden="true" />
              {busy ? 'Creating…' : 'Create PDF'}
            </button>
          </div>
        </>
      )}
    </Sheet>
  );
}
