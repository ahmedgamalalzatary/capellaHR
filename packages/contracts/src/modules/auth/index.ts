import { z } from 'zod';
import { containsArabicIndicDigits, positiveMysqlIntSchema } from '../../common/index.ts';

const employeeLoginPhoneSchema = z.string().transform((value, context) => {
  if (containsArabicIndicDigits(value)) {
    context.addIssue({ code: 'custom', message: 'استخدم الأرقام الإنجليزية من 0 إلى 9' });
    return z.NEVER;
  }
  return value;
}).pipe(z.string().regex(/^01(?:0|1|2|5)\d{8}$/));

export const adminLoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
}).strict();

const codePoints = (value: string) => [...value].length;

export const cashierUsernameSchema = z.string().trim().min(1)
  .refine((username) => (
    codePoints(username) <= 255
    && codePoints(username.toLowerCase()) <= 255
  ), { message: 'Username is too long' })
  .transform((username) => username.toLowerCase());

export const cashierLoginSchema = z.object({
  username: cashierUsernameSchema,
  password: z.string().min(1).max(1024),
}).strict();

export const upsertBranchCashierSchema = z.object({
  branchId: positiveMysqlIntSchema,
  username: cashierUsernameSchema,
  password: z.string().min(1).max(1024),
}).strict();

/**
 * A branch login is either a full cashier or a read-only reception desk.
 * Each branch may hold one active login of each kind.
 */
export const branchAccountRoleSchema = z.enum(['cashier', 'reception']);
export type BranchAccountRole = z.infer<typeof branchAccountRoleSchema>;

/** A single atomic save for branch login credentials. */
export const saveCashierAccountSchema = z.discriminatedUnion('mode', [
  upsertBranchCashierSchema.extend({
    mode: z.literal('create'),
    role: branchAccountRoleSchema,
  }),
  upsertBranchCashierSchema.extend({
    mode: z.literal('edit'),
    role: branchAccountRoleSchema,
    accountId: positiveMysqlIntSchema,
    password: z.string().min(1).max(1024).optional(),
  }),
]);

export type SaveCashierAccountInput = z.infer<typeof saveCashierAccountSchema>;

export const listCashierAccountsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  /** Username. */
  search: z.string().trim().min(1).max(255).optional(),
  branchId: z.coerce.number().int().positive().optional(),
  role: z.enum(['cashier', 'reception']).optional(),
  active: z.preprocess((value) => value === 'true' ? true : value === 'false' ? false : value, z.boolean()).optional(),
  orderBy: z.enum(['username', 'branch', 'role']).optional(),
  orderDir: z.enum(['asc', 'desc']).optional(),
}).strict();

export const cashierAccountStatusSchema = z.object({
  active: z.boolean(),
}).strict();

export const resetCashierPasswordSchema = z.object({
  password: z.string().min(1).max(1024),
}).strict();

export const publicCashierAccountEmployeeSchema = z.object({
  id: positiveMysqlIntSchema,
  fullName: z.string().min(1).max(255),
}).strict();

export const publicCashierAccountSchema = z.object({
  id: positiveMysqlIntSchema,
  username: cashierUsernameSchema,
  role: branchAccountRoleSchema,
  branchId: positiveMysqlIntSchema,
  branchName: z.string().min(1).max(255),
  active: z.boolean(),
}).strict();

export const accountSessionActorSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('admin') }).strict(),
  z.object({
    type: z.literal('cashier'),
    accountId: positiveMysqlIntSchema,
  }).strict(),
  z.object({
    type: z.literal('reception'),
    accountId: positiveMysqlIntSchema,
  }).strict(),
]);

export const accountSessionDataSchema = z.object({
  actor: accountSessionActorSchema,
}).strict();

export const authSessionDataSchema = z.object({
  actor: z.discriminatedUnion('type', [
    ...accountSessionActorSchema.options,
    z.object({ type: z.literal('employee') }).strict(),
  ]),
}).strict();

export const employeeLoginSchema = z.object({
  employeeCode: positiveMysqlIntSchema,
  pin: z.string().regex(/^\d{4}$/),
  personalPhone: employeeLoginPhoneSchema,
  installationMarker: z.string().min(16).max(4096),
}).strict();

export type AdminLoginInput = z.infer<typeof adminLoginSchema>;
export type CashierLoginInput = z.infer<typeof cashierLoginSchema>;
export type UpsertBranchCashierInput = z.infer<typeof upsertBranchCashierSchema>;
export type ListCashierAccountsInput = z.infer<typeof listCashierAccountsSchema>;
export type CashierAccountStatusInput = z.infer<typeof cashierAccountStatusSchema>;
export type ResetCashierPasswordInput = z.infer<typeof resetCashierPasswordSchema>;
export type PublicCashierAccount = z.infer<typeof publicCashierAccountSchema>;
export type AccountSessionActor = z.infer<typeof accountSessionActorSchema>;
export type AccountSessionData = z.infer<typeof accountSessionDataSchema>;
export type AuthSessionData = z.infer<typeof authSessionDataSchema>;
export type EmployeeLoginInput = z.infer<typeof employeeLoginSchema>;
