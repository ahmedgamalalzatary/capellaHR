import {
  accounts, branches, cashierSessions, clients, commissionLedgerEntries, employees, erpCategories,
  erpConsumableBalances, erpConsumableConfigurations, erpConsumableLedgerEntries, erpProducts, erpProductStocks,
  erpServices, erpStockMovements, erpStockBatches, erpStockBatchBalances, invoiceLines, invoicePayments, invoices, serviceConsumptionReports,
  serviceConsumptionUsages, serviceQueueEntries,
} from '@capella/database/schema';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeMysqlIntegrationDatabase, createMysqlIntegrationDatabase, prepareMysqlIntegrationDatabase } from '../mysql-integration-database.js';

import { createErpAuditCapability } from '../../src/modules/audit/index.js';
import { createErpBranchContextResolver } from '../../src/modules/erp/branch-context.js';
import { createConsumablesService, createDrizzleConsumablesRepository } from '../../src/modules/erp/consumables/index.js';

const database = createMysqlIntegrationDatabase();
const at = new Date('2026-09-01T12:00:00.000Z');
let accountId = 0;

beforeAll(async () => {
  await prepareMysqlIntegrationDatabase(database);
  accountId = Number((await database.insert(accounts).values({ username: 'consumables-admin', passwordHash: 'unused', role: 'admin', createdAt: at, updatedAt: at }))[0].insertId);
}, 180_000);

afterAll(async () => {
  await closeMysqlIntegrationDatabase(database);
}, 30_000);

const fixture = async () => {
  const marker = `consumables-${Date.now()}`;
  const branchId = Number((await database.insert(branches).values({ name: marker, nameNormalized: marker, location: 'Cairo', latitude: 30, longitude: 31, gpsAccuracyMeters: 5, attendanceRadiusMeters: 100, createdAt: at, updatedAt: at }))[0].insertId);
  const productId = Number((await database.insert(erpProducts).values({ branchId, name: 'Shampoo 150ml', nameNormalized: marker, sellingPrice: '80.00', lastPurchaseCost: '120.00', lowStockThreshold: 0, createdAt: at, updatedAt: at }))[0].insertId);
  await database.insert(erpProductStocks).values({ productId, branchId, quantity: 10, updatedAt: at });
  return { branchId, productId };
};

