/**
 * One CSV cell. Quotes values with commas, quotes or line breaks, and stops a
 * spreadsheet from running text as a formula: a name or note that starts with
 * =, +, -, @, a tab or a carriage return gets a leading apostrophe, which
 * Excel, Numbers and Google Sheets show as plain text. Plain numbers such as
 * -12.50 are left alone so amounts stay numeric.
 */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^[-+]?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}
