import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listAdvances: vi.fn(),
  createAdvance: vi.fn(),
  updateAdvance: vi.fn(),
  deleteAdvance: vi.fn(),
  listEmployees: vi.fn(),
  listBranches: vi.fn(),
}));

vi.mock('../src/features/advances/api/advances-api', () => ({
  listAdvances: mocks.listAdvances,
  createAdvance: mocks.createAdvance,
  updateAdvance: mocks.updateAdvance,
  deleteAdvance: mocks.deleteAdvance,
}));

vi.mock('../src/features/employees/api/employees-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listEmployees: mocks.listEmployees,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

import { AdvancesView } from '../src/features/advances/components/advances-view';

const advance = {
  id: 4,
  employeeId: 1,
  employeeCode: 1001,
  employeeName: 'أحمد جمال',
  branchId: 3,
  branchName: 'فرع القاهرة',
  amount: '1000.00',
  reason: 'احتياج شخصي',
  installmentCount: 3,
  startMonth: '2026-07',
  employeeDeletedAt: null,
  editable: true,
  lockReason: null,
  installments: [
    { id: 41, ordinal: 1, payrollMonth: '2026-07', amount: '333.33' },
    { id: 42, ordinal: 2, payrollMonth: '2026-08', amount: '333.33' },
    { id: 43, ordinal: 3, payrollMonth: '2026-09', amount: '333.34' },
  ],
  createdAt: '2026-07-01T00:00:00.000Z',
  updatedAt: '2026-07-01T00:00:00.000Z',
};

const readOnly = {
  ...advance,
  id: 5,
  employeeId: 2,
  employeeCode: 1002,
  employeeName: 'منى علي',
  employeeDeletedAt: '2026-07-05T00:00:00.000Z',
  editable: false,
  lockReason: 'employee_inactive',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AdvancesView />
    </QueryClientProvider>,
  );
}

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات سلفة ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

const openCreate = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'إضافة سلفة' }));
  const dialog = await screen.findByRole('dialog', { name: 'سلفة جديدة' });
  await within(dialog).findByRole('option', { name: /أحمد جمال/ });
  fireEvent.change(within(dialog).getByLabelText(/الموظف/), { target: { value: '1' } });
  return dialog;
};

