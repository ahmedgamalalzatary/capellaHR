import type { CommissionDetail, CommissionPayoutCreate, CommissionSummary } from '@capella/contracts';

import { api, type PageMeta } from '@/lib/api/client';

export type CommissionOrderBy = 'code' | 'name' | 'earned' | 'net' | 'paid' | 'available';
/** Month totals for the filtered employees; the API sends them to an admin only. */
export interface CommissionTotals { earned: string; net: string; paid: string; available: string }

export interface ListCommissionsParams {
  month: string;
  branchId?: number;
  employeeId?: number;
  search?: string;
  hasAvailable?: boolean;
  orderBy?: CommissionOrderBy;
  orderDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function listCommissions(
  params: ListCommissionsParams,
): Promise<{ items: CommissionSummary[]; meta: PageMeta & { summary?: CommissionTotals } }> {
  const query = new URLSearchParams();
  query.set('month', params.month);
  if (params.branchId !== undefined) query.set('branchId', String(params.branchId));
  if (params.employeeId !== undefined) query.set('employeeId', String(params.employeeId));
  if (params.search !== undefined) query.set('search', params.search);
  if (params.hasAvailable) query.set('hasAvailable', 'true');
  if (params.orderBy !== undefined) query.set('orderBy', params.orderBy);
  if (params.orderDir !== undefined) query.set('orderDir', params.orderDir);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  return api.getPage<CommissionSummary>(`/erp/commissions?${query.toString()}`) as Promise<{ items: CommissionSummary[]; meta: PageMeta & { summary?: CommissionTotals } }>;
}

export function getCommissionDetail(employeeId: number, month: string, branchId?: number) {
  return api.get<CommissionDetail>(
    `/erp/commissions/${encodeURIComponent(String(employeeId))}/${encodeURIComponent(month)}${branchId === undefined ? '' : `?branchId=${encodeURIComponent(String(branchId))}`}`,
  );
}

export function downloadCommissionExcel(params: Pick<ListCommissionsParams, 'month' | 'branchId' | 'employeeId'>) {
  const query = new URLSearchParams({ month: params.month });
  if (params.branchId !== undefined) query.set('branchId', String(params.branchId));
  if (params.employeeId !== undefined) query.set('employeeId', String(params.employeeId));
  return api.getBlob(`/erp/commissions/excel?${query.toString()}`);
}

export function createCommissionPayout(
  employeeId: number,
  month: string,
  input: CommissionPayoutCreate,
) {
  return api.post<{ payout: CommissionDetail['payouts'][number]; summary: CommissionSummary }>(
    `/erp/commissions/${encodeURIComponent(String(employeeId))}/${encodeURIComponent(month)}/payouts`,
    input,
  );
}
