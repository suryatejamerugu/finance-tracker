import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { Cents, ISODate } from '../types';
import { MARK } from '../brand/mark';
import { CATEGORY_KIND_LABELS } from './accounting';
import { formatMoney } from './money';
import type { ReportModel, StatementRow } from './pdfReport';
import type { LoanLedgerRow, LoanSummary } from './loans';
import type { StatementModel } from './investments';
import { RECORD_LABELS } from './investments';
import { ledgerStatus } from './loans';
import type { PdfPaper, PdfSection, PdfTheme } from './pdfOptions';

/**
 * Draws a ReportModel (lib/pdfReport.ts) as a PDF, entirely in the browser.
 * Text is real text (selectable and searchable), charts are vector shapes,
 * and an embedded subset of Inter covers $, ₹, → and −. Nothing is uploaded.
 */

export type { PdfTheme, PdfPaper, PdfSection } from './pdfOptions';
export { PDF_THEMES, PDF_SECTIONS } from './pdfOptions';

export interface PdfFonts {
  /** Base64 TrueType data. */
  regular: string;
  semibold: string;
}

export interface PdfRenderOptions {
  theme: PdfTheme;
  paper: PdfPaper;
  sections: PdfSection[];
  locale: string;
  /** e.g. "January 2027". */
  periodLabel: string;
  /** Shown only when the person chose to include it. */
  identity?: string | null;
  /** Replace every amount with dots (privacy mode). */
  redact: boolean;
  /** Describes the Full history filters when the statement was limited to them. */
  filterLabel?: string | null;
  /** Fixed "generated" time, for repeatable output in tests. */
  generatedAt?: Date;
}

type RGB = [number, number, number];
/** '#rrggbb' or '#rgb' to RGB; anything else (an imported or missing color) becomes gray rather than breaking the PDF. */
export function hex(h: string | null | undefined): RGB {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec((h ?? '').trim());
  if (!m) return [154, 157, 163];
  const v = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  return [parseInt(v.slice(0, 2), 16), parseInt(v.slice(2, 4), 16), parseInt(v.slice(4, 6), 16)];
}

interface Palette {
  band: RGB | null;
  bandInk: RGB;
  bandMuted: RGB;
  ring1: RGB;
  ring2: RGB;
  accent: RGB;
  income: RGB;
  spending: RGB;
  headFill: RGB;
  headInk: RGB;
  zebra: RGB | null;
  tile: RGB;
  over: RGB;
  near: RGB;
  under: RGB;
  /** Category colors are used for bars unless the theme is grayscale. */
  categoryColors: boolean;
}

const PALETTES: Record<PdfTheme, Palette> = {
  midnight: {
    band: hex('#0d1020'),
    bandInk: hex('#f8fafc'),
    bandMuted: hex('#c4b5fd'),
    ring1: hex('#8b5cf6'),
    ring2: hex('#22d3ee'),
    accent: hex('#7c3aed'),
    income: hex('#0891b2'),
    spending: hex('#7c3aed'),
    headFill: hex('#1e1b4b'),
    headInk: hex('#ffffff'),
    zebra: hex('#f6f5ff'),
    tile: hex('#f6f5ff'),
    over: hex('#be123c'),
    near: hex('#b45309'),
    under: hex('#047857'),
    categoryColors: true,
  },
  pearl: {
    band: hex('#eef2ff'),
    bandInk: hex('#0f172a'),
    bandMuted: hex('#4f46e5'),
    ring1: hex('#6366f1'),
    ring2: hex('#0f9488'),
    accent: hex('#4f46e5'),
    income: hex('#0f9488'),
    spending: hex('#4f46e5'),
    headFill: hex('#e0e7ff'),
    headInk: hex('#1e1b4b'),
    zebra: hex('#f8fafc'),
    tile: hex('#f8fafc'),
    over: hex('#be123c'),
    near: hex('#92400e'),
    under: hex('#047857'),
    categoryColors: true,
  },
  emerald: {
    band: hex('#071510'),
    bandInk: hex('#f4f1e6'),
    bandMuted: hex('#d5bd7a'),
    ring1: hex('#10b981'),
    ring2: hex('#d5bd7a'),
    accent: hex('#047857'),
    income: hex('#059669'),
    spending: hex('#a16207'),
    headFill: hex('#064e3b'),
    headInk: hex('#ffffff'),
    zebra: hex('#f3faf6'),
    tile: hex('#f3faf6'),
    over: hex('#be123c'),
    near: hex('#92400e'),
    under: hex('#047857'),
    categoryColors: true,
  },
  print: {
    band: null,
    bandInk: hex('#000000'),
    bandMuted: hex('#404040'),
    ring1: hex('#000000'),
    ring2: hex('#666666'),
    accent: hex('#000000'),
    income: hex('#9a9a9a'),
    spending: hex('#262626'),
    headFill: hex('#ffffff'),
    headInk: hex('#000000'),
    zebra: null,
    tile: hex('#ffffff'),
    over: hex('#000000'),
    near: hex('#000000'),
    under: hex('#000000'),
    categoryColors: false,
  },
};

const INK: RGB = [17, 24, 39];
const MUTED: RGB = [75, 85, 99];
const FAINT: RGB = [107, 114, 128];
const RULE: RGB = [209, 213, 219];
const HIDDEN = '•••';

type Doc = jsPDF & { lastAutoTable?: { finalY: number } };

/** Glyphs Helvetica can't draw, for when the embedded font couldn't be loaded. */
const ASCII_FALLBACK: Array<[RegExp, string]> = [
  [/₹/g, 'Rs '],
  [/→/g, 'to'],
  [/−/g, '-'],
  [/[^\x20-\x7e\u00a0-\u00ff•…–—‘’“”€£¥]/g, '?'],
];

