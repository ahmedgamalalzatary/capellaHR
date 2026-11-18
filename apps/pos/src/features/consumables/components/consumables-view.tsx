'use client';

import { BatchPicker, BatchExpiry } from '@/features/products';
import { isBatchSelectionComplete } from '@capella/contracts';
import type { BatchSelection } from '@capella/contracts';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Circle, CircleDot, ClipboardCheck, Clock3, LoaderCircle, PackageOpen, User, UserRoundCog } from 'lucide-react';
import Link from 'next/link';
import { type ReactNode, type SetStateAction, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  cairoToday,
  Card,
  type ColumnSort,
  DataTable,
  type FilterDef,
  FilterMenu,
  type FilterTag,
  FilterTags,
  filterTags,
  Input,
  LIST_PAGE_SIZE,
  ListEmpty,
  type ListState,
  ListToolbar,
  Modal,
  PageHeader,
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  SearchInput,
  Select,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError, Notice } from '@/components/feedback/notice';
import { BranchRequired } from '@/components/shell/branch-picker';
import { useCanEdit, useSession } from '@/features/auth';
import { listBookingEmployeeOptions } from '@/features/bookings';
import { QueueReassignmentDialog } from '@/features/sales';
import { usePageBranch } from '@/hooks/use-branches';
import { notifyError, notifySuccess } from '@/lib/notify';
import { listAllProducts } from '@/features/products';
import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';
import {
  configureConsumable, listConsumableBalances, listConsumableServices,
  recordServiceConsumptions, transferConsumableStock, updateServiceExecutionStatus, type ConsumableBalance,
  type ConsumableBalanceOrderBy, type ConsumableServiceExecution, type ConsumableServiceOrderBy,
} from '../api/consumables-api';

type Tab = 'status' | 'consumables' | 'stock';
type Usage = { batches?: BatchSelection[] | undefined; productId: number | ''; quantity: string };
const emptyUsages = (): Usage[] => [{ productId: '', quantity: '' }];
const errorText = (error: unknown) => error instanceof ApiError || error instanceof Error
  ? error.message : 'تعذر تنفيذ العملية.';

/**
 * Everything the page keeps in the address (D5). The tabs share one search box and
 * page; changing tab clears the filters because each tab filters different things.
 * `cashierSessionId` arrives from a shift report and narrows the services to it.
 */
const LIST_DEFAULTS: Readonly<Record<
  'tab' | 'q' | 'status' | 'recorded' | 'employee' | 'from' | 'to' | 'dir' | 'sort' | 'cashierSessionId',
  string
>> = {
  tab: 'status',
  q: '',
  status: '',
  recorded: '',
  employee: '',
  from: '',
  to: '',
  /** Sort column and direction; empty is each tab's default (services newest first, balances by name). */
  sort: '',
  dir: '',
  cashierSessionId: '',
};
type ListKey = keyof typeof LIST_DEFAULTS;
const FILTER_KEYS: readonly ListKey[] = ['status', 'recorded', 'employee', 'from', 'to', 'cashierSessionId'];
const SEARCH_AND_FILTER_KEYS: readonly ListKey[] = ['q', ...FILTER_KEYS];
const TABS: readonly Tab[] = ['status', 'consumables', 'stock'];
const SERVICE_ORDER_KEYS: readonly ConsumableServiceOrderBy[] = ['createdAt', 'queueNumber', 'clientName', 'employeeName', 'invoiceNumber'];
const BALANCE_ORDER_KEYS: readonly ConsumableBalanceOrderBy[] = ['name', 'sellable', 'consumable'];

/** What Reception sees in place of the status buttons. */
const serviceStatusLabel: Record<ConsumableServiceExecution['status'], string> = {
  pending: 'لم تبدأ', in_progress: 'قيد التنفيذ', completed: 'تمت', overdue: 'متأخرة', canceled: 'ملغاة',
};
const serviceStatusTone = (status: ConsumableServiceExecution['status']) => (
  status === 'completed' ? 'success' : status === 'overdue' || status === 'canceled' ? 'warning' : 'neutral'
);
/** The statuses a front-desk list can be narrowed to (cancelled services never show here). */
const STATUS_FILTER = ['pending', 'in_progress', 'overdue', 'completed'] as const;

const formatTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit' });
const formatDay = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short' });
const cairoDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit' });

/** Today's services show the time only; older ones add the day. */
function QueuedAt({ at }: { at: string }) {
  const date = new Date(at);
  const today = cairoDay.format(date) === cairoToday();
  return (
    <time dateTime={at} className="block tabular">
      <span className="font-medium text-ink">{formatTime.format(date)}</span>
      {today ? null : <span className="block text-xs text-muted">{formatDay.format(date)}</span>}
    </time>
  );
}

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium ${active ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}>{children}</button>;
}

const clientLabel = (item: ConsumableServiceExecution) => item.clientName ?? item.clientPhone ?? 'عميل';

