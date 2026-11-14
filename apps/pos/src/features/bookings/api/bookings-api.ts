import type {
  BookingDto,
  CancelBookingServicesInput,
  CreateBookingInput,
  ListBookingsPageQuery,
  ListBookingsQuery,
  RecordBookingPaymentInput,
  RescheduleBookingInput,
  UpdateBookingStatusInput,
  UpdateBookingServicePreferenceInput,
  UpdateBookingInput,
} from '@capella/contracts';

import { api } from '@/lib/api/client';

const query = (input: Record<string, string | number | undefined>) => {
  const params = new URLSearchParams();
  Object.entries(input).forEach(([key, value]) => {
    if (value !== undefined) params.set(key, String(value));
  });
  const value = params.toString();
  return value ? `?${value}` : '';
};

/** Every booking of the branch across days, a page at a time (search, dates, status, employee). */
export const listBookingsPage = (input: Partial<ListBookingsPageQuery>) => (
  api.getPage<BookingDto>(`/erp/bookings/list${query(input as Record<string, string | number | undefined>)}`)
);
export const listBookings = (input: ListBookingsQuery) => (
  api.get<BookingDto[]>(`/erp/bookings${query(input)}`)
);
export const hasBookingsEver = (branchId?: number) => (
  api.get<boolean>(`/erp/bookings/exists${query({ branchId })}`)
);
export const getBooking = (id: number, branchId?: number) => (
  api.get<BookingDto>(`/erp/bookings/${id}${query({ branchId })}`)
);
export const createBooking = (input: CreateBookingInput) => (
  api.post<BookingDto>('/erp/bookings', input)
);
export const updateBooking = (id: number, input: UpdateBookingInput) => api.patch<BookingDto>(`/erp/bookings/${id}`, input);
export const quoteBookingCancellation = (id: number, input: { branchId?: number; serviceIds?: number[] }) => api.post<{ amount: string; serviceIds: number[] }>(`/erp/bookings/${id}/cancellation-quote`, input);
export const updateBookingStatus = (
  id: number,
  input: UpdateBookingStatusInput,
) => api.patch<BookingDto>(`/erp/bookings/${id}/status`, input);
export const deleteBooking = (id: number, branchId?: number) => (
  api.delete<BookingDto>(`/erp/bookings/${id}${query({ branchId })}`)
);
export const listBookingEmployeeOptions = (branchId?: number) => (
  api.get<Array<{ id: number; name: string }>>(`/erp/bookings/employee-options${query({ branchId })}`)
);
export const updateBookingServicePreference = (
  bookingId: number,
  serviceId: number,
  input: UpdateBookingServicePreferenceInput,
) => api.patch<BookingDto>(
  `/erp/bookings/${bookingId}/services/${serviceId}/preference`, input,
);

export const recordBookingPayment = (id: number, input: RecordBookingPaymentInput) => (
  api.post<BookingDto>(`/erp/bookings/${id}/payments`, input)
);
export const cancelBookingServices = (id: number, input: CancelBookingServicesInput) => (
  api.post<BookingDto>(`/erp/bookings/${id}/services/cancel`, input)
);
export const rescheduleBooking = (id: number, input: RescheduleBookingInput) => (
  api.patch<BookingDto>(`/erp/bookings/${id}/schedule`, input)
);

export type { BookingDto };
