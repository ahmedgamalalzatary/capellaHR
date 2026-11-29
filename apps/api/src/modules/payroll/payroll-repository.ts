import type { ListPayrollMonthsQuery, PayrollFinalizationIssue } from '@capella/contracts';
import {
  advanceInstallments,
  bonuses,
  branches,
  deductions,
  employeeDeactivationAdjustments,
  employeeBranchAssignments,
  employeeEmploymentPeriods,
  employeeSalaryPeriods,
  employees,
  erpCommissionPayrollInputs,
  erpCommissionPayouts,
  erpPostPayrollDeductions,
  payrollMonths,
} from '@capella/database/schema';
import { and, asc, desc, eq, gte, inArray, lt, lte, notExists, or, sql } from 'drizzle-orm';

import {
  calculatePayroll,
  addPayrollMonths,
  calendarMonthInTimeZone,
  isPayrollSnapshotAmount,
  payrollMonthStart,
  settleCommission,
  splitAttendanceDeduction,
  payrollEvidenceTimestamp,
} from './payroll-domain.js';
import {
  createFinancialContext,
  type Database,
  type Executor,
  isFinalized,
  lockEmployee,
  type Transaction,
  writeFinancialAudit,
} from './financial-repository-helpers.js';
import type {
  BaseSalaryRecord,
  PayrollAttendanceGateway,
  PayrollListItem,
  PayrollRecord,
  PayrollRepository,
} from './payroll-service.js';
import { employmentMonthIsActive } from '../employees/employment-period.js';
import { PayrollError } from './payroll-service.js';

const salaryFields = {
  employeeId: employees.id, employeeCode: employees.employeeCode, employeeName: employees.fullName,
  branchId: employees.branchId, branchName: branches.name, amount: employees.monthlyBaseSalary,
  deletedAt: employees.deletedAt,
};
const findSalary = async (executor: Executor, employeeId: number): Promise<BaseSalaryRecord | null> => (
  await executor.select(salaryFields).from(employees)
    .innerJoin(branches, eq(branches.id, employees.branchId))
    .where(eq(employees.id, employeeId)).limit(1)
)[0] ?? null;

const payrollFields = {
  id: payrollMonths.id, employeeId: payrollMonths.employeeId,
  employeeCode: employees.employeeCode, employeeName: employees.fullName,
  branchId: employees.branchId,
  payrollMonth: payrollMonths.payrollMonth, status: payrollMonths.status,
  baseSalary: payrollMonths.baseSalary, proratedBase: payrollMonths.proratedBase,
  overtimeAmount: payrollMonths.overtimeAmount, bonusAmount: payrollMonths.bonusAmount,
  commissionAmount: payrollMonths.commissionAmount,
  commissionPaidAmount: payrollMonths.commissionPaidAmount,
  commissionCarryAmount: payrollMonths.commissionCarryAmount,
  attendanceDeductionAmount: payrollMonths.attendanceDeductionAmount,
  manualDeductionAmount: payrollMonths.manualDeductionAmount,
  commissionDeductionAmount: payrollMonths.commissionDeductionAmount,
  advanceAmount: payrollMonths.advanceAmount, priorNegativeCarry: payrollMonths.priorNegativeCarry,
  deactivationAdjustmentAmount: payrollMonths.deactivationAdjustmentAmount,
  netSalary: payrollMonths.netSalary, eligibleWorkdays: payrollMonths.eligibleWorkdays,
  fullMonthWorkdays: payrollMonths.fullMonthWorkdays, requiredMinutes: payrollMonths.requiredMinutes,
  overtimeMinutes: payrollMonths.overtimeMinutes, shortageMinutes: payrollMonths.shortageMinutes,
  absenceMinutes: payrollMonths.absenceMinutes,
  attendanceSummary: payrollMonths.attendanceSummary,
  finalizedAt: payrollMonths.finalizedAt,
};
const assignmentAtFinalization = (
  assignments: Array<{
    branchId: number;
    effectiveFrom: Date;
    effectiveTo: Date | null;
  }>,
  payrollMonth: string,
  timeZone: string,
) => {
  const month = calendarMonthInTimeZone(new Date(`${payrollMonth.slice(0, 10)}T12:00:00.000Z`), timeZone);
  return assignments.find((assignment) => (
    calendarMonthInTimeZone(assignment.effectiveFrom, timeZone) <= month
    && (assignment.effectiveTo === null || calendarMonthInTimeZone(assignment.effectiveTo, timeZone) > month)
  ));
};
const exposeFinalized = (row: Awaited<ReturnType<typeof rawFinalized>>): PayrollRecord | null => row
  ? {
    ...row, ...splitAttendanceDeduction(row),
    payrollMonth: row.payrollMonth.slice(0, 7), status: 'finalized',
  } : null;
