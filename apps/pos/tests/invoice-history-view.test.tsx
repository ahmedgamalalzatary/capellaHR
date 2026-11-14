import { saleFixtures } from '@capella/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  actor: { current: { type: 'cashier', accountId: 3, employeeId: 9 } as { type: string; accountId?: number; employeeId?: number } },
  listInvoices: vi.fn(),
  listEmployeeOptions: vi.fn(),
}));

const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', async () => ({
  ...(await import('./support/navigation')).navigation,
  useRouter: () => ({ push }),
}));
vi.mock('../src/features/auth', () => ({
  useSession: () => ({ data: { actor: mocks.actor.current } }),
  useCanEdit: () => mocks.actor.current.type !== 'reception',
}));
vi.mock('../src/features/sales/api/sales-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listInvoices: mocks.listInvoices,
}));
vi.mock('../src/features/cashier-accounts/api/employee-options-api', () => ({
  listActiveEmployeeOptions: mocks.listEmployeeOptions,
}));

import { InvoiceHistoryView } from '../src/features/sales/components/invoice-history-view';
import { useAdminBranch } from '../src/hooks/use-admin-branch';
import { api } from '../src/lib/api/client';

/** The QW2100 types a whole code in tens of milliseconds and presses Enter. */
const scanCode = (code: string) => {
  for (const character of code) {
    vi.advanceTimersByTime(10);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: character, bubbles: true }));
  }
  vi.advanceTimersByTime(10);
  document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
};

const item = {
  id: 44,
  invoiceNumber: saleFixtures.completedInvoice.invoiceNumber,
  status: 'completed',
  total: saleFixtures.completedInvoice.totals.total,
  amountPaid: saleFixtures.completedInvoice.totals.amountPaid,
  balanceDue: saleFixtures.completedInvoice.totals.balanceDue,
  settlementStatus: saleFixtures.completedInvoice.totals.settlementStatus,
  client: {
    id: 5,
    name: saleFixtures.completedInvoice.client.name,
    phone: saleFixtures.completedInvoice.client.phone,
  },
  employees: [
    { id: 8, name: saleFixtures.completedInvoice.lines[0].employee.name },
    { id: 11, name: 'هدى محمود' },
  ],
  soldAt: saleFixtures.completedInvoice.soldAt,
};

const renderView = (initialBranchId?: number) => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={queryClient}>
    <InvoiceHistoryView {...(initialBranchId === undefined ? {} : { initialBranchId })} />
  </QueryClientProvider>);
};

/** The desktop table renders before the phone cards, so the first match is the row. */
const invoiceLink = async () => {
  const links = await screen.findAllByRole('link', { name: `فتح الفاتورة ${item.invoiceNumber}` });
  return links[0]!;
};

const openFilters = () => {
  fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  return screen.getByRole('dialog', { name: 'تصفية' });
};

const pickFilter = (label: string, option: string) => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  const dialog = existing ?? screen.getByRole('dialog', { name: 'تصفية' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(label) }));
  fireEvent.click(within(dialog).getByRole('menuitemradio', { name: option }));
};

