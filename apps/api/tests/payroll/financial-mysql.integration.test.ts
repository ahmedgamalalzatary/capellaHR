import { createDatabase } from '@capella/database';
import { employeeDeactivationAdjustments, employeeEmploymentPeriods, employeeOutstandingDebts, employeePendingDeactivations, employeeTerminations } from '@capella/database/schema';
import {
  accounts,
  advanceInstallments,
  advances,
  auditEvents,
  attendanceDailyRecords,
  authSessions,
  bonuses,
  branches,
  deductions,
  deviceHistory,
  devicePairingRequests,
  devices,
  employeeCodeSequence,
  employeeBranchAssignments,
  employeeImages,
  employeePhoneReservations,
  employeeSalaryPeriods,
  employees,
  erpExpenses,
  financialAuditEvents,
  payrollMonths,
} from '@capella/database/schema';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import { createAdvanceModule } from '../../src/modules/advances/index.js';
import { createBonusModule } from '../../src/modules/bonuses/index.js';
import { createDeductionModule } from '../../src/modules/deductions/index.js';
import { createDrizzleEmployeeRepository, createEmployeesModule } from '../../src/modules/employees/index.js';
import { resolveAdjustmentAmount } from '../../src/modules/payroll/financial-repository-helpers.js';
import { createPayrollModule, type PayrollAttendanceGateway } from '../../src/modules/payroll/index.js';

const database = createDatabase(process.env.DATABASE_URL ?? '');
const fixedNow = new Date('2026-07-18T09:00:00.000Z');
const attendance: PayrollAttendanceGateway = {
  readPayrollFacts: async () => ({
    kind: 'ready',
    facts: {
      fullMonthWorkdays: 30,
      eligibleWorkdays: 30,
      requiredMinutes: 18_000,
      overtimeMinutes: 60,
      shortageMinutes: 30,
    },
  }),
};

const ensureAdminAccount = async () => {
  if ((await database.select({ id: accounts.id }).from(accounts).where(eq(accounts.role, 'admin')).limit(1))[0]) {
    return;
  }
  await database.insert(accounts).values({
    username: `advance-admin-${process.pid}`,
    passwordHash: 'unused',
    role: 'admin',
    createdAt: fixedNow,
    updatedAt: fixedNow,
  });
};

const purgeAdvanceExpenses = async () => {
  await database.execute(sql.raw('DROP TRIGGER IF EXISTS `erp_expenses_reject_delete`'));
  await database.update(advances).set({ expenseId: null });
  const advanceNames = inArray(erpExpenses.name, ['advance', 'سلفة']);
  await database.delete(erpExpenses).where(and(advanceNames, eq(erpExpenses.kind, 'reversal')));
  await database.delete(erpExpenses).where(and(advanceNames, sql`${erpExpenses.supersedesId} is not null`));
  await database.delete(erpExpenses).where(advanceNames);
  await database.execute(sql.raw(`CREATE TRIGGER \`erp_expenses_reject_delete\`
BEFORE DELETE ON \`erp_expenses\`
FOR EACH ROW
BEGIN
  SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'ERP expense facts cannot be deleted';
END`));
};

const clear = async () => {
  await database.delete(auditEvents);
  await database.delete(financialAuditEvents);
  await purgeAdvanceExpenses();
  await database.delete(advanceInstallments);
  await database.delete(advances);
  await database.delete(bonuses);
  await database.delete(deductions);
  await database.delete(payrollMonths);
  await database.delete(employeeSalaryPeriods);
  await database.delete(employeeDeactivationAdjustments);
  await database.delete(employeeOutstandingDebts);
  await database.delete(employeePendingDeactivations);
  await database.delete(employeeTerminations);
  await database.delete(attendanceDailyRecords);
  await database.delete(deviceHistory);
  await database.delete(devices);
  await database.delete(devicePairingRequests);
  await database.delete(authSessions);
  await database.delete(employeeImages);
  await database.delete(employeePhoneReservations);
  await database.delete(employeeBranchAssignments);
  await database.delete(employeeEmploymentPeriods);
  await database.delete(employees);
  await database.delete(employeeCodeSequence);
  await database.delete(branches);
};
beforeEach(async () => {
  await clear();
  await ensureAdminAccount();
});
afterAll(clear);

const createBranch = async (name = 'القاهرة') => Number((await database.insert(branches).values({
  name,
  nameNormalized: name.toLowerCase().padEnd(64, '0').slice(0, 64),
  location: 'القاهرة',
  latitude: 30,
  longitude: 31,
  gpsAccuracyMeters: 5,
  attendanceRadiusMeters: 50,
  hasEverBeenReferenced: true,
  createdAt: fixedNow,
  updatedAt: fixedNow,
}))[0].insertId);

const createEmployee = async (
  branchId: number,
  code: number,
  createdAt = new Date('2026-06-01T09:00:00.000Z'),
) => Number((await database.insert(employees).values({
  employeeCode: code,
  fullName: `موظف ${code}`,
  personalPhone: `010${String(code).padStart(8, '0')}`,
  whatsappPhone: `010${String(code).padStart(8, '0')}`,
  pinHash: 'hash',
  credentialVersion: 1,
  age: 30,
  address: 'القاهرة',
  branchId,
  shiftDurationMinutes: 600,
  monthlyBaseSalary: '6000.00',
  createdAt,
  updatedAt: createdAt,
}))[0].insertId);