const recordedBadge = (item: ConsumableServiceExecution) => (
  <Badge variant={item.consumptionRecorded ? 'success' : 'warning'}>{item.consumptionRecorded ? 'مسجلة' : 'لم تسجل'}</Badge>
);
const statusBadge = (item: ConsumableServiceExecution) => (
  <Badge variant={serviceStatusTone(item.status)}>{serviceStatusLabel[item.status]}</Badge>
);

interface ServiceActions {
  canEdit: boolean;
  canReassign: boolean;
  isAdmin: boolean;
  statusPending: boolean;
  onStatus: (item: ConsumableServiceExecution, status: 'pending' | 'in_progress' | 'completed') => void;
  onReassign: (item: ConsumableServiceExecution) => void;
}

/**
 * A service's actions: "تمت" sits beside the row as its own button, the other steps
 * (the current one ticked) and the employee change stay behind "⋯". Reception only
 * gets the employee change, on unfinished services; a finished service can be moved
 * by an admin only. Renders nothing when the viewer has no action on the row.
 */
function ServiceMenu({ item, canEdit, canReassign, isAdmin, statusPending, onStatus, onReassign }: ServiceActions & { item: ConsumableServiceExecution }) {
  const open = item.status !== 'completed' && item.status !== 'canceled';
  const canStep = canEdit && open;
  const steps: RowMenuItem[] = canStep ? [
    { label: 'لم تبدأ', icon: Circle, current: item.status === 'pending', disabled: statusPending, onSelect: () => { if (item.status !== 'pending') onStatus(item, 'pending'); } },
    { label: 'قيد التنفيذ', icon: LoaderCircle, current: item.status === 'in_progress', disabled: statusPending, onSelect: () => { if (item.status !== 'in_progress') onStatus(item, 'in_progress'); } },
  ] : [];
  const canMove = item.status === 'completed' ? isAdmin && canEdit : open && canReassign;
  const items: RowMenuItem[] = [
    ...steps,
    ...(canMove ? [{ label: 'تغيير الموظف', icon: UserRoundCog, separated: steps.length > 0, onSelect: () => onReassign(item) }] : []),
  ];
  if (!canStep && !items.length) return null;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {canStep ? (
        <Button size="sm" variant="secondary" disabled={statusPending} aria-label={`تمت خدمة الدور ${item.queueNumber}`} onClick={() => onStatus(item, 'completed')}>
          <CheckCircle2 className="size-4" aria-hidden />تمت
        </Button>
      ) : null}
      {items.length ? <RowMenu items={items} label={`إجراءات خدمة الدور ${item.queueNumber}`} /> : null}
    </span>
  );
}

function Paging({ page, total, totalPages, onPage }: { page: number; total: number | undefined; totalPages: number; onPage: (page: number) => void }) {
  return (
    <SmartPagination
      page={page}
      totalPages={totalPages}
      onPage={onPage}
      {...(total === undefined ? {} : {
        summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
      })}
    />
  );
}

/**
 * The two service tabs. "حالة الخدمات" moves each service through its steps; "تسجيل
 * المستهلكات" lists finished services so the products they used can be recorded,
 * several identical services at once.
 */
