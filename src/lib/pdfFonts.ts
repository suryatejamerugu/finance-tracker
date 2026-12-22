import regularUrl from '../assets/fonts/Inter-Regular-pdf.ttf?url';
import semiboldUrl from '../assets/fonts/Inter-SemiBold-pdf.ttf?url';
import type { PdfFonts } from './exportPdf';

/**
 * Loads the PDF fonts from this site's own files (no third-party request).
 * Returns null if they can't be loaded, for example offline before they
 * were cached; the PDF then falls back to Helvetica and writes "Rs" for ₹.
 */
export async function loadPdfFonts(): Promise<PdfFonts | null> {
  try {
    const [regular, semibold] = await Promise.all([fetchFont(regularUrl), fetchFont(semiboldUrl)]);
    return regular && semibold ? { regular, semibold } : null;
  } catch {
    return null;
  }
}

async function fetchFont(url: string): Promise<string | null> {
  const res = await fetch(url);
  if (!res.ok) return null;
  const bytes = new Uint8Array(await res.arrayBuffer());
  // A TrueType file starts with 00 01 00 00. Anything else (such as the
  // app's index.html served for a missing file) is not a font.
  if (bytes.length < 4 || bytes[0] !== 0 || bytes[1] !== 1 || bytes[2] !== 0 || bytes[3] !== 0) return null;
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}
