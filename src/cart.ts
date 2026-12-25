import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { totals, type Cart, type CartLine, type Product } from '../server/contract';
import { api, ApiError } from './api';

/** What the cart needs to show a line the server has not heard of yet. */
type Item = Omit<CartLine, 'qty'>;
interface Wish {
  item: Item;
  qty: number;
}

interface CartState {
  /** The last cart the server sent. */
  server: Cart;
  /** Quantities the user has chosen and the server has not confirmed. They survive a restart. */
  wishes: Record<number, Wish>;
  /** True when the last try got no answer. It is repeated by itself. */
  offline: boolean;
  problem: string | null;
}

const EMPTY: Cart = { lines: [], subtotal: 0, shipping: 0, total: 0 };
const RETRY_MS = 5000;

export const useCart = create<CartState>()(
  persist((): CartState => ({ server: EMPTY, wishes: {}, offline: false, problem: null }), {
    name: 'cart',
    storage: createJSONStorage(() => AsyncStorage),
    partialize: ({ server, wishes }) => ({ server, wishes }) as CartState,
    // Reading the storage takes a moment. What was tapped in that moment is newer than what was stored.
    merge: (stored, current) => {
      const saved = stored as Partial<CartState> | undefined;
      return { ...current, server: current.server === EMPTY ? (saved?.server ?? EMPTY) : current.server, wishes: { ...saved?.wishes, ...current.wishes } };
    },
  }),
);

/** The server's cart with the wishes on top: what the user sees, without waiting for an answer. */
export function visibleCart({ server, wishes }: Pick<CartState, 'server' | 'wishes'>): Cart {
  const known = new Set(server.lines.map((line) => line.productId));
  const lines = [
    ...server.lines.map((line) => ({ ...line, qty: wishes[line.productId]?.qty ?? line.qty })),
    ...Object.values(wishes).filter(({ item }) => !known.has(item.productId)).map(({ item, qty }) => ({ ...item, qty })),
  ].filter((line) => line.qty > 0);
  return { lines, ...totals(lines) };
}

export const itemOf = ({ id, name, image, price, stock }: Product): Item => ({ productId: id, name, image, price, stock });
export const quantityOf = (state: CartState, productId: number) =>
  state.wishes[productId]?.qty ?? state.server.lines.find((line) => line.productId === productId)?.qty ?? 0;

export function setQuantity(item: Item, qty: number): void {
  const { productId, name, image, price, stock } = item;
  const wish: Wish = { item: { productId, name, image, price, stock }, qty: Math.max(0, qty) };
  useCart.setState(({ wishes }) => ({ wishes: { ...wishes, [productId]: wish }, problem: null }));
  void syncCart();
}

let busy = false;
let current: Promise<void> = Promise.resolve();
let retry: ReturnType<typeof setTimeout> | undefined;
let answers = 0; // counts the carts that were taken over, so that an older one is recognised

/** Sends the wishes one after the other. Five quick taps on + become one or two requests, not five. */
export function syncCart(): Promise<void> {
  if (!busy) {
    busy = true;
    current = sendWishes();
  }
  return current;
}

async function sendWishes(): Promise<void> {
  clearTimeout(retry);
  try {
    for (;;) {
      const wish = Object.values(useCart.getState().wishes)[0];
      if (!wish) return;
      const { productId } = wish.item;
      // If the user has tapped again in the meantime, the newer wish stays and is sent next.
      const done = ({ wishes }: CartState) => {
        const { [productId]: latest, ...others } = wishes;
        return latest === wish ? others : wishes;
      };
      try {
        const server = await api.setCartItem(productId, wish.qty);
        answers++;
        useCart.setState((state) => ({ server, wishes: done(state), offline: false }));
      } catch (error) {
        if (!(error instanceof ApiError)) {
          useCart.setState({ offline: true });
          retry = setTimeout(syncCart, RETRY_MS);
          return;
        }
        const problem = `${wish.item.name}: ${error.message}`;
        useCart.setState((state) => ({ wishes: done(state), offline: false, problem }));
      }
    }
  } finally {
    busy = false;
  }
}

/** Prices and stock may have changed since the last visit. */
export async function refreshCart(): Promise<void> {
  const before = answers;
  try {
    const server = await api.cart();
    if (before !== answers) return; // overtaken by the answer to a newer change
    answers++;
    useCart.setState({ server, offline: false });
  } catch {
    // The stored cart stays on screen. The checkout asks again anyway.
  }
  await syncCart();
}
