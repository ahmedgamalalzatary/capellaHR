import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  detail: vi.fn(),
  listCashierSessionBranches: vi.fn(),
  createPayout: vi.fn(),
  getSession: vi.fn(),
  employees: vi.fn(),
  downloadExcel: vi.fn(),
  employeeOptions: vi.fn(),
}));

vi.mock('../src/features/auth/api/auth-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSession: mocks.getSession,
}));

vi.mock('../src/features/commissions/api/commissions-api', () => ({
  listCommissions: mocks.list,
  getCommissionDetail: mocks.detail,
  createCommissionPayout: mocks.createPayout,
  downloadCommissionExcel: mocks.downloadExcel,
}));
vi.mock('../src/features/cashier-sessions', () => ({
  listCashierSessionBranches: mocks.listCashierSessionBranches,
}));
vi.mock('../src/features/bookings/api/bookings-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listBookingEmployeeOptions: mocks.employeeOptions,
}));
vi.mock('../src/features/employee-assignment/api/assignable-employees-api', () => ({
  listAssignableEmployees: mocks.employees,
}));

import { CommissionsView } from '../src/features/commissions/components/commissions-view';
import { api } from '../src/lib/api/client';

const summary = {
  employeeId: 7,
  employeeCode: 1007,
  employeeName: 'سارة أحمد',
  payrollMonth: '2026-08',
  earnedAmount: '300.00',
  reversedAmount: '50.00',
  netAmount: '250.00',
  paidAmount: '40.00',
  availableAmount: '210.00',
  invoiceLineCount: 3,
  reversalCount: 1,
};
const detail = {
  summary,
  entries: [{
    id: 11,
    type: 'earned' as const,
    invoiceId: 21,
    invoiceNumber: 'INV-2026.08.03-14.35-17',
    invoiceLineId: 31,
    lineNumber: 1,
    serviceName: 'صبغة شعر',
    baseAmount: '100.00',
    commissionRate: '10.00',
    amount: '10.00',
    reversalId: null,
    reassignmentId: null,
    occurredAt: '2026-08-03T12:35:00.000Z',
  }, {
    id: 12,
    type: 'reversal' as const,
    invoiceId: 21,
    invoiceNumber: 'INV-2026-08.03-14.35-17',
    invoiceLineId: 31,
    lineNumber: 1,
    serviceName: 'صبغة شعر',
    baseAmount: '100.00',
    commissionRate: '10.00',
    amount: '-10.00',
    reversalId: 41,
    reassignmentId: null,
    occurredAt: '2026-09-01T09:00:00.000Z',
  }],
  payouts: [{
    id: 5,
    employeeId: 7,
    payrollMonth: '2026-08',
    branchId: 2,
    amount: '40.00',
    expenseId: 9,
    reason: 'دفعة جزئية',
    createdAt: '2026-08-15T10:00:00.000Z',
  }],
};

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <CommissionsView />
    </QueryClientProvider>,
  );
}

/** The desktop table renders before the phone cards (and the employee picker lists names too), so take the first table row. */
const rowOf = (name: string) => screen.getAllByText(name).map((node) => node.closest('tr')).find(Boolean)!;

/** Waits for the list, then hands back the named row. */
const awaitRow = async (name: string) => {
  await waitFor(() => expect(rowOf(name)).toBeTruthy());
  return rowOf(name);
};