const rawFinalized = async (executor: Executor, employeeId: number, month: string, timeZone: string) => {
  const row = (await executor.select(payrollFields).from(payrollMonths)
    .innerJoin(employees, eq(employees.id, payrollMonths.employeeId))
    .where(and(eq(payrollMonths.employeeId, employeeId), eq(payrollMonths.payrollMonth, payrollMonthStart(month))))
    .limit(1))[0];
  if (!row) return null;
  const assignments = await executor.select({
    branchId: employeeBranchAssignments.branchId,
    effectiveFrom: employeeBranchAssignments.effectiveFrom,
    effectiveTo: employeeBranchAssignments.effectiveTo,
  }).from(employeeBranchAssignments).where(eq(employeeBranchAssignments.employeeId, employeeId));
  const branchId = assignmentAtFinalization(assignments, row.payrollMonth, timeZone)?.branchId ?? row.branchId;
  const branchName = (await executor.select({ name: branches.name }).from(branches)
    .where(eq(branches.id, branchId)).limit(1))[0]?.name ?? '';
  return { ...row, branchId, branchName };
};

const sumAmount = async (
  executor: Executor,
  table: typeof bonuses | typeof deductions | typeof advanceInstallments
    | typeof employeeDeactivationAdjustments | typeof erpCommissionPayrollInputs
    | typeof erpPostPayrollDeductions,
  employeeId: number,
  month: string,
) => (await executor.select({ value: sql<string>`coalesce(sum(${table.amount}), 0.00)` })
  .from(table).where(and(
    eq(table.employeeId, employeeId), eq(table.payrollMonth, payrollMonthStart(month)),
  )))[0]?.value ?? '0.00';

const sumCommissionPayouts = async (
  executor: Executor,
  employeeId: number,
  month: string,
) => (await executor.select({ value: sql<string>`coalesce(sum(${erpCommissionPayouts.amount}), 0.00)` })
  .from(erpCommissionPayouts).where(and(
    eq(erpCommissionPayouts.employeeId, employeeId),
    eq(erpCommissionPayouts.commissionMonth, payrollMonthStart(month)),
  )))[0]?.value ?? '0.00';

const priorCommissionCarry = async (executor: Executor, employeeId: number, month: string, startMonth?: string) => {
  const previous = (await executor.select({
    month: payrollMonths.payrollMonth, carry: payrollMonths.commissionCarryAmount,
  }).from(payrollMonths)
    .where(and(
      eq(payrollMonths.employeeId, employeeId), lt(payrollMonths.payrollMonth, payrollMonthStart(month)),
      ...(startMonth ? [gte(payrollMonths.payrollMonth, payrollMonthStart(startMonth))] : []),
    ))
    .orderBy(desc(payrollMonths.payrollMonth)).limit(1)
  )[0];
  const start = previous ? payrollMonthStart(addPayrollMonths(previous.month.slice(0, 7), 1))
    : startMonth ? payrollMonthStart(startMonth) : undefined;
  const withinOpenMonths = (column: typeof erpCommissionPayrollInputs.payrollMonth) => and(
    eq(erpCommissionPayrollInputs.employeeId, employeeId),
    lt(column, payrollMonthStart(month)),
    ...(start ? [gte(column, start)] : []),
  );
  const [earned, paid, reversals] = await Promise.all([
    executor.select({ month: erpCommissionPayrollInputs.payrollMonth, amount: erpCommissionPayrollInputs.amount })
      .from(erpCommissionPayrollInputs).where(withinOpenMonths(erpCommissionPayrollInputs.payrollMonth)),
    executor.select({ month: erpCommissionPayouts.commissionMonth, amount: erpCommissionPayouts.amount })
      .from(erpCommissionPayouts).where(and(
        eq(erpCommissionPayouts.employeeId, employeeId),
        lt(erpCommissionPayouts.commissionMonth, payrollMonthStart(month)),
        ...(start ? [gte(erpCommissionPayouts.commissionMonth, start)] : []),
      )),
    executor.select({ month: erpPostPayrollDeductions.payrollMonth, amount: erpPostPayrollDeductions.amount })
      .from(erpPostPayrollDeductions).where(and(
        eq(erpPostPayrollDeductions.employeeId, employeeId),
        lt(erpPostPayrollDeductions.payrollMonth, payrollMonthStart(month)),
        ...(start ? [gte(erpPostPayrollDeductions.payrollMonth, start)] : []),
      )),
  ]);
  const months = new Map<string, { earned: bigint; paid: bigint; reversals: bigint }>();
  const rowFor = (key: string) => {
    const existing = months.get(key);
    if (existing) return existing;
    const created = { earned: 0n, paid: 0n, reversals: 0n };
    months.set(key, created);
    return created;
  };
  for (const row of earned) rowFor(row.month).earned += BigInt(row.amount.replace('.', ''));
  for (const row of paid) rowFor(row.month).paid += BigInt(row.amount.replace('.', ''));
  for (const row of reversals) rowFor(row.month).reversals += BigInt(row.amount.replace('.', ''));
  let carry = previous?.carry ?? '0.00';
  for (const [, row] of [...months].sort(([left], [right]) => left.localeCompare(right))) {
    const money = (cents: bigint) => `${cents / 100n}.${String(cents % 100n).padStart(2, '0')}`;
    carry = settleCommission({
      earned: money(row.earned), paid: money(row.paid),
      priorCarry: carry, reversals: money(row.reversals),
    }).carry;
  }
  return carry;
};

