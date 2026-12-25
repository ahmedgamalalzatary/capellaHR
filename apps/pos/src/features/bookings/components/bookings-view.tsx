'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, Printer, Trash2, Wallet, X } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';

import {
  Badge,
  Button,
  buttonVariants,
  cairoToday,
  Card,
  CardContent,
  cn,
  ConfirmDialog,
  EmptyState,
  Input,
  PageHeader,
  SearchInput,
  Select,
  useListState,
  useTickingNow,
} from '@capella/ui';

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { LoadingState } from '@/components/feedback/loading-state';
import { Notice } from '@/components/feedback/notice';
import type { BookingRefundInput, PaymentMethod } from '@capella/contracts';

import { useCanEdit, useSession } from '@/features/auth';
import { PrintSheet, type PrintableReport } from '@/features/erp-reports';
import { cashierSessionQueryKeys, getCurrentCashierSession } from '@/features/cashier-sessions';
import { ApiError } from '@/lib/api/client';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  cancelBookingServices,
  deleteBooking,
  listBookingEmployeeOptions,
  listBookings,
  listBookingsPage,
  recordBookingPayment,
  quoteBookingCancellation,
  rescheduleBooking,
  updateBookingServicePreference,
  updateBookingStatus,
  type BookingDto,
} from '../api/bookings-api';
import { bookingsPrintSheet } from '../booking-print';
import { bookingDiscountLabel, canCancelBookingService, excessAfterCancelling } from '../booking-money';
import { isOverdueBooked, orderBookingsForDiary } from '../order-bookings';
import { BOOKINGS_PAGE_DEFAULTS, bookingDay, bookingStatusLabel, bookingStatusTone } from '../booking-labels';
import { bookingQueryKeys } from '../query-keys';
import { BookingForm } from './booking-form';
import { BookingsListPanel, bookingsListFilters } from './bookings-list-panel';
import { BookingPaymentDialog, BookingRefundConfirm, RescheduleDialog } from './booking-money-dialogs';

const moveDate = (date: string, days: number) => {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number];
  const moved = new Date(Date.UTC(year, month - 1, day + days));
  return moved.toISOString().slice(0, 10);
};
const time = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit',
}).format(new Date(value));
const clientName = (booking: BookingDto) => (
  booking.client.fullName ?? booking.client.phone ?? 'عميل'
);

type BookingService = BookingDto['services'][number];
const serviceStateLabel = (service: BookingService) => {
  if (service.status === 'cancelled') return 'ملغاة';
  if (service.status === 'pending') return 'لم تبدأ';
  return ({
    pending: 'لم تبدأ', in_progress: 'قيد التنفيذ', completed: 'تمت', overdue: 'متأخرة', canceled: 'ملغاة',
  } as const)[service.queueStatus ?? 'pending'];
};
const isOpenBooking = (booking: BookingDto) => booking.status === 'booked' || booking.status === 'arrived';

type Cancelling =
  | { bookingId: number; kind: 'cancelled' | 'no_show' }
  | { bookingId: number; kind: 'service'; serviceId: number };

const dayHeading = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
}).format(new Date(`${value}T00:00:00Z`));

