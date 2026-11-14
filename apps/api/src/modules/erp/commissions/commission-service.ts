import type {
  CommissionDetail,
  CommissionListQuery,
  CommissionPayout,
  CommissionPayoutCreate,
  CommissionSummary,
} from '@capella/contracts';

import type { ErpBranchContextResolver } from '../branch-context.js';
import type { ErpAccountIdentity } from '../hr-capabilities.js';

export type CreatePayoutInput = {
  branchId: number;
  accountId: number;
  employeeId: number;
  month: string;
  amount: string;
  reason?: string;
};

export type CreatePayoutResult =
  | { kind: 'success'; payout: CommissionPayout; summary: CommissionSummary }
  | { kind: 'employee_not_found' }
  | { kind: 'employee_deleted' }
  | { kind: 'finalized' }
  | { kind: 'insufficient_available' }
  | { kind: 'shift_not_open' };

export interface CommissionRepository {
  list(
    branchId: number,
    query: CommissionListQuery,
  ): Promise<{ items: CommissionSummary[]; total: number; totals?: { earned: bigint; net: bigint; paid: bigint; available: bigint } }>;
  detail(branchId: number, employeeId: number, month: string): Promise<CommissionDetail | null>;
  summary(employeeId: number, month: string): Promise<CommissionSummary | null>;
  createPayout(input: CreatePayoutInput): Promise<CreatePayoutResult>;
}

export interface EmployeeCommissionCapability {
  getMonthlySummary(employeeId: number, month: string): Promise<CommissionSummary | null>;
}

export class CommissionError extends Error {
  constructor(public readonly code: (
    | 'COMMISSION_FORBIDDEN'
    | 'COMMISSION_NOT_FOUND'
    | 'COMMISSION_INSUFFICIENT_AVAILABLE'
    | 'COMMISSION_EMPLOYEE_NOT_FOUND'
    | 'COMMISSION_PAYROLL_FINALIZED'
    | 'COMMISSION_SHIFT_NOT_OPEN'
  )) {
    super(code);
    this.name = 'CommissionError';
  }
}

const payoutFailureCodes = {
  employee_not_found: 'COMMISSION_EMPLOYEE_NOT_FOUND',
  employee_deleted: 'COMMISSION_EMPLOYEE_NOT_FOUND',
  finalized: 'COMMISSION_PAYROLL_FINALIZED',
  insufficient_available: 'COMMISSION_INSUFFICIENT_AVAILABLE',
  shift_not_open: 'COMMISSION_SHIFT_NOT_OPEN',
} as const satisfies Partial<Record<Exclude<CreatePayoutResult, { kind: 'success' }>['kind'], CommissionError['code']>>;

export const createCommissionService = (dependencies: {
  repository: CommissionRepository;
  resolveBranchContext: ErpBranchContextResolver;
}) => ({
  async list(actor: ErpAccountIdentity, query: CommissionListQuery) {
    const { branchId } = await dependencies.resolveBranchContext(actor, query.branchId);
    const { items, total, totals = { earned: 0n, net: 0n, paid: 0n, available: 0n } } = await dependencies.repository.list(branchId, query);
    const money = (cents: bigint) => {
      const sign = cents < 0n ? '-' : '';
      const value = cents < 0n ? -cents : cents;
      return `${sign}${value / 100n}.${String(value % 100n).padStart(2, '0')}`;
    };
    // Money totals are the admin's view; a cashier sees the rows only.
    return actor.role === 'admin'
      ? {
        items, total,
        summary: { earned: money(totals.earned), net: money(totals.net), paid: money(totals.paid), available: money(totals.available) },
      }
      : { items, total };
  },

  async detail(
    actor: ErpAccountIdentity,
    employeeId: number,
    month: string,
    requestedBranchId?: number,
  ) {
    const { branchId } = await dependencies.resolveBranchContext(actor, requestedBranchId);
    const detail = await dependencies.repository.detail(branchId, employeeId, month);
    if (!detail) throw new CommissionError('COMMISSION_NOT_FOUND');
    return detail;
  },

  async createPayout(
    actor: ErpAccountIdentity,
    employeeId: number,
    month: string,
    input: CommissionPayoutCreate,
  ) {
    const { branchId, accountId } = await dependencies.resolveBranchContext(actor, input.branchId);
    if (actor.role === 'cashier' && !await dependencies.repository.detail(branchId, employeeId, month)) {
      throw new CommissionError('COMMISSION_EMPLOYEE_NOT_FOUND');
    }
    const result = await dependencies.repository.createPayout({
      branchId,
      accountId,
      employeeId,
      month,
      amount: input.amount,
      ...(input.reason === undefined ? {} : { reason: input.reason }),
    });
    if (result.kind !== 'success') {
      throw new CommissionError(payoutFailureCodes[result.kind]);
    }
    return { payout: result.payout, summary: result.summary };
  },

  selfService: {
    getMonthlySummary(employeeId: number, month: string) {
      return dependencies.repository.summary(employeeId, month);
    },
  } satisfies EmployeeCommissionCapability,
});

export type CommissionService = ReturnType<typeof createCommissionService>;
