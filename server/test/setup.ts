import type { Address, Cart, Order, PaymentStart } from '../contract.ts';
import { createApi } from '../api.ts';
import { openDb, type Db } from '../db.ts';
import { createFakeStripe } from '../fakeStripe.ts';
import { createPayments } from '../payments.ts';
import { createShop } from '../shop.ts';
import { createStripe } from '../stripe.ts';

export const address: Address = {
  name: 'Ada Example', phone: '081 234 5678', line: '1 Test Road', district: 'Bang Rak', province: 'Bangkok', postcode: '10500',
};
export const SECRET = 'whsec_test';

export function addProduct(db: Db, sku: string, price: number, stock: number, more: { name?: string; category?: string } = {}): number {
  return Number(
    db.prepare('INSERT INTO products (sku, name, description, category, price, stock, image) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(sku, more.name ?? sku, '', more.category ?? 'Cups', price, stock, `/images/${sku}.png`).lastInsertRowid,
  );
}

/** The whole server with the stand-in for Stripe and a clock that only moves when told. */
export function startShop({ provider = 'demo' as PaymentStart['provider'], shopKey = 'packer' } = {}) {
  const clock = { now: Date.parse('2026-03-01T09:00:00Z') };
  const now = () => clock.now;
  const db = openDb();
  const shop = createShop(db, { now });
  const webhook = { online: true, answers: [] as number[] };
  const errors: unknown[] = [];

  const stripe = createFakeStripe({
    webhookSecret: SECRET,
    now,
    deliver: async (body, signature) => {
      if (!webhook.online) return;
      const response = await api.request('/api/v1/payments/webhook', { method: 'POST', body, headers: { 'stripe-signature': signature } });
      webhook.answers.push(response.status);
    },
  });
  /** Runs before a call reaches Stripe. Tests use it to make something happen in that moment. */
  const beforeStripe = { run: async (_path: string, _method: string) => {} };
  const client = createStripe({
    secretKey: 'sk_test',
    fetch: async (url, init) => {
      await beforeStripe.run(new URL(String(url)).pathname, init?.method ?? 'GET');
      return stripe.fetch(url, init);
    },
  });
  const payments = createPayments(shop, client, { now });
  const api = createApi({
    shop, payments, now, provider, publishableKey: 'pk_test', webhookSecret: SECRET, shopKey, log: (error) => errors.push(error),
  });
  api.route('/', stripe.app);

  async function call<T = any>(token: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const response = await api.request(`/api/v1${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as T };
  }

  const guest = async () => (await call<{ token: string }>('', 'POST', '/session')).body.token;
  const put = (token: string, id: number, qty: unknown) => call<Cart & { error: any }>(token, 'PUT', `/cart/items/${id}`, { qty });
  const order = (token: string, expectedTotal: number, key = 'checkout-key-0001', to: unknown = address) =>
    call<Order & { error: any }>(token, 'POST', '/orders', { address: to, expectedTotal }, { 'idempotency-key': key });
  const intent = (token: string, orderId: number) => call<PaymentStart & { error: any }>(token, 'POST', '/payments/intent', { orderId });
  const pay = async (clientSecret: string, approve = true, method = 'card') =>
    (await api.request('/demo/pay', { method: 'POST', body: JSON.stringify({ clientSecret, approve, method }) })).status;
  const stock = (id: number) => shop.product(id).stock;

  return { api, db, shop, payments, stripe, beforeStripe, webhook, errors, clock, call, guest, put, order, intent, pay, stock };
}
