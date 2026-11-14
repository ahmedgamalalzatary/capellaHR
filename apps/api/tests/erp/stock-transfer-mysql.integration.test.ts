import {
  accounts,
  auditEvents,
  branches,
  cashierSessions,
  clients,
  commissionLedgerEntries,
  erpProducts,
  erpProductStocks,
  erpBranchLinks,
  erpProductLinks,
  erpStockBatchBalances,
  erpStockBatches,
  erpStockMovements,
  erpStockTransferLines,
  erpStockTransfers,
  invoiceLines,
  invoicePayments,
  invoices,
} from '@capella/database/schema';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { createErpAuditCapability } from '../../src/modules/audit/index.js';
import { matchKeyFor } from '../../src/modules/erp/catalog/index.js';
import { createErpBranchContextResolver } from '../../src/modules/erp/branch-context.js';
import { createDrizzleCashierSessionRepository } from '../../src/modules/erp/sales/cashier-sessions-repository.js';
import { createDrizzleInvoiceSequenceStore } from '../../src/modules/erp/sales/invoice-sequence-store.js';
import { createDrizzleSaleRepository } from '../../src/modules/erp/sales/sale-repository.js';
import { createDrizzleProductStockRepository } from '../../src/modules/erp/stock/index.js';
import { createSaleService } from '../../src/modules/erp/sales/sale-service.js';
import { createInvoiceNumberAllocator } from '../../src/modules/erp/sales/services/invoice-number.js';
import { createDrizzleStockTransferRepository } from '../../src/modules/erp/transfers/index.js';
import { createStockTransferService } from '../../src/modules/erp/transfers/index.js';
import { closeMysqlIntegrationDatabase, createMysqlIntegrationDatabase, prepareMysqlIntegrationDatabase } from '../mysql-integration-database.js';

const database = createMysqlIntegrationDatabase();

const at = new Date('2026-08-17T09:00:00.000Z');
const admin = { accountId: 0, role: 'admin' as const };

beforeAll(async () => {
  await prepareMysqlIntegrationDatabase(database);
  admin.accountId = Number((await database.insert(accounts).values({
    username: 'transfer-admin', passwordHash: 'unused', role: 'admin', createdAt: at, updatedAt: at,
  }))[0].insertId);
}, 180_000);

afterAll(async () => {
  await closeMysqlIntegrationDatabase(database);
}, 30_000);

let sequence = 0;
const branch = async (label: string) => {
  sequence += 1;
  const marker = `${label}-${sequence}-${Date.now()}`;
  return Number((await database.insert(branches).values({
    name: marker, nameNormalized: marker, location: 'Cairo', latitude: 30, longitude: 31,
    gpsAccuracyMeters: 5, attendanceRadiusMeters: 100, createdAt: at, updatedAt: at,
  }))[0].insertId);
};

const fixture = async (options: { cost?: string; quantity?: number } = {}) => {
  const sourceBranchId = await branch('source');
  const destinationBranchId = await branch('destination');
  sequence += 1;
  // Deliberately no employee and no roster: internal trade needs neither.
  const productId = Number((await database.insert(erpProducts).values({
    branchId: sourceBranchId, name: 'شامبو الأرغان', nameNormalized: `shampoo-${sequence}`,
    matchKey: matchKeyFor('شامبو الأرغان'),
    description: 'زيت الأرغان', sellingPrice: '80.00',
    lastPurchaseCost: options.cost ?? '30.00', lowStockThreshold: 3,
    createdAt: at, updatedAt: at,
  }))[0].insertId);
  await database.insert(erpProductStocks).values({
    productId, branchId: sourceBranchId, quantity: options.quantity ?? 10, updatedAt: at,
  });
  const sessionId = Number((await database.insert(cashierSessions).values({
    branchId: sourceBranchId, openedByAccountId: admin.accountId, openedAt: at,
  }))[0].insertId);
  return { sourceBranchId, destinationBranchId, productId, sessionId };
};

