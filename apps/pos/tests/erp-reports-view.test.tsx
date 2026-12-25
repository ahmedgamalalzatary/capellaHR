import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  view: vi.fn(), create: vi.fn(), listExports: vi.fn(), retry: vi.fn(),
  download: vi.fn(), deleteFile: vi.fn(), excel: vi.fn(),
}));
vi.mock('../src/features/erp-reports/api/erp-reports-api', () => ({
  viewErpReport: mocks.view,
  createErpReportExport: mocks.create,
  listErpReportExports: mocks.listExports,
  retryErpReportExport: mocks.retry,
  downloadErpReportExport: mocks.download,
  downloadErpReportExcel: mocks.excel,
  deleteErpReportExportFile: mocks.deleteFile,
}));
vi.mock('../src/features/auth', () => ({
  useSession: () => ({ data: { actor: { type: 'admin', accountId: 1 } } }),
  useCanEdit: () => true,
}));

import { ErpReportsView } from '../src/features/erp-reports/components/erp-reports-view';
import { api } from '../src/lib/api/client';

const meta = { page: 1, pageSize: 20, total: 21, totalPages: 2 };
const snapshot = {
  reportType: 'erp-sales' as const,
  title: 'تقرير المبيعات',
  generatedAt: '2026-08-09T12:00:00.000Z',
  columns: [
    { key: 'id', label: 'المعرف' },
    { key: 'invoiceNumber', label: 'رقم الفاتورة' },
    { key: 'businessDate', label: 'تاريخ البيع' },
    { key: 'clientName', label: 'العميل' },
    { key: 'clientPhone', label: 'الهاتف' },
    { key: 'authorizedBy', label: 'المصرح' },
    { key: 'saleKind', label: 'النوع' },
    { key: 'employeeName', label: 'الموظف' },
    { key: 'total', label: 'الإجمالي' },
  ],
  rows: [{
    id: 41,
    invoiceNumber: 'INV.2026.08.09.0001',
    businessDate: '2026-09-09 08:03:54.315',
    clientName: 'عميل التقرير',
    clientPhone: '01000000000',
    authorizedBy: 'مدير',
    saleKind: 'بيع',
    total: '230.00',
  }],
  summary: {
    totalRecords: 21, totalSales: '4830.00',
    totalNetCashPayments: '3000.00', totalNetVisaPayments: '1830.00',
    totalMadeServices: 14, totalRefundedServices: 2,
    totalSoldProducts: 9, totalRefundedProducts: 1,
  },
};
const failedExport = {
  id: 9, reportType: 'erp-sales' as const, status: 'failed' as const,
  filters: { branchId: 2 }, selection: { mode: 'all' as const },
  filePath: null, fileSha256: null, fileSizeBytes: null, rowCount: null,
  attemptCount: 3, cycleAttemptCount: 3, retryCount: 0, failureReason: 'PDF_EXPORT_FAILED',
  queuedAt: '2026-08-09T12:00:00.000Z', startedAt: null, completedAt: null,
  failedAt: '2026-08-09T12:01:00.000Z', fileDeletedAt: null,
  createdAt: '2026-08-09T12:00:00.000Z', updatedAt: '2026-08-09T12:01:00.000Z',
};
const completedExport = {
  ...failedExport,
  id: 12,
  status: 'completed' as const,
  filePath: 'erp-reports/report-12.pdf',
  fileSha256: 'a'.repeat(64),
  fileSizeBytes: 1024,
  rowCount: 21,
  attemptCount: 1,
  cycleAttemptCount: 1,
  failureReason: null,
  completedAt: '2026-08-09T12:01:00.000Z',
  failedAt: null,
};

function mount() {
  return render(
    <QueryClientProvider client={new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    })}>
      <ErpReportsView />
    </QueryClientProvider>,
  );
}

/** The report is picked from a grouped select now, not from a row of tabs. */
const chooseReport = (type: string) => {
  fireEvent.change(screen.getByLabelText('نوع التقرير'), { target: { value: type } });
};