const salaryForMonth = async (
  transaction: Transaction,
  employee: NonNullable<Awaited<ReturnType<typeof lockEmployee>>>,
  month: string,
) => (await transaction.select({ amount: employeeSalaryPeriods.baseSalary })
  .from(employeeSalaryPeriods).where(and(
    eq(employeeSalaryPeriods.employeeId, employee.id),
    lte(employeeSalaryPeriods.effectiveMonth, payrollMonthStart(month)),
  )).orderBy(desc(employeeSalaryPeriods.effectiveMonth)).limit(1))[0]?.amount
  ?? employee.monthlyBaseSalary;

const priorCarry = async (transaction: Transaction, employeeId: number, month: string, startMonth?: string) => {
  const previous = (await transaction.select({ netSalary: payrollMonths.netSalary })
    .from(payrollMonths).where(and(
      eq(payrollMonths.employeeId, employeeId), lt(payrollMonths.payrollMonth, payrollMonthStart(month)),
      ...(startMonth ? [gte(payrollMonths.payrollMonth, payrollMonthStart(startMonth))] : []),
    )).orderBy(desc(payrollMonths.payrollMonth)).limit(1))[0]?.netSalary;
  return previous?.startsWith('-') ? previous : '0.00';
};

const branchForMonth = async (
  transaction: Executor,
  employee: { id: number; branchId: number },
  month: string,
  timeZone: string,
) => {
  const assignments = await transaction.select({
    branchId: employeeBranchAssignments.branchId,
    effectiveFrom: employeeBranchAssignments.effectiveFrom,
    effectiveTo: employeeBranchAssignments.effectiveTo,
  }).from(employeeBranchAssignments).where(eq(employeeBranchAssignments.employeeId, employee.id));
  return assignments.find((assignment) => (
    calendarMonthInTimeZone(assignment.effectiveFrom, timeZone) <= month
    && (assignment.effectiveTo === null || calendarMonthInTimeZone(assignment.effectiveTo, timeZone) > month)
  ))?.branchId ?? employee.branchId;
};

type Computed =
  | { kind: 'success'; payroll: PayrollRecord }
  | { kind: 'blocked'; reasons: string[]; missingDates?: string[]; issues?: PayrollFinalizationIssue[] };
