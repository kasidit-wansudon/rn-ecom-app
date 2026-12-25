import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openDb } from '../db.ts';
import { address, addProduct, startShop } from './setup.ts';

test('an order takes the goods, keeps the price and empties the cart', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 320_00, 5);
  const token = await s.guest();
  assert.equal((await s.put(token, cup, 2)).body.total, 690_00);

  const { status, body } = await s.order(token, 690_00);
  assert.equal(status, 201);
  assert.match(body.number, /^\w{4}-\w{4}$/);
  assert.deepEqual([body.status, body.subtotal, body.shipping, body.total], ['pending', 640_00, 50_00, 690_00]);
  assert.equal(s.stock(cup), 3);
  assert.equal((await s.call(token, 'GET', '/cart')).body.lines.length, 0);

  s.db.exec(`UPDATE products SET price = 999900, name = 'renamed'`);
  const later = (await s.call(token, 'GET', `/orders/${body.id}`)).body;
  assert.deepEqual([later.items[0].name, later.items[0].unitPrice, later.total], ['cup', 320_00, 690_00]);
});

test('shipping is free from 1500 baht on', async () => {
  const s = startShop();
  const almost = addProduct(s.db, 'almost', 1499_99, 5);
  const enough = addProduct(s.db, 'enough', 1500_00, 5);
  const token = await s.guest();
  assert.equal((await s.put(token, almost, 1)).body.shipping, 50_00);
  await s.put(token, almost, 0);
  assert.equal((await s.put(token, enough, 1)).body.shipping, 0);
});

test('asking twice for the same checkout gives one order', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 2000_00, 5);
  const token = await s.guest();
  await s.put(token, cup, 1);
  const first = await s.order(token, 2000_00);
  const again = await s.order(token, 2000_00);
  assert.deepEqual([first.status, again.status], [201, 200]);
  assert.equal(again.body.id, first.body.id);
  assert.equal(s.stock(cup), 4);

  const changed = await s.order(token, 2000_00, undefined, { ...address, line: '2 Other Road' });
  assert.deepEqual([changed.status, changed.body.error.code, changed.body.error.orderId], [409, 'already_ordered', first.body.id]);
});

test('the key of one guest does not open the order of another', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 2000_00, 5);
  const [ada, bob] = [await s.guest(), await s.guest()];
  await s.put(ada, cup, 1);
  await s.put(bob, cup, 1);
  const first = await s.order(ada, 2000_00);
  const second = await s.order(bob, 2000_00);
  assert.equal(second.status, 201);
  assert.notEqual(second.body.id, first.body.id);

  for (const [method, path, body] of [
    ['GET', `/orders/${first.body.id}`], ['POST', `/orders/${first.body.id}/cancel`],
    ['POST', '/payments/intent', { orderId: first.body.id }], ['POST', '/payments/confirm', { orderId: first.body.id }],
  ] as const) assert.equal((await s.call(bob, method, path, body)).status, 404, path);
  assert.equal((await s.call(bob, 'GET', '/orders')).body.length, 1);
  assert.equal((await s.call('nonsense', 'GET', '/orders')).status, 401);
});

test('a changed price or missing goods stop the order and leave everything as it was', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 100_00, 5);
  const jar = addProduct(s.db, 'jar', 200_00, 2);
  const token = await s.guest();
  await s.put(token, cup, 1);
  await s.put(token, jar, 2);

  s.db.exec(`UPDATE products SET price = 12000 WHERE sku = 'cup'`);
  assert.equal((await s.order(token, 550_00)).body.error.code, 'price_changed');
  s.db.exec(`UPDATE products SET stock = 1 WHERE sku = 'jar'`);
  const { body } = await s.order(token, 570_00);
  assert.deepEqual([body.error.code, body.error.productId, body.error.available], ['out_of_stock', jar, 1]);

  assert.deepEqual([s.stock(cup), s.stock(jar)], [5, 1]);
  assert.equal((await s.call(token, 'GET', '/cart')).body.lines.length, 2);
  assert.equal((await s.call(token, 'GET', '/orders')).body.length, 0);
});

