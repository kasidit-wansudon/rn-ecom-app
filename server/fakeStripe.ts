import { randomBytes } from 'node:crypto';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { sign, type Intent } from './stripe.ts';

/**
 * Stands in for Stripe while there is no account: the four endpoints the shop calls, in Stripe's format,
 * plus `/demo/pay`, which plays the customer with a card or a banking app. A payment is reported the way
 * Stripe does it, with a signed webhook. Everything is forgotten on restart.
 */
export function createFakeStripe({ webhookSecret, deliver, now = Date.now }: {
  webhookSecret: string;
  deliver: (body: string, signature: string) => Promise<unknown>;
  now?: () => number;
}) {
  const intents = new Map<string, Intent>();
  const byKey = new Map<string, Intent>();
  const refunds: string[] = [];
  const app = new Hono();
  const refuse = (message: string, code: string) => ({ error: { type: 'invalid_request_error', code, message } });

  app.post('/v1/payment_intents', async (c) => {
    const form = new URLSearchParams(await c.req.text());
    const key = c.req.header('idempotency-key') ?? '';
    const amount = Number(form.get('amount'));
    if (!Number.isInteger(amount) || amount < 1000) return c.json(refuse('Amount too small', 'amount_too_small'), 400);
    const id = `pi_demo_${randomBytes(9).toString('hex')}`;
    const intent = byKey.get(key) ?? {
      id,
      client_secret: `${id}_secret_${randomBytes(9).toString('hex')}`,
      status: 'requires_payment_method',
      amount,
      amount_received: 0,
      currency: form.get('currency') ?? '',
      latest_charge: null,
    } satisfies Intent;
    if (key) byKey.set(key, intent);
    intents.set(intent.id, intent);
    return c.json(intent);
  });

  app.get('/v1/payment_intents/:id', (c) => {
    const intent = intents.get(c.req.param('id'));
    return intent ? c.json(intent) : c.json(refuse('No such payment_intent', 'resource_missing'), 404);
  });

  app.post('/v1/payment_intents/:id/cancel', (c) => {
    const intent = intents.get(c.req.param('id'));
    if (!intent) return c.json(refuse('No such payment_intent', 'resource_missing'), 404);
    if (['processing', 'succeeded', 'canceled'].includes(intent.status)) {
      return c.json(refuse(`You cannot cancel this PaymentIntent because it has a status of ${intent.status}.`, 'payment_intent_unexpected_state'), 400);
    }
    intent.status = 'canceled';
    return c.json(intent);
  });

  app.post('/v1/refunds', async (c) => {
    const id = new URLSearchParams(await c.req.text()).get('payment_intent') ?? '';
    if (!refunds.includes(id)) refunds.push(id);
    return c.json({ id: `re_${id}`, payment_intent: id, status: 'succeeded' });
  });

  app.use('/demo/*', cors());
  app.post('/demo/pay', async (c) => {
    const { clientSecret, method, approve } = (await c.req.json()) as { clientSecret: string; method: string; approve: boolean };
    const intent = [...intents.values()].find((each) => each.client_secret === clientSecret);
    if (!intent) return c.json(refuse('Unknown client secret', 'resource_missing'), 404);
    if (intent.status === 'canceled') return c.json(refuse('This payment was cancelled', 'payment_intent_unexpected_state'), 400);
    if (!approve) return c.json(refuse('Your card was declined.', 'card_declined'), 402);
    if (intent.status !== 'succeeded') {
      intent.status = 'succeeded';
      intent.amount_received = intent.amount;
      intent.latest_charge = { payment_method_details: { type: method === 'promptpay' ? 'promptpay' : 'card' } };
      const event = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: intent } });
      await deliver(event, sign(event, webhookSecret, Math.floor(now() / 1000)));
    }
    return c.json({ status: intent.status });
  });

  /** Takes the place of `fetch` in createStripe. */
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => app.request(new URL(String(input)).pathname, init)) as typeof globalThis.fetch;

  return { app, fetch, intents, refunds };
}
