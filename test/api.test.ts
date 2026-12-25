import { renderHook, waitFor } from '@testing-library/react-native';
import { addProduct, address } from '../server/test/setup';
import { rememberAddress, useAddresses } from '../src/addresses';
import { api, ApiError, NoAnswer } from '../src/api';
import { savedToken } from '../src/savedToken';
import { baht } from '../src/theme';
import { useProducts, type Filter } from '../src/useProducts';
import { connect, gate } from './network';

const ALL: Filter = { q: '', category: '', sort: 'cheapest' };
const names = (hook: { current: ReturnType<typeof useProducts> }) => hook.current.products.map((product) => product.name);

test('requests that start together share one guest', async () => {
  const net = connect();
  await savedToken.write(null);
  await Promise.all([api.cart(), api.orders(), api.cart()]);
  expect(net.requests.filter((request) => request === 'POST /session').length).toBeLessThanOrEqual(1);
});

test('a guest the server has forgotten is replaced once', async () => {
  await connect().guest();
  const before = await api.cart().then(() => savedToken.read());
  const net = connect(); // a new, empty server
  const slow = gate();
  net.delay = (request) => (request === 'GET /orders' && !net.requests.includes('POST /session') ? slow.closed : Promise.resolve());
  const late = api.orders();
  await Promise.all([api.cart(), api.cart()]);
  const after = await savedToken.read();
  slow.open();
  await late; // its 401 belongs to the old guest and must not throw out the new one
  expect(net.requests.filter((request) => request === 'POST /session')).toHaveLength(1);
  expect(after).not.toBe(before);
  expect(await savedToken.read()).toBe(after);
});

test('a refusal, a broken server and a foreign page are told apart', async () => {
  const answer = (body: string, status: number) => {
    global.fetch = (async () => new Response(body, { status })) as typeof fetch;
    return api.product(1).catch((error) => error);
  };
  expect(await answer('{"error":{"code":"no_product","message":"Gone"}}', 404)).toEqual(expect.objectContaining({ message: 'Gone', status: 404 }));
  expect(await answer('{"error":{"code":"no_product","message":"Gone"}}', 404)).toBeInstanceOf(ApiError);
  expect(await answer('{"error":{"code":"internal","message":"x"}}', 500)).toBeInstanceOf(NoAnswer);
  expect(await answer('<html>Hotel Wi-Fi</html>', 200)).toBeInstanceOf(NoAnswer);
  expect(await answer('<html>Not here</html>', 404)).toBeInstanceOf(NoAnswer);
});

test('a server that takes the request and never answers counts as no answer', async () => {
  jest.useFakeTimers();
  try {
    global.fetch = ((_url: string, { signal }: RequestInit) =>
      new Promise((_, reject) => signal!.addEventListener('abort', () => reject(new Error('aborted'))))) as typeof fetch;
    const asked = api.product(1).catch((error) => error);
    await jest.advanceTimersByTimeAsync(15_000);
    expect(await Promise.race([asked, 'still waiting'])).toBeInstanceOf(NoAnswer);
  } finally {
    jest.useRealTimers();
  }
});

test('the five addresses used last are kept, each once', () => {
  const at = (line: string) => ({ ...address, line });
  for (const line of ['1', '2', '3', '4', '5', '6', '4']) rememberAddress(at(line));
  expect(useAddresses.getState().addresses.map(({ line }) => line)).toEqual(['4', '6', '5', '3', '2']);
});

test('the list loads page after page and continues after a failure', async () => {
  const net = connect();
  for (let i = 10; i < 40; i++) addProduct(net.db, `p${i}`, i * 100, 1);
  const { result } = await renderHook(() => useProducts(ALL));
  await waitFor(() => expect(names(result)).toHaveLength(12));

  net.offline = true;
  result.current.more();
  await waitFor(() => expect(result.current.state).toBe('failed'));
  expect(names(result)).toHaveLength(12);
  net.offline = false;
  result.current.retry();
  await waitFor(() => expect(names(result)).toHaveLength(24));
  result.current.more();
  result.current.more();
  await waitFor(() => expect(result.current.cursor).toBeNull());
  expect(new Set(names(result)).size).toBe(30);
  expect(names(result)).toHaveLength(30);
});

test('a slow answer to an older search is thrown away', async () => {
  const net = connect();
  addProduct(net.db, 'bowl', 100, 1);
  addProduct(net.db, 'cup', 200, 1);
  const slow = gate();
  net.delay = (request) => (request.includes('q=bo') ? slow.closed : Promise.resolve());
  const { result, rerender } = await renderHook((q: string) => useProducts({ ...ALL, q }), { initialProps: 'bo' });
  await rerender('cup');
  await waitFor(() => expect(names(result)).toEqual(['cup']));
  slow.open();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(names(result)).toEqual(['cup']);
});

test('prices', () => {
  expect([baht(0), baht(50), baht(129_00), baht(1290_50), baht(1234567_00)]).toEqual(['฿0', '฿0.50', '฿129', '฿1,290.50', '฿1,234,567']);
});
