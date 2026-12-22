import type { ReactNode } from 'react';
import { Database, Eye, EyeOff, Palette, Search } from 'lucide-react';
import type { useSync } from '../../hooks/useSync';
import { Link } from '../Link';
import { SyncBadge } from '../SyncBadge';
import { BrandLockup } from './BrandMark';

export function IconButton({
  label,
  onClick,
  pressed,
  className = '',
  children,
}: {
  label: string;
  onClick: () => void;
  pressed?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      className={`press flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-rule bg-raised/40 text-muted transition-colors hover:border-rule-strong hover:text-ink ${
        pressed ? 'border-brand/60 text-brand' : ''
      } ${className}`}
    >
      {children}
    </button>
  );
}

/**
 * The top bar scrolls away with the page — the floating dock is the
 * persistent navigation — so it can stay quiet: brand on the left, and on
 * the right the backup status, the privacy toggle, appearance settings and
 * the data (backup/restore) menu. On phones the brand sits centered,
 * native-app style, between a sync status icon and the two controls people
 * reach for most.
 */
export function TopBar({
  sync,
  hideBalances,
  onToggleHide,
  onOpenAppearance,
  onOpenData,
  onOpenSearch,
}: {
  sync: ReturnType<typeof useSync>;
  hideBalances: boolean;
  onToggleHide: () => void;
  onOpenAppearance: () => void;
  onOpenData: () => void;
  onOpenSearch: () => void;
}) {
  const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
  const privacy = (
    <IconButton label={hideBalances ? 'Show balances' : 'Hide balances'} pressed={hideBalances} onClick={onToggleHide}>
      <span className="relative h-4 w-4" aria-hidden="true">
        <Eye
          size={16}
          strokeWidth={1.8}
          className="absolute inset-0 transition-[opacity,transform] duration-300"
          style={{ opacity: hideBalances ? 0 : 1, transform: hideBalances ? 'scale(0.6) rotate(-20deg)' : 'none' }}
        />
        <EyeOff
          size={16}
          strokeWidth={1.8}
          className="absolute inset-0 transition-[opacity,transform] duration-300"
          style={{ opacity: hideBalances ? 1 : 0, transform: hideBalances ? 'none' : 'scale(0.6) rotate(20deg)' }}
        />
      </span>
    </IconButton>
  );
  const appearance = (
    <IconButton label="Appearance: theme and motion" onClick={onOpenAppearance}>
      <Palette size={16} strokeWidth={1.8} aria-hidden="true" />
    </IconButton>
  );

  return (
    <header className="safe-top relative z-30 mx-auto w-full max-w-[1440px] px-4 pb-2 sm:px-6 lg:px-8">
      {/* Phone */}
      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 md:hidden">
        <div className="intro-fade flex justify-start" style={{ ['--i' as string]: 2 }}>
          <SyncBadge sync={sync} compact />
        </div>
        <Link href="/" aria-label="Finance Tracker — overview" className="rounded-xl no-underline">
          <BrandLockup compact />
        </Link>
        <div className="intro-fade flex justify-end gap-2" style={{ ['--i' as string]: 2 }}>
          <IconButton label="Search" onClick={onOpenSearch}>
            <Search size={16} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
          {privacy}
          {appearance}
        </div>
      </div>

      {/* Tablet / desktop */}
      <div className="hidden items-center justify-between gap-4 md:flex">
        <Link href="/" aria-label="Finance Tracker — overview" className="rounded-xl no-underline">
          <BrandLockup />
        </Link>
        <div className="intro-fade flex items-center gap-2" style={{ ['--i' as string]: 4 }}>
          <button
            type="button"
            onClick={onOpenSearch}
            aria-label="Search"
            aria-keyshortcuts={isMac ? 'Meta+K' : 'Control+K'}
            className="press flex h-10 items-center gap-2 rounded-full border border-rule bg-raised/40 pl-3.5 pr-2 text-[13px] text-faint transition-colors hover:border-rule-strong hover:text-ink"
          >
            <Search size={15} strokeWidth={1.8} aria-hidden="true" />
            <span className="hidden lg:inline">Search</span>
            <kbd className="rounded-md border border-rule px-1.5 py-0.5 font-sans text-[10.5px]">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
          </button>
          <SyncBadge sync={sync} />
          {privacy}
          {appearance}
          <IconButton label="Your data: backup and restore" onClick={onOpenData}>
            <Database size={16} strokeWidth={1.8} aria-hidden="true" />
          </IconButton>
        </div>
      </div>
    </header>
  );
}
