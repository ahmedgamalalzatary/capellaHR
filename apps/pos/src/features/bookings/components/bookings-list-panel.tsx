'use client';

import { useQuery } from '@tanstack/react-query';
import { CalendarSearch, CircleDot, User } from 'lucide-react';

import {
  Badge,
  Button,
  cairoToday,
  Card,
  type ColumnSort,
  DataTable,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  LIST_PAGE_SIZE,
  ListEmpty,
  type ListState,
  ListToolbar,
  QuickViews,
  RowCard,
  SearchInput,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
} from '@capella/ui';
import type { BookingStatus } from '@capella/contracts';

import { Notice } from '@/components/feedback/notice';

import { listBookingsPage, type BookingDto } from '../api/bookings-api';
import {
  BOOKING_STATUSES,
  bookingStatusLabel,
  bookingStatusTone,
  type BookingsPageKey,
} from '../booking-labels';
import { bookingQueryKeys } from '../query-keys';

const formatDate = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const formatTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });

const SEARCH_AND_FILTER_KEYS: readonly BookingsPageKey[] = ['q', 'status', 'from', 'to', 'employee'];
const FILTER_KEYS: readonly BookingsPageKey[] = ['status', 'from', 'to', 'employee'];

/** The search and filters of the all-bookings list, shared with its print. */
export const bookingsListFilters = (values: ListState<BookingsPageKey>['values'], branchId: number | undefined) => {
  const status: BookingStatus | '' = (BOOKING_STATUSES as string[]).includes(values.status) ? (values.status as BookingStatus) : '';
  const employeeId = /^\d+$/.test(values.employee) ? Number(values.employee) : undefined;
  const chosenDir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const search = values.q.trim();
  return {
    status,
    employeeId,
    chosenDir,
    params: {
      ...(branchId === undefined ? {} : { branchId }),
      ...(search ? { search } : {}),
      ...(status ? { status } : {}),
      ...(values.from ? { from: values.from } : {}),
      ...(values.to ? { to: values.to } : {}),
      ...(employeeId === undefined ? {} : { employeeId }),
      dir: chosenDir ?? 'desc',
    } as const,
  };
};

const clientLabel = (booking: BookingDto) => booking.client.fullName ?? booking.client.phone ?? 'عميل';
const unique = (values: Array<string | null | undefined>) => [...new Set(values.filter((value): value is string => Boolean(value)))];

/**
 * Every booking of the branch across days (both admin and front desk): find a client's
 * booking by name, phone or the invoice it became, and narrow by dates, status or
 * employee. Acting on a booking happens in the day diary, one tap away.
 */
