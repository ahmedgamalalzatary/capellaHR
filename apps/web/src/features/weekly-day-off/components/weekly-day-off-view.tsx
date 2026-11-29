'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarOff, CircleDot, RotateCcw, ShieldAlert } from 'lucide-react';

import type { WeeklyDayRecordOrderBy } from '@capella/contracts';
import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  DataTable,
  EmptyState,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  LIST_PAGE_SIZE,
  ListEmpty,
  ListToolbar,
  PageHeader,
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { formatDuration } from '@/lib/utils/format';

import { listBranches } from '../../branches/api/branches-api';
import { branchQueryKeys } from '../../branches/query-keys';
import { EmployeeSearch, employeeIdFrom, employeeTags } from '../../employees/components/employee-search';
import {
  clearWeeklyDayRecordWithoutPermission,
  convertWeeklyDayRecord,
  listWeeklyDayRecords,
  markWeeklyDayRecordWithoutPermission,
  revertWeeklyDayRecord,
  type WeeklyDayRecord,
} from '../api/weekly-day-off-api';
import { weeklyDayOffQueryKeys } from '../query-keys';

const STATUS_LABELS = {
  absence: 'غياب',
  weekly_day_off: 'يوم راحة',
} as const;

/** The list's address (D5): search, filters, sort and page. Empty sort = newest date first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'emp' | 'branch' | 'status' | 'permission' | 'from' | 'to' | 'sort' | 'dir', string>> = {
  q: '', emp: '', branch: '', status: '', permission: '', from: '', to: '', sort: '', dir: '',
};
const ORDER_KEYS = ['code', 'name', 'branch', 'date', 'status', 'required'] as const satisfies readonly WeeklyDayRecordOrderBy[];

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  if (error instanceof ApiError) return error.message;
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

function StatusBadges({ record }: { record: WeeklyDayRecord }) {
  return (
    <div className="flex flex-wrap gap-1">
      <Badge variant={record.status === 'weekly_day_off' ? 'success' : 'danger'}>{STATUS_LABELS[record.status]}</Badge>
      {record.withoutPermissionAt ? <Badge variant="danger">بدون إذن</Badge> : null}
    </div>
  );
}

export function WeeklyDayOffView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : undefined;
  const status = values.status in STATUS_LABELS ? values.status as keyof typeof STATUS_LABELS : '';
  const withoutPermission = values.permission === 'without';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const employeeId = employeeIdFrom(values.emp);
  const params = {
    ...(employeeId === undefined ? {} : { employeeId }),
    ...(branchFilter === undefined ? {} : { branchId: branchFilter }),
    ...(status ? { status } : {}),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(withoutPermission ? { withoutPermission: true } : {}),
    ...(values.from ? { dateFrom: values.from } : {}),
    ...(values.to ? { dateTo: values.to } : {}),
    ...(sort ? { orderBy: sort.key as WeeklyDayRecordOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const recordsQuery = useQuery({
    queryKey: weeklyDayOffQueryKeys.list(params),
    queryFn: () => listWeeklyDayRecords(params),
    placeholderData: (previous) => previous,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches = branchesQuery.data ?? [];

  const transition = useMutation({
    mutationFn: ({ record }: { record: WeeklyDayRecord }) =>
      record.status === 'absence'
        ? convertWeeklyDayRecord(record.id)
        : revertWeeklyDayRecord(record.id),
    onSuccess: async () => {
      list.setPage(1);
      await queryClient.invalidateQueries({ queryKey: weeklyDayOffQueryKeys.all });
      notifySuccess('تم تحديث يوم الراحة.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const permission = useMutation({
    mutationFn: ({ record }: { record: WeeklyDayRecord }) =>
      record.withoutPermissionAt === null
        ? markWeeklyDayRecordWithoutPermission(record.id)
        : clearWeeklyDayRecordWithoutPermission(record.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: weeklyDayOffQueryKeys.all });
      notifySuccess('تم تحديث حالة الغياب.');
    },
    onError: (error: unknown) => notifyError(error),
  });
  const actionPending = transition.isPending || permission.isPending;

  const items = recordsQuery.data?.items ?? [];
  const total = recordsQuery.data?.meta.total;

  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === undefined ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'الغياب وأيام الراحة',
      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
    {
      kind: 'select', key: 'permission', label: 'الإذن', icon: ShieldAlert, allLabel: 'بإذن وبدون إذن',
      options: [{ value: 'without', label: 'بدون إذن فقط' }],
      value: withoutPermission ? 'without' : '', onChange: (value) => list.set({ permission: value }),
    },
  ];
  const tags = [
    ...filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) }),
    ...employeeTags(values.emp, () => list.set({ emp: '' })),
  ];
  const clearAll = () => list.set({ q: '', emp: '', branch: '', status: '', permission: '', from: '', to: '' });

  const menu = (record: WeeklyDayRecord): RowMenuItem[] => [
    record.status === 'absence'
      ? { label: 'تعيين يوم راحة', icon: CalendarOff, disabled: actionPending, onSelect: () => transition.mutate({ record }) }
      : { label: 'إعادة إلى غياب', icon: RotateCcw, disabled: actionPending, onSelect: () => transition.mutate({ record }) },
    ...(record.status === 'absence' ? [record.withoutPermissionAt
      ? { label: 'إلغاء تعليم الغياب بدون إذن', icon: RotateCcw, disabled: actionPending, onSelect: () => permission.mutate({ record }) }
      : { label: 'تعليم كغياب بدون إذن', icon: ShieldAlert, tone: 'danger' as const, disabled: actionPending, onSelect: () => permission.mutate({ record }) }]
      : []),
  ];
  const required = (record: WeeklyDayRecord) => formatDuration(record.absenceRequiredMinutes * (record.withoutPermissionAt ? 2 : 1));

  return (
    <section className="space-y-6">
      <PageHeader
        title="الإجازة الأسبوعية"
        description="تُنشأ سجلات الغياب تلقائيًا بعد انتهاء اليوم، ويمكن تحويل الغياب إلى يوم راحة أسبوعي أو تعليمه بدون إذن."
      />

      {transition.error || permission.error ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(transition.error ?? permission.error)}
        </p>
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          search={(
            <EmployeeSearch
              label="بحث في الغياب وأيام الراحة" className="basis-64"
              value={values.q} onChange={(q) => list.set({ q })}
              employeeId={values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', status: '', permission: '', from: '', to: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="سجل"
        />
        <QuickViews views={[
          { key: 'absence', label: 'غياب', active: status === 'absence', onToggle: () => list.set({ status: status === 'absence' ? '' : 'absence' }) },
          { key: 'off', label: 'أيام الراحة', active: status === 'weekly_day_off', onToggle: () => list.set({ status: status === 'weekly_day_off' ? '' : 'weekly_day_off' }) },
          { key: 'without', label: 'بدون إذن', active: withoutPermission, onToggle: () => list.set({ permission: withoutPermission ? '' : 'without' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {recordsQuery.isPending ? (
          <TableSkeleton columns={7} label="جارٍ تحميل السجلات…" />
        ) : recordsQuery.isError ? (
          <EmptyState
            title="تعذر تحميل سجلات الغياب وأيام الراحة"
            description={serverErrorMessage(recordsQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void recordsQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد سجلات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={CalendarOff}
              title="لا توجد سجلات غياب أو أيام راحة"
              description="تُنشأ سجلات الغياب تلقائيًا بعد انتهاء اليوم، ويمكن تحويل الغياب السابق إلى يوم راحة أسبوعي."
            />
          )
        ) : (
          <div aria-busy={recordsQuery.isFetching} className={recordsQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH sortKey="date" sort={sort} onSort={onSort}>التاريخ</TH>
                <TH sortKey="status" sort={sort} onSort={onSort} firstDirection="asc">الحالة</TH>
                <TH numeric sortKey="required" sort={sort} onSort={onSort}>مدة الوردية المطلوبة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((record) => (
                  <TR key={record.id}>
                    <TD className="tabular text-muted">{record.employeeCode}</TD>
                    <TD className="font-medium">{record.employeeName}</TD>
                    <TD className="text-muted">{record.branchName}</TD>
                    <TD className="tabular">{record.attendanceDate}</TD>
                    <TD><StatusBadges record={record} /></TD>
                    <TD numeric>{required(record)}</TD>
                    <TD className="w-12 text-end">
                      <RowMenu items={menu(record)} label={`إجراءات ${record.employeeName}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((record) => (
                <RowCard
                  key={record.id}
                  title={<><span className="tabular text-muted">{record.employeeCode}</span> · {record.employeeName}</>}
                  badge={<StatusBadges record={record} />}
                  meta={<p className="text-xs text-muted">{record.branchName} · <span className="tabular">{record.attendanceDate}</span></p>}
                  aside={<p className="text-sm tabular">{required(record)}</p>}
                  actions={<RowMenu items={menu(record)} label={`إجراءات ${record.employeeName}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={recordsQuery.data?.meta.totalPages ?? 0}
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
