/** What the API sends and the app shows. All amounts are whole satang: 12900 is ฿129.00. */

export interface Product {
  id: number;
  sku: string;
  name: string;
  description: string;
  category: string;
  price: number;
  stock: number;
  image: string;
}

export interface ProductPage {
  products: Product[];
  nextCursor: string | null;
}

export type Sort = 'newest' | 'cheapest' | 'dearest';

export interface CartLine {
  productId: number;
  name: string;
  image: string;
  price: number;
  stock: number;
  qty: number;
}

export interface Totals {
  subtotal: number;
  shipping: number;
  total: number;
}

export interface Cart extends Totals {
  lines: CartLine[];
}

export interface Address {
  name: string;
  phone: string;
  line: string;
  district: string;
  province: string;
  postcode: string;
}

export type OrderStatus = 'pending' | 'confirmed' | 'shipped' | 'delivered' | 'cancelled';

export interface Order extends Totals {
  id: number;
  number: string;
  status: OrderStatus;
  paymentStatus: 'unpaid' | 'paid' | 'refunded';
  paymentMethod: string | null;
  address: Address;
  items: { productId: number; name: string; image: string; qty: number; unitPrice: number }[];
  history: { status: OrderStatus; at: string }[];
  createdAt: string;
  /** Until then the goods are held for an order that is not paid yet. */
  payBefore: string;
}

export interface PaymentStart {
  /** `demo`: the server runs without a Stripe key and answers its own payments. */
  provider: 'stripe' | 'demo';
  clientSecret: string;
  publishableKey: string;
}

/** Every refusal of the API: `{ "error": { "code", "message", ... } }`. */
export interface ApiErrorBody {
  code: string;
  message: string;
  available?: number;
  productId?: number;
  orderId?: number;
}

const FLAT_RATE = 50_00;
const FREE_FROM = 1500_00;

/** The same sum on both sides, so the app can show it before the server has answered. */
export function totals(lines: { price: number; qty: number }[]): Totals {
  const subtotal = lines.reduce((sum, line) => sum + line.price * line.qty, 0);
  const shipping = subtotal === 0 || subtotal >= FREE_FROM ? 0 : FLAT_RATE;
  return { subtotal, shipping, total: subtotal + shipping };
}

/** The first thing that is wrong with an address, by field. An empty object means it can be used. */
export function checkAddress(input: Partial<Record<keyof Address, unknown>>): Partial<Record<keyof Address, string>> {
  const problems: Partial<Record<keyof Address, string>> = {};
  const text = (key: keyof Address) => (typeof input[key] === 'string' ? (input[key] as string).trim() : '');
  for (const key of ['name', 'line', 'district', 'province'] as const) {
    if (!text(key)) problems[key] = 'Please fill this in';
    else if (text(key).length > 200) problems[key] = 'Too long';
  }
  if (!/^(0\d{8,9}|\+66\d{8,9})$/.test(text('phone').replace(/[\s-]/g, ''))) problems.phone = 'A Thai number, like 081 234 5678';
  if (!/^\d{5}$/.test(text('postcode'))) problems.postcode = 'Five digits';
  return problems;
}
