'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle, Building2, CalendarDays, Check, CircleDot, Clock3, ShieldAlert,
  UserCheck, UserRoundX, X, type LucideIcon,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';

import type {
  AttendanceDeniedAttemptOrderBy,
  AttendanceSessionOrderBy,
  WeeklyDayRecordOrderBy,
} from '@capella/contracts';
import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  DataTable,
  EmptyState,
  Field,
  type FilterDef,
  FilterMenu,
  type FilterOption,
  FilterTags,
  filterTags,
  Input,
  LIST_PAGE_SIZE,
  ListEmpty,
  ListToolbar,
  Modal,
  PageHeader,
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  Select,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { notifyError, notifySuccess } from '@/lib/notify';
import { formatDuration } from '@/lib/utils/format';
import { useDisplayFormatters } from '@/providers/runtime-config';
import {
  isProtectedAreaUnlocked,
  ProtectedAreaUnlockDialog,
  type ProtectedArea,
} from '@/features/protected-area';

import { listBranches } from '../../branches/api/branches-api';
import { listEmployees } from '../../employees/api/employees-api';
import { EmployeeSearch, employeeIdFrom, employeeTags } from '../../employees/components/employee-search';
import {
  listWeeklyDayRecords,
  type ListWeeklyDayRecordsParams,
} from '../../weekly-day-off/api/weekly-day-off-api';
import {
  approveDeniedAttempt,
  correctAttendanceTimes,
  dismissDeniedAttempt,
  listAttendanceDeniedAttempts,
  listAttendanceSessions,
  manualAttendance,
  manualAttendanceSession,
  type AttendanceDeniedAttempt,
  type AttendanceDeniedFilters,
  type AttendanceEventType,
  type AttendanceSession,
  type AttendanceSessionFilters,
} from '../api/attendance-api';
import { cairoLocalDateTimeToIso, isoToCairoDateTimeLocal } from '../lib/cairo-time';
import { ATTENDANCE_FAILURE_LABELS } from '../lib/failure-labels';
import { invalidateAttendanceDependents } from '../lib/invalidate-attendance';
import { handleRtlTabKey } from '../lib/tab-keyboard';
import { attendanceQueryKeys } from '../query-keys';

type Section = 'sessions' | 'denied' | 'manual' | 'absence';
const sections: Array<{ id: Section; label: string; icon: LucideIcon }> = [
  { id: 'sessions', label: 'سجل الحضور', icon: CalendarDays },
  { id: 'denied', label: 'المحاولات المرفوضة', icon: ShieldAlert },
  { id: 'manual', label: 'تسجيل يدوي', icon: UserCheck },
  { id: 'absence', label: 'الغياب وأيام الراحة', icon: AlertTriangle },
];
const sectionIds = sections.map((section) => section.id);
const attendanceEventTypes = ['check_in', 'check_out'] as const;
const protectedArea = (section: Section): ProtectedArea | null => (
  section === 'manual' ? 'attendance-manual' : section === 'absence' ? 'attendance-absence' : null
);

const tabId = (section: Section) => `attendance-tab-${section}`;
const panelId = (section: Section) => `attendance-panel-${section}`;
const fallbackDateTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short',
});

const errorMessage = (error: unknown) => error instanceof ApiError
  ? error.message
  : 'حدث خطأ غير متوقع. حاول مرة أخرى.';

/** The page's address (D5): the tab, then each list's search, filters, sort and page. */
const LIST_DEFAULTS: Readonly<Record<
  'tab' | 'q' | 'emp' | 'branch' | 'from' | 'to' | 'state' | 'event' | 'review' | 'kind' | 'status' | 'sort' | 'dir', string
>> = {
  tab: 'sessions', q: '', emp: '', branch: '', from: '', to: '', state: '', event: '', review: 'pending', kind: '', status: '', sort: '', dir: '',
};
type ListKey = keyof typeof LIST_DEFAULTS;
/** Each tab searches, filters and sorts different things, so switching starts clean. */
const CLEAR_ALL: Partial<Record<ListKey, string>> = {
  q: '', emp: '', branch: '', from: '', to: '', state: '', event: '', review: LIST_DEFAULTS.review, kind: '', status: '', sort: '', dir: '',
};
type AttendanceList = ReturnType<typeof useListState<ListKey>>;

