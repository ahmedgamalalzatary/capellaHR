import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listPayrollMonths: vi.fn(),
  updateBaseSalary: vi.fn(),
  finalizePayroll: vi.fn(),
  finalizeBranchPayroll: vi.fn(),
  listEmployees: vi.fn(),
  listBranches: vi.fn(),
  reconcileAttendanceDay: vi.fn(),
}));

vi.mock('../src/features/payroll/api/payroll-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listPayrollMonths: mocks.listPayrollMonths,
  updateBaseSalary: mocks.updateBaseSalary,
  finalizePayroll: mocks.finalizePayroll,
  finalizeBranchPayroll: mocks.finalizeBranchPayroll,
}));

vi.mock('../src/features/employees/api/employees-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listEmployees: mocks.listEmployees,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

vi.mock('../src/features/attendance/api/attendance-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  reconcileAttendanceDay: mocks.reconcileAttendanceDay,
}));

import { PayrollView } from '../src/features/payroll/components/payroll-view';

const payroll = {
  id: 7,
  employeeId: 1,
  employeeCode: 1001,
  employeeName: 'أحمد جمال',
  branchId: 3,
  branchName: 'فرع القاهرة',
  payrollMonth: '2026-06',
  status: 'open' as const,
  baseSalary: '6000.00',
  proratedBase: '6000.00',
  overtimeAmount: '150.00',
  bonusAmount: '200.00',
  commissionAmount: '350.00',
  commissionDeductionAmount: '40.00',
  attendanceDeductionAmount: '50.00',
  manualDeductionAmount: '25.00',
  advanceAmount: '500.00',
  priorNegativeCarry: '0.00',
  netSalary: '5775.00',
  eligibleWorkdays: 26,
  fullMonthWorkdays: 26,
  requiredMinutes: 12480,
  overtimeMinutes: 60,
  shortageMinutes: 980,
  absenceMinutes: 960,
  absenceDeductionAmount: '35.00',
  workShortageMinutes: 20,
  workShortageDeductionAmount: '15.00',
  commissionPaidAmount: '0.00',
  commissionCarryAmount: '0.00',
  attendanceSummary: {
    monthRequiredMinutes: 12480, requiredMinutesThroughDate: 4800,
    workedMinutes: 4500, actualShortageMinutes: 300, actualOvertimeMinutes: 0,
    absenceDaysWithPermission: 1, absenceDaysWithoutPermission: 2, weeklyDayOffDays: 4,
    asOfDate: '2026-06-10', provisional: true,
  },
  finalizedAt: null,
};

const finalized = {
  ...payroll,
  id: 8,
  employeeId: 2,
  employeeCode: 1002,
  employeeName: 'منى علي',
  status: 'finalized' as const,
  finalizedAt: '2026-07-01T10:00:00.000Z',
};

const blocked = {
  state: 'blocked' as const,
  employeeId: 3,
  employeeCode: 1003,
  employeeName: 'سارة محمد',
  branchId: 3,
  branchName: 'فرع القاهرة',
  payrollMonth: '2026-06',
  blockers: ['ATTENDANCE_RECONCILIATION_PENDING'],
  missingAttendanceDates: ['2026-06-03', '2026-06-04'],
};

const employee = {
  id: 1,
  employeeCode: 1001,
  fullName: 'أحمد جمال',
  monthlyBaseSalary: '6000.00',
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
      <PayrollView />
    </QueryClientProvider>,
  );
}

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

/** Row actions live in the "⋯" menu rather than as inline buttons. */
const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات راتب ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

/** Opens the filter menu and returns its dialog. */
const openFilters = () => {
  fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  return screen.getByRole('dialog', { name: 'تصفية' });
};

/**
 * The expanded breakdown renders in the table and again in the phone card, and both
 * stay mounted. Detail assertions therefore target the table.
 */
const desktop = () => within(screen.getAllByRole('table')[0]!);

/** Picks an explicit payroll month from the month filter's own input. */
async function pickMonth(value: string) {
  const dialog = openFilters();
  fireEvent.click(within(dialog).getByRole('button', { name: /شهر الاستحقاق/ }));
  fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value } });
  await waitFor(() => {
    const params = mocks.listPayrollMonths.mock.calls.at(-1)?.[0] as Record<string, unknown>;
    expect(params).toMatchObject({ month: value });
  });
  fireEvent.keyDown(document, { key: 'Escape' });
}

