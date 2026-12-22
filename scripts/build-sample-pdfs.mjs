// Writes sample PDF reports to docs/sample-pdfs from the demo data set
// (src/lib/demoSeed.ts, all fictional). Run: node scripts/build-sample-pdfs.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from '../tests/_load.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { buildDemoSnapshot } = load(join(root, 'src/lib/demoSeed.ts'));
const { buildReport, periodLabel } = load(join(root, 'src/lib/pdfReport.ts'));
const { renderReportPdf } = load(join(root, 'src/lib/exportPdf.ts'));

const today = '2026-12-22';
const snap = buildDemoSnapshot(today);
const data = snap.data ?? snap;
const fonts = {
  regular: readFileSync(join(root, 'src/assets/fonts/Inter-Regular-pdf.ttf')).toString('base64'),
  semibold: readFileSync(join(root, 'src/assets/fonts/Inter-SemiBold-pdf.ttf')).toString('base64'),
};
const out = join(root, 'docs/sample-pdfs');
mkdirSync(out, { recursive: true });
const ALL = ['summary', 'charts', 'budgets', 'statement', 'review'];
const samples = [
  ['month-midnight-a4', { from: '2026-11-01', to: '2026-11-30' }, 'USD', 'midnight', 'a4', false],
  ['month-in-progress-pearl-letter', { from: '2026-12-01', to: '2026-12-31' }, 'USD', 'pearl', 'letter', false],
  ['six-months-emerald-a4', { from: '2026-07-01', to: '2026-12-31' }, 'USD', 'emerald', 'a4', false],
  ['six-months-print-letter-amounts-hidden', { from: '2026-07-01', to: '2026-12-31' }, 'USD', 'print', 'letter', true],
  ['month-inr-midnight-a4', { from: '2026-11-01', to: '2026-11-30' }, 'INR', 'midnight', 'a4', false],
];
for (const [name, period, currency, theme, paper, redact] of samples) {
  const model = buildReport(data, { period, currency, homeCurrency: 'USD', today });
  const doc = renderReportPdf(
    model,
    { theme, paper, sections: ALL, locale: 'en-US', periodLabel: periodLabel(period), redact, generatedAt: new Date(`${today}T12:00:00Z`) },
    fonts,
  );
  writeFileSync(join(out, `${name}.pdf`), Buffer.from(doc.output('arraybuffer')));
  console.log(`${name}.pdf  ${doc.getNumberOfPages()} pages`);
}