export function BookingsView({ initialDate }: { initialDate: string }) {
  const cache = useQueryClient();
  const session = useSession();
  const actor = session.data?.actor;
  // Cashier and Reception both work in their own branch; Reception only reads.
  const ownBranch = actor?.type === 'cashier' || actor?.type === 'reception';
  const canEdit = useCanEdit();
  const list = useListState(BOOKINGS_PAGE_DEFAULTS);
  const view = list.values.view === 'all' ? 'all' : 'day';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(list.values.day) ? list.values.day : initialDate;
  // The diary day lives in the address, so refresh and Back return to the same day.
  const setDate = (next: string) => list.set({ day: next === initialDate ? '' : next });
  const [highlightId, setHighlightId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<BookingDto | null>(null);
  const { branchId, ready: branchReady } = usePageBranch();
  const [error, setError] = useState<string>();
  const [confirming, setConfirming] = useState<Cancelling | null>(null);
  const [paying, setPaying] = useState<number | null>(null);
  const [moving, setMoving] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<BookingDto | null>(null);
  const [sheet, setSheet] = useState<PrintableReport>();
  const closeSheet = useCallback(() => setSheet(undefined), []);

  const diary = useQuery({
    queryKey: bookingQueryKeys.day(date, branchId),
    queryFn: () => listBookings({ date, ...(branchId === undefined ? {} : { branchId }) }),
    enabled: view === 'day' && (ownBranch || branchId !== undefined),
  });
  const employees = useQuery({
    queryKey: ['erp-bookings', 'employee-options', branchId ?? 'own'],
    queryFn: () => listBookingEmployeeOptions(branchId),
    // Also the options of the all-bookings employee filter.
    enabled: (canEdit || view === 'all') && (ownBranch || branchId !== undefined),
  });
  // Money moves through the open shift's drawer; without one, paying and
  // refunding are unavailable.
  const shift = useQuery({
    queryKey: cashierSessionQueryKeys.current(branchId),
    queryFn: () => getCurrentCashierSession(branchId),
    enabled: canEdit && (ownBranch || branchId !== undefined),
  });
  const cashierSessionId = shift.data?.id ?? null;
  const branchScope = branchId === undefined ? {} : { branchId };
  const failed = (fallback: string) => async (cause: unknown) => {
    const message = cause instanceof ApiError ? cause.message : fallback;
    setError(message);
    notifyError(cause, message);
    // The server answers from fresh money; reload so the next try shows it.
    await cache.invalidateQueries({ queryKey: bookingQueryKeys.all });
  };
  const status = useMutation({
    mutationFn: ({ id, next, refund }: {
      id: number;
      next: 'arrived' | 'booked' | 'cancelled' | 'no_show';
      refund?: BookingRefundInput | undefined;
    }) => (
      updateBookingStatus(id, { status: next, ...branchScope, ...(refund ? { refund } : {}) })
    ),
    onSuccess: async (_, { refund }) => {
      if (refund) await invalidateErpCaches(cache, 'booking-money');
      else await cache.invalidateQueries({ queryKey: bookingQueryKeys.all });
      setError(undefined);
      notifySuccess('تم تحديث حالة الحجز.');
    },
    onError: failed('تعذر تحديث الحجز.'),
  });
  const cancelService = useMutation({
    mutationFn: ({ id, serviceId, refund }: {
      id: number; serviceId: number; refund?: BookingRefundInput | undefined;
    }) => cancelBookingServices(id, {
      ...branchScope, serviceIds: [serviceId], ...(refund ? { refund } : {}),
    }),
    onSuccess: async () => {
      await invalidateErpCaches(cache, 'booking-money');
      setError(undefined);
      notifySuccess('تم إلغاء الخدمة.');
    },
    onError: failed('تعذر إلغاء الخدمة.'),
  });
  const payment = useMutation({
    mutationFn: ({ id, ...input }: {
      id: number; method: PaymentMethod; amount: string; operationReference: string;
    }) => recordBookingPayment(id, { ...branchScope, cashierSessionId: cashierSessionId!, ...input }),
    onSuccess: async () => {
      await invalidateErpCaches(cache, 'booking-money');
      setError(undefined);
      notifySuccess('تم تسجيل الدفع المقدم.');
    },
    onError: failed('تعذر تسجيل الدفع المقدم.'),
  });
  const reschedule = useMutation({
    mutationFn: ({ id, scheduledAt }: { id: number; scheduledAt: string }) => (
      rescheduleBooking(id, { ...branchScope, scheduledAt })
    ),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: bookingQueryKeys.all });
      setError(undefined);
      notifySuccess('تم تغيير الموعد.');
    },
    onError: failed('تعذر تغيير الموعد.'),
  });
  const preference = useMutation({
    mutationFn: ({ bookingId, serviceId, employeeId }: {
      bookingId: number; serviceId: number; employeeId: number | null;
    }) => updateBookingServicePreference(bookingId, serviceId, {
      preferredEmployeeId: employeeId,
      ...(branchId === undefined ? {} : { branchId }),
    }),
    onSuccess: async () => { await cache.invalidateQueries({ queryKey: bookingQueryKeys.all }); setError(undefined); notifySuccess('تم حفظ الموظف المفضل.'); },
    onError: (cause: unknown) => {
      const message = cause instanceof ApiError ? cause.message : 'تعذر تغيير الموظف المفضل.';
      setError(message);
      notifyError(cause, message);
    },
  });
  const removal = useMutation({
    mutationFn: (id: number) => deleteBooking(id, branchId),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: bookingQueryKeys.all });
      setError(undefined);
      notifySuccess('تم حذف الموعد.');
    },
    onError: (cause: unknown) => {
      const message = cause instanceof ApiError ? cause.message : 'تعذر حذف الموعد.';
      setError(message);
      notifyError(cause, message);
    },
  });
  // The all-bookings print holds every matching booking, not only the page on screen.
  const printAll = useMutation({
    mutationFn: async () => {
      const { params } = bookingsListFilters(list.values, branchId);
      const first = await listBookingsPage({ ...params, page: 1, pageSize: 100 });
      const items = [...first.items];
      for (let page = 2; page <= first.meta.totalPages; page += 1) {
        items.push(...(await listBookingsPage({ ...params, page, pageSize: 100 })).items);
      }
      return items;
    },
    onSuccess: (items) => {
      const { from, to } = list.values;
      const status = bookingsListFilters(list.values, branchId).status;
      setSheet(bookingsPrintSheet('كل الحجوزات', [
        from || to ? [from, to].filter(Boolean).join(' — ') : 'كل التواريخ',
        status ? bookingStatusLabel[status] : '',
        list.values.q.trim() ? `بحث: ${list.values.q.trim()}` : '',
      ].filter(Boolean).join(' • '), items));
    },
    onError: (cause: unknown) => notifyError(cause, 'تعذر تجهيز الطباعة.'),
  });
  const printDay = () => setSheet(bookingsPrintSheet(
    `دفتر المواعيد — ${dayHeading(date)}`, `${orderedBookings.length} حجز`, orderedBookings,
  ));
  // A booking opened from the all-bookings list is brought into view once its day has loaded.
  useEffect(() => {
    if (highlightId === null || view !== 'day' || !diary.data) return;
    document.getElementById(`booking-${highlightId}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlightId, view, diary.data]);
  const now = useTickingNow();
  const overdueCount = diary.data?.filter((booking) => isOverdueBooked(booking, now)).length ?? 0;
  const orderedBookings = diary.data ? orderBookingsForDiary(diary.data, now) : [];
  // Dialogs read the booking from the latest diary data, so a refetch after a
  // refused refund shows the server's current amount.
  const confirmingBooking = confirming ? diary.data?.find(({ id }) => id === confirming.bookingId) : undefined;
  const payingBooking = paying === null ? undefined : diary.data?.find(({ id }) => id === paying);
  const cancellationQuote = useQuery({
    queryKey: [...bookingQueryKeys.all, 'cancellation-quote', branchId, confirming?.bookingId, confirming?.kind, confirming?.kind === 'service' ? confirming.serviceId : null],
    queryFn: () => quoteBookingCancellation(confirming!.bookingId, { ...branchScope, ...(confirming?.kind === 'service' ? { serviceIds: [confirming.serviceId] } : {}) }),
    enabled: confirming !== null && confirming.kind !== 'no_show',
    retry: false,
    staleTime: 0,
  });

  if (session.isPending) return <LoadingState label="جارٍ تحميل دفتر المواعيد…" />;
  if (session.isError) return <EmptyState title="تعذر التحقق من الجلسة" action={<Button onClick={() => void session.refetch()}>إعادة المحاولة</Button>} />;
  return <section className="space-y-5">
    <PageHeader
      title="دفتر المواعيد"
      description="مواعيد الفرع يومًا بيوم، وكل الحجوزات للبحث عن أي موعد."
      {...(canEdit ? { actions: <Button disabled={actor?.type === 'admin' && branchId === undefined} onClick={() => setCreating(true)}><CalendarPlus className="size-4" />حجز جديد</Button> } : {})}
    />
    <div className="flex flex-wrap items-center justify-between gap-3">
    <div role="tablist" aria-label="عرض الحجوزات" className="inline-flex gap-1 rounded-control border border-line bg-paper p-1">
      {([['day', 'دفتر اليوم'], ['all', 'كل الحجوزات']] as const).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={view === key}
          onClick={() => list.set({ view: key })}
          className={cn(
            'min-h-11 rounded-control px-4 text-sm font-medium transition-colors',
            view === key ? 'bg-brand text-paper' : 'text-muted hover:bg-gold-soft hover:text-ink',
          )}
        >
          {label}
        </button>
      ))}
    </div>
    {branchReady ? (
      <Button
        variant="secondary"
        disabled={view === 'all' ? printAll.isPending : !orderedBookings.length}
        onClick={() => { if (view === 'all') printAll.mutate(); else printDay(); }}
      >
        <Printer className="size-4" aria-hidden />
        {printAll.isPending ? 'جارٍ تجهيز الطباعة…' : 'طباعة'}
      </Button>
    ) : null}
    </div>
    {sheet ? <PrintSheet report={sheet} onPrinted={closeSheet} /> : null}
    {error ? <Notice tone="danger">{error}</Notice> : null}
    {shift.isError ? (
      // Not the same as "no open shift": paying and refunding stay off until the
      // shift is known, and the cashier can ask again.
      <Notice tone="danger" role="alert">
        <p>تعذر التحقق من الوردية المفتوحة.</p>
        <Button variant="secondary" size="sm" className="mt-2" onClick={() => void shift.refetch()}>
          إعادة تحميل الوردية
        </Button>
      </Notice>
    ) : null}
    {!branchReady ? <Card><BranchRequired what="المواعيد" /></Card> : view === 'all' ? (
      <BookingsListPanel
        list={list}
        branchId={branchId}
        ready={branchReady}
        employees={employees.data}
        onOpenInDiary={(booking) => {
          list.set({ view: 'day', day: bookingDay(booking.scheduledAt) === initialDate ? '' : bookingDay(booking.scheduledAt) });
          setHighlightId(booking.id);
        }}
      />
    ) : <>
    {/* Searching finds a booking on any day, so it opens the all-bookings view. */}
    <SearchInput
      label="بحث في كل الحجوزات"
      placeholder="ابحث عن حجز في أي يوم: اسم العميل أو هاتفه أو رقم الفاتورة"
      value=""
      onChange={(q) => { if (q) list.set({ q, view: 'all' }); }}
      className="max-w-xl"
    />
    <Card className="shadow-card"><CardContent className="flex items-center justify-between gap-3 p-4">
      <Button variant="secondary" aria-label="اليوم السابق" onClick={() => setDate(moveDate(date, -1))}>
        <ChevronRight className="size-4" />
      </Button>
      <div className="min-w-0 text-center">
        <h2 className="text-lg font-semibold">{dayHeading(date)}</h2>
        <div className="mt-1 flex items-center justify-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setDate(cairoToday())}>
            اليوم
          </Button>
          <Input
            id="booking-day"
            aria-label="اختر اليوم"
            type="date"
            value={date}
            onChange={(event) => { if (event.target.value) setDate(event.target.value); }}
            className="w-40"
          />
        </div>
      </div>
      <Button variant="secondary" aria-label="اليوم التالي" onClick={() => setDate(moveDate(date, 1))}>
        <ChevronLeft className="size-4" />
      </Button>
    </CardContent></Card>
    {diary.isPending ? <LoadingState label="جارٍ تحميل المواعيد…" />
      : diary.isError ? <EmptyState title="تعذر تحميل المواعيد" action={<Button onClick={() => void diary.refetch()}>إعادة المحاولة</Button>} />
      : diary.data?.length === 0 ? <EmptyState title="لا توجد مواعيد في هذا اليوم" />
      : <div className="grid gap-3 xl:grid-cols-2">{orderedBookings.map((booking, index) => <div key={booking.id} className="contents">
          {index === 0 && overdueCount > 0 ? <h2 className="font-semibold text-danger xl:col-span-2">لم يحضروا بعد</h2> : null}
          {index === overdueCount && overdueCount > 0 ? <h2 className="font-semibold xl:col-span-2">المواعيد الأخرى</h2> : null}
          <Card id={`booking-${booking.id}`} className={cn('scroll-mt-20 overflow-hidden shadow-card', highlightId === booking.id && 'ring-2 ring-gold-text ring-offset-2')}>
          <CardContent className="p-0">
            <div className="flex flex-col gap-4 p-4 sm:p-5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-base font-bold">{clientName(booking)}</h3>
                    <Badge variant={bookingStatusTone[booking.status]}>{bookingStatusLabel[booking.status]}</Badge>
                  </div>
                  {booking.client.phone ? <p dir="ltr" className="tabular mt-0.5 text-right text-sm text-muted">{booking.client.phone}</p> : null}
                </div>
                <div className="flex h-16 w-[76px] shrink-0 flex-col items-center justify-center rounded-control bg-brand text-paper">
                  <span className="tabular text-lg font-bold leading-none">{time(booking.scheduledAt)}</span>
                  <span className="tabular mt-1.5 text-xs opacity-70">#{booking.id}</span>
                </div>
              </div>
              <ul className="divide-y divide-line rounded-control border border-line bg-surface/50">
                {booking.services.map((service) => {
                  const options = employees.data ?? [];
                  const preferredMissing = service.preferredEmployee
                    && !options.some((employee) => employee.id === service.preferredEmployee?.id);
                  return (
                  <li key={service.serviceId} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 flex-wrap items-center gap-2">
                      <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-current opacity-40" />
                      <span className="truncate text-sm font-medium">{service.serviceName}</span>
                      {service.servicePrice !== null ? <span className="tabular shrink-0 text-sm text-muted">{service.servicePrice} ج</span> : null}
                      <Badge variant={service.status === 'cancelled' ? 'danger' : service.status === 'sold' ? 'success' : 'warning'}>
                        {serviceStateLabel(service)}
                      </Badge>
                      {service.invoiceNumber ? <span className="font-mono text-xs text-muted">{service.invoiceNumber}</span> : null}
                    </div>
                    {canEdit && isOpenBooking(booking) && new Date(booking.scheduledAt).getTime() > now && service.status === 'pending' ? (
                      <div className="flex items-center gap-2">
                        <Select className="sm:w-48" aria-label={`الموظف المفضل لخدمة ${service.serviceName}`} value={service.preferredEmployee?.id ?? ''} disabled={preference.isPending} onChange={(event) => preference.mutate({ bookingId: booking.id, serviceId: service.serviceId, employeeId: event.target.value ? Number(event.target.value) : null })}>
                          <option value="">بدون موظف مفضل</option>
                          {preferredMissing ? <option value={service.preferredEmployee?.id}>{service.preferredEmployee?.name}</option> : null}
                          {options.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                        </Select>
                        <Button variant="ghost" size="sm" aria-label={`إلغاء خدمة ${service.serviceName}`} disabled={cancelService.isPending} onClick={() => setConfirming({ bookingId: booking.id, kind: 'service', serviceId: service.serviceId })}>
                          <X className="size-4" />
                        </Button>
                      </div>
                    ) : <div className="flex items-center gap-2">
                      {service.preferredEmployee ? <span className="text-sm text-muted">مع {service.preferredEmployee.name}</span> : null}
                      {canEdit && canCancelBookingService(service) ? <Button variant="ghost" size="sm" aria-label={`إلغاء خدمة ${service.serviceName}`} disabled={cancelService.isPending} onClick={() => setConfirming({ bookingId: booking.id, kind: 'service', serviceId: service.serviceId })}><X className="size-4" /></Button> : null}
                    </div>}
                  </li>
                  );
                })}
              </ul>
              <p className="text-sm text-muted">
                {booking.services.length === 1 ? 'خدمة واحدة' : `${booking.services.length} خدمات`}
                {booking.services.some(({ servicePrice }) => servicePrice !== null)
                  ? ` • الإجمالي ${booking.services.reduce((sum, { servicePrice }) => sum + Number(servicePrice ?? 0), 0).toFixed(2)} ج`
                  : null}
                {booking.discount ? ` • خصم ${bookingDiscountLabel(booking.discount)}` : null}
              </p>
              {booking.note ? <p className="rounded-control bg-surface px-3 py-2 text-sm">{booking.note}</p> : null}
              <ul aria-label="أموال الحجز" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {([
                  { key: 'paid', label: 'إجمالي المقدم المدفوع', description: 'كل ما دفعه العميل مقدمًا لهذا الحجز' },
                  { key: 'applied', label: 'المستخدم في الفواتير', description: 'من المقدم لسداد فواتير الحجز' },
                  { key: 'refunded', label: 'المُعاد من المقدم', description: 'من المقدم وأُعيد بالفعل للعميل' },
                  { key: 'held', label: 'المتبقي من المقدم', description: 'رصيد للعميل لدينا لم يُستخدم أو يُرد' },
                ] as const).map(({ key, label, description }) => (
                  <li key={key} className={`min-w-0 rounded-control border p-3 sm:p-4 ${key === 'held' ? 'border-ink/25 bg-surface' : 'border-line'}`}>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="mt-2 flex flex-wrap items-baseline gap-x-1">
                      <bdi dir="ltr" className="tabular text-xl font-bold sm:text-2xl">{booking.money[key]}</bdi>
                      <span className="text-xs text-muted">ج.م</span>
                    </span>
                    <span className="mt-1.5 block text-xs leading-relaxed text-muted">{description}</span>
                  </li>
                ))}
              </ul>
              {canEdit ? <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                {booking.status === 'booked' ? <>
                  <Button disabled={status.isPending} onClick={() => status.mutate({ id: booking.id, next: 'arrived' })}>وصل العميل</Button>
                  {new Date(booking.scheduledAt).getTime() < now ? <Button variant="secondary" disabled={status.isPending} onClick={() => setConfirming({ bookingId: booking.id, kind: 'no_show' })}>لم يحضر</Button> : null}
                </> : null}
                {booking.status === 'arrived' && booking.services.some((service) => service.status === 'pending') ? <>
                  <Link
                    href={`/sales?bookingId=${booking.id}`}
                    className={buttonVariants()}
                  >
                    بدء البيع
                  </Link>
                  <Button variant="secondary" disabled={status.isPending} onClick={() => status.mutate({ id: booking.id, next: 'booked' })}>إرجاع إلى محجوز</Button>
                </> : null}
                {isOpenBooking(booking) ? <>
                  <Button
                    variant="secondary"
                    disabled={payment.isPending || cashierSessionId === null || booking.money.maxPayable === '0.00'}
                    title={cashierSessionId === null ? 'افتح وردية أولًا' : undefined}
                    onClick={() => setPaying(booking.id)}
                  >
                    <Wallet className="size-4" />دفع مقدم
                  </Button>
                  {new Date(booking.scheduledAt).getTime() > now ? <Button variant="ghost" disabled={reschedule.isPending} onClick={() => setMoving(booking.id)}>
                    <CalendarClock className="size-4" />تغيير الموعد
                  </Button> : null}
                </> : null}
                {isOpenBooking(booking) && new Date(booking.scheduledAt).getTime() > now ? <Button variant="secondary" onClick={() => setEditing(booking)}>تعديل الحجز</Button> : null}
                {booking.services.some(canCancelBookingService) ? <Button variant="ghost" disabled={status.isPending} onClick={() => setConfirming({ bookingId: booking.id, kind: 'cancelled' })}>إلغاء</Button> : null}
                {(booking.status === 'booked' || booking.status === 'cancelled' || booking.status === 'no_show')
                  && new Date(booking.scheduledAt).getTime() > now && booking.money.paid === '0.00' && booking.services.every((service) => service.status !== 'sold') ? (
                  <Button variant="ghost" className="ms-auto text-danger hover:bg-danger/10 hover:text-danger" disabled={removal.isPending} onClick={() => setDeleting(booking)}>
                    <Trash2 className="size-4" />حذف
                  </Button>
                ) : null}
              </div> : null}
            </div>
          </CardContent>
        </Card></div>)}</div>}
    </>}
    {creating ? <BookingForm cashierSessionId={cashierSessionId} {...(branchId === undefined ? {} : { branchId })} onClose={() => setCreating(false)} onSaved={async () => {
      await invalidateErpCaches(cache, 'booking-money');
    }} /> : null}
    {editing ? <BookingForm key={editing.id} booking={editing} cashierSessionId={cashierSessionId} {...branchScope} onClose={() => setEditing(null)} onSaved={async () => { await invalidateErpCaches(cache, 'booking-money'); }} /> : null}
    {confirmingBooking && confirming ? (() => {
      if (confirming.kind !== 'no_show' && !cancellationQuote.data) return <div role="status">
        {cancellationQuote.isError ? <Notice tone="danger">تعذر حساب مبلغ الرد. <Button onClick={() => void cancellationQuote.refetch()}>إعادة المحاولة</Button><Button onClick={() => setConfirming(null)}>رجوع</Button></Notice> : <LoadingState label="جارٍ حساب مبلغ الرد…" />}
      </div>;
      const pendingIds = confirmingBooking.services
        .filter((service) => service.status === 'pending').map((service) => service.serviceId);
      const serviceName = confirming.kind === 'service'
        ? confirmingBooking.services.find((service) => service.serviceId === confirming.serviceId)?.serviceName
        : undefined;
      const amount = confirming.kind !== 'no_show' ? cancellationQuote.data!.amount : excessAfterCancelling(
        confirmingBooking,
        pendingIds,
      );
      const close = () => setConfirming(null);
      return (
        <BookingRefundConfirm
          key={`${confirming.kind}-${amount}`}
          title={confirming.kind === 'service' ? `إلغاء خدمة ${serviceName ?? ''}`
            : confirming.kind === 'cancelled' ? 'إلغاء الموعد' : 'تسجيل عدم الحضور'}
          description={confirming.kind === 'service'
            ? 'ستُلغى هذه الخدمة من الحجز وتبقى بقية الخدمات.'
            : confirming.kind === 'cancelled'
              ? 'ستُلغى الخدمات غير المكتملة فقط، وتظل الخدمات المكتملة محفوظة.'
              : 'سيُسجَّل أن العميل لم يحضر.'}
          confirmLabel={confirming.kind === 'service' ? 'تأكيد إلغاء الخدمة'
            : confirming.kind === 'cancelled' ? 'تأكيد الإلغاء' : 'تأكيد عدم الحضور'}
          amount={amount}
          cashierSessionId={cashierSessionId}
          pending={status.isPending || cancelService.isPending}
          onConfirm={(refund) => {
            if (confirming.kind === 'service') {
              cancelService.mutate(
                { id: confirming.bookingId, serviceId: confirming.serviceId, refund },
                { onSuccess: close },
              );
            } else {
              status.mutate(
                { id: confirming.bookingId, next: confirming.kind, refund },
                { onSuccess: close },
              );
            }
          }}
          onCancel={close}
        />
      );
    })() : null}
    {payingBooking ? (
      <BookingPaymentDialog
        maxPayable={payingBooking.money.maxPayable}
        pending={payment.isPending}
        onSubmit={(input) => payment.mutate({ id: payingBooking.id, ...input }, { onSuccess: () => setPaying(null) })}
        onClose={() => setPaying(null)}
      />
    ) : null}
    {moving !== null ? (
      <RescheduleDialog
        pending={reschedule.isPending}
        onSubmit={(scheduledAt) => reschedule.mutate({ id: moving, scheduledAt }, { onSuccess: () => setMoving(null) })}
        onClose={() => setMoving(null)}
      />
    ) : null}
    {deleting ? (
      <ConfirmDialog
        title="حذف الموعد"
        description="سيُحذف هذا الموعد نهائيًا ولا يمكن التراجع. لا يمكن الحذف إذا دُفع مقدم أو بِيعت إحدى خدماته."
        confirmLabel="تأكيد الحذف"
        tone="danger"
        pending={removal.isPending}
        onConfirm={() => {
          removal.mutate(deleting.id, { onSettled: () => setDeleting(null) });
        }}
        onCancel={() => setDeleting(null)}
      />
    ) : null}
  </section>;
}
