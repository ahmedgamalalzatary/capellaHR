import type { PrintableReport } from '@/features/erp-reports';

import type { BookingDto } from './api/bookings-api';
import { bookingStatusLabel } from './booking-labels';

const when = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
});
const unique = (values: Array<string | null | undefined>) => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
];

/** Bookings as a printable sheet: one row per booking, in the order given. */
export const bookingsPrintSheet = (
  title: string,
  subtitle: string,
  bookings: readonly BookingDto[],
): PrintableReport => ({
  title,
  subtitle,
  columns: [
    { key: 'id', label: 'رقم الحجز' },
    { key: 'scheduledAt', label: 'الموعد' },
    { key: 'client', label: 'العميل' },
    { key: 'phone', label: 'الهاتف' },
    { key: 'services', label: 'الخدمات' },
    { key: 'employees', label: 'الموظف المفضل' },
    { key: 'paid', label: 'المقدم المدفوع' },
    { key: 'held', label: 'المتبقي من المقدم' },
    { key: 'invoices', label: 'الفواتير' },
    { key: 'status', label: 'الحالة' },
  ],
  rows: bookings.map((booking) => ({
    id: booking.id,
    scheduledAt: when.format(new Date(booking.scheduledAt)),
    client: booking.client.fullName ?? 'عميل',
    phone: booking.client.phone,
    services: booking.services.map((service) => service.serviceName).join('، '),
    employees: unique(booking.services.map((service) => service.preferredEmployee?.name)).join('، ') || null,
    paid: booking.money.paid,
    held: booking.money.held,
    invoices: unique(booking.services.map((service) => service.invoiceNumber)).join('، ') || null,
    status: bookingStatusLabel[booking.status],
  })),
  summary: [
    { label: 'عدد الحجوزات', value: bookings.length },
    {
      label: 'إجمالي المقدم المدفوع',
      value: (bookings.reduce((sum, booking) => sum + Math.round(Number(booking.money.paid) * 100), 0) / 100).toFixed(2),
    },
  ],
});
