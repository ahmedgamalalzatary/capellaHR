import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  listPage: vi.fn(),
  updateStatus: vi.fn(),
  push: vi.fn(),
  listBranches: vi.fn(),
  currentSession: vi.fn(),
  recordPayment: vi.fn(),
  cancelServices: vi.fn(),
  reschedule: vi.fn(),
  quoteCancel: vi.fn(),
  session: { data: { actor: { type: 'cashier', accountId: 3, branchId: 2 } }, isPending: false, isError: false, refetch: vi.fn() } as any,
}));

vi.mock('../src/features/auth', () => ({
  useSession: () => mocks.session,
  useCanEdit: () => mocks.session.data?.actor.type !== 'reception',
}));
vi.mock('../src/features/cashier-sessions', () => ({
  listCashierSessionBranches: mocks.listBranches,
  getCurrentCashierSession: mocks.currentSession,
  cashierSessionQueryKeys: {
    all: ['cashier-sessions'],
    current: (branchId?: number) => ['cashier-sessions', 'current', branchId ?? 'cashier'],
  },
}));
vi.mock('../src/features/bookings/api/bookings-api', () => ({
  listBookings: mocks.list,
  listBookingsPage: mocks.listPage,
  updateBookingStatus: mocks.updateStatus,
  createBooking: vi.fn(),
  listBookingEmployeeOptions: vi.fn().mockResolvedValue([]),
  updateBookingServicePreference: vi.fn(),
  recordBookingPayment: mocks.recordPayment,
  cancelBookingServices: mocks.cancelServices,
  rescheduleBooking: mocks.reschedule,
  quoteBookingCancellation: mocks.quoteCancel,
}));
vi.mock('next/navigation', async () => ({
  ...(await import('./support/navigation')).navigation,
  useRouter: () => ({ push: mocks.push }),
}));

import { BookingsView } from '../src/features/bookings/components/bookings-view';

const booking = {
  id: 9,
  branchId: 2,
  client: { id: 11, fullName: 'منى أحمد', phone: '01000000000' },
  scheduledAt: '2026-08-25T07:30:00.000Z',
  status: 'booked',
  note: null,
  money: {
    paid: '0.00', refunded: '0.00', applied: '0.00', held: '0.00',
    pendingValue: '200.00', maxPayable: '200.00', excess: '0.00',
  },
  services: [{
    serviceId: 3,
    serviceName: 'صبغة شعر',
    servicePrice: '200.00',
    preferredEmployee: { id: 7, name: 'سارة' },
    status: 'pending',
    invoiceId: null,
    invoiceNumber: null,
    queueStatus: null,
  }],
  createdAt: '2026-08-24T08:00:00.000Z',
  updatedAt: '2026-08-24T08:00:00.000Z',
};

const renderView = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <BookingsView initialDate="2026-08-25" />
  </QueryClientProvider>,
);

