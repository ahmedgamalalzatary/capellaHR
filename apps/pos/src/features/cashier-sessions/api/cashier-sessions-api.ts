import type {
  AdminOpenCashierSessionInput,
  CashierSessionBranchCashierDto,
  CashierSessionDetailDto,
  CashierSessionDto,
  CashierSessionReportDto,
  CashierSessionSummaryDto,
  RecoveryCloseCashierSessionInput,
} from '@capella/contracts';

import { api } from '@/lib/api/client';

export type CashierSession = CashierSessionDto;
/** A shift with the money it moved: the same row the history and the live card read. */
export type CashierSessionSummary = CashierSessionSummaryDto;
export type CashierSessionReport = CashierSessionReportDto;
export type CashierSessionDetail = CashierSessionDetailDto;

export interface CashierSessionBranch {
  id: number;
  name: string;
}

export function getCurrentCashierSession(branchId?: number) {
  const query = branchId === undefined ? '' : `?branchId=${encodeURIComponent(String(branchId))}`;
  return api.get<CashierSession | null>(`/erp/cashier-sessions/current${query}`);
}

/** A Cashier opens their own branch; an Admin names the branch to open it for. */
export function openCashierSession(input?: AdminOpenCashierSessionInput) {
  return input
    ? api.post<CashierSession>('/erp/cashier-sessions/open', input)
    : api.post<CashierSession>('/erp/cashier-sessions/open');
}

/** Each branch with the one cashier login an Admin-opened shift would belong to. */
export function listBranchCashiers() {
  return api.get<CashierSessionBranchCashierDto[]>('/erp/cashier-sessions/branch-cashiers');
}

export function closeCashierSession() {
  return api.post<CashierSession>('/erp/cashier-sessions/close');
}

export function recoveryCloseCashierSession(
  sessionId: number,
  input: RecoveryCloseCashierSessionInput,
) {
  return api.post<CashierSession>(
    `/erp/cashier-sessions/${encodeURIComponent(String(sessionId))}/recovery-close`,
    input,
  );
}

export type ShiftState = 'open' | 'closed' | 'auto_closed';
export interface ListCashierSessionsParams {
  branchId?: number;
  search?: string;
  from?: string;
  to?: string;
  state?: ShiftState;
  orderDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function listCashierSessions(params: ListCashierSessionsParams = {}) {
  const query = new URLSearchParams({ page: String(params.page ?? 1), pageSize: String(params.pageSize ?? 20) });
  for (const key of ['branchId', 'search', 'from', 'to', 'state', 'orderDir'] as const) {
    const value = params[key];
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  return api.getPage<CashierSessionSummary>(`/erp/cashier-sessions?${query.toString()}`);
}

export function getCashierSessionSummary(sessionId: number) {
  return api.get<CashierSessionSummary>(
    `/erp/cashier-sessions/${encodeURIComponent(String(sessionId))}`,
  );
}

export function getCashierSessionReport(sessionId: number) {
  return api.get<CashierSessionReport>(
    `/erp/cashier-sessions/${encodeURIComponent(String(sessionId))}/report`,
  );
}

export function getCashierSessionDetail(sessionId: number) {
  return api.get<CashierSessionDetail>(
    `/erp/cashier-sessions/${encodeURIComponent(String(sessionId))}/invoices`,
  );
}

export function listCashierSessionBranches(page = 1) {
  return api.getPage<CashierSessionBranch>(`/branches?page=${page}&pageSize=100`);
}
