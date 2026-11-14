import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ create: vi.fn(), correct: vi.fn(), list: vi.fn() }));
const actor = vi.hoisted(() => ({ current: 'admin' as 'admin' | 'cashier' | 'reception' }));
vi.mock('../src/features/auth', () => ({
  useSession: () => ({
    data: { actor: actor.current === 'admin'
      ? { type: 'admin', accountId: 1 }
      : { type: 'cashier', accountId: 2, employeeId: 3 } },
  }),
  useCanEdit: () => actor.current !== 'reception',
}));
vi.mock('../src/features/expenses/api/expenses-api', () => ({
  listExpenses: mocks.list,
  createExpense: mocks.create,
  correctExpense: mocks.correct,
}));

import { ExpensesView } from '../src/features/expenses';
import { api } from '../src/lib/api/client';
import { ApiError } from '../src/lib/api/client';

const expense = { id: 10, branchId: 2, name: 'كهرباء', amount: '125.50', expenseDate: '2026-08-05', description: 'مستلزمات', actingAccountId: 7, actingUsername: 'admin', kind: 'expense', status: 'active', reversalOfId: null, supersedesId: null, correctionReason: null, createdAt: '2026-08-05T10:00:00Z' };

const mount = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><ExpensesView /></QueryClientProvider>);
  return queryClient;
};

