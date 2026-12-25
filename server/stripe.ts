import { createHmac, timingSafeEqual } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';

/** The part of a PaymentIntent this shop looks at. https://docs.stripe.com/api/payment_intents/object */
export interface Intent {
  id: string;
  client_secret: string;
  status: 'requires_payment_method' | 'requires_confirmation' | 'requires_action' | 'processing' | 'requires_capture' | 'canceled' | 'succeeded';
  amount: number;
  amount_received: number;
  currency: string;
  latest_charge?: { payment_method_details?: { type: string } | null } | string | null;
}

export class StripeError extends Error {
  readonly code: string | undefined;
  constructor(message: string, code?: string) {
    super(message);
    this.code = code;
  }
}

/** Four calls do not need an SDK. `fetch` is replaced by the stand-in when there is no key. */
export function createStripe({ secretKey, fetch = globalThis.fetch, wait = sleep }: {
  secretKey: string;
  fetch?: typeof globalThis.fetch;
  wait?: (ms: number) => Promise<unknown>;
}) {
  async function call<T>(method: 'GET' | 'POST', path: string, form?: Record<string, string>, idempotencyKey?: string, attempt = 1): Promise<T> {
    const response = await fetch(`https://api.stripe.com/v1/${path}`, {
      method,
      headers: {
        authorization: `Bearer ${secretKey}`,
        ...(form && { 'content-type': 'application/x-www-form-urlencoded' }),
        ...(idempotencyKey && { 'idempotency-key': idempotencyKey }),
      },
      ...(form && { body: new URLSearchParams(form).toString() }),
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json()) as { error?: { message?: string; code?: string } };
    if (response.status === 409 && idempotencyKey && attempt < 4) {
      // The same request is being worked on right now. A moment later its result is there for both.
      await wait(300 * attempt);
      return call(method, path, form, idempotencyKey, attempt + 1);
    }
    if (!response.ok) throw new StripeError(body.error?.message ?? `Stripe answered ${response.status}`, body.error?.code);
    return body as T;
  }

  return {
    /** Stripe offers what is switched on in the dashboard: cards, PromptPay, wallets. */
    createIntent: (amount: number, orderNumber: string) =>
      call<Intent>('POST', 'payment_intents', {
        amount: String(amount),
        currency: 'thb',
        'automatic_payment_methods[enabled]': 'true',
        description: `Order ${orderNumber}`,
        'metadata[order]': orderNumber,
      }, `order-${orderNumber}`),
    getIntent: (id: string) => call<Intent>('GET', `payment_intents/${id}?expand[]=latest_charge`),
    cancelIntent: (id: string) => call<Intent>('POST', `payment_intents/${id}/cancel`, {}),
    refund: (id: string) => call('POST', 'refunds', { payment_intent: id }, `refund-${id}`),
  };
}

export type Stripe = ReturnType<typeof createStripe>;

export function sign(body: string, secret: string, seconds: number): string {
  const mac = createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex');
  return `t=${seconds},v1=${mac}`;
}

/**
 * `body` has to be the text exactly as it arrived. While a secret is being rolled the header carries
 * several v1 entries, one of them has to fit. Old signatures are refused, so a recorded call is worthless.
 */
export function isSigned(body: string, header: string, secret: string, now: number, toleranceSeconds = 300): boolean {
  const entries = header.split(',').map((entry) => entry.trim().split('=') as [string, string]);
  const seconds = Number(entries.find(([key]) => key === 't')?.[1]);
  if (!seconds || Math.abs(now / 1000 - seconds) > toleranceSeconds) return false;
  const expected = Buffer.from(sign(body, secret, seconds).split('v1=')[1]!);
  return entries.some(([key, value]) => {
    const given = Buffer.from(value ?? '');
    return key === 'v1' && given.length === expected.length && timingSafeEqual(given, expected);
  });
}
