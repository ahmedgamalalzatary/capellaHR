import type {
  ClientVisitHistoryQuery,
  ClientVisitSummary,
  CompleteSaleInput,
  InvoiceDto,
  InvoiceHistoryItem,
  InvoiceHistorySummary,
  InvoiceHistoryQuery,
  QuoteSaleInput,
  RecordInvoicePaymentInput,
  ReassignInvoiceLineInput,
  RefundInvoiceInput,
  RefundQuoteInput,
  SaleQuote,
  VoidInvoiceInput,
} from '@capella/contracts';
import { paymentMethodSchema } from '@capella/contracts';
import type { createDatabase } from '@capella/database';
import { isDeepStrictEqual } from 'node:util';

import { ErpAssignmentError } from '../assignment/assignment-service.js';
import type { ErpBranchContextResolver } from '../branch-context.js';
import type { ErpAccountIdentity, ErpEmployeeCapability } from '../hr-capabilities.js';
import type { AssignableEmployee } from '../assignment/assignment-service.js';
import { allocateReversalAmounts, MoneyCalculationError, toCents } from './services/sale-calculations.js';

const moneyFromCents = (value: bigint) => (
  `${value / 100n}.${(value % 100n).toString().padStart(2, '0')}`
);

/**
 * A sale posted from inside the system rather than from a request: a transfer
 * between branches has no employees, because nobody sold anything. Every
 * request-driven sale names one employee per line.
 */
export type InternalCompleteSaleInput = Omit<CompleteSaleInput, 'lines'> & {
  lines: Array<CompleteSaleInput['lines'][number] | {
    itemType: 'product';
    productId: number;
    quantity: number;
    employeeId?: undefined;
    batches?: import("@capella/contracts").BatchSelection[] | undefined;
  }>;
};

export type ResolvedCompleteSaleInput = InternalCompleteSaleInput & { branchId: number };

type Database = ReturnType<typeof createDatabase>;
/** The sale's own transaction, handed to work that must commit alongside it. */
export type SaleTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

export type CompleteSaleOperation = {
  input: ResolvedCompleteSaleInput;
  actingAccountId: number;
  actingAccountRole: 'admin' | 'cashier';
  invoiceNumber: string;
  soldAt: Date;
  /**
   * Rechecks attendance for every employee the invoice's lines name,
   * in ascending id order so concurrent sales lock them the same way.
   */
  assertEmployees?(context: unknown): Promise<AssignableEmployee[]>;
  /**
   * Product lines normally sell at the shelf price, which the request may never
   * override. A branch-to-branch transfer is the one sale priced at cost.
   */
  pricing?: 'selling' | 'cost';
  /** Internal trade between branches is a different document from a sale. */
  kind?: 'sale' | 'branch_transfer';
  /**
   * Work that must land with the invoice or not at all — the receiving branch's
   * side of a transfer. It runs inside the sale's own transaction.
   */
  afterInvoice?(transaction: SaleTransaction, invoice: InvoiceDto): Promise<void>;
};

type ReverseInvoiceOperationBase = {
  transaction?: SaleTransaction;
  invoiceId: number;
  actingAccountId: number;
  actingAccountRole: 'admin' | 'cashier';
  reversedAt: Date;
};

export type ReverseInvoiceOperation = ReverseInvoiceOperationBase & (
  | { type: 'void'; input: VoidInvoiceInput & { branchId: number } }
  | { type: 'refund'; input: RefundInvoiceInput & { branchId: number } }
);

export type ReassignInvoiceLineOperation = {
  invoiceId: number;
  invoiceLineId: number;
  input: ReassignInvoiceLineInput & { branchId: number };
  actingAccountId: number;
  actingAccountRole: 'admin' | 'cashier';
  reassignedAt: Date;
  assertEmployee(context: unknown): Promise<AssignableEmployee>;
};

export type ReassignQueueOperation = {
  invoiceId: number;
  serviceQueueEntryId: number;
  input: ReassignInvoiceLineInput & { branchId: number };
  actingAccountId: number;
  actingAccountRole: 'admin' | 'cashier';
  reassignedAt: Date;
  assertEmployee(context: unknown): Promise<AssignableEmployee>;
};

export type RecordInvoicePaymentOperation = {
  invoiceId: number;
  input: RecordInvoicePaymentInput & { branchId: number };
  actingAccountId: number;
  actingAccountRole: 'admin' | 'cashier';
  paidAt: Date;
};

