import type {
  CreateReportExportInput,
  ReportSnapshot,
} from '@capella/contracts';
import { PassThrough, Readable } from 'node:stream';
import ExcelJS from 'exceljs';
import { describe, expect, it, vi } from 'vitest';

import {
  createReportProcessor,
  createReportService,
  type ReportExportRecord,
  type ReportExportRepository,
  type ReportFileStore,
  type ReportReader,
} from '../../src/modules/reports/index.js';

const now = new Date('2026-07-19T08:00:00.000Z');
const snapshot: ReportSnapshot = {
  reportType: 'employees',
  title: 'تقرير الموظفين',
  generatedAt: now.toISOString(),
  columns: [{ key: 'employeeCode', label: 'كود الموظف' }],
  rows: [{ employeeCode: 1 }],
  summary: { totalRecords: 1 },
};
const queued: ReportExportRecord = {
  id: 1,
  reportType: 'employees',
  status: 'queued',
  filters: {},
  selection: { mode: 'all' },
  filePath: null,
  fileSha256: null,
  fileSizeBytes: null,
  rowCount: null,
  attemptCount: 0,
  cycleAttemptCount: 0,
  retryCount: 0,
  originRequestId: null,
  failureReason: null,
  queuedAt: now,
  startedAt: null,
  completedAt: null,
  failedAt: null,
  fileDeletedAt: null,
  createdAt: now,
  updatedAt: now,
};

const createReader = (result: ReportSnapshot | 'unavailable' = snapshot): ReportReader => ({
  async read(reportType, _filters, _selection, _pagination, generatedAt) {
    if (result === 'unavailable') return { kind: 'unavailable' };
    return {
      kind: 'success',
      snapshot: { ...result, reportType, generatedAt: generatedAt.toISOString() },
      total: result.rows.length,
    };
  },
  async readBatches(reportType, _filters, _selection, _batchSize, generatedAt, onBatch) {
    if (result === 'unavailable') return { kind: 'unavailable' };
    await onBatch(result.rows);
    const { rows, ...header } = { ...result, reportType, generatedAt: generatedAt.toISOString() };
    return { kind: 'success', snapshot: header, total: rows.length, rowCount: rows.length };
  },
});

const createRepository = (overrides: Partial<ReportExportRepository> = {}): ReportExportRepository => ({
  create: async () => queued,
  findById: async () => queued,
  list: async () => ({ items: [queued], total: 1 }),
  recoverStale: async () => 0,
  claimNext: async () => ({ ...queued, status: 'processing', attemptCount: 1, startedAt: now }),
  retryFailed: async () => ({ ...queued, status: 'queued', cycleAttemptCount: 0, retryCount: 1 }),
  complete: async (_id, result, completedAt) => ({
    ...queued,
    status: 'completed',
    ...result,
    attemptCount: 1,
    startedAt: now,
    completedAt,
    updatedAt: completedAt,
  }),
  recordFailure: async (_id, reason, failedAt) => ({
    ...queued,
    status: 'queued',
    attemptCount: 1,
    failureReason: reason,
    failedAt,
    updatedAt: failedAt,
  }),
  markFileDeleted: async (_id, deletedAt) => ({
    ...queued,
    status: 'completed',
    filePath: 'reports/1.pdf',
    fileSha256: 'a'.repeat(64),
    fileSizeBytes: 4,
    rowCount: 1,
    completedAt: now,
    fileDeletedAt: deletedAt,
    updatedAt: deletedAt,
  }),
  clearDeletedFilePath: async (_id, _path, updatedAt) => ({
    ...queued,
    status: 'completed',
    filePath: null,
    fileDeletedAt: now,
    completedAt: now,
    updatedAt,
  }),
  listPendingFileDeletes: async () => [],
  listReferencedFilePaths: async () => [],
  ...overrides,
});

const createStore = (events: string[] = []): ReportFileStore => ({
  save: async (_id, write) => {
    const output = new PassThrough();
    output.resume();
    await write(output);
    return { storagePath: 'reports/1.pdf', sha256: 'a'.repeat(64), sizeBytes: 4 };
  },
  openRead: async () => Readable.from(Buffer.from('%PDF')),
  createSpool: async () => {
    const batches: ReportSnapshot['rows'][] = [];
    return {
      append: async (rows) => { batches.push(rows); },
      rows: async function* () { yield* batches; },
      dispose: async () => undefined,
    };
  },
  delete: async () => { events.push('delete'); },
  removeOrphans: async () => 0,
});