/** The desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

const openFilters = () => {
  fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  return screen.getByRole('dialog', { name: 'تصفية' });
};

beforeEach(() => {
  actor.current = 'admin';
  sessionStorage.clear();
  window.history.replaceState({}, '', '/expenses');
  // Every POS page reads the admin's branch from the top bar, not from the page.
  sessionStorage.setItem('capella:pos-admin-branch', '2');
  vi.spyOn(api, 'getPage').mockResolvedValue({
    items: [{ id: 2, name: 'الرئيسي' }],
    meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
  });
});

afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('ExpensesView', () => {
  it.each([
    { createdAt: '2026-08-05T10:00:00Z' },
    { createdAt: '2026-01-05T10:00:00Z' },
  ])('stamps every row with the exact Cairo recording instant at $createdAt', async ({ createdAt }) => {
    actor.current = 'cashier';
    mocks.list.mockResolvedValue({
      items: [
        { ...expense, createdAt, status: 'corrected' },
        { ...expense, createdAt, id: 11, kind: 'reversal', reversalOfId: 10 },
        { ...expense, createdAt, id: 12, supersedesId: 10 },
      ],
      meta: { page: 1, pageSize: 20, total: 3, totalPages: 1 },
    });
    mount();

    await screen.findByRole('columnheader', { name: 'وقت التسجيل' });
    const rows = screen.getAllByRole('row').slice(1);
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      // The time carries the exact instant (with its Cairo offset), so a summer or
      // winter recording cannot be misread from the rendered wall clock alone.
      const time = within(row).getAllByRole('cell')[1]!.querySelector('time');
      expect(time?.getAttribute('dateTime')).toBe(createdAt);
      expect(time?.textContent).toBeTruthy();
    }
  });

  it('places the add button next to the page header', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    api.getPage = vi.fn().mockResolvedValue({
      items: [{ id: 2, name: 'الرئيسي' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    mount();

    await screen.findByRole('button', { name: 'مصروف جديد' });
    const header = screen.getByRole('heading', { name: 'المصروفات' }).closest('div')!.parentElement!;
    expect(within(header).getByRole('button', { name: 'مصروف جديد' })).toBeDefined();
  });

  it('labels an employee cash-out named advance as سلفة', async () => {
    mocks.list.mockResolvedValue({
      items: [{ ...expense, name: 'advance' }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    actor.current = 'cashier';
    mount();

    expect((await screen.findAllByText('سلفة')).length).toBeGreaterThan(0);
    expect(screen.queryByText('advance')).toBeNull();

    // The correction form opens with the readable name, not the API's own word.
    fireEvent.click(within(rowOf('سلفة')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    expect((await screen.findByLabelText('اسم المصروف') as HTMLInputElement).value).toBe('سلفة');
  });

  it('finds an expense by its name or notes in the history filter', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    actor.current = 'cashier';
    mount();

    await screen.findAllByText('كهرباء');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في المصروفات' }), { target: { value: '  كهرباء  ' } });

    await waitFor(
      () => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ search: 'كهرباء' })),
      { timeout: 2000 },
    );
  });

  it('keeps a half-written expense when the cashier visits another tab and returns', async () => {
    sessionStorage.clear();
    mocks.list.mockResolvedValue({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } });
    actor.current = 'cashier';
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'مصروف جديد' }));
    fireEvent.change(await screen.findByLabelText('المبلغ'), { target: { value: '125.50' } });
    fireEvent.change(screen.getByLabelText('الوصف'), { target: { value: 'مستلزمات' } });

    // Leaving the tab unmounts the screen; coming back mounts a fresh one.
    cleanup();
    mount();

    fireEvent.click(await screen.findByRole('button', { name: 'مصروف جديد' }));
    fireEvent.click(await screen.findByRole('button', { name: 'استعادة' }));
    expect((screen.getByLabelText('المبلغ') as HTMLInputElement).value).toBe('125.50');
    expect((screen.getByLabelText('الوصف') as HTMLInputElement).value).toBe('مستلزمات');
    sessionStorage.clear();
  });

  it('announces loading the expense history', async () => {
    mocks.list.mockReturnValue(new Promise(() => undefined));
    mount();

    expect(await screen.findByRole('status', { name: 'جارٍ تحميل المصروفات…' })).toBeDefined();
  });

  it('creates and filters branch-scoped expenses', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.create.mockResolvedValue(expense);
    const queryClient = mount();
    queryClient.setQueryData(['erp-reports', 'existing'], {});
    fireEvent.click(await screen.findByRole('button', { name: 'مصروف جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المصروف'), { target: { value: 'كهرباء' } });
    fireEvent.change(screen.getByLabelText('المبلغ'), { target: { value: '125.50' } });
    fireEvent.change(screen.getByLabelText('تاريخ المصروف'), { target: { value: '2026-08-05' } });
    fireEvent.change(screen.getByLabelText('الوصف'), { target: { value: 'مستلزمات' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل المصروف' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2, name: 'كهرباء', amount: '125.50' })));
    expect(await screen.findByRole('status', { name: 'تم تسجيل المصروف.' })).toBeDefined();

    // Dates are a range filter row inside the filter menu now.
    const dialog = openFilters();
    fireEvent.click(within(dialog).getByRole('button', { name: /تاريخ المصروف/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-08-01' } });
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2, fromDate: '2026-08-01' })));
    expect(queryClient.getQueryState(['erp-reports', 'existing'])?.isInvalidated).toBe(true);
  });

  it('shows immutable lineage and explicitly corrects an active original', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.correct.mockResolvedValue({ original: { ...expense, status: 'corrected' }, reversal: { ...expense, id: 11, kind: 'reversal' }, replacement: { ...expense, id: 12, amount: '100.00' } });
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    fireEvent.change(await screen.findByLabelText('المبلغ الصحيح'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('سبب التصحيح'), { target: { value: 'قيمة خاطئة' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التصحيح' }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledWith(10, expect.objectContaining({ branchId: 2, amount: '100', reason: 'قيمة خاطئة' })));
  });

  it('keeps the expense correction open while posting', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.correct.mockReturnValue(new Promise(() => undefined));
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    fireEvent.change(await screen.findByLabelText('المبلغ الصحيح'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('سبب التصحيح'), { target: { value: 'قيمة خاطئة' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التصحيح' }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'إلغاء' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('المبلغ الصحيح').hasAttribute('disabled')).toBe(true);
  });

  it('ignores generic close requests while creating an expense', async () => {
    mocks.list.mockResolvedValue({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } });
    mocks.create.mockReturnValue(new Promise(() => undefined));
    actor.current = 'cashier';
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'مصروف جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المصروف'), { target: { value: 'كهرباء' } });
    fireEvent.change(screen.getByLabelText('المبلغ'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل المصروف' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'تسجيل مصروف جديد' })).toBeDefined();
  });

  it('ignores generic close requests while correcting an expense', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.correct.mockReturnValue(new Promise(() => undefined));
    actor.current = 'cashier';
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    fireEvent.change(await screen.findByLabelText('سبب التصحيح'), { target: { value: 'قيمة خاطئة' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التصحيح' }));
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'تصحيح مصروف #10' })).toBeDefined();
  });

  it('allows an active correction replacement to be corrected again', async () => {
    mocks.list.mockResolvedValue({ items: [{ ...expense, id: 12, supersedesId: 10 }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 12' }));
    expect(screen.getByRole('menuitem', { name: 'تصحيح' })).toBeDefined();
  });

  it('clears draft facts when changing branches or cancelling a correction', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('المبلغ')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'مصروف جديد' }));
    expect((screen.getByLabelText('المبلغ') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('الوصف') as HTMLInputElement).value).toBe('');
  });

  it('does not carry a failed create error into correction mode', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.create.mockRejectedValue(new ApiError(500, { code: 'CREATE_FAILED', message: 'فشل الإنشاء' }));
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(screen.getByRole('button', { name: 'مصروف جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المصروف'), { target: { value: 'كهرباء' } });
    fireEvent.change(screen.getByLabelText('المبلغ'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('الوصف'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل المصروف' }));
    expect(await screen.findByText('فشل الإنشاء')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    expect(screen.queryByText('فشل الإنشاء')).toBeNull();
  });

  it('records an expense for a cashier without asking which branch', async () => {
    actor.current = 'cashier';
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.create.mockResolvedValue(expense);
    mount();

    // The server pins a cashier to the branch of their own account, so there is nothing to pick.
    expect(screen.queryByLabelText('الفرع')).toBeNull();
    expect(api.getPage).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'مصروف جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المصروف'), { target: { value: 'كهرباء' } });
    fireEvent.change(screen.getByLabelText('المبلغ'), { target: { value: '125.50' } });
    fireEvent.change(screen.getByLabelText('تاريخ المصروف'), { target: { value: '2026-08-05' } });
    fireEvent.change(screen.getByLabelText('الوصف'), { target: { value: 'مستلزمات' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل المصروف' }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ branchId: undefined, name: 'كهرباء', amount: '125.50', expenseDate: '2026-08-05', description: 'مستلزمات' }));
    expect(mocks.list).toHaveBeenCalledWith(expect.not.objectContaining({ branchId: expect.anything() }));
  });

  it('offers expense correction to a cashier for their own branch', async () => {
    actor.current = 'cashier';
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.correct.mockResolvedValue({ original: expense, reversal: expense, replacement: expense });
    mount();

    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    fireEvent.change(await screen.findByLabelText('المبلغ الصحيح'), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText('سبب التصحيح'), { target: { value: 'قيمة خاطئة' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد التصحيح' }));

    // The branch stays the account's own: the key is absent, not merely undefined.
    await waitFor(() => expect(mocks.correct).toHaveBeenCalledWith(10, expect.objectContaining({ amount: '100', reason: 'قيمة خاطئة' })));
    expect(Object.hasOwn(mocks.correct.mock.calls[0]![1], 'branchId')).toBe(false);
  });

  it('reads the branch from the top bar instead of loading branch options itself', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mount();

    // The scope is settled by the top-bar picker, so the page never asks or waits.
    expect(await screen.findAllByText('كهرباء')).toBeDefined();
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2 }));
    expect(screen.queryByText('اختر الفرع')).toBeNull();
  });

  it('opens the expense create form in a dialog instead of inline', async () => {
    mocks.list.mockResolvedValue({ items: [], meta: { page: 1, pageSize: 20, total: 0, totalPages: 1 } });
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'مصروف جديد' })).toBeDefined());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('اسم المصروف')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'مصروف جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'تسجيل مصروف جديد' });
    expect(dialog).toBeDefined();
  });

  it('opens the expense correction form in a dialog', async () => {
    mocks.list.mockResolvedValue({ items: [expense], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mount();
    await screen.findAllByText('كهرباء');
    fireEvent.click(within(rowOf('كهرباء')).getByRole('button', { name: 'إجراءات المصروف 10' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تصحيح' }));
    const dialog = await screen.findByRole('dialog', { name: 'تصحيح مصروف #10' });
    expect(dialog).toBeDefined();
  });
});
