import type { CreateAdvanceInput, UpdateAdvanceInput } from '@capella/contracts';

import { api, type PageMeta } from '@/lib/api/client';

import type { AdjustmentLock } from '../../financial-adjustments/types';

interface AdvanceInstallment {
  id: number;
  ordinal: number;
  payrollMonth: string;
  amount: string;
}

/** A disbursed advance repaid over one to twelve consecutive monthly installments. */
export interface Advance {
  id: number;
  employeeId: number;
  employeeCode: number;
  employeeName: string;
  branchId: number;
  branchName: string;
  amount: string;
  reason: string;
  installmentCount: number;
  startMonth: string;
  employeeDeletedAt: string | null;
  installments: AdvanceInstallment[];
  createdAt: string;
  updatedAt: string;
}

export type AdvanceOrderBy = 'start' | 'code' | 'name' | 'branch' | 'amount' | 'installments';

export interface ListAdvancesParams {
  search?: string;
  orderBy?: AdvanceOrderBy;
  orderDir?: 'asc' | 'desc';
  branchId?: number;
  employeeId?: number;
  payrollMonth?: string;
  page?: number;
  pageSize?: number;
}

export function listAdvances(
  params: ListAdvancesParams = {},
): Promise<{ items: Array<Advance & AdjustmentLock>; meta: PageMeta & { summary?: { amountTotal?: string } } }> {
  const query = new URLSearchParams();
  if (params.search) query.set('search', params.search);
  if (params.branchId !== undefined) query.set('branchId', String(params.branchId));
  if (params.employeeId !== undefined) query.set('employeeId', String(params.employeeId));
  if (params.payrollMonth !== undefined) query.set('payrollMonth', params.payrollMonth);
  if (params.orderBy !== undefined) query.set('orderBy', params.orderBy);
  if (params.orderDir !== undefined) query.set('orderDir', params.orderDir);
  if (params.page !== undefined) query.set('page', String(params.page));
  if (params.pageSize !== undefined) query.set('pageSize', String(params.pageSize));
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  return api.getPage<Advance & AdjustmentLock>(`/advances${suffix}`) as Promise<{ items: Array<Advance & AdjustmentLock>; meta: PageMeta & { summary?: { amountTotal?: string } } }>;
}

export function createAdvance(input: CreateAdvanceInput): Promise<Advance> {
  return api.post<Advance>('/advances', input);
}

/** Regenerates the whole installment schedule; locked once any installment is finalized. */
export function updateAdvance(id: number, input: UpdateAdvanceInput): Promise<Advance> {
  return api.patch<Advance>(`/advances/${id}`, input);
}

export function deleteAdvance(id: number): Promise<void> {
  return api.delete<void>(`/advances/${id}`);
}
