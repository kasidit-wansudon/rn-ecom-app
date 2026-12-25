import { createHash, randomBytes, randomInt } from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { checkAddress, totals } from './contract.ts';
import type { Address, ApiErrorBody, Cart, CartLine, Order, OrderStatus, Product, ProductPage, Sort } from './contract.ts';
import { transaction, type Db } from './db.ts';

export class Refusal extends Error {
  readonly status: 400 | 401 | 404 | 409;
  readonly body: ApiErrorBody;
  constructor(status: Refusal['status'], code: string, message: string, more: Partial<ApiErrorBody> = {}) {
    super(message);
    this.status = status;
    this.body = { code, message, ...more };
  }
}

export interface OrderRow {
  id: number;
  number: string;
  status: OrderStatus;
  payment_status: Order['paymentStatus'];
  intent_id: string | null;
  total: number;
  pay_before: number;
}

const MAX_QTY = 99;
const SORTS: Record<Sort, { column: string; direction: 'ASC' | 'DESC' }> = {
  newest: { column: 'id', direction: 'DESC' },
  cheapest: { column: 'price', direction: 'ASC' },
  dearest: { column: 'price', direction: 'DESC' },
};

const hash = (text: string) => createHash('sha256').update(text).digest('hex');

export function createShop(db: Db, { now = Date.now, holdMinutes = 30 } = {}) {
  const get = <T>(sql: string, ...values: SQLInputValue[]) => db.prepare(sql).get(...values) as T | undefined;
  const all = <T>(sql: string, ...values: SQLInputValue[]) => db.prepare(sql).all(...values) as T[];
  const run = (sql: string, ...values: SQLInputValue[]) => db.prepare(sql).run(...values);

  // --- guests -------------------------------------------------------------

  function createGuest(): string {
    const token = randomBytes(32).toString('base64url');
    run('INSERT INTO users (token_hash, created_at) VALUES (?, ?)', hash(token), now());
    return token;
  }

  function userOf(token: string): number {
    const user = get<{ id: number }>('SELECT id FROM users WHERE token_hash = ?', hash(token));
    if (!user) throw new Refusal(401, 'no_session', 'Unknown or missing session');
    return user.id;
  }

  // --- catalog ------------------------------------------------------------

  /**
   * The cursor names the last product that was sent, not a page number: products that are added or sold
   * out while somebody scrolls neither repeat a row nor hide one.
   */
  function products(query: { q?: string; category?: string; sort?: string; cursor?: string; limit?: number }): ProductPage {
    const sort = (query.sort ?? 'newest') as Sort;
    if (!Object.hasOwn(SORTS, sort)) throw new Refusal(400, 'bad_sort', 'sort is newest, cheapest or dearest');
    const { column, direction } = SORTS[sort];
    const limit = Math.min(Math.max(Math.trunc(query.limit || 12), 1), 50);
    const where: string[] = [];
    const values: SQLInputValue[] = [];

    for (const word of (query.q ?? '').trim().split(/\s+/).filter(Boolean).slice(0, 8)) {
      const pattern = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
      where.push(`(name LIKE ? ESCAPE '\\' OR description LIKE ? ESCAPE '\\' OR sku LIKE ? ESCAPE '\\')`);
      values.push(pattern, pattern, pattern);
    }
    if (query.category) {
      where.push('category = ?');
      values.push(query.category);
    }
    if (query.cursor) {
      const [last, id] = Buffer.from(query.cursor, 'base64url').toString().split(':').map(Number);
      if (!Number.isSafeInteger(last) || !Number.isSafeInteger(id)) throw new Refusal(400, 'bad_cursor', 'Unknown cursor');
      where.push(`(${column}, id) ${direction === 'ASC' ? '>' : '<'} (?, ?)`);
      values.push(last!, id!);
    }

    const rows = all<Product>(
      `SELECT * FROM products ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY ${column} ${direction}, id ${direction} LIMIT ?`,
      ...values,
      limit + 1,
    );
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const more = rows.length > limit && last;
    return {
      products: page,
      nextCursor: more ? Buffer.from(`${column === 'id' ? last.id : last.price}:${last.id}`).toString('base64url') : null,
    };
  }

  function product(id: number): Product {
    const found = get<Product>('SELECT * FROM products WHERE id = ?', id);
    if (!found) throw new Refusal(404, 'no_product', 'This product does not exist');
    return found;
  }

  const categories = () => all<{ category: string }>('SELECT DISTINCT category FROM products ORDER BY category').map((row) => row.category);

  // --- cart ---------------------------------------------------------------

  function cart(user: number): Cart {
    const lines = all<CartLine>(
      `SELECT p.id AS productId, p.name, p.image, p.price, p.stock, c.qty
       FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = ? ORDER BY c.rowid`,
      user,
    );
    return { lines, ...totals(lines) };
  }

  /** Sets the quantity, it does not add to it: a request that is sent twice changes nothing. */
  function setCartItem(user: number, productId: number, qty: unknown): Cart {
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 0 || qty > MAX_QTY) {
      throw new Refusal(400, 'bad_qty', `qty is a whole number from 0 to ${MAX_QTY}`);
    }
    if (qty === 0) {
      run('DELETE FROM cart_items WHERE user_id = ? AND product_id = ?', user, productId);
      return cart(user);
    }
    const { stock } = product(productId);
    if (qty > stock) throw outOfStock(productId, stock);
    run(
      `INSERT INTO cart_items (user_id, product_id, qty) VALUES (?, ?, ?)
       ON CONFLICT (user_id, product_id) DO UPDATE SET qty = excluded.qty`,
      user, productId, qty,
    );
    return cart(user);
  }

  function outOfStock(productId: number, available: number) {
    const message = available === 0 ? 'Sold out' : `Only ${available} left`;
    return new Refusal(409, 'out_of_stock', message, { productId, available });
  }

  // --- orders -------------------------------------------------------------

  /**
   * Turns the cart into an order: takes the goods from the stock, keeps the prices, empties the cart.
   * All of it or nothing. `key` belongs to one visit to the checkout: when the answer got lost and the app
   * asks again, it gets the order that already exists.
   */
  function placeOrder(user: number, key: unknown, input: { address?: unknown; expectedTotal?: unknown }): { order: Order; created: boolean } {
    if (typeof key !== 'string' || key.length < 16 || key.length > 100) {
      throw new Refusal(400, 'bad_key', 'The Idempotency-Key header needs 16 to 100 characters');
    }
    const given = (typeof input.address === 'object' && input.address !== null ? input.address : {}) as Record<keyof Address, string>;
    const [field, problem] = Object.entries(checkAddress(given))[0] ?? [];
    if (field) throw new Refusal(400, 'bad_address', `${field}: ${problem}`);
    const fields = ['name', 'phone', 'line', 'district', 'province', 'postcode'] as const;
    const address = JSON.stringify(Object.fromEntries(fields.map((each) => [each, given[each].trim()])));
    const body = hash(JSON.stringify([address, input.expectedTotal]));

    return transaction(db, () => {
      const before = get<{ id: number; checkout_body: string }>(
        'SELECT id, checkout_body FROM orders WHERE user_id = ? AND checkout_key = ?', user, key,
      );
      if (before && before.checkout_body !== body) {
        throw new Refusal(409, 'already_ordered', 'This order went through with the details you entered first', { orderId: before.id });
      }
      if (before) return { order: order(user, before.id), created: false };

      const { lines, subtotal, shipping, total } = cart(user);
      if (lines.length === 0) throw new Refusal(409, 'cart_empty', 'The cart is empty');
      const short = lines.find((each) => each.qty > each.stock);
      if (short) throw outOfStock(short.productId, short.stock);
      if (total !== input.expectedTotal) throw new Refusal(409, 'price_changed', 'A price has changed. Please check the new total');

      const { lastInsertRowid } = run(
        `INSERT INTO orders (number, user_id, subtotal, shipping, total, address, checkout_key, checkout_body, created_at, pay_before)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        orderNumber(), user, subtotal, shipping, total, address, key, body, now(), now() + holdMinutes * 60_000,
      );
      const id = Number(lastInsertRowid);
      for (const each of lines) {
        run('UPDATE products SET stock = stock - ? WHERE id = ?', each.qty, each.productId);
        run('INSERT INTO order_items VALUES (?, ?, ?, ?, ?, ?)', id, each.productId, each.name, each.image, each.qty, each.price);
      }
      run('DELETE FROM cart_items WHERE user_id = ?', user);
      record(id, 'pending');
      return { order: order(user, id), created: true };
    });
  }

  /** Without letters and digits that look alike, for reading it out on the phone. */
  function orderNumber(): string {
    const letters = 'ACDEFGHJKLMNPQRTUVWXY34679';
    return Array.from({ length: 8 }, () => letters[randomInt(letters.length)]).join('').replace(/(.{4})/, '$1-');
  }

  const record = (id: number, status: OrderStatus) => run('INSERT INTO order_events VALUES (?, ?, ?)', id, status, now());

  function order(user: number, id: number): Order {
    const row = get<Record<string, any>>('SELECT * FROM orders WHERE id = ? AND user_id = ?', id, user);
    if (!row) throw new Refusal(404, 'no_order', 'This order does not exist');
    const date = (at: number) => new Date(at).toISOString();
    return {
      id: row.id,
      number: row.number,
      status: row.status,
      paymentStatus: row.payment_status,
      paymentMethod: row.payment_method,
      subtotal: row.subtotal,
      shipping: row.shipping,
      total: row.total,
      address: JSON.parse(row.address),
      items: all('SELECT product_id AS productId, name, image, qty, unit_price AS unitPrice FROM order_items WHERE order_id = ?', id),
      history: all<{ status: OrderStatus; at: number }>('SELECT status, at FROM order_events WHERE order_id = ? ORDER BY rowid', id)
        .map(({ status, at }) => ({ status, at: date(at) })),
      createdAt: date(row.created_at),
      payBefore: date(row.pay_before),
    };
  }

  const orders = (user: number) =>
    all<{ id: number }>('SELECT id FROM orders WHERE user_id = ? ORDER BY id DESC', user).map(({ id }) => order(user, id));

  // --- the steps of an order ----------------------------------------------
  // Each one says in its WHERE from which state it starts, and returns false when somebody else was faster.

  function rememberIntent(id: number, intentId: string): boolean {
    return run(`UPDATE orders SET intent_id = ? WHERE id = ? AND status = 'pending' AND (intent_id IS NULL OR intent_id = ?)`, intentId, id, intentId).changes === 1;
  }

  function markPaid(id: number, method: string | null): boolean {
    return transaction(db, () => {
      const { changes } = run(
        `UPDATE orders SET status = 'confirmed', payment_status = 'paid', payment_method = ? WHERE id = ? AND status = 'pending'`, method, id,
      );
      if (changes) record(id, 'confirmed');
      return changes === 1;
    });
  }

  /** `intentId` is the payment that has been stopped. If the order got another one meanwhile, nothing happens. */
  function markCancelled(id: number, intentId: string | null): boolean {
    return transaction(db, () => {
      const { changes } = run(`UPDATE orders SET status = 'cancelled' WHERE id = ? AND status = 'pending' AND intent_id IS ?`, id, intentId);
      if (!changes) return false;
      run(
        `UPDATE products SET stock = stock + i.qty FROM order_items i WHERE i.order_id = ? AND i.product_id = products.id`, id,
      );
      record(id, 'cancelled');
      return true;
    });
  }

  const markRefunded = (id: number, method: string | null) =>
    run(`UPDATE orders SET payment_status = 'refunded', payment_method = ? WHERE id = ? AND status = 'cancelled'`, method, id);

  /** For the people who pack: confirmed -> shipped -> delivered, one step at a time. */
  function advance(number: string, status: unknown): Order {
    const from = status === 'shipped' ? 'confirmed' : status === 'delivered' ? 'shipped' : null;
    if (!from) throw new Refusal(400, 'bad_status', 'status is shipped or delivered');
    return transaction(db, () => {
      const row = get<{ id: number; user_id: number; status: string }>('SELECT id, user_id, status FROM orders WHERE number = ?', number);
      if (!row) throw new Refusal(404, 'no_order', 'This order does not exist');
      if (row.status !== from) throw new Refusal(409, 'wrong_status', `The order is ${row.status}, not ${from}`);
      run('UPDATE orders SET status = ? WHERE id = ?', status as string, row.id);
      record(row.id, status as OrderStatus);
      return order(row.user_id, row.id);
    });
  }

  return {
    createGuest, userOf, products, product, categories, cart, setCartItem, placeOrder, order, orders,
    rememberIntent, markPaid, markCancelled, markRefunded, advance,
    row: (id: number) => get<OrderRow>('SELECT * FROM orders WHERE id = ?', id)!,
    rowOfIntent: (intentId: string) => get<OrderRow>('SELECT * FROM orders WHERE intent_id = ?', intentId),
    overdue: () => all<OrderRow>(`SELECT * FROM orders WHERE status = 'pending' AND pay_before <= ?`, now()),
  };
}

export type Shop = ReturnType<typeof createShop>;
