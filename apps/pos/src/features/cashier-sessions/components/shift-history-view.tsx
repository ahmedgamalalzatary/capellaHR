'use client';

import { useQuery } from '@tanstack/react-query';
import { CircleDot, FileText, History, ScrollText } from 'lucide-react';
import { useRouter } from 'next/navigation';

import {
  Badge,
  Card,
  type ColumnSort,
  DataTable,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  LIST_PAGE_SIZE,
  ListEmpty,
  ListToolbar,
  QuickViews,
  RowCard,
  RowMenu,
  SearchInput,
  SectionHeading,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { LoadError } from '@/components/feedback/notice';
import { useSession } from '@/features/auth';

import { listCashierSessions, type CashierSessionSummary, type ShiftState } from '../api/cashier-sessions-api';
import { cashierSessionQueryKeys } from '../query-keys';
import { formatShiftDuration, formatShiftMoney } from './shift-money';

const formatCairoDateTime = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));

/** The history's address (D5): search, dates, state, sort and page. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'from' | 'to' | 'state' | 'dir', string>> = { q: '', from: '', to: '', state: '', dir: '' };
const STATE_LABELS: Record<ShiftState, string> = { open: 'مفتوحة', closed: 'مغلقة', auto_closed: 'أُغلقت تلقائيًا' };

function StateBadge({ shift }: { shift: CashierSessionSummary }) {
  if (shift.closedAt === null) return <Badge variant="success">مفتوحة</Badge>;
  if (shift.autoClosedAt) return <Badge variant="warning">أُغلقت تلقائيًا</Badge>;
  return <Badge variant="neutral">مغلقة</Badge>;
}

/**
 * Past shifts for a till. A Cashier sees only the shifts they opened themselves;
 * the API enforces that, so this screen never has to. An Admin sees the shifts of
 * the branch picked in the top bar (`branchId`).
 */
export function ShiftHistoryView({ branchId }: { branchId?: number } = {}) {
  const router = useRouter();
  const actor = useSession().data?.actor;
  const isAdmin = actor?.type === 'admin';
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const state = values.state in STATE_LABELS ? values.state as ShiftState : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = dir ? { key: 'openedAt', direction: dir } : null;
  const params = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(state ? { state } : {}),
    ...(dir ? { orderDir: dir } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const shifts = useQuery({
    queryKey: cashierSessionQueryKeys.list(params),
    queryFn: () => listCashierSessions(params),
    enabled: Boolean(actor) && (!isAdmin || branchId !== undefined),
    placeholderData: (previous) => previous,
  });

  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'تاريخ الفتح', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'state', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(STATE_LABELS).map(([value, label]) => ({ value, label })),
      value: state, onChange: (value) => list.set({ state: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', from: '', to: '', state: '' });
  const items = shifts.data?.items ?? [];
  const total = shifts.data?.meta.total;
  const open = (shift: CashierSessionSummary) => router.push(`/cashier-sessions/${shift.id}`);
  const menu = (shift: CashierSessionSummary) => [
    { label: 'تفاصيل الوردية', icon: ScrollText, href: `/cashier-sessions/${shift.id}` },
    ...(shift.closedAt ? [{ label: 'تقرير نهاية الوردية', icon: FileText, href: `/cashier-sessions/${shift.id}/report` }] : []),
  ];

  return (
    <section className="space-y-4" aria-labelledby="shift-history-title">
      <SectionHeading id="shift-history-title" title="سجل الورديات" />
      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput label="بحث في الورديات" placeholder={isAdmin ? 'رقم الوردية أو الكاشير' : 'رقم الوردية'} value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ from: '', to: '', state: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="وردية"
        />
        <QuickViews views={[
          { key: 'auto', label: 'أُغلقت تلقائيًا', active: state === 'auto_closed', onToggle: () => list.set({ state: state === 'auto_closed' ? '' : 'auto_closed' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>
      {shifts.isError ? <LoadError message="تعذر تحميل الورديات." onRetry={() => void shifts.refetch()} /> : null}
      <Card className="overflow-hidden">
        {shifts.isPending ? (
          <TableSkeleton columns={7} label="جارٍ تحميل الورديات…" />
        ) : items.length === 0 ? (
          shifts.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد ورديات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={History} title="لا توجد ورديات سابقة" description="ستظهر كل وردية هنا بعد فتحها." />
          )
        ) : (
          <div aria-busy={shifts.isFetching} className={shifts.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH>الوردية</TH>
                <TH sortKey="openedAt" sort={sort} onSort={(next) => list.set({ dir: next ? next.direction : '' })}>وقت الفتح</TH>
                <TH>الكاشير</TH>
                <TH numeric>المدة</TH>
                <TH numeric>المبيعات</TH>
                <TH numeric>المصروفات</TH>
                <TH numeric>الصافي</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((shift) => (
                  <TR key={shift.id} className="cursor-pointer" onClick={() => open(shift)}>
                    <TD className="tabular font-medium">#{shift.id}</TD>
                    <TD className="tabular whitespace-nowrap text-muted"><time dateTime={shift.openedAt}>{formatCairoDateTime(shift.openedAt)}</time></TD>
                    <TD>{shift.openedByUsername}</TD>
                    <TD numeric className="text-muted">{formatShiftDuration(shift.durationMinutes)}</TD>
                    <TD numeric>{shift.saleCount}</TD>
                    <TD numeric className="text-danger">{formatShiftMoney(shift.expenses)}</TD>
                    <TD numeric className="font-semibold">{formatShiftMoney(shift.net)}</TD>
                    <TD><StateBadge shift={shift} /></TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={menu(shift)} label={`إجراءات الوردية ${shift.id}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((shift) => (
                <RowCard
                  key={shift.id}
                  href={`/cashier-sessions/${shift.id}`}
                  title={<>الوردية <span className="tabular">#{shift.id}</span> · {shift.openedByUsername}</>}
                  badge={<StateBadge shift={shift} />}
                  meta={(
                    <>
                      <p className="text-xs text-muted tabular">{formatCairoDateTime(shift.openedAt)} · {formatShiftDuration(shift.durationMinutes)}</p>
                      <p className="text-xs text-muted tabular">{shift.saleCount} مبيعات · مصروفات {formatShiftMoney(shift.expenses)}</p>
                    </>
                  )}
                  aside={<p className="text-sm font-semibold tabular">{formatShiftMoney(shift.net)}</p>}
                  actions={<RowMenu items={menu(shift)} label={`إجراءات الوردية ${shift.id}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={shifts.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>
    </section>
  );
}
