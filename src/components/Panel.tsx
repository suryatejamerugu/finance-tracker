import type { ReactNode } from 'react';

/** A quiet one-line empty state for lists inside sheets and modals. */
export function EmptyRow({ children }: { children: ReactNode }) {
  return <p className="px-4 py-8 text-center text-[13px] text-faint">{children}</p>;
}
