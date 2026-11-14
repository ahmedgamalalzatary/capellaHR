import { cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { CairoClock } from '../src/components/shell/cairo-clock';
import { AppProviders } from '../src/providers';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('runtime display configuration', () => {
  test('renders the Cairo clock on the first frame without waiting for the runtime config', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { locale: 'ar-EG-u-nu-latn', timeZone: 'Africa/Cairo' },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    const { container } = render(
      <AppProviders>
        <CairoClock />
      </AppProviders>,
    );

    // The clock reads Cairo time directly, so it no longer waits for the public config.
    const time = container.querySelector('time');
    expect(time).not.toBeNull();
    expect(time?.getAttribute('dateTime')).toBeTruthy();

    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      '/api/v1/config',
      expect.objectContaining({ credentials: 'include' }),
    ));
  });
});