function ServicesPanel({ list, mode, branchId, ready, isAdmin, canEdit, canReassign, selected, onToggle, onReassign, statusPending, onStatus }: {
  list: ListState<ListKey>;
  mode: 'status' | 'consumables';
  branchId: number | undefined;
  ready: boolean;
  isAdmin: boolean;
  canEdit: boolean;
  canReassign: boolean;
  selected: number[];
  onToggle: (item: ConsumableServiceExecution) => void;
  onReassign: (item: ConsumableServiceExecution) => void;
  statusPending: boolean;
  onStatus: (item: ConsumableServiceExecution, status: 'pending' | 'in_progress' | 'completed') => void;
}) {
  const { values, page } = list;
  const selectable = mode === 'consumables' && canEdit;
  const status = mode === 'status' && (STATUS_FILTER as readonly string[]).includes(values.status)
    ? values.status as (typeof STATUS_FILTER)[number] : '';
  const recorded = mode === 'consumables' && (values.recorded === 'recorded' || values.recorded === 'unrecorded') ? values.recorded : '';
  const employeeId = /^\d+$/.test(values.employee) ? Number(values.employee) : undefined;
  const cashierSessionId = /^\d+$/.test(values.cashierSessionId) ? Number(values.cashierSessionId) : undefined;
  const chosenDir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const orderBy = (SERVICE_ORDER_KEYS as readonly string[]).includes(values.sort) ? values.sort as ConsumableServiceOrderBy : undefined;
  // Neutral (no column chosen) is the API default: newest first.
  const sort: ColumnSort | null = orderBy && chosenDir ? { key: orderBy, direction: chosenDir } : null;
  const search = values.q.trim();
  const params = {
    ...(branchId === undefined ? {} : { branchId }),
    status: mode === 'consumables' ? 'completed' : status || 'operational',
    ...(recorded ? { consumptionStatus: recorded } : {}),
    ...(employeeId === undefined ? {} : { employeeId }),
    ...(cashierSessionId === undefined ? {} : { cashierSessionId }),
    ...(search ? { search } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(sort ? { orderBy: sort.key as ConsumableServiceOrderBy, dir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const services = useQuery({
    queryKey: ['consumables-services', params],
    queryFn: () => listConsumableServices(params),
    enabled: ready,
    placeholderData: (previous) => previous,
  });
  const employees = useQuery({
    queryKey: ['consumables-employee-options', branchId],
    queryFn: () => listBookingEmployeeOptions(branchId),
    enabled: ready,
    staleTime: 5 * 60_000,
  });

  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    mode === 'status' ? {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: STATUS_FILTER.map((value) => ({ value, label: serviceStatusLabel[value] })),
      value: status, onChange: (value) => list.set({ status: value }),
    } : {
      kind: 'select', key: 'recorded', label: 'المستهلكات', icon: ClipboardCheck, allLabel: 'الكل',
      options: [{ value: 'unrecorded', label: 'لم تسجل' }, { value: 'recorded', label: 'مسجلة' }],
      value: recorded, onChange: (value) => list.set({ recorded: value }),
    },
    {
      kind: 'select', key: 'employee', label: 'الموظف', icon: User, allLabel: 'كل الموظفين',
      options: (employees.data ?? []).map((employee) => ({ value: String(employee.id), label: employee.name })),
      value: employeeId === undefined ? '' : String(employeeId),
      onChange: (value) => list.set({ employee: value }),
      disabled: !employees.isSuccess,
      disabledHint: employees.isError ? 'تعذر التحميل' : 'جارٍ التحميل…',
    },
  ];
  const clearAll = () => list.reset(SEARCH_AND_FILTER_KEYS);
  const tags: FilterTag[] = [
    ...filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) }),
    ...(cashierSessionId === undefined ? [] : [{
      key: 'session', label: `الوردية #${cashierSessionId}`, onRemove: () => list.set({ cashierSessionId: '' }),
    }]),
  ];
  const today = cairoToday();
  const todayOnly = values.from === today && values.to === today;
  const todayView = {
    key: 'today', label: 'اليوم', active: todayOnly,
    onToggle: () => list.set(todayOnly ? { from: '', to: '' } : { from: today, to: today }),
  };
  const quickViews = mode === 'status' ? [
    todayView,
    { key: 'in-progress', label: 'قيد التنفيذ', active: status === 'in_progress', onToggle: () => list.set({ status: status === 'in_progress' ? '' : 'in_progress' }) },
    { key: 'overdue', label: 'متأخرة', active: status === 'overdue', onToggle: () => list.set({ status: status === 'overdue' ? '' : 'overdue' }) },
  ] : [
    { key: 'unrecorded', label: 'لم تسجل', active: recorded === 'unrecorded', onToggle: () => list.set({ recorded: recorded === 'unrecorded' ? '' : 'unrecorded' }) },
    todayView,
  ];
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const items = services.data?.items ?? [];
  const total = services.data?.meta.total;
  const actions: ServiceActions = { canEdit, canReassign, isAdmin, statusPending, onStatus, onReassign };

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ListToolbar
          search={(
            <SearchInput
              shortcut
              label="بحث في الخدمات"
              placeholder="عميل، هاتف، فاتورة، خدمة أو موظف"
              value={values.q}
              onChange={(q) => list.set({ q })}
              className="basis-64"
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.reset(FILTER_KEYS)} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="خدمة"
        />
        <QuickViews views={quickViews} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {services.isError ? <LoadError message="تعذر تحميل خدمات العملاء." onRetry={() => void services.refetch()} /> : null}

      <Card className="overflow-hidden">
        {services.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل خدمات العملاء…" />
        ) : items.length === 0 ? (
          services.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد خدمات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={mode === 'status' ? Clock3 : CheckCircle2}
              title={mode === 'status' ? 'لا توجد خدمات' : 'لا توجد خدمات مكتملة'}
              description={mode === 'status' ? 'كل خدمة تُباع في فاتورة تظهر هنا حتى تنتهي.' : 'الخدمات التي تنتهي تظهر هنا لتسجيل ما استُهلك فيها.'}
            />
          )
        ) : (
          <div aria-busy={services.isFetching} className={services.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                {selectable ? <TH><span className="sr-only">اختيار</span></TH> : null}
                <TH sortKey="createdAt" sort={sort} onSort={onSort}>الوقت</TH>
                <TH sortKey="queueNumber" sort={sort} onSort={onSort} firstDirection="asc">الدور</TH>
                <TH>الخدمة</TH>
                <TH sortKey="clientName" sort={sort} onSort={onSort} firstDirection="asc">العميل</TH>
                <TH sortKey="employeeName" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="invoiceNumber" sort={sort} onSort={onSort}>الفاتورة</TH>
                <TH>{mode === 'status' ? 'الحالة' : 'المستهلكات'}</TH>
              </THead>
              <tbody>
                {items.map((item) => {
                  const canPick = selectable && !item.consumptionRecorded;
                  const checked = selected.includes(item.id);
                  return (
                    <TR
                      key={item.id}
                      aria-selected={selectable ? checked : undefined}
                      className={canPick ? `cursor-pointer ${checked ? 'bg-gold-soft/60' : ''}` : undefined}
                      onClick={canPick ? () => onToggle(item) : undefined}
                    >
                      {selectable ? (
                        <TD>
                          {canPick ? (
                            <input
                              type="checkbox"
                              className="size-4 accent-brand"
                              aria-label={`اختيار الخدمة ${item.queueNumber}`}
                              checked={checked}
                              onClick={(event) => event.stopPropagation()}
                              onChange={() => onToggle(item)}
                            />
                          ) : null}
                        </TD>
                      ) : null}
                      <TD><QueuedAt at={item.createdAt} /></TD>
                      <TD><Badge variant={item.status === 'overdue' ? 'warning' : 'neutral'}>{item.queueNumber}</Badge></TD>
                      <TD className="font-medium"><span className="block max-w-52 truncate">{item.serviceName}</span></TD>
                      <TD>
                        <span className="block max-w-44 truncate">{clientLabel(item)}</span>
                        {item.clientName && item.clientPhone ? <span className="block text-end text-xs text-muted tabular" dir="ltr">{item.clientPhone}</span> : null}
                      </TD>
                      <TD>{item.employeeName ? <span className="block max-w-40 truncate">{item.employeeName}</span> : <span className="text-muted">—</span>}</TD>
                      <TD className="tabular">
                        <Link href={`/invoices/${item.invoiceId}`} onClick={(event) => event.stopPropagation()} className="font-medium text-gold-text underline-offset-4 hover:underline" dir="ltr">
                          {item.invoiceNumber}
                        </Link>
                      </TD>
                      <TD onClick={(event) => event.stopPropagation()}>
                        {mode === 'consumables' ? recordedBadge(item) : (
                          <div className="flex items-center justify-between gap-2">
                            {statusBadge(item)}
                            <ServiceMenu item={item} {...actions} />
                          </div>
                        )}
                      </TD>
                    </TR>
                  );
                })}
              </tbody>
            </DataTable>

            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((item) => {
                const canPick = selectable && !item.consumptionRecorded;
                const checked = selected.includes(item.id);
                return (
                  <RowCard
                    key={item.id}
                    className={checked ? 'border-brand ring-1 ring-brand' : ''}
                    {...(canPick ? { onSelect: () => onToggle(item) } : {})}
                    title={(
                      <span className="flex min-w-0 items-center gap-2">
                        {canPick ? <input type="checkbox" readOnly tabIndex={-1} aria-hidden className="size-4 shrink-0 accent-brand" checked={checked} /> : null}
                        <span className="tabular text-muted">#{item.queueNumber}</span>
                        <span className="truncate">{item.serviceName}</span>
                      </span>
                    )}
                    badge={mode === 'consumables'
                      ? recordedBadge(item)
                      : (
                        <span className="flex items-center gap-1">
                          {statusBadge(item)}
                          <ServiceMenu item={item} {...actions} />
                        </span>
                      )}
                    meta={(
                      <>
                        <p className="truncate text-ink">{clientLabel(item)}{item.employeeName ? <span className="text-muted"> · {item.employeeName}</span> : null}</p>
                        <p className="text-xs text-muted tabular">
                          {formatTime.format(new Date(item.createdAt))} · فاتورة <span dir="ltr">{item.invoiceNumber}</span>
                        </p>
                      </>
                    )}
                  />
                );
              })}
            </ul>

            <Paging page={page} total={total} totalPages={services.data?.meta.totalPages ?? 0} onPage={list.setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}

function CompletionPanel({ selected, balances, balancesError, onRetryBalances, branchId, onCompleted, onClose }: {
  selected: number[]; balances: ConsumableBalance[]; balancesError: boolean; onRetryBalances: () => void;
  branchId: number | undefined; onCompleted: () => Promise<void>; onClose: () => void;
}) {
  const [usages, rawSetUsages] = useState<Usage[]>(emptyUsages);
  const [noConsumables, setNoConsumables] = useState(false);
  const setUsages = (next: SetStateAction<Usage[]>) => rawSetUsages((current) => {
    const proposed = typeof next === 'function' ? next(current) : next;
    const ids = proposed.flatMap((row) => typeof row.productId === 'number' ? [row.productId] : []);
    return new Set(ids).size === ids.length ? proposed : current;
  });
  const usageErrors = usages.map((entry, index) => {
    if (entry.productId === '' && entry.quantity.trim() === '') return null;
    if (entry.productId === '') return `صف المستهلك ${index + 1}: اختر المنتج`;
    if (!Number.isFinite(Number(entry.quantity)) || Number(entry.quantity) <= 0) return `صف المستهلك ${index + 1}: أدخل كمية أكبر من صفر`;
    return null;
  });
  const validUsages = usages.filter((entry): entry is { productId: number; quantity: string; batches?: BatchSelection[] | undefined } => typeof entry.productId === 'number' && Number(entry.quantity) > 0);
  const validationError = usageErrors.filter(Boolean).join('، ');
  const hasUsage = validUsages.length > 0 && !validationError && validUsages.every((usage) => isBatchSelectionComplete(usage.batches, usage.quantity));
  const complete = useMutation({
    mutationFn: () => recordServiceConsumptions({
      ...(branchId === undefined ? {} : { branchId }), serviceQueueEntryIds: selected,
      usages: noConsumables ? [] : validUsages, noConsumablesConfirmed: noConsumables,
    }),
    onSuccess: async () => { rawSetUsages(emptyUsages()); setNoConsumables(false); notifySuccess('تم حفظ المستهلكات.'); await onCompleted(); },
    onError: (error: unknown) => notifyError(error),
  });
  return <Modal title={`تسجيل مستهلكات ${selected.length} خدمة`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!complete.isPending) onClose(); }}>
    <p className="text-sm text-muted">سجّل الكمية المستخدمة لكل خدمة محددة. يمكن جمع الخدمات المتطابقة فقط.</p>
    {balancesError ? <LoadError message="تعذر تحميل قائمة المستهلكات." onRetry={onRetryBalances} /> : null}
    <label className="flex min-h-11 w-fit items-center gap-2 rounded-control border border-line px-3 text-sm"><input type="checkbox" className="size-4 accent-brand" checked={noConsumables} onChange={(event) => { setNoConsumables(event.target.checked); if (event.target.checked) rawSetUsages(emptyUsages()); }} />لم تُستخدم مستهلكات</label>
    {!noConsumables ? <div className="space-y-2">{usages.map((usage, index) => <div className="grid gap-2 sm:grid-cols-[minmax(12rem,1fr)_10rem_auto]" key={index}>
      <Select aria-label={`المستهلك ${index + 1}`} value={usage.productId} onChange={(event) => setUsages((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, productId: event.target.value ? Number(event.target.value) : '' } : row))}><option value="">اختر المستهلك</option>{balances.map((item) => <option key={item.productId} value={item.productId}>{item.productName} ({item.consumableQuantity} {item.unit})</option>)}</Select>
      <Input aria-label={index === 0 ? 'كمية المستهلك' : `كمية المستهلك ${index + 1}`} type="number" min="0.001" step="0.001" placeholder="الكمية" value={usage.quantity} onChange={(event) => setUsages((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row))} />
      {typeof usage.productId === 'number' ? <BatchPicker productId={usage.productId} branchId={branchId} quantity={usage.quantity || '0'} pool="consumable"
        available={balances.find((item) => item.productId === usage.productId)?.batches} selected={usage.batches}
        onChange={(batches) => setUsages((rows) => rows.map((row, rowIndex) => rowIndex === index ? { ...row, batches } : row))} /> : null}
      {usages.length > 1 ? <Button variant="ghost" onClick={() => setUsages((rows) => rows.filter((_, rowIndex) => rowIndex !== index))}>حذف</Button> : <span />}
    </div>)}<Button variant="secondary" onClick={() => setUsages((rows) => [...rows, { productId: '', quantity: '' }])}>إضافة مستهلك</Button></div> : <Notice tone="info">سيُحفظ أن الخدمة اكتملت دون استهلاك منتجات.</Notice>}
    {validationError && !noConsumables ? <FieldError>{validationError}</FieldError> : null}
    {complete.isError ? <FieldError>{errorText(complete.error)}</FieldError> : null}
    <div className="flex flex-wrap gap-2">
      <Button disabled={!selected.length || (!noConsumables && !hasUsage) || complete.isPending} onClick={() => complete.mutate()}>حفظ المستهلكات</Button>
      <Button variant="ghost" disabled={complete.isPending} onClick={onClose}>إلغاء</Button>
    </div>
  </Modal>;
}

