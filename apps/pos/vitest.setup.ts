import { vi } from 'vitest';

import { navigation } from './tests/support/navigation';

/**
 * Default `next/navigation` for every suite. Suites that need their own router mock
 * override this, but must keep `useSearchParams` — see tests/support/navigation.ts.
 */
vi.mock('next/navigation', () => navigation);