/** Picks the branch from the filter menu. */
const pickBranch = async (label: string) => {
  const dialog = openFilters();
  fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
  fireEvent.click(within(dialog).getByRole('menuitemradio', { name: label }));
  fireEvent.keyDown(document, { key: 'Escape' });
};

beforeEach(() => {
  window.sessionStorage.clear();
  // The list state lives in the address (D5), so each test starts from a clean URL.
  window.history.replaceState({}, '', '/payroll');
  vi.stubGlobal('scrollTo', vi.fn());
  mocks.listPayrollMonths.mockResolvedValue(pageOf([
    { ...payroll, state: 'ready' as const },
    { ...finalized, state: 'ready' as const },
  ]));
  mocks.listEmployees.mockResolvedValue(pageOf([employee]));
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('PayrollView', () => {
  test('lists monthly payrolls with code, branch, net salary, and status', async () => {
    renderView();
    const row = (await screen.findByText('أحمد جمال')).closest('tr')!;
    expect(within(row).getByText('1001')).toBeDefined();
    expect(within(row).getByText('فرع القاهرة')).toBeDefined();
    expect(within(row).getByText(/5775\.00/)).toBeDefined();
    expect(within(row).getByText('مفتوح')).toBeDefined();
    expect(within(rowOf('منى علي')).getByText('معتمد نهائيًا')).toBeDefined();
  });

  test('keeps blocked employees on the payroll page and exposes every missing attendance date', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([
      { ...payroll, state: 'ready' as const },
      blocked,
    ]));
    renderView();

    const row = (await screen.findByText('سارة محمد')).closest('tr')!;
    expect(within(row).getByText('يحتاج مراجعة الحضور')).toBeDefined();
    chooseAction('سارة محمد', 'مراجعة الأيام');
    expect(screen.getAllByText('2026-06-03').length).toBeGreaterThan(0);
    expect(screen.getAllByText('2026-06-04').length).toBeGreaterThan(0);
    expect(screen.getAllByRole('button', { name: 'تسجيل غياب' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('button', { name: 'إجازة أسبوعية' }).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByRole('link', { name: 'تسجيل حضور فعلي' }).length).toBeGreaterThanOrEqual(2);
  });

  test('resolves a missing payroll day as an absence and refreshes payroll', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([blocked]));
    mocks.reconcileAttendanceDay.mockResolvedValue({ status: 'absence' });
    renderView();
    const row = (await screen.findByText('سارة محمد')).closest('tr')!;
    chooseAction('سارة محمد', 'مراجعة الأيام');
    fireEvent.click(screen.getAllByRole('button', { name: 'تسجيل غياب' })[0]!);
    expect(mocks.reconcileAttendanceDay).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'تسجيل غياب' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد تسجيل الغياب' }));
    await waitFor(() => expect(mocks.reconcileAttendanceDay).toHaveBeenCalledWith({
      employeeId: 3,
      attendanceDate: '2026-06-03',
      resolution: 'absence',
    }));
  });

  test('requests the chosen month with search and branch filters', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    await pickMonth('2026-05');
    await pickBranch('فرع القاهرة');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الرواتب' }), { target: { value: 'أحمد' } });
    await waitFor(() => {
      expect(mocks.listPayrollMonths).toHaveBeenLastCalledWith(
        expect.objectContaining({ month: '2026-05', branchId: 3, search: 'أحمد', page: 1 }),
      );
    });
  });

  test('suggests employees while typing and narrows payroll to the one picked', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الرواتب' }), { target: { value: 'أحمد' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد جمال/ }));
    await waitFor(() => expect(mocks.listPayrollMonths).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 1, page: 1 }),
    ));
  });

  test('expands a payroll row into the full component breakdown', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'التفاصيل');
    expect(desktop().getByText('الراتب الأساسي بعد الاستحقاق')).toBeDefined();
    expect(desktop().getByText(/150\.00/)).toBeDefined();
    expect(desktop().getByText('العمولات')).toBeDefined();
    expect(desktop().getByText(/350\.00/)).toBeDefined();
    expect(desktop().getByText('خصومات عمولات سابقة')).toBeDefined();
    expect(desktop().getByText(/40\.00/)).toBeDefined();
    expect(desktop().getByText(/500\.00/)).toBeDefined();
    expect(desktop().getByText('الترحيل السالب السابق')).toBeDefined();
  });

  test('shows hours and separate day-off counts alongside the existing financial details', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'التفاصيل');
    const valueOf = (label: string) => desktop().getByText(label).parentElement?.querySelector('dd')?.textContent;
    expect(valueOf('ساعات الشهر المطلوبة')).toBe('208:00');
    expect(valueOf('الساعات المطلوبة حتى تاريخ التقرير')).toBe('80:00');
    expect(valueOf('ساعات الحضور الفعلية')).toBe('75:00');
    expect(valueOf('عجز ساعات الحضور الفعلي')).toBe('5:00');
    expect(valueOf('زيادة ساعات الحضور الفعلية')).toBe('0:00');
    expect(valueOf('أيام الغياب بإذن')).toBe('1');
    expect(valueOf('أيام الغياب بدون إذن')).toBe('2');
    expect(valueOf('أيام الإجازة الأسبوعية')).toBe('4');
    expect(valueOf('الحضور حتى تاريخ')).toBe('2026-06-10');
    expect(desktop().getByText(/مؤقت.*الانصراف/)).toBeDefined();
    expect(desktop().getByText('خصومات الحضور')).toBeDefined();
  });

  test('breaks the attendance deduction into absent days and short hours above their total', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'التفاصيل');
    const valueOf = (label: string) => desktop().getByText(label).parentElement?.querySelector('dd')?.textContent;
    expect(valueOf('ساعات الوقت الإضافي')).toBe('1:00');
    expect(valueOf('قيمة الوقت الإضافي')).toMatch(/150\.00/);
    expect(valueOf('ساعات أيام الغياب')).toBe('16:00');
    expect(valueOf('قيمة أيام الغياب')).toMatch(/35\.00/);
    expect(valueOf('ساعات العجز')).toBe('0:20');
    expect(valueOf('قيمة ساعات العجز')).toMatch(/15\.00/);
    expect(valueOf('خصومات الحضور')).toMatch(/50\.00/);

    const labels = desktop().getAllByRole('term').map((term) => term.textContent);
    const total = labels.indexOf('خصومات الحضور');
    expect(labels.slice(total - 4, total + 1)).toEqual([
      'ساعات أيام الغياب', 'قيمة أيام الغياب', 'ساعات العجز', 'قيمة ساعات العجز', 'خصومات الحضور',
    ]);
    expect(labels.indexOf('قيمة الوقت الإضافي')).toBe(labels.indexOf('ساعات الوقت الإضافي') + 1);
    // The old overtime and shortage rows are replaced, not repeated.
    expect(desktop().queryByText('مبلغ الوقت الإضافي')).toBeNull();
    expect(desktop().queryByText('دقائق الوقت الإضافي')).toBeNull();
    expect(desktop().queryByText('دقائق العجز')).toBeNull();
  });

  test('labels reconstructed older attendance summaries', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([
      { ...finalized, attendanceSummary: { ...payroll.attendanceSummary, provisional: false, reconstructed: true } },
    ]));
    renderView();
    await screen.findByText('منى علي');
    chooseAction('منى علي', 'التفاصيل');
    expect(desktop().getByText(/أعيد تكوين.*الحضور/)).toBeDefined();
  });

  test('keeps financial details available when an older attendance summary is unavailable', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([{ ...finalized, attendanceSummary: null }]));
    renderView();
    await screen.findByText('منى علي');
    chooseAction('منى علي', 'التفاصيل');
    expect(desktop().getByText(/ملخص ساعات الحضور والإجازات غير متاح/)).toBeDefined();
    expect(desktop().queryByText('ساعات الحضور الفعلية')).toBeNull();
    expect(desktop().getByText('خصومات الحضور')).toBeDefined();
  });

  test('expands only the clicked open row when previews share id 0', async () => {
    // The API returns open previews with id 0; row identity must come from employeeId.
    const first = { ...payroll, id: 0, employeeId: 1, employeeName: 'أحمد جمال' };
    const second = { ...payroll, id: 0, employeeId: 2, employeeCode: 1002, employeeName: 'منى علي' };
    mocks.listPayrollMonths.mockResolvedValue(pageOf([first, second]));
    renderView();
    await screen.findByText('منى علي');
    chooseAction('أحمد جمال', 'التفاصيل');
    expect(desktop().getAllByText('الراتب الأساسي')).toHaveLength(1);
  });

  test('finalizes the clicked open row when previews share id 0', async () => {
    mocks.finalizePayroll.mockResolvedValue({ ...payroll, status: 'finalized' });
    const first = { ...payroll, id: 0, employeeId: 1, employeeName: 'أحمد جمال' };
    const second = { ...payroll, id: 0, employeeId: 2, employeeCode: 1002, employeeName: 'منى علي' };
    mocks.listPayrollMonths.mockResolvedValue(pageOf([first, second]));
    renderView();
    await screen.findByText('منى علي');
    chooseAction('منى علي', 'اعتماد');
    expect(await screen.findByRole('dialog', { name: 'اعتماد راتب منى علي' })).toBeDefined();
  });

  test('finalizes an open employee-month from a dialog instead of inline', async () => {
    mocks.finalizePayroll.mockResolvedValue({ ...payroll, status: 'finalized' });
    renderView();
    await screen.findByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('أحمد جمال', 'اعتماد');
    const dialog = await screen.findByRole('dialog', { name: /اعتماد راتب/ });
    expect(mocks.finalizePayroll).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الاعتماد' }));
    await waitFor(() => expect(mocks.finalizePayroll).toHaveBeenCalledWith(1, '2026-06'));
  });

  test('finalizes a whole branch month from a dialog instead of inline', async () => {
    mocks.finalizeBranchPayroll.mockResolvedValue([]);
    renderView();
    await screen.findByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    await pickMonth('2026-06');
    await pickBranch('فرع القاهرة');
    fireEvent.click(await screen.findByRole('button', { name: /^اعتماد رواتب/ }));
    const dialog = await screen.findByRole('dialog', { name: 'اعتماد رواتب الفرع' });
    expect(mocks.finalizeBranchPayroll).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد اعتماد الفرع' }));
    await waitFor(() => expect(mocks.finalizeBranchPayroll).toHaveBeenCalledWith(3, '2026-06'));
  });

  test('a finalized row offers no finalize action', async () => {
    renderView();
    await screen.findByText('منى علي');
    // The row menu only holds the actions this record still allows.
    fireEvent.click(within(rowOf('منى علي')).getByRole('button', { name: 'إجراءات راتب منى علي' }));
    expect(screen.queryByRole('menuitem', { name: 'اعتماد' })).toBeNull();
  });

  test('finalizes a whole branch month once a branch is selected', async () => {
    mocks.finalizeBranchPayroll.mockResolvedValue([]);
    renderView();
    await screen.findByText('أحمد جمال');
    expect(screen.queryByRole('button', { name: 'اعتماد رواتب الفرع' })).toBeNull();
    await pickMonth('2026-06');
    await pickBranch('فرع القاهرة');
    fireEvent.click(await screen.findByRole('button', { name: /^اعتماد رواتب/ }));
    expect(mocks.finalizeBranchPayroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد اعتماد الفرع' }));
    await waitFor(() => expect(mocks.finalizeBranchPayroll).toHaveBeenCalledWith(3, '2026-06'));
  });

  test('names the branch and month it is about to finalize', async () => {
    mocks.listBranches.mockResolvedValue(pageOf([
      { id: 3, name: 'فرع القاهرة' },
      { id: 4, name: 'فرع الجيزة' },
    ]));
    renderView();
    await screen.findByText('أحمد جمال');
    await pickMonth('2026-06');
    await pickBranch('فرع الجيزة');
    fireEvent.click(await screen.findByRole('button', { name: /^اعتماد رواتب/ }));

    const prompt = screen.getByText(/اعتماد نهائي لرواتب/);
    expect(prompt.textContent).toContain('فرع الجيزة');
    expect(prompt.textContent).toContain('2026-06');
  });

  test('drops a pending branch confirmation when the branch or month changes', async () => {
    mocks.listBranches.mockResolvedValue(pageOf([
      { id: 3, name: 'فرع القاهرة' },
      { id: 4, name: 'فرع الجيزة' },
    ]));
    renderView();
    await screen.findByText('أحمد جمال');
    await pickBranch('فرع القاهرة');
    fireEvent.click(await screen.findByRole('button', { name: /^اعتماد رواتب/ }));
    expect(screen.getByRole('button', { name: 'تأكيد اعتماد الفرع' })).toBeDefined();

    await pickBranch('فرع الجيزة');

    expect(screen.queryByRole('button', { name: 'تأكيد اعتماد الفرع' })).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /^اعتماد رواتب/ }));
    expect(screen.getByRole('button', { name: 'تأكيد اعتماد الفرع' })).toBeDefined();
    await pickMonth('2026-05');

    expect(screen.queryByRole('button', { name: 'تأكيد اعتماد الفرع' })).toBeNull();
    expect(mocks.finalizeBranchPayroll).not.toHaveBeenCalled();
  });

  test('surfaces the Arabic error when attendance facts are unavailable', async () => {
    mocks.listPayrollMonths.mockRejectedValue(new ApiError(503, {
      code: 'PAYROLL_ATTENDANCE_UNAVAILABLE',
      message: 'تعذر التحقق من بيانات الحضور للراتب',
    }));
    renderView();
    expect(await screen.findByText('تعذر التحقق من بيانات الحضور للراتب')).toBeDefined();
    expect(screen.getByRole('button', { name: 'إعادة المحاولة' })).toBeDefined();
  });

  test('surfaces the Arabic error when finalization is rejected', async () => {
    mocks.finalizePayroll.mockRejectedValue(new ApiError(409, {
      code: 'PAYROLL_CHRONOLOGY_CONFLICT',
      message: 'يجب اعتماد الشهور الأقدم أولًا',
    }));
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'اعتماد');
    const dialog = await screen.findByRole('dialog', { name: /اعتماد راتب/ });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الاعتماد' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'يجب اعتماد الشهور الأقدم أولًا',
    );
  });

  test('opens a detailed finalization failure popup with all blockers and can reopen it after closing', async () => {
    mocks.finalizePayroll.mockRejectedValue(new ApiError(409, {
      code: 'PAYROLL_BLOCKED', message: 'تعذر اعتماد الراتب لوجود عوائق', requestId: 'payroll-request-24',
      details: { blockers: ['OPEN_SESSION', 'DENIED_ATTEMPT', 'PAYROLL_CHRONOLOGY_CONFLICT'], issues: [
        { code: 'OPEN_SESSION', sessionId: 871, attendanceDate: '2026-06-30', checkInAt: '2026-06-30T06:00:00.000Z' },
        { code: 'DENIED_ATTEMPT', attemptId: 1034, attendanceDate: '2026-06-25', occurredAt: '2026-06-25T09:55:08.000Z', eventType: 'check_in', failureReason: 'FACE_MISMATCH', dailyStatus: 'absence' },
        { code: 'PAYROLL_CHRONOLOGY_CONFLICT', months: ['2026-04', '2026-05'] },
      ] },
    }));
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'اعتماد');
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاعتماد' }));
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد راتب أحمد جمال' });
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'إغلاق' }));
    for (const detail of ['2026-06', '2026-06-30', '871', '1034', '2026-06-25', '2026-04', '2026-05']) {
      expect(dialog.textContent).toContain(detail);
    }
    expect(within(dialog).getByText('الصورة لا تطابق صورة الموظف')).toBeDefined();
    expect(dialog.textContent).toContain('غياب');
    expect(within(dialog).getByRole('link', { name: 'فتح الحضور والغياب' }).getAttribute('href')).toBe('/attendance');
    fireEvent.click(within(dialog).getByRole('button', { name: 'إغلاق' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain('جلسة حضور مفتوحة');
    fireEvent.click(screen.getByRole('button', { name: 'عرض أسباب التعذر' }));
    expect(screen.getByRole('dialog', { name: 'تعذر اعتماد راتب أحمد جمال' })).toBeDefined();
  });

  test.each([
    [0, 'NETWORK_ERROR', 'تعذر الاتصال بالخادم'],
    [401, 'UNAUTHORIZED', 'تسجيل الدخول'],
    [403, 'FORBIDDEN', 'صلاحية'],
    [403, 'INVALID_ORIGIN', 'عنوان الموقع'],
    [404, 'NOT_FOUND', 'مسار خدمة اعتماد الرواتب'],
    [413, 'PAYLOAD_TOO_LARGE', 'حجم طلب الاعتماد'],
    [500, 'INTERNAL_ERROR', 'الخادم'],
  ])('explains operational finalization failures (%s) without claiming payroll was unchanged', async (status, code, text) => {
    mocks.finalizePayroll.mockRejectedValue(new ApiError(status, { code, message: 'تعذر تنفيذ العملية' }));
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'اعتماد');
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاعتماد' }));
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد راتب أحمد جمال' });
    expect(dialog.textContent).toContain(text);
    expect(dialog.textContent).not.toContain('لم يتم اعتماد');
  });

  test('identifies branch employees and opens the oldest missing month from its failure popup', async () => {
    mocks.finalizeBranchPayroll.mockRejectedValue(new ApiError(409, {
      code: 'PAYROLL_BLOCKED', message: 'تعذر الاعتماد', details: { issues: [
        { code: 'PAYROLL_CHRONOLOGY_CONFLICT', employeeId: 1, employeeCode: 1001, employeeName: 'أحمد جمال', months: ['2026-04', '2026-05'] },
        { code: 'DENIED_ATTEMPT', employeeId: 2, employeeCode: 1002, employeeName: 'منى علي', attendanceDate: '2026-06-25', attemptId: 1035, failureReason: 'FACE_SPOOF_DETECTED' },
      ] },
    }));
    renderView();
    await screen.findByText('أحمد جمال');
    await pickMonth('2026-06');
    await pickBranch('فرع القاهرة');
    fireEvent.click(screen.getByRole('button', { name: /^اعتماد رواتب/ }));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد اعتماد الفرع' }));
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد رواتب فرع القاهرة' });
    expect(dialog.textContent).toContain('أحمد جمال');
    expect(dialog.textContent).toContain('1002');
    expect(dialog.textContent).toContain('تم اكتشاف محاولة تزييف');
    fireEvent.click(within(dialog).getByRole('button', { name: 'فتح شهر 2026-04' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(mocks.listPayrollMonths).toHaveBeenLastCalledWith(
      expect.objectContaining({ month: '2026-04', search: '1001', page: 1 }),
    ));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('shows known legacy blockers and handles unexpected or malformed details without crashing', async () => {
    mocks.finalizePayroll.mockRejectedValue(new ApiError(409, {
      code: 'PAYROLL_BLOCKED', message: 'تعذر الاعتماد',
      details: { issues: [{ code: 42 }, null], blockers: ['24:OPEN_SESSION', 'NEW_SERVER_BLOCKER'] },
    }));
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'اعتماد');
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاعتماد' }));
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد راتب أحمد جمال' });
    expect(dialog.textContent).toContain('جلسة حضور مفتوحة');
    expect(dialog.textContent).toContain('24');
    expect(dialog.textContent).toContain('سبب إضافي لتعذر الاعتماد');
  });

  test('retains a legacy reason when only part of the detailed evidence is valid', async () => {
    mocks.finalizePayroll.mockRejectedValue(new ApiError(409, {
      code: 'PAYROLL_BLOCKED', message: 'تعذر الاعتماد', details: {
        issues: [{ code: 'OPEN_SESSION', sessionId: 871 }, { code: null }],
        blockers: ['OPEN_SESSION', 'DENIED_ATTEMPT', 'constructor'],
      },
    }));
    renderView();
    await screen.findByText('أحمد جمال');
    chooseAction('أحمد جمال', 'اعتماد');
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الاعتماد' }));
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد راتب أحمد جمال' });
    expect(within(dialog).getAllByRole('heading', { name: 'جلسة حضور مفتوحة' })).toHaveLength(1);
    expect(within(dialog).getByRole('heading', { name: 'محاولة حضور أو انصراف تحتاج مراجعة' })).toBeDefined();
    expect(within(dialog).getByRole('heading', { name: 'سبب إضافي لتعذر الاعتماد' })).toBeDefined();
  });

  test('shows an empty state when the month has no payrolls', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا توجد رواتب لهذا الشهر')).toBeDefined();
  });
  test('picks the month from the calendar instead of a raw month input', async () => {
    renderView();
    await screen.findByText('أحمد جمال');

    // A payroll month is always one month, so there is no free-text entry.
    expect(screen.queryByLabelText('شهر الاستحقاق', { selector: 'input' })).toBeNull();

    await pickMonth('2026-05');

    await waitFor(() => {
      const params = mocks.listPayrollMonths.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ month: '2026-05' });
    });
  });

  test('keeps the chosen month when the filter menu is reopened', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    await pickMonth('2026-05');
    await waitFor(() => {
      const params = mocks.listPayrollMonths.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ month: '2026-05' });
    });

    // A required month has no "all months" choice, so it always survives reopening.
    const dialog = openFilters();
    fireEvent.click(within(dialog).getByRole('button', { name: /شهر الاستحقاق/ }));
    expect(within(dialog).queryByRole('menuitemradio', { name: 'كل الشهور' })).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });

    // A fresh search proves the retained month is used by a new request.
    mocks.listPayrollMonths.mockClear();
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الرواتب' }), { target: { value: 'أحمد' } });
    await waitFor(() => {
      expect(mocks.listPayrollMonths).toHaveBeenCalledWith(
        expect.objectContaining({ month: '2026-05', search: 'أحمد', page: 1 }),
      );
    });
  });

  test('paginates the payroll list with the next button', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([payroll], { total: 30, totalPages: 2 }));
    renderView();
    await screen.findByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listPayrollMonths.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });

  test('prints one employee sheet from that row and keeps the button off it', async () => {
    const printedSheets: (Element | null)[] = [];
    const sheetParents: (Element | null)[] = [];
    const print = vi.fn(() => {
      const sheet = document.querySelector('.print-statement');
      sheetParents.push(sheet?.parentElement ?? null);
      printedSheets.push(sheet ? sheet.cloneNode(true) as Element : null);
    });
    vi.stubGlobal('print', print);
    renderView();
    await screen.findByText('أحمد جمال');

    // Printing is per employee, so the action lives on the row menu, not on the card.
    const row = rowOf('أحمد جمال');
    const button = within(row).getByRole('button', { name: 'إجراءات راتب أحمد جمال' });
    expect(within(rowOf('منى علي')).queryByRole('button', { name: 'إجراءات راتب منى علي' })).not.toBeNull();

    // Nothing is armed for printing before a row asks for it.
    expect(document.querySelector('.print-statement')).toBeNull();

    fireEvent.click(button);
    fireEvent.click(screen.getByRole('menuitem', { name: 'طباعة' }));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    // The sheet carries this employee's full breakdown, and nobody else's.
    const sheet = printedSheets[0];
    expect(sheet).not.toBeNull();
    expect(sheet!.textContent).toContain('أحمد جمال');
    expect(sheet!.textContent).toContain('الراتب الأساسي');
    expect(sheet!.textContent).toContain('صافي الراتب');
    expect(sheet!.textContent).not.toContain('منى علي');
    // Mounted straight on <body>, so print can drop the rest of the app instead of
    // leaving its hidden height behind as extra blank pages.
    expect(sheetParents[0]).toBe(document.body);

    // It prints as a ruled table, not a loose list of label/value pairs.
    const table = sheet!.querySelector('table');
    expect(table).not.toBeNull();
    const rows = table!.querySelectorAll('tbody tr');
    expect(rows.length).toBe(29);
    expect(sheet!.textContent).toContain('ساعات الحضور الفعلية');
    expect(sheet!.textContent).toContain('75:00');
    expect(sheet!.textContent).toContain('أيام الغياب بدون إذن');
    expect(sheet!.textContent).toContain('2026-06-10');
    expect(table!.querySelector('th')?.textContent).toBe('البيان');
    expect(table!.querySelectorAll('th')[1]?.textContent).toBe('المبلغ');

    // The paper sheet carries a blank ruled line for each person who signs it by hand.
    const signatures = sheet!.querySelectorAll('[data-signature]');
    expect(Array.from(signatures, (slot) => slot.textContent)).toEqual([
      'توقيع الموظف',
      'توقيع المحاسب',
      'توقيع المدير',
    ]);
    for (const slot of Array.from(signatures)) {
      expect(slot.querySelector('[data-signature-line]')).not.toBeNull();
    }
  });

  test('keeps the signature lines off the screen', async () => {
    renderView();
    await screen.findByText('أحمد جمال');
    expect(screen.queryByText('توقيع الموظف')).toBeNull();
    chooseAction('أحمد جمال', 'التفاصيل');
    expect(screen.queryByText('توقيع الموظف')).toBeNull();
  });

  test('prints the other employee when that row is the one asked for', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderView();
    await screen.findByText('منى علي');

    chooseAction('منى علي', 'طباعة');

    const sheet = document.querySelector('.print-statement');
    expect(sheet!.textContent).toContain('منى علي');
    expect(sheet!.textContent).not.toContain('أحمد جمال');
    await waitFor(() => expect(print).toHaveBeenCalled());
  });

  test('prints the same employee again when their row is asked twice', async () => {
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderView();
    await screen.findByText('أحمد جمال');

    chooseAction('أحمد جمال', 'طباعة');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));

    // The first print must not leave the selection armed, or asking again changes
    // nothing and the employee silently gets no second sheet.
    chooseAction('أحمد جمال', 'طباعة');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(2));
  });

  test('prints the sheet as it stands at the moment print runs', async () => {
    // Captured inside the mock: checking the DOM afterwards would pass even if print
    // fired before React had rendered the sheet.
    const printed: (string | null)[] = [];
    vi.stubGlobal('print', vi.fn(() => {
      printed.push(document.querySelector('.print-statement')?.textContent ?? null);
    }));
    renderView();
    await screen.findByText('أحمد جمال');

    chooseAction('منى علي', 'طباعة');

    await waitFor(() => expect(printed).toHaveLength(1));
    // The sheet already carries this employee when the dialog opens, so it cannot
    // come out blank and it cannot be another employee's figures.
    expect(printed[0]).toContain('منى علي');
    expect(printed[0]).not.toContain('أحمد جمال');
  });

  test('stops printing once the armed employee is no longer on the page', async () => {
    // Page 2 must genuinely hold a different employee, or the armed one is still
    // on screen and the test would prove nothing about the stale selection.
    const other = { ...payroll, id: 77, employeeId: 2, employeeName: 'منى علي' };
    mocks.listPayrollMonths.mockImplementation(({ page }: { page?: number } = {}) =>
      Promise.resolve(page === 1
        ? pageOf([{ ...payroll, state: 'ready' as const }], { page: 1, total: 30, totalPages: 2 })
        : pageOf([{ ...other, state: 'ready' as const }], { page: 2, total: 30, totalPages: 2 })),
    );
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'طباعة');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));

    // Page away, so the armed employee is gone. Nothing may print without a new click.
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await screen.findAllByText('منى علي');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(print).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.print-statement')).toBeNull();
  });

  test('does not print a stale selection when an employee returns to the page', async () => {
    const other = { ...payroll, id: 77, employeeId: 2, employeeName: 'منى علي' };
    mocks.listPayrollMonths.mockImplementation(({ page }: { page?: number } = {}) =>
      Promise.resolve(page === 1
        ? pageOf([{ ...payroll, state: 'ready' as const }], { page: 1, total: 30, totalPages: 2 })
        : pageOf([{ ...other, state: 'ready' as const }], { page: 2, total: 30, totalPages: 2 })),
    );
    const print = vi.fn();
    vi.stubGlobal('print', print);
    renderView();
    await screen.findAllByText('أحمد جمال');

    // One deliberate print for the row that was asked for.
    chooseAction('أحمد جمال', 'طباعة');
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));

    // Navigating away and back must not print again on its own.
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await screen.findAllByText('منى علي');
    fireEvent.click(screen.getByRole('button', { name: 'السابق' }));
    await screen.findAllByText('أحمد جمال');
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(print).toHaveBeenCalledTimes(1);
    expect(document.querySelector('.print-statement')).toBeNull();
  });

  test('offers no print on a row still waiting on attendance', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([blocked]));
    renderView();
    await screen.findByText('سارة محمد');
    expect(within(rowOf('سارة محمد')).queryByRole('button', { name: 'إجراءات راتب سارة محمد' })).not.toBeNull();
    fireEvent.click(within(rowOf('سارة محمد')).getByRole('button', { name: 'إجراءات راتب سارة محمد' }));
    expect(screen.queryByRole('menuitem', { name: 'طباعة' })).toBeNull();
  });

  test('explains financial blockers from the list without sending the admin to attendance', async () => {
    mocks.listPayrollMonths.mockResolvedValue(pageOf([{
      ...blocked, blockers: ['PAYROLL_AMOUNT_OUT_OF_RANGE'], missingAttendanceDates: [],
      issues: [{ code: 'PAYROLL_AMOUNT_OUT_OF_RANGE', field: 'bonusAmount', amount: '1009999999998.99', limit: '999999999999.99' }],
    }]));
    renderView();
    await screen.findByText('سارة محمد');
    chooseAction('سارة محمد', 'عرض أسباب التعذر');
    const dialog = await screen.findByRole('dialog', { name: 'تعذر اعتماد راتب سارة محمد' });
    expect(dialog.textContent).toContain('المكافآت');
    expect(dialog.textContent).toContain('1009999999998.99');
    expect(dialog.textContent).toContain('999999999999.99');
    expect(within(dialog).queryByRole('link', { name: 'فتح الحضور والغياب' })).toBeNull();
    expect(mocks.finalizePayroll).not.toHaveBeenCalled();
  });
});