/** Admin set-up: mark a product as a consumable, and move whole packages between sale and use. */
function StockActions({ branchId, allBalances, refresh, initialProductId }: {
  branchId: number | undefined; allBalances: ConsumableBalance[]; refresh: () => Promise<void>; initialProductId?: number | undefined;
}) {
  const [configProductId, setConfigProductId] = useState<number | ''>(initialProductId ?? '');
  const [configOpen, setConfigOpen] = useState(initialProductId !== undefined);
  const [transferOpen, setTransferOpen] = useState(false);
  const [unit, setUnit] = useState<'ml' | 'gm'>('ml'); const [packageSize, setPackageSize] = useState('');
  const [transferProductId, setTransferProductId] = useState<number | ''>(''); const [direction, setDirection] = useState<'reserve' | 'return'>('reserve'); const [packages, setPackages] = useState('1');
  const [transferBatches, setTransferBatches] = useState<BatchSelection[] | undefined>();
  const params = branchId === undefined ? {} : { branchId };
  const products = useQuery({ queryKey: ['consumables-products', branchId], queryFn: () => listAllProducts(params) });
  const configure = useMutation({ mutationFn: () => configureConsumable(Number(configProductId), { ...params, unit, packageSize }), onSuccess: async () => { setConfigOpen(false); notifySuccess('تم حفظ إعداد المستهلك.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const transfer = useMutation({ mutationFn: () => transferConsumableStock(Number(transferProductId), { ...params, direction, packages: Number(packages), ...(transferBatches === undefined ? {} : { batches: transferBatches }) }), onSuccess: async () => { setTransferOpen(false); notifySuccess('تم تنفيذ التحويل.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const pending = configure.isPending || transfer.isPending;
  return <>
    <Button variant="secondary" onClick={() => setConfigOpen(true)}>إعداد منتج كمستهلك</Button>
    <Button variant="secondary" onClick={() => setTransferOpen(true)}>تحويل عبوات كاملة</Button>
    {configOpen ? (
      <Modal title="إعداد منتج كمستهلك" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!pending) setConfigOpen(false); }}>
        <Select aria-label="منتج إعداد المستهلك" value={configProductId} onChange={(event) => setConfigProductId(event.target.value ? Number(event.target.value) : '')}><option value="">اختر المنتج</option>{products.data?.items.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</Select><div className="flex gap-2"><Select aria-label="وحدة المستهلك" value={unit} onChange={(event) => setUnit(event.target.value as 'ml' | 'gm')}><option value="ml">ml</option><option value="gm">gm</option></Select><Input aria-label="حجم العبوة" type="number" min="0.001" step="0.001" placeholder="حجم العبوة" value={packageSize} onChange={(event) => setPackageSize(event.target.value)} /></div>
        {configure.error ? <FieldError>{errorText(configure.error)}</FieldError> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!configProductId || !Number(packageSize) || pending} onClick={() => configure.mutate()}>حفظ الإعداد</Button>
          <Button variant="ghost" disabled={pending} onClick={() => setConfigOpen(false)}>إلغاء</Button>
        </div>
      </Modal>
    ) : null}
    {transferOpen ? (
      <Modal title="تحويل عبوات كاملة" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!pending) setTransferOpen(false); }}>
        <Select aria-label="منتج التحويل" value={transferProductId} onChange={(event) => { setTransferBatches(undefined); setTransferProductId(event.target.value ? Number(event.target.value) : ''); }}><option value="">اختر المستهلك</option>{allBalances.map((item) => <option key={item.productId} value={item.productId}>{item.productName}</option>)}</Select><div className="flex gap-2"><Select aria-label="اتجاه التحويل" value={direction} onChange={(event) => { setTransferBatches(undefined); setDirection(event.target.value as 'reserve' | 'return'); }}><option value="reserve">حجز من مخزون البيع</option><option value="return">إرجاع لمخزون البيع</option></Select><Input aria-label="عدد العبوات" type="number" min="1" step="1" value={packages} onChange={(event) => setPackages(event.target.value)} /></div>
        {typeof transferProductId === 'number' ? <BatchPicker productId={transferProductId} branchId={branchId} quantity={packages || '0'}
          pool={direction === 'reserve' ? 'stock' : 'return'} packageSize={allBalances.find((item) => item.productId === transferProductId)?.packageSize}
          available={allBalances.find((item) => item.productId === transferProductId)?.batches} selected={transferBatches} onChange={setTransferBatches} /> : null}
        {transfer.error ? <FieldError>{errorText(transfer.error)}</FieldError> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!transferProductId || !Number(packages) || pending} onClick={() => transfer.mutate()}>تنفيذ التحويل</Button>
          <Button variant="ghost" disabled={pending} onClick={() => setTransferOpen(false)}>إلغاء</Button>
        </div>
      </Modal>
    ) : null}
  </>;
}

