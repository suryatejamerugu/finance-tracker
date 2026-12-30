import { useEffect, useMemo, useRef, useState } from 'react';
import type { InvestmentPlatform, PlatformType } from '../../types';
import { PLATFORM_TYPES } from '../../types';
import { defaultInvestmentCategory, duplicatePlatform, PLATFORM_TYPE_META } from '../../lib/investments';
import { savePlatform } from '../../lib/investmentStore';
import { PALETTE, suggestedColor } from '../../lib/colors';
import { CURRENCIES } from '../../lib/currency';
import { Sheet } from '../Sheet';
import { IconPicker } from '../Pickers';
import { ErrorText, FIELD, Field, PRIMARY, SECONDARY, type InvestUIData } from './shared';

export type PlatformFocus = 'name' | 'look' | 'account';

/** Add or edit an investment platform. Nothing is created until you save. `focus` opens an edit at one part (rename, icon and color, wallet account). */
export function PlatformFormSheet({
  data,
  editing,
  defaultCurrency,
  focus,
  onClose,
  onSaved,
}: {
  data: InvestUIData;
  editing: InvestmentPlatform | null;
  defaultCurrency: string;
  focus?: PlatformFocus;
  onClose: () => void;
  onSaved: (id: string) => void;
}) {
  const lookRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (focus === 'look') {
      lookRef.current?.scrollIntoView({ block: 'center' });
      lookRef.current?.querySelector<HTMLElement>('button')?.focus();
    } else if (focus === 'account') {
      accountRef.current?.scrollIntoView({ block: 'center' });
      accountRef.current?.focus();
    }
  }, [focus]);
  const live = data.investmentPlatforms.filter((p) => !p.deleted);
  const [name, setName] = useState(editing?.name ?? '');
  const [accountName, setAccountName] = useState(editing?.accountName ?? '');
  const [platformType, setPlatformType] = useState<PlatformType>(editing?.platformType ?? 'brokerage');
  const [currency, setCurrency] = useState(editing?.currency ?? defaultCurrency);
  const [accountId, setAccountId] = useState(editing?.accountId ?? '');
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '');
  const [icon, setIcon] = useState(editing?.icon ?? '');
  const [color, setColor] = useState(editing?.color ?? suggestedColor(live.length + 3));
  const [notes, setNotes] = useState(editing?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const shownIcon = icon || PLATFORM_TYPE_META[platformType].icon;
  const taken = new Set(live.filter((p) => p.id !== editing?.id && p.accountId).map((p) => p.accountId));
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan' && a.type !== 'credit_card' && !taken.has(a.id));
  const account = accounts.find((a) => a.id === accountId) ?? null;
  const shownCurrency = account?.currency ?? currency;
  const dup = name.trim() ? duplicatePlatform(data.investmentPlatforms, name, accountName, editing?.id) : null;
  const fallbackCat = defaultInvestmentCategory(data.categories, data.settings);
  const currencies = useMemo(() => [...new Set([defaultCurrency, ...data.accounts.filter((a) => !a.deleted).map((a) => a.currency), ...CURRENCIES.map((c) => c.code)])], [defaultCurrency, data.accounts]);

  async function save(close: () => void) {
    setError(null);
    setBusy(true);
    try {
      const id = await savePlatform({ name, accountName, currency: shownCurrency, platformType, icon: shownIcon, color, notes, accountId: accountId || null, categoryId: categoryId || null }, editing?.id);
      onSaved(id);
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const title = !editing ? 'Add a platform' : focus === 'name' ? `Rename ${editing.name}` : focus === 'look' ? `Icon and color for ${editing.name}` : focus === 'account' ? `Wallet account for ${editing.name}` : `Edit ${editing.name}`;
  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-xl flex-col max-h-[94dvh]">
      {(close) => (
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            void save(close);
          }}
        >
          <div className="px-6 pb-2 pt-5">
            <h2 className="text-[17px] font-semibold text-ink">{title}</h2>
            <p className="mt-1 text-[13px] text-faint">Where you invest: a brokerage, exchange, fund house, retirement plan or bank.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Platform name" hint={dup ? <span className="text-over">{dup.name} already exists{dup.status === 'archived' ? ' (archived)' : ''}.</span> : undefined}>
                <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} placeholder="For example: Robinhood" maxLength={60} required autoFocus={!focus || focus === 'name'} aria-invalid={!!dup} aria-label="Platform name" />
              </Field>
              <Field label="Account name (optional)" hint="To tell two accounts at one platform apart.">
                <input className={FIELD} value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="For example: Roth IRA" maxLength={60} />
              </Field>
              <Field label="Kind of platform">
                <select className={FIELD} value={platformType} onChange={(e) => setPlatformType(e.target.value as PlatformType)}>
                  {PLATFORM_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {PLATFORM_TYPE_META[t].label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Currency" hint={account ? `Set by ${account.name}.` : 'Amounts on this platform are kept in this currency.'}>
                <select className={FIELD} value={shownCurrency} onChange={(e) => setCurrency(e.target.value)} disabled={!!account}>
                  {currencies.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Wallet account for this platform (optional)"
                className="sm:col-span-2"
                hint={account ? `Money you put in or take out moves ${account.name}'s balance.` : 'Leave empty if you don’t track the platform’s balance in your wallet. Your funding account still goes down when you invest.'}
              >
                <select ref={accountRef} className={FIELD} value={accountId} onChange={(e) => setAccountId(e.target.value)} aria-label="Wallet account">
                  <option value="">None</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name} ({a.currency})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Budget category" className="sm:col-span-2" hint="Investments here count toward this budget. They never count as spending.">
                <select className={FIELD} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                  <option value="">{fallbackCat ? `Default (${fallbackCat.name})` : 'None'}</option>
                  {data.categories
                    .filter((c) => !c.deleted)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </Field>
            </div>
            <div ref={lookRef} className="rounded-2xl border border-rule p-4">
              <span className="mb-2 block text-[12.5px] text-muted">Icon and color</span>
              <IconPicker value={shownIcon} onChange={setIcon} color={color} label="Platform icon" />
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Color">
                {PALETTE.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => setColor(swatch)}
                    aria-label={`Use color ${swatch}`}
                    aria-pressed={color === swatch}
                    className="h-7 w-7 rounded-full"
                    style={{ background: swatch, boxShadow: color === swatch ? `0 0 0 2px var(--color-raised), 0 0 0 4px ${swatch}` : 'none' }}
                  />
                ))}
              </div>
            </div>
            <Field label="Notes (optional)">
              <textarea className={FIELD} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={500} />
            </Field>
            {editing && <p className="text-[11.5px] text-faint">Renaming updates the name everywhere. Changing the wallet account applies to new records; past transactions keep their accounts.</p>}
            <p className="text-[11.5px] text-faint">No sign-in or account numbers are needed. Nothing is sent anywhere.</p>
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={busy || !name.trim() || !!dup} className={PRIMARY}>
              {editing ? 'Save platform' : 'Add platform'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
