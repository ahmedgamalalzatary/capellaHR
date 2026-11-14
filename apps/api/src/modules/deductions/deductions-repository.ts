import type { ListDeductionsQuery } from '@capella/contracts';
import { branches, deductions, employeeBranchAssignments, employees, payrollMonths } from '@capella/database/schema';
import { and, asc, count, desc, eq, or, sql } from 'drizzle-orm';

import {
  adjustmentLockState,
  createFinancialContext,
  employeeInactiveSql,
  type Database,
  type Executor,
  isFinalized,
  lockEmployee,
  resolveAdjustmentAmount,
  writeFinancialAudit,
} from '../payroll/financial-repository-helpers.js';
import { calendarMonthInTimeZone, payrollMonthStart } from '../payroll/payroll-domain.js';
import type { DeductionRecord, DeductionRepository } from './deductions-service.js';
import { branchIdAt } from '../../shared/database/branch-id-at.js';

const { branchId: branchIdAtCreation, assignment: assignmentAtCreation } = branchIdAt(
  employeeBranchAssignments, deductions.employeeId, deductions.createdAt,
);
const fields = {
  id: deductions.id, employeeId: deductions.employeeId, employeeCode: employees.employeeCode,
  employeeName: employees.fullName, branchId: branchIdAtCreation, branchName: branches.name,
  payrollMonth: deductions.payrollMonth, amount: deductions.amount, reason: deductions.reason,
  days: deductions.days, baseSalarySnapshot: deductions.baseSalarySnapshot,
  employeeDeletedAt: employees.deletedAt,
  createdAt: deductions.createdAt, updatedAt: deductions.updatedAt,
};
const rawFind = async (executor: Executor, id: number) => (
  await executor.select(fields).from(deductions)
    .innerJoin(employees, eq(employees.id, deductions.employeeId))
    .leftJoin(employeeBranchAssignments, assignmentAtCreation)
    .innerJoin(branches, eq(branches.id, branchIdAtCreation))
    .where(eq(deductions.id, id)).limit(1)
)[0] ?? null;
const expose = (record: Awaited<ReturnType<typeof rawFind>>): DeductionRecord | null => record
  ? { ...record, payrollMonth: record.payrollMonth.slice(0, 7) } : null;
const findRecord = async (executor: Executor, id: number) => expose(await rawFind(executor, id));

/** Sort for the list; the id breaks ties so a page never reshuffles between requests. */
const listOrder = (query: ListDeductionsQuery) => {
  const direction = query.orderDir === undefined
    ? (query.orderBy === undefined || query.orderBy === 'month' || query.orderBy === 'amount' ? desc : asc)
    : query.orderDir === 'desc' ? desc : asc;
  const column = {
    month: sql`${deductions.payrollMonth}`,
    code: sql`${employees.employeeCode}`,
    name: sql`${employees.fullName}`,
    branch: sql`${branches.name}`,
    amount: sql`${deductions.amount}`,
  }[query.orderBy ?? 'month'];
  return [direction(column), direction(deductions.id)];
};