/** The tab's column sort from the address; an empty sort is the list's default order. */
function useColumnSort<Key extends string>(list: AttendanceList, keys: readonly Key[]) {
  const { values } = list;
  const dir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (keys as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const params = sort ? { orderBy: sort.key as Key, orderDir: sort.direction } : {};
  return { sort, onSort, params };
}
const SESSION_ORDER = ['name', 'branch', 'date', 'checkIn', 'worked'] as const satisfies readonly AttendanceSessionOrderBy[];
const DENIED_ORDER = ['code', 'event', 'time', 'reason', 'distance'] as const satisfies readonly AttendanceDeniedAttemptOrderBy[];
const ABSENCE_ORDER = ['name', 'branch', 'date', 'status', 'required'] as const satisfies readonly WeeklyDayRecordOrderBy[];

function useBranchOptions() {
  const branches = useQuery({
    queryKey: ['branches', 'attendance-options'],
    queryFn: () => fetchAllPages((page) => listBranches({ page })),
    retry: false,
  });
  return (branches.data ?? []).map((branch) => ({ value: String(branch.id), label: branch.name }));
}

/** Search, filter menu, count and tags: the same bar on every list of this page. */
function ListBar({ list, filters, searchLabel, placeholder, total, noun, quickViews, onReset, clearAll }: {
  list: AttendanceList;
  filters: FilterDef[];
  searchLabel: string;
  placeholder: string;
  total: number | undefined;
  noun: string;
  quickViews?: ReactNode;
  onReset: () => void;
  clearAll: () => void;
}) {
  const tags = [
    ...filterTags(filters, { value: list.values.q, onClear: () => list.set({ q: '' }) }),
    ...employeeTags(list.values.emp, () => list.set({ emp: '' })),
  ];
  return (
    <div className="space-y-3">
      <ListToolbar
        search={(
          <EmployeeSearch
            label={searchLabel} placeholder={placeholder} className="basis-64"
            value={list.values.q} onChange={(q) => list.set({ q })}
            employeeId={list.values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
          />
        )}
        filter={<FilterMenu filters={filters} onReset={onReset} {...(total === undefined ? {} : { resultCount: total })} />}
        count={total}
        noun={noun}
      />
      {quickViews}
      <FilterTags tags={tags} onClearAll={clearAll} />
    </div>
  );
}

/** Loading, error and the two kinds of empty, shared by the three lists. */
function ListBody({ query, filtered, columns, emptyIcon, emptyTitle, filteredTitle, onClear, children }: {
  query: { isPending: boolean; isError: boolean; error: unknown; refetch: () => unknown; isFetching: boolean; isPlaceholderData: boolean };
  filtered: boolean;
  columns: number;
  emptyIcon: LucideIcon;
  emptyTitle: string;
  filteredTitle: string;
  onClear: () => void;
  children: ReactNode;
}) {
  if (query.isPending) return <TableSkeleton columns={columns} label="جارٍ تحميل السجلات…" />;
  if (query.isError) {
    return <div role="alert"><EmptyState title={errorMessage(query.error)} action={<Button variant="secondary" size="sm" onClick={() => void query.refetch()}>إعادة المحاولة</Button>} /></div>;
  }
  return (
    <div aria-busy={query.isFetching} className={query.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
      {children ?? (filtered
        ? <ListEmpty variant="filtered" title={filteredTitle} onClear={onClear} />
        : <ListEmpty variant="empty" icon={emptyIcon} title={emptyTitle} />)}
    </div>
  );
}

function Pager({ page, meta, onPage }: { page: number; meta: { total: number; totalPages: number } | undefined; onPage: (page: number) => void }) {
  return (
    <SmartPagination
      page={page}
      totalPages={meta?.totalPages ?? 0}
      onPage={onPage}
      {...(meta === undefined ? {} : {
        summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, meta.total)} من {meta.total}</span>,
      })}
    />
  );
}

const dateFilter = (list: AttendanceList, label = 'التاريخ'): FilterDef => ({
  kind: 'date-range', key: 'date', label, allLabel: 'كل التواريخ',
  from: list.values.from, to: list.values.to, onChange: (from, to) => list.set({ from, to }),
});
const branchFilter = (list: AttendanceList, options: FilterOption[]): FilterDef => ({
  kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
  options, value: /^\d+$/.test(list.values.branch) ? list.values.branch : '', onChange: (value) => list.set({ branch: value }),
});
const commonParams = (list: AttendanceList) => {
  const { values, page } = list;
  const employeeId = employeeIdFrom(values.emp);
  return {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(employeeId === undefined ? {} : { employeeId }),
    ...(/^\d+$/.test(values.branch) ? { branchId: Number(values.branch) } : {}),
    ...(values.from ? { dateFrom: values.from } : {}),
    ...(values.to ? { dateTo: values.to } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
};

const SESSION_STATES = { open: 'مفتوحة', closed: 'مغلقة', absent: 'لم يحضر' } as const;

function SessionStateBadges({ item }: { item: AttendanceSession }) {
  const absent = item.checkInAt === null;
  return (
    <div className="flex flex-wrap gap-1">
      {absent ? <Badge variant="danger">لم يحضر</Badge> : item.checkOutAt ? <Badge variant="neutral">مغلقة</Badge> : <Badge variant="success">مفتوحة</Badge>}
      {item.automaticTimeoutAt ? <Badge variant="warning">خروج تلقائي</Badge> : null}
      {item.flagged ? <Badge variant="danger">معلّمة</Badge> : null}
    </div>
  );
}

function SessionSection({ list }: { list: AttendanceList }) {
  const queryClient = useQueryClient();
  const formatters = useDisplayFormatters();
  const branchOptions = useBranchOptions();
  const { values, page } = list;
  const state = values.state in SESSION_STATES ? values.state as keyof typeof SESSION_STATES : '';
  const { sort, onSort, params: sortParams } = useColumnSort(list, SESSION_ORDER);
  const params: AttendanceSessionFilters = { ...commonParams(list), ...(state ? { state } : {}), ...sortParams };
  const [editing, setEditing] = useState<AttendanceSession | null>(null);
  const [editedCheckIn, setEditedCheckIn] = useState('');
  const [editedCheckOut, setEditedCheckOut] = useState('');
  const [editorValidationError, setEditorValidationError] = useState<string | null>(null);
  const [pendingUnlock, setPendingUnlock] = useState<AttendanceSession | null>(null);
  const query = useQuery({
    queryKey: attendanceQueryKeys.sessions(params),
    queryFn: () => listAttendanceSessions(params),
    retry: false,
    placeholderData: (previous) => previous,
  });
  const correction = useMutation({
    mutationFn: ({ id, checkInAt, checkOutAt, expectedUpdatedAt }: {
      id: number; checkInAt: string; checkOutAt: string | null; expectedUpdatedAt: string;
    }) => correctAttendanceTimes(id, { checkInAt, checkOutAt, expectedUpdatedAt }),
    onSuccess: async () => {
      setEditing(null);
      setEditorValidationError(null);
      notifySuccess('تم حفظ التصحيح.');
      await invalidateAttendanceDependents(queryClient);
    },
    onError: async (error: unknown) => {
      notifyError(error);
      if (error instanceof ApiError && error.code === 'ATTENDANCE_SESSION_STALE') {
        // Reopen against the current saved version instead of repeating the stale one.
        setEditing(null);
        setEditorValidationError(null);
        await query.refetch();
      }
    },
  });
  const openEditor = (item: AttendanceSession) => {
    correction.reset();
    setEditing(item);
    setEditedCheckIn(isoToCairoDateTimeLocal(item.checkInAt!) ?? '');
    setEditedCheckOut(item.checkOutAt ? isoToCairoDateTimeLocal(item.checkOutAt) ?? '' : '');
    setEditorValidationError(null);
  };
  const requestEditor = (item: AttendanceSession) => {
    if (!isProtectedAreaUnlocked('attendance-manual')) {
      setPendingUnlock(item);
      return;
    }
    openEditor(item);
  };
  const submitEditor = () => {
    if (!editing) return;
    // Fields the admin did not edit keep their exact original instants —
    // rebuilding them from truncated wall time could shift the timestamp.
    const prefilledCheckIn = isoToCairoDateTimeLocal(editing.checkInAt!) ?? '';
    const prefilledCheckOut = editing.checkOutAt ? isoToCairoDateTimeLocal(editing.checkOutAt) ?? '' : '';
    const checkInIso = editedCheckIn === prefilledCheckIn ? editing.checkInAt : cairoLocalDateTimeToIso(editedCheckIn);
    const checkOutIso = !editing.checkOutAt
      ? null
      : (editedCheckOut === prefilledCheckOut ? editing.checkOutAt : cairoLocalDateTimeToIso(editedCheckOut));
    if (!checkInIso || (editing.checkOutAt && !checkOutIso)) {
      setEditorValidationError('أدخل وقتًا صالحًا بتوقيت القاهرة.');
      return;
    }
    setEditorValidationError(null);
    correction.mutate({
      id: editing.id,
      checkInAt: checkInIso,
      checkOutAt: checkOutIso,
      expectedUpdatedAt: editing.updatedAt,
    });
  };
  const dateTime = (value: string) => formatters?.formatDateTime(value) ?? fallbackDateTime.format(new Date(value));
  const filters: FilterDef[] = [
    dateFilter(list, 'تاريخ العمل'),
    branchFilter(list, branchOptions),
    {
      kind: 'select', key: 'state', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(SESSION_STATES).map(([value, label]) => ({ value, label })),
      value: state, onChange: (value) => list.set({ state: value }),
    },
  ];
  const filtered = Boolean(values.q || values.emp || values.branch || values.from || values.to || state);
  const clearAll = () => list.set({ q: '', emp: '', branch: '', from: '', to: '', state: '' });
  const items = query.data?.items ?? [];
  const menu = (item: AttendanceSession): RowMenuItem[] => [
    { label: 'تعديل الأوقات', icon: Clock3, onSelect: () => requestEditor(item) },
  ];
  const times = (item: AttendanceSession) => item.checkInAt === null ? '—' : (
    <>
      <div>{dateTime(item.checkInAt)}</div>
      <div className="text-muted">{item.checkOutAt ? dateTime(item.checkOutAt) : 'لم يسجل الانصراف'}</div>
    </>
  );
  return (
    <div className="space-y-4">
      <ListBar
        list={list} filters={filters} searchLabel="بحث في سجلات الحضور" placeholder="اسم الموظف أو الكود"
        total={query.data?.meta.total} noun="سجل" clearAll={clearAll}
        onReset={() => list.set({ branch: '', from: '', to: '', state: '' })}
        quickViews={(
          <QuickViews views={[
            { key: 'open', label: 'مفتوحة', active: state === 'open', onToggle: () => list.set({ state: state === 'open' ? '' : 'open' }) },
            { key: 'absent', label: 'لم يحضر', active: state === 'absent', onToggle: () => list.set({ state: state === 'absent' ? '' : 'absent' }) },
          ]} />
        )}
      />
      {editing ? (
        <Modal title={`تعديل أوقات ${editing.employeeName}`} className="max-w-lg" onClose={() => { setEditing(null); setEditorValidationError(null); }}>
          <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); submitEditor(); }}>
            <p className="text-sm text-muted">تاريخ العمل <span className="tabular">{editing.attendanceDate}</span> — الأوقات بتوقيت القاهرة.</p>
            <Field label="وقت الحضور" htmlFor="edited-check-in" required><Input id="edited-check-in" aria-label="وقت الحضور المصحح" type="datetime-local" required value={editedCheckIn} onChange={(event) => { setEditedCheckIn(event.target.value); setEditorValidationError(null); }} /></Field>
            {editing.checkOutAt ? <Field label="وقت الانصراف" htmlFor="edited-check-out" required><Input id="edited-check-out" aria-label="وقت الانصراف المصحح" type="datetime-local" required value={editedCheckOut} onChange={(event) => { setEditedCheckOut(event.target.value); setEditorValidationError(null); }} /></Field> : null}
            {editorValidationError || correction.error ? <p role="alert" className="text-sm text-danger">{editorValidationError ?? errorMessage(correction.error)}</p> : null}
            <div className="flex gap-2">
              <Button type="submit" disabled={correction.isPending}>حفظ التصحيح</Button>
              <Button type="button" variant="ghost" onClick={() => { setEditing(null); setEditorValidationError(null); }}>إلغاء</Button>
            </div>
          </form>
        </Modal>
      ) : null}
      <Card className="overflow-hidden">
        <ListBody query={query} filtered={filtered} columns={7} emptyIcon={CalendarDays} emptyTitle="لا توجد سجلات حضور" filteredTitle="لا توجد سجلات حضور مطابقة" onClear={clearAll}>
          {items.length ? (
            <>
              <DataTable className="hidden lg:block">
                <THead>
                  <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                  <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                  <TH sortKey="date" sort={sort} onSort={onSort}>تاريخ العمل</TH>
                  <TH sortKey="checkIn" sort={sort} onSort={onSort}>الدخول / الخروج</TH>
                  <TH numeric sortKey="worked" sort={sort} onSort={onSort}>المدة</TH>
                  <TH>الحالة</TH>
                  <TH><span className="sr-only">إجراءات</span></TH>
                </THead>
                <tbody>
                  {items.map((item) => {
                    const absent = item.checkInAt === null;
                    return (
                      <TR key={`${item.employeeId}-${item.attendanceDate}`} {...(absent ? {} : { className: 'cursor-pointer', onClick: () => requestEditor(item) })}>
                        <TD><span className="font-medium">{item.employeeName}</span><span className="ms-2 tabular text-muted">{item.employeeCode}</span></TD>
                        <TD className="text-muted">{item.branchName}</TD>
                        <TD className="tabular">{item.attendanceDate}</TD>
                        <TD className="tabular whitespace-nowrap">{times(item)}</TD>
                        <TD numeric>{item.workedMinutes === null ? '—' : formatDuration(item.workedMinutes)}</TD>
                        <TD><SessionStateBadges item={item} /></TD>
                        <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                          {absent ? null : <RowMenu items={menu(item)} label={`إجراءات حضور ${item.employeeName}`} />}
                        </TD>
                      </TR>
                    );
                  })}
                </tbody>
              </DataTable>
              <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                {items.map((item) => {
                  const absent = item.checkInAt === null;
                  return (
                    <RowCard
                      key={`${item.employeeId}-${item.attendanceDate}`}
                      {...(absent ? {} : { onSelect: () => requestEditor(item), actions: <RowMenu items={menu(item)} label={`إجراءات حضور ${item.employeeName}`} /> })}
                      title={<>{item.employeeName} <span className="tabular text-muted">{item.employeeCode}</span></>}
                      badge={<SessionStateBadges item={item} />}
                      meta={(
                        <>
                          <p className="text-xs text-muted">{item.branchName} · <span className="tabular">{item.attendanceDate}</span></p>
                          <div className="text-xs tabular">{times(item)}</div>
                        </>
                      )}
                      aside={<p className="text-sm font-semibold tabular">{item.workedMinutes === null ? '—' : formatDuration(item.workedMinutes)}</p>}
                    />
                  );
                })}
              </ul>
              <Pager page={page} meta={query.data?.meta} onPage={list.setPage} />
            </>
          ) : null}
        </ListBody>
      </Card>
      {pendingUnlock ? (
        <ProtectedAreaUnlockDialog
          area="attendance-manual"
          title="فتح تعديل أوقات الحضور"
          onClose={() => setPendingUnlock(null)}
          onUnlocked={() => {
            const item = pendingUnlock;
            setPendingUnlock(null);
            if (item) openEditor(item);
          }}
        />
      ) : null}
    </div>
  );
}

