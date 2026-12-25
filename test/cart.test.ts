import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Cart } from '../server/contract';
import { addProduct } from '../server/test/setup';
import { api } from '../src/api';
import { itemOf, refreshCart, setQuantity, syncCart, useCart, visibleCart } from '../src/cart';
import { connect, gate, settle } from './network';

let net: ReturnType<typeof connect>;
let cup: ReturnType<typeof itemOf>;
let jar: ReturnType<typeof itemOf>;
const empty: Cart = { lines: [], subtotal: 0, shipping: 0, total: 0 };
const seen = () => visibleCart(useCart.getState()).lines.map((line) => [line.name, line.qty]);
const atServer = async () => (await api.cart()).lines.map((line) => [line.name, line.qty]);
const puts = () => net.requests.filter((request) => request.startsWith('PUT'));

beforeEach(async () => {
  await syncCart();
  net = connect();
  cup = itemOf(net.shop.product(addProduct(net.db, 'cup', 300_00, 5)));
  jar = itemOf(net.shop.product(addProduct(net.db, 'jar', 900_00, 2)));
  useCart.setState({ server: empty, wishes: {}, offline: false, problem: null });
  await api.cart();
  net.requests.length = 0;
});
afterEach(async () => {
  net.offline = false;
  await syncCart(); // also clears the timer of the next try
});

test('a tap shows at once, with the right sum, before the server has answered', async () => {
  const slow = gate();
  net.delay = () => slow.closed;
  setQuantity(cup, 2);
  expect(seen()).toEqual([['cup', 2]]);
  expect(visibleCart(useCart.getState()).total).toBe(650_00);
  slow.open();
  await syncCart();
  expect(useCart.getState().wishes).toEqual({});
  expect(await atServer()).toEqual([['cup', 2]]);
});

test('taps during a running request end with the last number, without a flicker', async () => {
  const slow = gate();
  net.delay = (request) => (puts().length === 1 && request.startsWith('PUT') ? slow.closed : Promise.resolve());
  const shown: number[] = [];
  const stop = useCart.subscribe((state) => shown.push(visibleCart(state).lines[0]?.qty ?? 0));
  setQuantity(cup, 1);
  await settle();
  for (const qty of [2, 3, 4]) setQuantity(cup, qty);
  slow.open();
  await syncCart();
  stop();
  expect(shown).toEqual([...shown].sort());
  expect(puts()).toHaveLength(2);
  expect(await atServer()).toEqual([['cup', 4]]);
});

test('without a connection the cart keeps working and is sent later', async () => {
  net.offline = true;
  setQuantity(cup, 1);
  setQuantity(jar, 1);
  setQuantity(cup, 3);
  await syncCart();
  expect(useCart.getState().offline).toBe(true);
  expect(seen()).toEqual([['cup', 3], ['jar', 1]]);

  // What was not sent is on the disk, so it survives when the app is closed now.
  const stored = JSON.parse((await AsyncStorage.getItem('cart'))!).state;
  expect(Object.values(stored.wishes as Record<string, { qty: number }>).map((wish) => wish.qty)).toEqual([3, 1]);

  net.offline = false;
  await syncCart();
  expect(useCart.getState().offline).toBe(false);
  expect(await atServer()).toEqual([['cup', 3], ['jar', 1]]);
});

test('it tries again by itself', async () => {
  jest.useFakeTimers();
  try {
    net.offline = true;
    setQuantity(cup, 1);
    await jest.advanceTimersByTimeAsync(100);
    net.offline = false;
    await jest.advanceTimersByTimeAsync(5000);
    expect(useCart.getState()).toMatchObject({ offline: false, wishes: {} });
  } finally {
    jest.useRealTimers();
  }
});

test('a lost answer does not count twice', async () => {
  net.loseAnswer = (request) => request.startsWith('PUT');
  setQuantity(cup, 2);
  await syncCart();
  net.loseAnswer = () => false;
  await syncCart();
  expect(puts()).toHaveLength(2);
  expect(await atServer()).toEqual([['cup', 2]]);
});

test('a refusal goes back to what the server has and does not block the next line', async () => {
  setQuantity(jar, 1);
  await syncCart();
  net.offline = true;
  setQuantity({ ...jar, stock: 9 }, 3);
  setQuantity(cup, 1);
  await syncCart();
  net.offline = false;
  await syncCart();
  expect(useCart.getState().problem).toBe('jar: Only 2 left');
  expect(seen()).toEqual([['jar', 1], ['cup', 1]]);
});

test('an old cart that arrives late does not undo a newer change', async () => {
  const slow = gate();
  net.delay = (request) => (request === 'GET /cart' ? slow.closed : Promise.resolve());
  const refresh = refreshCart();
  await settle();
  setQuantity(cup, 2);
  await syncCart();
  slow.open();
  await refresh;
  expect(seen()).toEqual([['cup', 2]]);
});

test('what is tapped while the storage is still being read wins over what was stored', async () => {
  net.offline = true;
  const old = { item: cup, qty: 1 };
  await AsyncStorage.setItem('cart', JSON.stringify({ state: { server: empty, wishes: { [cup.productId]: old, [jar.productId]: { item: jar, qty: 1 } } }, version: 0 }));
  const reading = useCart.persist.rehydrate();
  useCart.setState({ wishes: { [cup.productId]: { item: cup, qty: 4 } } });
  await reading;
  expect(new Map(seen() as [string, number][])).toEqual(new Map([['cup', 4], ['jar', 1]]));
});
