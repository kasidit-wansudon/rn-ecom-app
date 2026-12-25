import { useCallback, useEffect, useRef, useState } from 'react';
import type { Product, Sort } from '../server/contract';
import { api } from './api';

export interface Filter {
  q: string;
  category: string;
  sort: Sort;
}

interface Result {
  products: Product[];
  cursor: string | null;
  state: 'loading' | 'ready' | 'failed';
}

/** One list for one filter. Answers that belong to an older filter never reach the screen. */
export function useProducts({ q, category, sort }: Filter) {
  const [result, setResult] = useState<Result>({ products: [], cursor: '', state: 'loading' });
  const running = useRef<AbortController | null>(null);

  const load = useCallback(
    async (cursor: string, before: Product[]) => {
      running.current?.abort();
      const mine = (running.current = new AbortController());
      setResult({ products: before, cursor, state: 'loading' });
      try {
        const page = await api.products({ q, category, sort, cursor }, mine.signal);
        if (running.current !== mine) return;
        setResult({ products: [...before, ...page.products], cursor: page.nextCursor, state: 'ready' });
      } catch {
        if (running.current === mine) setResult({ products: before, cursor, state: 'failed' });
      }
    },
    [q, category, sort],
  );

  useEffect(() => {
    void load('', []);
    return () => {
      running.current?.abort();
      running.current = null;
    };
  }, [load]);

  return {
    ...result,
    more: () => {
      if (result.state === 'ready' && result.cursor) void load(result.cursor, result.products);
    },
    /** Continues where it stopped, the products already shown stay. */
    retry: () => void load(result.cursor ?? '', result.products),
    reload: () => void load('', []),
  };
}
