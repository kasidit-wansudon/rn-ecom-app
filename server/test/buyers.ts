// Started several times at once by orders.test.ts: every guest wants one piece and says whether he got it.
import { openDb } from '../db.ts';
import { createShop, Refusal } from '../shop.ts';
import { address } from './setup.ts';

const [file, product, count] = process.argv.slice(2);
const shop = createShop(openDb(file));
let sold = 0;
for (let buyer = 0; buyer < Number(count); buyer++) {
  try {
    const user = shop.userOf(shop.createGuest());
    const { total } = shop.setCartItem(user, Number(product), 1);
    await new Promise((resolve) => setTimeout(resolve, 2));
    shop.placeOrder(user, 'checkout-key-0001', { address, expectedTotal: total });
    sold++;
  } catch (error) {
    if (!(error instanceof Refusal) || error.body.code !== 'out_of_stock') throw error;
  }
}
console.log(sold);
