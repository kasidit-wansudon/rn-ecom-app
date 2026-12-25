import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { test } from 'node:test';
import { createStripe, isSigned, sign } from '../stripe.ts';
import { addProduct, SECRET, startShop } from './setup.ts';

async function withOrder() {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 2000_00, 5);
  const token = await s.guest();
  await s.put(token, cup, 2);
  const { body: order } = await s.order(token, 4000_00);
  return { ...s, cup, token, id: order.id, read: async () => (await s.call(token, 'GET', `/orders/${order.id}`)).body };
}
const HALF_HOUR = 30 * 60_000;

test('the webhook confirms the order, and a second one changes nothing', async () => {
  const s = await withOrder();
  const { body } = await s.intent(s.token, s.id);
  assert.equal(await s.pay(body.clientSecret, false), 402);
  assert.equal((await s.read()).status, 'pending');
  assert.equal(await s.pay(body.clientSecret, true, 'promptpay'), 200);
  assert.deepEqual(s.webhook.answers, [200]);
  const order = await s.read();
  assert.deepEqual([order.status, order.paymentStatus, order.paymentMethod], ['confirmed', 'paid', 'promptpay']);

  await s.payments.confirm(s.id);
  assert.equal((await s.read()).history.length, 2);
  assert.equal((await s.intent(s.token, s.id)).body.error.code, 'already_paid');
});

test('confirm believes Stripe, not the app', async () => {
  const s = await withOrder();
  s.webhook.online = false;
  const { body } = await s.intent(s.token, s.id);
  assert.equal((await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id })).body.status, 'pending');
  await s.pay(body.clientSecret);
  assert.equal((await s.read()).status, 'pending'); // the webhook got lost
  assert.equal((await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id })).body.status, 'confirmed');
});

test('opening the payment twice does not create two payments', async () => {
  const s = await withOrder();
  const [one, two] = await Promise.all([s.intent(s.token, s.id), s.intent(s.token, s.id)]);
  const three = await s.intent(s.token, s.id);
  assert.equal(one.body.clientSecret, two.body.clientSecret);
  assert.equal(one.body.clientSecret, three.body.clientSecret);
  assert.equal(s.stripe.intents.size, 1);
  assert.equal([...s.stripe.intents.values()][0]!.amount, 4000_00);
});

test('an order that is too old cannot be paid, even before the clean-up has run', async () => {
  const s = await withOrder();
  s.clock.now += HALF_HOUR;
  assert.equal((await s.intent(s.token, s.id)).body.error.code, 'order_expired');
  assert.equal(s.stock(s.cup), 5);
});

test('opening the payment again after a lost webhook finds out that it is paid', async () => {
  const s = await withOrder();
  s.webhook.online = false;
  await s.pay((await s.intent(s.token, s.id)).body.clientSecret);
  assert.equal((await s.intent(s.token, s.id)).body.error.code, 'already_paid');
  assert.equal((await s.read()).status, 'confirmed');
});

test('forged, changed and old webhooks are refused', async () => {
  const s = await withOrder();
  const { body: { clientSecret } } = await s.intent(s.token, s.id);
  const event = JSON.stringify({ type: 'payment_intent.succeeded', data: { object: { id: clientSecret.split('_secret')[0] } } });
  const seconds = s.clock.now / 1000;
  const send = async (body: string, header?: string) =>
    (await s.api.request('/api/v1/payments/webhook', { method: 'POST', body, headers: header ? { 'stripe-signature': header } : {} })).status;

  assert.equal(await send(event), 400);
  assert.equal(await send(event, sign(event, 'whsec_other', seconds)), 400);
  assert.equal(await send(`${event} `, sign(event, SECRET, seconds)), 400);
  assert.equal(await send(event, sign(event, SECRET, seconds - 301)), 400);
  assert.equal(await send(event, sign(event, SECRET, seconds + 301)), 400);
  assert.equal(await send(event, sign(event, SECRET, seconds).replace('v1=', 'v0=')), 400);
  // Signed, but Stripe says that nobody has paid yet.
  assert.equal(await send(event, sign(event, SECRET, seconds)), 200);
  assert.equal((await s.read()).status, 'pending');
  // Written out once as Stripe describes it: HMAC-SHA256 of "timestamp.body", in hex.
  const mac = createHmac('sha256', SECRET).update(`${seconds}.${event}`).digest('hex');
  assert.ok(isSigned(event, `t=${seconds},v1=${mac}`, SECRET, s.clock.now));
  // While the secret is being rolled there are two signatures, and the test mode adds entries of its own.
  assert.ok(isSigned(event, `${sign(event, 'old', seconds)},${sign(event, SECRET, seconds).split(',')[1]},v0=x`, SECRET, s.clock.now));
});