describe('appointment book', () => {
  it('offers cancellation for past invoiced but unfinished services while hiding edit and delete', async () => {
    mocks.list.mockResolvedValue([{ ...booking, status: 'converted', services: [{ ...booking.services[0], status: 'sold', invoiceId: 44, invoiceNumber: '000044', queueStatus: 'pending' }] }]);
    renderView();
    expect(await screen.findByRole('button', { name: 'إلغاء' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'تعديل الحجز' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'حذف' })).toBeNull();
  });

  it('offers an editor only before the appointment time', async () => {
    mocks.list.mockResolvedValue([{ ...booking, scheduledAt: '2099-11-25T08:30:00Z' }]);
    renderView();
    expect(await screen.findByRole('button', { name: 'تعديل الحجز' })).toBeDefined();
  });
  afterEach(cleanup);
  beforeEach(() => {
    // The diary day lives in the address, so a leftover day from another test would
    // silently replace the initial date here.
    window.history.replaceState({}, '', '/bookings');
    sessionStorage.clear();
    mocks.list.mockReset().mockResolvedValue([booking]);
    mocks.listPage.mockReset().mockResolvedValue({ items: [booking], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.updateStatus.mockReset().mockResolvedValue({ ...booking, status: 'arrived' });
    mocks.listBranches.mockReset().mockResolvedValue({
      items: [{ id: 2, name: 'الفرع الرئيسي' }],
      meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
    });
    mocks.push.mockReset();
    mocks.currentSession.mockReset().mockResolvedValue({ id: 5 });
    mocks.recordPayment.mockReset().mockResolvedValue(booking);
    mocks.cancelServices.mockReset().mockResolvedValue(booking);
    mocks.reschedule.mockReset().mockResolvedValue(booking);
    mocks.quoteCancel.mockReset().mockImplementation(async (_id: number, input: { serviceIds?: number[] }) => ({ amount: '0.00', serviceIds: input.serviceIds ?? [3] }));
    mocks.session = { data: { actor: { type: 'cashier', accountId: 3, branchId: 2 } }, isPending: false, isError: false, refetch: vi.fn() };
  });

  it('lets reception read the day without any way to change a booking', async () => {
    mocks.session = { data: { actor: { type: 'reception', accountId: 4 } }, isPending: false, isError: false, refetch: vi.fn() };
    mocks.list.mockResolvedValue([
      { ...booking, scheduledAt: '2099-11-25T08:30:00Z' },
      { ...booking, id: 10, status: 'arrived', scheduledAt: '2099-11-25T09:30:00Z' },
    ]);
    renderView();

    expect((await screen.findAllByText('منى أحمد')).length).toBe(2);
    expect(screen.getAllByText(/سارة/).length).toBeGreaterThan(0);
    expect(screen.getAllByRole('list', { name: 'أموال الحجز' }).length).toBe(2);
    for (const name of [
      'حجز جديد', 'وصل العميل', 'لم يحضر', 'إرجاع إلى محجوز', 'دفع مقدم', 'تغيير الموعد',
      'تعديل الحجز', 'إلغاء', 'حذف', 'إلغاء خدمة صبغة شعر',
    ]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('link', { name: 'بدء البيع' })).toBeNull();
    expect(screen.queryByRole('combobox', { name: /الموظف المفضل/ })).toBeNull();
    // Day navigation is reading, so it stays.
    expect(screen.getByRole('button', { name: 'اليوم التالي' })).toBeDefined();
  });

  it('prints the day on screen, every booking with its services', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    mocks.list.mockResolvedValue([
      booking,
      { ...booking, id: 10, client: { id: 12, fullName: 'هدى سمير', phone: '01100000000' }, scheduledAt: '2026-08-25T09:30:00.000Z' },
    ]);
    renderView();
    await screen.findByText('هدى سمير');

    fireEvent.click(screen.getByRole('button', { name: 'طباعة' }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    const sheet = document.getElementById('print-root')!;
    expect(within(sheet).getByRole('heading', { name: /دفتر المواعيد/ })).toBeDefined();
    expect(within(sheet).getByText('منى أحمد')).toBeDefined();
    expect(within(sheet).getByText('هدى سمير')).toBeDefined();
    expect(within(sheet).getAllByText('صبغة شعر').length).toBe(2);

    // The screen comes back once the print dialog closes.
    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(document.getElementById('print-root')).toBeNull());
    print.mockRestore();
  });

  it('prints every booking the all-bookings filters match, not only the page on screen', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => {});
    mocks.listPage.mockImplementation(async ({ page }: { page: number }) => ({
      items: [page === 1 ? booking : { ...booking, id: 12, client: { id: 13, fullName: 'ريم علي', phone: null } }],
      meta: { page, pageSize: 20, total: 2, totalPages: 2 },
    }));
    renderView();
    fireEvent.click(await screen.findByRole('tab', { name: 'كل الحجوزات' }));
    fireEvent.click(await screen.findByRole('button', { name: 'لم يحضر' }));
    await waitFor(() => expect(mocks.listPage).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'no_show' })));

    mocks.listPage.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'طباعة' }));
    await waitFor(() => expect(print).toHaveBeenCalled());
    expect(mocks.listPage).toHaveBeenCalledWith(expect.objectContaining({ status: 'no_show', page: 1, pageSize: 100 }));
    expect(mocks.listPage).toHaveBeenCalledWith(expect.objectContaining({ status: 'no_show', page: 2, pageSize: 100 }));
    const sheet = document.getElementById('print-root')!;
    expect(within(sheet).getByRole('heading', { name: /كل الحجوزات/ })).toBeDefined();
    expect(within(sheet).getByText('منى أحمد')).toBeDefined();
    expect(within(sheet).getByText('ريم علي')).toBeDefined();
    fireEvent(window, new Event('afterprint'));
    print.mockRestore();
  });

  it('shows one day in time order with services and preferred employee', async () => {
    renderView();
    expect(await screen.findByText('منى أحمد')).toBeDefined();
    expect(screen.getAllByText('صبغة شعر').length).toBeGreaterThan(0);
    expect(screen.getByText(/سارة/)).toBeDefined();
    expect(mocks.list).toHaveBeenCalledWith({ date: '2026-08-25' });
  });

  it('clears the last error once the next action succeeds', async () => {
    mocks.updateStatus.mockRejectedValueOnce(new Error('network'));
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'وصل العميل' }));
    expect(await screen.findByText('تعذر تحديث الحجز.')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'وصل العميل' }));
    await waitFor(() => expect(mocks.updateStatus).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.queryByText('تعذر تحديث الحجز.')).toBeNull());
  });

  it('marks arrival in place and offers an explicit start-sale action', async () => {
    mocks.updateStatus.mockImplementation(async () => {
      mocks.list.mockResolvedValue([{ ...booking, status: 'arrived' }]);
      return { ...booking, status: 'arrived' };
    });
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'وصل العميل' }));
    await waitFor(() => expect(mocks.updateStatus).toHaveBeenCalledWith(9, { status: 'arrived' }));
    expect(mocks.push).not.toHaveBeenCalled();
    expect(await screen.findByRole('link', { name: 'بدء البيع' })).toHaveProperty(
      'href',
      expect.stringContaining('/sales?bookingId=9'),
    );
  });

  it('asks before cancelling an appointment', async () => {
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء' }));
    expect(mocks.updateStatus).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد الإلغاء' }));
    await waitFor(() => expect(mocks.updateStatus).toHaveBeenCalledWith(9, { status: 'cancelled' }));
  });

  it('jumps the diary to today', async () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'اليوم التالي' }));
    fireEvent.click(await screen.findByRole('button', { name: /^اليوم$/ }));
    const cairoToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith({ date: cairoToday }));
  });

  it('moves between diary days', async () => {
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'اليوم التالي' }));
    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith({ date: '2026-08-26' }));
  });

  it('jumps to a picked calendar day', async () => {
    renderView();
    const picker = await screen.findByLabelText('اختر اليوم');
    expect(picker).toHaveProperty('value', '2026-08-25');

    fireEvent.change(picker, { target: { value: '2026-09-02' } });

    await waitFor(() => expect(mocks.list).toHaveBeenCalledWith({ date: '2026-09-02' }));
  });

  it('asks an Admin for a branch in the top bar instead of inside the diary', async () => {
    mocks.session = { data: { actor: { type: 'admin', accountId: 1 } }, isPending: false, isError: false, refetch: vi.fn() };
    renderView();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(screen.queryByLabelText('الفرع')).toBeNull();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('lists the branch diary once the Admin picked a branch in the top bar', async () => {
    mocks.session = { data: { actor: { type: 'admin', accountId: 1 } }, isPending: false, isError: false, refetch: vi.fn() };
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    renderView();

    expect((await screen.findAllByText('منى أحمد')).length).toBeGreaterThan(0);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-08-25', branchId: 2 }));
  });

  it('shows a retry when session verification fails', () => {
    const refetch = vi.fn();
    mocks.session = { data: undefined, isPending: false, isError: true, refetch };
    renderView();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(refetch).toHaveBeenCalledOnce();
  });

  const paidBooking = {
    ...booking,
    status: 'arrived',
    money: {
      paid: '300.00', refunded: '0.00', applied: '0.00', held: '300.00',
      pendingValue: '350.00', maxPayable: '50.00', excess: '0.00',
    },
    services: [
      { ...booking.services[0]!, serviceId: 3, servicePrice: '200.00' },
      { ...booking.services[0]!, serviceId: 4, serviceName: 'قص شعر', servicePrice: '150.00', preferredEmployee: null },
    ],
  };

  it('shows each service state and the booking money', async () => {
    mocks.list.mockResolvedValue([{
      ...paidBooking,
      money: { ...paidBooking.money, applied: '200.00', refunded: '40.00', held: '60.00', pendingValue: '0.00' },
      services: [
        { ...paidBooking.services[0]!, status: 'sold', invoiceId: 40, invoiceNumber: 'INV-40', queueStatus: 'in_progress' },
        { ...paidBooking.services[1]!, status: 'cancelled' },
      ],
    }]);
    renderView();
    expect(await screen.findByText('قيد التنفيذ')).toBeDefined();
    expect(screen.getByText('ملغاة')).toBeDefined();
    expect(screen.getByText(/INV-40/)).toBeDefined();
    const strip = screen.getByRole('list', { name: 'أموال الحجز' });
    const tiles = within(strip).getAllByRole('listitem');
    expect(tiles).toHaveLength(4);
    for (const [label, amount] of [
      ['إجمالي المقدم المدفوع', '300.00'],
      ['المستخدم في الفواتير', '200.00'],
      ['المُعاد من المقدم', '40.00'],
      ['المتبقي من المقدم', '60.00'],
    ] as const) {
      const tile = tiles.find((item) => within(item).queryByText(label));
      expect(tile, label).toBeDefined();
      expect(within(tile!).getByText(amount)).toBeDefined();
    }
  });

  it('takes an up-front payment into the open shift, never above the limit', async () => {
    mocks.list.mockResolvedValue([paidBooking]);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'دفع مقدم' }));
    const amount = screen.getByLabelText('مبلغ الدفع المقدم');
    fireEvent.change(amount, { target: { value: '60' } });
    expect(screen.getByRole('button', { name: 'تسجيل الدفع' })).toHaveProperty('disabled', true);
    fireEvent.change(amount, { target: { value: '50' } });
    fireEvent.change(screen.getByLabelText('طريقة الدفع المقدم'), { target: { value: 'visa' } });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل الدفع' }));
    await waitFor(() => expect(mocks.recordPayment).toHaveBeenCalledWith(9, {
      cashierSessionId: 5, method: 'visa', amount: '50.00',
      operationReference: expect.stringMatching(/^[0-9a-f-]{36}$/),
    }));
  });

  it('cannot take an up-front payment without an open shift', async () => {
    mocks.list.mockResolvedValue([paidBooking]);
    mocks.currentSession.mockResolvedValue(null);
    renderView();
    expect(await screen.findByRole('button', { name: 'دفع مقدم' })).toHaveProperty('disabled', true);
  });

  it('tells the cashier when the open shift could not be loaded and lets them retry', async () => {
    mocks.list.mockResolvedValue([paidBooking]);
    mocks.currentSession.mockRejectedValueOnce(new Error('network'));
    renderView();
    expect(await screen.findByText('تعذر التحقق من الوردية المفتوحة.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل الوردية' }));
    await waitFor(() => expect(mocks.currentSession).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByRole('button', { name: 'دفع مقدم' })).toHaveProperty('disabled', false));
  });

  it('hands the held money back from the drawer when the booking is cancelled', async () => {
    mocks.quoteCancel.mockResolvedValue({ amount: '300.00', serviceIds: [3, 4] });
    mocks.list.mockResolvedValue([paidBooking]);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء' }));
    expect(await screen.findByText(/سيتم رد 300.00 ج.م للعميل من الدرج/)).toBeDefined();
    fireEvent.change(screen.getByLabelText('رد نقدي'), { target: { value: '200' } });
    expect(screen.getByRole('button', { name: 'نعم، أعدت المال — تأكيد الإلغاء' })).toHaveProperty('disabled', true);
    fireEvent.change(screen.getByLabelText('رد فيزا'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'نعم، أعدت المال — تأكيد الإلغاء' }));
    await waitFor(() => expect(mocks.updateStatus).toHaveBeenCalledWith(9, {
      status: 'cancelled',
      refund: {
        cashierSessionId: 5,
        payments: [{ method: 'cash', amount: '200.00' }, { method: 'visa', amount: '100.00' }],
        operationReference: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    }));
  });

  it('cancels one waiting service and returns only what the rest no longer covers', async () => {
    mocks.quoteCancel.mockResolvedValue({ amount: '150.00', serviceIds: [3] });
    mocks.list.mockResolvedValue([paidBooking]);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء خدمة صبغة شعر' }));
    expect(await screen.findByText(/سيتم رد 150.00 ج.م للعميل من الدرج/)).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'نعم، أعدت المال — تأكيد إلغاء الخدمة' }));
    await waitFor(() => expect(mocks.cancelServices).toHaveBeenCalledWith(9, {
      serviceIds: [3],
      refund: {
        cashierSessionId: 5,
        payments: [{ method: 'cash', amount: '150.00' }],
        operationReference: expect.stringMatching(/^[0-9a-f-]{36}$/),
      },
    }));
  });

  it('cancels a waiting service with nothing to return after a plain confirmation', async () => {
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء خدمة صبغة شعر' }));
    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد إلغاء الخدمة' }));
    await waitFor(() => expect(mocks.cancelServices).toHaveBeenCalledWith(9, { serviceIds: [3] }));
  });

  it('moves the appointment to a new date and time', async () => {
    mocks.list.mockResolvedValue([{ ...booking, scheduledAt: '2099-08-25T07:30:00.000Z' }]);
    renderView();
    fireEvent.click(await screen.findByRole('button', { name: 'تغيير الموعد' }));
    fireEvent.change(screen.getByLabelText('الموعد الجديد'), { target: { value: '2026-08-30T14:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموعد' }));
    await waitFor(() => expect(mocks.reschedule).toHaveBeenCalledWith(9, {
      scheduledAt: '2026-08-30T11:00:00.000Z',
    }));
  });
});