export interface SaleRepository {
  quote(branchId: number, input: QuoteSaleInput): Promise<SaleQuote>;
  findByIdempotencyKey(
    idempotencyKey: string,
    actor: { actingAccountId: number; actingAccountRole: 'admin' | 'cashier' },
  ): Promise<{
    input: ResolvedCompleteSaleInput;
    invoice: InvoiceDto;
  } | null>;
  complete(operation: CompleteSaleOperation): Promise<InvoiceDto>;
  reverse(operation: ReverseInvoiceOperation): Promise<InvoiceDto>;
  reassignLine(operation: ReassignInvoiceLineOperation): Promise<InvoiceDto>;
  reassignQueue(operation: ReassignQueueOperation): Promise<InvoiceDto>;
  recordPayment(operation: RecordInvoicePaymentOperation): Promise<InvoiceDto>;
  listClientVisits(
    branchId: number,
    clientId: number,
    query: ClientVisitHistoryQuery,
  ): Promise<{ items: ClientVisitSummary[]; total: number }>;
  listInvoices(
    branchId: number,
    query: InvoiceHistoryQuery,
  ): Promise<{ items: InvoiceHistoryItem[]; total: number; summary: InvoiceHistorySummary }>;
  findInvoiceById(branchId: number, invoiceId: number): Promise<InvoiceDto | null>;
}

type SaleErrorCode =
  | 'SALE_VALIDATION_FAILED'
  | 'CLIENT_NOT_FOUND'
  | 'EMPLOYEE_NOT_ASSIGNABLE'
  | 'SELLER_NOT_ON_ROSTER'
  | 'CASHIER_SESSION_NOT_OPEN'
  | 'SERVICE_UNAVAILABLE'
  | 'PRICE_CHANGED'
  | 'PRODUCT_UNAVAILABLE'
  | 'INSUFFICIENT_STOCK'
  | 'PAYMENT_TOTAL_MISMATCH'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INVOICE_NOT_FOUND'
  | 'INVOICE_NOT_REVERSIBLE'
  | 'TRANSFER_NOT_REVERSIBLE'
  | 'VOID_DATE_EXPIRED'
  | 'VOID_ADMIN_REQUIRED'
  | 'REFUND_ADMIN_REQUIRED'
  | 'REFUND_QUANTITY_EXCEEDED'
  | 'REFUND_PAYMENT_MISMATCH'
  | 'REASSIGN_PAYROLL_FINALIZED'
  | 'REASSIGN_LINE_NOT_SERVICE'
  | 'REASSIGN_SAME_EMPLOYEE'
  | 'INVOICE_NOT_REASSIGNABLE'
  | 'REASSIGN_ADMIN_REQUIRED'
  | 'PAYMENT_EXCEEDS_BALANCE'
  | 'PARTIAL_PAYMENT_NOT_ALLOWED_WITH_SERVICES'
  | 'INVOICE_NOT_VOIDABLE_WHEN_PARTIALLY_PAID'
  | 'BOOKING_NOT_PENDING'
  | 'BOOKING_CREDIT_MISMATCH'
  | 'BOOKING_REFUND_REQUIRED'
  | 'BOOKING_REFUND_AMOUNT_MISMATCH';

