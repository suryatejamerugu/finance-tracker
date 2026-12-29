/** PDF export choices, kept apart from the renderer so the dialog doesn't load jsPDF until a PDF is made. */

export type PdfTheme = 'midnight' | 'pearl' | 'emerald' | 'print';
export type PdfPaper = 'a4' | 'letter';
export type PdfSection = 'summary' | 'charts' | 'budgets' | 'investments' | 'loans' | 'statement' | 'review';

export const PDF_THEMES: Array<{ value: PdfTheme; label: string }> = [
  { value: 'midnight', label: 'Midnight Aurora' },
  { value: 'pearl', label: 'Pearl Glass' },
  { value: 'emerald', label: 'Emerald Luxe' },
  { value: 'print', label: 'Print' },
];

export const PDF_SECTIONS: Array<{ value: PdfSection; label: string }> = [
  { value: 'summary', label: 'Summary' },
  { value: 'charts', label: 'Charts' },
  { value: 'budgets', label: 'Budgets' },
  { value: 'investments', label: 'Investments (recorded contributions)' },
  { value: 'loans', label: 'Loans and repayments' },
  { value: 'statement', label: 'Transaction statement' },
  { value: 'review', label: 'Items to review' },
];
