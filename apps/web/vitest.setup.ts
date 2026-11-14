import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';

/**
 * Views that keep their list state in the address (decision D5) call
 * `useSearchParams`/`usePathname` from `next/navigation`. Two problems occur in tests:
 *
 * 1. Outside a mounted Next router those hooks return null, so every test that renders
 *    such a view needs a benign router.
 * 2. `useListState` writes with `history.replaceState`, which Next keeps in sync but a
 *    plain mock does not. Without a subscription the component never re-renders, so a
 *    filter or page change is never refetched.
 *
 * This setup solves both: it reports the real address and notifies React whenever the
 * address changes. Tests that need different behaviour still declare their own
 * `vi.mock`, which replaces this one.
 */
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

const originalReplace = window.history.replaceState.bind(window.history);
const originalPush = window.history.pushState.bind(window.history);

window.history.replaceState = ((...args: Parameters<History['replaceState']>) => {
  originalReplace(...args);
  notify();
}) as History['replaceState'];

window.history.pushState = ((...args: Parameters<History['pushState']>) => {
  originalPush(...args);
  notify();
}) as History['pushState'];

window.addEventListener('popstate', notify);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => window.location.search;

const getSearchParams = () => new URLSearchParams(window.location.search);
const getPathname = () => window.location.pathname;

/** Re-reads the address on every change so `useListState` sees what it wrote. */
function useLocationSnapshot() {
  return useSyncExternalStore(subscribe, snapshot, () => '');
}

vi.mock('next/navigation', () => ({
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => {
    useLocationSnapshot();
    return getPathname();
  },
  useSearchParams: () => {
    useLocationSnapshot();
    return getSearchParams();
  },
  useParams: () => ({}),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
}));
