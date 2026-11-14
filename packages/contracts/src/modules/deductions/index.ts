import { z } from 'zod';

import {
  coercedMysqlIntSchema,
  paginationPageSchema,
  paginationPageSizeSchema,
} from '../../common/index.ts';
import { moneyAmountSchema, payrollAmountOrDaysShape, payrollDaysSchema, payrollMonthSchema } from '../payroll/index.ts';

export const deductionParamsSchema = z.object({ deductionId: coercedMysqlIntSchema });
export const deductionReasonSchema = z.string().trim().min(1).max(200);
export const createDeductionSchema = z.object({
  employeeId: coercedMysqlIntSchema,
  ...payrollAmountOrDaysShape,
  payrollMonth: payrollMonthSchema,
  reason: deductionReasonSchema,
}).strict().refine((value) => (value.amount === undefined) !== (value.days === undefined), {
  message: 'حدد المبلغ أو عدد الأيام، أحدهما فقط',
});
export const updateDeductionSchema = z.object({
  amount: moneyAmountSchema.optional(),
  days: payrollDaysSchema.optional(),
  payrollMonth: payrollMonthSchema.optional(),
  reason: deductionReasonSchema,
}).strict().refine((value) => value.amount === undefined || value.days === undefined, {
  message: 'حدد المبلغ أو عدد الأيام، أحدهما فقط',
});
export const listDeductionsQuerySchema = z.object({
  search: z.string().trim().min(1).max(255).optional(),
  branchId: coercedMysqlIntSchema.optional(),
  employeeId: coercedMysqlIntSchema.optional(),
  payrollMonth: payrollMonthSchema.optional(),
  /** Column to sort by; the default is the payroll month, newest first. */
  orderBy: z.enum(['month', 'code', 'name', 'branch', 'amount']).optional(),
  orderDir: z.enum(['asc', 'desc']).optional(),
  page: paginationPageSchema.default(1),
  pageSize: paginationPageSizeSchema.default(20),
}).strict();

export type CreateDeductionInput = z.infer<typeof createDeductionSchema>;
export type UpdateDeductionInput = z.infer<typeof updateDeductionSchema>;
export type ListDeductionsQuery = z.infer<typeof listDeductionsQuerySchema>;
