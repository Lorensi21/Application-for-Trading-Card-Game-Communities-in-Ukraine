import { useEffect, useRef, useState } from 'react';
import { api, errorMessage, idempotentAction } from '../api/client';
import { CardFace } from '../components/CardFace';
import { EscrowTimeline, nextActionHint } from '../components/EscrowTimeline';
import { useI18n } from '../i18n';
import { labelize, uah } from '../lib/format';
import type { ApiSuccess, Order, ShippingStatus } from '../types';

export function OrdersEscrowPage() {
  const shipAction = useRef(idempotentAction()).current;
  const { t } = useI18n();
  const [orders, setOrders] = useState<Order[]>([]);
  const [error, setError] = useState('');
  const [busyTracking, setBusyTracking] = useState('');
  const [loaded, setLoaded] = useState(false);

  async function load() {
    try {
      const response = await api.get<ApiSuccess<Order[]>>('/api/escrow/orders');
      setOrders(response.data.data);
    } catch (loadError) {
      setError(errorMessage(loadError));
    } finally {
      setLoaded(true);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  /** Same role rules the server enforces: seller dispatches/returns, buyer confirms delivery. */
  function nextActions(order: Order): { status: ShippingStatus; label: string }[] {
    if (order.shippingStatus === 'Delivered' || order.shippingStatus === 'Returned') return [];
    if (order.role === 'buyer') return order.shippingStatus === 'On_The_Way' ? [{ status: 'Delivered', label: t.orders.confirmDelivery }] : [];
    return order.shippingStatus === 'Pending'
      ? [{ status: 'On_The_Way', label: t.orders.dispatch }, { status: 'Returned', label: t.orders.cancelRefund }]
      : [{ status: 'Returned', label: t.orders.markReturned }];
  }

  async function advance(trackingNumber: string, shippingStatus: ShippingStatus) {
    setBusyTracking(trackingNumber);
    setError('');
    try {
      const update = { trackingNumber, shippingStatus };
      await api.post('/api/webhooks/shipment', update, shipAction.headers(update));
      shipAction.done();
      await load();
    } catch (sendError) {
      setError(errorMessage(sendError));
    } finally {
      setBusyTracking('');
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs uppercase tracking-[0.18em] text-[#9a6b2f]">{t.orders.eyebrow}</p>
          <h1 className="display text-5xl">{t.orders.title}</h1>
        </div>
      </div>
      <p className="mt-3 max-w-2xl text-sm text-[#5c534b]">{t.orders.intro}</p>
      {error ? <p className="mt-3 text-sm text-[#9c3d2f]">{error}</p> : null}
      <div className="mt-6 space-y-4">
        {loaded && orders.length === 0 ? <p className="text-sm text-[#6d645b]">{t.orders.empty}</p> : null}
        {orders.map((order) => (
          <article key={order.transactionId} className="grid gap-4 rounded-3xl border border-[#1c1915]/10 bg-white/80 p-4 sm:grid-cols-[96px_minmax(0,1fr)]">
            <CardFace src={order.baseImageUrl} alt={order.cardName} />
            <div>
              <h2 className="display text-2xl">{order.cardName}</h2>
              <p className="text-sm text-[#6d645b]">{t.orders.roleLine(order.role, order.role === 'buyer' ? order.sellerName : order.buyerName)}</p>
              <p className="mt-2 text-lg">{uah(order.amount)} · {labelize(order.isSettled ? 'Settled' : order.escrowStatus)}</p>
              {order.role === 'seller' && order.escrowStatus !== 'Refunded' ? (
                <p className="text-sm text-[#5c534b]">
                  {order.commissionRecorded
                    ? t.orders.payoutDone(uah(order.sellerPayoutUAH), uah(order.commissionUAH))
                    : t.orders.payoutExpected(uah(order.sellerPayoutUAH), uah(order.commissionUAH))}
                </p>
              ) : null}
              <p className="text-sm">{order.courierName === 'Nova Poshta' ? t.common.novaPoshta : order.courierName} {order.trackingNumber} · {labelize(order.shippingStatus)}</p>
              <EscrowTimeline escrowStatus={order.escrowStatus} shippingStatus={order.shippingStatus} />
              <p className="mt-2 text-sm font-medium text-[#9a6b2f]">{nextActionHint(order.escrowStatus, order.shippingStatus, order.role, order.dispatchDeadline)}</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {nextActions(order).map((action) => (
                  <button key={action.status} type="button" disabled={busyTracking === order.trackingNumber} className="rounded-full bg-[#1c1915] px-3 py-1.5 text-sm text-white disabled:opacity-40" onClick={() => void advance(order.trackingNumber, action.status)}>
                    {action.label}
                  </button>
                ))}
              </div>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
