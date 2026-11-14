import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listCashierSessions: vi.fn(),
  listCashierSessionBranches: vi.fn(),
}));

vi.mock('../src/features/auth/api/auth-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSession: mocks.getSession,
}));

vi.mock('../src/features/cashier-sessions/api/cashier-sessions-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listCashierSessions: mocks.listCashierSessions,
  listCashierSessionBranches: mocks.listCashierSessionBranches,
}));

import { ShiftHistoryView } from '../src/features/cashier-sessions';

const shift = {
  id: 14,
  branchId: 3,
  branchName: 'الفرع الرئيسي',
  openedByAccountId: 8,
  openedByUsername: 'cashier.one',
  openedAt: '2026-08-01T09:30:00.000Z',
  closedAt: '2026-08-01T17:30:00.000Z',
  closedByAccountId: 8,
  closedByUsername: 'cashier.one',
  autoClosedAt: null,
  durationMinutes: 480,
  saleCount: 2,
  taken: { cash: '400.00', visa: '100.00', instapay: '0.00', vodafone_cash: '0.00' },
  refunded: { cash: '50.00', visa: '0.00', instapay: '0.00', vodafone_cash: '0.00' },
  takenTotal: '500.00',
  refundedTotal: '50.00',
  expenses: '30.00',
  net: '420.00',
};

const pageOf = (items: unknown[], page = 1, total = items.length) => ({
  items,
  meta: { page, pageSize: 10, total, totalPages: Math.ceil(total / 10) },
});

function renderView(props: { branchId?: number } = {}) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ShiftHistoryView {...props} />
    </QueryClientProvider>,
  );
}

/** The desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (id: number) => screen.getAllByText(`#${id}`)[0]!.closest('tr')!;

/** Opens a row's menu and returns the named item without selecting it. */
const rowAction = (id: number, action: string) => {
  const existing = screen.queryByRole('menu');
  const trigger = within(rowOf(id)).getByRole('button', { name: `إجراءات الوردية ${id}` });
  if (!existing) fireEvent.click(trigger);
  return screen.getByRole('menuitem', { name: action });
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  sessionStorage.clear();
  window.history.replaceState({}, '', '/cashier-sessions');
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.getSession.mockResolvedValue({ actor: { type: 'cashier', accountId: 8, employeeId: 7 } });
  mocks.listCashierSessions.mockResolvedValue(pageOf([shift]));
  mocks.listCashierSessionBranches.mockResolvedValue({
    items: [{ id: 3, name: 'الفرع الرئيسي' }],
    meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
  });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('ShiftHistoryView', () => {
  test('lists a past shift with how long it ran and what it netted', async () => {
    renderView();

    const row = (await screen.findAllByText('#14'))[0]!.closest('tr')!;
    expect(within(row).getByText('8 س 0 د')).toBeDefined();
    expect(within(row).getByText('30.00 ج.م')).toBeDefined();
    expect(within(row).getByText('420.00 ج.م')).toBeDefined();

    // Actions are links inside the row menu, so they keep their destinations.
    expect(rowAction(14, 'تفاصيل الوردية').getAttribute('href'))
      .toBe('/cashier-sessions/14');
    expect(rowAction(14, 'تقرير نهاية الوردية').getAttribute('href'))
      .toBe('/cashier-sessions/14/report');
  });

  test('names the shift the system ended, so nobody looks for who closed it', async () => {
    mocks.listCashierSessions.mockResolvedValue(pageOf([{
      ...shift, closedByAccountId: null, closedByUsername: null,
      autoClosedAt: '2026-08-02T01:30:00.000Z',
    }]));
    renderView();

    expect(await screen.findByText('أُغلقت تلقائيًا')).toBeDefined();
  });

  test('pages back through older shifts', async () => {
    mocks.listCashierSessions.mockResolvedValue(pageOf([shift], 1, 25));
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'التالي' }));
    await waitFor(() => expect(mocks.listCashierSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2 }),
    ));
  });

  test('says plainly when a till has no history yet', async () => {
    mocks.listCashierSessions.mockResolvedValue(pageOf([]));
    renderView();

    expect(await screen.findByText('لا توجد ورديات سابقة')).toBeDefined();
  });

  test('asks no second branch question when the screen around it already did', async () => {
    renderView({ branchId: 3 });

    await waitFor(() => expect(mocks.listCashierSessions)
      .toHaveBeenCalledWith(expect.objectContaining({ branchId: 3 })));
    // The branch is chosen in the top bar, never again inside the history.
    expect(screen.queryByLabelText('الفرع')).toBeNull();
    expect(mocks.listCashierSessionBranches).not.toHaveBeenCalled();
  });

  test('shows a retryable error when the shifts themselves will not load', async () => {
    mocks.listCashierSessions.mockRejectedValueOnce(new Error('network'));
    renderView();

    expect(await screen.findByText('تعذر تحميل الورديات.')).toBeDefined();
    mocks.listCashierSessions.mockResolvedValue(pageOf([shift]));
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(await screen.findAllByText('#14')).toBeDefined();
  });

  test('filters the history by state from the filter menu', async () => {
    mocks.listCashierSessions.mockResolvedValue(pageOf([shift]));
    renderView();
    await screen.findAllByText('#14');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /الحالة/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'أُغلقت تلقائيًا' }));

    await waitFor(() => expect(mocks.listCashierSessions).toHaveBeenLastCalledWith(
      expect.objectContaining({ state: 'auto_closed', page: 1 }),
    ));
  });
});
