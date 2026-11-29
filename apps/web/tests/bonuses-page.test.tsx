import { readFileSync } from 'node:fs';
import path from 'node:path';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listBonuses: vi.fn(),
  createBonus: vi.fn(),
  updateBonus: vi.fn(),
  deleteBonus: vi.fn(),
  listEmployees: vi.fn(),
  listBranches: vi.fn(),
}));

vi.mock('../src/features/bonuses/api/bonuses-api', () => ({
  listBonuses: mocks.listBonuses,
  createBonus: mocks.createBonus,
  updateBonus: mocks.updateBonus,
  deleteBonus: mocks.deleteBonus,
}));

vi.mock('../src/features/employees/api/employees-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listEmployees: mocks.listEmployees,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

import { BonusesView } from '../src/features/bonuses/components/bonuses-view';

const bonus = {
  id: 5,
  employeeId: 1,
  employeeCode: 1001,
  employeeName: 'أحمد جمال',
  branchId: 3,
  branchName: 'فرع القاهرة',
  payrollMonth: '2026-06',
  amount: '250.00',
  reason: 'أداء استثنائي',
  employeeDeletedAt: null,
  editable: true,
  lockReason: null,
  createdAt: '2026-06-10T00:00:00.000Z',
  updatedAt: '2026-06-10T00:00:00.000Z',
};

const readOnly = {
  ...bonus,
  id: 6,
  employeeId: 2,
  employeeCode: 1002,
  employeeName: 'منى علي',
  reason: null,
  employeeDeletedAt: '2026-06-15T00:00:00.000Z',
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
      <BonusesView />
    </QueryClientProvider>,
  );
}

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

