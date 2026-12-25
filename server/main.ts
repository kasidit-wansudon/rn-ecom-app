import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { createApi } from './api.ts';
import { openDb } from './db.ts';
import { createFakeStripe } from './fakeStripe.ts';
import { createPayments } from './payments.ts';
import { seed } from './seed.ts';
import { createShop } from './shop.ts';
import { createStripe } from './stripe.ts';

const { STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY, STRIPE_WEBHOOK_SECRET, SHOP_KEY, DB_PATH, NODE_ENV } = process.env;
const port = Number(process.env.PORT ?? 4000);
const demo = !STRIPE_SECRET_KEY;

if (demo && NODE_ENV === 'production') throw new Error('STRIPE_SECRET_KEY is missing. Without it everybody could pay with play money');
if (!demo && !(STRIPE_PUBLISHABLE_KEY && STRIPE_WEBHOOK_SECRET)) throw new Error('STRIPE_PUBLISHABLE_KEY and STRIPE_WEBHOOK_SECRET are missing');

const webhookSecret = STRIPE_WEBHOOK_SECRET ?? randomBytes(16).toString('hex');
const fake = demo
  ? createFakeStripe({
      webhookSecret,
      deliver: async (body, signature) => app.request('/api/v1/payments/webhook', { method: 'POST', body, headers: { 'stripe-signature': signature } }),
    })
  : null;

// The stand-in forgets its payments on restart, so the orders of a demo must not survive it either.
const db = openDb(demo ? ':memory:' : (DB_PATH ?? 'shop.sqlite'));
seed(db);
const shop = createShop(db);
const payments = createPayments(shop, createStripe({ secretKey: STRIPE_SECRET_KEY ?? 'demo', fetch: fake?.fetch }));
const app = createApi({
  shop, payments, webhookSecret, shopKey: SHOP_KEY,
  provider: demo ? 'demo' : 'stripe',
  publishableKey: STRIPE_PUBLISHABLE_KEY ?? '',
});
if (fake) app.route('/', fake.app);

setInterval(() => void payments.cancelOverdue((error, order) => console.error(`Order ${order.number} could not be cancelled:`, error)), 60_000);

serve({ fetch: app.fetch, port }, () => {
  console.log(`Shop API on http://localhost:${port}/api/v1 ${demo ? '(demo: play money, forgets everything on restart)' : '(Stripe)'}`);
});
