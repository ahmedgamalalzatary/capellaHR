import type { PayrollFinalizationIssue, UpdateBaseSalaryInput } from '@capella/contracts';

import { api, type PageMeta } from '@/lib/api/client';

/** One employee's payroll for one Cairo month: open preview or immutable snapshot. */
export interface PayrollAttendanceSummary {
  monthRequiredMinutes: number;
  requiredMinutesThroughDate: number;
  workedMinutes: number;
  actualShortageMinutes: number;
  actualOvertimeMinutes: number;
  absenceDaysWithPermission: number;
  absenceDaysWithoutPermission: number;
  weeklyDayOffDays: number;
  asOfDate: string;
  provisional: boolean;
  reconstructed?: boolean;
}

export interface PayrollRecord {
  state?: 'ready';
  id: number;
  employeeId: number;
  employeeCode: number;
  employeeName: string;
  branchId: number;
  branchName: string;
  payrollMonth: string;
  status: 'open' | 'finalized';
  baseSalary: string;
  proratedBase: string;
  overtimeAmount: string;
  bonusAmount: string;
  commissionAmount: string;
  commissionPaidAmount: string;
  commissionCarryAmount: string;
  attendanceDeductionAmount: string;
  manualDeductionAmount: string;
  commissionDeductionAmount: string;
  advanceAmount: string;
  priorNegativeCarry: string;
  netSalary: string;
  eligibleWorkdays: number;
  fullMonthWorkdays: number;
  requiredMinutes: number;
  overtimeMinutes: number;
  shortageMinutes: number;
  /** Absent days, an absence without permission counted twice, as part of `shortageMinutes`. */
  absenceMinutes: number;
  absenceDeductionAmount: string;
  /** Hours short on days worked: the rest of `shortageMinutes`. */
  workShortageMinutes: number;
  workShortageDeductionAmount: string;
  attendanceSummary?: PayrollAttendanceSummary | null;
  finalizedAt: string | null;
}

export interface BlockedPayrollRecord {
  state: 'blocked';
  employeeId: number;
  employeeCode: number;
  employeeName: string;
  branchId: number;
  branchName: string;
  payrollMonth: string;
  blockers: string[];
  missingAttendanceDates: string[];
  issues?: PayrollFinalizationIssue[];
}

export type PayrollListItem = PayrollRecord | BlockedPayrollRecord;

export interface BaseSalaryRecord {
  employeeId: number;
  employeeCode: number;
  employeeName: string;
  branchId: number;
  branchName: string;
  amount: string;
  deletedAt: string | null;
}

export type PayrollOrderBy = 'code' | 'name' | 'branch' | 'net';
export type PayrollStatusFilter = 'open' | 'finalized' | 'blocked';

export interface ListPayrollMonthsParams {
  month: string;
  status?: PayrollStatusFilter;
  orderBy?: PayrollOrderBy;
  orderDir?: 'asc' | 'desc';
  search?: string;
  /** One employee picked from the search box's suggestions. */
  employeeId?: number;
  branchId?: number;
  page?: number;
  pageSize?: number;
}

export function listPayrollMonths(
  params: ListPayrollMonthsParams,
): Promise<{ items: PayrollListItem[]; meta: PageMeta & { summary?: { netTotal?: string } } }> {
  const query = new URLSearchParams();
  query.set('month', params.month);
  if (params.search) query.set('search', params.search);
  if (params.employeeId !== undefined) query.set('employeeId', String(params.employeeId));
  if (params.branchId !== undefined) query.set('branchId', String(params.branchId));
  if (params.status !== undefined) query.set('status', params.status);
  if (params.orderBy !== undefined) query.set('orderBy', params.orderBy);
  if (params.orderDir !== undefined) query.set('orderDir', params.orderDir);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  return api.getPage<PayrollListItem>(`/payroll?${query.toString()}`) as Promise<{ items: PayrollListItem[]; meta: PageMeta & { summary?: { netTotal?: string } } }>;
}

/** Applies to the whole current Cairo month and future months; past months keep their periods. */
export function updateBaseSalary(
  employeeId: number,
  input: UpdateBaseSalaryInput,
): Promise<BaseSalaryRecord> {
  return api.patch<BaseSalaryRecord>(`/payroll/employees/${employeeId}/base-salary`, input);
}

/** Permanently locks the employee-month; there is no unfinalize. */
export function finalizePayroll(employeeId: number, month: string): Promise<PayrollRecord> {
  return api.post<PayrollRecord>(`/payroll/employees/${employeeId}/months/${month}/finalize`);
}

/** Atomically finalizes every remaining employee-month in the branch, or nobody. */
export function finalizeBranchPayroll(branchId: number, month: string): Promise<PayrollRecord[]> {
  return api.post<PayrollRecord[]>(`/payroll/branches/${branchId}/months/${month}/finalize`);
}
