import { Mail } from 'lucide-react';
import { Link } from './Link';
import { BrandLockup } from './shell/BrandMark';

const navLink = 'text-muted transition-colors hover:text-ink';
const legalLink = 'text-faint transition-colors hover:text-muted';

/**
 * A brand line, a primary nav row (feedback gets a glass pill so it doesn't
 * blend in), and a quieter legal row underneath. Extra bottom padding keeps
 * it clear of the floating dock.
 */
export function Footer() {
  return (
    <footer className="relative mt-4 border-t border-rule pb-28 md:pb-24">
      <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-5 px-4 py-8 sm:flex-row sm:items-start sm:justify-between sm:px-6 lg:px-8">
        <div className="text-center sm:text-left">
          <BrandLockup compact />
          <p className="mt-2.5 text-[11.5px] text-faint">
            © {new Date().getFullYear()} · Private by design — your numbers stay on your device.
          </p>
        </div>

        <nav aria-label="Footer" className="flex flex-col items-center gap-3 sm:items-end">
          <div className="flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-[12.5px] sm:justify-end">
            <Link href="/about" className={navLink}>
              Guide
            </Link>
            <Link href="/reports" className={navLink}>
              Reports
            </Link>
            <a href="https://suryatejamerugu.netlify.app/" target="_blank" rel="noopener noreferrer" className={navLink}>
              Portfolio
            </a>
            <a
              href="mailto:stylishsurya35@gmail.com?subject=Finance%20Tracker%20feedback"
              className="btn-glass inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5"
            >
              <Mail size={12} strokeWidth={1.8} aria-hidden="true" />
              Found a bug or have a suggestion?
            </a>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-[11px] sm:justify-end">
            <a href="/privacy.html" className={legalLink}>Privacy Policy</a>
            <span aria-hidden="true" className="text-faint/50">·</span>
            <a href="/terms.html" className={legalLink}>Terms</a>
            <span aria-hidden="true" className="text-faint/50">·</span>
            <a href="/cookies.html" className={legalLink}>Cookies</a>
          </div>
        </nav>
      </div>
    </footer>
  );
}
