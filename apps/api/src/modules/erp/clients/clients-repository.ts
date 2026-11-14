import { type createDatabase } from '@capella/database';
import { clients, invoices } from '@capella/database/schema';
import {
  and, asc, count, desc, eq, exists, getTableColumns, gt, gte, ne, notExists, or, sql,
} from 'drizzle-orm';

import type { ErpAuditCapability } from '../hr-capabilities.js';
import type { ClientRepository } from './clients-service.js';

type Database = ReturnType<typeof createDatabase>;

const AUDIT_MODULE = 'erp-clients';

export const createDrizzleClientRepository = (
  database: Database,
  audit: ErpAuditCapability,
  now: () => Date = () => new Date(),
): ClientRepository => ({
  async create(input) {
    return database.transaction(async (transaction) => {
      const createdAt = now();
      const result = await transaction.insert(clients).values({ ...input, createdAt, updatedAt: createdAt });
      const id = Number(result[0].insertId);
      const record = (await transaction.select().from(clients).where(eq(clients.id, id)).limit(1))[0]!;
      await audit.record(transaction, {
        module: AUDIT_MODULE,
        action: 'create',
        entityType: 'client',
        entityId: id,
        afterState: record,
        relatedIds: { branchId: record.branchId },
        createdAt,
      });
      return record;
    });
  },

  async findById(id) {
    return (await database.select().from(clients).where(eq(clients.id, id)).limit(1))[0] ?? null;
  },

  async findByPhone(branchId, phone) {
    return (await database.select().from(clients)
      .where(and(eq(clients.branchId, branchId), eq(clients.phone, phone)))
      .limit(1))[0] ?? null;
  },

  async list(branchId, query) {
    // Search text is matched literally with locate(), never interpolated into a
    // LIKE pattern, so `%` and `_` typed at the counter stay ordinary characters.
    const scope = eq(clients.branchId, branchId);
    const identityScope = query.search
      ? and(scope, or(
          sql`locate(${query.search}, ${clients.fullName}) > 0`,
          sql`locate(${query.search}, ${clients.phone}) > 0`,
        ))
      : scope;
    const owingInvoice = database.select({ value: sql`1` })
      .from(invoices)
      .where(and(
        eq(invoices.clientId, clients.id),
        eq(invoices.kind, 'sale'),
        ne(invoices.status, 'draft'),
        gt(invoices.balanceDue, '0'),
      ))
      .limit(1);
    const debtScope = query.debtStatus === 'with_debt'
      ? exists(owingInvoice)
      : query.debtStatus === 'without_debt'
        ? notExists(owingInvoice)
        : undefined;
    // A visit is a finalized sale; drafts are unfinished and voided sales never happened.
    const recentVisit = query.inactiveDays === undefined ? undefined : database.select({ value: sql`1` })
      .from(invoices)
      .where(and(
        eq(invoices.clientId, clients.id),
        eq(invoices.kind, 'sale'),
        ne(invoices.status, 'draft'),
        ne(invoices.status, 'voided'),
        gte(invoices.soldAt, new Date(Date.now() - query.inactiveDays * 86_400_000)),
      ))
      .limit(1);
    const where = and(identityScope, debtScope, recentVisit ? notExists(recentVisit) : undefined);
    const isVisit = sql`${invoices.kind} = 'sale' and ${invoices.status} not in ('draft', 'voided')`;
    // Decoded exactly like the soldAt column itself, so the time zone handling matches.
    const lastVisitAt = sql<Date | null>`max(case when ${isVisit} then ${invoices.soldAt} end)`.mapWith(invoices.soldAt);
    const visitCount = sql<number>`count(distinct case when ${isVisit} then ${invoices.id} end)`.mapWith(Number);
    const balanceDue = sql<string>`cast(coalesce(sum(case
        when ${invoices.kind} = 'sale'
          and ${invoices.status} <> 'draft'
          and ${invoices.balanceDue} > 0
          then ${invoices.balanceDue}
        else 0
      end), 0) as char)`;
    const orderColumn = {
      name: clients.fullName,
      phone: clients.phone,
      lastVisit: lastVisitAt,
      balanceDue: sql`sum(case when ${invoices.kind} = 'sale' and ${invoices.status} <> 'draft' and ${invoices.balanceDue} > 0 then ${invoices.balanceDue} else 0 end)`,
      visits: visitCount,
      createdAt: clients.createdAt,
    }[query.orderBy ?? 'name'];
    const direction = query.orderDir === 'desc' ? desc : asc;

    const items = await database.select({
      ...getTableColumns(clients),
      balanceDue,
      lastVisitAt,
      visitCount,
    }).from(clients)
      .leftJoin(invoices, eq(invoices.clientId, clients.id))
      .where(where)
      .groupBy(clients.id)
      .orderBy(direction(orderColumn), direction(clients.id))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
    const totals = await database.select({ value: count() }).from(clients).where(where);
    return { items, total: totals[0]?.value ?? 0 };
  },

  async remove(id, branchId) {
    return database.transaction(async (transaction) => {
      const scope = and(eq(clients.id, id), eq(clients.branchId, branchId));
      const before = (await transaction.select().from(clients).where(scope).for('update').limit(1))[0];
      if (!before) return { status: 'not_found' as const };
      const debt = await transaction.select({ value: sql`1` }).from(invoices).where(and(
        eq(invoices.clientId, id),
        eq(invoices.branchId, branchId),
        eq(invoices.kind, 'sale'),
        ne(invoices.status, 'draft'),
        gt(invoices.balanceDue, '0'),
      )).limit(1);
      if (debt.length > 0) return { status: 'has_debt' as const };
      await transaction.delete(clients).where(scope);
      await audit.record(transaction, {
        module: AUDIT_MODULE,
        action: 'delete',
        entityType: 'client',
        entityId: id,
        beforeState: before,
        relatedIds: { branchId },
        createdAt: now(),
      });
      return { status: 'deleted' as const, client: before };
    });
  },

  async update(id, branchId, changes) {
    return database.transaction(async (transaction) => {
      // The branch is part of the lookup, so a client outside the acting branch
      // is invisible to the update rather than merely rejected afterwards.
      const scope = and(eq(clients.id, id), eq(clients.branchId, branchId));
      const before = (await transaction.select().from(clients).where(scope).for('update').limit(1))[0];
      if (!before) return null;
      if (Object.keys(changes).length === 0) return before;

      const updatedAt = now();
      await transaction.update(clients).set({ ...changes, updatedAt }).where(scope);
      const after = (await transaction.select().from(clients).where(scope).limit(1))[0]!;
      await audit.record(transaction, {
        module: AUDIT_MODULE,
        action: 'update',
        entityType: 'client',
        entityId: id,
        beforeState: before,
        afterState: after,
        relatedIds: { branchId },
        createdAt: updatedAt,
      });
      return after;
    });
  },
});
