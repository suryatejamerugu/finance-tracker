import { useMemo, useRef, useState } from 'react';
import type { InvestmentFunding, RecurrenceFrequency, RecurringEntry } from '../../types';
import { duplicateType, investmentTypeList, type ResolvedType } from '../../lib/investments';
import { saveRecurringInvestment, saveType } from '../../lib/investmentStore';
import { PALETTE } from '../../lib/colors';
import { parseAmount, todayISO } from '../../lib/money';
import { FREQUENCY_LABELS } from '../../lib/recurrence';
import { Sheet } from '../Sheet';
import { IconPicker } from '../Pickers';
import { SegmentedControl } from '../ui/SegmentedControl';
import { centsToInput, ErrorText, FIELD, Field, MoneyInput, PRIMARY, SECONDARY, type InvestUIData } from './shared';

/** Add a custom investment type, or change a type's name, icon, color or budget category. */
export function TypeFormSheet({ data, editing, onClose, onSaved }: { data: InvestUIData; editing: ResolvedType | null; onClose: () => void; onSaved: () => void }) {
  const list = useMemo(() => investmentTypeList(data.investmentTypes), [data.investmentTypes]);
  const [name, setName] = useState(editing?.name ?? '');
  const [icon, setIcon] = useState(editing?.icon ?? 'trending-up');
  const [color, setColor] = useState(editing?.color ?? PALETTE[list.length % PALETTE.length]);
  const [categoryId, setCategoryId] = useState(editing?.categoryId ?? '');
  const [error, setError] = useState<string | null>(null);
  const dup = name.trim() ? duplicateType(list, name, editing?.id) : null;

  const busy = useRef(false);
  async function save(close: () => void) {
    if (busy.current) return;
    busy.current = true;
    setError(null);
    try {
      await saveType({ name, icon, color, categoryId: categoryId || null }, editing?.id);
      onSaved();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      busy.current = false;
    }
  }

  const title = editing ? `Edit ${editing.name}` : 'Add an investment type';
  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-md flex-col max-h-[92dvh]">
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
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            <Field label="Name" hint={dup ? <span className="text-over">“{dup.name}” already exists{dup.hidden ? ' (hidden)' : ''}.</span> : undefined}>
              <input className={FIELD} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required autoFocus aria-invalid={!!dup} placeholder="For example: Art" />
            </Field>
            <div className="rounded-2xl border border-rule p-4">
              <IconPicker value={icon} onChange={setIcon} color={color} label="Type icon" />
              <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Color">
                {PALETTE.map((swatch) => (
                  <button key={swatch} type="button" onClick={() => setColor(swatch)} aria-label={`Use color ${swatch}`} aria-pressed={color === swatch} className="h-7 w-7 rounded-full" style={{ background: swatch, boxShadow: color === swatch ? `0 0 0 2px var(--color-raised), 0 0 0 4px ${swatch}` : 'none' }} />
                ))}
              </div>
            </div>
            <Field label="Budget category (optional)" hint="Investments of this type count toward it. Otherwise the platform’s or the default category is used.">
              <select className={FIELD} value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">Use the platform’s</option>
                {data.categories
                  .filter((c) => !c.deleted)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
              </select>
            </Field>
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={!name.trim() || !!dup} className={PRIMARY}>
              {editing ? 'Save type' : 'Add type'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}

/** Set up or change a recurring investment. It only schedules; each one is recorded when you log it. */
export function RecurringInvestmentSheet({ data, editing, platformId: initialPlatform, onClose, onSaved }: { data: InvestUIData; editing: RecurringEntry | null; platformId?: string; onClose: () => void; onSaved: () => void }) {
  const platforms = data.investmentPlatforms.filter((p) => !p.deleted && p.status === 'active');
  const types = useMemo(() => investmentTypeList(data.investmentTypes).filter((t) => !t.hidden), [data.investmentTypes]);
  const accounts = data.accounts.filter((a) => !a.deleted && a.type !== 'loan' && a.type !== 'investment');
  const [platformId, setPlatformId] = useState(editing?.investment?.platformId ?? initialPlatform ?? platforms[0]?.id ?? '');
  const [typeId, setTypeId] = useState(editing?.investment?.typeId ?? '');
  const [amount, setAmount] = useState(centsToInput(editing?.amount ?? null));
  const [frequency, setFrequency] = useState<RecurrenceFrequency>(editing?.frequency ?? 'monthly');
  const [nextDate, setNextDate] = useState(editing?.anchorDate ?? todayISO());
  const [funding, setFunding] = useState<InvestmentFunding>(editing?.investment?.funding ?? 'tracked');
  const [accountId, setAccountId] = useState(editing?.accountId ?? accounts[0]?.id ?? '');
  const [error, setError] = useState<string | null>(null);
  const platform = platforms.find((p) => p.id === platformId);
  const account = accounts.find((a) => a.id === accountId);
  const amountCurrency = funding === 'tracked' && account ? account.currency : (platform?.currency ?? 'USD');
  const busy = useRef(false);

  async function save(close: () => void) {
    setError(null);
    const c = parseAmount(amount);
    if (!platform) return setError('Choose a platform.');
    if (c == null || c <= 0) return setError('Enter the amount.');
    if (busy.current) return;
    busy.current = true;
    try {
      await saveRecurringInvestment({ platformId, typeId: typeId || null, amount: c, frequency, nextDate, funding, accountId: funding === 'tracked' ? accountId : null }, editing?.id);
      onSaved();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save. Try again.');
    } finally {
      busy.current = false;
    }
  }

  const title = editing ? 'Edit recurring investment' : 'Set up a recurring investment';
  return (
    <Sheet onClose={onClose} ariaLabel={title} variant="sheet" surfaceClassName="flex w-full max-w-lg flex-col max-h-[92dvh]">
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
            <p className="mt-1 text-[13px] text-faint">It shows in Upcoming when due. Nothing is recorded until you log it, and each date can only be logged once.</p>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 pb-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Platform">
                <select className={FIELD} value={platformId} onChange={(e) => setPlatformId(e.target.value)} required>
                  {platforms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.currency})
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Investment type (optional)">
                <select className={FIELD} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
                  <option value="">Not set</option>
                  {types.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="How often">
                <select className={FIELD} value={frequency} onChange={(e) => setFrequency(e.target.value as RecurrenceFrequency)}>
                  {(['weekly', 'biweekly', 'monthly', 'quarterly', 'yearly'] as RecurrenceFrequency[]).map((f) => (
                    <option key={f} value={f}>
                      {FREQUENCY_LABELS[f]}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Next date">
                <input type="date" className={FIELD} value={nextDate} onChange={(e) => setNextDate(e.target.value)} required />
              </Field>
            </div>
            <SegmentedControl
              ariaLabel="Paid from"
              fullWidth
              value={funding}
              onChange={setFunding}
              options={[
                { value: 'tracked', label: 'My account' },
                { value: 'untracked', label: 'Not tracked here' },
                { value: 'third_party', label: 'Employer or others' },
              ]}
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {funding === 'tracked' && (
                <Field label="Default account">
                  <select className={FIELD} value={accountId} onChange={(e) => setAccountId(e.target.value)}>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({a.currency})
                      </option>
                    ))}
                  </select>
                </Field>
              )}
              <Field label={`Amount (${amountCurrency})`} hint={platform && amountCurrency !== platform.currency ? `What leaves ${account?.name}. You enter the ${platform.currency} amount each time you log it.` : undefined}>
                <MoneyInput value={amount} onChange={setAmount} currency={amountCurrency} ariaLabel="Recurring amount" />
              </Field>
            </div>
            <ErrorText>{error}</ErrorText>
          </div>
          <div className="flex justify-end gap-2 border-t border-rule px-6 py-4">
            <button type="button" onClick={close} className={SECONDARY}>
              Cancel
            </button>
            <button type="submit" disabled={!platform} className={PRIMARY}>
              {editing ? 'Save' : 'Set up'}
            </button>
          </div>
        </form>
      )}
    </Sheet>
  );
}