test('goods of an unpaid order come back after half an hour, once', async () => {
  const s = await withOrder();
  const { body } = await s.intent(s.token, s.id);
  s.clock.now += HALF_HOUR - 1;
  await s.payments.cancelOverdue();
  assert.equal(s.stock(s.cup), 3);
  s.clock.now += 1;
  await Promise.all([s.payments.cancelOverdue(), s.payments.cancelOverdue(), s.call(s.token, 'POST', `/orders/${s.id}/cancel`)]);
  assert.equal(s.stock(s.cup), 5);
  assert.equal((await s.read()).status, 'cancelled');
  assert.equal(await s.pay(body.clientSecret), 400); // the payment is closed as well
  assert.equal((await s.intent(s.token, s.id)).body.error.code, 'order_expired');
});

test('an order that was paid at the last moment is kept, even if the webhook never came', async () => {
  const s = await withOrder();
  s.webhook.online = false;
  await s.pay((await s.intent(s.token, s.id)).body.clientSecret);
  s.clock.now += HALF_HOUR;
  await s.payments.cancelOverdue();
  assert.equal((await s.read()).status, 'confirmed');
  assert.equal(s.stock(s.cup), 3);
  assert.equal((await s.call(s.token, 'POST', `/orders/${s.id}/cancel`)).body.error.code, 'already_paid');
});

test('an order cancelled while its payment is being opened cannot be paid', async () => {
  const s = await withOrder();
  s.beforeStripe.run = async (path, method) => {
    if (method === 'POST' && path.endsWith('/payment_intents')) {
      s.beforeStripe.run = async () => {};
      await s.payments.cancel(s.id);
    }
  };
  assert.equal((await s.intent(s.token, s.id)).body.error.code, 'order_expired');
  assert.deepEqual([...s.stripe.intents.values()].map((intent) => intent.status), ['canceled']);
  assert.equal(s.stock(s.cup), 5);
});

test('a payment opened by another process in between keeps the order from being cancelled', async () => {
  const s = await withOrder();
  s.shop.rememberIntent(s.id, 'pi_other');
  assert.equal(s.shop.markCancelled(s.id, null), false);
  assert.equal(s.shop.markCancelled(s.id, 'pi_other'), true);
});

test('money that arrives for a cancelled order goes back, also when the first refund fails', async () => {
  const s = await withOrder();
  s.webhook.online = false;
  const { body } = await s.intent(s.token, s.id);
  await s.pay(body.clientSecret);
  // Nothing in the server leads here. Somebody has cancelled the order in the database.
  const row = s.shop.row(s.id);
  s.shop.markCancelled(s.id, row.intent_id);

  s.beforeStripe.run = async (path) => {
    if (path.endsWith('/refunds')) throw new Error('no connection');
  };
  assert.equal((await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id })).status, 500);
  assert.equal((await s.read()).paymentStatus, 'unpaid');
  let asked = 0;
  s.beforeStripe.run = async (path) => void (asked += Number(path.endsWith('/refunds')));
  for (let i = 0; i < 2; i++) await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id });
  assert.equal((await s.read()).paymentStatus, 'refunded');
  assert.equal(asked, 1);
  assert.deepEqual(s.stripe.refunds, [row.intent_id]);
});

test('Stripe out of reach: the order stays, and one stuck order does not hold up the others', async () => {
  const s = await withOrder();
  await s.intent(s.token, s.id);
  await s.put(s.token, s.cup, 1);
  const other = (await s.order(s.token, 2000_00, 'checkout-key-0002')).body;
  s.clock.now += HALF_HOUR;
  s.beforeStripe.run = async () => {
    throw new TypeError('fetch failed');
  };
  const failed: string[] = [];
  await s.payments.cancelOverdue((_error, order) => failed.push(order.number));
  assert.equal(failed.length, 1);
  assert.equal((await s.read()).status, 'pending');
  assert.equal((await s.call(s.token, 'GET', `/orders/${other.id}`)).body.status, 'cancelled');
  s.beforeStripe.run = async () => {};
  await s.payments.cancelOverdue();
  assert.equal(s.stock(s.cup), 5);
});

