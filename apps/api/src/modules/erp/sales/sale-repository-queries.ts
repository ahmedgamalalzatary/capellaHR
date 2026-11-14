import { type createDatabase } from '@capella/database';
import {
  clients, employees, invoiceLines, invoices, serviceQueueEntries,
} from '@capella/database/schema';
import {
  and, asc, count, desc, eq, exists, gte, inArray, like, lt, ne, or, sql,
} from 'drizzle-orm';
import { nextDay, startOfCairoDate } from '../cairo-calendar.js';
import { hydrateInvoice } from './sale-repository-read.js';
import { SaleError, type SaleRepository } from './sale-service.js';

type Database = ReturnType<typeof createDatabase>;
type InvoiceEmployees = Map<number, Array<{ id: number; name: string }>>;

const employeeMatches = (escapedSearch: string, code: number | undefined) => or(
  like(employees.fullName, `%${escapedSearch}%`),
  code === undefined ? undefined : eq(employees.employeeCode, code),
);

const asIso = (value: Date) => value.toISOString();

export const createSaleRepositoryQueries = (
  database: Database,
  listInvoiceEmployees: (invoiceIds: number[]) => Promise<InvoiceEmployees>,
): Pick<SaleRepository, 'listClientVisits' | 'listInvoices' | 'findInvoiceById'> => ({
  async listClientVisits(branchId, clientId, query) {
    const client = (await database.select({ id: clients.id }).from(clients).where(and(
      eq(clients.id, clientId),
      eq(clients.branchId, branchId),
    )).limit(1))[0];
    if (!client) throw new SaleError('CLIENT_NOT_FOUND');
    const where = and(
      eq(invoices.branchId, branchId),
      eq(invoices.clientId, clientId),
      ne(invoices.status, 'draft'),
    );
    const [{ total = 0 } = { total: 0 }] = await database.select({ total: count() })
      .from(invoices).where(where);
    const rows = await database.select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      status: invoices.status,
      total: invoices.total,
      soldAt: invoices.soldAt,
    }).from(invoices).where(where).orderBy(desc(invoices.soldAt), desc(invoices.id))
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
    const employeesByInvoice = await listInvoiceEmployees(rows.map(({ id }) => id));
    return {
      items: rows.map((row) => ({
        id: row.id,
        invoiceNumber: row.invoiceNumber,
        status: row.status as Exclude<typeof row.status, 'draft'>,
        total: row.total,
        employees: employeesByInvoice.get(row.id) ?? [],
        soldAt: asIso(row.soldAt),
      })),
      total,
    };
  },

  async listInvoices(branchId, query) {
    const escapedSearch = query.search?.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
    const trimmedSearch = query.search?.trim();
    const searchCode = trimmedSearch && /^\d{1,9}$/.test(trimmedSearch) ? Number(trimmedSearch) : undefined;
    const where = and(
      eq(invoices.branchId, branchId),
      ne(invoices.status, 'draft'),
      query.clientId === undefined ? undefined : eq(invoices.clientId, query.clientId),
      escapedSearch ? or(
        like(invoices.invoiceNumber, `%${escapedSearch}%`),
        like(invoices.clientNameSnapshot, `%${escapedSearch}%`),
        like(invoices.clientPhoneSnapshot, `%${escapedSearch}%`),
        // The employee who served it: by name (partial) or by code (exact, so a short
        // code does not also match every longer code that contains it). Service
        // performers live on queue entries; product sellers on their lines.
        exists(database.select({ id: serviceQueueEntries.id }).from(serviceQueueEntries)
          .innerJoin(employees, eq(employees.id, serviceQueueEntries.employeeId))
          .where(and(eq(serviceQueueEntries.invoiceId, invoices.id), employeeMatches(escapedSearch, searchCode)))),
        exists(database.select({ id: invoiceLines.id }).from(invoiceLines)
          .innerJoin(employees, eq(employees.id, invoiceLines.employeeId))
          .where(and(eq(invoiceLines.invoiceId, invoices.id), employeeMatches(escapedSearch, searchCode)))),
      ) : undefined,
      query.status === undefined ? undefined : eq(invoices.status, query.status),
      // Mirrors the invoice eligibility: sales that are not fully reversed yet.
      // Branch transfers are never refunded; a reverse transfer undoes them.
      query.refundable ? and(
        eq(invoices.kind, 'sale'),
        inArray(invoices.status, ['completed', 'partially_refunded']),
      ) : undefined,
      query.settlementStatus === undefined ? undefined : eq(invoices.settlementStatus, query.settlementStatus),
      query.fromDate === undefined ? undefined : gte(invoices.soldAt, startOfCairoDate(query.fromDate)),
      query.toDate === undefined ? undefined : lt(invoices.soldAt, startOfCairoDate(nextDay(query.toDate))),
      // Service performers are assigned per queue entry. Products retain their
      // line-level commission employee.
      query.employeeId === undefined ? undefined : or(
        exists(database.select({ id: serviceQueueEntries.id }).from(serviceQueueEntries).where(and(
          eq(serviceQueueEntries.invoiceId, invoices.id),
          eq(serviceQueueEntries.employeeId, query.employeeId),
        ))),
        exists(database.select({ id: invoiceLines.id }).from(invoiceLines).where(and(
          eq(invoiceLines.invoiceId, invoices.id),
          eq(invoiceLines.itemType, 'product'),
          eq(invoiceLines.employeeId, query.employeeId),
        ))),
      ),
    );
    // Keep historical numbers first while sorting the new counter numerically,
    // including after it grows beyond the initial six digits.
    const invoiceNumberOrder = sql<string>`CASE WHEN ${invoices.invoiceNumber} REGEXP '^[0-9]+$'
      THEN CONCAT('1', LPAD(${invoices.invoiceNumber}, 10, '0'))
      ELSE CONCAT('0', ${invoices.invoiceNumber}) END`;
    const orderColumn = {
      soldAt: invoices.soldAt,
      total: invoices.total,
      balanceDue: invoices.balanceDue,
      invoiceNumber: invoiceNumberOrder,
      clientName: invoices.clientNameSnapshot,
      // An invoice can have several employees; it sorts by the alphabetically first one,
      // whether they performed a service (queue entry) or sold a product (line).
      employeeName: sql`coalesce(
        (select min(${employees.fullName}) from ${serviceQueueEntries}
          inner join ${employees} on ${employees.id} = ${serviceQueueEntries.employeeId}
          where ${serviceQueueEntries.invoiceId} = ${invoices.id}),
        (select min(${employees.fullName}) from ${invoiceLines}
          inner join ${employees} on ${employees.id} = ${invoiceLines.employeeId}
          where ${invoiceLines.invoiceId} = ${invoices.id})
      )`,
    }[query.orderBy];
    const orderBy = query.orderDir === 'asc'
      ? [asc(orderColumn), asc(invoices.id)]
      : [desc(orderColumn), desc(invoices.id)];
    // Totals for the whole filtered set, not just this page. A voided sale never
    // happened, so it does not count.
    const [summary = { total: 0, salesTotal: '0', balanceDue: '0' }] = await database.select({
      total: count(),
      salesTotal: sql<string>`coalesce(sum(case when ${invoices.status} <> 'voided' then ${invoices.total} else 0 end), 0)`,
      balanceDue: sql<string>`coalesce(sum(case when ${invoices.status} <> 'voided' then ${invoices.balanceDue} else 0 end), 0)`,
    }).from(invoices).where(where);
    const { total } = summary;
    const rows = await database.select({
      id: invoices.id,
      invoiceNumber: invoices.invoiceNumber,
      status: invoices.status,
      total: invoices.total,
      amountPaid: invoices.amountPaid,
      balanceDue: invoices.balanceDue,
      settlementStatus: invoices.settlementStatus,
      clientId: invoices.clientId,
      clientName: invoices.clientNameSnapshot,
      clientPhone: invoices.clientPhoneSnapshot,
      soldAt: invoices.soldAt,
    }).from(invoices).where(where).orderBy(...orderBy)
      .limit(query.pageSize).offset((query.page - 1) * query.pageSize);
    const employeesByInvoice = await listInvoiceEmployees(rows.map(({ id }) => id));
    return {
      items: rows.map((row) => ({
        id: row.id,
        invoiceNumber: row.invoiceNumber,
        status: row.status as Exclude<typeof row.status, 'draft'>,
        total: row.total,
        amountPaid: row.amountPaid,
        balanceDue: row.balanceDue!,
        settlementStatus: row.settlementStatus,
        client: { id: row.clientId, name: row.clientName, phone: row.clientPhone },
        employees: employeesByInvoice.get(row.id) ?? [],
        soldAt: asIso(row.soldAt),
      })),
      total,
      summary: {
        // MySQL returns DECIMAL sums as exact two-place strings; never round-trip money through floats.
        salesTotal: String(summary.salesTotal),
        balanceDue: String(summary.balanceDue),
      },
    };
  },

  async findInvoiceById(branchId, invoiceId) {
    const row = (await database.select({ id: invoices.id }).from(invoices).where(and(
      eq(invoices.id, invoiceId),
      eq(invoices.branchId, branchId),
      ne(invoices.status, 'draft'),
    )).limit(1))[0];
    return row ? hydrateInvoice(database, row.id) : null;
  },
});
