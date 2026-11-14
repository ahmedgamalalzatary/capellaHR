import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  actor: { current: { type: 'cashier', accountId: 3, employeeId: 9 } as
    { type: 'cashier'; accountId: number; employeeId: number }
    | { type: 'admin'; accountId: number }
    | { type: 'reception'; accountId: number } },
  listClients: vi.fn(),
  listClientBranches: vi.fn(),
  createClient: vi.fn(),
  updateClient: vi.fn(),
  findClientByPhone: vi.fn(),
  listClientDebtInvoices: vi.fn(),
}));

vi.mock('../src/features/auth', () => ({
  useSession: () => ({ isSuccess: true, data: { actor: mocks.actor.current } }),
  useCanEdit: () => mocks.actor.current.type !== 'reception',
}));

vi.mock('../src/features/clients/api/clients-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listClients: mocks.listClients,
  listClientBranches: mocks.listClientBranches,
  createClient: mocks.createClient,
  updateClient: mocks.updateClient,
  findClientByPhone: mocks.findClientByPhone,
  listClientDebtInvoices: mocks.listClientDebtInvoices,
}));

import { ClientsView } from '../src/features/clients/components/clients-view';

const nada = {
  id: 1,
  branchId: 3,
  fullName: 'ندى سمير',
  phone: '01001234567',
  balanceDue: '125.50',
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

/** The desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

function renderView() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <ClientsView />
    </QueryClientProvider>,
  );
  return queryClient;
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  sessionStorage.clear();
  window.history.replaceState({}, '', '/clients');
  mocks.actor.current = { type: 'cashier', accountId: 3, employeeId: 9 };
  mocks.listClients.mockResolvedValue(pageOf([nada]));
  mocks.listClientBranches.mockResolvedValue(pageOf([{ id: 3, name: 'Main' }]));
  mocks.listClientDebtInvoices.mockResolvedValue(pageOf([{
    id: 91,
    invoiceNumber: 'INV-2026.09.15-12.00-1',
    status: 'completed',
    total: '200.00',
    amountPaid: '74.50',
    balanceDue: '125.50',
    settlementStatus: 'open',
    client: { id: 1, name: 'ندى سمير', phone: '01001234567' },
    employees: [],
    soldAt: '2026-09-15T09:00:00.000Z',
  }]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ClientsView', () => {
  test('announces client loading', () => {
    mocks.listClients.mockReturnValue(new Promise(() => undefined));
    renderView();

    expect(screen.getByRole('status', { name: 'جارٍ تحميل العملاء…' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'العملاء' })).toBeDefined();
  });

  test('scopes Admin listing and creation to the branch picked in the top bar', async () => {
    mocks.actor.current = { type: 'admin', accountId: 1 };
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    mocks.createClient.mockResolvedValue({ ...nada, id: 2 });
    const queryClient = renderView();
    queryClient.setQueryData(['erp-reports', 'existing'], {});

    await waitFor(() => expect(mocks.listClients).toHaveBeenCalledWith(expect.objectContaining({ branchId: 3 })));

    fireEvent.click(screen.getByRole('button', { name: 'إضافة عميل' }));
    fireEvent.change(await screen.findByLabelText(/^اسم العميل/), { target: { value: 'مريم' } });
    fireEvent.change(screen.getByLabelText(/^رقم الهاتف/), { target: { value: '01112223344' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة العميل' }));
    await waitFor(() => expect(mocks.createClient).toHaveBeenCalledWith(expect.objectContaining({ branchId: 3 })));
    expect(queryClient.getQueryState(['erp-reports', 'existing'])?.isInvalidated).toBe(true);
  });

  test('asks an Admin for a branch in the top bar instead of inside the page', async () => {
    mocks.actor.current = { type: 'admin', accountId: 1 };
    renderView();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(mocks.listClients).not.toHaveBeenCalled();
    expect(screen.queryByLabelText('الفرع')).toBeNull();
  });

  test('lists clients with their name, phone, and outstanding invoice balance', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    const row = rowOf('ندى سمير');

    expect(within(row).getByText('01001234567')).toBeDefined();
    expect(within(row).getByText('125.50 ج.م')).toBeDefined();
  });

  test('opens the selected client unpaid invoices from the debt badge', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    const row = rowOf('ندى سمير');

    fireEvent.click(within(row).getByRole('button', { name: 'عرض الفواتير غير المسددة لندى سمير' }));

    expect(await screen.findByRole('dialog', { name: 'فواتير ندى سمير غير المسددة' })).toBeDefined();
    expect(await screen.findByText('INV-2026.09.15-12.00-1')).toBeDefined();
    expect(screen.getByText('المتبقي 125.50 ج.م')).toBeDefined();
    expect(screen.getByRole('link', { name: /INV-2026\.09\.15-12\.00-1/ }).getAttribute('href'))
      .toBe('/invoices/91');
    expect(mocks.listClientDebtInvoices).toHaveBeenCalledWith(1, undefined);
  });

  test('shows an Arabic empty state when no client exists yet', async () => {
    mocks.listClients.mockResolvedValue(pageOf([]));
    renderView();

    expect(await screen.findByText('لا يوجد عملاء بعد')).toBeDefined();
    fireEvent.click(screen.getAllByRole('button', { name: 'إضافة عميل' })[0]!);
    expect(screen.getByRole('dialog', { name: 'إضافة عميل' })).toBeDefined();
  });

  test('distinguishes an empty search result from an empty database', async () => {
    mocks.listClients.mockResolvedValue(pageOf([]));
    renderView();
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: '0100' } });

    expect(await screen.findByText('لا يوجد عميل مطابق')).toBeDefined();
  });

  test('passes the search term to the API', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: 'ندى' } });

    await waitFor(() => {
      expect(mocks.listClients.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'ندى', page: 1 });
    }, { timeout: 2000 });
  });

  test('filters clients by whether they have an outstanding balance', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /المستحقات/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'عليهم مستحقات' }));

    await waitFor(() => {
      expect(mocks.listClients.mock.calls.at(-1)?.[0]).toMatchObject({
        debtStatus: 'with_debt',
        page: 1,
      });
    });
  });

  test('omits the search filter when the typed term is only whitespace', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: '   ' } });

    await waitFor(
      () => expect(mocks.listClients.mock.calls.at(-1)?.[0]).not.toHaveProperty('search'),
      { timeout: 2000 },
    );
  });

  test('treats a whitespace-only search as no search in the empty state', async () => {
    mocks.listClients.mockResolvedValue(pageOf([]));
    renderView();
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: '   ' } });

    expect(await screen.findByText('لا يوجد عملاء بعد')).toBeDefined();
  });

  test('trims the search term before sending it to the API', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: '  ندى  ' } });

    await waitFor(() => {
      expect(mocks.listClients.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'ندى', page: 1 });
    }, { timeout: 2000 });
  });

  test('surfaces the Arabic error when the list fails to load', async () => {
    mocks.listClients.mockRejectedValue(
      new ApiError(500, { code: 'UNEXPECTED_ERROR', message: 'تعذر تحميل العملاء.' }),
    );
    renderView();

    expect(await screen.findByRole('alert')).toBeDefined();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeDefined();
  });

  test('creates a client with the normalized phone', async () => {
    mocks.createClient.mockResolvedValue({ ...nada, id: 2 });
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة عميل' }));

    fireEvent.change(await screen.findByLabelText(/^اسم العميل/), { target: { value: 'مريم' } });
    fireEvent.change(screen.getByLabelText(/^رقم الهاتف/), { target: { value: '+20 111 222 3344' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة العميل' }));

    await waitFor(() => expect(mocks.createClient).toHaveBeenCalledTimes(1));
    expect(mocks.createClient.mock.calls[0]?.[0]).toEqual({ fullName: 'مريم', phone: '01112223344' });
  });

  test('keeps the client form open while saving', async () => {
    mocks.createClient.mockReturnValue(new Promise(() => undefined));
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة عميل' }));
    fireEvent.change(await screen.findByLabelText(/^اسم العميل/), { target: { value: 'مريم' } });
    fireEvent.change(screen.getByLabelText(/^رقم الهاتف/), { target: { value: '01112223344' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة العميل' }));
    await waitFor(() => expect(mocks.createClient).toHaveBeenCalledTimes(1));

    expect(screen.getByRole('button', { name: 'إلغاء' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText(/^اسم العميل/)).toBeDefined();
  });

  test('shows the Arabic validation message for a bad phone without calling the API', async () => {
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة عميل' }));

    fireEvent.change(await screen.findByLabelText(/^اسم العميل/), { target: { value: 'مريم' } });
    fireEvent.change(screen.getByLabelText(/^رقم الهاتف/), { target: { value: '01301234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة العميل' }));

    expect(await screen.findByText('رقم الهاتف المصري غير صالح')).toBeDefined();
    expect(mocks.createClient).not.toHaveBeenCalled();
  });

  test('surfaces the duplicate-phone conflict from the server', async () => {
    mocks.createClient.mockRejectedValue(
      new ApiError(409, { code: 'CLIENT_PHONE_EXISTS', message: 'رقم الهاتف مسجل لعميل آخر' }),
    );
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة عميل' }));

    fireEvent.change(await screen.findByLabelText(/^اسم العميل/), { target: { value: 'مريم' } });
    fireEvent.change(screen.getByLabelText(/^رقم الهاتف/), { target: { value: '01001234567' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة العميل' }));

    expect(await screen.findByText('رقم الهاتف مسجل لعميل آخر')).toBeDefined();
  });

  test('edits an existing client through the update endpoint', async () => {
    mocks.updateClient.mockResolvedValue({ ...nada, fullName: 'ندى سمير علي' });
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(within(rowOf('ندى سمير')).getByRole('button', { name: 'تعديل ندى سمير' }));
    expect(screen.getByRole('dialog', { name: 'تعديل عميل' })).toBeDefined();

    fireEvent.change(screen.getByLabelText(/^اسم العميل/), { target: { value: 'ندى سمير علي' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));

    await waitFor(() => expect(mocks.updateClient).toHaveBeenCalledTimes(1));
    expect(mocks.updateClient.mock.calls[0]?.[0]).toBe(1);
  });

  test('paginates with the next button', async () => {
    mocks.listClients.mockResolvedValue(pageOf([nada], { total: 30, totalPages: 2 }));
    renderView();
    await screen.findAllByText('ندى سمير');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));

    await waitFor(() => {
      expect(mocks.listClients.mock.calls.at(-1)?.[0]).toMatchObject({ page: 2 });
    });
  });
});

test('lets reception search clients and open their unpaid invoices without changing anyone', async () => {
  mocks.actor.current = { type: 'reception', accountId: 4 };
  renderView();

  await screen.findAllByText('ندى سمير');
  expect(screen.queryByRole('button', { name: 'إضافة عميل' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^تعديل/ })).toBeNull();
  expect(screen.queryByRole('button', { name: /^حذف/ })).toBeNull();
  fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العملاء' }), { target: { value: 'ندى' } });
  fireEvent.click((await screen.findAllByRole('button', { name: /عرض الفواتير غير المسددة/ }))[0]!);
  expect(await screen.findByText('INV-2026.09.15-12.00-1')).toBeDefined();
});

test('offers reception no way to add the first client to an empty list', async () => {
  mocks.actor.current = { type: 'reception', accountId: 4 };
  mocks.listClients.mockResolvedValue(pageOf([]));
  renderView();

  expect(await screen.findByText('لا يوجد عملاء بعد')).toBeDefined();
  expect(screen.queryByRole('button', { name: 'إضافة عميل' })).toBeNull();
});