const messages: Record<SaleErrorCode, string> = {
  VOID_ADMIN_REQUIRED: 'يمكن للمسؤول فقط إلغاء الفاتورة.',
  REFUND_ADMIN_REQUIRED: 'يمكن للمسؤول فقط الوصول إلى المرتجعات وتنفيذ الاسترداد.',
  REASSIGN_ADMIN_REQUIRED: 'يمكن للمسؤول فقط تغيير موظف خدمة مكتملة.',
  SALE_VALIDATION_FAILED: 'بيانات البيع غير صالحة',
  CLIENT_NOT_FOUND: 'العميل غير موجود',
  EMPLOYEE_NOT_ASSIGNABLE: 'الموظف غير متاح للإسناد في هذا الفرع',
  SELLER_NOT_ON_ROSTER: 'الكاشير المحدد غير مضاف لوردية هذا الفرع',
  CASHIER_SESSION_NOT_OPEN: 'جلسة الكاشير غير مفتوحة',
  SERVICE_UNAVAILABLE: 'إحدى الخدمات غير متاحة',
  PRICE_CHANGED: 'تغير سعر إحدى الخدمات؛ راجع السعر وأعد المحاولة',
  PRODUCT_UNAVAILABLE: 'إحدى المنتجات غير متاحة',
  INSUFFICIENT_STOCK: 'الكمية المتاحة من أحد المنتجات غير كافية',
  PAYMENT_TOTAL_MISMATCH: 'مجموع المدفوعات غير صحيح',
  IDEMPOTENCY_CONFLICT: 'مفتاح العملية مستخدم لطلب مختلف',
  INVOICE_NOT_FOUND: 'الفاتورة غير موجودة',
  INVOICE_NOT_REVERSIBLE: 'لا يمكن إلغاء أو استرداد هذه الفاتورة',
  TRANSFER_NOT_REVERSIBLE: 'فاتورة تحويل بين الفروع لا تُلغى ولا تُسترد؛ نفّذ تحويلاً معاكساً',
  VOID_DATE_EXPIRED: 'الإلغاء الكامل متاح في يوم البيع فقط',
  REFUND_QUANTITY_EXCEEDED: 'الكمية المستردة تتجاوز الكمية المتبقية',
  REFUND_PAYMENT_MISMATCH: 'توزيع مبلغ الاسترداد غير صحيح',
  REASSIGN_PAYROLL_FINALIZED: 'لا يمكن تغيير الموظف بعد اعتماد راتب أي من الموظفين لهذا الشهر',
  REASSIGN_LINE_NOT_SERVICE: 'يمكن تغيير الموظف في بنود الخدمات فقط',
  REASSIGN_SAME_EMPLOYEE: 'الموظف المحدد هو الموظف الحالي بالفعل',
  INVOICE_NOT_REASSIGNABLE: 'لا يمكن تغيير موظف هذه الخدمة في حالتها الحالية.',
  PAYMENT_EXCEEDS_BALANCE: 'الدفعة أكبر من الرصيد المستحق',
  PARTIAL_PAYMENT_NOT_ALLOWED_WITH_SERVICES: 'فواتير الخدمات يجب سدادها بالكامل',
  BOOKING_NOT_PENDING: 'الحجز غير متاح للبيع',
  BOOKING_CREDIT_MISMATCH: 'المبلغ المقدم تغيّر، حدّث الصفحة',
  BOOKING_REFUND_REQUIRED: 'يجب إرجاع فائض مقدم الحجز في نفس عملية البيع',
  BOOKING_REFUND_AMOUNT_MISMATCH: 'توزيع مبلغ إرجاع فائض الحجز غير صحيح',
  INVOICE_NOT_VOIDABLE_WHEN_PARTIALLY_PAID: 'لا يمكن إلغاء فاتورة مدفوعة جزئيًا؛ استخدم الاسترداد',
};

export class SaleError extends Error {
  constructor(
    public readonly code: SaleErrorCode,
    message = messages[code],
    /** Facts the caller must act on, such as the refund amount the sale owes. */
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'SaleError';
  }
}

