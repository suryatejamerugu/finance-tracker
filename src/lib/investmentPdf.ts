import { statementModel, type InvestmentData } from './investments';
import { getPrefs } from './prefs';
import { todayISO } from './money';

/** Builds and downloads an investment statement (one platform or all), entirely on the device. Nothing is uploaded. */
export async function exportInvestmentStatement(
  data: InvestmentData,
  opts: { platformId: string | null; from: string; to: string; locale: string; hidden: boolean },
): Promise<void> {
  const [{ renderInvestmentStatementPdf }, { loadPdfFonts }] = await Promise.all([import('./exportPdf'), import('./pdfFonts')]);
  const fonts = await loadPdfFonts();
  const theme = getPrefs().theme;
  const model = statementModel(data, opts);
  const doc = renderInvestmentStatementPdf(
    model,
    { theme: theme === 'pearl' || theme === 'emerald' ? theme : 'midnight', paper: /^en-(US|CA)$/.test(opts.locale) ? 'letter' : 'a4', locale: opts.locale, redact: opts.hidden },
    fonts,
  );
  doc.save(`${model.title.replace(/[^\p{L}\p{N}]+/gu, '-').toLowerCase()}-investment-statement-${todayISO()}.pdf`);
}
