/**
 * Filter values shared by the invoice history and refunds lists (see `invoice-history-view.tsx`).
 * The values themselves live in the page address through `useListState`.
 */
export type InvoiceHistoryStatusFilter = '' | 'completed' | 'partially_refunded' | 'refunded' | 'voided';
export type InvoiceHistorySettlementFilter = '' | 'settled' | 'open';
export type InvoiceHistoryOrderBy = 'soldAt' | 'total' | 'balanceDue' | 'invoiceNumber' | 'clientName' | 'employeeName';
export type InvoiceHistoryOrderDir = 'asc' | 'desc';

export interface InvoiceHistoryFilterValues {
  status: InvoiceHistoryStatusFilter;
  settlementStatus: InvoiceHistorySettlementFilter;
  fromDate: string;
  toDate: string;
  employeeId: number | undefined;
  orderBy: InvoiceHistoryOrderBy;
  orderDir: InvoiceHistoryOrderDir;
}