export const createSaleService = (dependencies: {
  repository: SaleRepository;
  resolveBranchContext: ErpBranchContextResolver;
  employees: ErpEmployeeCapability;
  assignment: {
    assertAssignable(
      actor: ErpAccountIdentity,
      input: { employeeId: number; branchId?: number | undefined },
      context?: unknown,
    ): Promise<AssignableEmployee>;
  };
  invoiceNumbers: {
    allocate(): Promise<{ invoiceNumber: string; allocatedAt: Date }>;
  };
  bookings?: {
    applySale(
      transaction: SaleTransaction,
      input: {
        bookingId: number;
        branchId: number;
        clientId: number;
        invoiceId: number;
        services: Array<{ serviceId: number; invoiceLineId: number; quantity: number }>;
        convertedAt: Date;
      },
    ): Promise<void>;
  };
}) => {
  const { repository, resolveBranchContext, employees, assignment, invoiceNumbers, bookings } = dependencies;
  const assertReassignmentEmployee = async (
    actor: ErpAccountIdentity, employeeId: number, branchId: number, context: unknown,
  ): Promise<AssignableEmployee> => {
    if (actor.role !== 'admin') {
      return assignment.assertAssignable(actor, { employeeId, branchId }, context);
    }
    const employee = await employees.findActiveById(employeeId);
    if (!employee || employee.branchId !== branchId) {
      throw new SaleError('EMPLOYEE_NOT_ASSIGNABLE');
    }
    return employee;
  };
  const resolveInput = async (actor: ErpAccountIdentity, input: InternalCompleteSaleInput) => {
    const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
    return { resolved: { ...input, branchId }, accountId };
  };

  const existingOrConflict = (
    existing: Awaited<ReturnType<SaleRepository['findByIdempotencyKey']>>,
    input: ResolvedCompleteSaleInput,
  ) => {
    if (!existing) return null;
    if (!isDeepStrictEqual(existing.input, input)) throw new SaleError('IDEMPOTENCY_CONFLICT');
    return existing.invoice;
  };

  return {
    async quote(actor: ErpAccountIdentity, input: QuoteSaleInput) {
      const { branchId } = await resolveBranchContext(actor, input.branchId);
      return repository.quote(branchId, input);
    },

    async complete(
      actor: ErpAccountIdentity,
      input: InternalCompleteSaleInput,
      // Only a branch-to-branch transfer passes these: it prices at cost and
      // settles the receiving branch inside this sale's transaction.
      options?: Pick<CompleteSaleOperation, 'pricing' | 'kind' | 'afterInvoice'>,
    ) {
      const { resolved, accountId } = await resolveInput(actor, input);
      const existing = existingOrConflict(
        await repository.findByIdempotencyKey(input.idempotencyKey, {
          actingAccountId: accountId,
          actingAccountRole: actor.role,
        }),
        resolved,
      );
      if (existing) return existing;

      const number = await invoiceNumbers.allocate();
      try {
        const employeeIds = [...new Set(resolved.lines.flatMap((line) => (
          line.employeeId === undefined ? [] : [line.employeeId]
        )))].sort((left, right) => left - right);
        const bookingHandover = resolved.bookingId === undefined ? undefined
          : async (transaction: SaleTransaction, invoice: InvoiceDto) => {
              if (!bookings) throw new SaleError('SALE_VALIDATION_FAILED');
              await bookings.applySale(transaction, {
                bookingId: resolved.bookingId!,
                branchId: resolved.branchId,
                clientId: resolved.clientId,
                invoiceId: invoice.id,
                services: invoice.lines.flatMap((line) => (
                  line.itemType === 'service' ? [{
                    serviceId: line.sourceId,
                    invoiceLineId: line.id,
                    quantity: line.quantity,
                  }] : []
                )),
                convertedAt: number.allocatedAt,
              });
            };
        const afterInvoice = bookingHandover || options?.afterInvoice
          ? async (transaction: SaleTransaction, invoice: InvoiceDto) => {
              await bookingHandover?.(transaction, invoice);
              await options?.afterInvoice?.(transaction, invoice);
            }
          : undefined;
        const invoice = await repository.complete({
          input: resolved,
          actingAccountId: accountId,
          actingAccountRole: actor.role,
          invoiceNumber: number.invoiceNumber,
          soldAt: number.allocatedAt,
          ...(options?.pricing ? { pricing: options.pricing } : {}),
          ...(options?.kind ? { kind: options.kind } : {}),
          ...(afterInvoice ? { afterInvoice } : {}),
          ...(employeeIds.length ? {
            assertEmployees: async (context: unknown) => {
              const assignable: AssignableEmployee[] = [];
              for (const employeeId of employeeIds) {
                assignable.push(await assignment.assertAssignable(actor, {
                  employeeId,
                  branchId: resolved.branchId,
                }, context));
              }
              return assignable;
            },
          } : {}),
        });
        return invoice;
      } catch (error) {
        if (error instanceof ErpAssignmentError) {
          throw new SaleError('EMPLOYEE_NOT_ASSIGNABLE');
        }
        throw error;
      }
    },

    async refund(actor: ErpAccountIdentity, invoiceId: number, input: RefundInvoiceInput) {
      if (actor.role !== 'admin') throw new SaleError('REFUND_ADMIN_REQUIRED');
      const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
      const invoice = await repository.reverse({
        type: 'refund', invoiceId, input: { ...input, branchId },
        actingAccountId: accountId, actingAccountRole: actor.role, reversedAt: new Date(),
      });
      return invoice;
    },

    async reassignLine(
      actor: ErpAccountIdentity,
      invoiceId: number,
      invoiceLineId: number,
      input: ReassignInvoiceLineInput,
    ) {
      const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
      try {
        return await repository.reassignLine({
          invoiceId,
          invoiceLineId,
          input: { ...input, branchId },
          actingAccountId: accountId,
          actingAccountRole: actor.role,
          reassignedAt: new Date(),
          assertEmployee: (context) => assertReassignmentEmployee(
            actor, input.employeeId, branchId, context,
          ),
        });
      } catch (error) {
        if (error instanceof ErpAssignmentError) {
          throw new SaleError('EMPLOYEE_NOT_ASSIGNABLE');
        }
        throw error;
      }
    },

    async reassignQueue(
      actor: ErpAccountIdentity,
      invoiceId: number,
      serviceQueueEntryId: number,
      input: ReassignInvoiceLineInput,
    ) {
      const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
      try {
        return await repository.reassignQueue({
          invoiceId, serviceQueueEntryId,
          input: { ...input, branchId },
          actingAccountId: accountId, actingAccountRole: actor.role,
          reassignedAt: new Date(),
          assertEmployee: (context) => assertReassignmentEmployee(
            actor, input.employeeId, branchId, context,
          ),
        });
      } catch (error) {
        if (error instanceof ErpAssignmentError) throw new SaleError('EMPLOYEE_NOT_ASSIGNABLE');
        throw error;
      }
    },

    async recordPayment(
      actor: ErpAccountIdentity,
      invoiceId: number,
      input: RecordInvoicePaymentInput,
    ) {
      const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
      return repository.recordPayment({
        invoiceId,
        input: { ...input, branchId },
        actingAccountId: accountId,
        actingAccountRole: actor.role,
        paidAt: new Date(),
      });
    },

    async quoteRefund(actor: ErpAccountIdentity, invoiceId: number, input: RefundQuoteInput) {
      if (actor.role !== 'admin') throw new SaleError('REFUND_ADMIN_REQUIRED');
      const { branchId } = await resolveBranchContext(actor, input.branchId);
      const invoice = await repository.findInvoiceById(branchId, invoiceId);
      if (!invoice) throw new SaleError('INVOICE_NOT_FOUND');
      if (!invoice.eligibility.canRefund) throw new SaleError('INVOICE_NOT_REVERSIBLE');
      try {
        const allocation = allocateReversalAmounts({
          lines: invoice.lines.map((line) => ({
            invoiceLineId: line.id,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            refundedQuantity: line.refundedQuantity,
          })),
          selected: input.lines,
          discountAmount: invoice.totals.discountAmount,
          taxAmount: invoice.totals.taxAmount,
        });
        return {
          lines: allocation.lines,
          totals: {
            grossAmount: allocation.grossAmount,
            discountAmount: allocation.discountAmount,
            taxAmount: allocation.taxAmount,
            total: allocation.total,
          },
          cashPayout: moneyFromCents(
            toCents(allocation.total) > toCents(invoice.totals.balanceDue)
              ? toCents(allocation.total) - toCents(invoice.totals.balanceDue)
              : 0n,
          ),
          // Every method is offered, in a stable order, so the cashier can hand the
          // money back another way than it came in. A method the sale never used
          // simply shows zero on both amounts.
          payments: toCents(allocation.total) <= toCents(invoice.totals.balanceDue)
            ? [] : paymentMethodSchema.options
            .map((method) => {
              const payments = invoice.payments.filter((candidate) => candidate.method === method);
              return {
                method,
                paidAmount: moneyFromCents(payments.reduce(
                  (sum, payment) => sum + toCents(payment.amount), BigInt(0),
                )),
                refundableAmount: moneyFromCents(payments.reduce(
                  (sum, payment) => sum + toCents(payment.refundableAmount), BigInt(0),
                )),
              };
            }),
        };
      } catch (error) {
        if (error instanceof MoneyCalculationError) {
          throw new SaleError('REFUND_QUANTITY_EXCEEDED');
        }
        throw error;
      }
    },

    async void(actor: ErpAccountIdentity, invoiceId: number, input: VoidInvoiceInput) {
      if (actor.role !== 'admin') throw new SaleError('VOID_ADMIN_REQUIRED');
      const { branchId, accountId } = await resolveBranchContext(actor, input.branchId);
      const invoice = await repository.reverse({
        type: 'void', invoiceId, input: { ...input, branchId },
        actingAccountId: accountId, actingAccountRole: actor.role, reversedAt: new Date(),
      });
      return invoice;
    },

    async listClientVisits(
      actor: ErpAccountIdentity,
      clientId: number,
      query: ClientVisitHistoryQuery,
    ) {
      const { branchId } = await resolveBranchContext(actor, query.branchId);
      return repository.listClientVisits(branchId, clientId, query);
    },

    async listInvoices(actor: ErpAccountIdentity, query: InvoiceHistoryQuery) {
      if (query.refundable && actor.role !== 'admin') throw new SaleError('REFUND_ADMIN_REQUIRED');
      const { branchId } = await resolveBranchContext(actor, query.branchId);
      const result = await repository.listInvoices(branchId, query);
      // Sales totals and money owed are the owner's figures, not the till's.
      return actor.role === 'admin' ? result : { items: result.items, total: result.total };
    },

    async getInvoice(
      actor: ErpAccountIdentity,
      invoiceId: number,
      requestedBranchId?: number,
    ) {
      const { branchId } = await resolveBranchContext(actor, requestedBranchId);
      const invoice = await repository.findInvoiceById(branchId, invoiceId);
      if (!invoice) throw new SaleError('INVOICE_NOT_FOUND');
      return invoice;
    },
  };
};

export type SaleService = ReturnType<typeof createSaleService>;
