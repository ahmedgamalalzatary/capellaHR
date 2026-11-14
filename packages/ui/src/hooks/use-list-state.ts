'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { useCallback, useMemo } from 'react';

/** Rows per page on every list (decision D6). */
export const LIST_PAGE_SIZE = 20;

export interface ListState<K extends string> {
  /** Current values; a key missing from the address takes its default. */
  values: Record<K, string>;
  page: number;
  /** Changes some values and returns to page 1. A value equal to its default leaves the address. */
  set: (patch: Partial<Record<K, string>>) => void;
  setPage: (page: number) => void;
  /** Puts the given keys back to their defaults (all keys when omitted) and returns to page 1. */
  reset: (keys?: readonly K[]) => void;
}

/**
 * A list page's search, filters, sort and page, kept in the address (decision D5) so
 * refresh, Back and a shared link all reopen the same view.
 *
 * `defaults` must be a stable object (declare it at module level). Address keys this
 * hook does not own (for example `branchId`) are left untouched. The address is
 * rewritten with `history.replaceState`, which Next.js keeps in sync with
 * `useSearchParams` without a server round trip.
 */
export function useListState<K extends string>(defaults: Readonly<Record<K, string>>): ListState<K> {
  const params = useSearchParams();
  const pathname = usePathname();

  const values = useMemo(() => {
    const next = { ...defaults } as Record<K, string>;
    for (const key of Object.keys(defaults) as K[]) {
      const value = params.get(key);
      if (value !== null) next[key] = value;
    }
    return next;
  }, [defaults, params]);

  const parsedPage = Number(params.get('page'));
  const page = Number.isInteger(parsedPage) && parsedPage > 1 ? parsedPage : 1;

  const write = useCallback(
    (patch: Partial<Record<K, string>>, nextPage: number) => {
      const next = new URLSearchParams(window.location.search);
      for (const [key, value] of Object.entries(patch) as [K, string | undefined][]) {
        if (value === undefined || value === defaults[key]) next.delete(key);
        else next.set(key, value);
      }
      if (nextPage > 1) next.set('page', String(nextPage));
      else next.delete('page');
      const query = next.toString();
      window.history.replaceState(null, '', query ? `${pathname}?${query}` : pathname);
    },
    [defaults, pathname],
  );

  const set = useCallback((patch: Partial<Record<K, string>>) => write(patch, 1), [write]);
  const setPage = useCallback((nextPage: number) => write({}, nextPage), [write]);
  const reset = useCallback(
    (keys?: readonly K[]) => {
      const targets = keys ?? (Object.keys(defaults) as K[]);
      write(Object.fromEntries(targets.map((key) => [key, defaults[key]])) as Partial<Record<K, string>>, 1);
    },
    [defaults, write],
  );

  return { values, page, set, setPage, reset };
}
