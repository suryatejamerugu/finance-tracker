import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import { deleteCategoryRule } from '../lib/store';
import type { Category, CategoryKind, IncomeCategory, IncomeTreatment } from '../types';
import { CATEGORY_KINDS, INCOME_TREATMENTS } from '../types';
import { CATEGORY_KIND_LABELS, INCOME_TREATMENT_HINTS, INCOME_TREATMENT_LABELS, sourceTreatment, sourceTreatmentIsDerived } from '../lib/accounting';
import { PALETTE, suggestedColor } from '../lib/colors';
import { Sheet } from './Sheet';
import { SegmentedControl } from './ui/SegmentedControl';
import { addCategory, addIncomeCategory, reorder, softDelete, updateCategory, updateIncomeCategory } from '../lib/store';
import { IconBadge, iconFor } from '../lib/icons';
import { guessCategoryIcon, guessIncomeIcon } from '../lib/iconGuess';
import { DragHandle, SortableList, SortableRow } from './dnd';
import { EditIcon } from './icons';
import { EditNameColorModal } from './EditNameColorModal';
import { IconPicker } from './Pickers';
import { EmptyRow } from './Panel';

type Kind = 'expense' | 'income';
/** The fields CategoriesModal actually touches — both Category and IncomeCategory satisfy this structurally. */
type Item = { id: string; name: string; icon: string; color: string; order: number; kind?: CategoryKind; treatment?: IncomeTreatment };

/**
 * One place to create, rename, recolor, reorder, and delete both kinds of
 * category — expense (budget) and income (source) — instead of expense
 * management living on the Budget card and income management needing its
 * own separate trip. The "New category" button and the Budget card's
 * "Income sources" link both open this, defaulted to whichever kind makes
 * sense from where they were clicked.
 */