test('a payment that is still being processed holds the goods, one that was stopped at Stripe does not', async () => {
  const s = await withOrder();
  await s.intent(s.token, s.id);
  const intent = [...s.stripe.intents.values()][0]!;
  intent.status = 'processing';
  s.clock.now += HALF_HOUR;
  await s.payments.cancelOverdue();
  assert.equal((await s.call(s.token, 'POST', `/orders/${s.id}/cancel`)).body.error.code, 'payment_running');
  assert.deepEqual([(await s.read()).status, s.stock(s.cup)], ['pending', 3]);
  intent.status = 'canceled'; // in the dashboard
  await s.payments.cancelOverdue();
  assert.deepEqual([(await s.read()).status, s.stock(s.cup)], ['cancelled', 5]);
});

test('a wrong amount never confirms an order', async () => {
  const s = await withOrder();
  s.webhook.online = false;
  await s.pay((await s.intent(s.token, s.id)).body.clientSecret);
  [...s.stripe.intents.values()][0]!.amount_received = 1;
  assert.equal((await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id })).status, 500);
  assert.match(String(s.errors[0]), /received 1 thb, expected 400000 thb/);
  Object.assign([...s.stripe.intents.values()][0]!, { amount_received: 4000_00, currency: 'usd' });
  assert.equal((await s.call(s.token, 'POST', '/payments/confirm', { orderId: s.id })).status, 500);
  assert.equal((await s.read()).status, 'pending');
});

test('Stripe says that the same request is still running: ask again, with the same key', async () => {
  const keys: unknown[] = [];
  const answering = (busy: number) =>
    createStripe({
      secretKey: 'sk_test_1',
      wait: async () => {},
      fetch: async (_url, init) => {
        keys.push((init!.headers as Record<string, string>)['idempotency-key']);
        return keys.length <= busy
          ? Response.json({ error: { type: 'idempotency_error', message: 'busy' } }, { status: 409 })
          : Response.json({ id: 'pi_1' });
      },
    });
  assert.equal((await answering(2).createIntent(109_00, 'ABCD-EFGH')).id, 'pi_1');
  assert.deepEqual(keys, Array(3).fill('order-ABCD-EFGH'));
  keys.length = 0;
  await assert.rejects(answering(Infinity).createIntent(109_00, 'ABCD-EFGH'), { message: 'busy' });
  assert.equal(keys.length, 4);
});

test('the requests have the form Stripe documents', async () => {
  const seen: [string, RequestInit][] = [];
  const stripe = createStripe({
    secretKey: 'sk_test_1',
    fetch: async (url, init) => {
      seen.push([String(url), init!]);
      return Response.json(seen.length === 1 ? { id: 'pi_1' } : { error: { code: 'card_declined', message: 'no' } }, { status: seen.length === 1 ? 200 : 402 });
    },
  });
  await stripe.createIntent(109_00, 'ABCD-EFGH');
  const [url, init] = seen[0]!;
  assert.equal(url, 'https://api.stripe.com/v1/payment_intents');
  assert.deepEqual(init.headers, {
    authorization: 'Bearer sk_test_1', 'content-type': 'application/x-www-form-urlencoded', 'idempotency-key': 'order-ABCD-EFGH',
  });
  assert.deepEqual(Object.fromEntries(new URLSearchParams(init.body as string)), {
    amount: '10900', currency: 'thb', 'automatic_payment_methods[enabled]': 'true', description: 'Order ABCD-EFGH', 'metadata[order]': 'ABCD-EFGH',
  });
  await assert.rejects(stripe.getIntent('pi_1'), { code: 'card_declined', message: 'no' });
  await assert.rejects(stripe.refund('pi_1'));
  assert.equal((seen[2]![1].headers as Record<string, string>)['idempotency-key'], 'refund-pi_1'); // asked twice, paid back once
});