describe('invoice history', () => {
  afterEach(cleanup);
  beforeEach(() => {
    sessionStorage.clear();
    window.history.replaceState({}, '', '/invoices');
    mocks.actor.current = { type: 'cashier', accountId: 3, employeeId: 9 };
    mocks.listInvoices.mockReset().mockResolvedValue({
      items: [item], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    mocks.listEmployeeOptions.mockReset().mockResolvedValue({
      items: [{ id: 8, fullName: 'سارة علي' }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    // The top-bar picker lists the admin's branches through the shared API client.
    vi.spyOn(api, 'getPage').mockResolvedValue({
      items: [{ id: 2, name: 'الفرع الرئيسي' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
  });

  it('automatically selects the only branch without updating another view during render', async () => {
    mocks.actor.current = { type: 'admin' };
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const observer = renderHook(() => useAdminBranch());
      renderView();
      await waitFor(() => expect(observer.result.current.branchId).toBe(2));
      expect(errors.mock.calls.filter(([message]) => String(message).includes('Cannot update a component'))).toEqual([]);
    } finally {
      errors.mockRestore();
    }
  });

  it('announces invoice loading', () => {
    mocks.listInvoices.mockReturnValue(new Promise(() => undefined));
    renderView();

    expect(screen.getByRole('status', { name: 'جارٍ تحميل الفواتير…' })).toBeDefined();
  });

  it('lists branch-scoped stored invoices with receipt links', async () => {
    renderView();
    const link = await invoiceLink();
    expect(link.getAttribute('href')).toBe('/invoices/44');
    // Every employee behind the sale is named, not just the first.
    const row = link.closest('tr')!;
    expect(row.textContent).toContain(item.client.name);
    expect(row.textContent).toContain('سارة علي');
    expect(row.textContent).toContain('هدى محمود');
    expect(screen.getAllByText('مكتملة').length).toBeGreaterThan(0);
    expect(mocks.listInvoices).toHaveBeenCalledWith({
      page: 1, pageSize: 20, orderBy: 'soldAt', orderDir: 'desc',
    });
  });

  it('labels product-only invoices as having no assigned employee', async () => {
    mocks.listInvoices.mockResolvedValueOnce({
      items: [{ ...item, employees: [] }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });

    renderView();

    const link = await invoiceLink();
    expect(link.closest('tr')!.textContent).toContain('بدون موظف');
  });

  it('searches invoices live as the cashier types', async () => {
    renderView();
    await invoiceLink();

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في الفواتير' }), {
      target: { value: '  منى  ' },
    });

    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith({
      page: 1, pageSize: 20, search: 'منى', orderBy: 'soldAt', orderDir: 'desc',
    }), { timeout: 2000 });
    // Search is debounced, so there is no submit button to press.
    expect(screen.queryByRole('button', { name: 'بحث' })).toBeNull();
  });

  it('makes the whole invoice row the receipt link', async () => {
    renderView();
    const link = await invoiceLink();
    expect(link.getAttribute('href')).toBe('/invoices/44');
    expect(link.textContent).toContain(item.invoiceNumber);
  });

  it('shows the client phone on the card so a phone-matched search result explains itself', async () => {
    renderView();

    await invoiceLink();
    expect(screen.getAllByText(saleFixtures.completedInvoice.client.phone).length).toBeGreaterThan(0);
  });

  it('prints the phone once when it already stands in as the client name', async () => {
    mocks.listInvoices.mockResolvedValueOnce({
      items: [{ ...item, client: { ...item.client, name: null } }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });

    renderView();

    const phone = saleFixtures.completedInvoice.client.phone;
    const link = await invoiceLink();
    // The client cell shows the phone as the name; the extra phone line is suppressed.
    expect(link.closest('tr')!.textContent?.split(phone).length - 1).toBe(1);
  });

  it('asks the admin to pick a branch in the top bar before listing invoices', async () => {
    mocks.actor.current = { type: 'admin' };
    vi.mocked(api.getPage).mockResolvedValue({
      items: [{ id: 2, name: 'الفرع الرئيسي' }, { id: 3, name: 'فرع آخر' }],
      meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
    });
    renderView();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(mocks.listInvoices).not.toHaveBeenCalled();
    // The choice belongs to the top bar, not to the page.
    expect(screen.queryByLabelText('الفرع')).toBeNull();
  });

  it('carries the selected Admin branch into receipt links', async () => {
    mocks.actor.current = { type: 'admin' };
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    renderView();
    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith({
      branchId: 2, page: 1, pageSize: 20, orderBy: 'soldAt', orderDir: 'desc',
    }));
    expect((await screen.findByRole('link', { name: `فتح الفاتورة ${item.invoiceNumber}` })).getAttribute('href'))
      .toBe('/invoices/44?branchId=2');
  });

  it('uses the initial Admin branch selection supplied by the route', async () => {
    mocks.actor.current = { type: 'admin' };
    renderView(2);

    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith({
      branchId: 2, page: 1, pageSize: 20, orderBy: 'soldAt', orderDir: 'desc',
    }));
    expect((await screen.findByRole('link', { name: `فتح الفاتورة ${item.invoiceNumber}` })).getAttribute('href'))
      .toBe('/invoices/44?branchId=2');
  });

  it('filters invoices by status and settlement', async () => {
    renderView();
    await invoiceLink();

    pickFilter('الحالة', 'مكتملة');
    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ page: 1, status: 'completed' }),
    ));

    pickFilter('الدفع', 'عليها متبقي');
    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith({
      page: 1, pageSize: 20, status: 'completed', settlementStatus: 'open',
      orderBy: 'soldAt', orderDir: 'desc',
    }));
  });

  it('filters by date range and employee, and sorts the history', async () => {
    mocks.actor.current = { type: 'admin' };
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    renderView();
    await invoiceLink();

    const dialog = openFilters();
    fireEvent.click(within(dialog).getByRole('button', { name: /^التاريخ/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-08-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-08-31' } });

    fireEvent.click(within(dialog).getByRole('button', { name: /^الموظف/ }));
    await within(dialog).findByRole('menuitemradio', { name: 'سارة علي' });
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'سارة علي' }));

    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: 2, fromDate: '2026-08-01', toDate: '2026-08-31', employeeId: 8 }),
    ));
    expect(mocks.listEmployeeOptions).toHaveBeenCalledWith(1, 2);

    // Sorting moved onto the column headers. Amounts start at "largest first".
    fireEvent.click(screen.getByRole('button', { name: /الإجمالي/ }));
    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: 'total', orderDir: 'desc' }),
    ));
  });

  it('clears the branch-scoped employee filter when the Admin switches branches', async () => {
    mocks.actor.current = { type: 'admin' };
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    vi.mocked(api.getPage).mockResolvedValue({
      items: [{ id: 2, name: 'الفرع الرئيسي' }, { id: 3, name: 'فرع آخر' }],
      meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
    });
    renderView();
    await invoiceLink();
    pickFilter('الموظف', 'سارة علي');
    await waitFor(() => expect(mocks.listInvoices).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: 2, employeeId: 8 }),
    ));

    // Switching happens in the top bar, which shares the branch across pages.
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    window.dispatchEvent(new Event('storage'));

    await waitFor(() => {
      const last = mocks.listInvoices.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(last).not.toHaveProperty('employeeId');
    });
  });

  it('shows a retryable branch-loading failure for an Admin', async () => {
    mocks.actor.current = { type: 'admin' };
    vi.mocked(api.getPage).mockRejectedValueOnce(new Error('network')).mockResolvedValue({
      items: [{ id: 2, name: 'الفرع الرئيسي' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    renderView();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
  });

  it('opens the invoice whose receipt was scanned', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      push.mockClear();
      // Only an admin carries a branch scope, so the scanned receipt opens in that branch.
      mocks.actor.current = { type: 'admin' };
      sessionStorage.setItem('capella:pos-admin-branch', '2');
      renderView();
      await screen.findAllByText(item.invoiceNumber);

      scanCode(item.invoiceNumber);

      await waitFor(() => expect(push).toHaveBeenCalledWith('/invoices/44?branchId=2'), { timeout: 2000 });
    } finally {
      vi.useRealTimers();
    }
  });
});
