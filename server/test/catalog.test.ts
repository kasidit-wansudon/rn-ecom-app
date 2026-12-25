import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import type { ProductPage } from '../contract.ts';
import { seed } from '../seed.ts';
import { addProduct, startShop } from './setup.ts';

async function scroll(s: ReturnType<typeof startShop>, query: string, between: () => void = () => {}) {
  const names: string[] = [];
  let cursor: string | null = '';
  while (cursor !== null) {
    const { body }: { body: ProductPage } = await s.call('', 'GET', `/products?limit=2&${query}&cursor=${cursor}`);
    names.push(...body.products.map((product) => product.name));
    cursor = body.nextCursor;
    between();
  }
  return names;
}

test('every sort order shows each product once, also with equal prices', async () => {
  const s = startShop();
  for (const [name, price] of [['a', 300], ['b', 100], ['c', 200], ['d', 100], ['e', 100]] as const) addProduct(s.db, name, price, 1);
  assert.deepEqual(await scroll(s, 'sort=newest'), ['e', 'd', 'c', 'b', 'a']);
  assert.deepEqual(await scroll(s, 'sort=cheapest'), ['b', 'd', 'e', 'c', 'a']);
  assert.deepEqual(await scroll(s, 'sort=dearest'), ['a', 'c', 'e', 'd', 'b']);
});

test('products that arrive while somebody scrolls do not repeat others', async () => {
  const s = startShop();
  for (const name of ['a', 'b', 'c', 'd', 'e']) addProduct(s.db, name, 100, 1);
  let next = 0;
  assert.deepEqual(await scroll(s, 'sort=newest', () => addProduct(s.db, `new${next++}`, 100, 1)), ['e', 'd', 'c', 'b', 'a']);
});

test('search finds all words in any order and takes % and _ literally', async () => {
  const s = startShop();
  addProduct(s.db, 'one', 100, 1, { name: 'Blue rice bowl' });
  addProduct(s.db, 'two', 100, 1, { name: 'Bowl 50% off', category: 'Sale' });
  addProduct(s.db, 'three', 100, 1, { name: "Potter's cup" });
  assert.deepEqual(await scroll(s, 'q=BOWL%20blue'), ['Blue rice bowl']);
  assert.deepEqual(await scroll(s, 'q=%25'), ['Bowl 50% off']);
  assert.deepEqual(await scroll(s, 'q=_'), []);
  assert.deepEqual(await scroll(s, `q=${encodeURIComponent("potter's")}`), ["Potter's cup"]);
  assert.deepEqual(await scroll(s, 'q=bowl&category=Sale'), ['Bowl 50% off']);
});

test('unknown sort orders and cursors are refused, not guessed', async () => {
  const s = startShop();
  for (const query of ['sort=price%3B--', 'sort=constructor', 'cursor=%27', 'cursor=YWJj']) {
    assert.equal((await s.call('', 'GET', `/products?${query}`)).status, 400, query);
  }
  assert.equal((await s.call('', 'GET', '/products/abc')).status, 404);
});

test('the demo goods fill an empty shop and do not come back into a real one', async () => {
  const s = startShop();
  seed(s.db);
  const { products } = s.shop.products({ limit: 50 });
  assert.equal(products.length, 15);
  for (const { image } of products) assert.ok(existsSync(join(import.meta.dirname, '..', image)), image);
  s.db.exec(`DELETE FROM products WHERE sku <> 'CUP-CEL'`);
  seed(s.db);
  assert.equal(s.shop.products({ limit: 50 }).products.length, 1);
});