const openFilters = (label?: string) => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  const dialog = existing ?? screen.getByRole('dialog', { name: 'تصفية' });
  if (label) fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(label) }));
  return dialog;
};

/** Waits for the branch list before opening a filter that depends on it. */
const branchesReady = async (label = 'الفرع') => {
  await waitFor(() => {
    const dialog = openFilters();
    const row = within(dialog).getByRole('button', { name: new RegExp(`^${label}`) }) as HTMLButtonElement;
    expect(row.disabled).toBe(false);
  });
};

const pickFilter = async (label: string, option: string) => {
  const dialog = openFilters(label);
  // The branch list arrives asynchronously, so the option may not exist yet.
  const item = await within(dialog).findByRole('menuitemradio', { name: option });
  fireEvent.click(item);
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/reports');
  sessionStorage.clear();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-08-09T12:00:00.000Z'));
  // Reports read every branch; the list comes from the shared API client.
  vi.spyOn(api, 'getPage').mockResolvedValue({
    items: [{ id: 2, name: 'الفرع الرئيسي' }, { id: 3, name: 'فرع المعادي' }],
    meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 },
  });
  mocks.view.mockResolvedValue({ snapshot, meta });
  mocks.listExports.mockResolvedValue({ items: [failedExport], meta: { ...meta, total: 1, totalPages: 1 } });
  mocks.create.mockResolvedValue({ ...failedExport, id: 10, status: 'queued' });
  mocks.retry.mockResolvedValue({ ...failedExport, status: 'queued' });
  mocks.download.mockResolvedValue(new Blob(['%PDF'], { type: 'application/pdf' }));
  mocks.deleteFile.mockResolvedValue({ ...failedExport, fileDeletedAt: '2026-08-09T12:02:00.000Z' });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('ErpReportsView', () => {
  it('downloads selected rows as Excel using the applied filters', async () => {
    mocks.excel.mockResolvedValue(new Blob(['xlsx']));
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:excel'), revokeObjectURL: vi.fn() });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount();
    await screen.findByText('عميل التقرير');

    // An explicit period, so the assertion does not depend on today's date.
    const dialog = openFilters('الفترة');
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-08-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-08-09' } });
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ dateFrom: '2026-08-01', dateTo: '2026-08-09' }),
    ));

    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 41' }));
    fireEvent.click(screen.getByRole('button', { name: /Excel المحدد \(1\)/ }));
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(mocks.excel).toHaveBeenCalledWith({
      reportType: 'erp-sales', filters: { dateFrom: '2026-08-01', dateTo: '2026-08-09' },
      selection: { mode: 'selected', ids: [41] },
    });
    expect((click.mock.instances.at(-1) as unknown as HTMLAnchorElement).download).toBe('erp-sales-report.xlsx');
    expect(mocks.create).not.toHaveBeenCalled();
  });

  it('drops a branch stock filter when moving to transfer reports', async () => {
    mount();
    await screen.findByText('عميل التقرير');
    await pickFilter('الفرع', 'الفرع الرئيسي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith('erp-sales', expect.objectContaining({ branchId: 2 })));

    chooseReport('erp-expiry-data');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith('erp-expiry-data', expect.objectContaining({ branchId: 2 })));

    chooseReport('erp-transfers');
    // Transfers read two branches, so the single-branch filter must not survive.
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-transfers', expect.not.objectContaining({ branchId: 2 }),
    ));
  });

  it('announces loading report data', async () => {
    mocks.view.mockReturnValue(new Promise(() => undefined));
    mount();

    expect(screen.getByRole('status', { name: 'جارٍ تحميل التقرير…' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'التقارير والتصدير' })).toBeDefined();
  });

  it('announces loading export history', () => {
    mocks.listExports.mockReturnValue(new Promise(() => undefined));
    mount();

    expect(screen.getByRole('status', { name: 'جارٍ تحميل سجل التصدير…' })).toBeDefined();
  });

  it('offers every report in the picker and applies branch/date/search filters', async () => {
    mount();
    const picker = await screen.findByLabelText('نوع التقرير');
    const options = within(picker).getAllByRole('option').map((option) => option.textContent);
    expect(options).toHaveLength(24);
    expect(options).toContain('تقرير الحجوزات');
    expect(options).toContain('تقرير الأرباح والخسائر');
    expect(options).toContain('تقرير التحويلات بين الفروع');
    expect(options).not.toContain('تقرير الضرائب');
    expect(options).toContain('الدفعات الجزئية');
    expect(options).not.toContain('تقرير أرصدة العملاء');
    expect(options).toContain('تقرير أرقام أدوار الخدمات');

    await branchesReady();
    await pickFilter('الفرع', 'الفرع الرئيسي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ branchId: 2, page: 1, pageSize: 20 }),
    ));

    const dialog = openFilters('الفترة');
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-08-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-08-31' } });
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ branchId: 2, dateFrom: '2026-08-01', dateTo: '2026-08-31' }),
    ));

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في التقرير' }), {
      target: { value: 'عميل التقرير' },
    });
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ search: 'عميل التقرير', page: 1 }),
    ), { timeout: 2000 });

    const row = (await screen.findAllByText('عميل التقرير'))[0]!.closest('tr')!;
    expect(within(row).getByText('230.00')).toBeDefined();
    expect(within(row).getByText('2026-09-09')).toBeDefined();
    // Columns the screen drops: identifiers and details that repeat elsewhere.
    expect(within(row).queryByText('INV.2026.08.09.0001')).toBeNull();
    expect(within(row).queryByText('01000000000')).toBeNull();
    expect(within(row).queryByText('مدير')).toBeNull();
    expect(within(row).queryByText('بيع')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ page: 2 }),
    ));
  });

  it('explains each report in one line under the picker', async () => {
    mount();
    await screen.findByText('عميل التقرير');
    expect(screen.getByText(/كل فاتورة بيع في الفترة/)).toBeDefined();

    chooseReport('erp-profit-loss');
    expect(await screen.findByText(/لكل فرع: ما باعه بسعر البيع/)).toBeDefined();
    expect(screen.queryByText(/كل فاتورة بيع في الفترة/)).toBeNull();
  });

  it('weighs products, services or both in the profit and loss report, on screen and in exports', async () => {
    mount();
    await screen.findByText('عميل التقرير');
    // Other reports have no sales views.
    expect(screen.queryByRole('tablist', { name: 'المبيعات المحسوبة' })).toBeNull();

    chooseReport('erp-profit-loss');
    const views = await screen.findByRole('tablist', { name: 'المبيعات المحسوبة' });
    expect(within(views).getByRole('tab', { name: 'المنتجات والخدمات' }).getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-profit-loss', expect.not.objectContaining({ salesScope: expect.anything() }),
    ));

    fireEvent.click(within(views).getByRole('tab', { name: 'المنتجات فقط' }));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-profit-loss', expect.objectContaining({ salesScope: 'products' }),
    ));
    fireEvent.click(within(views).getByRole('tab', { name: 'الخدمات فقط' }));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-profit-loss', expect.objectContaining({ salesScope: 'services' }),
    ));

    fireEvent.click(screen.getByRole('button', { name: 'تصدير PDF' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      reportType: 'erp-profit-loss', filters: expect.objectContaining({ salesScope: 'services' }),
    })));

    // Another report has no such filter, so it does not carry it along.
    chooseReport('erp-sales');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.not.objectContaining({ salesScope: expect.anything() }),
    ));
  });

  it('shows at most two sales employees and summarizes the rest', async () => {
    mocks.view.mockResolvedValue({
      snapshot: {
        ...snapshot,
        rows: [{
          ...snapshot.rows[0],
          employeeName: 'موظف أول | موظف ثان | موظف ثالث | موظف رابع',
        }],
      },
      meta: { ...meta, total: 1, totalPages: 1 },
    });
    mount();

    await screen.findAllByText('عميل التقرير');
    const salesRow = (await screen.findAllByText('عميل التقرير'))[0]!.closest('tr')!;
    expect(within(salesRow).getByText('موظف أول, موظف ثان +2')).toBeDefined();
    expect(within(salesRow).queryByText('موظف ثالث')).toBeNull();
    expect(within(salesRow).queryByText('موظف رابع')).toBeNull();
  });

  it('reads every branch by default instead of inheriting the top-bar pick', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    mount();

    // Reports read across branches, so the top-bar choice must not narrow them.
    await waitFor(() => expect(mocks.view).toHaveBeenCalledWith(
      'erp-sales', expect.not.objectContaining({ branchId: expect.anything() }),
    ));
    expect(mocks.view).not.toHaveBeenCalledWith('erp-sales', expect.objectContaining({ branchId: 3 }));
  });

  it('narrows the report to a branch without touching the shared top-bar choice', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mount();
    await screen.findAllByText('عميل التقرير');

    await pickFilter('الفرع', 'فرع المعادي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ branchId: 3 }),
    ));
    expect(sessionStorage.getItem('capella:pos-admin-branch')).toBe('2');
  });

  it('applies a changed date range immediately', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');
    mocks.view.mockClear();

    const dialog = openFilters('الفترة');
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-07-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-07-31' } });

    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ dateFrom: '2026-07-01', dateTo: '2026-07-31', page: 1 }),
    ));
  });

  it('carries applied filters when switching reports', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');
    await pickFilter('الفرع', 'الفرع الرئيسي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ branchId: 2 }),
    ));

    chooseReport('erp-payment-methods');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-payment-methods', expect.objectContaining({ branchId: 2, page: 1 }),
    ));
  });

  it('sorts the report by its column headers and starts another report unsorted', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');

    fireEvent.click(screen.getByRole('button', { name: 'الإجمالي' }));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ orderBy: 'total', orderDir: 'asc', page: 1 }),
    ));
    expect(screen.getByRole('button', { name: 'الإجمالي' }).closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    fireEvent.click(screen.getByRole('button', { name: 'الإجمالي' }));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-sales', expect.objectContaining({ orderBy: 'total', orderDir: 'desc' }),
    ));
    for (const name of ['تاريخ البيع', 'العميل', 'الموظف']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }

    chooseReport('erp-payment-methods');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-payment-methods', expect.not.objectContaining({ orderBy: expect.anything() }),
    ));
  });

  it('replaces the shared branch filter with independent from and to filters on transfers', async () => {
    mount();
    chooseReport('erp-transfers');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith('erp-transfers', expect.anything()));

    const dialog = openFilters();
    expect(within(dialog).queryByRole('button', { name: /^الفرع/ })).toBeNull();

    await branchesReady('من فرع');
    await pickFilter('من فرع', 'الفرع الرئيسي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-transfers', expect.objectContaining({ sourceBranchId: 2, page: 1 }),
    ));

    await pickFilter('إلى فرع', 'فرع المعادي');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith(
      'erp-transfers', expect.objectContaining({ sourceBranchId: 2, destinationBranchId: 3, page: 1 }),
    ));
  });

  it('restores the last report after leaving or refreshing the page', async () => {
    const first = mount();
    chooseReport('erp-stock');
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith('erp-stock', expect.anything()));
    first.unmount();

    mount();

    await waitFor(() => expect(
      (screen.getByLabelText('نوع التقرير') as HTMLSelectElement).value,
    ).toBe('erp-stock'));
    await waitFor(() => expect(mocks.view).toHaveBeenLastCalledWith('erp-stock', expect.anything()));
  });

  it('creates filtered exports and retries failed jobs through the shared lifecycle', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');
    fireEvent.click(screen.getByRole('button', { name: 'تصدير PDF' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({
      reportType: 'erp-sales',
      filters: expect.objectContaining({ dateFrom: expect.any(String), dateTo: expect.any(String) }),
      selection: { mode: 'all' },
    }));
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة محاولة التصدير' }));
    await waitFor(() => expect(mocks.retry).toHaveBeenCalledWith(9, expect.anything()));
  });

  it('exports only selected report rows and clears the selection when its scope changes', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');

    fireEvent.click(screen.getByRole('checkbox', { name: 'تحديد الصف 41' }));
    fireEvent.click(screen.getByRole('button', { name: /PDF المحدد \(1\)/ }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith(expect.objectContaining({
      reportType: 'erp-sales', selection: { mode: 'selected', ids: [41] },
    })));
    await screen.findByRole('button', { name: 'تصدير PDF' });

    chooseReport('erp-payment-methods');
    expect(screen.getByRole('button', { name: 'تصدير PDF' })).toBeDefined();
  });

  it('renders the report totals as a summary strip', async () => {
    mount();
    await screen.findAllByText('عميل التقرير');

    expect(screen.getByText('إجمالي السجلات')).toBeDefined();
    expect(screen.getAllByText('21').length).toBeGreaterThan(0);
    expect(screen.getByText('إجمالي المبيعات')).toBeDefined();
    expect(screen.getByText('4830.00')).toBeDefined();
    expect(screen.getByText('صافي المدفوع نقدي')).toBeDefined();
    expect(screen.getByText('3000.00')).toBeDefined();
    expect(screen.getByText('إجمالي الخدمات المنفذة')).toBeDefined();
    expect(screen.getByText('إجمالي المنتجات المباعة')).toBeDefined();
  });

  it.each([
    ['erp-services', 'تقرير الخدمات', 'خدمة تجريبية'],
    ['erp-products', 'تقرير المنتجات', 'منتج تجريبي'],
  ] as const)('marks combined %s rows and prevents selecting them as transactions', async (reportType, reportLabel, itemName) => {
    mocks.view.mockResolvedValue({
      snapshot: {
        reportType,
        title: reportLabel,
        generatedAt: '2026-08-09T12:00:00.000Z',
        columns: [
          { key: 'id', label: 'المعرف' },
          { key: itemName === 'خدمة تجريبية' ? 'serviceName' : 'productName', label: 'الصنف' },
          { key: 'rowType', label: 'نوع الصف' },
          { key: 'employeeName', label: 'الموظف' },
          { key: 'quantity', label: 'الكمية' },
          { key: 'amount', label: 'المبلغ' },
          { key: 'invoicePaid', label: 'المدفوع على الفاتورة' },
        ],
        rows: [
          { id: 'sale-1', [itemName === 'خدمة تجريبية' ? 'serviceName' : 'productName']: itemName, rowType: 'فردي', quantity: '1', amount: '50.00' },
          { id: `combined:${itemName}`, [itemName === 'خدمة تجريبية' ? 'serviceName' : 'productName']: itemName, rowType: 'مجمع', employeeName: 'موظف التقرير', quantity: '3', amount: '150.00', invoicePaid: '150.00' },
        ],
        summary: { totalRecords: 1, totalRevenue: '50.00' },
      },
      meta: { ...meta, total: 2, totalPages: 1 },
    });
    mount();

    chooseReport(reportType);
    await screen.findAllByText(itemName);
    const combinedRow = document.querySelector<HTMLElement>('tr.report-combined-row')!;
    const combinedCells = within(combinedRow);
    expect(combinedCells.getAllByText(itemName)).toHaveLength(1);
    expect(combinedCells.getByText('3')).toBeDefined();
    expect(combinedCells.getAllByText('150.00')).toHaveLength(2);
    // A combined row is a summary, not a transaction, so it cannot be exported.
    expect(combinedCells.queryByRole('checkbox')).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'نوع الصف' })).toBeNull();
  });

  it('renders a safe fallback badge for an unknown future export status', async () => {
    mocks.listExports.mockResolvedValueOnce({
      items: [{ ...failedExport, status: 'archived' }],
      meta: { ...meta, total: 1, totalPages: 1 },
    });

    mount();

    expect(await screen.findByText('حالة غير معروفة')).toBeDefined();
  });

  it('confirms file deletion in a locked dialog', async () => {
    mocks.listExports.mockResolvedValue({
      items: [completedExport], meta: { ...meta, total: 1, totalPages: 1 },
    });
    mocks.deleteFile.mockReturnValue(new Promise(() => undefined));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'حذف الملف' }));

    expect(mocks.deleteFile).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'حذف ملف التصدير' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد حذف الملف' }));
    await waitFor(() => expect(mocks.deleteFile).toHaveBeenCalledWith(12, expect.anything()));
    expect((within(dialog).getByRole('button', { name: 'تأكيد حذف الملف' }) as HTMLButtonElement).disabled).toBe(true);
    expect((within(dialog).getByRole('button', { name: 'إلغاء' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('resets export-history pagination when the report changes', async () => {
    mocks.listExports.mockResolvedValue({
      items: [failedExport], meta: { ...meta, total: 21, totalPages: 2 },
    });
    mount();
    await screen.findByRole('button', { name: 'إعادة محاولة التصدير' });
    const history = await screen.findByRole('heading', { name: 'سجل تصدير التقرير الحالي' });
    const section = history.closest('section')!;
    fireEvent.click(within(section).getByRole('button', { name: 'التالي' }));
    await waitFor(() => expect(mocks.listExports).toHaveBeenCalledWith(expect.objectContaining({
      reportType: 'erp-sales', page: 2,
    })));

    chooseReport('erp-payment-methods');
    await waitFor(() => expect(mocks.listExports).toHaveBeenCalledWith(expect.objectContaining({
      reportType: 'erp-payment-methods', page: 1,
    })));
  });

  it('prints the report in place, with no new tab and no PDF the browser may download', async () => {
    mocks.listExports.mockResolvedValue({
      items: [completedExport], meta: { ...meta, total: 1, totalPages: 1 },
    });
    mocks.view.mockResolvedValue({ snapshot, meta: { ...meta, total: 1, totalPages: 1 } });
    const print = vi.fn();
    const open = vi.fn();
    vi.stubGlobal('print', print);
    vi.stubGlobal('open', open);
    mount();

    fireEvent.click(await screen.findByRole('button', { name: 'طباعة' }));

    // Printed from the export's own filters, not from whatever the screen shows.
    await waitFor(() => expect(mocks.view).toHaveBeenCalledWith('erp-sales', {
      branchId: 2, page: 1, pageSize: 100,
    }));
    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    const sheet = document.querySelector('#print-root')!;
    expect(sheet.textContent).toContain('تقرير المبيعات');
    expect(sheet.textContent).toContain('INV.2026.08.09.0001');
    expect(sheet.textContent).toContain('2026-09-09 08:03:54.315');
    expect(sheet.textContent).toContain('إجمالي المبيعات');
    // The app is stood down for the duration, so only the sheet reaches paper.
    expect(document.body.classList.contains('printing-report')).toBe(true);
    expect(open).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it('puts the screen back once the print dialog closes', async () => {
    mocks.listExports.mockResolvedValue({
      items: [completedExport], meta: { ...meta, total: 1, totalPages: 1 },
    });
    mocks.view.mockResolvedValue({ snapshot, meta: { ...meta, total: 1, totalPages: 1 } });
    vi.stubGlobal('print', vi.fn());
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'طباعة' }));
    await waitFor(() => expect(document.querySelector('#print-root')).not.toBeNull());

    window.dispatchEvent(new Event('afterprint'));

    await waitFor(() => expect(document.querySelector('#print-root')).toBeNull());
    expect(document.body.classList.contains('printing-report')).toBe(false);
    vi.unstubAllGlobals();
  });

  it('offers printing only for a file that is still on disk', async () => {
    mocks.listExports.mockResolvedValue({
      items: [
        { ...completedExport, fileDeletedAt: '2026-08-09T13:00:00.000Z' },
        failedExport,
      ],
      meta: { ...meta, total: 2, totalPages: 1 },
    });
    mount();
    await screen.findByRole('button', { name: 'إعادة محاولة التصدير' });

    expect(screen.queryByRole('button', { name: 'طباعة' })).toBeNull();
  });
});