const openCreate = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'إضافة مكافأة' }));
  const dialog = await screen.findByRole('dialog', { name: 'مكافأة جديدة' });
  await within(dialog).findByRole('option', { name: /أحمد جمال/ });
  fireEvent.change(within(dialog).getByLabelText(/الموظف/), { target: { value: '1' } });
  return dialog;
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/bonuses');
  mocks.listBonuses.mockResolvedValue(pageOf([bonus, readOnly]));
  mocks.listEmployees.mockResolvedValue(
    pageOf([{ id: 1, employeeCode: 1001, fullName: 'أحمد جمال' }]),
  );
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('BonusesView', () => {
  test('lists bonuses with code, branch, month, amount, and reason', async () => {
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    expect(within(row).getByText('1001')).toBeDefined();
    expect(within(row).getByText('فرع القاهرة')).toBeDefined();
    expect(within(row).getByText('2026-06')).toBeDefined();
    expect(within(row).getByText(/250\.00/)).toBeDefined();
    expect(within(row).getByText('أداء استثنائي')).toBeDefined();
    expect(within(rowOf('منى علي')).getByText('—')).toBeDefined();
  });

  test('filters by month, branch and search from the toolbar', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });

    fireEvent.click(within(dialog).getByRole('button', { name: /شهر الراتب/ }));
    fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value: '2026-05' } });
    await waitFor(() => expect(mocks.listBonuses).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-05', page: 1 }),
    ));

    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فرع القاهرة' }));
    await waitFor(() => expect(mocks.listBonuses).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-05', branchId: 3, page: 1 }),
    ));

    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في المكافآت' }), {
      target: { value: 'أحمد' },
    });
    await waitFor(() => expect(mocks.listBonuses).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: '2026-05', branchId: 3, search: 'أحمد', page: 1 }),
    ), { timeout: 2000 });
  });

  test('suggests employees while typing and narrows bonuses to the one picked', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في المكافآت' }), { target: { value: '1001' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد جمال/ }));
    await waitFor(() => expect(mocks.listBonuses).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 1, page: 1 }),
    ));
  });

  test('offers this month and last month as one-tap month choices', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /شهر الراتب/ }));
    expect(within(dialog).getByRole('menuitemradio', { name: 'هذا الشهر' })).toBeDefined();
    expect(within(dialog).getByRole('menuitemradio', { name: 'الشهر الماضي' })).toBeDefined();
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'هذا الشهر' }));
    await waitFor(() => expect(mocks.listBonuses).toHaveBeenLastCalledWith(
      expect.objectContaining({ payrollMonth: expect.stringMatching(/^\d{4}-\d{2}$/), page: 1 }),
    ));
  });

  test('opens the create form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة مكافأة' }));
    const dialog = await screen.findByRole('dialog', { name: 'مكافأة جديدة' });
    expect(within(dialog).getByLabelText(/الموظف/)).toBeDefined();
  });

  test('opens the edit form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل المكافأة/ });
    expect(within(dialog).getByLabelText(/المبلغ/)).toBeDefined();
  });

  test('creates a bonus for an employee and month', async () => {
    mocks.createBonus.mockResolvedValue(bonus);
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '250' } });
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'أداء استثنائي' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() =>
      expect(mocks.createBonus).toHaveBeenCalledWith(expect.objectContaining({
        employeeId: 1,
        amount: '250',
        payrollMonth: '2026-06',
        reason: 'أداء استثنائي',
      })),
    );
  });

  test('rejects an invalid amount before calling the API', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '0' } });
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(await within(dialog).findByText('أدخل مبلغًا أكبر من صفر')).toBeDefined();
    expect(mocks.createBonus).not.toHaveBeenCalled();
  });

  test('requires a reason before calling the API', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '250' } });
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(await within(dialog).findByText('أدخل سبب المكافأة')).toBeDefined();
    expect(mocks.createBonus).not.toHaveBeenCalled();
  });

  test('edits amount and month but never the employee', async () => {
    mocks.updateBonus.mockResolvedValue({ ...bonus, amount: '300.00' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل المكافأة/ });
    expect(within(dialog).queryByLabelText(/الموظف/)).toBeNull();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '300' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'تحقيق الهدف' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() =>
      expect(mocks.updateBonus).toHaveBeenCalledWith(5, expect.objectContaining({
        amount: '300',
        reason: 'تحقيق الهدف',
      })),
    );
  });

  test('offers day presets and prices a bonus by days instead of a typed amount', async () => {
    mocks.createBonus.mockResolvedValue(bonus);
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();

    // The business sets awards in days, not in money, so the common sizes are one tap.
    for (const name of ['يوم واحد', 'يومان', '5 أيام', 'نصف شهر']) {
      expect(within(dialog).getByRole('button', { name })).toBeDefined();
    }

    fireEvent.click(within(dialog).getByRole('button', { name: 'نصف شهر' }));
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'مكافأة نصف شهر' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));

    // The server prices the day count; the form must not invent a money figure.
    await waitFor(() =>
      expect(mocks.createBonus).toHaveBeenCalledWith({
        employeeId: 1,
        days: 15,
        payrollMonth: '2026-06',
        reason: 'مكافأة نصف شهر',
      }),
    );
    expect(mocks.createBonus.mock.calls.at(-1)?.[0]).not.toHaveProperty('amount');
  });

  test('keeps a manually entered day count in the create form', async () => {
    mocks.createBonus.mockResolvedValue(bonus);
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '250' } });
    fireEvent.change(within(dialog).getByLabelText('أو بالأيام'), { target: { value: '3' } });
    expect((within(dialog).getByLabelText('أو بالأيام') as HTMLInputElement).value).toBe('3');
    expect((within(dialog).getByLabelText(/المبلغ/) as HTMLInputElement).value).toBe('');
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'عمل إضافي' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(mocks.createBonus).toHaveBeenCalledWith({
      employeeId: 1, days: 3, payrollMonth: '2026-06', reason: 'عمل إضافي',
    }));
  });

  test('keeps a manually entered day count in the edit form', async () => {
    mocks.updateBonus.mockResolvedValue({ ...bonus, days: 3 });
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل المكافأة/ });
    fireEvent.change(within(dialog).getByLabelText('أو بالأيام'), { target: { value: '3' } });
    expect((within(dialog).getByLabelText('أو بالأيام') as HTMLInputElement).value).toBe('3');
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    await waitFor(() => expect(mocks.updateBonus).toHaveBeenCalledWith(5, expect.objectContaining({
      days: 3,
    })));
  });

  test('shows the day count a bonus was priced from', async () => {
    mocks.listBonuses.mockResolvedValue(pageOf([{ ...bonus, days: 15, baseSalarySnapshot: '6000.00' }]));
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    // The figure alone cannot be explained later; the days beside it say where it came from.
    expect(within(row).getByText(/15 يوم/)).toBeDefined();
  });

  test('leaves a hand-typed amount with no day count beside it', async () => {
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    expect(within(row).queryByText(/يوم/)).toBeNull();
  });

  test('rejects a bonus with neither a day count nor an amount', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'سبب' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(await within(dialog).findByText('حدد المبلغ أو عدد الأيام، أحدهما فقط')).toBeDefined();
    expect(mocks.createBonus).not.toHaveBeenCalled();
  });

  test('deletes a bonus after confirming in a dialog', async () => {
    mocks.deleteBonus.mockResolvedValue(undefined);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'حذف');
    const dialog = await screen.findByRole('dialog', { name: /حذف مكافأة/ });
    expect(mocks.deleteBonus).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(mocks.deleteBonus).toHaveBeenCalledWith(5));
  });

  test('a deleted-employee record is read-only', async () => {
    renderView();
    await screen.findAllByText('منى علي');
    const row = rowOf('منى علي');
    expect(within(row).queryByRole('button', { name: /إجراءات/ })).toBeNull();
    expect(within(row).getByText('موظف محذوف')).toBeDefined();
  });

  test('a record in an approved payroll month is locked instead of offering edit and delete', async () => {
    mocks.listBonuses.mockResolvedValue(pageOf([
      { ...bonus, editable: false, lockReason: 'payroll_finalized' },
    ]));
    renderView();
    await screen.findAllByText('أحمد جمال');
    const row = rowOf('أحمد جمال');
    expect(within(row).queryByRole('button', { name: /إجراءات/ })).toBeNull();
    expect(within(row).getByText('معتمد — مقفل')).toBeDefined();
  });

  test('a deactivated employee record is read-only', async () => {
    mocks.listBonuses.mockResolvedValue(pageOf([
      { ...bonus, editable: false, lockReason: 'employee_inactive', employeeDeletedAt: null },
    ]));
    renderView();
    await screen.findAllByText('أحمد جمال');
    const row = rowOf('أحمد جمال');
    expect(within(row).queryByRole('button', { name: /إجراءات/ })).toBeNull();
    expect(within(row).getByText('موظف غير نشط')).toBeDefined();
  });

  test('surfaces the Arabic server error when the month is finalized', async () => {
    mocks.createBonus.mockRejectedValue(new ApiError(409, {
      code: 'BONUS_PAYROLL_FINALIZED',
      message: 'تعذر تنفيذ عملية الراتب',
    }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = await openCreate();
    fireEvent.change(within(dialog).getByLabelText(/المبلغ/), { target: { value: '10' } });
    fireEvent.change(within(dialog).getByLabelText(/شهر الراتب/), { target: { value: '2026-06' } });
    fireEvent.change(within(dialog).getByLabelText(/سبب المكافأة/), { target: { value: 'أداء استثنائي' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ' }));
    expect(await within(dialog).findByRole('alert')).toHaveProperty(
      'textContent',
      'تعذر تنفيذ عملية الراتب',
    );
  });

  test('surfaces an employee-load failure in the create form with a retry action', async () => {
    mocks.listEmployees.mockRejectedValue(
      new ApiError(500, { code: 'INTERNAL', message: 'حدث خطأ في الخادم' }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة مكافأة' }));
    const dialog = await screen.findByRole('dialog', { name: 'مكافأة جديدة' });
    expect(await within(dialog).findByText('تعذر تحميل الموظفين')).toBeDefined();
    expect(within(dialog).getByLabelText(/الموظف/)).toHaveProperty('disabled', true);
    mocks.listEmployees.mockResolvedValue(
      pageOf([{ id: 1, employeeCode: 1001, fullName: 'أحمد جمال' }]),
    );
    fireEvent.click(within(dialog).getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await within(dialog).findByRole('option', { name: /أحمد جمال/ })).toBeDefined();
    expect(within(dialog).getByLabelText(/الموظف/)).toHaveProperty('disabled', false);
  });

  test('shows an Arabic empty state when no bonuses exist', async () => {
    mocks.listBonuses.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا توجد مكافآت')).toBeDefined();
  });

  test('paginates with the next button', async () => {
    mocks.listBonuses.mockResolvedValue(pageOf([bonus], { total: 30, totalPages: 2 }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listBonuses.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });

  test('retries loading after a failure', async () => {
    mocks.listBonuses.mockRejectedValueOnce(
      new ApiError(0, { code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.' }),
    );
    renderView();
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    fireEvent.click(retry);
    expect(await screen.findByText('أحمد جمال')).toBeDefined();
  });

  test('adjustment form uses useWatch instead of watch() so React Compiler can memoize', () => {
    const source = readFileSync(
      path.resolve(import.meta.dirname, '../src/features/financial-adjustments/components/adjustment-view.tsx'),
      'utf8',
    );
    // React Hook Form's watch() is an incompatible-library API for React Compiler.
    expect(source).not.toMatch(/[^A-Za-z]watch\s*\(\s*['"]days['"]/);
    expect(source).not.toMatch(/[^A-Za-z]watch\s*\(\s*['"]amount['"]/);
    expect(source).toMatch(/useWatch/);
  });

  test('clicking a day preset marks it pressed in the create form', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة مكافأة' }));
    const dialog = await screen.findByRole('dialog', { name: 'مكافأة جديدة' });
    await within(dialog).findByRole('option', { name: /أحمد جمال/ });
    const preset = within(dialog).getByRole('button', { name: 'نصف شهر' });
    expect(preset.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(preset);
    expect(within(dialog).getByRole('button', { name: 'نصف شهر' }).getAttribute('aria-pressed')).toBe('true');
  });
});