export const createDrizzleDeductionRepository = (
  database: Database,
  options: { now?: () => Date; timeZone?: string } = {},
): DeductionRepository => {
  const context = createFinancialContext(options.now, options.timeZone);
  const timeZone = options.timeZone ?? 'Africa/Cairo';
  return {
    create(input) {
      return database.transaction(async (transaction) => {
        const employee = await lockEmployee(transaction, input.employeeId);
        if (!employee) return { kind: 'employee_not_found' as const };
        if (employee.deletedAt || employee.employmentStatus === 'inactive') return { kind: 'employee_deleted' as const };
        if (input.payrollMonth < calendarMonthInTimeZone(employee.createdAt, timeZone)) return { kind: 'ineligible_month' as const };
        if (input.payrollMonth > context.currentMonth()) return { kind: 'future_month' as const };
        if (await isFinalized(transaction, input.employeeId, input.payrollMonth)) return { kind: 'finalized' as const };
        const priced = await resolveAdjustmentAmount(transaction, employee, input);
        const at = context.now();
        const inserted = await transaction.insert(deductions).values({
          employeeId: input.employeeId, payrollMonth: payrollMonthStart(input.payrollMonth),
          amount: priced.amount, reason: input.reason,
          days: priced.days, baseSalarySnapshot: priced.baseSalarySnapshot,
          createdAt: at, updatedAt: at,
        });
        const id = Number(inserted[0].insertId);
        const record = (await findRecord(transaction, id))!;
        await writeFinancialAudit(transaction, { entityType: 'deduction', entityId: id, action: 'create', afterState: record, createdAt: at });
        return { kind: 'success' as const, record };
      });
    },
    findById(id) { return findRecord(database, id); },
    async list(query: ListDeductionsQuery) {
      const filters = [];
      if (query.employeeId !== undefined) filters.push(eq(deductions.employeeId, query.employeeId));
      if (query.branchId !== undefined) filters.push(eq(branchIdAtCreation, query.branchId));
      if (query.payrollMonth !== undefined) filters.push(eq(deductions.payrollMonth, payrollMonthStart(query.payrollMonth)));
      if (query.search !== undefined) filters.push(or(
        sql`locate(${query.search}, ${employees.fullName}) > 0`,
        sql`locate(${query.search}, cast(${employees.employeeCode} as char)) > 0`,
      )!);
      const where = filters.length ? and(...filters) : undefined;
      const rows = await database.select({
        ...fields,
        employeeInactive: employeeInactiveSql,
        payrollFinalized: sql<number>`exists (
          select 1 from ${payrollMonths}
          where ${payrollMonths.employeeId} = ${deductions.employeeId}
            and ${payrollMonths.payrollMonth} = ${deductions.payrollMonth}
        )`,
      }).from(deductions)
        .innerJoin(employees, eq(employees.id, deductions.employeeId))
        .leftJoin(employeeBranchAssignments, assignmentAtCreation)
        .innerJoin(branches, eq(branches.id, branchIdAtCreation))
        .where(where).orderBy(...listOrder(query))
        .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
      const totals = await database.select({ value: count(), amount: sql<string>`coalesce(sum(${deductions.amount}), 0)` }).from(deductions)
        .innerJoin(employees, eq(employees.id, deductions.employeeId))
        .leftJoin(employeeBranchAssignments, assignmentAtCreation).where(where);
      return {
        items: rows.map(({ employeeInactive, payrollFinalized, ...row }) => ({
          ...expose(row)!, ...adjustmentLockState({ employeeInactive, payrollFinalized }),
        })),
        total: totals[0]?.value ?? 0,
        // Sum of every record the filters match, across all pages.
        amountTotal: Number(totals[0]?.amount ?? 0).toFixed(2),
      };
    },
    async update(id, input) {
      const owner = (await database.select({ employeeId: deductions.employeeId }).from(deductions).where(eq(deductions.id, id)).limit(1))[0];
      if (!owner) return { kind: 'not_found' as const };
      return database.transaction(async (transaction) => {
        const employee = await lockEmployee(transaction, owner.employeeId);
        if (!employee) return { kind: 'not_found' as const };
        const current = await rawFind(transaction, id);
        if (!current) return { kind: 'not_found' as const };
        if (employee.deletedAt || employee.employmentStatus === 'inactive') return { kind: 'employee_deleted' as const };
        const currentMonth = current.payrollMonth.slice(0, 7);
        if (await isFinalized(transaction, employee.id, currentMonth)) return { kind: 'finalized' as const };
        const targetMonth = input.payrollMonth ?? currentMonth;
        if (targetMonth < calendarMonthInTimeZone(employee.createdAt, timeZone)) return { kind: 'ineligible_month' as const };
        if (targetMonth > context.currentMonth()) return { kind: 'future_month' as const };
        if (await isFinalized(transaction, employee.id, targetMonth)) return { kind: 'finalized' as const };
        const before = expose(current)!;
        // A day-priced deduction belongs to the month it was priced in, so moving it to
        // another month re-derives the amount from the stored day count against that
        // month's workday count rather than carrying a stale figure across.
        const repriced = await resolveAdjustmentAmount(transaction, employee, {
          payrollMonth: targetMonth,
          ...(input.days !== undefined
            ? { days: input.days }
            : input.amount !== undefined
              ? { amount: input.amount }
              // Neither given: keep whatever the row was priced under, in the new month.
              : current.days !== null
                ? { days: current.days }
                : { amount: current.amount }),
        });
        await transaction.update(deductions).set({
          amount: repriced.amount,
          days: repriced.days,
          baseSalarySnapshot: repriced.baseSalarySnapshot,
          ...(input.payrollMonth === undefined ? {} : { payrollMonth: payrollMonthStart(input.payrollMonth) }),
          reason: input.reason,
          updatedAt: context.now(),
        }).where(eq(deductions.id, id));
        const record = (await findRecord(transaction, id))!;
        await writeFinancialAudit(transaction, { entityType: 'deduction', entityId: id, action: 'update', beforeState: before, afterState: record, createdAt: context.now() });
        return { kind: 'success' as const, record };
      });
    },
    async remove(id) {
      const owner = (await database.select({ employeeId: deductions.employeeId }).from(deductions).where(eq(deductions.id, id)).limit(1))[0];
      if (!owner) return { kind: 'not_found' as const };
      return database.transaction(async (transaction) => {
        const employee = await lockEmployee(transaction, owner.employeeId);
        const current = await rawFind(transaction, id);
        if (!employee || !current) return { kind: 'not_found' as const };
        if (employee.deletedAt || employee.employmentStatus === 'inactive') return { kind: 'employee_deleted' as const };
        if (await isFinalized(transaction, employee.id, current.payrollMonth.slice(0, 7))) return { kind: 'finalized' as const };
        const before = expose(current)!;
        await transaction.delete(deductions).where(eq(deductions.id, id));
        await writeFinancialAudit(transaction, { entityType: 'deduction', entityId: id, action: 'delete', beforeState: before, createdAt: context.now() });
        return { kind: 'success' as const };
      });
    },
  };
};
