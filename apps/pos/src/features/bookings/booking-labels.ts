import type { BookingStatus } from '@capella/contracts';

export const bookingStatusLabel: Record<BookingStatus, string> = {
  booked: 'محجوز',
  arrived: 'وصل',
  converted: 'تم البيع',
  cancelled: 'ملغي',
  no_show: 'لم يحضر',
};

export const bookingStatusTone = {
  booked: 'warning',
  arrived: 'success',
  converted: 'success',
  cancelled: 'danger',
  no_show: 'danger',
} as const satisfies Record<BookingStatus, 'warning' | 'success' | 'danger'>;

export const BOOKING_STATUSES = Object.keys(bookingStatusLabel) as BookingStatus[];

/**
 * Everything the bookings page keeps in the address (decision D5): which view, the
 * diary day, and the all-bookings search, filters, sort and page.
 */
export const BOOKINGS_PAGE_DEFAULTS: Readonly<Record<
  'view' | 'day' | 'q' | 'status' | 'from' | 'to' | 'employee' | 'dir',
  string
>> = {
  view: 'day',
  day: '',
  q: '',
  status: '',
  from: '',
  to: '',
  employee: '',
  /** Empty is the default order: newest first. */
  dir: '',
};

export type BookingsPageKey = keyof typeof BOOKINGS_PAGE_DEFAULTS;

const cairoDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** The Cairo calendar day (`YYYY-MM-DD`) a booking falls on. */
export const bookingDay = (scheduledAt: string) => cairoDay.format(new Date(scheduledAt));
