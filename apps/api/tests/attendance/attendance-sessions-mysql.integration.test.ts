import {
  attendanceDailyRecords,
  attendanceDeniedAttempts,
  attendanceEvents,
  attendanceJobs,
  attendanceSessions,
  auditEvents,
  authSessions,
  branches,
  employeeBranchAssignments,
  employeeEmploymentPeriods,
  employees,
} from '@capella/database/schema';
import { and, asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createAttendanceModule } from '../../src/modules/attendance/attendance-module.js';
import { createDrizzleAttendanceRepository } from '../../src/modules/attendance/attendance-repository.js';
import { createDrizzleAuthRepositories } from '../../src/modules/auth/auth-repositories.js';
import {
  createDeviceLoginEligibility,
  createDrizzleDeviceRepository,
} from '../../src/modules/devices/devices-repository.js';
import {
  createFixtures,
  cleanDatabase,
  database,
  fixedNow,
  mutation,
  repository,
} from './attendance-mysql-fixtures.js';

beforeEach(cleanDatabase);
afterEach(cleanDatabase);

describe('MySQL-backed attendance sessions', () => {
  it('rejects historical overlaps and preserves day-off and payroll locks', async () => {
    const { employeeId, branchId } = await createFixtures();
    const repo = repository();
    await repo.manualCheckIn({ employeeId, occurredAt: new Date('2026-07-19T19:00:00Z') });
    await expect(repo.manualSession({ employeeId, checkInAt: new Date('2026-07-20T00:00:00Z'), checkOutAt: new Date('2026-07-20T05:00:00Z') })).resolves.toMatchObject({ kind: 'overlap' });
    await database.insert(attendanceDailyRecords).values({ employeeId, branchId, attendanceDate: '2026-07-18', status: 'weekly_day_off', absenceRequiredMinutes: 480, dayOffConvertedAt: fixedNow, createdAt: fixedNow, updatedAt: fixedNow });
    await expect(repo.manualSession({ employeeId, checkInAt: new Date('2026-07-18T05:00:00Z'), checkOutAt: new Date('2026-07-18T13:00:00Z') })).resolves.toMatchObject({ kind: 'weekly_day_off' });
    const locked = createDrizzleAttendanceRepository(database, { now: () => fixedNow, isFinanciallyLocked: async () => true, readRequiredDuration: async () => 480 });
    await expect(locked.manualSession({ employeeId, checkInAt: new Date('2026-07-17T05:00:00Z'), checkOutAt: new Date('2026-07-17T13:00:00Z') })).resolves.toMatchObject({ kind: 'financially_locked' });
    expect(await database.select().from(attendanceSessions)).toHaveLength(1);
  });
  it('records a closed historical session while leaving the current shift, login, and deferred actions untouched', async () => {
    const { employeeId } = await createFixtures();
    const afterSessionClosed = vi.fn();
    const repo = createDrizzleAttendanceRepository(database, { now: () => fixedNow, timeZone: 'Africa/Cairo', isFinanciallyLocked: async () => false, readRequiredDuration: async () => 480, afterSessionClosed });
    const today = await repo.manualCheckIn({ employeeId, occurredAt: fixedNow });
    expect(today.kind).toBe('success');
    const sessionId = crypto.randomUUID();
    await database.insert(authSessions).values({ id: sessionId, tokenHash: 'historical-session-test'.padEnd(64, '0'), actorType: 'employee', employeeId, createdAt: fixedNow, expiresAt: new Date(fixedNow.getTime() + 3_600_000), revokedAt: null });
    const past = await repo.manualSession?.({ employeeId, checkInAt: new Date('2026-07-19T05:00:00Z'), checkOutAt: new Date('2026-07-19T13:30:00Z') });
    expect(past).toMatchObject({ kind: 'success', session: { checkInAt: new Date('2026-07-19T05:00:00Z'), checkOutAt: new Date('2026-07-19T13:30:00Z'), workedMinutes: 510, overtimeMinutes: 30, flagged: false } });
    expect((await database.select().from(attendanceSessions).where(and(eq(attendanceSessions.employeeId, employeeId), eq(attendanceSessions.attendanceDate, '2026-07-20'))))[0]!.checkOutAt).toBeNull();
    expect((await database.select().from(authSessions).where(eq(authSessions.id, sessionId)))[0]!.revokedAt).toBeNull();
    expect(afterSessionClosed).not.toHaveBeenCalled();
    expect((await database.select().from(attendanceJobs)).filter((job) => job.status === 'scheduled')).toHaveLength(1);
    expect((await database.select().from(attendanceEvents)).filter((event) => event.sessionId !== (today.kind === 'success' ? today.session.id : 0))).toHaveLength(2);
  });
  it('lists only active, non-deleted employees with an open session in the branch', async () => {
    const { branchId, employeeId } = await createFixtures();
    const repo = repository();
    await database.update(employees).set({ fullName: 'Present Employee' })
      .where(eq(employees.id, employeeId));
    await repo.manualCheckIn({ employeeId, occurredAt: fixedNow });

    await expect(repo.listPresentEmployees(branchId)).resolves.toEqual([{
      id: employeeId,
      employeeCode: 42,
      fullName: 'Present Employee',
      branchId,
    }]);
    await expect(repo.listPresentEmployees(branchId + 1)).resolves.toEqual([]);

    await database.update(employees).set({ employmentStatus: 'inactive' })
      .where(eq(employees.id, employeeId));
    await expect(repo.listPresentEmployees(branchId)).resolves.toEqual([]);

    await database.update(employees).set({
      employmentStatus: 'active',
      deletedAt: fixedNow,
    }).where(eq(employees.id, employeeId));
    await expect(repo.listPresentEmployees(branchId)).resolves.toEqual([]);
  });

  it('runs without a payroll financial-lock capability', async () => {
    const { employeeId } = await createFixtures();
    const module = createAttendanceModule(
      database,
      { verify: () => Promise.resolve(null) },
      { compare: () => Promise.resolve({ kind: 'failed' }) },
      {
        readRequiredDuration: () => Promise.resolve(480),
        now: () => fixedNow,
        timeZone: 'Africa/Cairo',
      },
    );

    await expect(module.repository.manualCheckIn({
      employeeId,
      occurredAt: fixedNow,
    })).resolves.toMatchObject({ kind: 'success' });
  });

  it('snapshots the original branch for backdated attendance created after reassignment', async () => {
    const { branchId, employeeId } = await createFixtures();
    const sessionAt = new Date('2026-07-19T06:00:00.000Z');
    const newBranchResult = await database.insert(branches).values({
      name: 'New attendance branch', nameNormalized: `new-attendance-${Date.now()}`,
      location: 'Giza', latitude: 30, longitude: 31, gpsAccuracyMeters: 5,
      attendanceRadiusMeters: 100, hasEverBeenReferenced: true, createdAt: fixedNow, updatedAt: fixedNow,
    });
    const newBranchId = Number(newBranchResult[0].insertId);
    await database.update(employeeBranchAssignments).set({ effectiveTo: fixedNow })
      .where(and(eq(employeeBranchAssignments.employeeId, employeeId), eq(employeeBranchAssignments.branchId, branchId)));
    await database.insert(employeeBranchAssignments).values({ employeeId, branchId: newBranchId, effectiveFrom: fixedNow, createdAt: fixedNow });
    await database.update(employees).set({ branchId: newBranchId, updatedAt: fixedNow }).where(eq(employees.id, employeeId));
    await expect(repository().manualCheckIn({ employeeId, occurredAt: sessionAt }))
      .resolves.toMatchObject({ kind: 'success' });

    const result = await repository().listSessions({ page: 1, pageSize: 20 });
    expect(result.items[0]).toMatchObject({ employeeId, branchId });
    expect((await repository().listSessions({ branchId, page: 1, pageSize: 20 })).total).toBe(1);
    expect((await repository().listSessions({ branchId: newBranchId, page: 1, pageSize: 20 })).total).toBe(0);
  });
  it('sorts sessions and missing check-ins by the chosen column', async () => {
    const { branchId, employeeId } = await createFixtures();
    const secondResult = await database.insert(employees).values({
      employeeCode: 43, fullName: 'أ موظف', personalPhone: '01000000043', whatsappPhone: '01000000043',
      pinHash: 'hash', credentialVersion: 1, age: 30, address: 'القاهرة', branchId, shiftDurationMinutes: 480,
      monthlyBaseSalary: '5000.00', deletedAt: null, createdAt: new Date('2026-07-01T09:00:00.000Z'), updatedAt: fixedNow,
    });
    const secondId = Number(secondResult[0].insertId);
    await database.insert(employeeBranchAssignments).values({
      employeeId: secondId, branchId, effectiveFrom: new Date('2026-07-01T09:00:00.000Z'), createdAt: new Date('2026-07-01T09:00:00.000Z'),
    });
    const repo = repository();
    const session = (id: number, checkInAt: string, checkOutAt: string) =>
      repo.manualSession({ employeeId: id, checkInAt: new Date(checkInAt), checkOutAt: new Date(checkOutAt) });
    await session(employeeId, '2026-07-17T05:00:00Z', '2026-07-17T13:00:00Z');
    await session(employeeId, '2026-07-18T07:00:00Z', '2026-07-18T12:00:00Z');
    await session(secondId, '2026-07-19T04:00:00Z', '2026-07-19T14:00:00Z');
    type Key = 'name' | 'branch' | 'date' | 'checkIn' | 'worked';
    const listed = async (orderBy: Key, orderDir: 'asc' | 'desc') =>
      (await repo.listSessions({ orderBy, orderDir, dateTo: '2026-07-19', page: 1, pageSize: 20 }))
        .items.map((item) => `${item.employeeCode}:${item.attendanceDate}`);

    await expect(listed('date', 'asc')).resolves.toEqual(['42:2026-07-17', '42:2026-07-18', '43:2026-07-19']);
    await expect(listed('worked', 'desc')).resolves.toEqual(['43:2026-07-19', '42:2026-07-17', '42:2026-07-18']);
    await expect(listed('checkIn', 'desc')).resolves.toEqual(['43:2026-07-19', '42:2026-07-18', '42:2026-07-17']);
    await expect(listed('name', 'asc')).resolves.toEqual(['43:2026-07-19', '42:2026-07-18', '42:2026-07-17']);
    await expect(listed('branch', 'asc')).resolves.toEqual(['43:2026-07-19', '42:2026-07-18', '42:2026-07-17']);

    const absent = async (orderBy: Key, orderDir: 'asc' | 'desc') =>
      (await repo.listSessions({ state: 'absent', orderBy, orderDir, dateFrom: '2026-07-17', dateTo: '2026-07-19', page: 1, pageSize: 20 }))
        .items.map((item) => `${item.employeeCode}:${item.attendanceDate}`);
    await expect(absent('name', 'asc')).resolves.toEqual(['43:2026-07-18', '43:2026-07-17', '42:2026-07-19']);
    await expect(absent('name', 'desc')).resolves.toEqual(['42:2026-07-19', '43:2026-07-18', '43:2026-07-17']);
    await expect(absent('date', 'asc')).resolves.toEqual(['43:2026-07-17', '43:2026-07-18', '42:2026-07-19']);
  });

  it('lists employees who did not check in, and skips sessions and weekly days off', async () => {
    const { branchId, employeeId } = await createFixtures();
    const present = await database.insert(employees).values({
      employeeCode: 43,
      fullName: 'حضر',
      personalPhone: '01000000043',
      whatsappPhone: '01000000043',
      pinHash: 'hash',
      credentialVersion: 1,
      age: 30,
      address: 'القاهرة',
      branchId,
      shiftDurationMinutes: 480,
      monthlyBaseSalary: '5000.00',
      deletedAt: null,
      createdAt: new Date('2026-07-01T09:00:00.000Z'),
      updatedAt: fixedNow,
    });
    const presentId = Number(present[0].insertId);
    await database.insert(employeeBranchAssignments).values({
      employeeId: presentId,
      branchId,
      effectiveFrom: new Date('2026-07-01T09:00:00.000Z'),
      createdAt: new Date('2026-07-01T09:00:00.000Z'),
    });
    await repository().manualCheckIn({ employeeId: presentId, occurredAt: fixedNow });
    const off = await database.insert(employees).values({
      employeeCode: 44,
      fullName: 'راحة',
      personalPhone: '01000000044',
      whatsappPhone: '01000000044',
      pinHash: 'hash',
      credentialVersion: 1,
      age: 30,
      address: 'القاهرة',
      branchId,
      shiftDurationMinutes: 480,
      monthlyBaseSalary: '5000.00',
      deletedAt: null,
      createdAt: new Date('2026-07-01T09:00:00.000Z'),
      updatedAt: fixedNow,
    });
    const offId = Number(off[0].insertId);
    await database.insert(employeeBranchAssignments).values({
      employeeId: offId,
      branchId,
      effectiveFrom: new Date('2026-07-01T09:00:00.000Z'),
      createdAt: new Date('2026-07-01T09:00:00.000Z'),
    });
    await database.insert(attendanceDailyRecords).values({
      employeeId: offId,
      branchId,
      attendanceDate: '2026-07-20',
      status: 'weekly_day_off',
      absenceRequiredMinutes: 480,
      dayOffConvertedAt: fixedNow,
      replacedBySessionId: null,
      replacedAt: null,
      createdAt: fixedNow,
      updatedAt: fixedNow,
    });

    const absent = await repository().listSessions({
      state: 'absent',
      dateFrom: '2026-07-20',
      dateTo: '2026-07-20',
      page: 1,
      pageSize: 20,
    });

    expect(absent.items.map((item) => item.employeeId)).toEqual([employeeId]);
    expect(absent.items[0]).toMatchObject({
      employeeCode: 42,
      attendanceDate: '2026-07-20',
      branchId,
      checkInAt: null,
      checkOutAt: null,
    });
    expect(absent.total).toBe(1);
    const everyone = await repository().listSessions({ page: 1, pageSize: 20 });
    expect(everyone.items.every((item) => item.checkInAt !== null)).toBe(true);
  });

  it('lists absences from dateFrom through today when dateTo is omitted', async () => {
    const { employeeId } = await createFixtures();

    const result = await repository().listSessions({
      state: 'absent', dateFrom: '2026-07-19', page: 1, pageSize: 20,
    });

    expect(result.items.map((item) => [item.employeeId, item.attendanceDate])).toEqual([
      [employeeId, '2026-07-20'],
      [employeeId, '2026-07-19'],
    ]);
  });

  it('bounds a dateTo-only absence search to 366 days', async () => {
    const { employeeId } = await createFixtures();
    await database.update(employees).set({ createdAt: new Date('2025-01-01T09:00:00.000Z') })
      .where(eq(employees.id, employeeId));

    const result = await repository().listSessions({
      state: 'absent', dateTo: '2026-07-19', page: 1, pageSize: 366,
    });

    expect(result.total).toBe(366);
    expect(result.items[0]?.attendanceDate).toBe('2026-07-19');
    expect(result.items.at(-1)?.attendanceDate).toBe('2025-07-19');
  });

  it('does not create absence rows for future dates', async () => {
    await createFixtures();
    const repo = repository();

    const futureOnly = await repo.listSessions({
      state: 'absent', dateFrom: '2026-07-21', page: 1, pageSize: 20,
    });
    const crossingToday = await repo.listSessions({
      state: 'absent', dateFrom: '2026-07-19', dateTo: '2026-07-22', page: 1, pageSize: 20,
    });

    expect(futureOnly).toEqual({ items: [], total: 0 });
    expect(crossingToday.items.map((item) => item.attendanceDate)).toEqual([
      '2026-07-20', '2026-07-19',
    ]);
  });

  it('serializes concurrent check-ins into one session for the Cairo date', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const repo = repository();

    const results = await Promise.all([
      repo.checkIn(mutation(employeeId, deviceId)),
      repo.checkIn(mutation(employeeId, deviceId)),
    ]);

    expect(results.filter(({ kind }) => kind === 'success')).toHaveLength(1);
    expect(results.filter(({ kind }) => kind === 'session_exists')).toHaveLength(1);
    expect(await database.select().from(attendanceSessions)).toHaveLength(1);
    expect(await database.select().from(attendanceEvents)).toHaveLength(1);
  });

  it('captures the required duration through the transaction-aware Shifts gateway', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const readRequiredDuration = vi.fn(async () => 360);
    const repo = repository(readRequiredDuration);

    const result = await repo.checkIn(mutation(employeeId, deviceId));

    expect(result).toMatchObject({ kind: 'success', session: { requiredMinutes: 360 } });
    expect(readRequiredDuration).toHaveBeenCalledWith(employeeId, expect.anything(), false);
  });

  it('uses the historical Shift gateway mode for an eligible deletion-date manual event', async () => {
    const { employeeId } = await createFixtures();
    const deletedAt = new Date('2026-07-20T10:00:00.000Z');
    await database.update(employees).set({ deletedAt }).where(eq(employees.id, employeeId));
    const readRequiredDuration = vi.fn(async () => 480);
    const repo = repository(readRequiredDuration);

    await expect(repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-20T09:59:59.999Z'),
    })).resolves.toMatchObject({ kind: 'success', session: { requiredMinutes: 480 } });
    expect(readRequiredDuration).toHaveBeenCalledWith(employeeId, expect.anything(), true);
  });

  it('closes the open session with whole-minute overtime and immutable event snapshots', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const repo = repository();
    await repo.checkIn(mutation(employeeId, deviceId));
    await database.insert(authSessions).values({
      id: '10000000-0000-4000-8000-000000000001',
      tokenHash: 'a'.repeat(64),
      actorType: 'employee',
      employeeId,
      createdAt: fixedNow,
      revokedAt: null,
    });
    const checkOutAt = new Date(fixedNow.getTime() + 481 * 60_000 + 59_999);

    const result = await repo.checkOut({
      ...mutation(employeeId, deviceId, checkOutAt),
      eventType: 'check_out',
    });

    expect(result).toMatchObject({
      kind: 'success',
      session: { workedMinutes: 481, overtimeMinutes: 1, shortageMinutes: 0 },
    });
    const events = await database.select().from(attendanceEvents).orderBy(asc(attendanceEvents.id));
    expect(events.map(({ eventType, source }) => ({ eventType, source }))).toEqual([
      { eventType: 'check_in', source: 'personal_device' },
      { eventType: 'check_out', source: 'personal_device' },
    ]);
    expect((await database.select().from(authSessions))[0]?.revokedAt).toEqual(fixedNow);
    const attendanceAudit = await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'employee_check_out'));
    expect(attendanceAudit[0]).toMatchObject({
      actorType: 'employee',
      actorIdentifier: String(employeeId),
      relatedIds: expect.objectContaining({
        employeeId: String(employeeId),
        sessionId: expect.any(String),
        eventId: expect.any(String),
        deviceId: String(deviceId),
      }),
      beforeState: expect.objectContaining({
        checkOutAt: null,
        workedMinutes: null,
        overtimeMinutes: null,
        shortageMinutes: null,
        automaticTimeoutAt: null,
        flagged: false,
      }),
    });
  });

  it('cannot leave a new login active when login races with checkout', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const attendance = repository();
    const sessions = createDrizzleAuthRepositories(database, () => fixedNow).sessions;
    await attendance.checkIn(mutation(employeeId, deviceId));

    const [loginResult, checkOutResult] = await Promise.all([
      sessions.createEmployeeIfCurrent({
        id: '20000000-0000-4000-8000-000000000002',
        tokenHash: 'b'.repeat(64),
        actorType: 'employee',
        employeeId,
        expiresAt: new Date('2030-01-01T00:00:00.000Z'),
        revokedAt: null,
      }, 3, () => Promise.resolve(true), (context) => attendance.hasOpenSession(employeeId, context)),
      attendance.checkOut({
        ...mutation(employeeId, deviceId, new Date(fixedNow.getTime() + 60_000)),
        eventType: 'check_out',
      }),
    ]);

    expect(['created', 'attendance_required']).toContain(loginResult);
    expect(checkOutResult.kind).toBe('success');
    expect((await database.select().from(authSessions)).every(({ revokedAt }) => revokedAt !== null)).toBe(true);
  });

  it('rejects session creation when the verified device was revoked before the locked recheck', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const attendance = repository();
    const sessions = createDrizzleAuthRepositories(database, () => fixedNow).sessions;
    const eligibility = createDeviceLoginEligibility();
    await attendance.checkIn(mutation(employeeId, deviceId));
    await createDrizzleDeviceRepository(database, () => fixedNow).revoke(deviceId);

    const result = await sessions.createEmployeeIfCurrent({
      id: '40000000-0000-4000-8000-000000000004',
      tokenHash: 'd'.repeat(64),
      actorType: 'employee',
      employeeId,
      expiresAt: new Date('2030-01-01T00:00:00.000Z'),
      revokedAt: null,
    }, 3, (context) => eligibility.isActiveEmployeeDevice(deviceId, employeeId, context),
    (context) => attendance.hasOpenSession(employeeId, context));

    expect(result).toBe('device_invalid');
    expect(await database.select().from(authSessions)).toHaveLength(0);
  });

  it('clears the without-permission mark when backdated attendance replaces the absence', async () => {
    const { branchId, employeeId } = await createFixtures();
    const absenceResult = await database.insert(attendanceDailyRecords).values({
      employeeId, branchId, attendanceDate: '2026-07-10', status: 'absence',
      absenceRequiredMinutes: 480, withoutPermissionAt: fixedNow,
      createdAt: fixedNow, updatedAt: fixedNow,
    });

    await expect(repository().manualCheckIn({
      employeeId, occurredAt: new Date('2026-07-10T07:00:00.000Z'),
    })).resolves.toMatchObject({ kind: 'success' });
    expect((await database.select().from(attendanceDailyRecords)
      .where(eq(attendanceDailyRecords.id, Number(absenceResult[0].insertId))))[0])
      .toMatchObject({ status: 'attendance_replaced', withoutPermissionAt: null });
  });

  it('replaces an automatic absence with backdated manual attendance but protects a day off', async () => {
    const { branchId, employeeId } = await createFixtures();
    const absenceResult = await database.insert(attendanceDailyRecords).values({
      employeeId,
      branchId,
      attendanceDate: '2026-07-10',
      status: 'absence',
      absenceRequiredMinutes: 480,
      createdAt: fixedNow,
      updatedAt: fixedNow,
    });
    await database.insert(attendanceDailyRecords).values({
      employeeId,
      branchId,
      attendanceDate: '2026-07-11',
      status: 'weekly_day_off',
      absenceRequiredMinutes: 480,
      dayOffConvertedAt: fixedNow,
      createdAt: fixedNow,
      updatedAt: fixedNow,
    });
    const repo = repository();

    const created = await repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-10T07:00:00.000Z'),
    });
    expect(created).toMatchObject({ kind: 'success' });
    expect((await database.select().from(attendanceDailyRecords)
      .where(eq(attendanceDailyRecords.id, Number(absenceResult[0].insertId))))[0])
      .toMatchObject({
        status: 'attendance_replaced',
        replacedBySessionId: expect.any(Number),
        replacedAt: fixedNow,
      });
    const replacementAudit = await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'replace_absence'));
    expect(replacementAudit[0]).toMatchObject({
      beforeState: expect.objectContaining({ status: 'absence' }),
      afterState: expect.objectContaining({ status: 'attendance_replaced' }),
      relatedIds: expect.objectContaining({
        dailyRecordId: String(Number(absenceResult[0].insertId)),
        sessionId: expect.any(String),
      }),
    });
    await expect(repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-11T07:00:00.000Z'),
    })).resolves.toEqual({ kind: 'weekly_day_off' });
  });

  it('approves a denied event at its original timestamp and immediately times out an old check-in', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const repo = repository();
    const occurredAt = new Date('2026-07-19T06:00:00.000Z');
    const attempt = await repo.recordDeniedAttempt({
      eventType: 'check_in',
      claimedEmployeeCode: 42,
      employeeId,
      source: 'personal_device',
      deviceId,
      occurredAt,
      latitude: 30.0444,
      longitude: 31.2357,
      gpsAccuracyMeters: 8,
      distanceMeters: 0,
      branchLatitude: 30.0444,
      branchLongitude: 31.2357,
      branchRadiusMeters: 150,
      failureReason: 'DEVICE_INVALID',
      suspicious: true,
    });
    await database.insert(authSessions).values({
      id: '30000000-0000-4000-8000-000000000003',
      tokenHash: 'c'.repeat(64),
      actorType: 'employee',
      employeeId,
      createdAt: fixedNow,
      revokedAt: null,
    });

    const result = await repo.approveDeniedAttempt(attempt.id);

    expect(result).toMatchObject({
      kind: 'success',
      session: {
        checkInAt: occurredAt,
        checkOutAt: new Date(occurredAt.getTime() + 16 * 60 * 60_000),
        workedMinutes: 960,
        flagged: true,
      },
    });
    expect((await database.select().from(attendanceDeniedAttempts)
      .where(eq(attendanceDeniedAttempts.id, attempt.id)))[0])
      .toMatchObject({ approvedAt: fixedNow, approvedSessionId: expect.any(Number) });
    expect((await database.select().from(authSessions))[0]?.revokedAt).toEqual(fixedNow);
    const timeoutAudit = await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'automatic_timeout'));
    expect(timeoutAudit[0]).toMatchObject({
      actorType: 'system',
      actorIdentifier: 'system',
      relatedIds: expect.objectContaining({ sessionId: expect.any(String), eventId: expect.any(String) }),
    });
  });

  it('refuses a manual check-in dated inside an inactive rehire gap', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    await database.insert(employeeEmploymentPeriods).values([
      {
        employeeId,
        activeFrom: new Date('2026-07-01T09:00:00.000Z'),
        activeTo: new Date('2026-07-05T09:00:00.000Z'),
        createdAt: new Date('2026-07-01T09:00:00.000Z'),
      },
      {
        employeeId,
        activeFrom: new Date('2026-07-15T09:00:00.000Z'),
        activeTo: null,
        createdAt: new Date('2026-07-15T09:00:00.000Z'),
      },
    ]);

    await expect(repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-10T07:00:00.000Z'),
    })).resolves.toEqual({ kind: 'employment_inactive' });
    expect(await database.select().from(attendanceSessions)).toEqual([]);

    // A date inside a real employment period still works.
    await expect(repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-16T07:00:00.000Z'),
    })).resolves.toMatchObject({ kind: 'success' });
  });

  it('refuses a manual session that ends inside an inactive rehire gap', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    await database.insert(employeeEmploymentPeriods).values([
      {
        employeeId,
        activeFrom: new Date('2026-07-01T09:00:00.000Z'),
        activeTo: new Date('2026-07-05T09:00:00.000Z'),
        createdAt: new Date('2026-07-01T09:00:00.000Z'),
      },
      {
        employeeId,
        activeFrom: new Date('2026-07-15T09:00:00.000Z'),
        activeTo: null,
        createdAt: new Date('2026-07-15T09:00:00.000Z'),
      },
    ]);

    // The check-in date is the last active day, but the session runs past
    // midnight into the gap before the rehire.
    await expect(repo.manualSession({
      employeeId,
      checkInAt: new Date('2026-07-05T20:00:00.000Z'),
      checkOutAt: new Date('2026-07-06T04:00:00.000Z'),
    })).resolves.toEqual({ kind: 'employment_inactive' });
    expect(await database.select().from(attendanceSessions)).toEqual([]);
  });

  it('runs a deferred deactivation when the employee finally checks out', async () => {
    const { employeeId } = await createFixtures();
    const applied: { employeeId: number; at: Date }[] = [];
    const repo = createDrizzleAttendanceRepository(database, {
      now: () => fixedNow,
      timeZone: 'Africa/Cairo',
      isFinanciallyLocked: () => Promise.resolve(false),
      readRequiredDuration: () => Promise.resolve(480),
      afterSessionClosed: async (id, at) => { applied.push({ employeeId: id, at }); },
    });
    await repo.manualCheckIn({ employeeId, occurredAt: new Date('2026-07-20T06:00:00.000Z') });

    await repo.manualCheckOut({ employeeId, occurredAt: new Date('2026-07-20T08:00:00.000Z') });

    expect(applied).toEqual([
      { employeeId, at: new Date('2026-07-20T08:00:00.000Z') },
    ]);
  });

  it('reports a deactivated employee as inactive employment rather than bad credentials', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    await database.update(employees).set({ employmentStatus: 'inactive' })
      .where(eq(employees.id, employeeId));

    await expect(repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-19T07:00:00.000Z'),
    })).resolves.toEqual({ kind: 'employment_inactive' });
  });

  it('allows correction only for automatic timeout and preserves its original value', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const checkInAt = new Date('2026-07-19T06:00:00.000Z');
    const created = await repo.manualCheckIn({ employeeId, occurredAt: checkInAt });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const originalTimeout = new Date(checkInAt.getTime() + 16 * 60 * 60_000);
    const correctedAt = new Date(checkInAt.getTime() + 8 * 60 * 60_000);

    const corrected = await repo.correctAutomaticTimeout(created.session.id, correctedAt);

    expect(corrected).toMatchObject({
      kind: 'success',
      session: {
        checkOutAt: correctedAt,
        automaticTimeoutAt: originalTimeout,
        automaticTimeoutCorrectedAt: fixedNow,
        workedMinutes: 480,
      },
    });
    const events = await database.select().from(auditEvents)
      .where(eq(auditEvents.module, 'attendance')).orderBy(asc(auditEvents.id));
    expect(events.map(({ action }) => action)).toEqual(expect.arrayContaining([
      'manual_check_in', 'automatic_timeout', 'correct_automatic_timeout',
    ]));
  });

  it('rejects a timeout correction beyond the sixteen-hour maximum session length', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const checkInAt = new Date('2026-07-19T06:00:00.000Z');
    const created = await repo.manualCheckIn({ employeeId, occurredAt: checkInAt });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const maximum = new Date(checkInAt.getTime() + 16 * 60 * 60_000);

    await expect(repo.correctAutomaticTimeout(created.session.id, new Date(maximum.getTime() + 60_000)))
      .resolves.toEqual({ kind: 'invalid_time' });

    expect((await database.select().from(attendanceSessions))[0]).toMatchObject({
      checkOutAt: maximum,
      automaticTimeoutCorrectedAt: null,
      workedMinutes: 960,
    });
    // The boundary itself stays correctable.
    await expect(repo.correctAutomaticTimeout(created.session.id, maximum))
      .resolves.toMatchObject({ kind: 'success', session: { workedMinutes: 960 } });
  });

  it('enforces the exact timeout when checkout arrives after a delayed worker deadline', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const apiRepository = repository();
    const checkedIn = await apiRepository.checkIn(mutation(employeeId, deviceId));
    expect(checkedIn.kind).toBe('success');
    if (checkedIn.kind !== 'success') return;
    const timeoutAt = new Date(fixedNow.getTime() + 16 * 60 * 60_000);
    const delayedNow = new Date(timeoutAt.getTime() + 60_000);
    const delayedRepository = createDrizzleAttendanceRepository(database, {
      now: () => delayedNow,
      timeZone: 'Africa/Cairo',
      isFinanciallyLocked: () => Promise.resolve(false),
      readRequiredDuration: () => Promise.resolve(480),
    });

    await expect(delayedRepository.manualCheckOut({
      employeeId,
      occurredAt: delayedNow,
    })).resolves.toMatchObject({
      kind: 'success',
      session: {
        checkOutAt: timeoutAt,
        automaticTimeoutAt: timeoutAt,
        workedMinutes: 960,
        flagged: true,
      },
    });
    expect((await database.select().from(attendanceEvents)
      .orderBy(asc(attendanceEvents.id))).at(-1)).toMatchObject({
      eventType: 'check_out',
      source: 'automatic_timeout',
      occurredAt: timeoutAt,
    });
  });

  it('does not treat an overdue unprocessed session as active attendance', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const checkedIn = await repository().checkIn(mutation(employeeId, deviceId));
    expect(checkedIn.kind).toBe('success');
    const overdueRepository = createDrizzleAttendanceRepository(database, {
      now: () => new Date(fixedNow.getTime() + 16 * 60 * 60_000),
      timeZone: 'Africa/Cairo',
      isFinanciallyLocked: () => Promise.resolve(false),
      readRequiredDuration: () => Promise.resolve(480),
    });

    await expect(overdueRepository.hasOpenSession(employeeId)).resolves.toBe(false);
    await expect(overdueRepository.hasAnyOpenSession(employeeId)).resolves.toBe(true);
  });

});