const withAttendanceSummary = async (
  payroll: PayrollRecord,
  attendance: PayrollAttendanceGateway,
  transaction: Transaction,
) => {
  if (payroll.attendanceSummary) return payroll;
  const result = await attendance.readPayrollFacts(payroll.employeeId, payroll.payrollMonth, transaction, 'preview');
  const summary = result.kind === 'ready' ? result.facts.attendanceSummary : undefined;
  return summary ? { ...payroll, attendanceSummary: { ...summary, reconstructed: true } } : payroll;
};
const compute = async (
  transaction: Transaction,
  employee: NonNullable<Awaited<ReturnType<typeof lockEmployee>>>,
  month: string,
  attendance: PayrollAttendanceGateway,
  mode: 'preview' | 'inspect' | 'finalize',
  timeZone: string,
  startMonth?: string,
): Promise<Computed> => {
  const existing = exposeFinalized(await rawFinalized(transaction, employee.id, month, timeZone));
  if (existing) return { kind: 'success', payroll: await withAttendanceSummary(existing, attendance, transaction) };
  const attendanceResult = await attendance.readPayrollFacts(employee.id, month, transaction, mode);
  if (attendanceResult.kind === 'blocked') return attendanceResult;
  const [
    baseSalary,
    bonusAmount,
    commissionAmount,
    manualDeductionAmount,
    postPayrollDeductionAmount,
    payoutAmount,
    priorCommissionCarryAmount,
    advanceAmount,
    carry,
    deactivationAdjustmentAmount,
  ] = await Promise.all([
    salaryForMonth(transaction, employee, month),
    sumAmount(transaction, bonuses, employee.id, month),
    sumAmount(transaction, erpCommissionPayrollInputs, employee.id, month),
    sumAmount(transaction, deductions, employee.id, month),
    sumAmount(transaction, erpPostPayrollDeductions, employee.id, month),
    sumCommissionPayouts(transaction, employee.id, month),
    priorCommissionCarry(transaction, employee.id, month, startMonth),
    sumAmount(transaction, advanceInstallments, employee.id, month),
    priorCarry(transaction, employee.id, month, startMonth),
    sumAmount(transaction, employeeDeactivationAdjustments, employee.id, month),
  ]);
  const settledCommission = settleCommission({
    earned: commissionAmount,
    paid: payoutAmount,
    priorCarry: priorCommissionCarryAmount,
    reversals: postPayrollDeductionAmount,
  });
  const commissionDeductionAmount = settledCommission.priorRecovery;
  const commissionPaidAmount = payoutAmount;
  const commissionCarryAmount = settledCommission.carry;
  const calculated = calculatePayroll({
    baseSalary,
    ...attendanceResult.facts,
    bonuses: bonusAmount,
    commission: settledCommission.payable,
    deductions: manualDeductionAmount,
    commissionDeductions: '0.00',
    advances: advanceAmount,
    priorNegativeCarry: carry,
    deactivationAdjustment: deactivationAdjustmentAmount,
  });
  const snapshotAmounts = {
    baseSalary, proratedBase: calculated.proratedBase, overtimeAmount: calculated.overtimeAmount,
    bonusAmount, commissionAmount, commissionPaidAmount, commissionCarryAmount,
    attendanceDeductionAmount: calculated.attendanceDeductionAmount, manualDeductionAmount,
    commissionDeductionAmount, advanceAmount, priorNegativeCarry: carry,
    deactivationAdjustmentAmount, netSalary: calculated.netSalary,
  };
  const issues: PayrollFinalizationIssue[] = [...(attendanceResult.issues ?? [])];
  for (const [field, amount] of Object.entries(snapshotAmounts)) {
    if (!isPayrollSnapshotAmount(amount)) issues.push({
      code: 'PAYROLL_AMOUNT_OUT_OF_RANGE', field, amount, limit: '999999999999.99',
    });
  }
  if (issues.length) {
    return { kind: 'blocked', reasons: [...new Set(issues.map(({ code }) => code))], issues };
  }
  const branchId = await branchForMonth(transaction, employee, month, timeZone);
  const branchName = (await transaction.select({ name: branches.name }).from(branches)
    .where(eq(branches.id, branchId)).limit(1))[0]?.name ?? '';
  return {
    kind: 'success',
    payroll: {
      id: 0, employeeId: employee.id, employeeCode: employee.employeeCode,
      employeeName: employee.fullName, branchId, branchName,
      payrollMonth: month, status: 'open', baseSalary,
      ...calculated, bonusAmount, commissionAmount, commissionPaidAmount, commissionCarryAmount, manualDeductionAmount,
      commissionDeductionAmount, advanceAmount,
      priorNegativeCarry: carry, deactivationAdjustmentAmount, ...attendanceResult.facts,
      ...splitAttendanceDeduction({
        baseSalary, ...attendanceResult.facts,
        absenceMinutes: attendanceResult.facts.absenceMinutes ?? 0,
        attendanceDeductionAmount: calculated.attendanceDeductionAmount,
      }),
      finalizedAt: null,
    },
  };
};

const insertFinalized = async (
  transaction: Transaction,
  payroll: PayrollRecord,
  at: Date,
  timeZone: string,
) => {
  const inserted = await transaction.insert(payrollMonths).values({
    employeeId: payroll.employeeId, payrollMonth: payrollMonthStart(payroll.payrollMonth),
    status: 'finalized', baseSalary: payroll.baseSalary, proratedBase: payroll.proratedBase,
    overtimeAmount: payroll.overtimeAmount, bonusAmount: payroll.bonusAmount,
    commissionAmount: payroll.commissionAmount,
    commissionPaidAmount: payroll.commissionPaidAmount,
    commissionCarryAmount: payroll.commissionCarryAmount,
    attendanceDeductionAmount: payroll.attendanceDeductionAmount,
    manualDeductionAmount: payroll.manualDeductionAmount,
    commissionDeductionAmount: payroll.commissionDeductionAmount,
    advanceAmount: payroll.advanceAmount,
    priorNegativeCarry: payroll.priorNegativeCarry,
    deactivationAdjustmentAmount: payroll.deactivationAdjustmentAmount ?? '0.00',
    netSalary: payroll.netSalary,
    eligibleWorkdays: payroll.eligibleWorkdays, fullMonthWorkdays: payroll.fullMonthWorkdays,
    requiredMinutes: payroll.requiredMinutes, overtimeMinutes: payroll.overtimeMinutes,
    shortageMinutes: payroll.shortageMinutes, absenceMinutes: payroll.absenceMinutes,
    attendanceSummary: payroll.attendanceSummary ?? null,
    finalizedAt: at, createdAt: at, updatedAt: at,
  });
  const id = Number(inserted[0].insertId);
  const stored = exposeFinalized(await rawFinalized(
    transaction, payroll.employeeId, payroll.payrollMonth, timeZone,
  ))!;
  await writeFinancialAudit(transaction, { entityType: 'payroll', entityId: id, action: 'finalize', afterState: stored, createdAt: at });
  return stored;
};

