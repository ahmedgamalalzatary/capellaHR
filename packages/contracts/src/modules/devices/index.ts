import { z } from 'zod';
import {
  coercedMysqlIntSchema,
  paginationPageSchema,
  paginationPageSizeSchema,
  positiveMysqlIntSchema,
} from '../../common/index.ts';

export const deviceAssignmentSchema = z.object({ assignmentType: z.enum(['employee', 'branch']), assignmentId: positiveMysqlIntSchema }).strict();
export const pairingTokenParamsSchema = z.object({ token: z.string().min(20).max(512) });
export const deviceIdParamsSchema = z.object({ id: coercedMysqlIntSchema });

export const completeDevicePairingSchema = z.object({
  installationMarker: z.string().min(16).max(4096), browser: z.string().trim().min(1).max(255),
  platform: z.string().trim().min(1).max(255),
}).strict();
const deviceListDateSchema = z.string()
  .regex(/^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/)
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
  }, 'التاريخ غير صالح');
export const listDevicesQuerySchema = z.object({
  search: z.string().trim().min(1).max(255).optional(), assignmentType: z.enum(['employee', 'branch']).optional(), assignmentId: coercedMysqlIntSchema.optional(), status: z.enum(['active', 'revoked']).optional(),
  /** The branch's own phones plus the phones of employees who work there. */
  branchId: coercedMysqlIntSchema.optional(),
  /** Pairing date range, Cairo calendar days. */
  dateFrom: deviceListDateSchema.optional(), dateTo: deviceListDateSchema.optional(),
  /** Column to sort by; the default is pairing order. */
  orderBy: z.enum(['assignment', 'type', 'status', 'paired', 'lastUsed']).optional(), orderDir: z.enum(['asc', 'desc']).optional(),
  page: paginationPageSchema.default(1), pageSize: paginationPageSizeSchema.default(20),
}).superRefine((value, context) => {
  if (value.assignmentId !== undefined && value.assignmentType === undefined) context.addIssue({ code: 'custom', path: ['assignmentType'], message: 'assignmentType is required with assignmentId' });
  if (value.dateFrom && value.dateTo && value.dateFrom > value.dateTo) context.addIssue({ code: 'custom', path: ['dateTo'], message: 'تاريخ النهاية قبل تاريخ البداية' });
});

export type DeviceAssignment = z.infer<typeof deviceAssignmentSchema>;
export type CompleteDevicePairing = z.infer<typeof completeDevicePairingSchema>;
export type ListDevicesQuery = z.infer<typeof listDevicesQuerySchema>;