const failureLabels = ATTENDANCE_FAILURE_LABELS;
const REVIEW_STATES = { pending: 'تحتاج مراجعة', approved: 'معتمدة', dismissed: 'مرفوضة نهائيًا' } as const;
const EVENT_LABELS = { check_in: 'حضور', check_out: 'انصراف' } as const;

function DeniedSection({ list }: { list: AttendanceList }) {
  const queryClient = useQueryClient();
  const formatters = useDisplayFormatters();
  const branchOptions = useBranchOptions();
  const { values, page } = list;
  const review = values.review in REVIEW_STATES ? values.review as keyof typeof REVIEW_STATES : '';
  const eventType = values.event in EVENT_LABELS ? values.event as AttendanceEventType : '';
  const suspicious = values.kind === 'true' ? true : values.kind === 'false' ? false : undefined;
  const { sort, onSort, params: sortParams } = useColumnSort(list, DENIED_ORDER);
  const params: AttendanceDeniedFilters = {
    ...commonParams(list),
    ...(review ? { approvalState: review } : {}),
    ...(eventType ? { eventType } : {}),
    ...(suspicious === undefined ? {} : { suspicious }),
    ...sortParams,
  };
  const query = useQuery({
    queryKey: attendanceQueryKeys.denied(params),
    queryFn: () => listAttendanceDeniedAttempts(params),
    retry: false,
    placeholderData: (previous) => previous,
  });
  const reviewMutation = useMutation<AttendanceSession | AttendanceDeniedAttempt, Error, { id: number; action: 'approve' | 'dismiss' }>({
    mutationFn: ({ id, action }: { id: number; action: 'approve' | 'dismiss' }) => action === 'approve' ? approveDeniedAttempt(id) : dismissDeniedAttempt(id),
    onSuccess: async () => {
      list.setPage(1);
      notifySuccess('تم حفظ المراجعة.');
      await invalidateAttendanceDependents(queryClient);
    },
    onError: (error: unknown) => notifyError(error),
  });
  const dateTime = (value: string) => formatters?.formatDateTime(value) ?? fallbackDateTime.format(new Date(value));
  const filters: FilterDef[] = [
    dateFilter(list, 'وقت المحاولة'),
    branchFilter(list, branchOptions),
    {
      kind: 'select', key: 'review', label: 'المراجعة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(REVIEW_STATES).map(([value, label]) => ({ value, label })),
      value: review, onChange: (value) => list.set({ review: value }),
    },
    {
      kind: 'select', key: 'event', label: 'نوع الحدث', icon: Clock3, allLabel: 'الحضور والانصراف',
      options: Object.entries(EVENT_LABELS).map(([value, label]) => ({ value, label })),
      value: eventType, onChange: (value) => list.set({ event: value }),
    },
    {
      kind: 'select', key: 'kind', label: 'نوع المحاولة', icon: ShieldAlert, allLabel: 'كل المحاولات',
      options: [{ value: 'true', label: 'مشتبه بها' }, { value: 'false', label: 'عادية' }],
      value: suspicious === undefined ? '' : String(suspicious), onChange: (value) => list.set({ kind: value }),
    },
  ];
  const filtered = Boolean(values.q || values.emp || values.branch || values.from || values.to || review || eventType || suspicious !== undefined);
  const clearAll = () => list.set({ q: '', emp: '', branch: '', from: '', to: '', review: '', event: '', kind: '' });
  const items = query.data?.items ?? [];
  const reviewCell = (item: AttendanceDeniedAttempt) => {
    const pending = !item.approvedAt && !item.dismissedAt;
    if (!pending) return <Badge variant={item.approvedAt ? 'success' : 'neutral'}>{item.approvedAt ? 'معتمدة' : 'مرفوضة نهائيًا'}</Badge>;
    return (
      <div className="flex flex-wrap items-center gap-1">
        {item.employeeId !== null ? (
          <Button size="sm" disabled={reviewMutation.isPending} onClick={() => reviewMutation.mutate({ id: item.id, action: 'approve' })}><Check className="size-4" aria-hidden />اعتماد</Button>
        ) : <span className="text-xs text-muted">تعذر تحديد الموظف؛ الرفض النهائي فقط.</span>}
        <Button variant="ghost" size="sm" disabled={reviewMutation.isPending} onClick={() => reviewMutation.mutate({ id: item.id, action: 'dismiss' })}><X className="size-4" aria-hidden />رفض نهائي</Button>
      </div>
    );
  };
  const distance = (item: AttendanceDeniedAttempt) => item.distanceMeters === null ? 'غير متاح'
    : <span className="tabular">{Math.round(item.distanceMeters)} م / {item.branchRadiusMeters} م</span>;
  return (
    <div className="space-y-4">
      <ListBar
        list={list} filters={filters} searchLabel="بحث في المحاولات المرفوضة" placeholder="اسم الموظف أو الكود"
        total={query.data?.meta.total} noun="محاولة" clearAll={clearAll}
        onReset={() => list.set({ branch: '', from: '', to: '', review: '', event: '', kind: '' })}
        quickViews={(
          <QuickViews views={[
            { key: 'suspicious', label: 'مشتبه بها', active: suspicious === true, onToggle: () => list.set({ kind: suspicious === true ? '' : 'true' }) },
          ]} />
        )}
      />
      <Card className="overflow-hidden">
        <ListBody query={query} filtered={filtered} columns={7} emptyIcon={ShieldAlert} emptyTitle="لا توجد محاولات مرفوضة" filteredTitle="لا توجد محاولات مرفوضة مطابقة" onClear={clearAll}>
          {items.length ? (
            <>
              <DataTable className="hidden lg:block">
                <THead>
                  <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">كود الموظف</TH>
                  <TH sortKey="event" sort={sort} onSort={onSort} firstDirection="asc">الحدث والمصدر</TH>
                  <TH sortKey="time" sort={sort} onSort={onSort}>الوقت</TH>
                  <TH sortKey="reason" sort={sort} onSort={onSort} firstDirection="asc">سبب الرفض</TH>
                  <TH sortKey="distance" sort={sort} onSort={onSort}>الموقع</TH>
                  <TH>الحالة</TH>
                  <TH>المراجعة</TH>
                </THead>
                <tbody>
                  {items.map((item) => (
                    <TR key={item.id}>
                      <TD className="tabular">{item.claimedEmployeeCode}</TD>
                      <TD><div>{EVENT_LABELS[item.eventType]}</div><div className="text-xs text-muted">{item.source === 'personal_device' ? 'هاتف شخصي' : 'هاتف الفرع'}</div></TD>
                      <TD className="tabular whitespace-nowrap">{dateTime(item.occurredAt)}</TD>
                      <TD>{failureLabels[item.failureReason] ?? 'سبب الرفض غير متاح'}</TD>
                      <TD>{distance(item)}</TD>
                      <TD>{item.suspicious ? <Badge variant="danger">مشتبه بها</Badge> : <Badge variant="warning">مرفوضة</Badge>}</TD>
                      <TD>{reviewCell(item)}</TD>
                    </TR>
                  ))}
                </tbody>
              </DataTable>
              <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                {items.map((item) => (
                  <RowCard
                    key={item.id}
                    title={<>كود <span className="tabular">{item.claimedEmployeeCode}</span> · {EVENT_LABELS[item.eventType]}</>}
                    badge={item.suspicious ? <Badge variant="danger">مشتبه بها</Badge> : <Badge variant="warning">مرفوضة</Badge>}
                    meta={(
                      <>
                        <p className="text-xs text-muted tabular">{dateTime(item.occurredAt)} · {item.source === 'personal_device' ? 'هاتف شخصي' : 'هاتف الفرع'}</p>
                        <p className="text-xs text-muted">{failureLabels[item.failureReason] ?? 'سبب الرفض غير متاح'} · {distance(item)}</p>
                      </>
                    )}
                    actions={reviewCell(item)}
                  />
                ))}
              </ul>
              <Pager page={page} meta={query.data?.meta} onPage={list.setPage} />
            </>
          ) : null}
        </ListBody>
      </Card>
    </div>
  );
}