describe('MySQL-backed admin attendance time corrections', () => {
  it('corrects an open session check-in, reschedules its timeout job, and audits the change', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const repo = repository();
    const checkedIn = await repo.checkIn(mutation(employeeId, deviceId));
    expect(checkedIn.kind).toBe('success');
    if (checkedIn.kind !== 'success') return;
    const movedCheckIn = new Date(fixedNow.getTime() + 60 * 60_000);

    const result = await repo.correctSessionTimes(checkedIn.session.id, {
      checkInAt: movedCheckIn,
      checkOutAt: null,
      expectedUpdatedAt: checkedIn.session.updatedAt,
    });

    expect(result).toMatchObject({
      kind: 'success',
      session: { checkInAt: movedCheckIn, checkOutAt: null, workedMinutes: null },
    });
    expect((await database.select().from(attendanceJobs))[0]).toMatchObject({
      jobType: 'automatic_timeout',
      status: 'scheduled',
      runAt: new Date(movedCheckIn.getTime() + 16 * 60 * 60_000),
    });
    const audit = await database.select().from(auditEvents)
      .where(eq(auditEvents.action, 'correct_session_times'));
    expect(audit[0]).toMatchObject({
      beforeState: expect.objectContaining({ checkInAt: checkedIn.session.checkInAt.toISOString() }),
      afterState: expect.objectContaining({ checkInAt: movedCheckIn.toISOString() }),
      relatedIds: expect.objectContaining({ employeeId: String(employeeId) }),
    });
  });

  it('corrects both times of a timeout-closed session while keeping the original timeout history', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const created = await repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-19T06:00:00.000Z'),
    });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    expect(created.session.flagged).toBe(true);
    const newCheckIn = new Date('2026-07-19T07:00:00.000Z');
    const newCheckOut = new Date('2026-07-19T12:00:00.000Z');

    const result = await repo.correctSessionTimes(created.session.id, {
      checkInAt: newCheckIn,
      checkOutAt: newCheckOut,
      expectedUpdatedAt: created.session.updatedAt,
    });

    expect(result).toMatchObject({
      kind: 'success',
      session: {
        checkInAt: newCheckIn,
        checkOutAt: newCheckOut,
        workedMinutes: 300,
        overtimeMinutes: 0,
        shortageMinutes: 180,
        automaticTimeoutAt: new Date('2026-07-19T22:00:00.000Z'),
        automaticTimeoutCorrectedAt: fixedNow,
      },
    });
  });

  it('rejects reversed, beyond-ceiling, cross-day, and checkout-state corrections', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const created = await repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-19T06:00:00.000Z'),
    });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const id = created.session.id;
    const expectedUpdatedAt = created.session.updatedAt;
    const base = { checkInAt: new Date('2026-07-19T07:00:00.000Z'), expectedUpdatedAt };

    await expect(repo.correctSessionTimes(id, {
      ...base, checkOutAt: new Date('2026-07-19T06:30:00.000Z'),
    })).resolves.toEqual({ kind: 'invalid_time' });
    await expect(repo.correctSessionTimes(id, {
      ...base, checkOutAt: new Date('2026-07-19T23:30:00.000Z'),
    })).resolves.toEqual({ kind: 'invalid_time' });
    // 2026-07-19T21:00Z is midnight Cairo on the next day.
    await expect(repo.correctSessionTimes(id, {
      checkInAt: new Date('2026-07-19T21:00:00.000Z'),
      checkOutAt: new Date('2026-07-19T22:00:00.000Z'),
      expectedUpdatedAt,
    })).resolves.toEqual({ kind: 'date_fixed' });
    // A closed session must keep its check-out.
    await expect(repo.correctSessionTimes(id, { ...base, checkOutAt: null }))
      .resolves.toEqual({ kind: 'invalid_time' });
  });

  it('rejects a check-out added to an open session', async () => {
    const { employeeId, deviceId } = await createFixtures();
    const repo = repository();
    const checkedIn = await repo.checkIn(mutation(employeeId, deviceId));
    expect(checkedIn.kind).toBe('success');
    if (checkedIn.kind !== 'success') return;

    await expect(repo.correctSessionTimes(checkedIn.session.id, {
      checkInAt: checkedIn.session.checkInAt,
      checkOutAt: new Date(fixedNow.getTime() + 60 * 60_000),
      expectedUpdatedAt: checkedIn.session.updatedAt,
    })).resolves.toEqual({ kind: 'invalid_time' });
  });

  it('rejects a correction that overlaps a neighboring session of the same employee', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    // Yesterday's session runs until 07:00 Cairo today (fixedNow is 12:00 Cairo).
    const overnight = await repo.manualCheckIn({
      employeeId, occurredAt: new Date('2026-07-19T20:00:00.000Z'),
    });
    expect(overnight.kind).toBe('success');
    const closedOvernight = await repo.manualCheckOut({
      employeeId, occurredAt: new Date('2026-07-20T04:00:00.000Z'),
    });
    expect(closedOvernight.kind).toBe('success');
    const created = await repo.manualCheckIn({
      employeeId, occurredAt: new Date('2026-07-19T21:00:00.000Z'),
    });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const closedCreated = await repo.manualCheckOut({
      employeeId, occurredAt: new Date('2026-07-20T03:00:00.000Z'),
    });
    expect(closedCreated.kind).toBe('success');

    // Moving the check-in into the neighboring session's window double-counts that hour.
    await expect(repo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-19T22:00:00.000Z'),
      checkOutAt: new Date('2026-07-20T03:00:00.000Z'),
      expectedUpdatedAt: created.session.updatedAt,
    })).resolves.toEqual({ kind: 'overlap' });

    // A check-in after the neighboring session ends is still allowed.
    await expect(repo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-20T04:30:00.000Z'),
      checkOutAt: new Date('2026-07-20T08:00:00.000Z'),
      expectedUpdatedAt: created.session.updatedAt,
    })).resolves.toMatchObject({ kind: 'success' });
  });

  it('rejects a correction when the record changed while the admin was editing', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const created = await repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-19T06:00:00.000Z'),
    });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const originalUpdatedAt = created.session.updatedAt;
    const first = await repo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-19T07:00:00.000Z'),
      checkOutAt: new Date('2026-07-19T12:00:00.000Z'),
      expectedUpdatedAt: originalUpdatedAt,
    });
    expect(first.kind).toBe('success');

    // Another admin (or worker) touches the record between open and save.
    const changedAt = new Date(fixedNow.getTime() + 30_000);
    await database.update(attendanceSessions).set({ updatedAt: changedAt })
      .where(eq(attendanceSessions.id, created.session.id));

    await expect(repo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-19T08:00:00.000Z'),
      checkOutAt: new Date('2026-07-19T13:00:00.000Z'),
      expectedUpdatedAt: originalUpdatedAt,
    })).resolves.toEqual({ kind: 'stale_record' });

    await expect(repo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-19T08:00:00.000Z'),
      checkOutAt: new Date('2026-07-19T13:00:00.000Z'),
      expectedUpdatedAt: changedAt,
    })).resolves.toMatchObject({ kind: 'success' });
  });

  it('blocks corrections on financially finalized periods', async () => {
    const { employeeId } = await createFixtures();
    const repo = repository();
    const created = await repo.manualCheckIn({
      employeeId,
      occurredAt: new Date('2026-07-19T06:00:00.000Z'),
    });
    expect(created.kind).toBe('success');
    if (created.kind !== 'success') return;
    const lockedRepo = createDrizzleAttendanceRepository(database, {
      now: () => fixedNow,
      timeZone: 'Africa/Cairo',
      isFinanciallyLocked: () => Promise.resolve(true),
      readRequiredDuration: () => Promise.resolve(480),
    });

    await expect(lockedRepo.correctSessionTimes(created.session.id, {
      checkInAt: new Date('2026-07-19T07:00:00.000Z'),
      checkOutAt: new Date('2026-07-19T12:00:00.000Z'),
      expectedUpdatedAt: created.session.updatedAt,
    })).resolves.toEqual({ kind: 'financially_locked' });
    expect((await database.select().from(attendanceSessions))[0])
      .toMatchObject({ checkInAt: new Date('2026-07-19T06:00:00.000Z') });
  });
});
