import Constants from 'expo-constants';
import type { Address, ApiErrorBody, Cart, Order, PaymentStart, Product, ProductPage, Sort } from '../server/contract';
import { savedToken } from './savedToken';

/** In development the API runs on the machine that serves the bundle, which is not `localhost` for a phone. */
const devHost = Constants.expoConfig?.hostUri?.split(':')[0] ?? 'localhost';
export const SERVER = (process.env.EXPO_PUBLIC_API_URL ?? `http://${devHost}:4000`).replace(/\/+$/, '');

/** Its message is written for the user. */
export class ShownError extends Error {}

/** The server has understood and said no. Trying again does not help. */
export class ApiError extends ShownError {
  readonly status: number;
  readonly body: ApiErrorBody;
  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.status = status;
    this.body = body;
  }
}

/** No answer, or one that is not from our server. Nobody knows whether the request arrived. */
export class NoAnswer extends ShownError {
  constructor() {
    super('No connection to the shop');
  }
}

export const messageOf = (error: unknown) => (error instanceof ShownError ? error.message : 'Something went wrong');

interface Options {
  body?: unknown;
  headers?: Record<string, string>;
  signal?: AbortSignal;
}

async function send<T>(method: string, path: string, { body, headers, signal }: Options = {}): Promise<T> {
  const abort = new AbortController();
  const stop = () => abort.abort();
  const timer = setTimeout(stop, 15_000);
  if (signal?.aborted) stop();
  signal?.addEventListener('abort', stop);
  try {
    const response = await fetch(`${SERVER}${path}`, {
      method,
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: abort.signal,
    });
    const answer = await response.json();
    if (response.ok) return answer as T;
    if (response.status < 500 && answer?.error?.code) throw new ApiError(response.status, answer.error);
    throw new NoAnswer();
  } catch (error) {
    throw error instanceof ApiError ? error : new NoAnswer();
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

let session: Promise<string> | null = null;

/** The first start creates a guest. Requests that start together share one, otherwise each had its own cart. */
function guest(): Promise<string> {
  if (session) return session;
  const mine = (async () => {
    const saved = await savedToken.read();
    if (saved) return saved;
    const { token } = await send<{ token: string }>('POST', '/api/v1/session');
    await savedToken.write(token);
    return token;
  })();
  session = mine;
  mine.catch(() => {
    if (session === mine) session = null;
  });
  return mine;
}

async function asGuest<T>(method: string, path: string, options: Options = {}): Promise<T> {
  const before = guest();
  const withToken = async (token: string) => send<T>(method, `/api/v1${path}`, { ...options, headers: { ...options.headers, authorization: `Bearer ${token}` } });
  try {
    return await withToken(await before);
  } catch (error) {
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
    // The server does not know this guest any more. Start over with a new one.
    if (session === before) {
      await savedToken.write(null);
      if (session === before) session = null;
    }
    return withToken(await guest());
  }
}

export const api = {
  categories: () => send<string[]>('GET', '/api/v1/categories'),
  products: (query: { q: string; category: string; sort: Sort; cursor: string }, signal?: AbortSignal) =>
    send<ProductPage>('GET', `/api/v1/products?${new URLSearchParams(query)}`, { signal }),
  product: (id: number) => send<Product>('GET', `/api/v1/products/${id}`),

  cart: () => asGuest<Cart>('GET', '/cart'),
  setCartItem: (productId: number, qty: number) => asGuest<Cart>('PUT', `/cart/items/${productId}`, { body: { qty } }),

  orders: () => asGuest<Order[]>('GET', '/orders'),
  order: (id: number) => asGuest<Order>('GET', `/orders/${id}`),
  placeOrder: (key: string, address: Address, expectedTotal: number) =>
    asGuest<Order>('POST', '/orders', { body: { address, expectedTotal }, headers: { 'idempotency-key': key } }),
  cancelOrder: (id: number) => asGuest<Order>('POST', `/orders/${id}/cancel`),

  startPayment: (orderId: number) => asGuest<PaymentStart>('POST', '/payments/intent', { body: { orderId } }),
  /** Lets the server ask Stripe and returns the order as it is then. */
  confirmPayment: (orderId: number) => asGuest<Order>('POST', '/payments/confirm', { body: { orderId } }),
  demoPay: (clientSecret: string, method: 'card' | 'promptpay', approve: boolean) =>
    send<unknown>('POST', '/demo/pay', { body: { clientSecret, method, approve } }),
};
