import { z } from 'zod';

import {
  coercedMysqlIntSchema,
  paginationPageSchema,
  paginationPageSizeSchema,
  positiveMysqlIntSchema,
} from '../../../common/index.ts';
import { invoiceNumberSchema } from '../sales/index.ts';

const payrollMonthSchema = z.string().regex(/^\d{4}-(?:0[1-9]|1[0-2])$/);
const moneySchema = z.string().regex(/^\d{1,12}\.\d{2}$/);
const signedMoneySchema = z.string().regex(/^-?\d{1,12}\.\d{2}$/);
const positiveMoneySchema = z.string().regex(/^\d{1,10}\.\d{2}$/).refine((value) => /[1-9]/.test(value), {
  message: 'amount must be positive',
});

export const commissionListQuerySchema = z.object({
  month: payrollMonthSchema,
  branchId: coercedMysqlIntSchema.optional(),
  employeeId: coercedMysqlIntSchema.optional(),
  /** Employee name, or the exact employee code. */
  search: z.string().trim().min(1).max(255).optional(),
  /** Only employees with money still to pay out this month. */
  hasAvailable: z.preprocess((value) => value === 'true' ? true : value === 'false' ? false : value, z.boolean()).optional(),
  orderBy: z.enum(['code', 'name', 'earned', 'net', 'paid', 'available']).optional(),
  orderDir: z.enum(['asc', 'desc']).optional(),
  page: paginationPageSchema.default(1),
  pageSize: paginationPageSizeSchema.default(20),
}).strict();

export const commissionMonthParamsSchema = z.object({
  employeeId: coercedMysqlIntSchema,
  month: payrollMonthSchema,
}).strict();

export const commissionSummarySchema = z.object({
  employeeId: positiveMysqlIntSchema,
  employeeCode: positiveMysqlIntSchema,
  employeeName: z.string().min(1).max(255),
  payrollMonth: payrollMonthSchema,
  earnedAmount: moneySchema,
  reversedAmount: moneySchema,
  netAmount: moneySchema,
  paidAmount: moneySchema,
  availableAmount: moneySchema,
  invoiceLineCount: z.number().int().min(0),
  serviceUnitCount: z.number().int().min(0).optional(),
  reversalCount: z.number().int().min(0),
}).strict();

export const commissionPayoutCreateSchema = z.object({
  amount: positiveMoneySchema,
  branchId: coercedMysqlIntSchema.optional(),
  reason: z.string().trim().min(1).max(200).optional(),
}).strict();

export const commissionPayoutSchema = z.object({
  id: positiveMysqlIntSchema,
  employeeId: positiveMysqlIntSchema,
  payrollMonth: payrollMonthSchema,
  branchId: positiveMysqlIntSchema,
  amount: positiveMoneySchema,
  expenseId: positiveMysqlIntSchema,
  reason: z.string().min(1).max(200).nullable(),
  createdAt: z.string().datetime({ offset: true }),
}).strict();

export const commissionEntrySchema = z.object({
  id: positiveMysqlIntSchema,
  type: z.enum(['earned', 'reversal', 'reassignment_out', 'reassignment_in']),
  invoiceId: positiveMysqlIntSchema,
  invoiceNumber: invoiceNumberSchema,
  invoiceLineId: positiveMysqlIntSchema,
  lineNumber: positiveMysqlIntSchema,
  serviceName: z.string().min(1).max(255),
  baseAmount: moneySchema,
  commissionRate: z.string().regex(/^\d{1,3}\.\d{2}$/),
  amount: signedMoneySchema,
  reversalId: positiveMysqlIntSchema.nullable(),
  reassignmentId: positiveMysqlIntSchema.nullable(),
  occurredAt: z.string().datetime({ offset: true }),
}).strict();

export const commissionDetailSchema = z.object({
  summary: commissionSummarySchema,
  entries: z.array(commissionEntrySchema),
  payouts: z.array(commissionPayoutSchema),
}).strict();

export type CommissionListQuery = z.infer<typeof commissionListQuerySchema>;
export type CommissionMonthParams = z.infer<typeof commissionMonthParamsSchema>;
export type CommissionSummary = z.infer<typeof commissionSummarySchema>;
export type CommissionEntry = z.infer<typeof commissionEntrySchema>;
export type CommissionDetail = z.infer<typeof commissionDetailSchema>;
export type CommissionPayoutCreate = z.infer<typeof commissionPayoutCreateSchema>;
export type CommissionPayout = z.infer<typeof commissionPayoutSchema>;
