import type { LoanUIData } from '../components/loans/shared';
import type { LoanLedgerRow, LoanSummary } from './loans';
import { PAYER_TERMS_LABELS } from './loans';
import { getPrefs } from './prefs';
import { todayISO } from './money';

/** Builds and downloads one loan's PDF statement, entirely on the device. */
export async function exportLoanStatement(summary: LoanSummary, data: LoanUIData, opts: { locale: string; hidden: boolean }): Promise<void> {
  const [{ renderLoanStatementPdf }, { loadPdfFonts }] = await Promise.all([import('./exportPdf'), import('./pdfFonts')]);
  const fonts = await loadPdfFonts();
  const theme = getPrefs().theme;
  const names = new Map(data.accounts.map((a) => [a.id, a.name]));
  const describe = (r: LoanLedgerRow) => {
    if (r.kind === 'disbursement') return r.sourceAccountId ? `To ${names.get(r.sourceAccountId) ?? 'an account'}` : r.recipient ? `To ${r.recipient}` : '';
    if (r.kind !== 'payment') return r.name;
    if (r.source === 'third_party') return `Paid by ${r.payer || 'someone else'}${r.payerTerms ? ` (${PAYER_TERMS_LABELS[r.payerTerms].toLowerCase()})` : ''}`;
    if (r.source === 'untracked') return 'From an account not tracked here';
    const from = names.get(r.sourceAccountId ?? '') ?? 'Account';
    if (r.record === 'manual') return r.sourceAmount != null && r.sourceCurrency ? `From ${from} (for the record), paid ${(r.sourceAmount / 100).toFixed(2)} ${r.sourceCurrency}` : `From ${from} (for the record)`;
    return r.sourceAmount != null && r.sourceCurrency ? `From ${from}, sent ${(r.sourceAmount / 100).toFixed(2)} ${r.sourceCurrency}` : `From ${from}`;
  };
  const doc = renderLoanStatementPdf(
    summary,
    { theme: theme === 'pearl' || theme === 'emerald' ? theme : 'midnight', paper: /^en-(US|CA)$/.test(opts.locale) ? 'letter' : 'a4', locale: opts.locale, redact: opts.hidden },
    fonts,
    describe,
  );
  doc.save(`${summary.account.name.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-statement-${todayISO()}.pdf`);
}
