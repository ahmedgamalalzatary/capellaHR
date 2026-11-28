import type { ListPayrollMonthsQuery, PayrollFinalizationIssue, UpdateBaseSalaryInput } from '@capella/contracts';
import type { PayrollAttendanceSummary } from '@capella/database/schema';

export type BaseSalaryRecord = {
  employeeId: number;
  employeeCode: number;
  employeeName: string;
  branchId: number;
  branchName: string;
  amount: string;
  deletedAt: Date | null;
};

export type PayrollRecord = {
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
  deactivationAdjustmentAmount?: string;
  netSalary: string;
  eligibleWorkdays: number;
  fullMonthWorkdays: number;
  requiredMinutes: number;
  overtimeMinutes: number;
  shortageMinutes: number;
  /** The absent-day part of `shortageMinutes`; the rest is hours short on days worked. */
  absenceMinutes: number;
  absenceDeductionAmount: string;
  workShortageMinutes: number;
  workShortageDeductionAmount: string;
  attendanceSummary?: PayrollAttendanceSummary | null;
  finalizedAt: Date | null;
};

type PayrollAttendanceFacts = {
  fullMonthWorkdays: number;
  eligibleWorkdays: number;
  requiredMinutes: number;
  overtimeMinutes: number;
  shortageMinutes: number;
  /** The absent-day part of `shortageMinutes`; none when left out. */
  absenceMinutes?: number;
  attendanceSummary?: PayrollAttendanceSummary;
};
export type PayrollTransactionContext = unknown;
export interface PayrollAttendanceGateway {
  readPayrollFacts(
    employeeId: number,
    payrollMonth: string,
    context: PayrollTransactionContext,
    mode: 'preview' | 'inspect' | 'finalize',
  ): Promise<
    | { kind: 'ready'; facts: PayrollAttendanceFacts; issues?: PayrollFinalizationIssue[] }
    | { kind: 'blocked'; reasons: string[]; missingDates?: string[]; issues?: PayrollFinalizationIssue[] }
  >;
}

export type BlockedPayrollRecord = {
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
};
export type PayrollListItem = (PayrollRecord & { state: 'ready' }) | BlockedPayrollRecord;

export type PayrollResult =
  | { kind: 'success'; payroll: PayrollRecord }
  | { kind: 'employee_not_found' | 'month_not_eligible' | 'month_not_ended' | 'already_finalized' | 'chronology_conflict'; issues?: PayrollFinalizationIssue[] }
  | { kind: 'blocked'; reasons: string[]; missingDates?: string[]; issues?: PayrollFinalizationIssue[] };
type PayrollListResult =
  | { kind: 'success'; items: PayrollListItem[]; total: number; netTotal?: string }
  | { kind: 'month_not_ended' }
  | { kind: 'blocked'; reasons: string[] };
type BranchPayrollResult =
  | { kind: 'success'; payrolls: PayrollRecord[] }
  | { kind: 'branch_not_found' | 'month_not_eligible' | 'month_not_ended' | 'already_finalized' | 'chronology_conflict'; issues?: PayrollFinalizationIssue[] }
  | { kind: 'blocked'; reasons: string[]; missingDates?: string[]; issues?: PayrollFinalizationIssue[] };

export interface PayrollRepository {
  getBaseSalary(employeeId: number): Promise<BaseSalaryRecord | null>;
  findFinalized(employeeId: number, month: string): Promise<PayrollRecord | null>;
  updateBaseSalary(employeeId: number, amount: string, context?: PayrollTransactionContext): Promise<
    { kind: 'success'; salary: BaseSalaryRecord } | { kind: 'employee_not_found' | 'employee_deleted' }
  >;
  list(query: ListPayrollMonthsQuery, attendance: PayrollAttendanceGateway): Promise<PayrollListResult>;
  preview(employeeId: number, month: string, attendance: PayrollAttendanceGateway): Promise<PayrollResult>;
  previewInContext(
    employeeId: number,
    month: string,
    attendance: PayrollAttendanceGateway,
    context: PayrollTransactionContext,
  ): Promise<PayrollResult>;
  finalize(employeeId: number, month: string, attendance: PayrollAttendanceGateway): Promise<PayrollResult>;
  finalizeBranch(branchId: number, month: string, attendance: PayrollAttendanceGateway): Promise<BranchPayrollResult>;
  isFinalized(employeeId: number, attendanceDate: string, context?: PayrollTransactionContext): Promise<boolean>;
}

export type PayrollErrorCode =
  | 'PAYROLL_EMPLOYEE_NOT_FOUND'
  | 'PAYROLL_EMPLOYEE_DELETED'
  | 'PAYROLL_ATTENDANCE_UNAVAILABLE'
  | 'PAYROLL_MONTH_NOT_ELIGIBLE'
  | 'PAYROLL_MONTH_NOT_ENDED'
  | 'PAYROLL_ALREADY_FINALIZED'
  | 'PAYROLL_CHRONOLOGY_CONFLICT'
  | 'PAYROLL_BLOCKED'
  | 'PAYROLL_BRANCH_NOT_FOUND';
export class PayrollError extends Error {
  constructor(public readonly code: PayrollErrorCode, message: string, public readonly reasons?: string[], public readonly issues?: PayrollFinalizationIssue[]) {
    super(message);
  }
}

