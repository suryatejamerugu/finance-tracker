import { MOVEMENT_LABELS, type MovementKind } from '../../lib/accounting';

const TONE: Partial<Record<MovementKind, string>> = {
  income: 'bg-under-soft text-under',
  refund: 'bg-under-soft text-under',
  card_refund: 'bg-under-soft text-under',
  reimbursement: 'bg-under-soft text-under',
  reward: 'bg-under-soft text-under',
  expense: 'bg-over-soft text-over',
  card_purchase: 'bg-over-soft text-over',
  interest: 'bg-over-soft text-over',
  fee: 'bg-over-soft text-over',
  card_payment: 'bg-brand-soft text-brand',
  loan_repayment: 'bg-brand-soft text-brand',
  transfer: 'bg-brand-soft text-brand',
};

/** The financial meaning of a row as a small chip — "Card payment", "Refund", "Card purchase"… */
export function KindBadge({ kind, reversed, fallbackClass = 'bg-raised/70 text-muted' }: { kind: MovementKind; reversed?: boolean; fallbackClass?: string }) {
  return (
    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${reversed ? 'bg-raised/70 text-faint line-through' : (TONE[kind] ?? fallbackClass)}`}>
      {MOVEMENT_LABELS[kind]}
      {reversed && <span className="sr-only"> (reversed)</span>}
    </span>
  );
}