function ManualSection() {
  const queryClient = useQueryClient();
  const [eventType, setEventType] = useState<AttendanceEventType>('check_in');
  const [employeeId, setEmployeeId] = useState('');
  const [occurredAt, setOccurredAt] = useState('');
  const [completeSession, setCompleteSession] = useState(false);
  const [checkOutAt, setCheckOutAt] = useState('');
  const historical = eventType === 'check_in' && completeSession;
  const [success, setSuccess] = useState<string | null>(null);
  const employees = useQuery({ queryKey: ['employees', 'attendance-manual-options'], queryFn: () => fetchAllPages((page) => listEmployees({ page })), retry: false });
  const mutation = useMutation({
    mutationFn: () => {
      const iso = cairoLocalDateTimeToIso(occurredAt);
      if (!iso || !employeeId) throw new Error('FORM_INVALID');
      if (historical) {
        const end = cairoLocalDateTimeToIso(checkOutAt);
        if (!end || Date.parse(end) <= Date.parse(iso) || Date.parse(end) - Date.parse(iso) > 16 * 60 * 60_000) throw new Error('FORM_INVALID');
        return manualAttendanceSession({ employeeId: Number(employeeId), checkInAt: iso, checkOutAt: end });
      }
      return manualAttendance(eventType, { employeeId: Number(employeeId), occurredAt: iso });
    },
    onSuccess: async (value) => {
      setSuccess(`${eventType === 'check_in' ? 'تم تسجيل الحضور' : 'تم تسجيل الانصراف'} للموظف ${value.employeeName}`);
      notifySuccess('تم التسجيل اليدوي.');
      await invalidateAttendanceDependents(queryClient);
    },
    onError: (error: unknown) => notifyError(error),
  });
  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_19rem]">
    <Card className="p-5"><div className="mb-5 flex gap-2" role="tablist" aria-label="نوع التسجيل اليدوي"><Button id="manual-tab-check-in" role="tab" aria-selected={eventType === 'check_in'} aria-controls="manual-event-form" tabIndex={eventType === 'check_in' ? 0 : -1} variant={eventType === 'check_in' ? 'primary' : 'secondary'} onKeyDown={(event) => handleRtlTabKey(event, 0, attendanceEventTypes, (next) => { setEventType(next); setSuccess(null); })} onClick={() => { setEventType('check_in'); setSuccess(null); }}><UserCheck className="size-4" aria-hidden />تسجيل حضور</Button><Button id="manual-tab-check-out" role="tab" aria-selected={eventType === 'check_out'} aria-controls="manual-event-form" tabIndex={eventType === 'check_out' ? 0 : -1} variant={eventType === 'check_out' ? 'primary' : 'secondary'} onKeyDown={(event) => handleRtlTabKey(event, 1, attendanceEventTypes, (next) => { setEventType(next); setSuccess(null); })} onClick={() => { setEventType('check_out'); setSuccess(null); }}><UserRoundX className="size-4" aria-hidden />تسجيل انصراف</Button></div>
      <form id="manual-event-form" role="tabpanel" aria-labelledby={eventType === 'check_in' ? 'manual-tab-check-in' : 'manual-tab-check-out'} className="space-y-4" onSubmit={(event) => { event.preventDefault(); setSuccess(null); mutation.mutate(); }}>
        <fieldset disabled={mutation.isPending} className="space-y-4">
        {eventType === 'check_in' ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={completeSession} onChange={(event) => setCompleteSession(event.target.checked)} />تسجيل جلسة سابقة مكتملة</label> : null}
        <Field label="الموظف" htmlFor="manual-employee" required>{employees.isError ? <div role="alert" className="text-sm text-danger">تعذر تحميل الموظفين. <button type="button" className="underline" onClick={() => void employees.refetch()}>إعادة المحاولة</button></div> : <Select id="manual-employee" aria-label="الموظف" required value={employeeId} onChange={(event) => setEmployeeId(event.target.value)} ><option value="">اختر الموظف</option>{(employees.data ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.employeeCode} — {employee.fullName}</option>)}</Select>}</Field>
        <Field label="وقت الحدث بتوقيت القاهرة" htmlFor="manual-time" required><Input id="manual-time" aria-label="وقت الحدث بتوقيت القاهرة" type="datetime-local" required value={occurredAt} onChange={(event) => setOccurredAt(event.target.value)} /></Field>
        {historical ? <>
          <Field label="وقت الانصراف بتوقيت القاهرة" htmlFor="manual-session-end" required><Input id="manual-session-end" aria-label="وقت الانصراف بتوقيت القاهرة" type="datetime-local" required value={checkOutAt} onChange={(event) => setCheckOutAt(event.target.value)} /></Field>
          <p className="text-sm text-muted">وقت الحدث هو وقت الحضور السابق. تُحفظ الجلسة مكتملة دون تغيير حضور الموظف المفتوح الآن.</p>
        </> : null}
        {mutation.error ? <p role="alert" className="text-sm text-danger">{mutation.error instanceof ApiError ? mutation.error.message : 'اختر الموظف وأدخل وقتًا صالحًا بتوقيت القاهرة.'}</p> : null}
        {success ? <p role="status" className="rounded-control bg-success-soft px-3 py-2 text-sm text-success">{success}</p> : null}
        <Button type="submit" disabled={!employeeId || !occurredAt || (historical && !checkOutAt) || mutation.isPending}>{historical ? 'حفظ الجلسة السابقة' : eventType === 'check_in' ? 'تسجيل حضور يدوي' : 'تسجيل انصراف يدوي'}</Button>
        </fieldset>
      </form>
    </Card>
    <aside className="rounded-card border border-line bg-brand p-5 text-paper"><Clock3 className="mb-5 size-6" aria-hidden /><h2 className="text-lg font-semibold">استثناء إداري موثّق</h2><p className="mt-2 text-sm leading-7 text-paper/70">التسجيل اليدوي يتجاوز تحقق الموظف والجهاز والموقع، لكنه يخضع لكل قواعد الجلسات والتوقيت ويُحفظ في سجل التدقيق.</p></aside>
  </div>;
}