beforeEach(() => {
  window.history.replaceState({}, '', '/advances');
  mocks.listAdvances.mockResolvedValue(pageOf([advance, readOnly]));
  mocks.listEmployees.mockResolvedValue(
    pageOf([{ id: 1, employeeCode: 1001, fullName: 'أحمد جمال' }]),
  );
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AdvancesView', () => {
  test('opens the create form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة سلفة' }));
    const dialog = await screen.findByRole('dialog', { name: 'سلفة جديدة' });
    expect(within(dialog).getByLabelText(/الموظف/)).toBeDefined();
  });

  test('opens the edit form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل سلفة/ });
    expect(within(dialog).getByLabelText(/عدد الأقساط/)).toBeDefined();
  });

  test('lists advances with amount, installment count, and start month', async () => {
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    expect(within(row).getByText('1001')).toBeDefined();
    expect(within(row).getByText(/1000\.00/)).toBeDefined();
    expect(within(row).getByText('احتياج شخصي')).toBeDefined();
    expect(within(row).getByText('3 أقساط')).toBeDefined();
    expect(within(row).getByText('2026-07')).toBeDefined();
  });

  test('expands the installment schedule with the rounding remainder last', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    // The row is the expand control for its own schedule.
    fireEvent.click(rowOf('أحمد جمال'));
    expect((await screen.findAllByText(/333\.34/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/333\.33/).length).toBeGreaterThanOrEqual(2);
  });

  test('creates an advance with a full schedule payload', async () => {
    mocks.createAdvance.mockResolvedValue(advance);
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '1000' } });
    fireEvent.change(within(dialog).getByLabelText(/عدد الأقساط/), { target: { value: '3' } });
    fireEvent.change(within(dialog).getByLabelText(/شهر البداية/), { target: { value: '2026-07' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب السلفة/), { target: { value: 'احتياج شخصي' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() =>
      expect(mocks.createAdvance).toHaveBeenCalledWith({
        employeeId: 1,
        amount: '1000',
        installmentCount: 3,
        startMonth: '2026-07',
        reason: 'احتياج شخصي',
      }),
    );
  });

  test('offers installment schedules through twelve months', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة سلفة' }));
    const dialog = await screen.findByRole('dialog', { name: 'سلفة جديدة' });
    const installments = within(dialog).getByLabelText(/عدد الأقساط/) as HTMLSelectElement;
    expect(within(installments).getAllByRole('option')).toHaveLength(12);
    expect(within(installments).getByRole('option', { name: '12' })).toBeDefined();
  });

  test('edits the schedule but never the employee', async () => {
    mocks.updateAdvance.mockResolvedValue(advance);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل سلفة/ });
    expect(within(dialog).queryByLabelText(/الموظف/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/سبب السلفة/), { target: { value: 'علاج' } });
    fireEvent.change(within(dialog).getByLabelText(/عدد الأقساط/), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() =>
      expect(mocks.updateAdvance).toHaveBeenCalledWith(4, {
        amount: '1000.00',
        installmentCount: 2,
        startMonth: '2026-07',
        reason: 'علاج',
      }),
    );
  });

  test('deletes an advance after confirming in a dialog', async () => {
    mocks.deleteAdvance.mockResolvedValue(undefined);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'حذف');
    const dialog = await screen.findByRole('dialog', { name: 'حذف السلفة' });
    expect(mocks.deleteAdvance).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(mocks.deleteAdvance).toHaveBeenCalledWith(4));
  });

  test('a deleted-employee advance is read-only', async () => {
    renderView();
    await screen.findAllByText('منى علي');
    const row = rowOf('منى علي');
    expect(within(row).getByText('موظف محذوف')).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: 'إجراءات سلفة منى علي' }));
    expect(screen.queryByRole('menuitem', { name: 'تعديل' })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'حذف' })).toBeNull();
    // The schedule stays readable even when the record is locked.
    expect(screen.getByRole('menuitem', { name: 'الأقساط' })).toBeDefined();
  });

  test('an advance with an approved installment is locked instead of offering edit and delete', async () => {
    mocks.listAdvances.mockResolvedValue(pageOf([
      { ...advance, editable: false, lockReason: 'payroll_finalized' },
    ]));
    renderView();
    await screen.findAllByText('أحمد جمال');
    const row = rowOf('أحمد جمال');
    expect(within(row).getByText('معتمد — مقفل')).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: 'إجراءات سلفة أحمد جمال' }));
    expect(screen.queryByRole('menuitem', { name: 'تعديل' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'الأقساط' })).toBeDefined();
  });

  test('surfaces the Arabic server error when an installment is finalized', async () => {
    mocks.deleteAdvance.mockRejectedValue(new ApiError(409, {
      code: 'ADVANCE_PAYROLL_FINALIZED',
      message: 'تعذر تنفيذ عملية السلفة',
    }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'حذف');
    const dialog = await screen.findByRole('dialog', { name: 'حذف السلفة' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الحذف' }));
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      'تعذر تنفيذ عملية السلفة',
    );
  });

  test('surfaces an employee-load failure in the create form with a retry action', async () => {
    mocks.listEmployees.mockRejectedValue(
      new ApiError(500, { code: 'INTERNAL', message: 'حدث خطأ في الخادم' }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة سلفة' }));
    const dialog = await screen.findByRole('dialog', { name: 'سلفة جديدة' });
    expect(await within(dialog).findByText('تعذر تحميل الموظفين')).toBeDefined();
    expect(within(dialog).getByLabelText(/الموظف/)).toHaveProperty('disabled', true);
    mocks.listEmployees.mockResolvedValue(
      pageOf([{ id: 1, employeeCode: 1001, fullName: 'أحمد جمال' }]),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await within(dialog).findByRole('option', { name: /أحمد جمال/ })).toBeDefined();
    expect(within(dialog).getByLabelText(/الموظف/)).toHaveProperty('disabled', false);
  });

  test('shows an Arabic empty state when no advances exist', async () => {
    mocks.listAdvances.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا توجد سلف')).toBeDefined();
  });

  test('filters by installment month, branch and search from the toolbar', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });

    fireEvent.click(within(dialog).getByRole('button', { name: /قسط في شهر/ }));
    fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value: '2026-08' } });
    await waitFor(() => expect(mocks.listAdvances).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-08', page: 1 }),
    ));

    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فرع القاهرة' }));
    await waitFor(() => expect(mocks.listAdvances).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-08', branchId: 3, page: 1 }),
    ));

    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في السلف' }), {
      target: { value: 'أحمد' },
    });
    await waitFor(() => expect(mocks.listAdvances).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-08', branchId: 3, search: 'أحمد', page: 1 }),
    ), { timeout: 2000 });
  });

  test('suggests employees while typing and narrows advances to the one picked', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في السلف' }), { target: { value: 'أحمد' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد جمال/ }));
    await waitFor(() => expect(mocks.listAdvances).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 1, page: 1 }),
    ));
  });

  test('clearing the month filter removes the month from the query', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });

    fireEvent.click(within(dialog).getByRole('button', { name: /قسط في شهر/ }));
    fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value: '2026-08' } });
    await waitFor(() => expect(mocks.listAdvances).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-08' }),
    ));

    // Typing a month leaves the row expanded, so "كل الشهور" is already visible.
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'كل الشهور' }));
    await waitFor(() => {
      const params = mocks.listAdvances.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).not.toHaveProperty('payrollMonth');
    });
  });
});