const readEmploymentPeriods = async (
  executor: Executor,
  employee: { id: number; createdAt: Date; deletedAt: Date | null },
) => {
  const storedPeriods = await executor.select({
    activeFrom: employeeEmploymentPeriods.activeFrom,
    activeTo: employeeEmploymentPeriods.activeTo,
  }).from(employeeEmploymentPeriods).where(eq(employeeEmploymentPeriods.employeeId, employee.id));
  return storedPeriods.length
    ? storedPeriods
    : [{ activeFrom: employee.createdAt, activeTo: employee.deletedAt }];
};
const employeeEligibleForMonth = async (
  executor: Executor,
  employee: { id: number; createdAt: Date; deletedAt: Date | null },
  month: string,
  timeZone: string,
  startMonth?: string,
) => {
  if (startMonth && month < startMonth) return false;
  return employmentMonthIsActive(month, await readEmploymentPeriods(executor, employee), timeZone);
};

const employmentPeriodEvidence = async (transaction: Transaction, employeeId: number) => {
  const stored = await transaction.select({
    from: sql<string>`UNIX_TIMESTAMP(${employeeEmploymentPeriods.activeFrom})`,
    to: sql<string | null>`UNIX_TIMESTAMP(${employeeEmploymentPeriods.activeTo})`,
  }).from(employeeEmploymentPeriods).where(eq(employeeEmploymentPeriods.employeeId, employeeId));
  const periods = stored.length ? stored : await transaction.select({
    from: sql<string>`UNIX_TIMESTAMP(${employees.createdAt})`,
    to: sql<string | null>`UNIX_TIMESTAMP(${employees.deletedAt})`,
  }).from(employees).where(eq(employees.id, employeeId));
  return periods.map((period) => ({
    activeFrom: payrollEvidenceTimestamp(period.from)!, activeTo: payrollEvidenceTimestamp(period.to),
  }));
};

const unfinalizedEarlierMonths = async (
  transaction: Transaction,
  employee: NonNullable<Awaited<ReturnType<typeof lockEmployee>>>,
  month: string,
  timeZone: string,
  startMonth?: string,
) => {
  const months: string[] = [];
  let cursor = calendarMonthInTimeZone(employee.createdAt, timeZone);
  if (startMonth && cursor < startMonth) cursor = startMonth;
  while (cursor < month) {
    if (await employeeEligibleForMonth(transaction, employee, cursor, timeZone)
      && !await isFinalized(transaction, employee.id, cursor)) months.push(cursor);
    const [year, monthNumber] = cursor.split('-').map(Number) as [number, number];
    const next = monthNumber === 12 ? [year + 1, 1] : [year, monthNumber + 1];
    cursor = `${next[0]}-${String(next[1]).padStart(2, '0')}`;
  }
  return months;
};

