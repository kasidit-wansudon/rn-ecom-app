import { initPaymentSheet, presentPaymentSheet } from '@stripe/stripe-react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { BackHandler } from 'react-native';
import { addProduct } from '../server/test/setup';
import { App } from '../src/App';
import { itemOf, refreshCart, setQuantity, syncCart, useCart } from '../src/cart';
import { useAddresses } from '../src/addresses';
import { connect, gate, settle } from './network';

type Net = ReturnType<typeof connect>;
let net: Net;

const press = async (name: string | RegExp) => fireEvent.press(await screen.findByRole('button', { name }));
const orders = () => net.db.prepare('SELECT * FROM orders').all() as { id: number; number: string; status: string; address: string }[];

async function openShop(options?: Parameters<typeof connect>[0]) {
  net = connect(options);
  const id = addProduct(net.db, 'Oat mug', 420_00, 3);
  await render(<App />);
  return id;
}
async function fillCart() {
  await press(/Oat mug/);
  await press('Add to cart');
  await press('One Oat mug more');
  await press('Go to cart');
  await screen.findByText('฿890');
  await press('Check out');
}
async function fillAddress() {
  for (const [label, text] of [
    ['Name', 'Ada Example'], ['Phone', '081 234 5678'], ['House number, street', '1 Test Road'],
    ['District', 'Bang Rak'], ['Province', 'Bangkok'], ['Postcode', '10500'],
  ] as const) await fireEvent.changeText(await screen.findByLabelText(label), text);
}

beforeEach(() => {
  useCart.setState({ server: { lines: [], subtotal: 0, shipping: 0, total: 0 }, wishes: {}, offline: false, problem: null });
  useAddresses.setState({ addresses: [] });
  jest.clearAllMocks();
});
afterEach(() => syncCart());

test('from the shelf to a paid order', async () => {
  const mug = await openShop();
  await fillCart();

  await press('Order for ฿890');
  expect(await screen.findByText('Five digits')).toBeTruthy();
  expect(orders()).toHaveLength(0);
  await fillAddress();
  await press('Order for ฿890');

  await press('Use a card that is declined');
  expect(await screen.findByText('Your card was declined.')).toBeTruthy();
  await press('Pay with PromptPay');
  expect(await screen.findByText('Paid with PromptPay')).toBeTruthy();
  expect(orders().map((order) => order.status)).toEqual(['confirmed']);
  expect(net.stock(mug)).toBe(1);
  expect(useCart.getState().server.lines).toEqual([]);
});

test('the catalog fills a tall window by itself and loads the rest when somebody scrolls', async () => {
  net = connect();
  for (let i = 0; i < 60; i++) addProduct(net.db, `pot ${i}`, 100_00, 1);
  await render(<App />);
  await screen.findByRole('button', { name: /pot 59,/ });
  const pages = () => net.requests.filter((request) => request.startsWith('GET /products?')).length;
  const list = screen.getByTestId('catalog');
  await settle(20);
  expect(pages()).toBe(1); // nobody knows yet how tall the window is
  await fireEvent(list, 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 400, height: 1000 } } });
  await fireEvent(list, 'contentSizeChange', 400, 900);
  await waitFor(() => expect(pages()).toBe(2));
  await fireEvent(list, 'contentSizeChange', 400, 3000);
  await settle(150);
  expect(pages()).toBe(2);
  await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 1300 }, contentSize: { width: 400, height: 3000 }, layoutMeasurement: { width: 400, height: 1000 } } });
  await settle(20);
  expect(pages()).toBe(2);
  await fireEvent.scroll(list, { nativeEvent: { contentOffset: { x: 0, y: 1500 }, contentSize: { width: 400, height: 3000 }, layoutMeasurement: { width: 400, height: 1000 } } });
  await waitFor(() => expect(pages()).toBe(3));
  // The new page has not made the list any taller, so no event comes. It looks again by itself.
  await waitFor(() => expect(pages()).toBeGreaterThan(3));
});

test('the answer to the order gets lost: trying again finds it', async () => {
  const mug = await openShop();
  await fillCart();
  await fillAddress();
  net.loseAnswer = (request) => request === 'POST /orders';
  await press('Order for ฿890');
  expect(await screen.findByText('No answer from the shop. Try again, you will not order twice.')).toBeTruthy();
  net.loseAnswer = () => false;
  await press('Order for ฿890');
  await screen.findByRole('button', { name: 'Pay by card' });
  expect(orders()).toHaveLength(1);
  expect(net.stock(mug)).toBe(1);
});

test('the answer gets lost and the app hears that the cart is empty now: the order can be found', async () => {
  await openShop();
  await fillCart();
  await fillAddress();
  net.loseAnswer = (request) => request === 'POST /orders';
  await press('Order for ฿890');
  await screen.findByText(/No answer/);
  net.loseAnswer = () => false;
  await act(() => refreshCart()); // happens when the user comes back from another app
  expect(await screen.findByText('Your cart is empty now. If you have just ordered, you find it in your orders.')).toBeTruthy();
  await press('Go to my orders');
  await press(/^Order .*, Waiting for payment/);
  expect(await screen.findByText(/Not paid yet/)).toBeTruthy();
});

