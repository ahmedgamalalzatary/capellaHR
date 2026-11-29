import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listWeeklyDayRecords: vi.fn(),
  convertWeeklyDayRecord: vi.fn(),
  revertWeeklyDayRecord: vi.fn(),
  markWeeklyDayRecordWithoutPermission: vi.fn(),
  clearWeeklyDayRecordWithoutPermission: vi.fn(),
  listBranches: vi.fn(),
  listEmployees: vi.fn(),
}));

vi.mock('../src/features/employees/api/employees-api', () => ({
  listEmployees: mocks.listEmployees,
}));

vi.mock('../src/features/weekly-day-off/api/weekly-day-off-api', () => ({
  listWeeklyDayRecords: mocks.listWeeklyDayRecords,
  convertWeeklyDayRecord: mocks.convertWeeklyDayRecord,
  revertWeeklyDayRecord: mocks.revertWeeklyDayRecord,
  markWeeklyDayRecordWithoutPermission: mocks.markWeeklyDayRecordWithoutPermission,
  clearWeeklyDayRecordWithoutPermission: mocks.clearWeeklyDayRecordWithoutPermission,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

import { WeeklyDayOffView } from '../src/features/weekly-day-off/components/weekly-day-off-view';

const absence = {
  id: 11,
  employeeId: 1,
  employeeCode: 1001,
  employeeName: 'أحمد جمال',
  branchId: 3,
  branchName: 'فرع القاهرة',
  attendanceDate: '2026-07-10',
  status: 'absence' as const,
  absenceRequiredMinutes: 480,
  requiredMinutes: 480,
  withoutPermissionAt: null,
  dayOffConvertedAt: null,
  createdAt: '2026-07-11T00:00:00.000Z',
  updatedAt: '2026-07-11T00:00:00.000Z',
};

const dayOff = {
  ...absence,
  id: 12,
  employeeId: 2,
  employeeCode: 1002,
  employeeName: 'منى علي',
  attendanceDate: '2026-07-03',
  status: 'weekly_day_off' as const,
  requiredMinutes: 0,
  dayOffConvertedAt: '2026-07-11T10:00:00.000Z',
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
      <WeeklyDayOffView />
    </QueryClientProvider>,
  );
}

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

const rowMenu = (name: string) =>
  within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` });

const openFilter = (label: string) => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  const dialog = existing ?? screen.getByRole('dialog', { name: 'تصفية' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(label) }));
  return dialog;
};

const pickFilter = (label: string, option: string) => {
  const dialog = openFilter(label);
  fireEvent.click(within(dialog).getByRole('menuitemradio', { name: option }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/weekly-day-off');
  mocks.listWeeklyDayRecords.mockResolvedValue(pageOf([absence, dayOff]));
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
  mocks.listEmployees.mockResolvedValue(pageOf([
    { id: 1, employeeCode: 1001, fullName: 'أحمد جمال' },
    { id: 2, employeeCode: 1002, fullName: 'منى علي' },
  ]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('WeeklyDayOffView', () => {
  test('lists each record with code, branch, date, status, and duration', async () => {
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    expect(within(row).getByText('1001')).toBeDefined();
    expect(within(row).getByText('فرع القاهرة')).toBeDefined();
    expect(within(row).getByText('2026-07-10')).toBeDefined();
    expect(within(row).getByText('غياب')).toBeDefined();
    expect(within(row).getByText('8:00')).toBeDefined();
    expect(within(rowOf('منى علي')).getByText('يوم راحة')).toBeDefined();
  });

  test('shows an Arabic empty state when no records exist', async () => {
    mocks.listWeeklyDayRecords.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا توجد سجلات غياب أو أيام راحة')).toBeDefined();
  });

  test('filters by branch and status', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');

    pickFilter('الفرع', 'فرع القاهرة');
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ branchId: 3, page: 1 }),
    ));

    pickFilter('الحالة', 'يوم راحة');
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'weekly_day_off', branchId: 3, page: 1 }),
    ));
  });

  test('sorts by a column header: first direction, the opposite, then the default order', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const header = () => screen.getByRole('button', { name: 'الموظف' });

    fireEvent.click(header());
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'name', orderDir: 'asc', page: 1 }),
    ));
    expect(header().closest('th')!.getAttribute('aria-sort')).toBe('ascending');

    fireEvent.click(header());
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'name', orderDir: 'desc' }),
    ));

    fireEvent.click(header());
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ orderBy: expect.anything() }),
    ));
    for (const name of ['الكود', 'الفرع', 'التاريخ', 'الحالة', 'مدة الوردية المطلوبة']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }
  });

  test('filters by a date range', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const dialog = openFilter('التاريخ');
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-07-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-07-15' } });
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-07-01', dateTo: '2026-07-15', page: 1 }),
    ));
  });

  test('filters by search text', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الغياب وأيام الراحة' }), {
      target: { value: 'أحمد' },
    });
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'أحمد', page: 1 }),
    ), { timeout: 2000 });
  });

  test('suggests employees while typing and narrows the list to the one picked', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    await waitFor(() => expect(mocks.listEmployees).toHaveBeenCalledWith(expect.objectContaining({ status: 'all' })));
    const box = screen.getByRole('combobox', { name: 'بحث في الغياب وأيام الراحة' });

    fireEvent.change(box, { target: { value: 'منى' } });
    fireEvent.click(await screen.findByRole('option', { name: /منى علي/ }));
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 2, page: 1 }),
    ));
    expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(expect.not.objectContaining({ search: expect.anything() }));

    fireEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ employeeId: expect.anything() }),
    ));
  });

  test('filters by withoutPermission from the quick view', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'بدون إذن' }));
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ withoutPermission: true, page: 1 }),
    ));
  });

  test('clears withoutPermission filter', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const quickView = screen.getByRole('button', { name: 'بدون إذن' });
    fireEvent.click(quickView);
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ withoutPermission: true }),
    ));
    fireEvent.click(quickView);
    await waitFor(() => {
      const params = mocks.listWeeklyDayRecords.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).not.toHaveProperty('withoutPermission');
    });
  });

  test('converts an absence into a weekly day off', async () => {
    mocks.convertWeeklyDayRecord.mockResolvedValue({ ...absence, status: 'weekly_day_off' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعيين يوم راحة' }));
    await waitFor(() => expect(mocks.convertWeeklyDayRecord).toHaveBeenCalledWith(11));
  });

  test('reverts a weekly day off back to an absence', async () => {
    mocks.revertWeeklyDayRecord.mockResolvedValue({ ...dayOff, status: 'absence' });
    renderView();
    await screen.findAllByText('منى علي');
    fireEvent.click(rowMenu('منى علي'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'إعادة إلى غياب' }));
    await waitFor(() => expect(mocks.revertWeeklyDayRecord).toHaveBeenCalledWith(12));
  });

  test('an absence row has no revert action and a day-off row has no convert action', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(rowMenu('أحمد جمال'));
    expect(screen.queryByRole('menuitem', { name: 'إعادة إلى غياب' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'تعيين يوم راحة' })).toBeDefined();
    fireEvent.keyDown(document, { key: 'Escape' });

    fireEvent.click(rowMenu('منى علي'));
    expect(screen.queryByRole('menuitem', { name: 'تعيين يوم راحة' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'إعادة إلى غياب' })).toBeDefined();
  });

  test('marks an absence as without permission from the row menu', async () => {
    mocks.markWeeklyDayRecordWithoutPermission.mockResolvedValue({
      ...absence,
      withoutPermissionAt: '2026-07-29T09:00:00.000Z',
    });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعليم كغياب بدون إذن' }));
    await waitFor(() =>
      expect(mocks.markWeeklyDayRecordWithoutPermission).toHaveBeenCalledWith(11),
    );
  });

  test('blocks the status transition while the permission mutation is pending', async () => {
    let resolvePermission!: (value: typeof absence) => void;
    mocks.markWeeklyDayRecordWithoutPermission.mockImplementation(
      () => new Promise((resolve) => { resolvePermission = resolve; }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(rowMenu('أحمد جمال'));
    const permissionItem = screen.getByRole('menuitem', { name: 'تعليم كغياب بدون إذن' });
    fireEvent.click(permissionItem);

    await waitFor(() => expect(mocks.markWeeklyDayRecordWithoutPermission).toHaveBeenCalled());
    // While one action is in flight, the other is disabled rather than queued.
    fireEvent.click(rowMenu('أحمد جمال'));
    const transitionItem = screen.getByRole('menuitem', { name: 'تعيين يوم راحة' });
    expect(transitionItem).toHaveProperty('disabled', true);
    fireEvent.click(transitionItem);
    expect(mocks.convertWeeklyDayRecord).not.toHaveBeenCalled();
    resolvePermission(absence);
  });

  test('blocks the permission mutation while the status transition is pending', async () => {
    let resolveTransition!: (value: typeof dayOff) => void;
    mocks.convertWeeklyDayRecord.mockImplementation(
      () => new Promise((resolve) => { resolveTransition = resolve; }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعيين يوم راحة' }));

    await waitFor(() => expect(mocks.convertWeeklyDayRecord).toHaveBeenCalled());
    fireEvent.click(rowMenu('أحمد جمال'));
    const permissionItem = screen.getByRole('menuitem', { name: 'تعليم كغياب بدون إذن' });
    expect(permissionItem).toHaveProperty('disabled', true);
    fireEvent.click(permissionItem);
    expect(mocks.markWeeklyDayRecordWithoutPermission).not.toHaveBeenCalled();
    resolveTransition(dayOff);
  });

  test('clears the without-permission mark on an already marked absence', async () => {
    mocks.listWeeklyDayRecords.mockResolvedValue(pageOf([
      { ...absence, withoutPermissionAt: '2026-07-29T09:00:00.000Z' },
      dayOff,
    ]));
    mocks.clearWeeklyDayRecordWithoutPermission.mockResolvedValue(absence);
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'إلغاء تعليم الغياب بدون إذن' }));
    await waitFor(() =>
      expect(mocks.clearWeeklyDayRecordWithoutPermission).toHaveBeenCalledWith(11),
    );
  });

  test('a marked absence shows the without-permission badge and its doubled cost', async () => {
    mocks.listWeeklyDayRecords.mockResolvedValue(
      pageOf([{ ...absence, withoutPermissionAt: '2026-07-29T09:00:00.000Z' }]),
    );
    renderView();
    const row = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    expect(within(row).getByText('بدون إذن')).toBeDefined();
    expect(within(row).getByText('16:00')).toBeDefined();
  });

  test('a day-off row has no without-permission action', async () => {
    renderView();
    await screen.findAllByText('منى علي');
    fireEvent.click(rowMenu('منى علي'));
    expect(screen.queryByRole('menuitem', { name: /بدون إذن/ })).toBeNull();
  });

  test('surfaces the Arabic server error when the mark is rejected', async () => {
    mocks.markWeeklyDayRecordWithoutPermission.mockRejectedValue(new ApiError(409, {
      code: 'FINANCIALLY_LOCKED',
      message: 'الفترة معتمدة ماليًا ولا يمكن تعديلها',
    }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعليم كغياب بدون إذن' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'الفترة معتمدة ماليًا ولا يمكن تعديلها',
    );
  });

  test('surfaces the Arabic server error when a conversion is rejected', async () => {
    mocks.convertWeeklyDayRecord.mockRejectedValue(new ApiError(409, {
      code: 'WEEKLY_DAY_OFF_FINANCIALLY_LOCKED',
      message: 'لا يمكن تعديل يوم الراحة بعد اعتماد الشهر ماليًا',
    }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعيين يوم راحة' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'لا يمكن تعديل يوم الراحة بعد اعتماد الشهر ماليًا',
    );
  });

  test('a status transition resets the list to the first page', async () => {
    mocks.listWeeklyDayRecords.mockResolvedValue(pageOf([absence], { total: 30, totalPages: 2 }));
    mocks.convertWeeklyDayRecord.mockResolvedValue({ ...absence, status: 'weekly_day_off' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 2 }),
    ));

    await screen.findAllByText('أحمد جمال');
    fireEvent.click(rowMenu('أحمد جمال'));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعيين يوم راحة' }));
    await waitFor(() => expect(mocks.listWeeklyDayRecords).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1 }),
    ));
  });

  test('paginates with the next button', async () => {
    mocks.listWeeklyDayRecords.mockResolvedValue(pageOf([absence], { total: 30, totalPages: 2 }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listWeeklyDayRecords.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });

  test('retries loading after a failure', async () => {
    mocks.listWeeklyDayRecords.mockRejectedValueOnce(
      new ApiError(0, { code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.' }),
    );
    renderView();
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    fireEvent.click(retry);
    expect(await screen.findAllByText('أحمد جمال')).toBeDefined();
  });
});