export function renderReportPdf(model: ReportModel, opts: PdfRenderOptions, fonts: PdfFonts | null): jsPDF {
  const P = PALETTES[opts.theme];
  const doc = new jsPDF({ unit: 'mm', format: opts.paper, compress: true }) as Doc;
  const FONT = fonts ? 'Inter' : 'helvetica';
  if (fonts) {
    doc.addFileToVFS('Inter-Regular.ttf', fonts.regular);
    doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');
    doc.addFileToVFS('Inter-SemiBold.ttf', fonts.semibold);
    doc.addFont('Inter-SemiBold.ttf', 'Inter', 'bold');
  }
  const t = (s: string) => (fonts ? s : ASCII_FALLBACK.reduce((acc, [re, r]) => acc.replace(re, r), s));
  const MINUS = fonts ? '−' : '-';

  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const TOP = 24;
  const BOTTOM = H - 18;
  const CW = W - 2 * M;
  const { currency, locale } = { currency: model.currency, locale: opts.locale };
  const sections = new Set(opts.sections);

  const moneyAbs = (c: Cents) => (opts.redact ? HIDDEN : t(formatMoney(Math.abs(c), { currency, locale })));
  const moneySigned = (c: Cents) => (opts.redact ? HIDDEN : c < 0 ? `${MINUS}${moneyAbs(c)}` : c > 0 ? `+${moneyAbs(c)}` : moneyAbs(0));
  const moneyPlain = (c: Cents) => (opts.redact ? HIDDEN : c < 0 ? `${MINUS}${moneyAbs(c)}` : moneyAbs(c));
  const compact = (c: Cents) =>
    t(new Intl.NumberFormat(locale, { style: 'currency', currency, notation: 'compact', minimumFractionDigits: 0, maximumFractionDigits: 1 }).format(c / 100));
  const dateFmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const day = (iso: ISODate) => dateFmt.format(new Date(`${iso}T00:00:00Z`));
  const monthShort = (m: string) =>
    new Intl.DateTimeFormat(locale, { month: 'short', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`)) +
    (model.months.length > 12 || model.months[0]?.month.slice(0, 4) !== model.months[model.months.length - 1]?.month.slice(0, 4) ? ` ${m.slice(2, 4)}` : '');

  const font = (style: 'normal' | 'bold', size: number, color: RGB = INK) => {
    doc.setFont(FONT, style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const text = (s: string, x: number, y: number, o?: Parameters<jsPDF['text']>[3]) => doc.text(t(s), x, y, o);
  const opacity = (o: number) => doc.setGState(new (doc as unknown as { GState: new (p: { opacity: number }) => unknown }).GState({ opacity: o }) as never);

  let y = 0;
  const ensure = (need: number) => {
    if (y + need > BOTTOM) {
      doc.addPage();
      y = TOP;
    }
  };
  const para = (s: string, size = 8.5, color: RGB = MUTED, gap = 1.6) => {
    font('normal', size, color);
    const lines = doc.splitTextToSize(t(s), CW) as string[];
    const lh = size * 0.42;
    ensure(lines.length * lh + gap);
    doc.text(lines, M, y);
    y += lines.length * lh + gap;
  };
  const heading = (title: string, need = 30) => {
    ensure(need);
    font('bold', 13, INK);
    text(title, M, y);
    doc.setFillColor(...P.accent);
    doc.rect(M, y + 2, 10, 0.8, 'F');
    y += 9;
  };

  /* ------------------------------- Masthead ------------------------------ */
  const generated = (opts.generatedAt ?? new Date()).toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });
  const BAND = 40;
  if (P.band) {
    doc.setFillColor(...P.band);
    doc.rect(0, 0, W, BAND, 'F');
  } else {
    doc.setDrawColor(0);
    doc.setLineWidth(0.4);
    doc.line(M, BAND, W - M, BAND);
  }
  drawMark(doc, M, 10, 17, P, opacity);
  font('bold', 9.5, P.bandMuted);
  text('Finance Tracker', M + 22, 15);
  font('bold', 19, P.bandInk);
  text('Financial report', M + 22, 24.5);
  font('normal', 10, P.bandInk);
  text(`${opts.periodLabel} · ${currency}`, M + 22, 31);
  font('normal', 8, P.bandMuted);
  text(`Generated ${generated}`, W - M, 15, { align: 'right' });
  if (opts.identity) text(`Prepared for ${opts.identity}`, W - M, 20, { align: 'right' });
  y = BAND + 9;

  if (model.notStarted || model.incomplete) {
    const msg = model.notStarted
      ? 'This period has not started yet, so there is nothing to report.'
      : `In progress. This period runs to ${day(model.period.to)}. Figures include entries through ${day(model.today)} and will change.`;
    const print = opts.theme === 'print';
    font('normal', 8.5, print ? INK : [120, 53, 15]);
    const lines = doc.splitTextToSize(t(msg), CW - 8) as string[];
    const h = lines.length * 3.6 + 4.4;
    doc.setFillColor(...((print ? [255, 255, 255] : [254, 243, 199]) as RGB));
    doc.setDrawColor(...((print ? [0, 0, 0] : [245, 158, 11]) as RGB));
    doc.setLineWidth(0.3);
    doc.roundedRect(M, y - 4.5, CW, h, 1.5, 1.5, 'FD');
    doc.text(lines, M + 4, y);
    y += h + 3;
  }

  /* -------------------------------- Summary ------------------------------ */
  const T = model.totals;
  if (sections.has('summary')) {
    heading('Summary', 90);
    const tiles: Array<[string, string, string]> = [
      ['Earned income', moneyAbs(T.income), 'Salary and other earned income'],
      ['Spending', moneyPlain(T.spending), 'Purchases, interest and fees, after refunds'],
      ['Income − spending', moneySigned(T.net), 'Not the same as money saved'],
      ['Cash in', moneyAbs(T.cashIn), 'Into bank and cash accounts'],
      ['Cash out', moneyAbs(T.cashOut), 'Out of bank and cash accounts'],
      ['Net cash movement', moneySigned(T.netCash), 'Cash in minus cash out'],
      ['Moved to savings', moneyAbs(T.savings), 'Transfers to savings and investments'],
      ['Debt payments', moneyAbs(T.debtPayments), 'Card and loan payments'],
      ['Refunds and credits', moneyAbs(T.credits), 'Already subtracted from spending'],
    ];
    const gap = 4;
    const tw = (CW - 2 * gap) / 3;
    const th = 21;
    tiles.forEach(([label, value, sub], i) => {
      const x = M + (i % 3) * (tw + gap);
      const ty = y + Math.floor(i / 3) * (th + gap);
      doc.setFillColor(...P.tile);
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.25);
      doc.roundedRect(x, ty, tw, th, 2, 2, 'FD');
      font('normal', 7.5, MUTED);
      text(label, x + 4, ty + 6);
      font('bold', 13.5, INK);
      text(value, x + 4, ty + 13);
      font('normal', 6.8, FAINT);
      text(sub, x + 4, ty + 18);
    });
    y += 3 * (th + gap) + 3;

    para(
      'Income − spending is earned income minus spending. It is not the amount you saved. Moved to savings shows money you actually transferred to savings and investment accounts.',
    );
    para('Transfers between your own accounts and credit card payments are not income or spending. Card purchases count as spending on the day you buy.');
    if (model.otherCurrencies.length)
      para(`This report covers ${currency} only. There is also activity in ${model.otherCurrencies.join(', ')} in this period. Export it separately.`);
    if (model.filtered)
      para(`The statement includes only entries that matched your Full history filters${opts.filterLabel ? ` (${opts.filterLabel})` : ''}. Totals cover the whole period.`);
    if (opts.redact) para('Amounts are hidden in this report.');
    y += 3;
  }

  /* -------------------------------- Charts ------------------------------- */
  // A by-month chart needs at least two months to say anything.
  if (sections.has('charts') && model.months.length > 1) {
    heading('Income and spending by month', 80);
    const ch = 58;
    const hasData = model.months.some((m) => m.income > 0 || m.spending > 0);
    if (!hasData) {
      para('No income or spending in this period.', 9);
    } else {
      // Legend
      const legend: Array<[string, RGB]> = [
        ['Income', P.income],
        ['Spending', P.spending],
      ];
      let lx = W - M;
      font('normal', 7.5, MUTED);
      for (const [label, color] of legend.reverse()) {
        const w = doc.getTextWidth(label);
        text(label, lx - w, y - 6.2);
        doc.setFillColor(...color);
        doc.rect(lx - w - 4.5, y - 8.6, 3, 3, 'F');
        lx -= w + 10;
      }
      const max = Math.max(1, ...model.months.map((m) => Math.max(m.income, m.spending)));
      const step = niceStep(max / 4);
      const top = Math.ceil(max / step) * step;
      const axisW = opts.redact ? 2 : 16;
      const x0 = M + axisW;
      const pw = CW - axisW;
      const yBase = y + ch;
      font('normal', 6.8, FAINT);
      doc.setLineWidth(0.15);
      for (let v = 0; v <= top + 1; v += step) {
        const gy = yBase - (v / top) * ch;
        doc.setDrawColor(...(v === 0 ? ([156, 163, 175] as RGB) : RULE));
        doc.line(x0, gy, W - M, gy);
        if (!opts.redact) doc.text(compact(v), x0 - 2, gy + 1, { align: 'right' });
      }
      const n = model.months.length;
      const slot = pw / n;
      const bw = Math.min(9, (slot * 0.7) / 2);
      const every = Math.ceil(n / 14);
      model.months.forEach((m, i) => {
        const cx = x0 + slot * i + slot / 2;
        const hi = (Math.max(0, m.income) / top) * ch;
        const hs = (Math.max(0, m.spending) / top) * ch;
        doc.setFillColor(...P.income);
        if (hi > 0) doc.rect(cx - bw, yBase - hi, bw, hi, 'F');
        doc.setFillColor(...P.spending);
        if (hs > 0) doc.rect(cx, yBase - hs, bw, hs, 'F');
        if (i % every === 0) {
          font('normal', 6.8, MUTED);
          text(monthShort(m.month), cx, yBase + 4, { align: 'center' });
        }
      });
      y = yBase + 12;
    }
  }

  if (sections.has('charts')) {
    const cats = model.categories;
    heading('Spending by category', 40);
    if (!cats.length) {
      para('No spending in this period.', 9);
    } else {
      const shown = cats.slice(0, 9);
      const rest = cats.slice(9).reduce((s, c) => s + c.spending, 0);
      const rows = rest > 0 ? [...shown, { id: 'other', name: `${cats.length - 9} more categories`, color: '#9A9DA3', spending: rest }] : shown;
      const total = cats.reduce((s, c) => s + c.spending, 0);
      const max = Math.max(...rows.map((r) => r.spending));
      const labelW = 46;
      const valueW = opts.redact ? 0 : 38;
      const barW = CW - labelW - valueW - 4;
      for (const r of rows) {
        ensure(7);
        font('normal', 8, INK);
        text(clip(doc, t(r.name), labelW - 2), M, y + 2.6);
        const w = Math.max(0.6, (r.spending / max) * barW);
        doc.setFillColor(...(P.categoryColors ? hex(r.color) : P.spending));
        doc.roundedRect(M + labelW, y, w, 3.6, 0.8, 0.8, 'F');
        if (!opts.redact) {
          font('normal', 8, MUTED);
          text(`${moneyAbs(r.spending)}  ·  ${Math.round((r.spending / total) * 100)}%`, W - M, y + 2.6, { align: 'right' });
        }
        y += 6.4;
      }
      y += 4;
    }
  }

  /* -------------------------------- Budgets ------------------------------ */
  const tableBase = {
    margin: { top: TOP, bottom: H - BOTTOM, left: M, right: M },
    styles: { font: FONT, fontSize: 8, textColor: INK, lineColor: RULE, lineWidth: 0.1, cellPadding: 1.7, overflow: 'linebreak' as const },
    headStyles: { font: FONT, fontStyle: 'bold' as const, fillColor: P.headFill, textColor: P.headInk, lineWidth: opts.theme === 'print' ? 0.3 : 0.1 },
    alternateRowStyles: P.zebra ? { fillColor: P.zebra } : {},
    showHead: 'everyPage' as const,
    rowPageBreak: 'avoid' as const,
  };

  if (sections.has('budgets')) {
    heading('Budgets', 34);
    const rows = model.budgets;
    if (model.budgetMonths > 1 || model.partialMonths) {
      const parts: string[] = [];
      if (model.budgetMonths > 1) parts.push(`Budgets are monthly amounts times ${model.budgetMonths} months.`);
      if (model.partialMonths) parts.push('The period includes part of a month, but budgets count each month in full.');
      para(parts.join(' '));
    }
    if (!rows.length) {
      para('No budgets or category spending in this period.', 9);
    } else {
      const stateLabel = (r: (typeof rows)[number]) => {
        if (r.budget <= 0) return 'No budget';
        const pct = Math.round((r.spent / r.budget) * 100);
        return r.state === 'over' ? `${pct}% · Over` : `${pct}%`;
      };
      const left = (r: (typeof rows)[number]) =>
        r.budget <= 0 ? '' : r.spent > r.budget ? `Over by ${moneyAbs(r.spent - r.budget)}` : moneyAbs(r.budget - r.spent);
      const totSpent = rows.reduce((s, r) => s + r.spent, 0);
      const totBudget = rows.reduce((s, r) => s + r.budget, 0);
      autoTable(doc, {
        ...tableBase,
        startY: y,
        head: [['Category', 'Type', 'Spent', 'Budget', 'Left', 'Used']],
        body: rows.map((r) => [t(r.name), CATEGORY_KIND_LABELS[r.kind], moneyPlain(r.spent), r.budget > 0 ? moneyAbs(r.budget) : '', left(r), stateLabel(r)]),
        foot: [['All categories', '', moneyPlain(totSpent), totBudget > 0 ? moneyAbs(totBudget) : '', '', '']],
        footStyles: { font: FONT, fontStyle: 'bold', fillColor: [255, 255, 255], textColor: INK, lineWidth: { top: 0.3 } as never, lineColor: [156, 163, 175] },
        columnStyles: { 1: { cellWidth: 30 }, 2: { halign: 'right', cellWidth: 26 }, 3: { halign: 'right', cellWidth: 26 }, 4: { halign: 'right', cellWidth: 32 }, 5: { halign: 'right', cellWidth: 22 } },
        didParseCell: (d) => {
          if (d.section === 'head' && d.column.index >= 2) d.cell.styles.halign = 'right';
          if (d.section === 'foot' && d.column.index >= 2) d.cell.styles.halign = 'right';
          if (d.section !== 'body') return;
          const r = rows[d.row.index];
          if ((d.column.index === 5 || d.column.index === 4) && r.state === 'over') {
            d.cell.styles.textColor = P.over;
            d.cell.styles.fontStyle = 'bold';
          } else if (d.column.index === 5 && r.state === 'near') d.cell.styles.textColor = P.near;
        },
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }

  /* ------------------------------- Statement ----------------------------- */
  if (sections.has('investments') && model.investments.length) {
    heading('Investments', 40);
    para('Recorded cash put into and taken out of investment platforms in this period. These are not market values, gains or performance. Money moved into an investment is not spending (fees are), withdrawals are not income, and employer contributions are not your income.');
    const rows = model.investments;
    const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + f(r), 0);
    autoTable(doc, {
      ...tableBase,
      startY: y,
      head: [['Platform', 'Put in', 'From others', 'Withdrawn', 'Net in period', 'Net contributions to date']],
      body: rows.map((r) => [t(r.name), moneyAbs(r.period.putIn), r.period.fromOthers ? moneyAbs(r.period.fromOthers) : '', r.period.withdrawn ? moneyAbs(r.period.withdrawn) : '', moneyPlain(r.period.net), moneyPlain(r.netToDate)]),
      foot: rows.length > 1 ? [['All platforms', moneyAbs(sum((r) => r.period.putIn)), moneyAbs(sum((r) => r.period.fromOthers)), moneyAbs(sum((r) => r.period.withdrawn)), moneyPlain(sum((r) => r.period.net)), moneyPlain(sum((r) => r.netToDate))]] : undefined,
      footStyles: { font: FONT, fontStyle: 'bold', fillColor: [255, 255, 255], textColor: INK, lineWidth: { top: 0.3 } as never, lineColor: [156, 163, 175] },
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' } },
      didParseCell: (d) => {
        if ((d.section === 'head' || d.section === 'foot') && d.column.index >= 1) d.cell.styles.halign = 'right';
      },
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 4;
    const fees = sum((r) => r.period.fees);
    if (fees) para(`Investment fees in this period: ${moneyAbs(fees)}. Fees paid from a tracked account count as spending.`);
    y += 6;
  }

  if (sections.has('loans') && model.loans.length) {
    heading('Loans and repayments', 40);
    para('Recorded figures for this period. Principal repaid reduces what you owe and is not spending; only interest and fees count as spending. Payments made by someone else reduce the loan but are not your spending.');
    autoTable(doc, {
      ...tableBase,
      startY: y,
      head: [['Loan', 'Rate', 'Paid', 'Principal', 'Interest + fees', 'Owed at end', 'Next due']],
      body: model.loans.map((l) => [
        t(`${l.name}${l.lender ? `\n${l.lender}` : ''}${l.status !== 'Active' ? ` · ${l.status}` : ''}`),
        l.rate != null ? `${l.rate}%` : '',
        moneyAbs(l.paid),
        l.unsplit ? `${moneyAbs(l.principal)} + ${moneyAbs(l.unsplit)} unsplit` : moneyAbs(l.principal),
        moneyAbs(l.interest + l.fees),
        moneyAbs(Math.max(0, l.owed)),
        l.nextDue ? `${day(l.nextDue)}${l.nextAmount != null ? `\n${moneyAbs(l.nextAmount)}` : ''}` : '',
      ]),
      columnStyles: { 1: { halign: 'right', cellWidth: 14 }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { cellWidth: 26 } },
      didParseCell: (d) => {
        if (d.section === 'head' && d.column.index >= 1 && d.column.index <= 5) d.cell.styles.halign = 'right';
      },
    });
    y = (doc.lastAutoTable?.finalY ?? y) + 4;
    const others = model.loans.reduce((n, l) => n + l.paidByOthers, 0);
    const disbursed = model.loans.reduce((n, l) => n + l.disbursed, 0);
    if (others) para(`Paid by others in this period: ${moneyAbs(others)}.`);
    if (disbursed) para(`Disbursed in this period: ${moneyAbs(disbursed)}. Disbursements add to what you owe and are not income.`);
    y += 6;
  }

  if (sections.has('statement')) {
    heading('Transaction statement', 40);
    para(`+ money in or a credit.   ${MINUS} money out or a charge.   No sign: a move between your own accounts.`, 8, MUTED);
    para(`${model.statement.length} ${model.statement.length === 1 ? 'entry' : 'entries'}${model.filtered ? ' matching your filters' : ''}.`, 8, FAINT, 3);
    if (!model.statement.length) {
      para('No transactions in this period.', 9);
    } else {
      const amount = (r: StatementRow) => (opts.redact ? HIDDEN : `${r.sign === '-' ? MINUS : r.sign}${moneyAbs(r.amount)}`);
      autoTable(doc, {
        ...tableBase,
        startY: y,
        head: [['Date', 'Description', 'Type', 'Account', 'Category or source', 'Amount']],
        body: model.statement.map((r) => [
          day(r.date),
          t(r.name),
          r.reversed ? `${r.type} (reversed)` : r.type,
          t(r.account),
          t(r.category),
          amount(r),
        ]),
        styles: { ...tableBase.styles, fontSize: 7.6 },
        columnStyles: { 0: { cellWidth: 20 }, 2: { cellWidth: 23 }, 3: { cellWidth: 33 }, 4: { cellWidth: 33 }, 5: { halign: 'right', cellWidth: 24 } },
        didParseCell: (d) => {
          if (d.section === 'head' && d.column.index === 5) d.cell.styles.halign = 'right';
          if (d.section !== 'body') return;
          const r = model.statement[d.row.index];
          if (r.reversed) d.cell.styles.textColor = FAINT;
          else if (d.column.index === 5 && r.sign === '+' && opts.theme !== 'print') d.cell.styles.textColor = P.under;
        },
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }

  /* -------------------------------- Review ------------------------------- */
  if (sections.has('review')) {
    heading('Items to review', 30);
    if (!model.review.length) {
      para('Nothing to review in this period.', 9);
    } else {
      para('These entries may be recorded in a way that changes your totals. This report does not change them. Open each one in the app to check it.');
      autoTable(doc, {
        ...tableBase,
        startY: y,
        head: [['Date', 'Description', 'Amount', 'Why it is listed']],
        body: model.review.map((r) => [day(r.date), t(r.name), moneyAbs(r.amount), t(r.reason)]),
        columnStyles: { 0: { cellWidth: 21 }, 1: { cellWidth: 46 }, 2: { halign: 'right', cellWidth: 25 } },
        didParseCell: (d) => {
          if (d.section === 'head' && d.column.index === 2) d.cell.styles.halign = 'right';
        },
      });
      y = (doc.lastAutoTable?.finalY ?? y) + 10;
    }
  }

  /* ----------------------------- Page chrome ----------------------------- */
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    if (i > 1) {
      drawMark(doc, M, 8.2, 7, P, opacity);
      font('bold', 8.5, INK);
      text('Financial report', M + 9.5, 13);
      font('normal', 8.5, MUTED);
      text(`${opts.periodLabel} · ${currency}`, W - M, 13, { align: 'right' });
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.2);
      doc.line(M, 16.5, W - M, 16.5);
    }
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, H - 12, W - M, H - 12);
    font('normal', 7.5, FAINT);
    text(`Finance Tracker · ${opts.periodLabel} · ${currency}`, M, H - 7.5);
    text(`Page ${i} of ${pages}`, W - M, H - 7.5, { align: 'right' });
  }

  doc.setProperties({
    title: t(`Finance Tracker report, ${opts.periodLabel}, ${currency}`),
    subject: `Financial report in ${currency}`,
    creator: 'Finance Tracker',
    author: opts.identity ? t(opts.identity) : '',
  });
  doc.setLanguage(locale.startsWith('en') ? (locale as 'en-US') : 'en-US');
  return doc;
}

/** The orbital mark (src/brand/mark.ts) in vector shapes, size×size mm with its top-left at (x, y). */
function drawMark(doc: jsPDF, x: number, y: number, size: number, P: Palette, opacity: (o: number) => void): void {
  const s = size / 32;
  const cx = x + MARK.center.x * s;
  const cy = y + MARK.center.y * s;
  const ring = (rx: number, ry: number, deg: number) => {
    const th = (deg * Math.PI) / 180;
    const pts: Array<[number, number]> = [];
    for (let i = 0; i <= 72; i++) {
      const a = (i / 72) * Math.PI * 2;
      const ex = rx * s * Math.cos(a);
      const ey = ry * s * Math.sin(a);
      pts.push([cx + ex * Math.cos(th) - ey * Math.sin(th), cy + ex * Math.sin(th) + ey * Math.cos(th)]);
    }
    const deltas = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
    doc.lines(deltas, pts[0][0], pts[0][1], [1, 1], 'S', true);
  };
  opacity(0.28);
  doc.setFillColor(...P.ring1);
  doc.circle(cx, cy, MARK.bloom.r * s * 1.1, 'F');
  opacity(MARK.backRing.opacity);
  doc.setDrawColor(...P.ring2);
  doc.setLineWidth(MARK.backRing.stroke * s);
  ring(MARK.backRing.rx, MARK.backRing.ry, MARK.backRing.rotate);
  opacity(1);
  doc.setDrawColor(...P.ring1);
  doc.setLineWidth(MARK.frontRing.stroke * s);
  ring(MARK.frontRing.rx, MARK.frontRing.ry, MARK.frontRing.rotate);
  doc.setFillColor(...P.ring2);
  doc.circle(cx, cy, MARK.core.r * s, 'F');
  opacity(0.75);
  doc.setFillColor(255, 255, 255);
  doc.circle(cx - MARK.core.r * s * 0.3, cy - MARK.core.r * s * 0.35, MARK.core.r * s * 0.38, 'F');
  opacity(1);
  doc.setFillColor(...P.ring2);
  doc.circle(x + MARK.satellite.x * s, y + MARK.satellite.y * s, MARK.satellite.r * s, 'F');
}

function niceStep(raw: number): number {
  const pow = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const n = raw / pow;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * pow;
}

function clip(doc: jsPDF, s: string, width: number): string {
  if (doc.getTextWidth(s) <= width) return s;
  let out = s;
  while (out.length > 1 && doc.getTextWidth(`${out}…`) > width) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

/* ---------------------------- Loan statement ---------------------------- */

export interface LoanStatementOptions {
  theme: PdfTheme;
  paper: PdfPaper;
  locale: string;
  redact: boolean;
  generatedAt?: Date;
}

/**
 * A one-loan statement in the same visual language as the report: the
 * recorded position first, then every payment, disbursement and charge with
 * its principal / interest / fee split and the principal owed after it.
 * Estimates (payoff date) are labeled as such.
 */
export function renderLoanStatementPdf(summary: LoanSummary, opts: LoanStatementOptions, fonts: PdfFonts | null, describeSource: (r: LoanLedgerRow) => string): jsPDF {
  const P = PALETTES[opts.theme];
  const doc = new jsPDF({ unit: 'mm', format: opts.paper, compress: true }) as Doc;
  const FONT = fonts ? 'Inter' : 'helvetica';
  if (fonts) {
    doc.addFileToVFS('Inter-Regular.ttf', fonts.regular);
    doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');
    doc.addFileToVFS('Inter-SemiBold.ttf', fonts.semibold);
    doc.addFont('Inter-SemiBold.ttf', 'Inter', 'bold');
  }
  const t = (s: string) => (fonts ? s : ASCII_FALLBACK.reduce((acc, [re, r]) => acc.replace(re, r), s));
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const TOP = 24;
  const CW = W - 2 * M;
  const { currency } = summary;
  const { locale } = opts;
  const money = (c: Cents | null | undefined) => (c == null ? '' : opts.redact ? HIDDEN : t(formatMoney(c, { currency, locale })));
  const dateFmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const day = (iso: ISODate | null | undefined) => (iso ? dateFmt.format(new Date(`${iso}T00:00:00Z`)) : '');
  const font = (style: 'normal' | 'bold', size: number, color: RGB = INK) => {
    doc.setFont(FONT, style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const text = (s: string, x: number, y: number, o?: Parameters<jsPDF['text']>[3]) => doc.text(t(s), x, y, o);
  const opacity = (o: number) => doc.setGState(new (doc as unknown as { GState: new (p: { opacity: number }) => unknown }).GState({ opacity: o }) as never);
  const generated = (opts.generatedAt ?? new Date()).toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });

  const BAND = 40;
  if (P.band) {
    doc.setFillColor(...P.band);
    doc.rect(0, 0, W, BAND, 'F');
  } else {
    doc.setDrawColor(0);
    doc.setLineWidth(0.4);
    doc.line(M, BAND, W - M, BAND);
  }
  drawMark(doc, M, 10, 17, P, opacity);
  font('bold', 9.5, P.bandMuted);
  text('Finance Tracker · Loan statement', M + 22, 15);
  font('bold', 19, P.bandInk);
  text(clip(doc, t(summary.account.name), CW - 70), M + 22, 24.5);
  font('normal', 10, P.bandInk);
  text([summary.loan.lender, currency, summary.loan.accountRef].filter(Boolean).join(' · '), M + 22, 31);
  font('normal', 8, P.bandMuted);
  text(`Generated ${generated}`, W - M, 15, { align: 'right' });
  let y = BAND + 9;

  const s = summary;
  const tiles: Array<[string, string, string]> = [
    [s.unconfirmed.count ? 'Principal owed (unconfirmed)' : 'Principal owed', money(Math.max(0, s.outstanding)), s.totalOwed.includesAccrued ? `Known total ${money(s.totalOwed.amount)}` : 'Recorded'],
    s.account.openingDate
      ? ['Paid since tracking', money(s.lifetime.since.paid), `${s.lifetime.since.payments} ${s.lifetime.since.payments === 1 ? 'payment' : 'payments'} · before: ${money(s.lifetime.before.paid)}`]
      : ['Paid so far', money(s.lifetime.all.paid), `${s.lifetime.all.payments} ${s.lifetime.all.payments === 1 ? 'payment' : 'payments'}`],
    ['Principal repaid (recorded)', money(s.lifetime.all.principal), s.lifetime.all.unallocated ? `${money(s.lifetime.all.unallocated)} not assigned` : 'Lifetime, recorded'],
    ['Interest and fees (recorded)', money(s.lifetime.all.interest + s.lifetime.all.fees), 'Lifetime, recorded'],
    ['Rate now', s.rate != null ? `${s.rate}% ${s.loan.rateType}` : 'Not set', s.loan.benchmark || ''],
    ['Estimated payoff', s.payoff?.payoffDate ? day(s.payoff.payoffDate) : '—', 'Estimate, not a lender figure'],
  ];
  const gap = 4;
  const tw = (CW - 2 * gap) / 3;
  const th = 21;
  tiles.forEach(([label, value, sub], i) => {
    const x = M + (i % 3) * (tw + gap);
    const ty = y + Math.floor(i / 3) * (th + gap);
    doc.setFillColor(...P.tile);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.25);
    doc.roundedRect(x, ty, tw, th, 2, 2, 'FD');
    font('normal', 7.5, MUTED);
    text(label, x + 4, ty + 6);
    font('bold', 13, INK);
    text(clip(doc, t(value), tw - 8), x + 4, ty + 13);
    font('normal', 6.8, FAINT);
    text(clip(doc, t(sub), tw - 8), x + 4, ty + 18);
  });
  y += 2 * (th + gap) + 4;

  const notes: string[] = [];
  if (s.account.openingDate) notes.push(`Tracking started from the balance on ${day(s.account.openingDate)}. Payments on or before that date are already in the opening balance unless marked as lowering it. Lifetime figures include only payments recorded, entered or linked here.`);
  if (s.tracked.paidByOthers) notes.push(`Paid by others: ${money(s.tracked.paidByOthers)}.`);
  if (opts.redact) notes.push('Amounts are hidden in this statement.');
  font('normal', 8.5, MUTED);
  for (const n of notes) {
    const lines = doc.splitTextToSize(t(n), CW) as string[];
    doc.text(lines, M, y);
    y += lines.length * 3.6 + 1.6;
  }
  y += 2;

  const status = (r: LoanLedgerRow) => {
    const st = ledgerStatus(r);
    const extra = r.kind === 'payment' && r.unallocated > 0 && r.principalConfirmed ? `${money(r.unallocated)} not assigned` : '';
    return [st === 'Recorded' ? '' : st, r.record === 'manual' ? 'Entered by hand' : r.record === 'link' ? 'Linked transaction' : '', extra].filter(Boolean).join(' · ');
  };
  const kind = (r: LoanLedgerRow) => (r.kind === 'payment' ? 'Payment' : r.kind === 'disbursement' ? 'Disbursement' : r.kind === 'charge' ? 'Added to balance' : 'Adjustment');
  autoTable(doc, {
    margin: { top: TOP, bottom: 18, left: M, right: M },
    styles: { font: FONT, fontSize: 7.6, textColor: INK, lineColor: RULE, lineWidth: 0.1, cellPadding: 1.5, overflow: 'linebreak' as const },
    headStyles: { font: FONT, fontStyle: 'bold' as const, fillColor: P.headFill, textColor: P.headInk },
    alternateRowStyles: P.zebra ? { fillColor: P.zebra } : {},
    showHead: 'everyPage' as const,
    rowPageBreak: 'avoid' as const,
    startY: y,
    head: [['Date', 'Entry', 'Total', 'Principal', 'Interest', 'Fees', 'Principal after', 'Notes']],
    body: s.ledger.map((r) => [
      day(r.date),
      t(`${kind(r)}${r.dueDate ? ` (due ${day(r.dueDate)})` : ''}\n${describeSource(r)}`),
      money(r.amount),
      r.kind === 'payment' ? (r.principalConfirmed ? money(r.principal) : '?') : '',
      r.kind === 'payment' ? (r.interest != null ? money(r.interest) : '?') : '',
      r.kind === 'payment' ? (r.fees != null ? money(r.fees) : '?') : '',
      money(r.balanceAfter),
      t([status(r), r.reference, r.note].filter(Boolean).join(' · ')),
    ]),
    columnStyles: { 0: { cellWidth: 20 }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right' }, 7: { cellWidth: 34 } },
    didParseCell: (d) => {
      if (d.section === 'head' && d.column.index >= 2 && d.column.index <= 6) d.cell.styles.halign = 'right';
    },
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, H - 12, W - M, H - 12);
    font('normal', 7.5, FAINT);
    text(`Finance Tracker · ${summary.account.name} · ${currency}`, M, H - 7.5);
    text(`Page ${i} of ${pages}`, W - M, H - 7.5, { align: 'right' });
  }
  return doc;
}

/* ------------------------- Investment statement ------------------------- */

/**
 * An investment statement in the same visual language: recorded money put in
 * and taken out per currency, then every activity. Says plainly that these
 * are recorded cash amounts, not market value or performance.
 */
export function renderInvestmentStatementPdf(model: StatementModel, opts: LoanStatementOptions, fonts: PdfFonts | null): jsPDF {
  const P = PALETTES[opts.theme];
  const doc = new jsPDF({ unit: 'mm', format: opts.paper, compress: true }) as Doc;
  const FONT = fonts ? 'Inter' : 'helvetica';
  if (fonts) {
    doc.addFileToVFS('Inter-Regular.ttf', fonts.regular);
    doc.addFont('Inter-Regular.ttf', 'Inter', 'normal');
    doc.addFileToVFS('Inter-SemiBold.ttf', fonts.semibold);
    doc.addFont('Inter-SemiBold.ttf', 'Inter', 'bold');
  }
  const t = (s: string) => (fonts ? s : ASCII_FALLBACK.reduce((acc, [re, r]) => acc.replace(re, r), s));
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 16;
  const TOP = 24;
  const CW = W - 2 * M;
  const { locale } = opts;
  const money = (c: Cents | null | undefined, currency: string) => (c == null ? '' : opts.redact ? HIDDEN : t(formatMoney(c, { currency, locale })));
  const dateFmt = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  const day = (iso: ISODate | null | undefined) => (iso ? dateFmt.format(new Date(`${iso}T00:00:00Z`)) : '');
  const font = (style: 'normal' | 'bold', size: number, color: RGB = INK) => {
    doc.setFont(FONT, style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const text = (s: string, x: number, y: number, o?: Parameters<jsPDF['text']>[3]) => doc.text(t(s), x, y, o);
  const opacity = (o: number) => doc.setGState(new (doc as unknown as { GState: new (p: { opacity: number }) => unknown }).GState({ opacity: o }) as never);
  const generated = (opts.generatedAt ?? new Date()).toLocaleDateString(locale, { month: 'long', day: 'numeric', year: 'numeric' });

  const BAND = 40;
  if (P.band) {
    doc.setFillColor(...P.band);
    doc.rect(0, 0, W, BAND, 'F');
  } else {
    doc.setDrawColor(0);
    doc.setLineWidth(0.4);
    doc.line(M, BAND, W - M, BAND);
  }
  drawMark(doc, M, 10, 17, P, opacity);
  font('bold', 9.5, P.bandMuted);
  text('Finance Tracker · Investment statement', M + 22, 15);
  font('bold', 19, P.bandInk);
  text(clip(doc, t(model.title), CW - 70), M + 22, 24.5);
  font('normal', 10, P.bandInk);
  const range = model.from || model.to ? `${model.from ? day(model.from) : 'Start'} to ${model.to ? day(model.to) : 'today'}` : 'All recorded history';
  text(clip(doc, t(`${model.subtitle} · ${range}`), CW - 22), M + 22, 31);
  font('normal', 8, P.bandMuted);
  text(`Generated ${generated}`, W - M, 15, { align: 'right' });
  let y = BAND + 9;

  const gap = 4;
  const tw = (CW - 2 * gap) / 3;
  const th = 21;
  for (const { currency, figures: f } of model.totals) {
    const tiles: Array<[string, string, string]> = [
      ['Money put in', money(f.putIn, currency), `Yours ${money(f.yours, currency)} · others ${money(f.fromOthers, currency)}`],
      ['Withdrawn', money(f.withdrawn, currency), 'Before fees. Not income.'],
      ['Net contributions', money(f.net, currency), 'Put in minus withdrawn'],
    ];
    tiles.forEach(([label, value, sub], i) => {
      const x = M + i * (tw + gap);
      doc.setFillColor(...P.tile);
      doc.setDrawColor(...RULE);
      doc.setLineWidth(0.25);
      doc.roundedRect(x, y, tw, th, 2, 2, 'FD');
      font('normal', 7.5, MUTED);
      text(`${label}${model.totals.length > 1 ? ` (${currency})` : ''}`, x + 4, y + 6);
      font('bold', 13, INK);
      text(clip(doc, t(value), tw - 8), x + 4, y + 13);
      font('normal', 6.8, FAINT);
      text(clip(doc, t(sub), tw - 8), x + 4, y + 18);
    });
    y += th + gap;
  }
  y += 2;
  const notes = [
    'Recorded cash put into and taken out of investment platforms. These are not market values, cost basis, gains or performance, and no prices were looked up.',
    'Amounts in different currencies are shown separately and never added together.',
  ];
  if (opts.redact) notes.push('Amounts are hidden in this statement.');
  font('normal', 8.5, MUTED);
  for (const n of notes) {
    const lines = doc.splitTextToSize(t(n), CW) as string[];
    doc.text(lines, M, y);
    y += lines.length * 3.6 + 1.6;
  }
  y += 2;

  autoTable(doc, {
    margin: { top: TOP, bottom: 18, left: M, right: M },
    styles: { font: FONT, fontSize: 7.6, textColor: INK, lineColor: RULE, lineWidth: 0.1, cellPadding: 1.5, overflow: 'linebreak' as const },
    headStyles: { font: FONT, fontStyle: 'bold' as const, fillColor: P.headFill, textColor: P.headInk },
    alternateRowStyles: P.zebra ? { fillColor: P.zebra } : {},
    showHead: 'everyPage' as const,
    rowPageBreak: 'avoid' as const,
    startY: y,
    head: [['Date', 'Activity', 'Platform', 'Type and asset', 'Amount', 'Fees', 'Account', 'Record']],
    body: model.rows.map((r) => [
      day(r.activity.date),
      t(r.label),
      t(r.platform),
      t([r.type, r.asset].filter(Boolean).join(' · ')),
      money(r.activity.amount, r.activity.currency),
      r.activity.fees ? money(r.activity.fees, r.activity.currency) : '',
      t(r.account),
      t([RECORD_LABELS[r.record], r.activity.reference, r.activity.note].filter(Boolean).join(' · ')),
    ]),
    columnStyles: { 0: { cellWidth: 20 }, 4: { halign: 'right' }, 5: { halign: 'right' }, 7: { cellWidth: 34 } },
    didParseCell: (d) => {
      if (d.section === 'head' && (d.column.index === 4 || d.column.index === 5)) d.cell.styles.halign = 'right';
    },
  });
  if (!model.rows.length) {
    font('normal', 9, MUTED);
    text('No investment activity in this period.', M, (doc.lastAutoTable?.finalY ?? y) + 8);
  }
  if (model.assets.length) {
    let ay = (doc.lastAutoTable?.finalY ?? y) + 10;
    if (ay > H - 40) {
      doc.addPage();
      ay = TOP;
    }
    font('bold', 10, INK);
    text('Recorded purchases by asset', M, ay);
    font('normal', 7.5, MUTED);
    text('What was paid in for each asset. Not what it is worth.', M, ay + 4.5);
    autoTable(doc, {
      margin: { top: TOP, bottom: 18, left: M, right: M },
      styles: { font: FONT, fontSize: 7.6, textColor: INK, lineColor: RULE, lineWidth: 0.1, cellPadding: 1.5, overflow: 'linebreak' as const },
      headStyles: { font: FONT, fontStyle: 'bold' as const, fillColor: P.headFill, textColor: P.headInk },
      alternateRowStyles: P.zebra ? { fillColor: P.zebra } : {},
      startY: ay + 7,
      head: [['Asset', 'Recorded invested', 'Purchases', 'Platforms', 'First', 'Most recent']],
      body: model.assets.map((a) => [
        t(a.ticker ? `${a.name} (${a.ticker})` : a.name),
        money(a.invested, a.currency),
        String(a.count),
        t(a.platformNames.join(', ')),
        a.first ? day(a.first) : '',
        a.last ? day(a.last) : '',
      ]),
      columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right', cellWidth: 18 } },
      didParseCell: (d) => {
        if (d.section === 'head' && (d.column.index === 1 || d.column.index === 2)) d.cell.styles.halign = 'right';
      },
    });
  }

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.2);
    doc.line(M, H - 12, W - M, H - 12);
    font('normal', 7.5, FAINT);
    text(`Finance Tracker · ${model.title} · recorded amounts, not market value`, M, H - 7.5);
    text(`Page ${i} of ${pages}`, W - M, H - 7.5, { align: 'right' });
  }
  return doc;
}

export function reportFileName(model: ReportModel): string {
  const { from, to } = model.period;
  const wholeMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && !model.partialMonths;
  return wholeMonth ? `finance-tracker-${from.slice(0, 7)}-${model.currency}.pdf` : `finance-tracker-${from}-to-${to}-${model.currency}.pdf`;
}