test('nonsense is refused', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 100_00, 5);
  const token = await s.guest();
  for (const qty of [-1, 1.5, 100, '2', null, undefined]) assert.equal((await s.put(token, cup, qty)).status, 400, String(qty));
  assert.equal((await s.put(token, cup, 6)).body.error.available, 5);
  assert.equal((await s.put(token, 999, 1)).status, 404);
  for (const path of ['/products/abc', '/products/1.5', '/orders/abc']) assert.equal((await s.call(token, 'GET', path)).status, 404, path);
  assert.equal((await s.order(token, 0)).body.error.code, 'cart_empty');
  await s.put(token, cup, 1);
  assert.equal((await s.order(token, 150_00, 'short')).body.error.code, 'bad_key');
  for (const to of [null, 'here', { ...address, postcode: '1050' }, { ...address, phone: '12' }, { ...address, name: ' ' }, { ...address, line: 7 }]) {
    assert.equal((await s.order(token, 150_00, undefined, to)).body.error.code, 'bad_address');
  }
  assert.equal((await s.api.request('/api/v1/orders', { method: 'POST', body: '{', headers: { authorization: `Bearer ${token}` } })).status, 400);
  const huge = await s.order(token, 150_00, undefined, { ...address, line: 'x'.repeat(300_000) });
  assert.deepEqual([huge.status, huge.body.error.code, s.errors.length], [413, 'too_large', 0]);
});

test('four processes sell the last twelve cups to forty buyers', { timeout: 60_000 }, async () => {
  const folder = mkdtempSync(join(tmpdir(), 'shop-'));
  try {
    const file = join(folder, 'shop.sqlite');
    const db = openDb(file);
    const cup = addProduct(db, 'cup', 2000_00, 12);
    const buyers = () =>
      new Promise<number>((resolve, reject) => {
        const child = spawn(process.execPath, [join(import.meta.dirname, 'buyers.ts'), file, String(cup), '10'], { stdio: ['ignore', 'pipe', 'inherit'] });
        let output = '';
        child.stdout.on('data', (chunk) => (output += chunk));
        child.on('exit', (code) => (code === 0 ? resolve(Number(output)) : reject(new Error(`exit ${code}`))));
      });
    const sold = await Promise.all([buyers(), buyers(), buyers(), buyers()]);
    assert.equal(sold.reduce((a, b) => a + b), 12);
    assert.deepEqual({ ...db.prepare('SELECT stock, (SELECT SUM(qty) FROM order_items) AS sold FROM products').get() }, { stock: 0, sold: 12 });
    db.close();
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test('the packers move an order one step at a time', async () => {
  const s = startShop();
  const cup = addProduct(s.db, 'cup', 2000_00, 5);
  const token = await s.guest();
  await s.put(token, cup, 1);
  const { body: order } = await s.order(token, 2000_00);
  const to = (status: string, key = 'packer') => s.call(key, 'POST', `/shop/orders/${order.number}/status`, { status });

  assert.equal((await to('shipped')).body.error.code, 'wrong_status'); // not paid
  await s.pay((await s.intent(token, order.id)).body.clientSecret);
  assert.equal((await to('delivered')).body.error.code, 'wrong_status');
  for (const key of [token, 'packed', '']) assert.equal((await to('shipped', key)).status, 401); // 'packed' is as long as the real one
  assert.equal((await to('shipped')).status, 200);
  s.clock.now += 60_000;
  const { body } = await to('delivered');
  assert.deepEqual(body.history.map((step: { status: string }) => step.status), ['pending', 'confirmed', 'shipped', 'delivered']);
  assert.equal((await to('cancelled')).status, 400);
});

test('without a shop key nobody is a packer, not even with an empty one', async () => {
  const s = startShop({ shopKey: '' });
  assert.equal((await s.call('', 'POST', '/shop/orders/AAAA-AAAA/status', { status: 'shipped' })).status, 404);
});