describe('consumables MySQL inventory integration', () => {
  it('keeps original expiry when opening packages and returning them to stock', async () => {
    const data = await fixture();
    const batchId = Number((await database.insert(erpStockBatches).values({ originProductId: data.productId, originBranchId: data.branchId,
      expiryDate: '2027-01-01', createdAt: at, updatedAt: at }))[0].insertId);
    await database.insert(erpStockBatchBalances).values({ ...data, batchId, quantity: 10, updatedAt: at });
    const repository = createDrizzleConsumablesRepository(database, createErpAuditCapability(), () => at);
    await repository.configure(data.productId, data.branchId, 'ml', '150.000', accountId);
    await repository.transfer({ ...data, direction: 'reserve', packages: 2, accountId });
    expect((await database.select().from(erpConsumableLedgerEntries))[0]).toMatchObject({ batches: [{ batchId, expiryDate: '2027-01-01', quantity: '300.000' }] });
    await repository.transfer({ ...data, direction: 'return', packages: 1, accountId });
    expect((await database.select().from(erpStockBatchBalances).where(eq(erpStockBatchBalances.batchId, batchId)))[0]).toMatchObject({ quantity: 9, consumableQuantity: '150.000' });
  });
  it('reserves and returns only whole packages without duplicating sellable stock', async () => {
    const data = await fixture();
    const repository = createDrizzleConsumablesRepository(database, createErpAuditCapability(), () => at);
    await repository.configure(data.productId, data.branchId, 'ml', '150.000', accountId);
    await expect(repository.transfer({ ...data, direction: 'reserve', packages: 2, accountId })).resolves.toMatchObject({ sellableQuantity: 8, consumableQuantity: '300.000' });
    await expect(repository.transfer({ ...data, direction: 'return', packages: 1, accountId })).resolves.toMatchObject({ sellableQuantity: 9, consumableQuantity: '150.000' });
    expect((await database.select().from(erpProductStocks).where(and(eq(erpProductStocks.productId, data.productId), eq(erpProductStocks.branchId, data.branchId))).limit(1))[0]?.quantity).toBe(9);
    expect((await database.select().from(erpConsumableBalances).where(eq(erpConsumableBalances.productId, data.productId)).limit(1))[0]?.quantity).toBe('150.000');
    expect((await database.select().from(erpConsumableLedgerEntries)
      .where(eq(erpConsumableLedgerEntries.productId, data.productId))).map((row) => row.entryType)).toEqual(['reserve', 'return']);
    expect((await database.select().from(erpStockMovements)
      .where(eq(erpStockMovements.productId, data.productId))).map((row) => row.reason)).toEqual(['consumable_reserve', 'consumable_return']);
  });

  it('blocks transfers that would make either stock balance negative', async () => {
    const data = await fixture();
    const repository = createDrizzleConsumablesRepository(database, createErpAuditCapability(), () => at);
    await repository.configure(data.productId, data.branchId, 'gm', '100.000', accountId);
    await expect(repository.transfer({ ...data, direction: 'reserve', packages: 11, accountId })).rejects.toMatchObject({ code: 'CONSUMABLE_INSUFFICIENT_SELLABLE_STOCK' });
    await expect(repository.transfer({ ...data, direction: 'return', packages: 1, accountId })).rejects.toMatchObject({ code: 'CONSUMABLE_INSUFFICIENT_BALANCE' });
  });

  it('persists negative fractional transfer deltas as valid decimals', async () => {
    const data = await fixture();
    const repository = createDrizzleConsumablesRepository(database, createErpAuditCapability(), () => at);
    await repository.configure(data.productId, data.branchId, 'ml', '0.500', accountId);
    await repository.transfer({ ...data, direction: 'reserve', packages: 1, accountId });
    await repository.transfer({ ...data, direction: 'return', packages: 1, accountId });
    expect((await database.select({ delta: erpConsumableLedgerEntries.quantityDelta })
      .from(erpConsumableLedgerEntries).where(eq(erpConsumableLedgerEntries.productId, data.productId))))
      .toEqual([{ delta: '0.500' }, { delta: '-0.500' }]);
  });

  it('completes each queue ticket separately, supports no-consumables, and corrects by ledger differences', async () => {
    const data = await fixture();
    const repository = createDrizzleConsumablesRepository(database, createErpAuditCapability(), () => at);
    const cashierId = Number((await database.insert(accounts).values({ username: `cashier-${Date.now()}`, passwordHash: 'unused', role: 'cashier', branchId: data.branchId, createdAt: at, updatedAt: at }))[0].insertId);
    const receptionId = Number((await database.insert(accounts).values({ username: `reception-${Date.now()}`, passwordHash: 'unused', role: 'reception', branchId: data.branchId, createdAt: at, updatedAt: at }))[0].insertId);
    const consumables = createConsumablesService({
      repository,
      resolveBranchContext: createErpBranchContextResolver({ branches: { findById: async () => null } }),
    });
    const clientId = Number((await database.insert(clients).values({ branchId: data.branchId, fullName: 'Client', createdAt: at, updatedAt: at }))[0].insertId);
    const employeeId = Number((await database.insert(employees).values({ employeeCode: 900001, fullName: 'Employee', personalPhone: '01000000001', whatsappPhone: '01000000001', pinHash: 'unused', age: 25, address: 'Cairo', branchId: data.branchId, shiftDurationMinutes: 480, monthlyBaseSalary: '5000.00', createdAt: at, updatedAt: at }))[0].insertId);
    const categoryId = Number((await database.insert(erpCategories).values({ branchId: data.branchId, type: 'service', name: 'Hair', nameNormalized: `hair-${Date.now()}`, createdAt: at, updatedAt: at }))[0].insertId);
    const serviceId = Number((await database.insert(erpServices).values({ branchId: data.branchId, categoryId, name: 'Haircut', nameNormalized: `haircut-${Date.now()}`, price: '100.00', commissionPercent: '0.00', createdAt: at, updatedAt: at }))[0].insertId);
    const sessionId = Number((await database.insert(cashierSessions).values({ branchId: data.branchId, openedByAccountId: cashierId, openedAt: at }))[0].insertId);
    const reception = { role: 'reception' as const, accountId: receptionId, branchId: data.branchId, shiftId: sessionId };
    const receptionInAnotherShift = { ...reception, shiftId: sessionId + 1 };
    await consumables.configure({ role: 'cashier', accountId: cashierId, branchId: data.branchId }, data.productId, { unit: 'ml', packageSize: '150.000' });
    await consumables.transfer(reception, data.productId, { direction: 'reserve', packages: 2 });
    const invoiceId = Number((await database.insert(invoices).values({ branchId: data.branchId, clientId, sellerEmployeeId: employeeId, actingAccountId: accountId, cashierSessionId: sessionId, invoiceNumber: `C-${Date.now()}`, idempotencyKey: crypto.randomUUID(), status: 'draft', kind: 'sale', clientNameSnapshot: 'Client', sellerNameSnapshot: 'Employee', authorizedBySnapshot: 'admin', subtotal: '300.00', total: '300.00', amountPaid: '0.00', settlementStatus: 'open', soldAt: at, createdAt: at }))[0].insertId);
    const lineId = Number((await database.insert(invoiceLines).values({ invoiceId, branchId: data.branchId, lineNumber: 1, itemType: 'service', serviceId, itemNameSnapshot: 'Haircut', employeeId, employeeNameSnapshot: 'Employee', employeeCodeSnapshot: 900001, quantity: 3, unitPrice: '100.00', lineTotal: '300.00', commissionRuleSnapshot: 'service_default', commissionRateSnapshot: '0.00', commissionAmountSnapshot: '0.00' }))[0].insertId);
    await database.insert(invoicePayments).values({ invoiceId, method: 'cash', amount: '300.00', operationReference: crypto.randomUUID(), isInitial: true, cashierSessionId: sessionId, actingAccountId: accountId, paidAt: at, createdAt: at });
    await database.insert(commissionLedgerEntries).values({ invoiceId, invoiceLineId: lineId, employeeId, actingAccountId: accountId, entryType: 'earned', commissionRuleSnapshot: 'service_default', commissionRateSnapshot: '0.00', baseAmount: '300.00', amount: '0.00', createdAt: at });
    await database.update(invoices).set({ status: 'completed', amountPaid: '300.00', settlementStatus: 'settled' }).where(eq(invoices.id, invoiceId));
    const queueIds: number[] = [];
    for (let queueNumber = 1; queueNumber <= 3; queueNumber += 1) queueIds.push(Number((await database.insert(serviceQueueEntries).values({ invoiceId, invoiceLineId: lineId, branchId: data.branchId, cashierSessionId: sessionId, serviceId, employeeId, queueNumber, createdAt: at }))[0].insertId));
    const reassignedEmployeeId = Number((await database.insert(employees).values({ employeeCode: 900002, fullName: 'Reassigned Employee', personalPhone: '01000000002', whatsappPhone: '01000000002', pinHash: 'unused', age: 26, address: 'Cairo', branchId: data.branchId, shiftDurationMinutes: 480, monthlyBaseSalary: '5000.00', createdAt: at, updatedAt: at }))[0].insertId);
    await database.update(serviceQueueEntries).set({ employeeId: reassignedEmployeeId })
      .where(eq(serviceQueueEntries.id, queueIds[1]!));
    const assigned = (await repository.listServices(data.branchId, { status: 'pending', employeeId: reassignedEmployeeId, page: 1, pageSize: 20 })).items;
    expect(assigned.map((item) => (item as { id: number }).id)).toEqual([queueIds[1]]);
    expect(assigned[0]).toMatchObject({ employeeId: reassignedEmployeeId, employeeName: 'Reassigned Employee' });
    expect((await repository.listServices(data.branchId, { status: 'unfinished', page: 1, pageSize: 20 })).total).toBe(3);
    // Reception never opens a shift; it sees the services of the shift it shares with the cashier.
    expect((await consumables.listServices(reception, { status: 'unfinished', page: 1, pageSize: 20 })).total).toBe(3);
    const otherCashierId = Number((await database.insert(accounts).values({ username: `other-cashier-${Date.now()}`, passwordHash: 'unused', role: 'cashier', branchId: data.branchId, active: false, createdAt: at, updatedAt: at }))[0].insertId);
    expect((await repository.listServices(data.branchId, { status: 'unfinished', page: 1, pageSize: 20 }, otherCashierId)).total).toBe(0);

    await expect(repository.correct({ branchId: data.branchId, accountId, accountRole: 'admin', serviceQueueEntryId: queueIds[0]!, reason: 'Too early', usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SERVICE_NOT_COMPLETED' });
    await expect(consumables.updateStatus(receptionInAnotherShift, { serviceQueueEntryIds: queueIds, status: 'completed' }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SHIFT_CLOSED' });
    await consumables.updateStatus(reception, { serviceQueueEntryIds: queueIds, status: 'completed' });
    expect(await database.select().from(serviceConsumptionReports)).toHaveLength(0);
    expect((await repository.listServices(data.branchId, { status: 'completed', page: 1, pageSize: 20 })).items)
      .toEqual(expect.arrayContaining([expect.objectContaining({ consumptionRecorded: false })]));
    await expect(consumables.record(receptionInAnotherShift, { serviceQueueEntryIds: queueIds, usages: [], noConsumablesConfirmed: true }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SHIFT_CLOSED' });
    await consumables.record(reception, { serviceQueueEntryIds: queueIds.slice(0, 2), usages: [{ productId: data.productId, quantity: '15.000' }], noConsumablesConfirmed: false });
    await consumables.record(reception, { serviceQueueEntryIds: [queueIds[2]!], usages: [], noConsumablesConfirmed: true });
    await expect(repository.record({ branchId: data.branchId, accountId, accountRole: 'admin', serviceQueueEntryIds: [queueIds[2]!], usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SERVICE_ALREADY_COMPLETED' });
    await expect(consumables.correct(receptionInAnotherShift, queueIds[0]!, { reason: 'Wrong shift', usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SHIFT_CLOSED' });
    await consumables.correct(reception, queueIds[0]!, { reason: 'Actual measurement', usages: [{ productId: data.productId, quantity: '5.000' }] });

    await database.update(cashierSessions).set({ closedAt: at, closedByAccountId: accountId })
      .where(eq(cashierSessions.id, sessionId));
    await expect(consumables.correct(reception, queueIds[0]!, { reason: 'Shift closed', usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_SHIFT_CLOSED' });

    await database.update(erpConsumableConfigurations).set({ unit: 'gm' }).where(and(
      eq(erpConsumableConfigurations.productId, data.productId),
      eq(erpConsumableConfigurations.branchId, data.branchId),
    ));
    await expect(repository.correct({ branchId: data.branchId, accountId, accountRole: 'admin', serviceQueueEntryId: queueIds[0]!, reason: 'Wrong unit', usages: [] }))
      .rejects.toMatchObject({ code: 'CONSUMABLE_UNIT_MISMATCH' });

    expect((await database.select().from(erpConsumableBalances).where(eq(erpConsumableBalances.productId, data.productId)).limit(1))[0]?.quantity).toBe('280.000');
    expect((await database.select().from(erpStockBatchBalances).where(eq(erpStockBatchBalances.productId, data.productId)))[0]).toMatchObject({ consumableQuantity: '280.000' });
    expect((await database.select().from(serviceConsumptionReports)).map((report) => [report.revision, report.isCurrent, report.completionKind])).toEqual(expect.arrayContaining([[1, false, 'consumables'], [1, true, 'consumables'], [1, true, 'none'], [2, true, 'consumables']]));
    expect(await database.select().from(serviceConsumptionReports).where(eq(serviceConsumptionReports.actingAccountId, receptionId))).toHaveLength(4);
    expect((await database.select({ unit: serviceConsumptionUsages.unit }).from(serviceConsumptionUsages)).every(({ unit }) => unit === 'ml')).toBe(true);
    expect((await database.select().from(serviceQueueEntries)).every((entry) => entry.status === 'completed')).toBe(true);
  });
});
