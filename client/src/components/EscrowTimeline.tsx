import { currentMessages, useI18n } from '../i18n';
import { dateTime, labelize } from '../lib/format';
import type { EscrowStatus, ShippingStatus } from '../types';

const STEPS = ['Pre_Authorized', 'Funds_Locked', 'On_The_Way', 'Delivered', 'Settled'] as const;

/** Index of the step currently reached (-1 = none); Refunded is rendered as a separate branch. */
function reached(escrow: EscrowStatus, shipping: ShippingStatus): number {
  if (escrow === 'Settled') return 4;
  if (shipping === 'Delivered') return 3;
  if (shipping === 'On_The_Way') return 2;
  if (escrow === 'Funds_Locked' || escrow === 'Refunded') return 1;
  return 0;
}

export function nextActionHint(
  escrow: EscrowStatus,
  shipping: ShippingStatus,
  role: 'buyer' | 'seller',
  dispatchDeadline?: string | null,
): string {
  const t = currentMessages().timeline;
  if (escrow === 'Settled') return t.hintSettled;
  if (escrow === 'Refunded') return t.hintRefunded;
  if (shipping === 'Pending') {
    const by = dispatchDeadline ? dateTime(dispatchDeadline) : null;
    if (role === 'seller') return by ? t.hintSellerDispatchBy(by) : t.hintSellerDispatch;
    return by ? t.hintBuyerWaitDispatchBy(by) : t.hintBuyerWaitDispatch;
  }
  if (shipping === 'On_The_Way') return role === 'buyer' ? t.hintBuyerConfirm : t.hintSellerWaitConfirm;
  return '';
}

export function EscrowTimeline({ escrowStatus, shippingStatus }: { escrowStatus: EscrowStatus; shippingStatus: ShippingStatus }) {
  const { t } = useI18n();
  const refunded = escrowStatus === 'Refunded';
  const current = reached(escrowStatus, shippingStatus);
  return (
    <ol className="mt-3 grid gap-2 sm:grid-cols-5">
      {STEPS.map((key, index) => {
        const step = t.timeline.steps[key];
        const done = index <= current && !(refunded && index > 1);
        const active = index === current && !refunded && escrowStatus !== 'Settled';
        return (
          <li
            key={key}
            className={`rounded-2xl border p-2 text-xs ${done ? 'border-[#1d6b58]/40 bg-[#1d6b58]/10' : 'border-[#1c1915]/10 bg-white/60 text-[#6d645b]'} ${active ? 'ring-2 ring-[#9a6b2f]' : ''}`}
          >
            <span className="block font-semibold">{done ? '✓ ' : `${index + 1}. `}{step.title}</span>
            <span className="mt-0.5 block">{step.detail}</span>
          </li>
        );
      })}
      {refunded ? (
        <li className="rounded-2xl border border-[#9c3d2f]/40 bg-[#9c3d2f]/10 p-2 text-xs sm:col-span-5">
          <span className="font-semibold">{t.timeline.returned(labelize(escrowStatus))}</span>{t.timeline.returnedDetail}
        </li>
      ) : null}
    </ol>
  );
}