const error = (code: PayrollErrorCode, reasons?: string[], issues?: PayrollFinalizationIssue[]) => new PayrollError(code, ({
  PAYROLL_EMPLOYEE_NOT_FOUND: 'الموظف غير موجود',
  PAYROLL_EMPLOYEE_DELETED: 'لا يمكن تعديل راتب موظف محذوف',
  PAYROLL_ATTENDANCE_UNAVAILABLE: 'تعذر التحقق من بيانات الحضور للراتب',
  PAYROLL_MONTH_NOT_ELIGIBLE: 'الموظف غير مستحق لراتب في هذا الشهر',
  PAYROLL_MONTH_NOT_ENDED: 'لا يمكن اعتماد الراتب قبل نهاية الشهر',
  PAYROLL_ALREADY_FINALIZED: 'تم اعتماد راتب هذا الشهر نهائيًا',
  PAYROLL_CHRONOLOGY_CONFLICT: 'يجب اعتماد الشهور الأقدم أولًا',
  PAYROLL_BLOCKED: 'تعذر اعتماد الراتب لوجود عوائق',
  PAYROLL_BRANCH_NOT_FOUND: 'الفرع غير موجود',
})[code], reasons, issues);

const unwrap = (result: PayrollResult) => {
  if (result.kind === 'success') return result.payroll;
  if (result.kind === 'employee_not_found') throw error('PAYROLL_EMPLOYEE_NOT_FOUND', undefined, result.issues);
  if (result.kind === 'month_not_eligible') throw error('PAYROLL_MONTH_NOT_ELIGIBLE', undefined, result.issues);
  if (result.kind === 'month_not_ended') throw error('PAYROLL_MONTH_NOT_ENDED', undefined, result.issues);
  if (result.kind === 'already_finalized') throw error('PAYROLL_ALREADY_FINALIZED', undefined, result.issues);
  if (result.kind === 'chronology_conflict') throw error('PAYROLL_CHRONOLOGY_CONFLICT', undefined, result.issues);
  if (result.kind === 'blocked') throw error('PAYROLL_BLOCKED', result.reasons, result.issues);
  throw error('PAYROLL_BLOCKED');
};

export const createPayrollService = (
  repository: PayrollRepository,
  attendance?: PayrollAttendanceGateway,
) => {
  const requireAttendance = () => {
    if (!attendance) throw error('PAYROLL_ATTENDANCE_UNAVAILABLE');
    return attendance;
  };
  return {
    async getBaseSalary(employeeId: number) {
      const salary = await repository.getBaseSalary(employeeId);
      if (!salary) throw error('PAYROLL_EMPLOYEE_NOT_FOUND');
      return salary;
    },
    async updateBaseSalary(employeeId: number, input: UpdateBaseSalaryInput) {
      const result = await repository.updateBaseSalary(employeeId, input.amount);
      if (result.kind === 'success') return result.salary;
      throw error(result.kind === 'employee_deleted' ? 'PAYROLL_EMPLOYEE_DELETED' : 'PAYROLL_EMPLOYEE_NOT_FOUND');
    },
    async list(query: ListPayrollMonthsQuery): Promise<{ items: PayrollListItem[]; total: number; netTotal?: string }> {
      const result = await repository.list(query, requireAttendance());
      if (result.kind === 'success') return { items: result.items, total: result.total, netTotal: result.netTotal ?? '0.00' };
      if (result.kind === 'month_not_ended') throw error('PAYROLL_MONTH_NOT_ENDED');
      throw error('PAYROLL_BLOCKED', result.reasons);
    },
    async preview(employeeId: number, month: string) {
      if (!attendance) {
        const finalized = await repository.findFinalized(employeeId, month);
        if (finalized) return finalized;
        throw error('PAYROLL_ATTENDANCE_UNAVAILABLE');
      }
      return unwrap(await repository.preview(employeeId, month, attendance));
    },
    async finalize(employeeId: number, month: string) {
      return unwrap(await repository.finalize(employeeId, month, requireAttendance()));
    },
    async finalizeBranch(branchId: number, month: string) {
      const result = await repository.finalizeBranch(branchId, month, requireAttendance());
      if (result.kind === 'success') return result.payrolls;
      if (result.kind === 'branch_not_found') throw error('PAYROLL_BRANCH_NOT_FOUND', undefined, result.issues);
      if (result.kind === 'month_not_eligible') throw error('PAYROLL_MONTH_NOT_ELIGIBLE', undefined, result.issues);
      if (result.kind === 'month_not_ended') throw error('PAYROLL_MONTH_NOT_ENDED', undefined, result.issues);
      if (result.kind === 'already_finalized') throw error('PAYROLL_ALREADY_FINALIZED', undefined, result.issues);
      if (result.kind === 'chronology_conflict') throw error('PAYROLL_CHRONOLOGY_CONFLICT', undefined, result.issues);
      if (result.kind === 'blocked') throw error('PAYROLL_BLOCKED', result.reasons, result.issues);
      throw error('PAYROLL_BLOCKED');
    },
    isFinanciallyLocked(employeeId: number, attendanceDate: string, context?: PayrollTransactionContext) {
      return repository.isFinalized(employeeId, attendanceDate, context);
    },
  };
};

export type PayrollService = ReturnType<typeof createPayrollService>;
