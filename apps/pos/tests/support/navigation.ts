import { useSyncExternalStore } from 'react';
import { vi } from 'vitest';

/**
 * The `next/navigation` surface the views in these suites use.
 *
 * Outside a mounted router the real hooks return null, and `useListState` writes the
 * address with `history.replaceState` — which a plain mock never reports back, so a
 * filter or page change would not re-render. This reports the real address and
 * re-renders on every write.
 *
 * A suite that needs its own `useRouter`/`usePathname` should spread this and override
 * just those, so `useSearchParams` keeps working.
 */
const listeners = new Set<() => void>();

const notify = () => {
  for (const listener of listeners) listener();
};

const HISTORY_FLAG = '__capellaNotifyingHistory';

const installHistoryNotifications = () => {
  const history = window.history as History & Record<string, unknown>;
  if (history[HISTORY_FLAG]) return;
  history[HISTORY_FLAG] = true;

  const originalReplace = history.replaceState.bind(history);
  const originalPush = history.pushState.bind(history);
  history.replaceState = ((...args: Parameters<History['replaceState']>) => {
    originalReplace(...args);
    notify();
  }) as History['replaceState'];
  history.pushState = ((...args: Parameters<History['pushState']>) => {
    originalPush(...args);
    notify();
  }) as History['pushState'];
  window.addEventListener('popstate', notify);
};

function subscribe(listener: () => void) {
  installHistoryNotifications();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const getSnapshot = () => window.location.search;

/** Re-reads the address on every change so `useListState` sees what it wrote. */
function useAddressSnapshot() {
  return useSyncExternalStore(subscribe, getSnapshot, () => '');
}

export const navigation = {
  useRouter: () => ({
    push: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    forward: vi.fn(),
    refresh: vi.fn(),
    prefetch: vi.fn(),
  }),
  usePathname: () => {
    useAddressSnapshot();
    return window.location.pathname;
  },
  useSearchParams: () => {
    useAddressSnapshot();
    return new URLSearchParams(window.location.search);
  },
  useParams: () => ({}),
  useSelectedLayoutSegment: () => null,
  useSelectedLayoutSegments: () => [],
  redirect: vi.fn(),
  permanentRedirect: vi.fn(),
  notFound: vi.fn(),
};