export const createDrizzlePayrollRepository = (
  database: Database,
  options: { now?: () => Date; timeZone?: string; startMonth?: string } = {},
): PayrollRepository => {
  const timeZone = options.timeZone ?? 'Africa/Cairo';
  const startMonth = options.startMonth;
  const context = createFinancialContext(options.now, timeZone);
  // Inspect without attendance writes so one response can explain all applicable failures.
  const inspectFinalization = async (
    transaction: Transaction,
    employee: NonNullable<Awaited<ReturnType<typeof lockEmployee>>>,
    month: string,
  ) => {
    const issues: PayrollFinalizationIssue[] = [];
    if (month >= context.currentMonth()) issues.push({
      code: 'PAYROLL_MONTH_NOT_ENDED', currentMonth: context.currentMonth(),
    });
    const months = await unfinalizedEarlierMonths(transaction, employee, month, timeZone, startMonth);
    if (months.length) issues.push({ code: 'PAYROLL_CHRONOLOGY_CONFLICT', months });
    return issues;
  };
  const identifyIssues = (
    issues: PayrollFinalizationIssue[],
    employee: { id: number; employeeCode: number; fullName: string },
    month: string,
  ) => issues.map((issue) => ({
    ...issue, employeeId: employee.id, employeeCode: employee.employeeCode,
    employeeName: employee.fullName, payrollMonth: month,
  }));
  return {
    getBaseSalary(employeeId) { return findSalary(database, employeeId); },
    findFinalized(employeeId, month) {
      if (startMonth && month < startMonth) return Promise.resolve(null);
      return rawFinalized(database, employeeId, month, timeZone).then(exposeFinalized);
    },
    updateBaseSalary(employeeId, amount, transactionContext) {
      const update = async (transaction: Transaction) => {
        const employee = await lockEmployee(transaction, employeeId);
        if (!employee) return { kind: 'employee_not_found' as const };
        if (employee.deletedAt || employee.employmentStatus === 'inactive') return { kind: 'employee_deleted' as const };
        const at = context.now();
        const creationMonth = calendarMonthInTimeZone(employee.createdAt, timeZone);
        const currentMonth = context.currentMonth();
        await transaction.insert(employeeSalaryPeriods).values({
          employeeId, effectiveMonth: payrollMonthStart(creationMonth), baseSalary: employee.monthlyBaseSalary,
          createdAt: at, updatedAt: at,
        }).onDuplicateKeyUpdate({ set: { updatedAt: at } });
        await transaction.insert(employeeSalaryPeriods).values({
          employeeId, effectiveMonth: payrollMonthStart(currentMonth), baseSalary: amount,
          createdAt: at, updatedAt: at,
        }).onDuplicateKeyUpdate({ set: { baseSalary: amount, updatedAt: at } });
        await transaction.update(employees).set({ monthlyBaseSalary: amount, updatedAt: at })
          .where(eq(employees.id, employeeId));
        const salary = (await findSalary(transaction, employeeId))!;
        await writeFinancialAudit(transaction, {
          entityType: 'salary', entityId: employeeId, action: 'update',
          beforeState: { amount: employee.monthlyBaseSalary }, afterState: salary, createdAt: at,
        });
        return { kind: 'success' as const, salary };
      };
      return transactionContext === undefined
        ? database.transaction(update)
        : update(transactionContext as Transaction);
    },
    async list(query: ListPayrollMonthsQuery, attendance) {
      if (startMonth && query.month < startMonth) return { kind: 'success' as const, items: [], total: 0 };
      if (query.month > context.currentMonth()) return { kind: 'month_not_ended' as const };
      const filters = [];
      if (query.employeeId !== undefined) filters.push(eq(employees.id, query.employeeId));
      if (query.search !== undefined) filters.push(or(
        sql`locate(${query.search}, ${employees.fullName}) > 0`,
        sql`locate(${query.search}, cast(${employees.employeeCode} as char)) > 0`,
      )!);
      const where = filters.length ? and(...filters) : undefined;
      const candidates = await database.select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        branchId: employees.branchId,
        createdAt: employees.createdAt,
        deletedAt: employees.deletedAt,
      }).from(employees).where(where).orderBy(asc(employees.employeeCode));
      const eligible = [];
      for (const employee of candidates) {
        if (await employeeEligibleForMonth(database, employee, query.month, timeZone, startMonth)) eligible.push(employee);
      }
      const matching: PayrollListItem[] = [];
      for (const row of eligible) {
        const result = await this.preview(row.id, query.month, attendance);
        if (result.kind === 'success') {
          if (query.branchId === undefined || result.payroll.branchId === query.branchId) {
            matching.push({ ...result.payroll, state: 'ready' });
          }
        }
        else if (result.kind === 'blocked') {
          const branchId = await branchForMonth(database, row, query.month, timeZone);
          if (query.branchId !== undefined && branchId !== query.branchId) continue;
          const branchName = (await database.select({ name: branches.name }).from(branches)
            .where(eq(branches.id, branchId)).limit(1))[0]?.name ?? '';
          matching.push({
            state: 'blocked',
            employeeId: row.id,
            employeeCode: row.employeeCode,
            employeeName: row.fullName,
            branchId,
            branchName,
            payrollMonth: query.month,
            blockers: result.reasons,
            missingAttendanceDates: result.missingDates ?? [],
            ...(result.issues ? { issues: result.issues } : {}),
          });
        }
      }
      const filtered = query.status === undefined ? matching : matching.filter((item) => (
        query.status === 'blocked' ? item.state === 'blocked' : item.state !== 'blocked' && item.status === query.status
      ));
      // Signed cents: a net salary can be negative when an earlier shortfall carries over.
      const cents = (amount: string) => {
        const negative = amount.startsWith('-');
        const [whole = '0', fraction = ''] = (negative ? amount.slice(1) : amount).split('.');
        const value = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, '0').slice(0, 2));
        return negative ? -value : value;
      };
      const direction = query.orderDir === 'desc' ? -1 : 1;
      const key = query.orderBy ?? 'code';
      const compare = (left: PayrollListItem, right: PayrollListItem): number => {
        if (key === 'name') return left.employeeName.localeCompare(right.employeeName, 'ar');
        if (key === 'branch') return left.branchName.localeCompare(right.branchName, 'ar');
        if (key === 'net') {
          // A blocked row has no net yet; it always sorts after the computed ones.
          if (left.state === 'blocked' || right.state === 'blocked') {
            return (left.state === 'blocked' ? 1 : 0) - (right.state === 'blocked' ? 1 : 0);
          }
          const difference = cents(left.netSalary) - cents(right.netSalary);
          return difference === BigInt(0) ? 0 : difference > BigInt(0) ? 1 : -1;
        }
        return left.employeeCode - right.employeeCode;
      };
      const sorted = [...filtered].sort((left, right) => {
        const blockedLast = key === 'net' && (left.state === 'blocked') !== (right.state === 'blocked');
        const primary = blockedLast ? compare(left, right) : compare(left, right) * direction;
        return primary || left.employeeCode - right.employeeCode;
      });
      const net = sorted.reduce((sum, item) => (item.state === 'blocked' ? sum : sum + cents(item.netSalary)), BigInt(0));
      const negative = net < BigInt(0);
      const absolute = negative ? -net : net;
      return {
        kind: 'success' as const,
        items: sorted.slice((query.page - 1) * query.pageSize, query.page * query.pageSize),
        total: sorted.length,
        netTotal: `${negative ? '-' : ''}${absolute / BigInt(100)}.${(absolute % BigInt(100)).toString().padStart(2, '0')}`,
      };
    },
    preview(employeeId, month, attendance) {
      return database.transaction(async (transaction) => {
        const employee = await lockEmployee(transaction, employeeId);
        if (!employee) return { kind: 'employee_not_found' as const };
        if (!await employeeEligibleForMonth(transaction, employee, month, timeZone, startMonth)) return { kind: 'month_not_eligible' as const };
        if (month > context.currentMonth()) return { kind: 'month_not_ended' as const };
        const result = await compute(transaction, employee, month, attendance, 'preview', timeZone, startMonth);
        return result;
      });
    },
    async previewInContext(employeeId, month, attendance, transactionContext) {
      const transaction = transactionContext as Transaction;
      const employee = (await transaction.select({
        id: employees.id,
        employeeCode: employees.employeeCode,
        fullName: employees.fullName,
        branchId: employees.branchId,
        monthlyBaseSalary: employees.monthlyBaseSalary,
        employmentStatus: employees.employmentStatus,
        createdAt: employees.createdAt,
        deletedAt: employees.deletedAt,
      }).from(employees).where(eq(employees.id, employeeId)).limit(1))[0];
      if (!employee) return { kind: 'employee_not_found' };
      if (!await employeeEligibleForMonth(transaction, employee, month, timeZone, startMonth)) return { kind: 'month_not_eligible' };
      if (month > context.currentMonth()) return { kind: 'month_not_ended' };
      return compute(transaction, employee, month, attendance, 'preview', timeZone, startMonth);
    },
    finalize(employeeId, month, attendance) {
      return database.transaction(async (transaction) => {
        const employee = await lockEmployee(transaction, employeeId);
        if (!employee) return { kind: 'employee_not_found' as const, issues: [{ code: 'PAYROLL_EMPLOYEE_NOT_FOUND', employeeId, payrollMonth: month }] };
        if (!await employeeEligibleForMonth(transaction, employee, month, timeZone, startMonth)) return {
          kind: 'month_not_eligible' as const,
          issues: identifyIssues([{
            code: 'PAYROLL_MONTH_NOT_ELIGIBLE', startMonth,
            employmentPeriods: await employmentPeriodEvidence(transaction, employeeId),
          }], employee, month),
        };
        const finalized = await rawFinalized(transaction, employeeId, month, timeZone);
        if (finalized) {
          const stored = (await transaction.select({ at: sql<string>`UNIX_TIMESTAMP(${payrollMonths.finalizedAt})` })
            .from(payrollMonths).where(and(eq(payrollMonths.employeeId, employeeId), eq(payrollMonths.payrollMonth, payrollMonthStart(month)))).limit(1))[0]!;
          return {
          kind: 'already_finalized' as const,
          issues: identifyIssues([{ code: 'PAYROLL_ALREADY_FINALIZED', finalizedAt: payrollEvidenceTimestamp(stored.at) ?? undefined }], employee, month),
        };
        }
        const issues = await inspectFinalization(transaction, employee, month);
        const inspected = await compute(transaction, employee, month, attendance, 'inspect', timeZone, startMonth);
        if (inspected.kind === 'blocked') issues.push(...(inspected.issues ?? inspected.reasons.map((code) => ({ code }))));
        const identified = identifyIssues(issues, employee, month);
        if (issues.some(({ code }) => code === 'PAYROLL_MONTH_NOT_ENDED')) return { kind: 'month_not_ended' as const, issues: identified };
        if (issues.some(({ code }) => code === 'PAYROLL_CHRONOLOGY_CONFLICT')) return { kind: 'chronology_conflict' as const, issues: identified };
        if (issues.length) return { kind: 'blocked' as const, reasons: [...new Set(issues.map(({ code }) => code))], issues: identified };
        const result = await compute(transaction, employee, month, attendance, 'finalize', timeZone, startMonth);
        if (result.kind === 'blocked') return result;
        return {
          kind: 'success' as const,
          payroll: await insertFinalized(transaction, result.payroll, context.now(), timeZone),
        };
      });
    },
    finalizeBranch(branchId, month, attendance) {
      return database.transaction(async (transaction) => {
        const branch = (await transaction.select({ id: branches.id }).from(branches)
          .where(eq(branches.id, branchId)).for('update').limit(1))[0];
        if (!branch) return { kind: 'branch_not_found' as const };
        if (startMonth && month < startMonth) return { kind: 'month_not_eligible' as const };
        const assignmentRows = await transaction.select({
          employeeId: employeeBranchAssignments.employeeId,
          effectiveFrom: employeeBranchAssignments.effectiveFrom,
          effectiveTo: employeeBranchAssignments.effectiveTo,
        }).from(employeeBranchAssignments).where(eq(employeeBranchAssignments.branchId, branchId));
        const assignedEmployeeIds = assignmentRows.filter((assignment) => (
          calendarMonthInTimeZone(assignment.effectiveFrom, timeZone) <= month
          && (assignment.effectiveTo === null || calendarMonthInTimeZone(assignment.effectiveTo, timeZone) > month)
        )).map((assignment) => assignment.employeeId);
        const legacyEmployeeRows = await transaction.select({ id: employees.id }).from(employees)
          .where(and(
            eq(employees.branchId, branchId),
            notExists(transaction.select({ id: employeeBranchAssignments.id })
              .from(employeeBranchAssignments)
              .where(eq(employeeBranchAssignments.employeeId, employees.id))),
          ));
        const targetEmployeeIds = [...new Set([
          ...assignedEmployeeIds,
          ...legacyEmployeeRows.map(({ id }) => id),
        ])];
        const employeeRows = targetEmployeeIds.length
          ? await transaction.select({ id: employees.id }).from(employees)
            .where(inArray(employees.id, targetEmployeeIds)).orderBy(asc(employees.id)).for('update')
          : [];
        const existingPayrolls: PayrollRecord[] = [];
        const pendingEmployees: Array<NonNullable<Awaited<ReturnType<typeof lockEmployee>>>> = [];
        const reasons: string[] = [];
        const issues: PayrollFinalizationIssue[] = [];
        for (const row of employeeRows) {
          const employee = await lockEmployee(transaction, row.id);
          if (!employee) continue;
          if (!await employeeEligibleForMonth(transaction, employee, month, timeZone, startMonth)) continue;
          const existing = exposeFinalized(await rawFinalized(transaction, row.id, month, timeZone));
          if (existing) {
            existingPayrolls.push(await withAttendanceSummary(existing, attendance, transaction));
            continue;
          }
          const employeeIssues = await inspectFinalization(transaction, employee, month);
          const result = await compute(transaction, employee, month, attendance, 'inspect', timeZone, startMonth);
          if (result.kind === 'blocked') employeeIssues.push(...(result.issues ?? result.reasons.map((code) => ({ code }))));
          issues.push(...identifyIssues(employeeIssues, employee, month));
          reasons.push(...[...new Set(employeeIssues.map(({ code }) => code))].map((code) => `${row.id}:${code}`));
          pendingEmployees.push(employee);
        }
        if (month >= context.currentMonth()) return {
          kind: 'month_not_ended' as const,
          issues: issues.length ? issues : [{ code: 'PAYROLL_MONTH_NOT_ENDED', payrollMonth: month, currentMonth: context.currentMonth() }],
        };
        if (reasons.length) return { kind: 'blocked' as const, reasons, issues };
        const payrolls: PayrollRecord[] = [...existingPayrolls];
        const at = context.now();
        for (const employee of pendingEmployees) {
          const result = await compute(transaction, employee, month, attendance, 'finalize', timeZone, startMonth);
          // An unexpected late blocker must roll back earlier attendance/payroll writes too.
          if (result.kind === 'blocked') throw new PayrollError('PAYROLL_BLOCKED', 'تعذر اعتماد رواتب الفرع',
            result.reasons.map((code) => `${employee.id}:${code}`),
            identifyIssues(result.issues ?? result.reasons.map((code) => ({ code })), employee, month));
          payrolls.push(await insertFinalized(transaction, result.payroll, at, timeZone));
        }
        return { kind: 'success' as const, payrolls };
      });
    },
    isFinalized(employeeId, attendanceDate, transactionContext) {
      return isFinalized((transactionContext as Transaction | undefined) ?? database, employeeId, attendanceDate.slice(0, 7));
    },
  };
};