describe('MySQL-backed salary domain', () => {
  it('starts employee and branch approval in September while requiring September before October', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-07-30T21:25:05.399Z'));
    const payroll = createPayrollModule(database, {
      now: () => new Date('2026-11-01T09:00:00.000Z'), attendance, startMonth: '2026-09',
    });
    await expect(payroll.service.finalize(employeeId, '2026-10'))
      .rejects.toMatchObject({ code: 'PAYROLL_CHRONOLOGY_CONFLICT' });
    await expect(payroll.service.finalizeBranch(branchId, '2026-09'))
      .resolves.toMatchObject([expect.objectContaining({ employeeId, status: 'finalized' })]);
    await expect(payroll.service.finalize(employeeId, '2026-10'))
      .resolves.toMatchObject({ status: 'finalized' });
  });

  it('narrows the payroll list to one chosen employee', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    await createEmployee(branchId, 2);
    const payroll = createPayrollModule(database, { now: () => new Date('2026-10-01T09:00:00.000Z'), attendance, startMonth: '2026-09' });
    const all = await payroll.service.list({ month: '2026-09', page: 1, pageSize: 20 });
    expect(all.total).toBe(2);
    await expect(payroll.service.list({ month: '2026-09', employeeId, page: 1, pageSize: 20 }))
      .resolves.toMatchObject({ total: 1, items: [expect.objectContaining({ employeeId })] });
  });

  it('excludes pre-start months from payroll lists, previews, reports and approval', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const payroll = createPayrollModule(database, {
      now: () => new Date('2026-10-01T09:00:00.000Z'), attendance, startMonth: '2026-09',
    });
    await expect(payroll.service.list({ month: '2026-08', page: 1, pageSize: 20 }))
      .resolves.toEqual({ items: [], total: 0, netTotal: '0.00' });
    await expect(payroll.service.preview(employeeId, '2026-08'))
      .rejects.toMatchObject({ code: 'PAYROLL_MONTH_NOT_ELIGIBLE' });
    await expect(payroll.service.finalize(employeeId, '2026-08'))
      .rejects.toMatchObject({ code: 'PAYROLL_MONTH_NOT_ELIGIBLE' });
    await expect(payroll.service.finalizeBranch(branchId, '2026-08'))
      .rejects.toMatchObject({ code: 'PAYROLL_MONTH_NOT_ELIGIBLE' });
    await database.transaction(async (context) => {
      expect(await payroll.repository.previewInContext(employeeId, '2026-08', attendance, context))
        .toEqual({ kind: 'month_not_eligible' });
    });
  });

  it('ignores a legacy negative payroll balance but carries September debt into October', async () => {
    const employeeId = await createEmployee(await createBranch(), 1, new Date('2026-08-01T09:00:00.000Z'));
    const at = new Date('2026-10-01T09:00:00.000Z');
    await database.insert(deductions).values({
      employeeId, payrollMonth: '2026-08-01', amount: '7000.00', createdAt: at, updatedAt: at,
    });
    await createPayrollModule(database, { now: () => at, attendance }).service.finalize(employeeId, '2026-08');
    await database.update(payrollMonths).set({ commissionCarryAmount: '30.00' })
      .where(eq(payrollMonths.employeeId, employeeId));
    const payroll = createPayrollModule(database, {
      now: () => new Date('2026-11-01T09:00:00.000Z'), attendance, startMonth: '2026-09',
    });
    await expect(payroll.service.preview(employeeId, '2026-09'))
      .resolves.toMatchObject({ priorNegativeCarry: '0.00', commissionDeductionAmount: '0.00' });
    await database.transaction(async (context) => {
      expect(await payroll.repository.previewInContext(employeeId, '2026-09', attendance, context))
        .toMatchObject({ kind: 'success', payroll: { priorNegativeCarry: '0.00', commissionDeductionAmount: '0.00' } });
    });
    await expect(payroll.repository.findFinalized(employeeId, '2026-08')).resolves.toBeNull();
    await database.insert(deductions).values({
      employeeId, payrollMonth: '2026-09-01', amount: '7000.00', createdAt: at, updatedAt: at,
    });
    const september = await payroll.service.finalize(employeeId, '2026-09');
    expect(september.netSalary.startsWith('-')).toBe(true);
    await expect(payroll.service.preview(employeeId, '2026-10'))
      .resolves.toMatchObject({ priorNegativeCarry: september.netSalary });
  });

  it('rejects adjustment pricing with neither an amount nor days', async () => {
    const employeeId = await createEmployee(await createBranch(), 1);
    await expect(resolveAdjustmentAmount(database, {
      id: employeeId, monthlyBaseSalary: '6000.00',
    }, { payrollMonth: '2026-06' })).rejects.toThrow('Either amount or days is required');
  });

  describe.each([
    ['bonuses', bonuses],
    ['deductions', deductions],
  ] as const)('%s day pricing', (_name, table) => {
    it.each([
      { days: 2, baseSalarySnapshot: null },
      { days: null, baseSalarySnapshot: '6000.00' },
      { days: 2, baseSalarySnapshot: '0.00' },
      { days: 2, baseSalarySnapshot: '-6000.00' },
      { days: 0, baseSalarySnapshot: '6000.00' },
    ])('rejects incomplete or non-positive pricing: %j', async (pricing) => {
      const employeeId = await createEmployee(await createBranch(), 1);
      await expect(database.insert(table).values({
        employeeId, payrollMonth: '2026-06-01', amount: '100.00',
        ...pricing, createdAt: fixedNow, updatedAt: fixedNow,
      })).rejects.toMatchObject({ cause: { code: 'ER_CHECK_CONSTRAINT_VIOLATED' } });
    });

    it('accepts cash entries and complete day pricing without changing the amount', async () => {
      const employeeId = await createEmployee(await createBranch(), 1);
      const common = {
        employeeId, payrollMonth: '2026-06-01', amount: '100.00',
        createdAt: fixedNow, updatedAt: fixedNow,
      };
      await database.insert(table).values([
        { ...common, days: null, baseSalarySnapshot: null },
        { ...common, days: 2, baseSalarySnapshot: '6000.00' },
      ]);
      const rows = await database.select({
        amount: table.amount, days: table.days, baseSalarySnapshot: table.baseSalarySnapshot,
      }).from(table).where(eq(table.employeeId, employeeId));
      expect(rows).toEqual(expect.arrayContaining([
        { amount: '100.00', days: null, baseSalarySnapshot: null },
        { amount: '100.00', days: 2, baseSalarySnapshot: '6000.00' },
      ]));
      expect(rows).toHaveLength(2);
    });

    it('rejects removing the salary from an existing day-priced entry', async () => {
      const employeeId = await createEmployee(await createBranch(), 1);
      const result = await database.insert(table).values({
        employeeId, payrollMonth: '2026-06-01', amount: '100.00',
        days: 2, baseSalarySnapshot: '6000.00', createdAt: fixedNow, updatedAt: fixedNow,
      });
      await expect(database.update(table).set({ baseSalarySnapshot: null })
        .where(eq(table.id, Number(result[0].insertId))))
        .rejects.toMatchObject({ cause: { code: 'ER_CHECK_CONSTRAINT_VIOLATED' } });
    });
  });

  it('uses the configured payroll time zone for finalized branch boundaries', async () => {
    const payrollTimeZone = 'Africa/Cairo';
    const sessionZoneResult = await database.execute(sql`select @@session.time_zone as timeZone`);
    expect((sessionZoneResult[0] as unknown as Array<{ timeZone: string }>)[0]?.timeZone)
      .not.toBe(payrollTimeZone);

    const oldBranchId = await createBranch('Boundary old branch');
    const newBranchId = await createBranch('Boundary new branch');
    const employeeCreatedAt = new Date('2026-06-01T09:00:00.000Z');
    const reassignedAt = new Date('2026-06-30T22:30:00.000Z');
    const employeeId = await createEmployee(newBranchId, 1, employeeCreatedAt);
    await database.insert(employeeBranchAssignments).values([
      {
        employeeId, branchId: oldBranchId, effectiveFrom: employeeCreatedAt,
        effectiveTo: reassignedAt, createdAt: employeeCreatedAt,
      },
      {
        employeeId, branchId: newBranchId, effectiveFrom: reassignedAt,
        createdAt: reassignedAt,
      },
    ]);
    const payroll = createPayrollModule(database, {
      now: () => fixedNow,
      timeZone: payrollTimeZone,
      attendance,
    });

    await expect(payroll.service.preview(employeeId, '2026-06')).resolves.toMatchObject({
      status: 'open', branchId: oldBranchId, branchName: 'Boundary old branch',
    });
    await expect(payroll.service.finalize(employeeId, '2026-06')).resolves.toMatchObject({
      status: 'finalized', branchId: oldBranchId, branchName: 'Boundary old branch',
    });
    await expect(payroll.service.preview(employeeId, '2026-06')).resolves.toMatchObject({
      status: 'finalized', branchId: oldBranchId, branchName: 'Boundary old branch',
    });
  });

  it('keeps finalized payroll under the branch active during its payroll period', async () => {
    const oldBranchId = await createBranch('Payroll period branch');
    const newBranchId = await createBranch('Later branch');
    const employeeCreatedAt = new Date('2026-05-01T09:00:00.000Z');
    const employeeId = await createEmployee(oldBranchId, 1, employeeCreatedAt);
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await database.insert(employeeBranchAssignments).values({
      employeeId, branchId: oldBranchId, effectiveFrom: employeeCreatedAt,
      createdAt: employeeCreatedAt,
    });
    await payroll.service.finalize(employeeId, '2026-05');
    const reassignedAt = new Date('2026-07-01T00:00:00.000Z');
    await database.update(employeeBranchAssignments).set({ effectiveTo: reassignedAt })
      .where(and(
        eq(employeeBranchAssignments.employeeId, employeeId),
        eq(employeeBranchAssignments.branchId, oldBranchId),
      ));
    await database.insert(employeeBranchAssignments).values({
      employeeId, branchId: newBranchId, effectiveFrom: reassignedAt, createdAt: reassignedAt,
    });
    await database.update(employees).set({ branchId: newBranchId, updatedAt: reassignedAt })
      .where(eq(employees.id, employeeId));

    await expect(payroll.service.finalize(employeeId, '2026-06')).resolves.toMatchObject({
      branchId: oldBranchId,
      branchName: 'Payroll period branch',
    });
  });

  it('keeps financial records under the branch where they were created after reassignment', async () => {
    const oldBranchId = await createBranch('Old branch');
    const newBranchId = await createBranch('New branch');
    const employeeId = await createEmployee(oldBranchId, 1);
    const employeeCreatedAt = new Date('2026-06-01T09:00:00.000Z');
    await database.insert(employeeBranchAssignments).values({
      employeeId, branchId: oldBranchId, effectiveFrom: employeeCreatedAt, createdAt: employeeCreatedAt,
    });
    const bonusModule = createBonusModule(database, { now: () => fixedNow });
    const deductionModule = createDeductionModule(database, { now: () => fixedNow });
    const advanceModule = createAdvanceModule(database, { now: () => fixedNow });
    const payrollModule = createPayrollModule(database, { now: () => fixedNow, attendance });
    const bonus = await bonusModule.service.create({ employeeId, amount: '100.00', payrollMonth: '2026-07', reason: 'سبب' });
    const deduction = await deductionModule.service.create({ employeeId, amount: '25.00', payrollMonth: '2026-07', reason: 'Late arrival' });
    const advance = await advanceModule.service.create({ employeeId, amount: '200.00', installmentCount: 2, startMonth: '2026-07', reason: 'سبب' });
    await payrollModule.service.finalize(employeeId, '2026-06');
    const reassignedAt = new Date(fixedNow.getTime() + 60_000);
    await database.update(employeeBranchAssignments).set({ effectiveTo: reassignedAt })
      .where(and(eq(employeeBranchAssignments.employeeId, employeeId), eq(employeeBranchAssignments.branchId, oldBranchId)));
    await database.insert(employeeBranchAssignments).values({
      employeeId, branchId: newBranchId, effectiveFrom: reassignedAt, createdAt: reassignedAt,
    });
    await database.update(employees).set({ branchId: newBranchId, updatedAt: reassignedAt }).where(eq(employees.id, employeeId));

    await expect(bonusModule.service.get(bonus.id)).resolves.toMatchObject({ branchId: oldBranchId, branchName: 'Old branch' });
    await expect(bonusModule.service.list({ branchId: oldBranchId, page: 1, pageSize: 20 }))
      .resolves.toMatchObject({ total: 1, items: [{ id: bonus.id, branchId: oldBranchId }] });
    await expect(bonusModule.service.list({ branchId: newBranchId, page: 1, pageSize: 20 }))
      .resolves.toMatchObject({ total: 0, items: [] });
    await expect(deductionModule.service.get(deduction.id)).resolves.toMatchObject({
      branchId: oldBranchId, branchName: 'Old branch', reason: 'Late arrival',
    });
    await expect(advanceModule.service.get(advance.id)).resolves.toMatchObject({ branchId: oldBranchId, branchName: 'Old branch' });
    await expect(payrollModule.service.preview(employeeId, '2026-06')).resolves.toMatchObject({ branchId: oldBranchId, branchName: 'Old branch' });
  });
  it('records effective salary periods while applying a change to the whole current month', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-05-10T09:00:00.000Z'));
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });

    await expect(payroll.service.updateBaseSalary(employeeId, { amount: '7500.00' }))
      .resolves.toMatchObject({ employeeId, amount: '7500.00' });
    await expect(payroll.service.getBaseSalary(employeeId))
      .resolves.toMatchObject({ amount: '7500.00' });

    const periods = await database.select().from(employeeSalaryPeriods)
      .where(eq(employeeSalaryPeriods.employeeId, employeeId))
      .orderBy(asc(employeeSalaryPeriods.effectiveMonth));
    expect(periods.map(({ effectiveMonth, baseSalary }) => ({ effectiveMonth, baseSalary }))).toEqual([
      { effectiveMonth: '2026-05-01', baseSalary: '6000.00' },
      { effectiveMonth: '2026-07-01', baseSalary: '7500.00' },
    ]);
  });

  it('enforces bonus and deduction month, finalization, and employee-deletion locks', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const bonusModule = createBonusModule(database, { now: () => fixedNow });
    const deductionModule = createDeductionModule(database, { now: () => fixedNow });

    const bonus = await bonusModule.service.create({ employeeId, amount: '100.00', payrollMonth: '2026-07', reason: 'سبب' });
    const deduction = await deductionModule.service.create({ employeeId, amount: '25.00', payrollMonth: '2026-06', reason: 'Late arrival' });
    await expect(deductionModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: deduction.id, editable: true, lockReason: null }],
    });
    await expect(bonusModule.service.create({ employeeId, amount: '1.00', payrollMonth: '2026-05', reason: 'سبب' }))
      .rejects.toMatchObject({ code: 'BONUS_MONTH_NOT_ELIGIBLE' });
    await expect(bonusModule.service.create({ employeeId, amount: '1.00', payrollMonth: '2026-08', reason: 'سبب' }))
      .rejects.toMatchObject({ code: 'BONUS_FUTURE_MONTH' });

    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await payroll.service.finalize(employeeId, '2026-06');
    await expect(deductionModule.service.update(deduction.id, { amount: '30.00', reason: 'Policy violation' }))
      .rejects.toMatchObject({ code: 'DEDUCTION_PAYROLL_FINALIZED' });
    // Lists tell the page which rows it may still offer to edit or delete.
    await expect(deductionModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: deduction.id, editable: false, lockReason: 'payroll_finalized' }],
    });
    await expect(bonusModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: bonus.id, editable: true, lockReason: null }],
    });

    await database.update(employees).set({ deletedAt: fixedNow }).where(eq(employees.id, employeeId));
    await expect(bonusModule.service.get(bonus.id)).resolves.toMatchObject({ employeeDeletedAt: fixedNow });
    await expect(bonusModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: bonus.id, editable: false, lockReason: 'employee_inactive' }],
    });
    await expect(bonusModule.service.update(bonus.id, { amount: '110.00', reason: 'سبب محدث' }))
      .rejects.toMatchObject({ code: 'BONUS_EMPLOYEE_DELETED' });
    await expect(bonusModule.service.create({ employeeId, amount: '1.00', payrollMonth: '2026-07', reason: 'سبب' }))
      .rejects.toMatchObject({ code: 'BONUS_EMPLOYEE_DELETED' });
  });

  it('generates exact consecutive installments, regenerates atomically, and locks the whole advance', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const advanceModule = createAdvanceModule(database, { now: () => fixedNow });
    await expect(advanceModule.service.create({
      employeeId, amount: '1.00', installmentCount: 1, startMonth: '2026-05', reason: 'سبب',
    })).rejects.toMatchObject({ code: 'ADVANCE_MONTH_NOT_ELIGIBLE' });
    const created = await advanceModule.service.create({
      employeeId, amount: '100.00', installmentCount: 3, startMonth: '2026-07', reason: 'سبب',
    });
    expect(created.installments.map(({ payrollMonth, amount }) => ({ payrollMonth, amount }))).toEqual([
      { payrollMonth: '2026-07', amount: '33.33' },
      { payrollMonth: '2026-08', amount: '33.33' },
      { payrollMonth: '2026-09', amount: '33.34' },
    ]);

    const regenerated = await advanceModule.service.update(created.id, {
      amount: '80.00', installmentCount: 2, startMonth: '2026-06',
    });
    expect(regenerated.installments.map(({ payrollMonth, amount }) => ({ payrollMonth, amount }))).toEqual([
      { payrollMonth: '2026-06', amount: '40.00' },
      { payrollMonth: '2026-07', amount: '40.00' },
    ]);
    await expect(advanceModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: created.id, editable: true, lockReason: null }],
    });

    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await payroll.service.finalize(employeeId, '2026-06');
    await expect(advanceModule.service.list({ employeeId, page: 1, pageSize: 20 })).resolves.toMatchObject({
      items: [{ id: created.id, editable: false, lockReason: 'payroll_finalized' }],
    });
    await expect(advanceModule.service.update(created.id, { amount: '90.00' }))
      .rejects.toMatchObject({ code: 'ADVANCE_PAYROLL_FINALIZED' });
    await expect(advanceModule.service.remove(created.id))
      .rejects.toMatchObject({ code: 'ADVANCE_PAYROLL_FINALIZED' });
  });

  it('rejects create and update when any generated installment month is finalized', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-05-01T09:00:00.000Z'));
    const advanceModule = createAdvanceModule(database, { now: () => fixedNow });
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await payroll.service.finalize(employeeId, '2026-05');
    await payroll.service.finalize(employeeId, '2026-06');
    await database.delete(payrollMonths).where(and(
      eq(payrollMonths.employeeId, employeeId),
      eq(payrollMonths.payrollMonth, '2026-05-01'),
    ));

    await expect(advanceModule.service.create({
      employeeId, amount: '90.00', installmentCount: 2, startMonth: '2026-05', reason: 'سبب',
    })).rejects.toMatchObject({ code: 'ADVANCE_PAYROLL_FINALIZED' });

    const editable = await advanceModule.service.create({
      employeeId, amount: '90.00', installmentCount: 1, startMonth: '2026-07', reason: 'سبب',
    });
    await expect(advanceModule.service.update(editable.id, {
      installmentCount: 2, startMonth: '2026-06',
    })).rejects.toMatchObject({ code: 'ADVANCE_PAYROLL_FINALIZED' });
    await expect(advanceModule.service.get(editable.id)).resolves.toMatchObject({
      installmentCount: 1,
      installments: [{ payrollMonth: '2026-07', amount: '90.00' }],
    });
  });

  it('accelerates the remaining advance balance inside employee deletion', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const advanceModule = createAdvanceModule(database, { now: () => fixedNow });
    const created = await advanceModule.service.create({
      employeeId, amount: '100.00', installmentCount: 3, startMonth: '2026-06', reason: 'سبب',
    });
    await createPayrollModule(database, { now: () => fixedNow, attendance }).service
      .finalize(employeeId, '2026-06');
    const employeeModule = createEmployeesModule(
      database,
      16_777_216,
      { hasOpenSession: async () => false, hasAnyOpenSession: async () => false },
      createDrizzleEmployeeRepository(database, () => fixedNow),
      undefined,
      advanceModule.lifecycle,
    );

    await employeeModule.service.remove(employeeId);

    const stored = await advanceModule.service.get(created.id);
    expect(stored.employeeDeletedAt).toEqual(fixedNow);
    expect(stored.installments.map(({ payrollMonth, amount }) => ({ payrollMonth, amount }))).toEqual([
      { payrollMonth: '2026-06', amount: '33.33' },
      { payrollMonth: '2026-07', amount: '66.67' },
    ]);
  });

  it('collapses unpaid installments into the deactivation month and records a cash settlement', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-06-01T09:00:00.000Z'));
    const augustNow = new Date('2026-08-16T10:00:00.000Z');
    const advanceModule = createAdvanceModule(database, { now: () => augustNow });
    const created = await advanceModule.service.create({
      employeeId, amount: '2000.00', installmentCount: 4, startMonth: '2026-07', reason: 'سبب',
    });
    const payroll = createPayrollModule(database, { now: () => augustNow, attendance });
    await payroll.service.finalize(employeeId, '2026-06');
    await payroll.service.finalize(employeeId, '2026-07');

    await expect(advanceModule.service.deactivationImpact(employeeId, augustNow)).resolves.toEqual({
      unpaidInstallmentCount: 3,
      unpaidAdvanceAmount: '1500.00',
      currentMonthAdvanceAmount: '500.00',
    });
    await database.transaction(async (transaction) => {
      await advanceModule.service.accelerateForDeletion(employeeId, augustNow, transaction);
      await advanceModule.service.recordDeactivationAdjustment(
        employeeId, augustNow, 'cash_payment', '500.00', transaction,
      );
    });

    await expect(advanceModule.service.get(created.id)).resolves.toMatchObject({
      installments: [
        { payrollMonth: '2026-07', amount: '500.00' },
        { payrollMonth: '2026-08', amount: '1500.00' },
      ],
    });
    await expect(database.select({
      reason: employeeDeactivationAdjustments.reason,
      amount: employeeDeactivationAdjustments.amount,
    })
      .from(employeeDeactivationAdjustments)
      .where(eq(employeeDeactivationAdjustments.employeeId, employeeId)))
      .resolves.toEqual([{ reason: 'cash_payment', amount: '500.00' }]);
  });

  it('stores a forfeited salary as a negative adjustment and a debt outside payroll', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const augustNow = new Date('2026-08-10T09:00:00.000Z');
    const advanceModule = createAdvanceModule(database, { now: () => augustNow });

    await database.transaction(async (transaction) => {
      await advanceModule.service.recordDeactivationAdjustment(
        employeeId, augustNow, 'forfeited_salary', '-400.00', transaction,
      );
      await advanceModule.service.recordOutstandingDebt(
        employeeId, augustNow, '1000.00', transaction,
      );
    });

    // Sub-unit negatives are where an unsigned parse silently flips the sign: `-0.50` must not
    // read as +50 cents and slip past the positivity guard.
    await expect(database.transaction((transaction) => advanceModule.service.recordOutstandingDebt(
      employeeId, augustNow, '-0.50', transaction,
    ))).rejects.toThrow('Outstanding debt must be positive');

    await expect(database.select({ amount: employeeDeactivationAdjustments.amount })
      .from(employeeDeactivationAdjustments)
      .where(eq(employeeDeactivationAdjustments.employeeId, employeeId)))
      .resolves.toEqual([{ amount: '-400.00' }]);
    await expect(database.select({ amount: employeeOutstandingDebts.amount })
      .from(employeeOutstandingDebts)
      .where(eq(employeeOutstandingDebts.employeeId, employeeId)))
      .resolves.toEqual([{ amount: '1000.00' }]);
  });

  it('uses the employee deletion instant for the final accelerated payroll month', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const afterCairoMonthBoundary = new Date('2026-07-31T21:01:00.000Z');
    const deletionInstant = new Date('2026-07-31T20:59:00.000Z');
    const advanceModule = createAdvanceModule(database, { now: () => afterCairoMonthBoundary });
    const created = await advanceModule.service.create({
      employeeId, amount: '100.00', installmentCount: 2, startMonth: '2026-07', reason: 'سبب',
    });
    const employeeModule = createEmployeesModule(
      database,
      16_777_216,
      { hasOpenSession: async () => false, hasAnyOpenSession: async () => false },
      createDrizzleEmployeeRepository(database, () => deletionInstant),
      undefined,
      advanceModule.lifecycle,
    );

    await employeeModule.service.remove(employeeId);

    await expect(advanceModule.service.get(created.id)).resolves.toMatchObject({
      installments: [{ payrollMonth: '2026-07', amount: '100.00' }],
      employeeDeletedAt: deletionInstant,
    });
  });

  it('accelerates deletion balance into the next month when the deletion month is finalized', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-06-01T09:00:00.000Z'));
    const augustNow = new Date('2026-08-18T09:00:00.000Z');
    const deletionInstant = new Date('2026-07-31T12:00:00.000Z');
    const advanceModule = createAdvanceModule(database, { now: () => augustNow });
    const created = await advanceModule.service.create({
      employeeId, amount: '100.00', installmentCount: 2, startMonth: '2026-08', reason: 'سبب',
    });
    const payroll = createPayrollModule(database, { now: () => augustNow, attendance });
    await payroll.service.finalize(employeeId, '2026-06');
    await payroll.service.finalize(employeeId, '2026-07');
    const employeeModule = createEmployeesModule(
      database,
      16_777_216,
      { hasOpenSession: async () => false, hasAnyOpenSession: async () => false },
      createDrizzleEmployeeRepository(database, () => deletionInstant),
      undefined,
      advanceModule.lifecycle,
    );

    await employeeModule.service.remove(employeeId);

    await expect(advanceModule.service.get(created.id)).resolves.toMatchObject({
      installments: [{ payrollMonth: '2026-08', amount: '100.00' }],
      employeeDeletedAt: deletionInstant,
    });
  });

  it('rejects an installment whose employee does not own its advance', async () => {
    const branchId = await createBranch();
    const ownerId = await createEmployee(branchId, 1);
    const otherEmployeeId = await createEmployee(branchId, 2);
    const created = await createAdvanceModule(database, { now: () => fixedNow }).service.create({
      employeeId: ownerId, amount: '10.00', installmentCount: 1, startMonth: '2026-07', reason: 'سبب',
    });

    await expect(database.insert(advanceInstallments).values({
      advanceId: created.id,
      employeeId: otherEmployeeId,
      ordinal: 2,
      payrollMonth: '2026-08-01',
      amount: '1.00',
      createdAt: fixedNow,
    })).rejects.toThrow();
  });

  it('calculates and permanently finalizes payroll with all financial inputs', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    await createBonusModule(database, { now: () => fixedNow }).service.create({
      employeeId, amount: '100.00', payrollMonth: '2026-06', reason: 'سبب',
    });
    await createDeductionModule(database, { now: () => fixedNow }).service.create({
      employeeId, amount: '50.00', payrollMonth: '2026-06', reason: 'Late arrival',
    });
    await createAdvanceModule(database, { now: () => fixedNow }).service.create({
      employeeId, amount: '200.00', installmentCount: 1, startMonth: '2026-06', reason: 'سبب',
    });
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });

    await expect(payroll.service.preview(employeeId, '2026-05'))
      .rejects.toMatchObject({ code: 'PAYROLL_MONTH_NOT_ELIGIBLE' });
    await expect(payroll.service.preview(employeeId, '2026-06')).resolves.toMatchObject({
      status: 'open', bonusAmount: '100.00', manualDeductionAmount: '50.00', advanceAmount: '200.00',
    });
    await expect(payroll.service.finalize(employeeId, '2026-06')).resolves.toMatchObject({
      status: 'finalized', finalizedAt: fixedNow,
    });
    await expect(payroll.service.finalize(employeeId, '2026-06'))
      .rejects.toMatchObject({ code: 'PAYROLL_ALREADY_FINALIZED' });
    await expect(payroll.service.isFinanciallyLocked(employeeId, '2026-06-15')).resolves.toBe(true);
  });

  it('rejects newer months before older ones and keeps branch finalization atomic', async () => {
    const branchId = await createBranch();
    const first = await createEmployee(branchId, 1, new Date('2026-05-01T09:00:00.000Z'));
    const second = await createEmployee(branchId, 2, new Date('2026-05-01T09:00:00.000Z'));
    const blockedAttendance: PayrollAttendanceGateway = {
      readPayrollFacts: async (employeeId) => employeeId === second
        ? { kind: 'blocked', reasons: ['OPEN_SESSION'] }
        : attendance.readPayrollFacts(employeeId, '2026-05', {}, 'finalize'),
    };
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await expect(payroll.service.finalize(first, '2026-06'))
      .rejects.toMatchObject({ code: 'PAYROLL_CHRONOLOGY_CONFLICT' });

    const branchPayroll = createPayrollModule(database, { now: () => fixedNow, attendance: blockedAttendance });
    await expect(branchPayroll.service.finalizeBranch(branchId, '2026-05'))
      .rejects.toMatchObject({
        code: 'PAYROLL_BLOCKED', reasons: expect.arrayContaining([`${second}:OPEN_SESSION`]),
      });
    expect(await database.select().from(payrollMonths)).toHaveLength(0);
  });

  it('returns blocked payroll-list employees beside ready payrolls instead of failing the page', async () => {
    const branchId = await createBranch();
    const first = await createEmployee(branchId, 1);
    const second = await createEmployee(branchId, 2);
    const blockedAttendance: PayrollAttendanceGateway = {
      readPayrollFacts: async (employeeId) => employeeId === second
        ? { kind: 'blocked', reasons: ['ATTENDANCE_RECONCILIATION_PENDING'], missingDates: ['2026-06-03'] }
        : attendance.readPayrollFacts(employeeId, '2026-06', {}, 'preview'),
    };
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance: blockedAttendance });

    await expect(payroll.service.list({ month: '2026-06', page: 1, pageSize: 20 }))
      .resolves.toMatchObject({
        total: 2,
        items: expect.arrayContaining([
          expect.objectContaining({ employeeId: first, state: 'ready' }),
          expect.objectContaining({
            employeeId: second,
            state: 'blocked',
            blockers: ['ATTENDANCE_RECONCILIATION_PENDING'],
            missingAttendanceDates: ['2026-06-03'],
          }),
        ]),
      });
    expect(first).not.toBe(second);
  });

  it('evaluates employment months in Cairo for lists and branch finalization', async () => {
    const branchId = await createBranch();
    await createEmployee(branchId, 1, new Date('2026-05-31T21:30:00.000Z'));
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });

    await expect(payroll.service.list({ month: '2026-05', page: 1, pageSize: 20 }))
      .resolves.toEqual({ items: [], total: 0, netTotal: '0.00' });
    await expect(payroll.service.finalizeBranch(branchId, '2026-05')).resolves.toEqual([]);
    expect(await database.select().from(payrollMonths)).toHaveLength(0);
  });

  it('skips entirely inactive months when enforcing payroll chronology after reactivation', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1, new Date('2026-04-01T09:00:00.000Z'));
    await database.insert(employeeEmploymentPeriods).values([
      {
        employeeId,
        activeFrom: new Date('2026-04-01T09:00:00.000Z'),
        activeTo: new Date('2026-04-30T09:00:00.000Z'),
        createdAt: new Date('2026-04-01T09:00:00.000Z'),
      },
      {
        employeeId,
        activeFrom: new Date('2026-06-01T09:00:00.000Z'),
        activeTo: null,
        createdAt: new Date('2026-06-01T09:00:00.000Z'),
      },
    ]);
    const payroll = createPayrollModule(database, {
      now: () => new Date('2026-07-18T09:00:00.000Z'),
      attendance,
    });
    await payroll.service.finalize(employeeId, '2026-04');

    await expect(payroll.service.finalize(employeeId, '2026-06')).resolves.toMatchObject({
      payrollMonth: '2026-06',
    });
  });

  it('collects every employee-scoped branch blocker before rolling back', async () => {
    const branchId = await createBranch();
    const chronologyEmployee = await createEmployee(branchId, 1, new Date('2026-05-01T09:00:00.000Z'));
    const attendanceEmployee = await createEmployee(branchId, 2, new Date('2026-06-01T09:00:00.000Z'));
    const blockedAttendance: PayrollAttendanceGateway = {
      readPayrollFacts: async (employeeId) => employeeId === attendanceEmployee
        ? { kind: 'blocked', reasons: ['DENIED_ATTEMPT'] }
        : attendance.readPayrollFacts(employeeId, '2026-06', {}, 'finalize'),
    };
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance: blockedAttendance });

    await expect(payroll.service.finalizeBranch(branchId, '2026-06')).rejects.toMatchObject({
      code: 'PAYROLL_BLOCKED',
      reasons: expect.arrayContaining([
        `${chronologyEmployee}:PAYROLL_CHRONOLOGY_CONFLICT`,
        `${attendanceEmployee}:DENIED_ATTEMPT`,
      ]),
    });
    expect(await database.select().from(payrollMonths)).toHaveLength(0);
  });

  it('fails closed when valid adjustment rows exceed snapshot decimal capacity', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    await database.insert(bonuses).values(Array.from({ length: 101 }, () => ({
      employeeId,
      payrollMonth: '2026-06-01',
      amount: '9999999999.99',
      createdAt: fixedNow,
      updatedAt: fixedNow,
    })));
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });

    await expect(payroll.service.finalize(employeeId, '2026-06')).rejects.toMatchObject({
      code: 'PAYROLL_BLOCKED',
      reasons: ['PAYROLL_AMOUNT_OUT_OF_RANGE'],
    });
    expect(await database.select().from(payrollMonths)).toHaveLength(0);
  });

  it('finalizes remaining branch employees idempotently when some are already finalized', async () => {
    const branchId = await createBranch();
    const first = await createEmployee(branchId, 1);
    const second = await createEmployee(branchId, 2);
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });
    await payroll.service.finalize(first, '2026-06');

    await expect(payroll.service.finalizeBranch(branchId, '2026-06')).resolves.toHaveLength(2);
    await expect(payroll.service.finalizeBranch(branchId, '2026-06')).resolves.toHaveLength(2);
    const rows = await database.select().from(payrollMonths);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.employeeId).sort()).toEqual([first, second].sort());
  });

  it('serializes concurrent finalization into exactly one immutable snapshot', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const payroll = createPayrollModule(database, { now: () => fixedNow, attendance });

    const results = await Promise.allSettled([
      payroll.service.finalize(employeeId, '2026-06'),
      payroll.service.finalize(employeeId, '2026-06'),
    ]);

    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(rejected).toHaveLength(1);
    expect(rejected[0]).toMatchObject({
      reason: expect.objectContaining({ code: 'PAYROLL_ALREADY_FINALIZED' }),
    });
    expect(await database.select().from(payrollMonths)).toHaveLength(1);
  });

  it('writes immutable financial audit events for mutations', async () => {
    const branchId = await createBranch();
    const employeeId = await createEmployee(branchId, 1);
    const bonusesModule = createBonusModule(database, { now: () => fixedNow });
    const created = await bonusesModule.service.create({ employeeId, amount: '10.00', payrollMonth: '2026-07', reason: 'سبب' });
    await bonusesModule.service.update(created.id, { amount: '20.00', reason: 'سبب محدث' });
    await bonusesModule.service.remove(created.id);
    const events = await database.select().from(financialAuditEvents)
      .where(eq(financialAuditEvents.entityType, 'bonus')).orderBy(asc(financialAuditEvents.id));
    expect(events.map((event) => event.action)).toEqual(['create', 'update', 'delete']);
    expect(events[2]?.beforeState).toMatchObject({ amount: '20.00' });
    const general = await database.select().from(auditEvents)
      .where(eq(auditEvents.entityType, 'bonus')).orderBy(asc(auditEvents.id));
    expect(general.map((event) => event.action)).toEqual(['create', 'update', 'delete']);
    expect(general[1]).toMatchObject({
      module: 'bonuses',
      relatedIds: { employeeId: String(employeeId) },
      beforeState: expect.objectContaining({ amount: '10.00' }),
      afterState: expect.objectContaining({ amount: '20.00' }),
    });
  });
});