const service = () => {
  const audit = createErpAuditCapability();
  const branchCapability = {
    findById: async (id: number) => {
      const row = (await database.select({ id: branches.id, name: branches.name }).from(branches)
        .where(eq(branches.id, id)).limit(1))[0];
      return row ?? null;
    },
  };
  const sales = createSaleService({
    employees: { findActiveById: async () => null },
    repository: createDrizzleSaleRepository(database, audit),
    resolveBranchContext: createErpBranchContextResolver({ branches: branchCapability }),
    assignment: { assertAssignable: async () => { throw new Error('not used'); } },
    invoiceNumbers: createInvoiceNumberAllocator(createDrizzleInvoiceSequenceStore(database), () => at),
  });
  return createStockTransferService({
    repository: createDrizzleStockTransferRepository(database, audit),
    sales: sales,
    branches: branchCapability,
    now: () => at,
  });
};

describe('ERP stock transfer MySQL integration', () => {

  it('sells the stock to the receiving branch, which gains it at the same cost', async () => {
    const data = await fixture();

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      note: 'نقل مخزون',
      lines: [{ productId: data.productId, quantity: 4 }],
    });

    expect(transfer).toMatchObject({ totalCost: '120.00', note: 'نقل مخزون' });
    expect(transfer.lines).toHaveLength(1);

    // The sending branch shows a real sale at cost, not at the 80.00 shelf price.
    const invoice = (await database.select().from(invoices)
      .where(eq(invoices.id, transfer.invoiceId)).limit(1))[0]!;
    expect(invoice).toMatchObject({
      branchId: data.sourceBranchId,
      status: 'completed',
      total: '120.00',
      amountPaid: '0.00',
      creditedAmount: '120.00',
      settlementStatus: 'settled',
    });
    expect(await database.select().from(invoicePayments)
      .where(eq(invoicePayments.invoiceId, invoice.id))).toHaveLength(0);
    const line = (await database.select().from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, invoice.id)).limit(1))[0]!;
    expect(line).toMatchObject({ unitPrice: '30.00', quantity: 4, lineTotal: '120.00' });
    // Internal trade earns nobody a commission, so the invoice names no seller.
    expect(invoice.sellerEmployeeId).toBeNull();
    expect(invoice.sellerNameSnapshot).toBeNull();
    expect(await database.select().from(commissionLedgerEntries)).toHaveLength(0);
    expect((await database.select().from(clients)
      .where(eq(clients.branchId, data.sourceBranchId)))[0]?.fullName)
      .toContain('تحويل مخزون');

    // The sending branch is down four, the receiving branch up four at cost.
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(6);
    const arrived = (await database.select().from(erpProducts).where(and(
      eq(erpProducts.branchId, data.destinationBranchId),
      eq(erpProducts.id, transfer.lines[0]!.destinationProductId),
    )).limit(1))[0]!;
    expect(arrived).toMatchObject({
      name: 'شامبو الأرغان', sellingPrice: '80.00', lastPurchaseCost: '30.00',
      description: 'زيت الأرغان', lowStockThreshold: 3,
    });
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(eq(erpProductStocks.productId, arrived.id)).limit(1))[0]
      ?.quantity).toBe(4);

    // Both sides are visible in the movement log, each with its own reason.
    const movements = await database.select({
      branchId: erpStockMovements.branchId,
      reason: erpStockMovements.reason,
      delta: erpStockMovements.quantityDelta,
    }).from(erpStockMovements);
    expect(movements).toEqual(expect.arrayContaining([
      { branchId: data.sourceBranchId, reason: 'sale', delta: -4 },
      { branchId: data.destinationBranchId, reason: 'transfer_in', delta: 4 },
    ]));
    expect((await database.select().from(auditEvents)
      .where(eq(auditEvents.module, 'erp-stock-transfers'))).length).toBe(1);

    const shifts = createDrizzleCashierSessionRepository(database, createErpAuditCapability());
    await expect(shifts.findMoneyById(data.sessionId)).resolves.toMatchObject({
      saleCount: 0,
      taken: { cash: '0.00', visa: '0.00', instapay: '0.00', vodafone_cash: '0.00' },
      takenTotal: '0.00',
      net: '0.00',
    });
    await expect(shifts.listInvoices(data.sessionId)).resolves.toEqual([]);
    await shifts.close({
      branchId: data.sourceBranchId,
      closedByAccountId: admin.accountId,
      closedAt: new Date(at.getTime() + 60_000),
    });
    await expect(shifts.readReportAccounting({
      sessionId: data.sessionId,
      branchId: data.sourceBranchId,
      openedAt: at,
      closedAt: new Date(at.getTime() + 60_000),
    })).resolves.toMatchObject({
      sales: {
        gross: '0.00', returns: '0.00', total: '0.00',
        discount: '0.00', tax: '0.00', net: '0.00',
      },
      collectedPayments: '0.00',
      collectedPaymentLines: [],
      creditSales: '0.00',
    });
  });

  it('adds to the product the receiving branch already keeps, without retouching its price', async () => {
    const data = await fixture();
    const existing = Number((await database.insert(erpProducts).values({
      branchId: data.destinationBranchId, name: 'شامبو الأرغان',
      nameNormalized: (await database.select({ hash: erpProducts.nameNormalized })
        .from(erpProducts).where(eq(erpProducts.id, data.productId)).limit(1))[0]!.hash,
      matchKey: matchKeyFor('شامبو الأرغان'),
      sellingPrice: '95.00', lastPurchaseCost: '11.00', lowStockThreshold: 1,
      createdAt: at, updatedAt: at,
    }))[0].insertId);
    await database.insert(erpProductStocks).values({
      productId: existing, branchId: data.destinationBranchId, quantity: 2, updatedAt: at,
    });

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 3 }],
    });

    expect(transfer.lines[0]).toMatchObject({
      destinationProductId: existing, unitCost: '30.00', lineTotal: '90.00',
    });
    const after = (await database.select().from(erpProducts)
      .where(eq(erpProducts.id, existing)).limit(1))[0]!;
    // Its own shelf price stands; only the cost follows the goods.
    expect(after).toMatchObject({ sellingPrice: '95.00', lastPurchaseCost: '30.00' });
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(eq(erpProductStocks.productId, existing)).limit(1))[0]
      ?.quantity).toBe(5);
    expect((await database.select().from(erpStockBatchBalances).where(eq(erpStockBatchBalances.productId, existing)))
      .reduce((sum, batch) => sum + batch.quantity, 0)).toBe(5);
    expect((await database.select({ previous: erpStockTransferLines.previousDestinationCost })
      .from(erpStockTransferLines)
      .where(eq(erpStockTransferLines.transferId, transfer.id)).limit(1))[0]?.previous)
      .toBe('11.00');
  });

  it('moves several products in one transfer', async () => {
    const data = await fixture();
    const second = Number((await database.insert(erpProducts).values({
      branchId: data.sourceBranchId, name: 'بلسم', nameNormalized: `conditioner-${Date.now()}`,
      sellingPrice: '60.00', lastPurchaseCost: '12.50', lowStockThreshold: 2,
      createdAt: at, updatedAt: at,
    }))[0].insertId);
    await database.insert(erpProductStocks).values({
      productId: second, branchId: data.sourceBranchId, quantity: 9, updatedAt: at,
    });

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [
        { productId: data.productId, quantity: 2 },
        { productId: second, quantity: 4 },
      ],
    });

    // 2 × 30.00 plus 4 × 12.50, on one invoice with one transfer record.
    expect(transfer.totalCost).toBe('110.00');
    expect(transfer.lines).toHaveLength(2);
    expect(await database.select().from(erpStockTransferLines)
      .where(eq(erpStockTransferLines.transferId, transfer.id))).toHaveLength(2);
    expect(await database.select().from(invoiceLines)
      .where(eq(invoiceLines.invoiceId, transfer.invoiceId))).toHaveLength(2);
    const arrived = await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks)
      .where(eq(erpProductStocks.branchId, data.destinationBranchId));
    expect(arrived.map(({ quantity }) => quantity).sort()).toEqual([2, 4]);
  });

  it('replays one key to the same transfer instead of moving the stock twice', async () => {
    const data = await fixture();
    const input = {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 2 }],
    };

    const first = await service().transfer(admin, input);
    const second = await service().transfer(admin, input);

    expect(second.id).toBe(first.id);
    expect(await database.select().from(erpStockTransfers)
      .where(eq(erpStockTransfers.sourceBranchId, data.sourceBranchId))).toHaveLength(1);
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(8);
  });

  it('replays the loser of two identical requests sent at once', async () => {
    const data = await fixture();
    // A first transfer settles the shared client row and the destination
    // product, so the race under test is only over the one idempotency key.
    await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });
    const input = {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 2 }],
    };

    const [first, second] = await Promise.all([
      service().transfer(admin, input),
      service().transfer(admin, input),
    ]);

    // The loser replays the transfer the winner posted rather than being told
    // its own key was reused for something else.
    expect(second.id).toBe(first.id);
    expect(await database.select().from(erpStockTransfers).where(
      eq(erpStockTransfers.idempotencyKey, input.idempotencyKey),
    )).toHaveLength(1);
    // Ten, less the warm-up one, less the two moved exactly once.
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(7);
  });

  it('leaves nothing behind when the receiving side refuses the goods', async () => {
    const data = await fixture();
    await database.insert(erpProducts).values({
      branchId: data.destinationBranchId, name: 'شامبو الأرغان',
      nameNormalized: (await database.select({ hash: erpProducts.nameNormalized })
        .from(erpProducts).where(eq(erpProducts.id, data.productId)).limit(1))[0]!.hash,
      matchKey: matchKeyFor('شامبو الأرغان'),
      sellingPrice: '95.00', lastPurchaseCost: '11.00', lowStockThreshold: 1, isActive: false,
      createdAt: at, updatedAt: at,
    });

    await expect(service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 2 }],
    })).rejects.toMatchObject({ code: 'TRANSFER_DESTINATION_PRODUCT_INACTIVE' });

    // The sale rolled back with it: no invoice, no stock moved, no transfer.
    expect(await database.select().from(invoices)
      .where(eq(invoices.branchId, data.sourceBranchId))).toHaveLength(0);
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(10);
    expect(await database.select().from(erpStockTransfers)
      .where(eq(erpStockTransfers.destinationBranchId, data.destinationBranchId)))
      .toHaveLength(0);
  });

  it('refuses to move a product with no purchase cost recorded', async () => {
    const data = await fixture({ cost: '0.00' });

    await expect(service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'TRANSFER_COST_REQUIRED' });
  });

  it('needs an open shift at the sending branch', async () => {
    const data = await fixture();
    await database.update(cashierSessions)
      .set({ closedAt: at, closedByAccountId: admin.accountId })
      .where(eq(cashierSessions.branchId, data.sourceBranchId));

    await expect(service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'TRANSFER_SHIFT_REQUIRED' });
  });

  it('refuses to void or refund internal trade, in the service and in the database', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 3 }],
    });
    const sales = createDrizzleSaleRepository(database, createErpAuditCapability());

    // Voiding would hand the stock back while the other branch still holds it.
    await expect(sales.reverse({
      type: 'void',
      invoiceId: transfer.invoiceId,
      input: {
        branchId: data.sourceBranchId,
        idempotencyKey: crypto.randomUUID(),
        reason: 'محاولة إلغاء تحويل',
      },
      actingAccountId: admin.accountId,
      actingAccountRole: 'admin',
      reversedAt: at,
    })).rejects.toMatchObject({ code: 'TRANSFER_NOT_REVERSIBLE' });

    // And the database refuses it even with the service bypassed entirely —
    // by the reversal-lifecycle guard here, by the transfer guard on the path
    // that writes a proper reversal row.
    const refused = await database.update(invoices).set({ status: 'voided' })
      .where(eq(invoices.id, transfer.invoiceId)).then(() => null, (error: unknown) => error);
    expect(refused).not.toBeNull();
    expect((await database.select({ status: invoices.status }).from(invoices)
      .where(eq(invoices.id, transfer.invoiceId)).limit(1))[0]?.status).toBe('completed');

    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(7);
  });

  it('marks the invoice as internal trade so reports can tell it apart', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });

    expect((await database.select({ kind: invoices.kind }).from(invoices)
      .where(eq(invoices.id, transfer.invoiceId)).limit(1))[0]?.kind)
      .toBe('branch_transfer');
  });

  it('keeps the transfer invoice out of the refundable invoice list', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });
    const sales = createDrizzleSaleRepository(database, createErpAuditCapability());
    const list = (refundable?: true) => sales.listInvoices(data.sourceBranchId, {
      page: 1, pageSize: 20, orderBy: 'soldAt', orderDir: 'desc', ...(refundable ? { refundable } : {}),
    });

    await expect(list().then(({ items }) => items.map(({ id }) => id))).resolves.toEqual([transfer.invoiceId]);
    await expect(list(true)).resolves.toEqual({ items: [], total: 0, summary: { salesTotal: '0.00', balanceDue: '0.00' } });
    // The invoice screen must not offer what the server refuses (TRANSFER_NOT_REVERSIBLE).
    await expect(sales.findInvoiceById(data.sourceBranchId, transfer.invoiceId)).resolves.toMatchObject({
      eligibility: { canVoid: false, canRefund: false },
    });
  });

  it('lists a transfer under either branch it touched', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });

    const fromSource = await service().list(admin, {
      branchId: data.sourceBranchId, page: 1, pageSize: 20,
    });
    const fromDestination = await service().list(admin, {
      branchId: data.destinationBranchId, page: 1, pageSize: 20,
    });

    expect(fromSource.items.map(({ id }) => id)).toContain(transfer.id);
    expect(fromDestination.items.map(({ id }) => id)).toContain(transfer.id);
    expect(fromSource.items[0]).toMatchObject({
      sourceBranchName: expect.stringContaining('source'),
      destinationBranchName: expect.stringContaining('destination'),
      invoiceNumber: transfer.invoiceNumber,
    });
  });
  it('delivers into a product that is still awaiting its first stock', async () => {
    const data = await fixture();
    const awaiting = await receivingProduct(data, 'شامبو الأرغان', {
      isActive: false, awaitingFirstStock: true, sellingPrice: '0.00',
    });

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 4 }],
    });

    expect(transfer.lines[0]).toMatchObject({ destinationProductId: awaiting });
    // The goods arrived, but the product is still the Admin's to activate.
    expect((await database.select().from(erpProducts).where(eq(erpProducts.id, awaiting)).limit(1))[0])
      .toMatchObject({ isActive: false, awaitingFirstStock: true, sellingPrice: '0.00' });
  });

  it('still refuses to send a product that is only awaiting stock', async () => {
    const data = await fixture();
    await database.update(erpProducts)
      .set({ isActive: false, awaitingFirstStock: true })
      .where(eq(erpProducts.id, data.productId));

    await expect(service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    })).rejects.toMatchObject({ code: 'PRODUCT_NOT_FOUND' });
  });

  it('suggests the sending branch price for the arrived product', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });
    const destinationProductId = transfer.lines[0]!.destinationProductId;
    const stock = createDrizzleProductStockRepository(database, createErpAuditCapability(), () => at);

    await expect(stock.latestIncomingPrice(destinationProductId, data.destinationBranchId))
      .resolves.toBe('80.00');
    // The current price, not the one recorded at transfer time.
    await database.update(erpProducts).set({ sellingPrice: '99.00' })
      .where(eq(erpProducts.id, data.productId));
    await expect(stock.latestIncomingPrice(destinationProductId, data.destinationBranchId))
      .resolves.toBe('99.00');
  });

  it('rejects a retry that drops the original manual batch selection', async () => {
    const data = await fixture();
    const stock = (await service().transfer(admin, { idempotencyKey: crypto.randomUUID(), sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId, lines: [{ productId: data.productId, quantity: 1 }],
    })).lines[0]!;
    const input = { idempotencyKey: crypto.randomUUID(), sourceBranchId: data.sourceBranchId, destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1, batches: [{ batchId: stock.batches![0]!.batchId, quantity: '1.000' }] }],
    };
    await service().transfer(admin, input);
    await expect(service().transfer(admin, { ...input, lines: [{ productId: data.productId, quantity: 1 }] })).rejects.toMatchObject({ code: 'TRANSFER_KEY_REUSED' });
  });

  const link = (
    data: { sourceBranchId: number; destinationBranchId: number; productId: number },
    receiverProductId: number | null,
    state: 'linked' | 'excluded',
    notSameAsProductId: number | null = null,
  ) => database.insert(erpProductLinks).values({
    senderBranchId: data.sourceBranchId, receiverBranchId: data.destinationBranchId,
    senderProductId: data.productId, receiverProductId, state, notSameAsProductId,
    createdAt: at, updatedAt: at,
  });

  const receivingProduct = async (data: { destinationBranchId: number }, name: string, extra: Partial<typeof erpProducts.$inferInsert> = {}) => Number((await database.insert(erpProducts).values({
    branchId: data.destinationBranchId, name, nameNormalized: `dest-${name}-${Date.now()}`,
    matchKey: matchKeyFor(name), sellingPrice: '95.00', lastPurchaseCost: '11.00', lowStockThreshold: 1,
    createdAt: at, updatedAt: at, ...extra,
  }))[0].insertId);

  it('lands on the linked product even after the receiving branch renamed it', async () => {
    const data = await fixture();
    const renamed = await receivingProduct(data, 'شامبو أرغان فاخر');
    await link(data, renamed, 'linked');

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 4 }],
    });

    expect(transfer.lines[0]).toMatchObject({ destinationProductId: renamed });
    // Nothing new: the link decided where the goods go.
    expect(await database.select().from(erpProducts)
      .where(eq(erpProducts.branchId, data.destinationBranchId))).toHaveLength(1);
  });

  it('finds the receiving product by barcode when the names differ', async () => {
    const data = await fixture();
    const barcode = `9${String(Date.now()).slice(-12)}`;
    await database.update(erpProducts).set({ barcode }).where(eq(erpProducts.id, data.productId));
    const coded = await receivingProduct(data, 'Shampoo Argan', { barcode });

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 2 }],
    });

    expect(transfer.lines[0]).toMatchObject({ destinationProductId: coded });
    expect(await database.select().from(erpProducts)
      .where(eq(erpProducts.branchId, data.destinationBranchId))).toHaveLength(1);
  });

  it('copies the barcode and commission when it has to create the receiving product', async () => {
    const data = await fixture();
    const barcode = `8${String(Date.now()).slice(-12)}`;
    await database.update(erpProducts)
      .set({ barcode, commissionPercent: '7.50' })
      .where(eq(erpProducts.id, data.productId));

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });

    expect((await database.select().from(erpProducts)
      .where(eq(erpProducts.id, transfer.lines[0]!.destinationProductId)).limit(1))[0]).toMatchObject({
      barcode, commissionPercent: '7.50', matchKey: matchKeyFor('شامبو الأرغان'),
    });
  });

  it('refuses rather than landing on a product marked as not the same item', async () => {
    const data = await fixture();
    const clash = await receivingProduct(data, 'شامبو الأرغان');
    await link(data, null, 'excluded', clash);

    await expect(service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 2 }],
    })).rejects.toMatchObject({ code: 'TRANSFER_DESTINATION_UNMATCHED' });

    // Rolled back whole: no invoice, no stock moved, and no new product created
    // around the exclusion.
    expect(await database.select().from(invoices)
      .where(eq(invoices.branchId, data.sourceBranchId))).toHaveLength(0);
    expect((await database.select({ quantity: erpProductStocks.quantity })
      .from(erpProductStocks).where(and(
        eq(erpProductStocks.productId, data.productId),
        eq(erpProductStocks.branchId, data.sourceBranchId),
      )).limit(1))[0]?.quantity).toBe(10);
    expect(await database.select().from(erpProducts)
      .where(eq(erpProducts.branchId, data.destinationBranchId))).toHaveLength(1);
  });

  it('records a link when an unlinked product is sent along an active branch link', async () => {
    const data = await fixture();
    await database.insert(erpBranchLinks).values({
      senderBranchId: data.sourceBranchId, receiverBranchId: data.destinationBranchId,
      state: 'active', createdByAccountId: admin.accountId, createdAt: at, updatedAt: at,
    });

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });

    expect((await database.select().from(erpProductLinks).where(and(
      eq(erpProductLinks.senderProductId, data.productId),
      eq(erpProductLinks.receiverBranchId, data.destinationBranchId),
    )).limit(1))[0]).toMatchObject({
      state: 'linked', receiverProductId: transfer.lines[0]!.destinationProductId,
    });
  });

  it('does not link a product that already has a settled row', async () => {
    const data = await fixture();
    const own = await receivingProduct(data, 'منتج خاص');
    await database.insert(erpBranchLinks).values({
      senderBranchId: data.sourceBranchId, receiverBranchId: data.destinationBranchId,
      state: 'active', createdByAccountId: admin.accountId, createdAt: at, updatedAt: at,
    });
    await link(data, null, 'excluded', own);

    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 1 }],
    });

    // The transfer created its own product, but the settled exclusion stands.
    expect((await database.select().from(erpProductLinks).where(and(
      eq(erpProductLinks.senderProductId, data.productId),
      eq(erpProductLinks.receiverBranchId, data.destinationBranchId),
    )).limit(1))[0]).toMatchObject({ state: 'excluded', receiverProductId: null });
    expect(transfer.lines[0]!.destinationProductId).not.toBe(own);
  });

  it('gives each branch its own batch, so an expiry fix stays local', async () => {
    const data = await fixture();
    const transfer = await service().transfer(admin, {
      idempotencyKey: crypto.randomUUID(),
      sourceBranchId: data.sourceBranchId,
      destinationBranchId: data.destinationBranchId,
      lines: [{ productId: data.productId, quantity: 4 }],
    });
    const destinationProductId = transfer.lines[0]!.destinationProductId;
    const sourceBatch = (await database.select().from(erpStockBatchBalances)
      .where(eq(erpStockBatchBalances.branchId, data.sourceBranchId)))[0]!;
    const destinationBatch = (await database.select().from(erpStockBatchBalances)
      .where(eq(erpStockBatchBalances.branchId, data.destinationBranchId)))[0]!;

    expect(destinationBatch.quantity).toBe(4);
    expect(destinationBatch.batchId).not.toBe(sourceBatch.batchId);

    const stock = createDrizzleProductStockRepository(database, createErpAuditCapability(), () => at);
    const after = await stock.updateBatchExpiry(
      destinationProductId, data.destinationBranchId, destinationBatch.batchId, '2030-01-01', admin.accountId,
    );

    expect(after.find((batch) => batch.batchId === destinationBatch.batchId)?.expiryDate).toBe('2030-01-01');
    // The sending branch's own lot never heard about it.
    expect((await database.select().from(erpStockBatches)
      .where(eq(erpStockBatches.id, sourceBatch.batchId)).limit(1))[0]?.expiryDate).toBeNull();
  });

  it('names the other branches still holding an old shared batch', async () => {
    const data = await fixture();
    const batchId = Number((await database.insert(erpStockBatches).values({
      originProductId: data.productId, originBranchId: data.sourceBranchId,
      expiryDate: null, createdAt: at, updatedAt: at,
    }))[0].insertId);
    const mirror = await receivingProduct(data, 'نسخة قديمة');
    await database.insert(erpStockBatchBalances).values([
      { batchId, productId: data.productId, branchId: data.sourceBranchId, quantity: 5, updatedAt: at },
      { batchId, productId: mirror, branchId: data.destinationBranchId, quantity: 2, updatedAt: at },
    ]);

    const stock = createDrizzleProductStockRepository(database, createErpAuditCapability(), () => at);
    const after = await stock.updateBatchExpiry(
      data.productId, data.sourceBranchId, batchId, '2031-02-02', admin.accountId,
    );

    expect(after[0]?.sharedWithBranches?.map((branch) => branch.branchId))
      .toEqual([data.destinationBranchId]);
  });

});
