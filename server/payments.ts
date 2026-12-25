import type { PaymentStart } from './contract.ts';
import { Refusal, type OrderRow, type Shop } from './shop.ts';
import { StripeError, type Intent, type Stripe } from './stripe.ts';

const expired = () => new Refusal(409, 'order_expired', 'The time to pay is over and the order was cancelled');

/**
 * Money and goods live in two systems. The rule that keeps them together: Stripe decides. An order is only
 * cancelled after Stripe has confirmed that its payment can no longer succeed, and it is only confirmed
 * by what Stripe says, never by what the app says.
 */
export function createPayments(shop: Shop, stripe: Stripe, { now = Date.now } = {}) {
  async function start(id: number): Promise<Pick<PaymentStart, 'clientSecret'>> {
    const order = shop.row(id);
    if (order.status !== 'pending') {
      throw order.status === 'cancelled' ? expired() : new Refusal(409, 'already_paid', 'This order is paid', { orderId: id });
    }
    if (order.pay_before <= now()) {
      await cancel(id);
      throw expired();
    }
    if (order.intent_id) {
      const intent = await stripe.getIntent(order.intent_id);
      if (await settle(intent)) throw new Refusal(409, 'already_paid', 'This order is paid', { orderId: id });
      return { clientSecret: intent.client_secret };
    }
    // Two calls at once get the same intent, because Stripe knows the idempotency key.
    const intent = await stripe.createIntent(order.total, order.number);
    if (!shop.rememberIntent(id, intent.id)) {
      // Cancelled while Stripe was working. Nobody must be able to pay this any more.
      await stripe.cancelIntent(intent.id);
      throw expired();
    }
    return { clientSecret: intent.client_secret };
  }

  /** Called by the webhook, by the app that comes back from the payment sheet, and before a cancellation. */
  async function settle(intent: Intent): Promise<boolean> {
    if (intent.status !== 'succeeded') return false;
    const order = shop.rowOfIntent(intent.id);
    if (!order) return false; // a payment of something else on the same Stripe account
    if (intent.amount_received !== order.total || intent.currency !== 'thb') {
      throw new Error(`Order ${order.number}: received ${intent.amount_received} ${intent.currency}, expected ${order.total} thb`);
    }
    const charge = intent.latest_charge;
    const method = (typeof charge === 'object' && charge?.payment_method_details?.type) || null;
    if (shop.markPaid(order.id, method)) return true;

    const current = shop.row(order.id);
    if (current.status === 'cancelled' && current.payment_status === 'unpaid') {
      // The goods are back on the shelf and may be sold: the money goes back too.
      await stripe.refund(intent.id);
      shop.markRefunded(order.id, method);
    }
    return true;
  }

  /** Asks Stripe instead of believing the app. Also helps when the webhook is late or never arrives. */
  async function confirm(id: number): Promise<void> {
    const { intent_id } = shop.row(id);
    if (intent_id) await settle(await stripe.getIntent(intent_id));
  }

  async function cancel(id: number): Promise<void> {
    for (;;) {
      const order = shop.row(id);
      if (order.status === 'cancelled') return;
      if (order.status !== 'pending') throw new Refusal(409, 'already_paid', 'This order is paid', { orderId: id });
      if (order.intent_id && !(await stopPayment(order))) {
        throw new Refusal(409, 'already_paid', 'The payment has just gone through', { orderId: id });
      }
      if (shop.markCancelled(id, order.intent_id)) return;
      // Somebody opened the payment sheet between the two steps. Look again.
    }
  }

  async function stopPayment(order: OrderRow): Promise<boolean> {
    try {
      await stripe.cancelIntent(order.intent_id!);
      return true;
    } catch (error) {
      if (!(error instanceof StripeError)) throw error;
      const intent = await stripe.getIntent(order.intent_id!);
      if (intent.status === 'canceled') return true;
      if (await settle(intent)) return false;
      throw new Refusal(409, 'payment_running', 'A payment is being processed. Try again in a minute', { orderId: order.id });
    }
  }

  /** Gives back the goods of orders nobody paid. One that fails does not stop the others and is tried again. */
  async function cancelOverdue(onError: (error: unknown, order: OrderRow) => void = () => {}): Promise<void> {
    for (const order of shop.overdue()) {
      try {
        await cancel(order.id);
      } catch (error) {
        if (!(error instanceof Refusal)) onError(error, order);
      }
    }
  }

  return { start, settle, confirm, cancel, cancelOverdue };
}

export type Payments = ReturnType<typeof createPayments>;
