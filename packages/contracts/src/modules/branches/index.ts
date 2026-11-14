import { z } from 'zod';
import {
  coercedMysqlIntSchema,
  paginationPageSchema,
  paginationPageSizeSchema,
} from '../../common/index.ts';

const gpsReading = {
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  gpsAccuracyMeters: z.number().finite().nonnegative(),
};

// MySQL VARCHAR limits count characters (code points), not UTF-16 units.
const codePoints = (value: string) => [...value].length;

// The service persists name.trim().toLowerCase() into a varchar(255) column;
// lowercasing can lengthen some Unicode strings, so the limit applies to the
// normalized form as well.
const branchName = z.string().trim().min(1)
  .refine((value) => codePoints(value) <= 255 && codePoints(value.toLowerCase()) <= 255, {
    message: 'اسم الفرع طويل جدًا',
  });

const branchLocation = z.string().trim().min(1)
  .refine((value) => codePoints(value) <= 1000, { message: 'الموقع طويل جدًا' });

export const createBranchSchema = z.object({
  name: branchName,
  location: branchLocation,
  ...gpsReading,
  attendanceRadiusMeters: z.number().finite().positive(),
}).strict();

export const updateBranchSchema = z.object({
  name: branchName.optional(),
  location: branchLocation.optional(),
  latitude: gpsReading.latitude.optional(),
  longitude: gpsReading.longitude.optional(),
  gpsAccuracyMeters: gpsReading.gpsAccuracyMeters.optional(),
  attendanceRadiusMeters: z.number().finite().positive().optional(),
}).strict().superRefine((value, context) => {
  const supplied = [value.latitude, value.longitude, value.gpsAccuracyMeters].filter((item) => item !== undefined).length;
  if (supplied !== 0 && supplied !== 3) {
    context.addIssue({ code: 'custom', message: 'يجب إرسال قراءة GPS كاملة', path: ['latitude'] });
  }
  if (Object.keys(value).length === 0) {
    context.addIssue({ code: 'custom', message: 'يجب إرسال حقل واحد على الأقل' });
  }
});

// Upper bound matches the signed MySQL INT primary-key column.
export const branchIdParamsSchema = z.object({ id: coercedMysqlIntSchema });

export const listBranchesQuerySchema = z.object({
  search: z.string().trim().min(1).max(255).optional(),
  /** Column to sort by; the default is creation order. */
  orderBy: z.enum(['name', 'location', 'radius', 'employees']).optional(),
  /** `used`: something already points at the branch, so it can no longer be deleted. */
  usage: z.enum(['used', 'unused']).optional(),
  /** Attendance radius band: up to 50 m, 51–100 m, over 100 m. */
  radius: z.enum(['small', 'medium', 'large']).optional(),
  /** Whether the branch has active employees. */
  staff: z.enum(['with', 'without']).optional(),
  orderDir: z.enum(['asc', 'desc']).optional(),
  page: paginationPageSchema.default(1),
  pageSize: paginationPageSizeSchema.default(20),
});

export type CreateBranchInput = z.infer<typeof createBranchSchema>;
export type UpdateBranchInput = z.infer<typeof updateBranchSchema>;
export type ListBranchesQuery = z.infer<typeof listBranchesQuerySchema>;
