import { act } from '@testing-library/react-native';
import { startShop } from '../server/test/setup';

/** Connects the app to the real server code in the same process, over a line that can be cut. */
export function connect(options?: Parameters<typeof startShop>[0]) {
  const shop = startShop(options);
  const network = {
    ...shop,
    offline: false,
    requests: [] as string[],
    /** The request arrives and is carried out, but the phone never hears the answer. */
    loseAnswer: (_request: string) => false,
    /** Holds a request until the promise is done. */
    delay: async (_request: string): Promise<void> => {},
  };
  global.fetch = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const request = `${init.method} ${url.pathname.replace('/api/v1', '')}${url.search}`;
    network.requests.push(request);
    if (network.offline) throw new TypeError('Network request failed');
    const response = await shop.api.request(input, { method: init.method, headers: init.headers, body: init.body });
    await network.delay(request);
    if (network.loseAnswer(request) || init.signal?.aborted) throw new TypeError('Network request failed');
    return response;
  }) as typeof fetch;
  return network;
}

export const settle = (ms = 0) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

export function gate() {
  let open = () => {};
  const closed = new Promise<void>((resolve) => (open = resolve));
  return { closed, open };
}