test('whoever leaves the order before it has loaded is not pulled into the payment', async () => {
  const back = new Set<Parameters<typeof BackHandler.addEventListener>[1]>();
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, listener) => {
    back.add(listener);
    return { remove: () => void back.delete(listener) };
  });
  await openShop();
  await fillCart();
  await fillAddress();
  const slow = gate();
  net.delay = (request) => (request === 'GET /orders/1' ? slow.closed : Promise.resolve());
  await press('Order for ฿890');
  await waitFor(() => expect(net.requests).toContain('GET /orders/1'));
  await act(() => [...back].reverse().some((listener) => listener({} as never)));
  expect(await screen.findByText('Your cart is empty.')).toBeTruthy();
  slow.open();
  await settle(50);
  expect(net.requests).not.toContain('POST /payments/intent');
});

test('the answer gets lost and the address is corrected: the user is told what was ordered', async () => {
  await openShop();
  await fillCart();
  await fillAddress();
  net.loseAnswer = (request) => request === 'POST /orders';
  await press('Order for ฿890');
  await screen.findByText(/No answer/);
  net.loseAnswer = () => false;
  await fireEvent.changeText(screen.getByLabelText('House number, street'), '2 Other Road');
  await press('Order for ฿890');
  expect(await screen.findByText('This order went through with the details you entered first')).toBeTruthy();
  expect(await screen.findByText(/1 Test Road/)).toBeTruthy();
  expect(orders()).toHaveLength(1);
});

test('a price that changes at the last moment is shown before it is charged', async () => {
  await openShop();
  await fillCart();
  await fillAddress();
  net.db.exec('UPDATE products SET price = 50000');
  await press('Order for ฿890');
  expect(await screen.findByText('A price has changed. Please check the new total')).toBeTruthy();
  expect(orders()).toHaveLength(0);
  await press('Order for ฿1,050');
  await screen.findByRole('button', { name: 'Pay by card' });
  expect(orders()).toHaveLength(1);
});

test('an order waits for the cart that is still being sent', async () => {
  const mug = await openShop();
  await fillCart();
  await fillAddress();
  const slow = gate();
  net.delay = (request) => (request.startsWith('PUT') ? slow.closed : Promise.resolve());
  await act(() => setQuantity(itemOf(net.shop.product(mug)), 3));
  await press('Order for ฿1,310');
  await settle(20);
  expect(net.requests).not.toContain('POST /orders');
  slow.open();
  await screen.findByRole('button', { name: 'Pay by card' });
  expect(net.stock(mug)).toBe(0);
});

test('two quick taps on the order button are one order', async () => {
  await openShop();
  await fillCart();
  await fillAddress();
  const slow = gate();
  net.delay = (request) => (request === 'POST /orders' ? slow.closed : Promise.resolve());
  await press('Order for ฿890');
  await press('Order for ฿890');
  slow.open();
  await screen.findByRole('button', { name: 'Pay by card' });
  expect(net.requests.filter((request) => request === 'POST /orders')).toHaveLength(1);
});

test('an unpaid order can be paid later or cancelled', async () => {
  const mug = await openShop();
  await fillCart();
  await fillAddress();
  net.beforeStripe.run = async () => {
    throw new TypeError('Stripe is down');
  };
  await press('Order for ฿890');
  expect(await screen.findByText(/Not paid yet/)).toBeTruthy();
  net.beforeStripe.run = async () => {};
  await waitFor(() => expect(screen.getByRole('button', { name: 'Cancel order' })).toBeEnabled());
  await press('Cancel order');
  expect(await screen.findByText('Cancelled. Nothing was charged.')).toBeTruthy();
  expect(net.stock(mug)).toBe(3);
});

describe('with Stripe', () => {
  const secret = () => [...net.stripe.intents.values()][0]!.client_secret;

  test('the sheet gets the secret of this order, and the result comes from the server', async () => {
    jest.mocked(presentPaymentSheet).mockImplementationOnce(async () => {
      await net.pay(secret());
      return {};
    });
    await openShop({ provider: 'stripe' });
    await fillCart();
    await fillAddress();
    await press('Order for ฿890');
    expect(await screen.findByText('Paid with card')).toBeTruthy();
    expect(initPaymentSheet).toHaveBeenCalledWith(expect.objectContaining({ paymentIntentClientSecret: secret() }));
  });

  test('a payment whose webhook is late is found by asking', async () => {
    jest.mocked(presentPaymentSheet).mockImplementationOnce(async () => {
      net.webhook.online = false;
      await net.pay(secret(), true, 'promptpay');
      return {};
    });
    await openShop({ provider: 'stripe' });
    await fillCart();
    await fillAddress();
    await press('Order for ฿890');
    expect(await screen.findByText('Paid with PromptPay')).toBeTruthy();
  });

  test('a sheet that claims success without a payment does not make an order paid', async () => {
    await openShop({ provider: 'stripe' });
    await fillCart();
    await fillAddress();
    await press('Order for ฿890');
    await waitFor(() => expect(presentPaymentSheet).toHaveBeenCalled());
    expect(await screen.findByText(/Not paid yet/)).toBeTruthy();
    expect(orders()[0]!.status).toBe('pending');
  });

  test('closing the sheet is not an error, a failed payment is', async () => {
    jest.mocked(presentPaymentSheet)
      .mockResolvedValueOnce({ error: { code: 'Canceled', message: 'The payment has been canceled' } } as never)
      .mockResolvedValueOnce({ error: { code: 'Failed', message: 'Insufficient funds' } } as never);
    await openShop({ provider: 'stripe' });
    await fillCart();
    await fillAddress();
    await press('Order for ฿890');
    await waitFor(() => expect(presentPaymentSheet).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Pay ฿890' })).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
    await press('Pay ฿890');
    expect(await screen.findByRole('alert')).toHaveTextContent('Insufficient funds');
  });
});
