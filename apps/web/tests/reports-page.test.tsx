import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  viewReport: vi.fn(),
  createReportExport: vi.fn(),
  downloadReportExcel: vi.fn(),
  listReportExports: vi.fn(),
  retryReportExport: vi.fn(),
  deleteReportExportFile: vi.fn(),
  downloadReportExport: vi.fn(),
  listBranches: vi.fn(),
}));

vi.mock('../src/features/reports/api/reports-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  viewReport: mocks.viewReport,
  createReportExport: mocks.createReportExport,
  downloadReportExcel: mocks.downloadReportExcel,
  listReportExports: mocks.listReportExports,
  retryReportExport: mocks.retryReportExport,
  deleteReportExportFile: mocks.deleteReportExportFile,
  downloadReportExport: mocks.downloadReportExport,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

import { ReportsView } from '../src/features/reports/components/reports-view';

const meta = { page: 1, pageSize: 20, total: 2, totalPages: 1 };

const branchesSnapshot = {
  reportType: 'branches',
  title: 'تقرير الفروع',
  generatedAt: '2026-07-19T10:00:00.000Z',
  columns: [
    { key: 'id', label: 'الرقم' },
    { key: 'name', label: 'الاسم' },
    { key: 'hasEverBeenReferenced', label: 'مرتبط بسجلات' },
  ],
  rows: [
    { id: 1, name: 'فرع القاهرة', hasEverBeenReferenced: true },
    { id: 2, name: 'فرع المعادى', hasEverBeenReferenced: false },
  ],
  summary: { totalRecords: 2 },
};

const bonusesSnapshot = {
  reportType: 'bonuses',
  title: 'تقرير المكافآت',
  generatedAt: '2026-07-19T10:00:00.000Z',
  columns: [
    { key: 'id', label: 'الرقم' },
    { key: 'employeeName', label: 'اسم الموظف' },
    { key: 'amount', label: 'المبلغ' },
  ],
  rows: [{ id: 5, employeeName: 'أحمد جمال', amount: '250.00' }],
  summary: { totalRecords: 1, totalAmount: 250 },
};

const completedExport = {
  id: 9,
  reportType: 'branches' as const,
  status: 'completed' as const,
  filters: {},
  selection: { mode: 'all' as const },
  filePath: 'uploads/reports/9.pdf',
  fileSha256: 'abc',
  fileSizeBytes: 2048,
  rowCount: 12,
  attemptCount: 1,
  cycleAttemptCount: 1,
  retryCount: 0,
  failureReason: null,
  queuedAt: '2026-07-19T09:00:00.000Z',
  startedAt: '2026-07-19T09:00:01.000Z',
  completedAt: '2026-07-19T09:00:05.000Z',
  failedAt: null,
  fileDeletedAt: null,
  createdAt: '2026-07-19T09:00:00.000Z',
  updatedAt: '2026-07-19T09:00:05.000Z',
};

const failedExport = {
  ...completedExport,
  id: 10,
  status: 'failed' as const,
  filePath: null,
  fileSha256: null,
  fileSizeBytes: null,
  rowCount: null,
  failureReason: 'PDF_EXPORT_FAILED',
  completedAt: null,
  failedAt: '2026-07-19T09:10:00.000Z',
};

const deletedFileExport = {
  ...completedExport,
  id: 11,
  filePath: null,
  fileDeletedAt: '2026-07-19T11:00:00.000Z',
};

const pageOf = (items: unknown[], extra: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...extra },
});

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ReportsView />
    </QueryClientProvider>,
  );
}

/** The report is chosen from a select now, not from per-type tabs. */
const chooseReport = (label: string) => {
  fireEvent.change(screen.getByLabelText('نوع التقرير'), { target: { value: label } });
};

/** Opens the export log, which is its own tab. */
const openExports = () => {
  fireEvent.click(screen.getByRole('tab', { name: /سجل التصديرات/ }));
};

const exportRow = (id: number) => screen.getByTestId(`export-${id}`);