const batchLines = (item: ConsumableBalance) => item.batches?.filter((batch) => batch.quantity > 0 || Number(batch.consumableQuantity) > 0) ?? [];

/** Consumable balances: what is reserved for use beside what is still on sale. */
function BalancesPanel({ list, branchId, ready }: { list: ListState<ListKey>; branchId: number | undefined; ready: boolean }) {
  const { values, page } = list;
  const orderBy = (BALANCE_ORDER_KEYS as readonly string[]).includes(values.sort) ? values.sort as ConsumableBalanceOrderBy : undefined;
  const orderDir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = orderBy && orderDir ? { key: orderBy, direction: orderDir } : null;
  const search = values.q.trim();
  const params = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(search ? { search } : {}),
    ...(sort ? { orderBy: sort.key as ConsumableBalanceOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const balances = useQuery({
    queryKey: ['consumables-balances', params],
    queryFn: () => listConsumableBalances(params),
    enabled: ready,
    placeholderData: (previous) => previous,
  });
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const items = balances.data?.items ?? [];
  const total = balances.data?.meta.total;

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في المستهلكات" placeholder="اسم المنتج" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          count={total}
          noun="منتج"
        />
        <FilterTags tags={filterTags([], { value: values.q, onClear: () => list.set({ q: '' }) })} onClearAll={() => list.set({ q: '' })} />
      </div>
      {balances.isError ? <LoadError message="تعذر تحميل أرصدة المستهلكات." onRetry={() => void balances.refetch()} /> : null}
      <Card className="overflow-hidden">
        {balances.isPending ? (
          <TableSkeleton columns={4} label="جارٍ تحميل المستهلكات…" />
        ) : items.length === 0 ? (
          balances.isError ? null : search ? (
            <ListEmpty variant="filtered" title="لا توجد مستهلكات مطابقة" onClear={() => list.set({ q: '' })} />
          ) : (
            <ListEmpty variant="empty" icon={PackageOpen} title="لا توجد مستهلكات بعد" description="اربط منتجًا كمستهلك ليظهر رصيده هنا." />
          )
        ) : (
          <div aria-busy={balances.isFetching} className={balances.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">المنتج</TH>
                <TH numeric sortKey="sellable" sort={sort} onSort={onSort}>مخزون البيع</TH>
                <TH numeric sortKey="consumable" sort={sort} onSort={onSort}>رصيد المستهلك</TH>
                <TH numeric>حجم العبوة</TH>
              </THead>
              <tbody>
                {items.map((item) => (
                  <TR key={item.productId}>
                    <TD>
                      <span className="font-medium">{item.productName}</span>
                      {batchLines(item).length ? (
                        <div className="mt-1 space-y-0.5 text-xs text-muted">
                          {batchLines(item).map((batch) => <p key={batch.batchId} className="tabular">#{batch.batchId} · <BatchExpiry expiryDate={batch.expiryDate} /> · {batch.quantity} عبوة / {batch.consumableQuantity} {item.unit}</p>)}
                        </div>
                      ) : null}
                    </TD>
                    <TD numeric>{item.sellableQuantity} <span className="text-xs text-muted">عبوة</span></TD>
                    <TD numeric className="font-semibold">{item.consumableQuantity} <span className="text-xs font-normal text-muted">{item.unit}</span></TD>
                    <TD numeric>{item.packageSize} <span className="text-xs text-muted">{item.unit}</span></TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((item) => (
                <RowCard
                  key={item.productId}
                  title={item.productName}
                  meta={(
                    <>
                      <p className="text-ink tabular">مخزون البيع {item.sellableQuantity} عبوة · العبوة {item.packageSize} {item.unit}</p>
                      {batchLines(item).map((batch) => <p key={batch.batchId} className="text-xs text-muted tabular">#{batch.batchId} · <BatchExpiry expiryDate={batch.expiryDate} /> · {batch.consumableQuantity} {item.unit}</p>)}
                    </>
                  )}
                  aside={<p className="text-sm font-semibold tabular">{item.consumableQuantity} {item.unit}</p>}
                />
              ))}
            </ul>
            <Paging page={page} total={total} totalPages={balances.data?.meta.totalPages ?? 0} onPage={list.setPage} />
          </div>
        )}
      </Card>
    </div>
  );
}

export function ConsumablesView() {
  const cache = useQueryClient(); const session = useSession();
  const { branchId, setBranchId, isAdmin, ready: branchReady } = usePageBranch();
  // Reception follows client services and stock; its one change is moving an unfinished service to another employee.
  const canEdit = useCanEdit();
  const isReception = session.data?.actor.type === 'reception';
  const canReassign = canEdit || isReception;
  const list = useListState(LIST_DEFAULTS);
  // Deep links from a product (?productId=&branchId=) open its consumable set-up once.
  const [deepLink] = useState(() => {
    const search = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
    return { branchId: Number(search?.get('branchId')) || undefined, productId: Number(search?.get('productId')) || undefined };
  });
  useEffect(() => {
    if (deepLink.branchId) setBranchId(deepLink.branchId);
    if (deepLink.productId) list.set({ tab: 'stock' });
    // Runs once: afterwards the top-bar branch and the address are the source of truth.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const tab: Tab = (TABS as readonly string[]).includes(list.values.tab) ? list.values.tab as Tab : 'status';
  const [selected, setSelected] = useState<number[]>([]);
  const [reassigning, setReassigning] = useState<ConsumableServiceExecution | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState<number>();
  const [selectionHint, setSelectionHint] = useState<string>();
  const [completionOpen, setCompletionOpen] = useState(false);
  const clearSelection = () => { setSelected([]); setSelectedServiceId(undefined); setSelectionHint(undefined); setCompletionOpen(false); };

  // A new branch or tab starts from a clean selection and an unfiltered list.
  const [scope, setScope] = useState({ branchId, tab });
  if (scope.branchId !== branchId || scope.tab !== tab) {
    setScope({ branchId, tab });
    setSelected([]); setSelectedServiceId(undefined); setSelectionHint(undefined); setCompletionOpen(false);
  }

  const ready = session.isSuccess && branchReady;
  // Cashiers are server-pinned to their session branch: never send a stored
  // admin branch on their queries or mutations.
  const params = !isAdmin || branchId === undefined ? {} : { branchId };
  const balanceOptions = useQuery({ queryKey: ['consumables-balance-options', branchId], queryFn: () => fetchAllPages((page) => listConsumableBalances({ ...params, page, pageSize: 100 }), (balance) => balance.productId), enabled: ready && (tab === 'consumables' || (tab === 'stock' && isAdmin)) });
  const refresh = async () => { await Promise.all([cache.invalidateQueries({ queryKey: ['product-batches'] }), cache.invalidateQueries({ queryKey: ['erp-products'] }), cache.invalidateQueries({ queryKey: ['consumables-balance-options'] }), cache.invalidateQueries({ queryKey: ['erp-reports'] }), cache.invalidateQueries({ queryKey: ['consumables-balances'] }), cache.invalidateQueries({ queryKey: ['consumables-services'] })]); };
  const statusMutation = useMutation({
    mutationFn: ({ item, status }: { item: ConsumableServiceExecution; status: 'pending' | 'in_progress' | 'completed' }) => updateServiceExecutionStatus({
      ...params, serviceQueueEntryIds: [item.id], status,
    }),
    onSuccess: async () => { notifySuccess('تم تحديث حالة الخدمة.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const changeTab = (next: Tab) => {
    if (next === tab) return;
    // Each tab filters different things, so a tab starts clean (the shift link included).
    list.set({ ...Object.fromEntries(SEARCH_AND_FILTER_KEYS.map((key) => [key, ''])), sort: '', dir: '', tab: next });
  };
  const toggle = (item: ConsumableServiceExecution) => setSelected((current) => {
    if (current.includes(item.id)) {
      setSelectionHint(undefined);
      if (current.length === 1) setSelectedServiceId(undefined);
      return current.filter((id) => id !== item.id);
    }
    if (selectedServiceId !== undefined && selectedServiceId !== item.serviceId) {
      setSelectionHint('يمكن تسجيل استهلاك خدمة واحدة في كل مرة. أزل الاختيار الحالي أولًا.');
      return current;
    }
    setSelectionHint(undefined);
    setSelectedServiceId(item.serviceId);
    return [...current, item.id];
  });
  const servicesPanel = (mode: 'status' | 'consumables') => (
    <ServicesPanel
      list={list}
      mode={mode}
      branchId={branchId}
      ready={ready}
      isAdmin={isAdmin}
      canEdit={canEdit}
      canReassign={canReassign}
      selected={selected}
      onToggle={toggle}
      onReassign={setReassigning}
      statusPending={statusMutation.isPending}
      onStatus={(item, status) => statusMutation.mutate({ item, status })}
    />
  );

  return <section className="space-y-5">
    <PageHeader
      title="خدمات العملاء والمستهلكات"
      description={canEdit ? 'تابع خدمات العملاء، سجّل استهلاكها، وأدر رصيد المنتجات المستخدمة.' : 'تابع خدمات العملاء ورصيد المنتجات المستخدمة.'}
      {...(isAdmin && tab === 'stock' && ready ? {
        actions: <StockActions branchId={branchId} allBalances={balanceOptions.data ?? []} refresh={refresh} initialProductId={deepLink.productId} />,
      } : {})}
    />
    <div role="tablist" aria-label="خدمات العملاء والمستهلكات" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
      <TabButton active={tab === 'status'} onClick={() => changeTab('status')}><Clock3 className="size-4" />حالة الخدمات</TabButton>
      <TabButton active={tab === 'consumables'} onClick={() => changeTab('consumables')}><CheckCircle2 className="size-4" />تسجيل المستهلكات</TabButton>
      <TabButton active={tab === 'stock'} onClick={() => changeTab('stock')}><PackageOpen className="size-4" />مخزون المستهلكات</TabButton>
    </div>
    {!session.isSuccess ? <LoadingState label="جارٍ التحقق من الجلسة…" />
      : !branchReady ? <BranchRequired what="خدمات العملاء والمستهلكات" />
        : tab === 'stock' ? <BalancesPanel list={list} branchId={branchId} ready={ready} />
          : <>
            {selectionHint && tab === 'consumables' ? <Notice tone="warning" role="status">{selectionHint}</Notice> : null}
            {servicesPanel(tab)}
          </>}
    {canEdit && tab === 'consumables' && selected.length && ready ? (
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-card border border-line bg-paper p-3 shadow-raised pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <span role="status" className="tabular me-auto text-sm font-medium text-ink">{`${selected.length} محددة`}</span>
        <Button variant="ghost" onClick={clearSelection}>إلغاء الاختيار</Button>
        <Button aria-label="تسجيل مستهلكات المحدد" onClick={() => setCompletionOpen(true)}>تسجيل المستهلكات</Button>
      </div>
    ) : null}
    {canEdit && tab === 'consumables' && selected.length && ready && completionOpen ? <CompletionPanel selected={selected} balances={balanceOptions.data ?? []} balancesError={balanceOptions.isError} onRetryBalances={() => void balanceOptions.refetch()} branchId={branchId} onCompleted={async () => { clearSelection(); await refresh(); }} onClose={() => setCompletionOpen(false)} /> : null}
    {canReassign && reassigning ? <QueueReassignmentDialog ticket={reassigning} isAdmin={isAdmin} {...(branchId === undefined ? {} : { branchId })} onClose={() => setReassigning(null)} onUpdated={() => { void refresh(); void cache.invalidateQueries({ queryKey: ['erp-sales'] }); void cache.invalidateQueries({ queryKey: ['erp-commissions'] }); void cache.invalidateQueries({ queryKey: ['erp-reports'] }); }} /> : null}
  </section>;
}
