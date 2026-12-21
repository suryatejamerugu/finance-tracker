import { useState } from 'react';
import { Sheet } from './Sheet';
import { DataMenu } from './DataMenu';
import { DataHealthSheet } from './DataHealth';

/**
 * DataMenu (save/restore backup) used to live in a full-width section at the
 * bottom of the dashboard, adding a few hundred pixels of scroll to a page
 * that's mostly about that day's numbers. It's an account-level action, not a
 * this-month action, so it belongs behind a header button instead.
 */
export function DataMenuModal({ onChanged, onClose }: { onChanged: () => void; onClose: () => void }) {
  const [health, setHealth] = useState(false);
  if (health) return <DataHealthSheet onChanged={onChanged} onClose={() => setHealth(false)} />;
  return (
    <Sheet ariaLabel="Your data" onClose={onClose} surfaceClassName="w-full max-w-md p-5">
      {(requestClose) => (
      <>
        <div className="flex items-center justify-between">
          <h2 className="text-[15px] font-medium">Your data</h2>
          <button type="button" onClick={requestClose} aria-label="Close" className="p-2 -m-2 text-[16px] text-muted hover:text-ink">
            ✕
          </button>
        </div>
        <p className="mt-1.5 mb-4 text-[13px] text-muted">
          Everything lives on this device, and in your own Google Drive if you connected it. A
          backup file is the way to move it somewhere else, or to bring your Notion export in.
        </p>
        <DataMenu onChanged={onChanged} />
        <div className="mt-5 border-t border-rule pt-4">
          <h3 className="text-[13.5px] font-medium">Data health</h3>
          <p className="mt-1 mb-3 text-[12.5px] text-muted">
            Look for duplicate categories or income sources, transactions left without a category, and entries worth a second look. It's a dry
            run — nothing changes unless you approve it, and every repair can be undone.
          </p>
          <button type="button" onClick={() => setHealth(true)} className="btn-glass press rounded-full px-4 py-2 text-[13px]">
            Check data health
          </button>
        </div>
      </>
      )}
    </Sheet>
  );
}
