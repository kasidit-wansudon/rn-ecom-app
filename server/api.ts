import { serveStatic } from '@hono/node-server/serve-static';
import { timingSafeEqual } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import type { PaymentStart } from './contract.ts';
import type { Payments } from './payments.ts';
import { Refusal, type Shop } from './shop.ts';
import { isSigned, type Intent } from './stripe.ts';

export interface ApiOptions {
  shop: Shop;
  payments: Payments;
  provider: PaymentStart['provider'];
  publishableKey: string;
  webhookSecret: string;
  /** Without it the endpoint for the packers does not exist. */
  shopKey?: string;
  now?: () => number;
  log?: (error: unknown) => void;
}

export function createApi({ shop, payments, provider, publishableKey, webhookSecret, shopKey, now = Date.now, log = console.error }: ApiOptions) {
  const api = new Hono().basePath('/api/v1');
  const bearer = (c: Context) => c.req.header('authorization')?.replace(/^Bearer /i, '') ?? '';
  const user = (c: Context) => shop.userOf(bearer(c));
  const json = async (c: Context): Promise<Record<string, unknown>> => {
    const body: unknown = await c.req.json().catch(() => null);
    if (typeof body !== 'object' || body === null) throw new Refusal(400, 'bad_json', 'The body has to be a JSON object');
    return body as Record<string, unknown>;
  };
  const number = (value: unknown) => {
    const id = Number(value);
    if (!Number.isSafeInteger(id)) throw new Refusal(404, 'not_found', 'Not found');
    return id;
  };

  api.use(cors());
  api.use(bodyLimit({
    maxSize: 256 * 1024,
    onError: (c) => c.json({ error: { code: 'too_large', message: 'This request is too large' } }, 413),
  }));

  api.post('/session', (c) => c.json({ token: shop.createGuest() }, 201));

  api.get('/categories', (c) => c.json(shop.categories()));
  api.get('/products', (c) => c.json(shop.products({ ...c.req.query(), limit: Number(c.req.query('limit')) })));
  api.get('/products/:id', (c) => c.json(shop.product(number(c.req.param('id')))));

  api.get('/cart', (c) => c.json(shop.cart(user(c))));
  api.put('/cart/items/:productId', async (c) => c.json(shop.setCartItem(user(c), number(c.req.param('productId')), (await json(c)).qty)));
  api.delete('/cart/items/:productId', (c) => c.json(shop.setCartItem(user(c), number(c.req.param('productId')), 0)));

  api.get('/orders', (c) => c.json(shop.orders(user(c))));
  api.get('/orders/:id', (c) => c.json(shop.order(user(c), number(c.req.param('id')))));
  api.post('/orders', async (c) => {
    const { order, created } = shop.placeOrder(user(c), c.req.header('idempotency-key'), await json(c));
    return c.json(order, created ? 201 : 200);
  });
  api.post('/orders/:id/cancel', async (c) => {
    const mine = shop.order(user(c), number(c.req.param('id')));
    await payments.cancel(mine.id);
    return c.json(shop.order(user(c), mine.id));
  });

  api.post('/payments/intent', async (c) => {
    const mine = shop.order(user(c), number((await json(c)).orderId));
    return c.json({ provider, publishableKey, ...(await payments.start(mine.id)) } satisfies PaymentStart);
  });
  api.post('/payments/confirm', async (c) => {
    const mine = shop.order(user(c), number((await json(c)).orderId));
    await payments.confirm(mine.id);
    return c.json(shop.order(user(c), mine.id));
  });
  api.post('/payments/webhook', async (c) => {
    const body = await c.req.text();
    if (!isSigned(body, c.req.header('stripe-signature') ?? '', webhookSecret, now())) {
      throw new Refusal(400, 'bad_signature', 'The signature does not fit');
    }
    const event = JSON.parse(body) as { type: string; data: { object: Intent } };
    // An event carries the charge only as an id. Ask for the whole payment, it is also the newer state.
    const order = event.type === 'payment_intent.succeeded' ? shop.rowOfIntent(event.data.object.id) : undefined;
    if (order) await payments.confirm(order.id);
    return c.json({ received: true }); // an error above answers 500, then Stripe sends the event again
  });

  api.post('/shop/orders/:number/status', async (c) => {
    if (!shopKey) return c.notFound();
    const [given, wanted] = [Buffer.from(bearer(c)), Buffer.from(shopKey)];
    if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new Refusal(401, 'no_access', 'Wrong shop key');
    return c.json(shop.advance(c.req.param('number'), (await json(c)).status));
  });

  const app = new Hono();
  app.route('/', api);
  app.use('/images/*', serveStatic({ root: import.meta.dirname }));
  app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));
  app.onError((error, c) => {
    if (error instanceof Refusal) return c.json({ error: error.body }, error.status);
    log(error);
    return c.json({ error: { code: 'internal', message: 'Something went wrong on our side' } }, 500);
  });
  return app;
}