const ABSENCE_STATES = { absence: 'غياب', weekly_day_off: 'يوم راحة' } as const;

function AbsenceBadges({ item }: { item: { status: string; withoutPermissionAt?: string | null } }) {
  return (
    <div className="flex flex-wrap gap-1">
      <Badge variant={item.status === 'absence' ? 'danger' : 'success'}>{item.status === 'absence' ? 'غياب' : 'يوم راحة'}</Badge>
      {item.withoutPermissionAt ? <Badge variant="danger">بدون إذن</Badge> : null}
    </div>
  );
}

function AbsenceSection({ list }: { list: AttendanceList }) {
  const branchOptions = useBranchOptions();
  const { values, page } = list;
  const status = values.status in ABSENCE_STATES ? values.status as NonNullable<ListWeeklyDayRecordsParams['status']> : '';
  const { sort, onSort, params: sortParams } = useColumnSort(list, ABSENCE_ORDER);
  const params = { ...commonParams(list), ...(status ? { status } : {}), ...sortParams };
  const query = useQuery({
    queryKey: ['weekly-day-off', 'attendance-page', params],
    queryFn: () => listWeeklyDayRecords(params),
    retry: false,
    placeholderData: (previous) => previous,
  });
  const filters: FilterDef[] = [
    dateFilter(list),
    branchFilter(list, branchOptions),
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'الغياب وأيام الراحة',
      options: Object.entries(ABSENCE_STATES).map(([value, label]) => ({ value, label })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
  ];
  const filtered = Boolean(values.q || values.emp || values.branch || values.from || values.to || status);
  const clearAll = () => list.set({ q: '', emp: '', branch: '', from: '', to: '', status: '' });
  const items = query.data?.items ?? [];
  return (
    <div className="space-y-4">
      <ListBar
        list={list} filters={filters} searchLabel="بحث في سجل الغياب" placeholder="اسم الموظف أو الكود"
        total={query.data?.meta.total} noun="سجل" clearAll={clearAll}
        onReset={() => list.set({ branch: '', from: '', to: '', status: '' })}
        quickViews={(
          <QuickViews views={[
            { key: 'absence', label: 'غياب', active: status === 'absence', onToggle: () => list.set({ status: status === 'absence' ? '' : 'absence' }) },
            { key: 'off', label: 'أيام الراحة', active: status === 'weekly_day_off', onToggle: () => list.set({ status: status === 'weekly_day_off' ? '' : 'weekly_day_off' }) },
          ]} />
        )}
      />
      <Card className="overflow-hidden">
        <ListBody query={query} filtered={filtered} columns={5} emptyIcon={AlertTriangle} emptyTitle="لا توجد سجلات غياب أو أيام راحة" filteredTitle="لا توجد سجلات مطابقة" onClear={clearAll}>
          {items.length ? (
            <>
              <DataTable className="hidden lg:block">
                <THead>
                  <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                  <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                  <TH sortKey="date" sort={sort} onSort={onSort}>التاريخ</TH>
                  <TH sortKey="status" sort={sort} onSort={onSort} firstDirection="asc">الحالة</TH>
                  <TH numeric sortKey="required" sort={sort} onSort={onSort}>الدقائق المطلوبة</TH>
                </THead>
                <tbody>
                  {items.map((item) => (
                    <TR key={item.id}>
                      <TD><span className="font-medium">{item.employeeName}</span><span className="ms-2 tabular text-muted">{item.employeeCode}</span></TD>
                      <TD className="text-muted">{item.branchName}</TD>
                      <TD className="tabular">{item.attendanceDate}</TD>
                      <TD><AbsenceBadges item={item} /></TD>
                      <TD numeric>{formatDuration(item.requiredMinutes)}</TD>
                    </TR>
                  ))}
                </tbody>
              </DataTable>
              <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                {items.map((item) => (
                  <RowCard
                    key={item.id}
                    title={<>{item.employeeName} <span className="tabular text-muted">{item.employeeCode}</span></>}
                    badge={<AbsenceBadges item={item} />}
                    meta={<p className="text-xs text-muted">{item.branchName} · <span className="tabular">{item.attendanceDate}</span></p>}
                    aside={<p className="text-sm tabular">{formatDuration(item.requiredMinutes)}</p>}
                  />
                ))}
              </ul>
              <Pager page={page} meta={query.data?.meta} onPage={list.setPage} />
            </>
          ) : null}
        </ListBody>
      </Card>
    </div>
  );
}

export function AdminAttendanceView() {
  const list = useListState(LIST_DEFAULTS);
  const section = (sectionIds as readonly string[]).includes(list.values.tab) ? list.values.tab as Section : 'sessions';
  const [pendingSection, setPendingSection] = useState<Section | null>(null);
  /** Bumped after an unlock so a protected tab opened from the address re-checks its lock. */
  const [, setUnlocks] = useState(0);
  const area = protectedArea(section);
  const locked = area !== null && !isProtectedAreaUnlocked(area);
  const go = (next: Section) => {
    if (next !== section) list.set({ ...CLEAR_ALL, tab: next });
  };
  const selectSection = (next: Section) => {
    const nextArea = protectedArea(next);
    if (nextArea && !isProtectedAreaUnlocked(nextArea)) {
      setPendingSection(next);
      return;
    }
    go(next);
  };
  return (
    <section className="space-y-6">
      <PageHeader
        title="الحضور والغياب"
        description="راجع الجلسات والمحاولات المرفوضة، وسجّل الاستثناءات الإدارية وصحّح الخروج التلقائي من مكان واحد."
      />
      <div role="tablist" aria-label="أقسام الحضور" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
        {sections.map((item, index) => (
          <button
            key={item.id}
            id={tabId(item.id)}
            type="button"
            role="tab"
            aria-selected={section === item.id}
            aria-controls={panelId(item.id)}
            tabIndex={section === item.id ? 0 : -1}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium ${section === item.id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}
            onKeyDown={(event) => handleRtlTabKey(event, index, sectionIds, selectSection)}
            onClick={() => selectSection(item.id)}
          >
            <item.icon className="size-4" aria-hidden />
            {item.label}
          </button>
        ))}
      </div>
      <section id={panelId(section)} role="tabpanel" aria-labelledby={tabId(section)}>
        {locked ? (
          <Card>
            <ListEmpty
              variant="empty"
              icon={ShieldAlert}
              title="هذا القسم محمي"
              description="أدخل كلمة مرور الوصول لعرضه."
            />
            <div className="flex justify-center pb-6">
              <Button onClick={() => setPendingSection(section)}>فتح القسم</Button>
            </div>
          </Card>
        ) : section === 'sessions' ? <SessionSection list={list} />
          : section === 'denied' ? <DeniedSection list={list} />
            : section === 'manual' ? <ManualSection />
              : <AbsenceSection list={list} />}
      </section>
      {pendingSection ? (
        <ProtectedAreaUnlockDialog
          area={protectedArea(pendingSection) ?? 'attendance-manual'}
          title={pendingSection === 'manual' ? 'فتح تسجيل يدوي' : 'فتح الغياب وأيام الراحة'}
          onClose={() => setPendingSection(null)}
          onUnlocked={() => {
            go(pendingSection);
            setPendingSection(null);
            setUnlocks((count) => count + 1);
          }}
        />
      ) : null}
    </section>
  );
}