export function BookingsListPanel({
  list,
  branchId,
  ready,
  employees,
  onOpenInDiary,
}: {
  list: ListState<BookingsPageKey>;
  branchId: number | undefined;
  ready: boolean;
  employees: ReadonlyArray<{ id: number; name: string }> | undefined;
  onOpenInDiary: (booking: BookingDto) => void;
}) {
  const { values, page } = list;
  const { status, employeeId, chosenDir, params: filterParams } = bookingsListFilters(values, branchId);
  const { dir } = filterParams;
  const params = { ...filterParams, page, pageSize: LIST_PAGE_SIZE } as const;
  const bookings = useQuery({
    queryKey: bookingQueryKeys.list(params),
    queryFn: () => listBookingsPage(params),
    enabled: ready,
    placeholderData: (previous) => previous,
  });

  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: BOOKING_STATUSES.map((value) => ({ value, label: bookingStatusLabel[value] })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
    {
      kind: 'select', key: 'employee', label: 'الموظف المفضل', icon: User, allLabel: 'كل الموظفين',
      options: (employees ?? []).map((employee) => ({ value: String(employee.id), label: employee.name })),
      value: employeeId === undefined ? '' : String(employeeId),
      onChange: (value) => list.set({ employee: value }),
      disabled: employees === undefined,
      disabledHint: 'جارٍ التحميل…',
    },
  ];
  const clearAll = () => list.reset(SEARCH_AND_FILTER_KEYS);
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const today = cairoToday();
  const upcoming = values.from === today && !values.to && dir === 'asc';
  const todayOnly = values.from === today && values.to === today;
  const quickViews = [
    {
      key: 'upcoming', label: 'القادمة', active: upcoming,
      onToggle: () => list.set(upcoming ? { from: '', dir: '' } : { from: today, to: '', dir: 'asc' }),
    },
    {
      key: 'today', label: 'اليوم', active: todayOnly,
      onToggle: () => list.set(todayOnly ? { from: '', to: '' } : { from: today, to: today }),
    },
    {
      key: 'no-show', label: 'لم يحضر', active: status === 'no_show',
      onToggle: () => list.set({ status: status === 'no_show' ? '' : 'no_show' }),
    },
  ];
  const sort: ColumnSort | null = chosenDir ? { key: 'scheduledAt', direction: chosenDir } : null;

  const items = bookings.data?.items ?? [];
  const total = bookings.data?.meta.total;
  const totalPages = bookings.data?.meta.totalPages ?? 0;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ListToolbar
          search={(
            <SearchInput
              shortcut
              label="بحث في الحجوزات"
              placeholder="اسم العميل أو هاتفه أو رقم الفاتورة"
              value={values.q}
              onChange={(q) => list.set({ q })}
              className="basis-60"
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.reset(FILTER_KEYS)} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="حجز"
        />
        <QuickViews views={quickViews} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {bookings.isError ? (
        <Notice tone="danger" role="alert">
          <p>تعذر تحميل الحجوزات.</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void bookings.refetch()}>إعادة المحاولة</Button>
        </Notice>
      ) : null}

      <Card className="overflow-hidden">
        {bookings.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل الحجوزات…" />
        ) : items.length === 0 ? (
          bookings.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد حجوزات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={CalendarSearch} title="لا توجد حجوزات بعد" description="كل حجز يُسجَّل من دفتر المواعيد سيظهر هنا." />
          )
        ) : (
          <div aria-busy={bookings.isFetching} className={bookings.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="scheduledAt" sort={sort} onSort={(next) => list.set({ dir: next ? next.direction : '' })} firstDirection="asc">الموعد</TH>
                <TH>العميل</TH>
                <TH>الخدمات</TH>
                <TH>الموظف المفضل</TH>
                <TH numeric>المقدم</TH>
                <TH>الفاتورة</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((booking) => {
                  const invoiceNumbers = unique(booking.services.map((service) => service.invoiceNumber));
                  const preferred = unique(booking.services.map((service) => service.preferredEmployee?.name));
                  return (
                    <TR key={booking.id}>
                      <TD>
                        <time dateTime={booking.scheduledAt} className="block font-medium">{formatDate.format(new Date(booking.scheduledAt))}</time>
                        <span className="text-xs text-muted tabular">{formatTime.format(new Date(booking.scheduledAt))}</span>
                      </TD>
                      <TD>
                        <span className="block max-w-44 truncate">{clientLabel(booking)}</span>
                        {booking.client.fullName && booking.client.phone ? (
                          <span className="block text-end text-xs text-muted tabular" dir="ltr">{booking.client.phone}</span>
                        ) : null}
                      </TD>
                      <TD>
                        <span className="block max-w-56 truncate">{booking.services.map((service) => service.serviceName).join('، ')}</span>
                        <span className="text-xs text-muted">{booking.services.length === 1 ? 'خدمة واحدة' : `${booking.services.length} خدمات`}</span>
                      </TD>
                      <TD>{preferred.length ? <span className="block max-w-40 truncate">{preferred.join('، ')}</span> : <span className="text-muted">—</span>}</TD>
                      <TD numeric>
                        {booking.money.paid === '0.00' ? <span className="text-muted">—</span> : (
                          <>
                            <span className="block font-semibold">{booking.money.paid} ج.م</span>
                            {booking.money.held !== '0.00' ? <span className="text-xs text-muted">متبقٍ {booking.money.held}</span> : null}
                          </>
                        )}
                      </TD>
                      <TD className="tabular">{invoiceNumbers.length ? <span dir="ltr">{invoiceNumbers.join(' ، ')}</span> : <span className="text-muted">—</span>}</TD>
                      <TD><Badge variant={bookingStatusTone[booking.status]}>{bookingStatusLabel[booking.status]}</Badge></TD>
                      <TD>
                        <Button variant="secondary" size="sm" aria-label={`فتح حجز ${clientLabel(booking)} في الدفتر`} onClick={() => onOpenInDiary(booking)}>
                          فتح في الدفتر
                        </Button>
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </DataTable>

            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((booking) => (
                <RowCard
                  key={booking.id}
                  title={clientLabel(booking)}
                  badge={<Badge variant={bookingStatusTone[booking.status]}>{bookingStatusLabel[booking.status]}</Badge>}
                  meta={(
                    <>
                      <p className="text-ink tabular">{formatDate.format(new Date(booking.scheduledAt))} · {formatTime.format(new Date(booking.scheduledAt))}</p>
                      <p className="truncate text-xs text-muted">{booking.services.map((service) => service.serviceName).join('، ')}</p>
                    </>
                  )}
                  {...(booking.money.paid === '0.00' ? {} : {
                    aside: <p className="text-sm font-semibold tabular">مقدم {booking.money.paid}</p>,
                  })}
                  actions={<Button variant="secondary" size="sm" onClick={() => onOpenInDiary(booking)}>فتح في الدفتر</Button>}
                />
              ))}
            </ul>

            <SmartPagination
              page={page}
              totalPages={totalPages}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: (
                  <span className="tabular">
                    {(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}
                  </span>
                ),
              })}
            />
          </div>
        )}
      </Card>
    </div>
  );
}
