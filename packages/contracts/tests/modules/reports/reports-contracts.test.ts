import { describe, expect, it } from 'vitest';

import {
  createReportExportSchema,
  erpTabReportTypes,
  listReportExportsQuerySchema,
  reportQuerySchema,
  reportTypeSchema,
} from '../../../src/modules/reports/index.js';

describe('report contracts', () => {
  it('accepts the branch-transfer report type', () => {
    expect(reportTypeSchema.parse('erp-transfers')).toBe('erp-transfers');
  });

  it('accepts directional branch filters only for transfer reports', () => {
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-transfers',
      filters: { sourceBranchId: 2, destinationBranchId: 3 },
      selection: { mode: 'all' },
    }).success).toBe(true);
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-sales',
      filters: { sourceBranchId: 2 },
      selection: { mode: 'all' },
    }).success).toBe(false);
  });
  it('publishes all consumables operational reports through the existing report system', () => {
    expect(erpTabReportTypes).toEqual(expect.arrayContaining([
      'erp-service-completions',
      'erp-consumable-usage',
      'erp-consumable-ledger',
      'erp-service-exceptions',
    ]));
  });
  it('defines only the locked business report tabs', () => {
    expect(reportTypeSchema.options).toEqual([
      'branches',
      'employees',
      'devices',
      'shifts',
      'weekly-day-off',
      'attendance',
      'payroll',
      'bonuses',
      'deductions',
      'advances',
      'erp-sales',
      'erp-payment-methods',
      'erp-services',
      'erp-products',
      'erp-employees',
      'erp-commissions',
      'erp-discounts',
      'erp-refunds',
      'erp-voids',
      'erp-expenses',
      'erp-purchases',
      'erp-transfers',
      'erp-stock',
      'erp-expiry-data',
      'erp-profit',
      'erp-profit-loss',
      'erp-client-history',
      'erp-receivables',
      'erp-service-queue',
      'erp-service-completions',
      'erp-consumable-usage',
      'erp-consumable-ledger',
      'erp-service-exceptions',
      'erp-bookings',
      'erp-invoice',
    ]);
  });

  it('accepts branch, date, and row selection for ERP reports and requires invoice selection', () => {
    expect(createReportExportSchema.parse({
      reportType: 'erp-profit',
      filters: { branchId: 2, dateFrom: '2026-08-01', dateTo: '2026-08-31' },
      selection: { mode: 'all' },
    })).toMatchObject({ reportType: 'erp-profit' });
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-invoice',
      filters: { branchId: 2 },
      selection: { mode: 'all' },
    }).success).toBe(false);
    expect(createReportExportSchema.parse({
      reportType: 'erp-invoice',
      filters: { branchId: 2 },
      selection: { mode: 'selected', ids: [41] },
    }).selection).toEqual({ mode: 'selected', ids: [41] });
    expect(createReportExportSchema.parse({
      reportType: 'erp-profit',
      filters: { branchId: 2 },
      selection: { mode: 'selected', ids: ['sale-41', 'refund-9'] },
    }).selection).toEqual({ mode: 'selected', ids: ['sale-41', 'refund-9'] });
    expect(createReportExportSchema.safeParse({
      reportType: 'employees',
      filters: {},
      selection: { mode: 'selected', ids: ['sale-41'] },
    }).success).toBe(false);
  });

  it('parses filtered selected-record queries and preserves Western date values', () => {
    expect(reportQuerySchema.parse({
      search: '  موظف  ',
      branchId: '7',
      selection: 'selected',
      selectedIds: '3,1,3',
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
      monthFrom: '2026-01',
      monthTo: '2026-12',
      page: '2',
      pageSize: '50',
    })).toEqual({
      search: 'موظف',
      branchId: 7,
      selection: 'selected',
      selectedIds: [3, 1],
      dateFrom: '2026-01-01',
      dateTo: '2026-12-31',
      monthFrom: '2026-01',
      monthTo: '2026-12',
      page: 2,
      pageSize: 50,
    });
  });

  it('requires IDs for selected mode and rejects reversed ranges', () => {
    expect(reportQuerySchema.safeParse({ selection: 'selected' }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ dateFrom: '2026-02-01', dateTo: '2026-01-31' }).success).toBe(false);
    expect(reportQuerySchema.safeParse({ monthFrom: '2026-12', monthTo: '2026-01' }).success).toBe(false);
  });

  it('creates immutable export requests without pagination controls', () => {
    expect(createReportExportSchema.parse({
      reportType: 'employees',
      filters: { branchId: 2, search: 'أحمد' },
      selection: { mode: 'selected', ids: [9, 4, 9] },
    })).toEqual({
      reportType: 'employees',
      filters: { branchId: 2, search: 'أحمد' },
      selection: { mode: 'selected', ids: [9, 4] },
    });
    expect(createReportExportSchema.safeParse({
      reportType: 'employees',
      filters: { page: 2 },
      selection: { mode: 'all' },
    }).success).toBe(false);
  });

  it('parses export-history filters and pagination', () => {
    expect(listReportExportsQuerySchema.parse({
      reportType: 'branches', status: 'completed', page: '3', pageSize: '25',
    })).toEqual({ reportType: 'branches', status: 'completed', page: 3, pageSize: 25 });
  });

  it('rejects filters that the selected report tab cannot apply', () => {
    expect(createReportExportSchema.safeParse({
      reportType: 'bonuses',
      filters: { deviceStatus: 'active' },
      selection: { mode: 'all' },
    }).success).toBe(false);
    expect(createReportExportSchema.safeParse({
      reportType: 'branches',
      filters: { monthFrom: '2026-01' },
      selection: { mode: 'all' },
    }).success).toBe(false);
  });
});

describe('bookings report contract', () => {
  it('publishes the bookings report as a tab report type', () => {
    expect(erpTabReportTypes).toContain('erp-bookings');
    expect(reportTypeSchema.parse('erp-bookings')).toBe('erp-bookings');
  });
});

describe('profit and loss report contract', () => {
  it('reads products only, services only or both, and nowhere else', () => {
    for (const salesScope of ['products', 'services'] as const) {
      expect(createReportExportSchema.safeParse({
        reportType: 'erp-profit-loss',
        filters: { branchId: 2, dateFrom: '2026-08-01', dateTo: '2026-08-31', salesScope },
        selection: { mode: 'all' },
      }).success).toBe(true);
    }
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-profit-loss', filters: {}, selection: { mode: 'all' },
    }).success).toBe(true);
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-profit-loss', filters: { salesScope: 'all' }, selection: { mode: 'all' },
    }).success).toBe(false);
    expect(createReportExportSchema.safeParse({
      reportType: 'erp-sales', filters: { salesScope: 'products' }, selection: { mode: 'all' },
    }).success).toBe(false);
    expect(reportQuerySchema.parse({ salesScope: 'services' })).toMatchObject({ salesScope: 'services' });
  });
});
