import { createDatabase } from '@capella/database';
import { attendanceDailyRecords, attendanceJobs, auditEvents, authSessions, branchCashierRoster, branches, deviceHistory, devicePairingRequests, devices, employeeBranchAssignments, employeeCodeSequence, employeeEmploymentPeriods, employeeImages, employeeOutstandingDebts, employeePendingDeactivations, employeeTerminations, employeePhoneReservations, employees } from '@capella/database/schema';
import { asc, eq } from 'drizzle-orm';
import { employeeSalaryPeriods, financialAuditEvents } from '@capella/database/schema';
import { createDrizzlePayrollRepository } from '../../src/modules/payroll/payroll-repository.js';
import { beforeEach, describe, expect, it } from 'vitest';
import { createBranchesModule } from '../../src/modules/branches/index.js';
import { createDrizzleAuthRepositories } from '../../src/modules/auth/index.js';
import { createDrizzleAttendanceRepository } from '../../src/modules/attendance/index.js';
import { createDrizzleEmployeeRepository, createEmployeeService, createEmployeesModule } from '../../src/modules/employees/index.js';
import { createShiftsModule } from '../../src/modules/shifts/index.js';

const database = createDatabase(process.env.DATABASE_URL ?? '');
const branchModule = createBranchesModule(database); const employeeModule = createEmployeesModule(database, 16_777_216, { hasOpenSession: async () => false, hasAnyOpenSession: async () => false });
const image = (name: string) => ({ storagePath: `employees/${name}.jpg`, originalName: `${name}.jpg`, mimeType: 'image/jpeg', sizeBytes: 10 });
const employee = (branchId: number, phone: string) => ({ fullName: 'موظف', personalPhone: phone, whatsappPhone: phone, pin: '1234', age: 30, address: 'القاهرة', branchId, shiftDurationMinutes: 600, monthlyBaseSalary: '5000.00', images: { personal: image(`${phone}-p`), idFront: image(`${phone}-f`), idBack: image(`${phone}-b`) } });
// This module is wired without a financial lifecycle, so the repository ignores the decision
// fields and only the deactivation itself is under test.
const deactivation = { reason: 'استقالة', lastWorkingDay: '2026-08-19', advanceDecision: 'sum_all', negativeBalanceDecision: 'record_debt', expectedUnpaidInstallmentCount: 0, expectedUnpaidAdvanceAmount: '0.00', expectedProjectedNetSalary: '0.00', expectedAmountOwed: '0.00' } as const;