const chooseExportAction = (id: number, action: string) => {
  fireEvent.click(within(exportRow(id)).getByRole('button', { name: `إجراءات التصدير ${id}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

beforeEach(() => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  window.history.replaceState({}, '', '/reports');
  mocks.viewReport.mockResolvedValue({ snapshot: branchesSnapshot, meta });
  mocks.listReportExports.mockResolvedValue(
    pageOf([completedExport, failedExport, deletedFileExport]),
  );
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() });
  // jsdom cannot navigate; the download anchor click must be inert.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('ReportsView', () => {
  test('renders the branches report by default with dynamic columns, rows, and summary', async () => {
    renderView();
    expect(await screen.findByText('فرع المعادى')).toBeDefined();
    expect(screen.getByText('مرتبط بسجلات')).toBeDefined();
    expect(screen.getAllByText('نعم').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('لا').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('إجمالي السجلات')).toBeDefined();
    expect(mocks.viewReport).toHaveBeenCalledWith('branches', expect.objectContaining({ page: 1 }));
  });

  test('explains each report in one line under the picker', async () => {
    renderView();
    await screen.findByText('فرع المعادى');
    expect(screen.getByText(/كل فرع وموقعه/)).toBeDefined();

    chooseReport('advances');
    expect(await screen.findByText(/كل سلفة: لمن، وقيمتها/)).toBeDefined();
    expect(screen.queryByText(/كل فرع وموقعه/)).toBeNull();
  });

  test('names the recovered and remaining advance totals', async () => {
    mocks.viewReport.mockResolvedValue({
      snapshot: {
        reportType: 'advances', title: 'تقرير السلف', generatedAt: '2026-07-19T10:00:00.000Z',
        columns: [{ key: 'id', label: 'الرقم' }, { key: 'status', label: 'الحالة' }],
        rows: [{ id: 4, employeeId: 7, status: 'جارية' }],
        summary: { totalRecords: 1, totalAmount: '80.00', totalPaid: '40.00', totalRemaining: '40.00' },
      },
      meta: { ...meta, total: 1 },
    });
    renderView();
    chooseReport('advances');
    expect(await screen.findByText('إجمالي المسدد (ج.م)')).toBeDefined();
    expect(screen.getByText('إجمالي المتبقي (ج.م)')).toBeDefined();
  });

  test('choosing another report requests that type', async () => {
    renderView();
    await screen.findByText('فرع المعادى');
    mocks.viewReport.mockResolvedValue({ snapshot: bonusesSnapshot, meta: { ...meta, total: 1 } });
    chooseReport('bonuses');
    await waitFor(() =>
      expect(mocks.viewReport).toHaveBeenLastCalledWith('bonuses', expect.objectContaining({ page: 1 })),
    );
    expect(await screen.findByText('أحمد جمال')).toBeDefined();
  });

  test('sorts the report by any of its columns and starts another report unsorted', async () => {
    renderView();
    await screen.findByText('فرع المعادى');

    fireEvent.click(screen.getByRole('button', { name: 'الاسم' }));
    await waitFor(() => expect(mocks.viewReport).toHaveBeenLastCalledWith(
      'branches', expect.objectContaining({ orderBy: 'name', orderDir: 'asc', page: 1 }),
    ));
    expect(screen.getByRole('button', { name: 'الاسم' }).closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: 'الاسم' }));
    await waitFor(() => expect(mocks.viewReport).toHaveBeenLastCalledWith(
      'branches', expect.objectContaining({ orderBy: 'name', orderDir: 'desc' }),
    ));
    expect(screen.getByRole('button', { name: 'الرقم' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'مرتبط بسجلات' })).toBeDefined();

    mocks.viewReport.mockResolvedValue({ snapshot: bonusesSnapshot, meta: { ...meta, total: 1 } });
    chooseReport('bonuses');
    await waitFor(() => expect(mocks.viewReport).toHaveBeenLastCalledWith(
      'bonuses', expect.not.objectContaining({ orderBy: expect.anything() }),
    ));
  });

  test('sorts the export log by its column headers', async () => {
    renderView();
    openExports();
    await screen.findByTestId('export-9');

    fireEvent.click(screen.getByRole('button', { name: 'وقت الطلب' }));
    await waitFor(() => expect(mocks.listReportExports).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'queued', orderDir: 'desc', page: 1 }),
    ));
    fireEvent.click(screen.getByRole('button', { name: 'السجلات' }));
    await waitFor(() => expect(mocks.listReportExports).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'rows', orderDir: 'desc' }),
    ));
    for (const name of ['التقرير', 'الحالة']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }
  });

  test('updates the totals row for selected employees across pages and resets it with filters', async () => {
    mocks.viewReport.mockImplementation(async (_type: string, params: { page?: number; selectedIds?: number[]; search?: string; branchId?: number; selection?: string }) => {
      const allRows = [
        { id: 41, fullName: 'أحمد', monthlyBaseSalary: '5000.10' },
        { id: 42, fullName: 'سارة', monthlyBaseSalary: '6000.20' },
        { id: 43, fullName: 'منى', monthlyBaseSalary: '7000.30' },
      ];
      const filtered = params.search ? allRows.slice(1, 2) : params.branchId ? allRows.slice(0, 2) : allRows;
      const selected = params.selectedIds ? filtered.filter((row) => params.selectedIds!.includes(row.id)) : filtered;
      const totalCents = selected.reduce((sum, row) => sum + Math.round(Number(row.monthlyBaseSalary) * 100), 0);
      return {
        snapshot: {
          ...branchesSnapshot, reportType: 'employees',
          columns: [{ key: 'id', label: 'الرقم' }, { key: 'fullName', label: 'الاسم' }, { key: 'monthlyBaseSalary', label: 'الراتب الأساسي' }],
          rows: selected.slice(((params.page ?? 1) - 1) * 2, (params.page ?? 1) * 2),
          totals: { monthlyBaseSalary: (totalCents / 100).toFixed(2) },
          summary: { totalRecords: selected.length },
        },
        meta: { page: params.page ?? 1, pageSize: 2, total: selected.length, totalPages: Math.ceil(selected.length / 2) },
      };
    });
    renderView();
    chooseReport('employees');
    const totalsRow = () => screen.getByRole('row', { name: /الإجمالي/ });
    await waitFor(() => expect(totalsRow().textContent).toContain('18000.60'));
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 41' }));
    await waitFor(() => expect(totalsRow().textContent).toContain('5000.10'));
    // Selection totals must not remove the other employees from the table.
    expect(screen.getByText('سارة')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'تحديد الصف 43' }));
    await waitFor(() => expect(totalsRow().textContent).toContain('12000.40'));

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فرع القاهرة' }));
    await waitFor(() => expect(totalsRow().textContent).toContain('11000.30'));

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في التقرير' }), {
      target: { value: 'سارة' },
    });
    await waitFor(() => expect(totalsRow().textContent).toContain('6000.20'), { timeout: 2000 });

    mocks.createReportExport.mockResolvedValue({ ...completedExport, status: 'queued' });
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 42' }));
    await waitFor(() => expect(totalsRow().textContent).toContain('6000.20'));
    fireEvent.click(screen.getByRole('button', { name: /PDF المحدد \(1\)/ }));
    await waitFor(() => expect(mocks.createReportExport).toHaveBeenCalledWith({
      reportType: 'employees', filters: { branchId: 3, search: 'سارة' }, selection: { mode: 'selected', ids: [42] },
    }));
    await waitFor(() => expect(mocks.createReportExport).toHaveBeenCalledTimes(1));
    expect((screen.getByRole('checkbox', { name: 'تحديد الصف 42' }) as HTMLInputElement).checked).toBe(true);
  });

  test('shows zero totals with an empty filtered report', async () => {
    mocks.viewReport.mockResolvedValue({
      snapshot: { ...bonusesSnapshot, rows: [], summary: { totalRecords: 0 }, totals: { amount: '0.00' } },
      meta: { ...meta, total: 0 },
    });
    renderView();
    chooseReport('bonuses');
    expect(await screen.findByText('لا توجد سجلات في هذا التقرير')).toBeDefined();
  });

  test('does not show the all-results total when selected totals fail and can retry', async () => {
    const snapshot = { ...branchesSnapshot, totals: { amount: '999.00' } };
    mocks.viewReport.mockImplementation(async (_type, params) => {
      if (params.selection === 'selected') throw new Error('Unavailable');
      return { snapshot, meta };
    });
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 1' }));
    await screen.findByText('تعذر حساب الإجمالي.');
    // With the selection total unavailable, the strip must not claim a figure.
    expect(screen.queryByText('إجمالي السجلات')).toBeNull();
    mocks.viewReport.mockResolvedValue({ snapshot: { ...snapshot, summary: { totalRecords: 1 } }, meta });
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    await waitFor(() => expect(screen.queryByText('تعذر حساب الإجمالي.')).toBeNull());
  });

  test('downloads Excel with applied filters and selected rows', async () => {
    mocks.downloadReportExcel.mockResolvedValue(new Blob(['xlsx']));
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click');
    renderView();
    await screen.findByText('فرع المعادى');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فرع القاهرة' }));
    await waitFor(() => expect(mocks.viewReport).toHaveBeenLastCalledWith(
      'branches', expect.objectContaining({ branchId: 3 }),
    ));

    fireEvent.click(await screen.findByRole('checkbox', { name: 'تحديد الصف 1' }));
    fireEvent.click(screen.getByRole('button', { name: /Excel المحدد \(1\)/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(mocks.downloadReportExcel).toHaveBeenCalledWith({
      reportType: 'branches', filters: { branchId: 3 }, selection: { mode: 'selected', ids: [1] },
    });
    expect((click.mock.instances.at(-1) as unknown as HTMLAnchorElement).download).toBe('branches-report.xlsx');
    expect(mocks.createReportExport).not.toHaveBeenCalled();
  });

  test('downloads all matching records as Excel without a row selection', async () => {
    mocks.downloadReportExcel.mockResolvedValue(new Blob(['xlsx']));
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('button', { name: 'تصدير Excel' }));
    await waitFor(() => expect(mocks.downloadReportExcel).toHaveBeenCalledWith({
      reportType: 'branches', filters: {}, selection: { mode: 'all' },
    }));
  });

  test('shows Excel download errors without triggering a file download', async () => {
    mocks.downloadReportExcel.mockRejectedValue(new ApiError(409, {
      code: 'REPORT_SOURCE_UNAVAILABLE', message: 'مصدر بيانات التقرير غير متاح حاليًا',
    }));
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('button', { name: 'تصدير Excel' }));
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'مصدر بيانات التقرير غير متاح حاليًا');
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  test('passes search, branch, and date-range filters', async () => {
    renderView();
    await screen.findByText('فرع المعادى');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فرع القاهرة' }));
    await waitFor(() => expect(mocks.viewReport).toHaveBeenLastCalledWith(
      'branches', expect.objectContaining({ branchId: 3 }),
    ));

    fireEvent.click(within(dialog).getByRole('button', { name: /^الفترة/ }));
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-07-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-07-19' } });

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في التقرير' }), {
      target: { value: 'القاهرة' },
    });
    await waitFor(() =>
      expect(mocks.viewReport).toHaveBeenLastCalledWith(
        'branches',
        expect.objectContaining({
          search: 'القاهرة',
          branchId: 3,
          dateFrom: '2026-07-01',
          dateTo: '2026-07-19',
          page: 1,
        }),
      ),
      { timeout: 2000 },
    );
  });

  test('the payroll report offers month-range filters instead of date filters', async () => {
    mocks.viewReport.mockResolvedValue({
      snapshot: { ...bonusesSnapshot, reportType: 'payroll', title: 'تقرير الرواتب' },
      meta: { ...meta, total: 1 },
    });
    renderView();
    chooseReport('payroll');
    await screen.findByText('أحمد جمال');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    expect(within(dialog).queryByRole('button', { name: /^الفترة/ })).toBeNull();

    // Month-range reports get two month filters instead of one date range.
    fireEvent.click(within(dialog).getByRole('button', { name: /^من شهر/ }));
    fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value: '2026-05' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^إلى شهر/ }));
    fireEvent.change(within(dialog).getByLabelText('شهر محدد'), { target: { value: '2026-06' } });
    await waitFor(() =>
      expect(mocks.viewReport).toHaveBeenLastCalledWith(
        'payroll',
        expect.objectContaining({ monthFrom: '2026-05', monthTo: '2026-06', page: 1 }),
      ),
    );
  });

  test('exports all filtered records as a queued PDF job', async () => {
    mocks.createReportExport.mockResolvedValue({ ...completedExport, status: 'queued' });
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('button', { name: 'تصدير PDF' }));
    await waitFor(() =>
      expect(mocks.createReportExport).toHaveBeenCalledWith({
        reportType: 'branches',
        filters: {},
        selection: { mode: 'all' },
      }),
    );
  });

  test('exports only the checked rows when a selection exists', async () => {
    mocks.createReportExport.mockResolvedValue({ ...completedExport, status: 'queued' });
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 1' }));
    fireEvent.click(screen.getByRole('button', { name: /PDF المحدد \(1\)/ }));
    await waitFor(() =>
      expect(mocks.createReportExport).toHaveBeenCalledWith({
        reportType: 'branches',
        filters: {},
        selection: { mode: 'selected', ids: [1] },
      }),
    );
  });

  test('exports Attendance-dependent payroll rows by employee id even for an open preview', async () => {
    mocks.createReportExport.mockResolvedValue({ ...completedExport, status: 'queued' });
    mocks.viewReport.mockImplementation(async (reportType: string) => reportType === 'payroll'
      ? {
          snapshot: {
            reportType: 'payroll', title: 'تقرير الرواتب', generatedAt: '2026-07-19T10:00:00.000Z',
            columns: [
              { key: 'employeeId', label: 'رقم الموظف' },
              { key: 'employeeName', label: 'اسم الموظف' },
              { key: 'status', label: 'الحالة' },
            ],
            rows: [{ id: null, employeeId: 77, employeeName: 'موظف راتب مفتوح', status: 'open' }],
            summary: { totalRecords: 1 },
          },
          meta: { ...meta, total: 1 },
        }
      : { snapshot: branchesSnapshot, meta });
    renderView();
    chooseReport('payroll');
    await screen.findByText('موظف راتب مفتوح');
    expect(screen.getByText('مفتوح')).toBeDefined();
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 77' }));
    fireEvent.click(screen.getByRole('button', { name: /PDF المحدد \(1\)/ }));

    await waitFor(() => expect(mocks.createReportExport).toHaveBeenCalledWith({
      reportType: 'payroll',
      filters: {},
      selection: { mode: 'selected', ids: [77] },
    }));
  });

  test('exports selected employee report rows by their row id', async () => {
    mocks.createReportExport.mockResolvedValue({ ...completedExport, status: 'queued' });
    mocks.viewReport.mockImplementation(async (reportType: string) => reportType === 'employees'
      ? {
          snapshot: {
            reportType: 'employees', title: 'تقرير الموظفين', generatedAt: '2026-07-19T10:00:00.000Z',
            columns: [
              { key: 'id', label: 'الرقم' },
              { key: 'fullName', label: 'الاسم' },
            ],
            rows: [{ id: 41, fullName: 'موظف التقرير' }],
            summary: { totalRecords: 1 },
          },
          meta: { ...meta, total: 1 },
        }
      : { snapshot: branchesSnapshot, meta });
    renderView();
    chooseReport('employees');
    await screen.findByText('موظف التقرير');
    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 41' }));
    fireEvent.click(screen.getByRole('button', { name: /PDF المحدد \(1\)/ }));

    await waitFor(() => expect(mocks.createReportExport).toHaveBeenCalledWith({
      reportType: 'employees',
      filters: {},
      selection: { mode: 'selected', ids: [41] },
    }));
  });

  test('renders multiple Attendance rows for one employee without duplicate React keys', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mocks.viewReport.mockImplementation(async (reportType: string) => reportType === 'attendance'
      ? {
          snapshot: {
            reportType: 'attendance', title: 'تقرير الحضور والغياب', generatedAt: '2026-07-19T10:00:00.000Z',
            columns: [
              { key: 'employeeName', label: 'اسم الموظف' },
              { key: 'attendanceDate', label: 'التاريخ' },
            ],
            rows: [
              { recordType: 'attendance', id: 1, employeeId: 77, employeeName: 'موظف متكرر', attendanceDate: '2026-07-18' },
              { recordType: 'daily_record', id: 1, employeeId: 77, employeeName: 'موظف متكرر', attendanceDate: '2026-07-19' },
            ],
            summary: { totalRecords: 2 },
          },
          meta,
        }
      : { snapshot: branchesSnapshot, meta });
    renderView();
    chooseReport('attendance');
    await screen.findByText('2026-07-19');

    expect(screen.getAllByRole('checkbox', { name: 'تحديد الصف 77' })).toHaveLength(2);
    expect(consoleError.mock.calls.flat().join(' ')).not.toContain('same key');
  });

  test('surfaces the Arabic error when a report source is unavailable', async () => {
    mocks.viewReport.mockRejectedValue(new ApiError(409, {
      code: 'REPORT_SOURCE_UNAVAILABLE',
      message: 'مصدر بيانات التقرير غير متاح حاليًا',
    }));
    renderView();
    chooseReport('attendance');
    expect(await screen.findByText('مصدر بيانات التقرير غير متاح حاليًا')).toBeDefined();
  });

  test('lists export history with status labels', async () => {
    renderView();
    await screen.findByText('فرع المعادى');
    openExports();
    expect(await screen.findByTestId('export-9')).toBeDefined();
    expect(within(exportRow(9)).getByText('مكتمل')).toBeDefined();
    expect(within(exportRow(10)).getByText('فشل')).toBeDefined();
    expect(within(exportRow(11)).getByText('تم حذف الملف')).toBeDefined();
  });

  test('downloads a completed export as a PDF file', async () => {
    mocks.downloadReportExport.mockResolvedValue(new Blob(['pdf']));
    renderView();
    await screen.findByText('فرع المعادى');
    openExports();
    await screen.findByTestId('export-9');
    chooseExportAction(9, 'تنزيل PDF');
    await waitFor(() => expect(mocks.downloadReportExport).toHaveBeenCalledWith(9));
  });

  test('a deleted-file export offers no download or delete actions', async () => {
    renderView();
    await screen.findByText('فرع المعادى');
    openExports();
    await screen.findByTestId('export-11');
    expect(within(exportRow(11)).queryByRole('button', { name: /إجراءات التصدير 11/ })).toBeNull();
  });

  test('retries a failed export', async () => {
    mocks.retryReportExport.mockResolvedValue({ ...failedExport, status: 'queued' });
    renderView();
    await screen.findByText('فرع المعادى');
    openExports();
    await screen.findByTestId('export-10');
    chooseExportAction(10, 'إعادة محاولة التصدير');
    await waitFor(() => expect(mocks.retryReportExport).toHaveBeenCalledWith(10));
  });

  test('deletes a stored PDF only after confirming in a dialog', async () => {
    mocks.deleteReportExportFile.mockResolvedValue(deletedFileExport);
    renderView();
    await screen.findByText('فرع المعادى');
    openExports();
    await screen.findByTestId('export-9');
    chooseExportAction(9, 'حذف الملف');
    const dialog = await screen.findByRole('dialog');
    expect(mocks.deleteReportExportFile).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(mocks.deleteReportExportFile).toHaveBeenCalledWith(9));
  });

  test('paginates report rows', async () => {
    mocks.viewReport.mockResolvedValue({
      snapshot: branchesSnapshot,
      meta: { ...meta, total: 40, totalPages: 2 },
    });
    renderView();
    await screen.findByText('فرع المعادى');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.viewReport.mock.calls.at(-1)?.[1] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2 });
    });
  });

  test('shows an empty state when the report has no rows', async () => {
    mocks.viewReport.mockResolvedValue({
      snapshot: { ...branchesSnapshot, rows: [], summary: { totalRecords: 0 } },
      meta: { ...meta, total: 0 },
    });
    renderView();
    expect(await screen.findByText('لا توجد سجلات في هذا التقرير')).toBeDefined();
  });
});