/** Row actions live in the "⋯" menu rather than as inline buttons. */
const chooseAction = (name: string, action: string) => {
  const existing = screen.queryByRole('menu');
  if (!existing) {
    fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات عمولة ${name}` }));
  }
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/commissions');
  mocks.getSession.mockResolvedValue({ actor: { type: 'admin' } });
  // An admin works the branch chosen in the top bar.
  sessionStorage.setItem('capella:pos-admin-branch', '2');
  // The top-bar picker lists the company's branches through the shared API client.
  vi.spyOn(api, 'getPage').mockResolvedValue({
    items: [{ id: 2, name: 'الرئيسي' }, { id: 3, name: 'فرع ثانٍ' }],
    meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
  });
  mocks.list.mockResolvedValue({
    items: [summary],
    meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
  });
  mocks.detail.mockResolvedValue(detail);
  mocks.employeeOptions.mockResolvedValue([{ id: 7, name: 'سارة أحمد' }, { id: 8, name: 'منى علي' }]);
  mocks.employees.mockResolvedValue([
    { id: 7, employeeCode: 1007, fullName: 'سارة أحمد', branchId: 2 },
  ]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('CommissionsView', () => {
  it.each(['admin', 'cashier'])('downloads only the clicked employee monthly Excel for %s', async (type) => {
    mocks.getSession.mockResolvedValue({ actor: { type, accountId: 8 } });
    mocks.list.mockResolvedValue({
      items: [summary, { ...summary, employeeId: 8, employeeCode: 1008, employeeName: 'منى علي' }],
      meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    });
    mocks.downloadExcel.mockResolvedValue(new Blob(['workbook']));
    const createUrl = vi.fn(() => 'blob:commissions');
    vi.stubGlobal('URL', { createObjectURL: createUrl, revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    mount();

    const row = await awaitRow('منى علي');
    // Export is per row: a whole-month download is not offered anywhere.
    expect(screen.queryByRole('button', { name: 'تنزيل Excel' })).toBeNull();
    chooseAction('منى علي', 'تنزيل Excel');
    await waitFor(() => expect(click).toHaveBeenCalledOnce());
    expect(mocks.downloadExcel.mock.calls[0]![0]).toEqual({
      month: expect.stringMatching(/^\d{4}-\d{2}$/),
      employeeId: 8,
      ...(type === 'admin' ? { branchId: 2 } : {}),
    });
    expect(createUrl).toHaveBeenCalled();
    expect(click.mock.instances[0]).toHaveProperty('download', expect.stringMatching(/^commissions-\d{4}-\d{2}\.xlsx$/));
  });

  it('prints only the selected employee details and removes the sheet after printing', async () => {
    vi.stubGlobal('print', vi.fn());
    mocks.list.mockResolvedValue({
      items: [summary, { ...summary, employeeId: 8, employeeCode: 1008, employeeName: 'منى علي' }],
      meta: { page: 1, pageSize: 20, total: 2, totalPages: 1 },
    });
    mount();
    await screen.findAllByText('سارة أحمد');
    chooseAction('سارة أحمد', 'طباعة');

    await waitFor(() => expect(window.print).toHaveBeenCalledTimes(1));
    const sheet = document.querySelector<HTMLElement>('#print-root')!;
    expect(sheet.textContent).toContain('سارة أحمد');
    expect(sheet.textContent).not.toContain('منى علي');
    expect(within(sheet).getAllByText('INV-2026.08.03-14.35-17').length).toBeGreaterThan(0);
    expect(within(sheet).getByText('عكس عمولة')).toBeDefined();
    expect(within(sheet).getByText('مصروف #9')).toBeDefined();
    expect(within(sheet).getByText('250.00 ج.م')).toBeDefined();
    expect(within(sheet).getByText('210.00 ج.م')).toBeDefined();
    expect(within(sheet).queryByRole('button')).toBeNull();
    expect(mocks.detail).toHaveBeenCalledWith(7, expect.any(String), 2);

    fireEvent(window, new Event('afterprint'));
    expect(document.querySelector('#print-root')).toBeNull();
    expect(document.body.classList.contains('printing-report')).toBe(false);
  });

  it('filters commissions by employee through the search box', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في العمولات' }), {
      target: { value: 'سارة' },
    });
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(
      expect.objectContaining({ branchId: 2, search: 'سارة', page: 1 }),
    ), { timeout: 2000 });
  });

  it('filters commissions by one employee picked beside the search box', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');

    const picker = screen.getByRole('combobox', { name: 'الموظف' });
    await waitFor(() => expect(within(picker).getByRole('option', { name: 'منى علي' })).toBeDefined());
    expect(mocks.employeeOptions).toHaveBeenCalledWith(2);
    fireEvent.change(picker, { target: { value: '8' } });
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ branchId: 2, employeeId: 8, page: 1 }),
    ));
    const tag = await screen.findByRole('button', { name: /^إزالة .*منى علي/ });
    fireEvent.click(tag);
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ employeeId: expect.anything() }),
    ));
  });

  it('lets a cashier view and pay commissions from their own branch without selecting one', async () => {
    mocks.getSession.mockResolvedValue({ actor: { type: 'cashier', accountId: 8 } });
    mocks.createPayout.mockResolvedValue({
      payout: {
        id: 6, employeeId: 7, payrollMonth: '2026-08', branchId: 2, amount: '50.00',
        expenseId: 10, reason: null, createdAt: '2026-08-20T10:00:00.000Z',
      },
      summary: { ...summary, paidAmount: '90.00', availableAmount: '160.00' },
    });
    sessionStorage.setItem('capella:pos-admin-branch', '99');
    mount();

    expect(screen.queryByLabelText('الفرع')).toBeNull();
    await screen.findAllByText('سارة أحمد');
    expect(mocks.list.mock.calls[0]?.[0]).not.toHaveProperty('branchId');

    chooseAction('سارة أحمد', 'صرف عمولة');
    const dialog = await screen.findByRole('dialog', { name: /صرف عمولة/ });
    fireEvent.change(within(dialog).getByLabelText('المبلغ'), { target: { value: '50.00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الصرف' }));

    await waitFor(() => expect(mocks.createPayout).toHaveBeenCalledWith(7, expect.any(String), {
      amount: '50.00',
    }));
  });

  it('asks an admin for a branch in the top bar before showing commissions', async () => {
    sessionStorage.clear();
    mount();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('announces loading monthly totals', async () => {
    mocks.list.mockReturnValue(new Promise(() => undefined));
    mount();

    expect(await screen.findByRole('status', { name: 'جارٍ تحميل العمولات…' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'العمولات' })).toBeDefined();
  });

  it('picks the month from a calendar grid instead of a text field', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');
    expect(document.querySelector('input[type="month"]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'شهر العمولة' }));
    for (const name of ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }

    fireEvent.click(screen.getByRole('button', { name: 'أغسطس' }));
    await waitFor(() => expect(mocks.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ month: expect.stringMatching(/-08$/) }),
    ));
  });

  it('shows monthly employee totals and invoice-line reversal traceability', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');

    const row = await awaitRow('سارة أحمد');
    expect(within(row).getByText(/250\.00/)).toBeDefined();
    expect(within(row).getByText(/300\.00/)).toBeDefined();
    expect(within(row).getByText(/40\.00/)).toBeDefined();

    chooseAction('سارة أحمد', 'التفاصيل');
    const dialog = await screen.findByRole('dialog', { name: /تفاصيل عمولة سارة أحمد/ });
    // Both the earned line and its reversal are listed, with the reversal reference.
    expect((await within(dialog).findAllByText('INV-2026.08.03-14.35-17')).length).toBeGreaterThan(0);
    expect(within(dialog).getAllByText('صبغة شعر').length).toBeGreaterThan(0);
    expect(within(dialog).getByText('عكس عمولة')).toBeDefined();
    expect(within(dialog).getByText('مصروف #9')).toBeDefined();
    expect(within(dialog).getByText('#41')).toBeDefined();
    expect(document.querySelector('time[datetime="2026-09-01T09:00:00.000Z"]')).not.toBeNull();
  });


  it('shows paid and available totals and posts a mid-month payout', async () => {
    mocks.createPayout.mockResolvedValue({
      payout: {
        id: 6, employeeId: 7, payrollMonth: '2026-08', branchId: 2, amount: '50.00',
        expenseId: 10, reason: null, createdAt: '2026-08-20T10:00:00.000Z',
      },
      summary: { ...summary, paidAmount: '90.00', availableAmount: '160.00' },
    });
    mount();
    await screen.findAllByText('سارة أحمد');
    const row = await awaitRow('سارة أحمد');

    expect(within(row).getByText(/40\.00/)).toBeDefined();
    expect(within(row).getByText(/210\.00/)).toBeDefined();

    chooseAction('سارة أحمد', 'صرف عمولة');
    const dialog = await screen.findByRole('dialog', { name: /صرف عمولة سارة أحمد/ });
    fireEvent.change(within(dialog).getByLabelText('المبلغ'), { target: { value: '50.00' } });
    fireEvent.change(within(dialog).getByLabelText('السبب (اختياري)'), {
      target: { value: 'دفعة جزئية' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الصرف' }));

    await waitFor(() => expect(mocks.createPayout).toHaveBeenCalledWith(7, expect.any(String), {
      amount: '50.00', branchId: 2, reason: 'دفعة جزئية',
    }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('returns to the list after canceling a row-started payout', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');
    chooseAction('سارة أحمد', 'صرف عمولة');
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('returns to updated details after a details-started payout', async () => {
    mocks.createPayout.mockResolvedValue({
      payout: {
        id: 6, employeeId: 7, payrollMonth: '2026-08', branchId: 2, amount: '50.00',
        expenseId: 10, reason: null, createdAt: '2026-08-20T10:00:00.000Z',
      },
      summary: { ...summary, paidAmount: '90.00', availableAmount: '160.00' },
    });
    mount();
    await screen.findAllByText('سارة أحمد');
    chooseAction('سارة أحمد', 'التفاصيل');
    const details = await screen.findByRole('dialog', { name: /تفاصيل عمولة/ });
    fireEvent.click(within(details).getByRole('button', { name: 'صرف عمولة' }));
    const payout = await screen.findByRole('dialog', { name: /صرف عمولة/ });
    fireEvent.change(within(payout).getByLabelText('المبلغ'), { target: { value: '50.00' } });
    fireEvent.click(within(payout).getByRole('button', { name: 'تأكيد الصرف' }));

    const updatedDetails = await screen.findByRole('dialog', { name: /تفاصيل عمولة/ });
    expect(within(updatedDetails).getByText(/160\.00/)).toBeDefined();
  });

  it('returns to details when a details-started payout is canceled', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');
    chooseAction('سارة أحمد', 'التفاصيل');
    const details = await screen.findByRole('dialog', { name: /تفاصيل عمولة/ });
    fireEvent.click(within(details).getByRole('button', { name: 'صرف عمولة' }));
    const payout = await screen.findByRole('dialog', { name: /صرف عمولة/ });
    fireEvent.click(within(payout).getByRole('button', { name: 'إلغاء' }));

    expect(await screen.findByRole('dialog', { name: /تفاصيل عمولة/ })).toBeDefined();
  });

  it('blocks a non-positive payout amount before calling the API', async () => {
    mount();
    await screen.findAllByText('سارة أحمد');
    chooseAction('سارة أحمد', 'صرف عمولة');
    const dialog = await screen.findByRole('dialog', { name: /صرف عمولة سارة أحمد/ });
    fireEvent.change(within(dialog).getByLabelText('المبلغ'), { target: { value: '00.00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الصرف' }));

    expect(screen.getByText('أدخل مبلغًا موجبًا بصيغة 0.00')).toBeDefined();
    expect(mocks.createPayout).not.toHaveBeenCalled();
  });

  it('offers retry when the monthly totals fail to load', async () => {
    mocks.list.mockRejectedValueOnce(new Error('unavailable')).mockResolvedValueOnce({
      items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 0 },
    });
    mount();

    fireEvent.click(await screen.findByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('لا توجد عمولات لهذا الشهر')).toBeDefined();
  });
});