describe('reports service', () => {
  it('writes the filtered totals as the final Excel table row', async () => {
    const service = createReportService(createReader({
      ...snapshot,
      columns: [{ key: 'employeeCode', label: 'الكود' }, { key: 'monthlyBaseSalary', label: 'الراتب الأساسي' }],
      rows: [{ employeeCode: 41, monthlyBaseSalary: '5000.10' }, { employeeCode: 42, monthlyBaseSalary: '6000.20' }],
      ...{ totals: { monthlyBaseSalary: '11000.30' } },
    }), createRepository(), createStore(), () => now);
    const result = await service.downloadExcel({ reportType: 'employees', filters: {}, selection: { mode: 'all' } });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(result.buffer).buffer);
    const sheet = workbook.worksheets[0]!;
    expect(sheet.getRow(sheet.rowCount).values).toEqual([undefined, 'الإجمالي', '11000.30']);
    expect(sheet.getRow(sheet.rowCount).font.bold).toBe(true);
  });

  it('exports every batch to a real Excel workbook with Arabic headings and safe cell values', async () => {
    const excelSnapshot: ReportSnapshot = {
      ...snapshot,
      columns: [
        { key: 'name', label: 'الاسم' }, { key: 'code', label: 'الكود' },
        { key: 'amount', label: 'المبلغ' }, { key: 'active', label: 'نشط' },
      ],
      rows: [{ name: 'أحمد', code: '00123', amount: 250, active: true }],
      summary: { totalRecords: 2 },
    };
    const reader = createReader(excelSnapshot);
    reader.readBatches = async (_type, _filters, _selection, _size, _date, append) => {
      await append(excelSnapshot.rows);
      await append([{ name: '=HYPERLINK("bad")', code: '01000000000', amount: null, active: false }]);
      const { rows, ...header } = excelSnapshot;
      return { kind: 'success', snapshot: header, total: rows.length + 1, rowCount: rows.length + 1 };
    };
    const service = createReportService(reader, createRepository(), createStore(), () => now);
    const result = await service.downloadExcel({ reportType: 'employees', filters: {}, selection: { mode: 'all' } });
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(Uint8Array.from(result.buffer).buffer);
    const sheet = workbook.worksheets[0]!;
    expect(result.filename).toBe('employees-report.xlsx');
    expect(workbook.title).toBe('تقرير الموظفين');
    expect(sheet.getRow(1).values).toEqual([undefined, 'الاسم', 'الكود', 'المبلغ', 'نشط']);
    expect(sheet.getRow(2).values).toEqual([undefined, 'أحمد', '00123', 250, true]);
    expect(sheet.getCell('A3').value).toBe('=HYPERLINK("bad")');
    expect(sheet.getCell('B3').value).toBe('01000000000');
    expect(sheet.getCell('C3').value).toBeNull();
    expect(sheet.getCell('D3').value).toBe(false);
    expect(sheet.rowCount).toBe(3);
    expect(workbook.getWorksheet('الملخص')?.getRow(2).values).toEqual([undefined, 'إجمالي السجلات', 2]);
  });

  it('preserves Excel filters and selection and disposes the snapshot spool', async () => {
    const reader = createReader();
    const read = vi.spyOn(reader, 'readBatches');
    const store = createStore();
    let disposed = false;
    const original = store.createSpool.bind(store);
    store.createSpool = async () => ({ ...await original(), dispose: async () => { disposed = true; } });
    const service = createReportService(reader, createRepository(), store, () => now);
    await service.downloadExcel({
      reportType: 'erp-profit', filters: { branchId: 3 }, selection: { mode: 'selected', ids: ['sale-41', 'refund-9'] },
    });
    expect(read).toHaveBeenCalledWith(
      'erp-profit', { branchId: 3 }, { mode: 'selected', ids: ['sale-41', 'refund-9'] }, 500, now, expect.any(Function),
    );
    expect(disposed).toBe(true);
  });

  it('disposes Excel temporary data when the report source is unavailable', async () => {
    const store = createStore();
    let disposed = false;
    const original = store.createSpool.bind(store);
    store.createSpool = async () => ({ ...await original(), dispose: async () => { disposed = true; } });
    const service = createReportService(createReader('unavailable'), createRepository(), store, () => now);
    await expect(service.downloadExcel({ reportType: 'attendance', filters: {}, selection: { mode: 'all' } }))
      .rejects.toMatchObject({ code: 'REPORT_SOURCE_UNAVAILABLE' });
    expect(disposed).toBe(true);
  });

  it('fails explicitly when a deferred report source is unavailable', async () => {
    const service = createReportService(createReader('unavailable'), createRepository(), createStore(), () => now);

    await expect(service.view('attendance', { selection: 'all', page: 1, pageSize: 20 }))
      .rejects.toMatchObject({ code: 'REPORT_SOURCE_UNAVAILABLE' });
  });

  it('passes selected-row views through to ERP tabular report readers', async () => {
    const reader = createReader();
    const read = vi.spyOn(reader, 'read');
    const service = createReportService(reader, createRepository(), createStore(), () => now);

    await expect(service.view('erp-sales', {
      selection: 'selected', selectedIds: [7], page: 1, pageSize: 20,
    })).resolves.toMatchObject({ kind: 'success' });
    expect(read).toHaveBeenCalledWith(
      'erp-sales', {}, { mode: 'selected', ids: [7] }, { page: 1, pageSize: 20 }, now,
    );
  });

  it('sorts a report by any of its columns across every page, not just the visible one', async () => {
    const reader = createReader({
      ...snapshot,
      columns: [
        { key: 'name', label: 'الاسم' }, { key: 'amount', label: 'المبلغ' },
        { key: 'date', label: 'التاريخ' }, { key: 'note', label: 'ملاحظة' },
      ],
      rows: [
        { name: 'ب', amount: '100.00', date: '2026-07-02', note: null },
        { name: 'أ', amount: '9.50', date: '2026-07-03', note: 'x' },
        { name: 'ج', amount: '1000.00', date: '2026-07-01', note: null },
        { name: 'د', amount: '-5.00', date: '2026-07-04', note: 'y' },
      ],
    });
    const read = vi.spyOn(reader, 'read');
    const service = createReportService(reader, createRepository(), createStore(), () => now);
    const names = async (orderBy: string, orderDir: 'asc' | 'desc', page = 1) => {
      const result = await service.view('erp-sales', { selection: 'all', orderBy, orderDir, page, pageSize: 2 });
      expect(result.total).toBe(4);
      return result.snapshot.rows.map((row) => row.name);
    };

    // Decimal strings compare as numbers, so 1000 is not placed before 9.50.
    await expect(names('amount', 'desc')).resolves.toEqual(['ج', 'ب']);
    await expect(names('amount', 'desc', 2)).resolves.toEqual(['أ', 'د']);
    await expect(names('date', 'asc')).resolves.toEqual(['ج', 'ب']);
    await expect(names('name', 'asc')).resolves.toEqual(['أ', 'ب']);
    // Empty cells go last in both directions.
    await expect(names('note', 'asc')).resolves.toEqual(['أ', 'د']);
    await expect(names('note', 'desc')).resolves.toEqual(['د', 'أ']);
    expect(read).toHaveBeenLastCalledWith('erp-sales', {}, { mode: 'all' }, null, now);

    // An unknown column keeps the report's own order and its normal paging.
    await expect(names('missing', 'asc')).resolves.toEqual(['ب', 'أ']);
    expect(read).toHaveBeenLastCalledWith('erp-sales', {}, { mode: 'all' }, null, now);
    await service.view('erp-sales', { selection: 'all', page: 1, pageSize: 2 });
    expect(read).toHaveBeenLastCalledWith('erp-sales', {}, { mode: 'all' }, { page: 1, pageSize: 2 }, now);
  });

  it('queues only an available report with immutable filters and selection', async () => {
    let captured: CreateReportExportInput | undefined;
    const repository = createRepository({
      create: async (input) => {
        captured = input;
        return { ...queued, reportType: input.reportType, filters: input.filters, selection: input.selection };
      },
    });
    const service = createReportService(createReader(), repository, createStore(), () => now);

    await expect(service.createExport({
      reportType: 'employees',
      filters: { branchId: 2 },
      selection: { mode: 'selected', ids: [5, 8] },
    })).resolves.toMatchObject({ status: 'queued' });
    expect(captured).toEqual({
      reportType: 'employees',
      filters: { branchId: 2 },
      selection: { mode: 'selected', ids: [5, 8] },
    });
  });

  it('rejects an invoice export when the selected invoice is absent from the requested branch', async () => {
    const create = vi.fn();
    const service = createReportService(
      createReader({
        reportType: 'erp-invoice', title: 'فاتورة مبيعات', generatedAt: now.toISOString(),
        columns: [], rows: [], summary: { totalRecords: 0 },
      }),
      createRepository({ create }),
      createStore(),
      () => now,
    );

    await expect(service.createExport({
      reportType: 'erp-invoice', filters: { branchId: 99 },
      selection: { mode: 'selected', ids: [404] },
    })).rejects.toMatchObject({ code: 'REPORT_SOURCE_UNAVAILABLE' });
    expect(create).not.toHaveBeenCalled();
  });

  it('claims, snapshots, renders, stores, and completes one PDF export', async () => {
    let completed: Parameters<ReportExportRepository['complete']> | undefined;
    const repository = createRepository({
      complete: async (...input) => {
        completed = input;
        return { ...queued, status: 'completed', filePath: input[1].filePath };
      },
    });
    const processor = createReportProcessor(
      createReader(),
      repository,
      createStore(),
      async (input, output) => {
        expect(input.snapshot).toEqual(expect.objectContaining({ reportType: snapshot.reportType }));
        const rows = [];
        for await (const batch of input.rows()) rows.push(...batch);
        expect(rows).toEqual(snapshot.rows);
        output.end(Buffer.from('%PDF'));
      },
      () => now,
    );

    await expect(processor.processNext()).resolves.toMatchObject({ status: 'completed' });
    expect(completed?.[1]).toEqual({
      filePath: 'reports/1.pdf',
      fileSha256: 'a'.repeat(64),
      fileSizeBytes: 4,
      rowCount: 1,
    });
  });

  it('records a sanitized retryable failure without leaking the thrown message', async () => {
    let failureReason = '';
    const repository = createRepository({
      recordFailure: async (_id, reason) => {
        failureReason = reason;
        return { ...queued, status: 'queued', attemptCount: 1, failureReason: reason };
      },
    });
    const processor = createReportProcessor(
      createReader(), repository, createStore(), async () => { throw new Error('C:\\secret\\path SQL password'); }, () => now,
    );

    await expect(processor.processNext()).resolves.toMatchObject({ status: 'queued' });
    expect(failureReason).toBe('PDF_EXPORT_FAILED');
  });

  it('starts a new three-attempt cycle only for a failed export', async () => {
    const failed = { ...queued, status: 'failed' as const, attemptCount: 3, failedAt: now };
    const repository = createRepository({
      findById: async () => failed,
      retryFailed: async () => ({
        ...failed,
        status: 'queued',
        attemptCount: 3,
        cycleAttemptCount: 0,
        retryCount: 1,
        failureReason: 'PDF_EXPORT_FAILED',
        startedAt: null,
        failedAt: now,
      }),
    });
    const service = createReportService(createReader(), repository, createStore(), () => now);

    await expect(service.retryExport(1)).resolves.toMatchObject({
      id: 1,
      status: 'queued',
      attemptCount: 3,
      cycleAttemptCount: 0,
      retryCount: 1,
      filters: failed.filters,
      selection: failed.selection,
    });
  });

  it('recovers a successful completion when the commit response is lost', async () => {
    const completed = {
      ...queued,
      status: 'completed' as const,
      filePath: 'reports/1.pdf',
      fileSha256: 'a'.repeat(64),
      fileSizeBytes: 4,
      rowCount: 1,
      completedAt: now,
    };
    const repository = createRepository({
      complete: async () => { throw new Error('connection lost after commit'); },
      findById: async () => completed,
      recordFailure: async () => { throw new Error('must not retry a committed export'); },
    });
    const processor = createReportProcessor(
      createReader(), repository, createStore(), async (_input, output) => { output.end(Buffer.from('%PDF')); }, () => now,
    );

    await expect(processor.processNext()).resolves.toEqual(completed);
  });

  it('deletes the untracked PDF after the final failed completion attempt', async () => {
    const events: string[] = [];
    const repository = createRepository({
      complete: async () => { throw new Error('database unavailable'); },
      findById: async () => ({ ...queued, status: 'processing', attemptCount: 3 }),
      recordFailure: async () => ({
        ...queued,
        status: 'failed',
        attemptCount: 3,
        failureReason: 'PDF_EXPORT_FAILED',
        failedAt: now,
      }),
    });
    const processor = createReportProcessor(
      createReader(), repository, createStore(events), async (_input, output) => { output.end(Buffer.from('%PDF')); }, () => now,
    );

    await expect(processor.processNext()).resolves.toMatchObject({ status: 'failed' });
    expect(events).toEqual(['delete']);
  });

  it('deletes the untracked PDF before retrying a failed completion', async () => {
    const events: string[] = [];
    const repository = createRepository({
      complete: async () => { throw new Error('database unavailable'); },
      findById: async () => ({ ...queued, status: 'processing', attemptCount: 1 }),
      recordFailure: async () => ({
        ...queued,
        status: 'queued',
        attemptCount: 1,
        failureReason: 'PDF_EXPORT_FAILED',
        failedAt: now,
      }),
    });
    const processor = createReportProcessor(
      createReader(), repository, createStore(events), async (_input, output) => { output.end(Buffer.from('%PDF')); }, () => now,
    );

    await expect(processor.processNext()).resolves.toMatchObject({ status: 'queued' });
    expect(events).toEqual(['delete']);
  });

  it('leaves the live file untouched when persisting deletion metadata fails', async () => {
    const events: string[] = [];
    const completedExport = { ...queued, status: 'completed' as const, filePath: 'reports/1.pdf', completedAt: now };
    const repository = createRepository({
      findById: async () => completedExport,
      markFileDeleted: async () => { throw new Error('database unavailable'); },
    });
    const service = createReportService(createReader(), repository, createStore(events), () => now);

    await expect(service.deleteFile(1)).rejects.toThrow('database unavailable');
    expect(events).toEqual([]);
  });

  it('keeps a durable pending deletion when physical removal fails', async () => {
    const completedExport = { ...queued, status: 'completed' as const, filePath: 'reports/1.pdf', completedAt: now };
    const marked = { ...completedExport, fileDeletedAt: now };
    const repository = createRepository({
      findById: async () => completedExport,
      markFileDeleted: async () => marked,
      clearDeletedFilePath: async () => { throw new Error('must remain pending'); },
    });
    const store = createStore();
    store.delete = async () => { throw new Error('filesystem unavailable'); };
    const service = createReportService(createReader(), repository, store, () => now);

    await expect(service.deleteFile(1)).resolves.toEqual(marked);
  });

  it('resolves a lost database response after deletion metadata committed', async () => {
    const completedExport = { ...queued, status: 'completed' as const, filePath: 'reports/1.pdf', completedAt: now };
    const marked = { ...completedExport, fileDeletedAt: now };
    let reads = 0;
    const events: string[] = [];
    const repository = createRepository({
      findById: async () => reads++ === 0 ? completedExport : marked,
      markFileDeleted: async () => { throw new Error('connection lost after commit'); },
    });
    const service = createReportService(createReader(), repository, createStore(events), () => now);

    await expect(service.deleteFile(1)).resolves.toMatchObject({ filePath: null, fileDeletedAt: now });
    expect(events).toEqual(['delete']);
  });

  it('reconciles pending physical deletions and orphan files', async () => {
    const events: string[] = [];
    const repository = createRepository({
      listPendingFileDeletes: async () => [{ id: 1, filePath: 'reports/1.pdf' }],
      listReferencedFilePaths: async () => ['reports/2.pdf'],
      clearDeletedFilePath: async (_id, _path, updatedAt) => ({
        ...queued, status: 'completed', fileDeletedAt: now, updatedAt,
      }),
    });
    const store = createStore(events);
    store.removeOrphans = async (referenced) => {
      expect(referenced).toEqual(new Set(['reports/2.pdf']));
      events.push('orphans');
      return 2;
    };
    const service = createReportService(createReader(), repository, store, () => now);

    await expect(service.reconcileFiles(now)).resolves.toEqual({ deletedFiles: 1, orphanFiles: 2 });
    expect(events).toEqual(['delete', 'orphans']);
  });

  it('returns a private PDF only for a completed non-deleted export', async () => {
    const completedExport = {
      ...queued,
      status: 'completed' as const,
      filePath: 'reports/1.pdf',
      fileSha256: 'a'.repeat(64),
      fileSizeBytes: 4,
      rowCount: 1,
      completedAt: now,
    };
    const service = createReportService(createReader(), createRepository({
      findById: async () => completedExport,
    }), createStore(), () => now);

    await expect(service.download(1)).resolves.toEqual({
      stream: expect.any(Readable),
      filename: 'employees-report-1.pdf',
    });
  });
});
