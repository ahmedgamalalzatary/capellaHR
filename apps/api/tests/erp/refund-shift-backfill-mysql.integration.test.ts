import { accounts, cashierSessions, invoiceReversals, invoices } from '@capella/database/schema';
import { eq, inArray, sql } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createErpAuditCapability } from '../../src/modules/audit/index.js';
import { createDrizzleSaleRepository } from '../../src/modules/erp/sales/sale-repository.js';
import { closeMysqlIntegrationDatabase, prepareMysqlIntegrationDatabase } from '../mysql-integration-database.js';
import { createSaleRepositoryMysqlFixtures } from './sale-repository-mysql-fixtures.js';

const migration = readFileSync(path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../packages/database/migrations/0128_refund_shift_backfill.sql',
), 'utf8');
const statements = migration.split('--> statement-breakpoint').map((statement) => statement.trim());
const startingWith = (prefix: string) => statements.filter((candidate) => candidate.startsWith(prefix));
const backfill = statements.find((candidate) => candidate.includes('UPDATE `erp_invoice_reversals`'));
const run = async (list: string[]) => {
  for (const item of list) await database.execute(sql.raw(item));
};

const { database, fixture, operation } = createSaleRepositoryMysqlFixtures();
beforeAll(async () => {
  await prepareMysqlIntegrationDatabase(database);
  const at = new Date('2026-08-03T11:35:00.000Z');
  await database.insert(accounts).values({
    username: 'refund-backfill-admin', passwordHash: 'unused', role: 'admin',
    createdAt: at, updatedAt: at,
  });
}, 120_000);
afterAll(async () => { await closeMysqlIntegrationDatabase(database); }, 30_000);

/** A sale refunded on its own shift, which then closes; a later shift opens the next day. */
const refundedSale = async () => {
  const data = await fixture();
  const repository = createDrizzleSaleRepository(database, createErpAuditCapability());
  const completed = await repository.complete(operation(data, crypto.randomUUID()));
  const refunded = await repository.reverse({
    type: 'refund',
    invoiceId: completed.id,
    input: {
      branchId: data.branchId,
      idempotencyKey: crypto.randomUUID(),
      reason: 'Legacy refund',
      lines: [{ ...(completed.lines[0]!.batches?.length ? { batches: [{ batchId: completed.lines[0]!.batches[0]!.batchId, quantity: '1.000' }] } : {}), invoiceLineId: completed.lines[0]!.id, quantity: 1 }],
      payments: [{ method: 'cash', amount: '185.00' }],
    },
    actingAccountId: data.adminAccountId,
    actingAccountRole: 'admin',
    reversedAt: new Date('2026-08-03T12:00:00.000Z'),
  });
  await database.update(cashierSessions).set({
    closedAt: new Date('2026-08-03T20:00:00.000Z'), closedByAccountId: data.accountId,
  }).where(eq(cashierSessions.id, data.cashierSessionId));
  await database.insert(cashierSessions).values({
    branchId: data.branchId, openedByAccountId: data.accountId,
    openedAt: new Date('2026-08-04T10:00:00.000Z'),
  });
  return { data, invoiceId: completed.id, reversalId: refunded.reversals[0]!.id };
};

const shiftOf = async (reversalId: number) => (await database.select({ id: invoiceReversals.cashierSessionId })
  .from(invoiceReversals).where(eq(invoiceReversals.id, reversalId)))[0]!.id;

describe('Refund shift backfill migration', () => {
  it('puts every shift-less reversal on the nearest earlier shift of its branch', async () => {
    const afterClose = await refundedSale();
    const beforeAnyShift = await refundedSale();
    const attached = await refundedSale();

    const money = async () => (await database.select({
      id: invoices.id, creditedAmount: invoices.creditedAmount, amountPaid: invoices.amountPaid,
      status: invoices.status, settlementStatus: invoices.settlementStatus,
    }).from(invoices).where(inArray(invoices.id, [
      afterClose.invoiceId, beforeAnyShift.invoiceId, attached.invoiceId,
    ])).orderBy(invoices.id));
    const moneyBefore = await money();

    // Before the fix a refund made after the till closed was stored with no
    // shift. Recreate those rows with the guards lifted, as the migration lifts them.
    expect(startingWith('DROP TRIGGER')).toEqual([
      'DROP TRIGGER `erp_invoice_reversals_validate_finalize`;',
      'DROP TRIGGER `erp_invoice_reversals_apply_finalize`;',
    ]);
    expect(backfill).toBeDefined();
    await run(startingWith('DROP TRIGGER'));
    try {
      await database.update(invoiceReversals).set({
        cashierSessionId: null, createdAt: new Date('2026-08-03T20:05:00.000Z'),
      }).where(eq(invoiceReversals.id, afterClose.reversalId));
      // No shift of its branch opened before it: the first one after takes it.
      await database.update(invoiceReversals).set({
        cashierSessionId: null, createdAt: new Date('2026-08-01T09:00:00.000Z'),
      }).where(eq(invoiceReversals.id, beforeAnyShift.reversalId));

      await database.execute(sql.raw(backfill!));
    } finally {
      await run(startingWith('CREATE TRIGGER'));
    }

    // Moving a refund to its shift must not apply it to its invoice a second time.
    expect(await money()).toEqual(moneyBefore);

    // 20:05, after the 20:00 close: the shift that just closed, not the next day's.
    expect(await shiftOf(afterClose.reversalId)).toBe(afterClose.data.cashierSessionId);
    expect(await shiftOf(beforeAnyShift.reversalId)).toBe(beforeAnyShift.data.cashierSessionId);
    // A reversal that already had its shift keeps it.
    expect(await shiftOf(attached.reversalId)).toBe(attached.data.cashierSessionId);
  });

  it('restores the guard that keeps finalized reversal facts immutable', async () => {
    const { reversalId } = await refundedSale();

    await expect(database.update(invoiceReversals).set({ reason: 'tampered' })
      .where(eq(invoiceReversals.id, reversalId))).rejects.toBeDefined();
    await expect(database.update(invoiceReversals).set({ cashierSessionId: null })
      .where(eq(invoiceReversals.id, reversalId))).rejects.toBeDefined();
  });
});