beforeEach(async () => { await database.delete(employeeSalaryPeriods); await database.delete(financialAuditEvents); await database.delete(auditEvents); await database.delete(attendanceDailyRecords); await database.delete(attendanceJobs); await database.delete(deviceHistory); await database.delete(devices); await database.delete(devicePairingRequests); await database.delete(authSessions); await database.delete(branchCashierRoster); await database.delete(employeeTerminations); await database.delete(employeePendingDeactivations); await database.delete(employeeOutstandingDebts); await database.delete(employeeImages); await database.delete(employeePhoneReservations); await database.delete(employeeBranchAssignments); await database.delete(employeeEmploymentPeriods); await database.delete(employees); await database.delete(employeeCodeSequence); await database.delete(branches); });
describe('MySQL-backed employees', () => {
  const salaryFixture = async () => {
    const branch = await branchModule.service.create({ name: 'Salary branch', location: 'Cairo', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const repository = createDrizzleEmployeeRepository(database, () => new Date('2026-07-01T10:00:00Z'));
    const payroll = createDrizzlePayrollRepository(database, { now: () => new Date('2026-09-15T10:00:00Z') });
    const service = createEmployeeService(repository, undefined, undefined, undefined, undefined, payroll);
    const created = await service.create(employee(branch.id, '01012345678'));
    return { repository, payroll, service, created };
  };

  it('saves employee fields with salary history and the original financial audit amount', async () => {
    const { service, created } = await salaryFixture();
    const result = await service.update(created.id, { fullName: 'Updated name', monthlyBaseSalary: '7000.00' });

    expect(result.employee).toMatchObject({ fullName: 'Updated name', monthlyBaseSalary: '7000.00' });
    expect(await database.select({ month: employeeSalaryPeriods.effectiveMonth, amount: employeeSalaryPeriods.baseSalary })
      .from(employeeSalaryPeriods).where(eq(employeeSalaryPeriods.employeeId, created.id)).orderBy(asc(employeeSalaryPeriods.effectiveMonth)))
      .toEqual([{ month: '2026-07-01', amount: '5000.00' }, { month: '2026-09-01', amount: '7000.00' }]);
    expect(await database.select().from(financialAuditEvents)).toEqual([
      expect.objectContaining({ entityType: 'salary', action: 'update', beforeState: { amount: '5000.00' }, afterState: expect.objectContaining({ amount: '7000.00' }) }),
    ]);
    expect(await database.select().from(auditEvents).where(eq(auditEvents.module, 'payroll'))).toHaveLength(1);
  });

  it('rolls back employee fields and payroll writes when payroll fails', async () => {
    const { repository, payroll, created } = await salaryFixture();
    const service = createEmployeeService(repository, undefined, undefined, undefined, undefined, {
      async updateBaseSalary(...args: Parameters<typeof payroll.updateBaseSalary>) {
        await payroll.updateBaseSalary(...args);
        throw new Error('Payroll failed');
      },
    });

    await expect(service.update(created.id, { fullName: 'Must roll back', monthlyBaseSalary: '7000.00' })).rejects.toThrow('Payroll failed');
    expect(await repository.findActiveById(created.id)).toMatchObject({ fullName: created.fullName, monthlyBaseSalary: '5000.00' });
    expect(await database.select().from(employeeSalaryPeriods)).toHaveLength(0);
    expect(await database.select().from(financialAuditEvents)).toHaveLength(0);
    expect(await database.select().from(auditEvents).where(eq(auditEvents.action, 'update'))).toHaveLength(0);
  });

  it('rolls back salary history and audit when a later employee image write fails', async () => {
    const { payroll, repository, created } = await salaryFixture();
    let salaryWritten = false;
    const service = createEmployeeService(repository, undefined, undefined, undefined, undefined, {
      async updateBaseSalary(...args: Parameters<typeof payroll.updateBaseSalary>) {
        const result = await payroll.updateBaseSalary(...args);
        salaryWritten = result.kind === 'success';
        return result;
      },
    });
    await expect(service.update(created.id, {
      fullName: 'Must roll back', monthlyBaseSalary: '7000.00',
      images: { personal: { ...image('replacement'), sizeBytes: 0 } },
    })).rejects.toThrow();

    expect(salaryWritten).toBe(true);
    expect(await repository.findActiveById(created.id)).toMatchObject({ fullName: created.fullName, monthlyBaseSalary: '5000.00' });
    expect(await database.select().from(employeeSalaryPeriods)).toHaveLength(0);
    expect(await database.select().from(financialAuditEvents)).toHaveLength(0);
    expect(await database.select().from(auditEvents).where(eq(auditEvents.action, 'update'))).toHaveLength(0);
  });

  it('atomically reassigns a checked-out employee and preserves branch history', async () => {
    const oldBranch = await branchModule.service.create({ name: 'Old branch', location: 'Cairo', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const newBranch = await branchModule.service.create({ name: 'New branch', location: 'Giza', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await employeeModule.service.create(employee(oldBranch.id, '01012345678'));
    await database.insert(branchCashierRoster).values({
      branchId: oldBranch.id,
      employeeId: created.id,
      createdAt: new Date(),
    });
    const rosterMembership = (await database.select({ id: branchCashierRoster.id })
      .from(branchCashierRoster).where(eq(branchCashierRoster.employeeId, created.id)).limit(1))[0];
    if (!rosterMembership) throw new Error('Expected the roster membership fixture to exist');

    const updated = await employeeModule.service.update(created.id, { branchId: newBranch.id });

    expect(updated.employee.branchId).toBe(newBranch.id);
    expect(await database.select().from(branchCashierRoster)
      .where(eq(branchCashierRoster.employeeId, created.id))).toHaveLength(0);
    const history = await database.select().from(employeeBranchAssignments)
      .where(eq(employeeBranchAssignments.employeeId, created.id)).orderBy(asc(employeeBranchAssignments.effectiveFrom));
    expect(history).toHaveLength(2);
    expect(history[0]).toMatchObject({ branchId: oldBranch.id });
    expect(history[0]!.effectiveTo).not.toBeNull();
    expect(history[1]).toMatchObject({ branchId: newBranch.id, effectiveTo: null });
    await expect(database.insert(employeeBranchAssignments).values({
      employeeId: created.id, branchId: oldBranch.id, effectiveFrom: new Date(), createdAt: new Date(),
    })).rejects.toThrow();
    const event = (await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'branch_reassign')).limit(1))[0];
    expect(event?.relatedIds).toEqual({ previousBranchId: String(oldBranch.id), branchId: String(newBranch.id) });
    const rosterEvent = (await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'remove_on_branch_reassign')).limit(1))[0];
    expect(rosterEvent).toMatchObject({
      entityType: 'branch_cashier_roster',
      entityId: String(rosterMembership.id),
      relatedIds: { branchId: String(oldBranch.id), employeeId: String(created.id) },
    });
  });
  it('creates concurrent employees with distinct incremental codes and locks the branch', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await Promise.all([employeeModule.service.create(employee(branch.id, '01012345678')), employeeModule.service.create(employee(branch.id, '01112345678'))]);
    expect(created.map((item) => item.employeeCode).sort()).toEqual([1, 2]);
    expect((await employeeModule.service.list({ search: '%', page: 1, pageSize: 20 })).total).toBe(0);
    await expect(branchModule.service.remove(branch.id)).rejects.toMatchObject({ code: 'BRANCH_REFERENCED' });
  });
  it('narrows the list to one chosen employee', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const first = await employeeModule.service.create(employee(branch.id, '01012345678'));
    await employeeModule.service.create(employee(branch.id, '01112345678'));
    await expect(employeeModule.service.list({ employeeId: first.id, page: 1, pageSize: 20 }))
      .resolves.toMatchObject({ total: 1, items: [{ id: first.id }] });
  });
  it('releases deleted employee phones while preserving the employee history', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await employeeModule.service.create(employee(branch.id, '01012345678')); await employeeModule.service.remove(created.id);
    expect((await employeeModule.service.list({ page: 1, pageSize: 20 })).total).toBe(0);
    expect((await database.select().from(employees).where(eq(employees.id, created.id)))[0]?.deletedAt).not.toBeNull();
    expect((await database.select().from(employeeEmploymentPeriods)
      .where(eq(employeeEmploymentPeriods.employeeId, created.id)))[0]?.activeTo).not.toBeNull();
    expect(await database.select().from(employeePhoneReservations)
      .where(eq(employeePhoneReservations.employeeId, created.id))).toHaveLength(0);
    await expect(employeeModule.service.create({
      ...employee(branch.id, '01112345678'),
      whatsappPhone: '01012345678',
    })).resolves.toMatchObject({ personalPhone: '01112345678', whatsappPhone: '01012345678' });
  });
  it('revokes sessions on deactivation so reactivation cannot resurrect them', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await employeeModule.service.create(employee(branch.id, '01012345678'));
    await database.insert(authSessions).values({ id: 'deactivate-session', tokenHash: 'd'.repeat(64), actorType: 'employee', employeeId: created.id, createdAt: new Date(), revokedAt: null });

    await employeeModule.service.deactivate(created.id, deactivation);

    expect((await database.select().from(authSessions).where(eq(authSessions.id, 'deactivate-session')))[0]!.revokedAt).not.toBeNull();
    await expect(employeeModule.service.create({
      ...employee(branch.id, '01112345678'),
      whatsappPhone: '01012345678',
    })).rejects.toMatchObject({ code: 'EMPLOYEE_PHONE_EXISTS' });
    await employeeModule.service.activate(created.id);
    // Reactivation must not restore access: the session stays revoked and the pre-deactivation
    // credential version is stale, so tokens minted before deactivation cannot be replayed.
    expect((await database.select().from(authSessions).where(eq(authSessions.id, 'deactivate-session')))[0]!.revokedAt).not.toBeNull();
    await expect(createDrizzleAuthRepositories(database).sessions.createEmployeeIfCurrent(
      { id: 'stale-after-reactivation', tokenHash: 'e'.repeat(64), actorType: 'employee', employeeId: created.id, expiresAt: new Date('2030-01-01T00:00:00.000Z'), revokedAt: null },
      1,
      () => Promise.resolve(true),
      () => Promise.resolve(true),
    )).resolves.toBe('credentials_changed');
    const sessionEvents = await database.select().from(auditEvents)
      .where(eq(auditEvents.module, 'auth')).orderBy(asc(auditEvents.id));
    expect(sessionEvents.map(({ action, entityId, relatedIds }) => ({ action, entityId, relatedIds }))).toEqual([
      { action: 'session_revoke', entityId: 'deactivate-session', relatedIds: { employeeId: String(created.id) } },
    ]);
  });
  it('atomically revokes sessions on PIN reset and deletion', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await employeeModule.service.create(employee(branch.id, '01012345678'));
    await database.insert(authSessions).values({ id: 'pin-reset-session', tokenHash: 'a'.repeat(64), actorType: 'employee', employeeId: created.id, createdAt: new Date(), revokedAt: null });
    await employeeModule.service.update(created.id, { pin: '4321' });
    expect((await database.select().from(authSessions).where(eq(authSessions.id, 'pin-reset-session')))[0]!.revokedAt).not.toBeNull();
    await expect(createDrizzleAuthRepositories(database).sessions.createEmployeeIfCurrent(
      { id: 'stale-login', tokenHash: 'c'.repeat(64), actorType: 'employee', employeeId: created.id, expiresAt: new Date('2030-01-01T00:00:00.000Z'), revokedAt: null },
      1,
      () => Promise.resolve(true),
      () => Promise.resolve(true),
    )).resolves.toBe('credentials_changed');
    await database.insert(authSessions).values({ id: 'delete-session', tokenHash: 'b'.repeat(64), actorType: 'employee', employeeId: created.id, createdAt: new Date(), revokedAt: null });
    await employeeModule.service.remove(created.id);
    expect((await database.select().from(authSessions).where(eq(authSessions.id, 'delete-session')))[0]!.revokedAt).not.toBeNull();
    const events = await database.select().from(auditEvents)
      .where(eq(auditEvents.module, 'employees')).orderBy(asc(auditEvents.id));
    expect(events.map(({ action }) => action)).toEqual(['create', 'pin_reset', 'delete']);
    const sessionEvents = await database.select().from(auditEvents)
      .where(eq(auditEvents.module, 'auth')).orderBy(asc(auditEvents.id));
    expect(sessionEvents.map(({ action, entityId, relatedIds }) => ({
      action, entityId, relatedIds,
    }))).toEqual([
      { action: 'session_revoke', entityId: 'pin-reset-session', relatedIds: { employeeId: String(created.id) } },
      { action: 'session_revoke', entityId: 'delete-session', relatedIds: { employeeId: String(created.id) } },
    ]);
    expect(events[0]?.afterState).toMatchObject({ pinHash: '[REDACTED]' });
    expect(JSON.stringify(events)).not.toContain('$argon2');
  });
  it('returns branch-not-found when the branch is deleted after the preliminary check', async () => {
    const branch = await branchModule.service.create({ name: 'Race branch', location: 'Cairo', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const repository = createDrizzleEmployeeRepository(database);
    let releaseCheck!: () => void;
    let signalChecked!: () => void;
    const checked = new Promise<void>((resolve) => { signalChecked = resolve; });
    const released = new Promise<void>((resolve) => { releaseCheck = resolve; });
    const service = createEmployeeService({
      ...repository,
      async branchExists(id) {
        const exists = await repository.branchExists(id);
        signalChecked();
        await released;
        return exists;
      },
    });

    const creation = service.create(employee(branch.id, '01012345678'));
    await checked;
    await branchModule.service.remove(branch.id);
    releaseCheck();

    await expect(creation).rejects.toMatchObject({ code: 'EMPLOYEE_BRANCH_NOT_FOUND' });
  });

  it('snapshots the old duration when an employee edit races midnight absence generation', async () => {
    const branch = await branchModule.service.create({ name: 'Employee edit race', location: 'Cairo', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    let clock = new Date('2026-07-01T09:00:00.000Z');
    let reconcile: NonNullable<Parameters<typeof createDrizzleEmployeeRepository>[2]> = () => Promise.resolve(0);
    let signalEditLocked!: () => void;
    let releaseEdit!: () => void;
    const editLocked = new Promise<void>((resolve) => { signalEditLocked = resolve; });
    const editReleased = new Promise<void>((resolve) => { releaseEdit = resolve; });
    let gateEdit = false;
    const repository = createDrizzleEmployeeRepository(
      database,
      () => clock,
      async (...input) => {
        if (gateEdit) {
          signalEditLocked();
          await editReleased;
        }
        return reconcile(...input);
      },
    );
    const service = createEmployeeService(repository);
    const shifts = createShiftsModule(database);
    const attendance = createDrizzleAttendanceRepository(database, {
      now: () => clock,
      timeZone: 'Africa/Cairo',
      isFinanciallyLocked: () => Promise.resolve(false),
      readRequiredDuration: (employeeId, context, includeDeleted) => (
        shifts.service.readRequiredDurationForCheckIn(employeeId, context, includeDeleted)
      ),
    });
    reconcile = attendance.reconcileDueAbsencesForEmployee;
    const created = await service.create(employee(branch.id, '01012345678'));
    clock = new Date('2026-07-20T21:00:01.000Z');
    await attendance.ensureAbsenceJob('2026-07-20', new Date('2026-07-20T21:00:00.000Z'));
    gateEdit = true;

    const edit = service.update(created.id, { shiftDurationMinutes: 480 });
    await editLocked;
    const generation = attendance.generateAbsences('2026-07-20');
    releaseEdit();
    await Promise.all([edit, generation]);

    expect((await database.select().from(attendanceDailyRecords))[0]).toMatchObject({
      employeeId: created.id,
      attendanceDate: '2026-07-20',
      absenceRequiredMinutes: 600,
    });
    expect((await database.select({ duration: employees.shiftDurationMinutes })
      .from(employees).where(eq(employees.id, created.id)))[0]?.duration).toBe(480);
  });

  it('lists outstanding debts newest first and settles one exactly once', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await employeeModule.service.create(employee(branch.id, '01012345678'));
    await database.insert(employeeOutstandingDebts).values([
      { employeeId: created.id, payrollMonth: '2026-07-01', amount: '300.00', createdAt: new Date('2026-07-31T12:00:00.000Z') },
      { employeeId: created.id, payrollMonth: '2026-08-01', amount: '450.00', createdAt: new Date('2026-08-19T12:00:00.000Z') },
    ]);

    const debts = await employeeModule.service.listDebts(created.id);

    expect(debts.map((debt) => debt.payrollMonth)).toEqual(['2026-08-01', '2026-07-01']);
    expect(debts.every((debt) => debt.settledAt === null)).toBe(true);

    const settled = await employeeModule.service.settleDebt(created.id, debts[0]!.id);

    expect(settled.settledAt).toBeInstanceOf(Date);
    await expect(employeeModule.service.settleDebt(created.id, debts[0]!.id))
      .rejects.toMatchObject({ code: 'EMPLOYEE_DEBT_ALREADY_SETTLED' });
    const audit = (await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'debt_settle')).limit(1))[0];
    expect(audit).toMatchObject({ module: 'employees', entityType: 'employee_outstanding_debt', entityId: String(debts[0]!.id) });
  });

  it('refuses to settle a debt that belongs to another employee', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const owner = await employeeModule.service.create(employee(branch.id, '01012345678'));
    const other = await employeeModule.service.create(employee(branch.id, '01112345678'));
    await database.insert(employeeOutstandingDebts).values({ employeeId: owner.id, payrollMonth: '2026-08-01', amount: '450.00', createdAt: new Date() });
    const debt = (await employeeModule.service.listDebts(owner.id))[0]!;

    await expect(employeeModule.service.settleDebt(other.id, debt.id))
      .rejects.toMatchObject({ code: 'EMPLOYEE_DEBT_NOT_FOUND' });
  });

  const figures = {
    netSalaryBeforeSettlement: '1500.00',
    advancesRecovered: '3000.00',
    writeOffAmount: '0.00',
    forfeitedSalaryAmount: '0.00',
    cashCollectedAmount: '0.00',
    debtRecordedAmount: '1000.00',
    finalNetSalary: '-1500.00',
  };
  const settling = (openSession = false) => createEmployeesModule(
    database,
    16_777_216,
    { hasOpenSession: async () => openSession, hasAnyOpenSession: async () => openSession },
    undefined,
    undefined,
    {
      prepareEmployeeDeletion: async () => undefined,
      prepareEmployeeDeactivation: async () => figures,
    },
  );
  const leaving = { ...deactivation, reason: 'استقالة', lastWorkingDay: '2026-08-19' } as const;

  it('freezes the settlement figures onto a termination record', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await settling().service.create(employee(branch.id, '01012345678'));

    await settling().service.deactivate(created.id, leaving);

    const rows = await database.select().from(employeeTerminations)
      .where(eq(employeeTerminations.employeeId, created.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      reason: 'استقالة',
      lastWorkingDay: '2026-08-19',
      terminatedByType: 'system',
      ...figures,
    });
  });

  it('carries the reason through a deactivation deferred to check-out', async () => {
    const branch = await branchModule.service.create({ name: 'فرع', location: 'القاهرة', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 50 });
    const created = await settling(true).service.create(employee(branch.id, '01012345678'));

    const deferred = await settling(true).service.deactivate(created.id, leaving);

    expect(deferred.pendingUntilCheckOut).toBe(true);
    expect(await database.select().from(employeeTerminations)
      .where(eq(employeeTerminations.employeeId, created.id))).toHaveLength(0);
    expect((await database.select().from(employeePendingDeactivations)
      .where(eq(employeePendingDeactivations.employeeId, created.id)))[0])
      .toMatchObject({ reason: 'استقالة', lastWorkingDay: '2026-08-19' });

    await database.transaction((transaction) => settling(true).service
      .applyPendingDeactivation(created.id, new Date(), transaction));

    expect((await database.select().from(employeeTerminations)
      .where(eq(employeeTerminations.employeeId, created.id)))[0])
      .toMatchObject({ reason: 'استقالة', lastWorkingDay: '2026-08-19', ...figures });
  });
});