export function CategoriesModal({
  categories,
  incomeCategories,
  currency,
  initialKind = 'expense',
  onChanged,
  onClose,
}: {
  categories: Category[];
  incomeCategories: IncomeCategory[];
  /** A brand-new budget category is created unbudgeted (no amount typed here — that's the Budget card's job); this is only the currency slot a later budget would go into. */
  currency: string;
  initialKind?: Kind;
  onChanged: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<Kind>(initialKind);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(() => suggestedColor(categories.length));
  const [newIcon, setNewIcon] = useState('tag');
  const [newIconTouched, setNewIconTouched] = useState(false);
  const [editing, setEditing] = useState<Item | null>(null);
  const [addError, setAddError] = useState<string | null>(null);

  const items: Item[] = kind === 'expense' ? categories : incomeCategories;
  const ids = items.map((c) => c.id);

  function switchKind(next: Kind) {
    setKind(next);
    setNewName('');
    setNewColor(suggestedColor((next === 'expense' ? categories : incomeCategories).length));
    setNewIcon('tag');
    setNewIconTouched(false);
  }

  async function handleReorder(nextIds: string[]) {
    await reorder(kind === 'expense' ? 'categories' : 'incomeCategories', nextIds);
    onChanged();
  }

  async function add() {
    if (!newName.trim()) return;
    try {
      if (kind === 'expense') {
        await addCategory({ name: newName, budget: 0, color: newColor, currency, icon: newIcon });
      } else {
        await addIncomeCategory({ name: newName, color: newColor, icon: newIcon });
      }
    } catch (e) {
      setAddError(e instanceof Error ? e.message : 'Could not add that.');
      return;
    }
    setAddError(null);
    setNewName('');
    setNewColor(suggestedColor(items.length + 1));
    setNewIcon('tag');
    setNewIconTouched(false);
    onChanged();
  }

  async function remove(name: string, id: string) {
    const warning =
      kind === 'expense'
        ? `Delete "${name}"? Its past expenses stay in your ledger but will show as Uncategorized.`
        : `Delete "${name}"? Past income logged under it stays in your ledger but will show as Uncategorized.`;
    if (!window.confirm(warning)) return;
    await softDelete(kind === 'expense' ? 'categories' : 'incomeCategories', id);
    onChanged();
  }

  return (
    <>
      <Sheet ariaLabel="Categories" onClose={onClose} surfaceClassName="flex max-h-[85dvh] w-full max-w-md flex-col">
        {(requestClose) => (
        <>
          <div className="flex items-center justify-between border-b border-rule px-5 py-3.5">
            <h2 className="text-[15px] font-medium">Categories</h2>
            <button
              type="button"
              onClick={requestClose}
              aria-label="Close"
              className="p-2 -m-2 text-[16px] text-muted hover:text-ink"
            >
              ✕
            </button>
          </div>

          <div className="border-b border-rule px-5 pt-1">
            <SegmentedControl
              ariaLabel="Category kind"
              fullWidth
              className="mb-3"
              value={kind}
              onChange={switchKind}
              options={[
                { value: 'expense', label: 'Budget categories' },
                { value: 'income', label: 'Income sources' },
              ]}
            />
          </div>

          <div className="border-b border-rule px-5 py-3">
            <div className="flex gap-2">
              <input
                value={newName}
                onChange={(e) => {
                  const next = e.target.value;
                  setNewName(next);
                  setAddError(null);
                  if (!newIconTouched) setNewIcon(kind === 'expense' ? guessCategoryIcon(next) : guessIncomeIcon(next));
                }}
                onKeyDown={(e) => e.key === 'Enter' && void add()}
                placeholder={kind === 'expense' ? 'New category name' : 'New source name'}
                aria-label={kind === 'expense' ? 'New category name' : 'New income source name'}
                className="min-w-0 flex-1 rounded-lg border border-rule bg-transparent px-3 py-1.5 text-[13px] outline-none focus:border-brand"
              />
              <button
                type="button"
                onClick={() => void add()}
                disabled={!newName.trim()}
                className="press shrink-0 rounded-lg bg-brand-gradient px-3 py-1.5 text-[13px] font-medium text-on-cta shadow-card disabled:opacity-50"
              >
                Add
              </button>
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {PALETTE.map((swatch) => (
                <button
                  key={swatch}
                  type="button"
                  onClick={() => setNewColor(swatch)}
                  aria-label={`Use color ${swatch}`}
                  aria-pressed={newColor === swatch}
                  className="h-5 w-5 shrink-0 rounded-full transition-transform hover:scale-110"
                  style={{
                    background: swatch,
                    boxShadow:
                      newColor === swatch ? `0 0 0 2px var(--color-raised), 0 0 0 4px ${swatch}` : 'none',
                  }}
                />
              ))}
            </div>
            <div className="mt-2">
              <IconPicker
                value={newIcon}
                color={newColor}
                onChange={(k) => {
                  setNewIcon(k);
                  setNewIconTouched(true);
                }}
              />
            </div>
            {addError && (
              <p role="alert" className="mt-2 text-[12px] text-over">
                {addError} Names that differ only in capitals, spacing or punctuation count as the same.
              </p>
            )}
            {kind === 'expense' && (
              <p className="mt-2 text-[11.5px] text-faint">
                New categories start without a budget and are added at the end. Set a monthly amount on the Budget card.
              </p>
            )}
          </div>

          <div className="flex-1 overflow-y-auto">
            {items.length === 0 ? (
              <EmptyRow>{kind === 'expense' ? 'No categories yet.' : 'No income sources yet.'}</EmptyRow>
            ) : (
              <SortableList ids={ids} onReorder={handleReorder} labelOf={(id) => items.find((c) => c.id === id)?.name ?? "item"}>
                <div className="divide-y divide-rule">
                  {items.map((c) => (
                    <SortableRow key={c.id} id={c.id}>
                      {(handle) => (
                        <div className="group flex items-center gap-2 bg-raised px-5 py-2.5">
                          <DragHandle {...handle} visible label={`Reorder ${c.name}`} />
                          <IconBadge icon={iconFor(c.icon)} color={c.color} size={20} />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13.5px]">{c.name}</span>
                            {kind === 'income' && (
                              <span className="block truncate text-[11px] text-faint">
                                {INCOME_TREATMENT_HINTS[sourceTreatment(c)]}
                              </span>
                            )}
                          </span>
                          {kind === 'expense' ? (
                            <select
                              value={c.kind ?? 'spending'}
                              onChange={async (e) => {
                                await updateCategory(c.id, { name: c.name, color: c.color, icon: c.icon, kind: e.target.value as CategoryKind });
                                onChanged();
                              }}
                              aria-label={`What ${c.name} counts as`}
                              className="max-w-[118px] shrink-0 rounded-lg border border-rule bg-transparent px-1.5 py-1 text-[11.5px] text-muted outline-none focus:border-brand"
                            >
                              {CATEGORY_KINDS.map((k) => (
                                <option key={k} value={k}>{CATEGORY_KIND_LABELS[k]}</option>
                              ))}
                            </select>
                          ) : (
                            <select
                              value={sourceTreatment(c)}
                              onChange={async (e) => {
                                await updateIncomeCategory(c.id, { name: c.name, color: c.color, icon: c.icon, treatment: e.target.value as IncomeTreatment });
                                onChanged();
                              }}
                              aria-label={`What ${c.name} counts as`}
                              title={sourceTreatmentIsDerived(c) ? 'Built-in default for this source. Change it if it’s wrong for you.' : undefined}
                              className="max-w-[124px] shrink-0 rounded-lg border border-rule bg-transparent px-1.5 py-1 text-[11.5px] text-muted outline-none focus:border-brand"
                            >
                              {INCOME_TREATMENTS.map((t) => (
                                <option key={t} value={t}>{INCOME_TREATMENT_LABELS[t]}</option>
                              ))}
                            </select>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditing(c)}
                            aria-label={`Edit ${c.name}`}
                            className="reveal p-2 -m-2 text-faint hover:text-brand"
                          >
                            <EditIcon />
                          </button>
                          <button
                            type="button"
                            onClick={() => void remove(c.name, c.id)}
                            aria-label={`Delete ${c.name}`}
                            className="reveal p-2 -m-2 text-[14px] text-faint hover:text-over"
                          >
                            ×
                          </button>
                        </div>
                      )}
                    </SortableRow>
                  ))}
                </div>
              </SortableList>
            )}
            {kind === 'expense' && <SuggestionRules categories={categories} onChanged={onChanged} />}
          </div>
        </>
        )}
      </Sheet>

      {editing && (
        <EditNameColorModal
          title={kind === 'expense' ? 'Edit category' : 'Edit income source'}
          initialName={editing.name}
          initialColor={editing.color}
          iconField={{ value: editing.icon }}
          onClose={() => setEditing(null)}
          onSave={async ({ name, color, icon }) => {
            if (kind === 'expense') await updateCategory(editing.id, { name, color, icon });
            else await updateIncomeCategory(editing.id, { name, color, icon });
            onChanged();
          }}
        />
      )}
    </>
  );
}

/** The merchant rules behind category suggestions. Created from the expense form; removed here. */
function SuggestionRules({ categories, onChanged }: { categories: Category[]; onChanged: () => void }) {
  const rules = useLiveQuery(async () => (await db.settings.get('settings'))?.categoryRules ?? [], []);
  if (!rules || rules.length === 0) return null;
  const name = (id: string) => categories.find((c) => c.id === id)?.name ?? 'a deleted category';
  return (
    <section aria-labelledby="rules-title" className="mt-5 border-t border-rule pt-4">
      <h3 id="rules-title" className="text-[13px] font-medium text-ink">
        Suggestion rules
      </h3>
      <p className="mt-0.5 text-[11.5px] text-faint">New expenses whose names start with these words get the category suggested. Past expenses are not changed.</p>
      <ul className="mt-2 space-y-1">
        {rules.map((r) => (
          <li key={r.id} className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-[12.5px] hover:bg-raised/50">
            <span className="min-w-0 flex-1 truncate text-muted" title={`"${r.match}" → ${name(r.categoryId)}`}>
              <span className="text-ink">"{r.match}"</span> suggests {name(r.categoryId)}
            </span>
            <button
              type="button"
              onClick={async () => {
                await deleteCategoryRule(r.id);
                onChanged();
              }}
              aria-label={`Delete the rule for "${r.match}"`}
              className="p-1.5 text-[14px] text-faint hover:text-over"
            >
              ×
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
