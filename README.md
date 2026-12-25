# rn-ecom-app

A shop in React Native, together with the small API it needs: catalog, cart, checkout, payment and order
tracking. It is meant as a starting point, so the parts that are usually left as an
exercise are done: the last cup is sold once, a lost answer does not order twice, and only Stripe decides
whether something is paid.

![Catalog, cart, order and a product in dark mode](docs/screens.png)

## Run it

Node 22.18 or newer. No account, database or emulator is needed for this:

```bash
git clone https://github.com/kasidit-wansudon/rn-ecom-app.git
cd rn-ecom-app
npm install
SHOP_KEY=dev npm run server   # API on http://localhost:4000, with play money
npm run web                   # in a second terminal: the app in the browser
```

Put something in the cart, order it, pay with play money. Then be the person who packs, with the number
from the order screen, and open the order again:

```bash
curl -X POST http://localhost:4000/api/v1/shop/orders/AVMG-YKYP/status \
  -H 'authorization: Bearer dev' -H 'content-type: application/json' -d '{"status":"shipped"}'
```

For a phone or simulator use `npm run ios` or `npm run android`. This builds the native app, so Xcode or
Android Studio has to be installed.

## What happens when something goes wrong

| Situation | What the shop does |
|---|---|
| Two people want the last piece | Taking goods and creating the order is one database transaction. The second one reads "Sold out". |
| The answer to "Order" gets lost | The app sends the same key again and gets the order that already exists. |
| A price changes during the checkout | The order is refused until the user has seen the new total. |
| No connection in the cart | Changes show at once, are stored on the phone and sent later. They are absolute quantities, so sending one twice is harmless. |
| Nobody pays | After 30 minutes the payment is closed at Stripe first, then the goods go back on the shelf. |
| Money arrives at the last second | If Stripe says it was paid, the order is kept. If the order is already cancelled, the money is refunded. |
| The webhook never comes | The app makes the server ask Stripe when the payment sheet closes. The app's own word is not enough. |

Amounts are whole satang everywhere (`12900` is ฿129). An order keeps the names and prices of its day.

## Real payments

Copy `.env.example` to `.env` and fill in the Stripe keys. The server then talks to Stripe and the app
opens Stripe's payment sheet with everything your dashboard allows, for example cards and PromptPay
(PromptPay needs a Thai Stripe account). Point a webhook for `payment_intent.succeeded` at
`/api/v1/payments/webhook`. The data is then kept in `shop.sqlite`; an empty one is filled with the demo
goods once.

This path is written after Stripe's documentation. **It has not been used with a real Stripe account.** The
tests and the demo run it against [`server/fakeStripe.ts`](server/fakeStripe.ts), which answers in Stripe's
format and signs its webhooks the same way.

## API

Everything is below `/api/v1`. The app gets a guest token from `POST /session` and sends it as
`Authorization: Bearer`. A refusal looks like `{"error":{"code":"out_of_stock","message":"Only 2 left","available":2}}`.

| Method | Path | |
|---|---|---|
| GET | `/products?q=&category=&sort=newest\|cheapest\|dearest&cursor=&limit=` | a page and the cursor of the next one |
| GET | `/products/:id`, `/categories` | |
| GET | `/cart` | with the prices and stock of now |
| PUT, DELETE | `/cart/items/:productId` | `{"qty": 2}` sets the quantity |
| POST | `/orders` | header `Idempotency-Key`, body `{"address": {...}, "expectedTotal": 89000}` |
| GET | `/orders`, `/orders/:id` | |
| POST | `/orders/:id/cancel` | as long as it is not paid |
| POST | `/payments/intent`, `/payments/confirm` | `{"orderId": 1}` |
| POST | `/payments/webhook` | for Stripe, signature required |
| POST | `/shop/orders/:number/status` | for the packers, needs `SHOP_KEY` |

## Where things are

`server/` is plain TypeScript that Node runs without a build: `shop.ts` has the rules for stock and orders,
`payments.ts` keeps them in step with Stripe, `contract.ts` holds the types both sides share. In `src/`,
`cart.ts` is the cart that works offline, `api.ts` the client, `screens/` the rest. Built with Expo 58,
React Navigation 7, Zustand, Hono and the SQLite that comes with Node.

## Tests

```bash
npm test            # server with node:test, then the app with Jest
npm run typecheck
```

The app tests render the real screens and connect them to the real server code in the same process, over a
line that can drop requests, lose answers and answer late. One server test lets four processes sell the
last twelve cups of one database.

## Limits

- Guests only: no accounts and no login. A new phone starts with an empty order list.
- No push messages. An order screen shows the new state when it is opened.
- An order that is paid can only be cancelled and refunded in the Stripe dashboard, and the shop does not
  notice it.
- One currency (baht) and Thai addresses. Shipping is ฿50, free from ฿1,500.
- No rate limit, and one server process with SQLite. Put a proxy with TLS and limits in front of it.
- Ordering and paying was tried in Chrome, WebKit and Firefox, dark mode in Chrome only. The app bundles for
  iOS and Android, but nobody has opened it on a phone or simulator yet.
- The shop, its goods and prices are made up; the pictures were drawn for it.

## License

MIT
