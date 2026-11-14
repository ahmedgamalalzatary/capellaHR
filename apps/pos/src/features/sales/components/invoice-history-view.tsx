'use client';

import { useQuery } from '@tanstack/react-query';
import { CircleDot, Receipt, User, Wallet } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';

import {
  Badge,
  Button,
  buttonVariants,
  cairoToday,
  Card,
  type ColumnSort,
  DataTable,
  datePresets,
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
  SearchInput,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TotalsStrip,
  TR,
  useListState,
} from '@capella/ui';

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { Notice } from '@/components/feedback/notice';
import { useSession } from '@/features/auth';
import { listActiveEmployeeOptions } from '@/features/cashier-accounts';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { useBarcodeScanner } from '@/lib/barcode/use-barcode-scanner';
import { invoiceClientLabel } from '@/lib/client-label';

import { listInvoices } from '../api/sales-api';
import { salesQueryKeys } from '../query-keys';
import type { InvoiceHistoryItem } from '@capella/contracts';

import type {
  InvoiceHistoryFilterValues,
  InvoiceHistoryOrderBy,
  InvoiceHistoryStatusFilter,
} from './invoice-history-filters';

const formatCairoDate = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium' });
const formatCairoTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', timeStyle: 'short' });

const statusLabels = {
  completed: 'مكتملة',
  partially_refunded: 'مستردة جزئيًا',
  refunded: 'مستردة',
  voided: 'ملغاة',
} as const;

const statusTones = {
  completed: 'success',
  partially_refunded: 'warning',
  refunded: 'warning',
  voided: 'danger',
} as const;

type InvoiceStatus = Exclude<InvoiceHistoryStatusFilter, ''>;
const STATUS_KEYS = Object.keys(statusLabels) as InvoiceStatus[];
/** The server lists refundable invoices only, so these are the statuses the refunds list can show. */
const REFUNDABLE_STATUS_KEYS: readonly InvoiceStatus[] = ['completed', 'partially_refunded'];
const statusOptions = (keys: readonly InvoiceStatus[]) => keys.map((value) => ({ value, label: statusLabels[value] }));
const SETTLEMENT_KEYS = ['open', 'settled'] as const;
const SETTLEMENT_OPTIONS = [
  { value: 'open', label: 'عليها متبقي' },
  { value: 'settled', label: 'مسددة' },
];
const ORDER_KEYS: readonly InvoiceHistoryOrderBy[] = ['soldAt', 'total', 'balanceDue', 'invoiceNumber', 'clientName', 'employeeName'];

/** Everything this list keeps in the address (decision D5). */
const LIST_DEFAULTS: Readonly<Record<'q' | 'status' | 'settlement' | 'from' | 'to' | 'employee' | 'sort' | 'dir', string>> = {
  q: '',
  status: '',
  settlement: '',
  from: '',
  to: '',
  employee: '',
  // Empty is the default order: newest first.
  sort: '',
  dir: '',
};
const FILTER_KEYS = ['status', 'settlement', 'from', 'to', 'employee'] as const;
const SEARCH_AND_FILTER_KEYS = ['q', ...FILTER_KEYS] as const;

const oneOf = <T extends string>(value: string, allowed: readonly T[]): T | '' =>
  (allowed as readonly string[]).includes(value) ? (value as T) : '';

const invoiceHref = (invoiceId: number, branchId: number | undefined) =>
  `/invoices/${invoiceId}${branchId ? `?branchId=${branchId}` : ''}`;

const employeeNames = (employees: readonly { name: string }[]) => employees.map(({ name }) => name).join('، ');

export type InvoiceListMode = 'history' | 'refunds';

const MODE_TEXT = {
  history: {
    title: 'الفواتير',
    description: 'كل فواتير البيع في الفرع. افتح الفاتورة لعرضها أو إعادة طباعة إيصالها أو استردادها.',
    emptyTitle: 'لا توجد فواتير بعد',
    emptyDescription: 'كل عملية بيع تُتم من شاشة البيع ستظهر هنا.',
  },
  refunds: {
    title: 'المرتجعات',
    description: 'اختر فاتورة لتنفيذ استرداد جزئي أو كامل أو إلغائها دون مغادرة هذه الصفحة.',
    emptyTitle: 'لا توجد فواتير قابلة للاسترداد',
    emptyDescription: 'الفواتير المكتملة أو المستردة جزئيًا تظهر هنا.',
  },
} as const;

export interface InvoiceListViewProps {
  mode: InvoiceListMode;
  initialBranchId?: number;
  /** Refunds: opens the reversal for an invoice (row button, or a scanned receipt). */
  onRefund?: (invoice: InvoiceHistoryItem, branchId: number | undefined) => void;
}

/** The invoices page: history of every sale in the branch. */
export function InvoiceHistoryView({ initialBranchId }: { initialBranchId?: number }) {
  return <InvoiceListView mode="history" {...(initialBranchId === undefined ? {} : { initialBranchId })} />;
}

/**
 * One invoice list for both the history and the refunds pages, so search, filters,
 * sorting and totals behave the same on each.
 */
export function InvoiceListView({ mode, initialBranchId, onRefund }: InvoiceListViewProps) {
  const text = MODE_TEXT[mode];
  const refunds = mode === 'refunds';
  const allowedStatuses = refunds ? REFUNDABLE_STATUS_KEYS : STATUS_KEYS;
  const actor = useSession().data?.actor;
  const isAdmin = actor?.type === 'admin';
  const { branchId: pageBranchId, setBranchId, ready: pageReady } = usePageBranch();
  /** A ?branchId= link (receipt back-navigation) wins for any role; otherwise the top-bar branch. */
  const branchId = initialBranchId ?? pageBranchId;
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;

  // Values read from the address are checked before they reach the API.
  const status = oneOf(values.status, allowedStatuses);
  const settlement = oneOf(values.settlement, SETTLEMENT_KEYS);
  const employeeId = /^\d+$/.test(values.employee) ? Number(values.employee) : undefined;
  const chosenOrder = oneOf(values.sort, ORDER_KEYS) || undefined;
  const orderBy = chosenOrder ?? 'soldAt';
  const orderDir = chosenOrder && values.dir === 'asc' ? 'asc' : 'desc';
  const sort: ColumnSort | null = chosenOrder ? { key: chosenOrder, direction: orderDir } : null;
  const search = values.q.trim() || undefined;
  const filterValues: InvoiceHistoryFilterValues = {
    status,
    settlementStatus: settlement,
    fromDate: values.from,
    toDate: values.to,
    employeeId,
    orderBy,
    orderDir,
  };

  /**
   * The number read off a scanned receipt, held until the matching invoice comes back
   * so the slip the customer handed over opens itself.
   */
  const [scannedNumber, setScannedNumber] = useState<string | null>(null);
  const [openInvoiceId, setOpenInvoiceId] = useState<number | null>(null);
  useBarcodeScanner({
    onScan: (code) => {
      list.set({ q: code });
      setScannedNumber(code);
    },
  });
  const router = useRouter();

  /** A ?branchId= link (receipt back-navigation) seeds the shared admin branch. */
  useEffect(() => {
    if (initialBranchId !== undefined) setBranchId(initialBranchId);
  }, [initialBranchId, setBranchId]);

  /** Employees are branch-scoped: a choice from the previous branch must not leak into the next. */
  const previousBranchId = useRef(branchId);
  const { set: setList } = list;
  useEffect(() => {
    if (previousBranchId.current === branchId) return;
    previousBranchId.current = branchId;
    if (values.employee) setList({ employee: '' });
  }, [branchId, values.employee, setList]);

  const employees = useQuery({
    queryKey: ['erp-sales', 'invoice-employee-options', branchId],
    queryFn: () => fetchAllPages((employeePage) => listActiveEmployeeOptions(employeePage, branchId)),
    enabled: isAdmin && branchId !== undefined,
  });

  const branchReady = pageReady || branchId !== undefined;
  const invoices = useQuery({
    queryKey: salesQueryKeys.invoices(branchId, page, search, { ...filterValues, refundable: refunds }),
    queryFn: () => listInvoices({
      ...(branchId ? { branchId } : {}),
      ...(search ? { search } : {}),
      ...(status ? { status } : {}),
      ...(settlement ? { settlementStatus: settlement } : {}),
      ...(values.from ? { fromDate: values.from } : {}),
      ...(values.to ? { toDate: values.to } : {}),
      ...(employeeId === undefined ? {} : { employeeId }),
      ...(refunds ? { refundable: true as const } : {}),
      orderBy,
      orderDir,
      page,
      pageSize: LIST_PAGE_SIZE,
    }),
    enabled: Boolean(actor) && branchReady,
    // Keep the current rows on screen (dimmed) while the next filter or page loads.
    placeholderData: (previous) => previous,
  });

  const scanned = scannedNumber === null
    ? undefined
    : invoices.data?.items.find((invoice) => invoice.invoiceNumber === scannedNumber);
  if (scanned && openInvoiceId !== scanned.id) {
    setOpenInvoiceId(scanned.id);
    setScannedNumber(null);
    // A scanned slip at the refunds counter opens its refund straight away.
    if (refunds) onRefund?.(scanned, branchId);
  }
  useEffect(() => {
    if (openInvoiceId === null || refunds) return;
    router.push(invoiceHref(openInvoiceId, branchId));
  }, [branchId, openInvoiceId, refunds, router]);

  const employeeFilter: FilterDef[] = isAdmin ? [{
    kind: 'select',
    key: 'employee',
    label: 'الموظف',
    icon: User,
    allLabel: 'كل الموظفين',
    options: (employees.data ?? []).map((employee) => ({ value: String(employee.id), label: employee.fullName })),
    value: employeeId === undefined ? '' : String(employeeId),
    onChange: (value) => list.set({ employee: value }),
    disabled: branchId === undefined || employees.isPending || employees.isError,
    disabledHint: branchId === undefined ? 'اختر فرعًا أولًا' : employees.isError ? 'تعذر التحميل' : 'جارٍ التحميل…',
  }] : [];
  const filters: FilterDef[] = [
    {
      kind: 'date-range',
      key: 'date',
      label: 'التاريخ',
      allLabel: 'كل التواريخ',
      from: values.from,
      to: values.to,
      onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select',
      key: 'status',
      label: 'الحالة',
      icon: CircleDot,
      allLabel: 'كل الحالات',
      options: statusOptions(allowedStatuses),
      value: status,
      onChange: (value) => list.set({ status: value }),
    },
    {
      kind: 'select',
      key: 'settlement',
      label: 'الدفع',
      icon: Wallet,
      allLabel: 'الكل',
      options: SETTLEMENT_OPTIONS,
      value: settlement,
      onChange: (value) => list.set({ settlement: value }),
    },
    ...employeeFilter,
  ];
  const clearAll = () => list.reset(SEARCH_AND_FILTER_KEYS);
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const today = datePresets(cairoToday())[0]!;
  const todayActive = values.from === today.from && values.to === today.to;
  const quickViews = [
    {
      key: 'today',
      label: 'فواتير اليوم',
      active: todayActive,
      onToggle: () => list.set(todayActive ? { from: '', to: '' } : { from: today.from, to: today.to }),
    },
    {
      key: 'open',
      label: 'عليها متبقي',
      active: settlement === 'open',
      onToggle: () => list.set({ settlement: settlement === 'open' ? '' : 'open' }),
    },
    {
      key: 'partial',
      label: 'مستردة جزئيًا',
      active: status === 'partially_refunded',
      onToggle: () => list.set({ status: status === 'partially_refunded' ? '' : 'partially_refunded' }),
    },
  ];
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const items = invoices.data?.items ?? [];
  const total = invoices.data?.meta.total;
  const totalPages = invoices.data?.meta.totalPages ?? 0;
  const summary = invoices.data?.meta.summary;
  const narrowed = tags.length > 0;
  const newSale = refunds ? null : <Link href="/sales" className={buttonVariants()}>بيع جديد</Link>;
  // A row opens its invoice (or, on the refunds page, its refund). The invoice number stays
  // a real link/button so keyboard and screen-reader users reach the same action.
  const openInvoice = (invoice: InvoiceHistoryItem) => (refunds
    ? onRefund?.(invoice, branchId)
    : router.push(invoiceHref(invoice.id, branchId)));
  const invoiceTrigger = (invoice: InvoiceHistoryItem) => (refunds ? (
    <button
      type="button"
      aria-label={`مرتجع الفاتورة ${invoice.invoiceNumber}`}
      onClick={(event) => { event.stopPropagation(); openInvoice(invoice); }}
      className="rounded font-semibold underline-offset-4 hover:underline"
    >
      <span dir="ltr">{invoice.invoiceNumber}</span>
    </button>
  ) : (
    <Link
      href={invoiceHref(invoice.id, branchId)}
      aria-label={`فتح الفاتورة ${invoice.invoiceNumber}`}
      onClick={(event) => event.stopPropagation()}
      className="rounded font-semibold underline-offset-4 hover:underline"
    >
      <span dir="ltr">{invoice.invoiceNumber}</span>
    </Link>
  ));

  return (
    <section className="space-y-4">
      <PageHeader title={text.title} description={text.description} {...(newSale ? { actions: newSale } : {})} />

      <div className="space-y-3">
        <ListToolbar
          search={(
            <SearchInput
              shortcut
              label="بحث في الفواتير"
              placeholder="رقم الفاتورة، العميل أو هاتفه، الموظف أو كوده"
              value={values.q}
              onChange={(q) => list.set({ q })}
              className="basis-60"
            />
          )}
          filter={(
            <FilterMenu
              filters={filters}
              onReset={() => list.reset(FILTER_KEYS)}
              {...(total === undefined ? {} : { resultCount: total })}
            />
          )}
          count={total}
          noun="فاتورة"
        />
        <QuickViews views={quickViews} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {invoices.isError ? (
        <Notice tone="danger" role="alert">
          <p>تعذر تحميل الفواتير.</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void invoices.refetch()}>إعادة المحاولة</Button>
        </Notice>
      ) : null}

      {isAdmin && branchReady && summary ? (
        <TotalsStrip
          items={[
            { label: 'عدد الفواتير', value: total ?? 0 },
            { label: 'إجمالي المبيعات', value: `${summary.salesTotal} ج.م` },
            {
              label: 'المتبقي على العملاء',
              value: `${summary.balanceDue} ج.م`,
              ...(Number(summary.balanceDue) > 0 ? { tone: 'danger' as const } : {}),
            },
          ]}
        />
      ) : null}

      <Card className="overflow-hidden">
        {!branchReady ? (
          <BranchRequired what="الفواتير" />
        ) : invoices.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل الفواتير…" />
        ) : items.length === 0 ? (
          invoices.isError ? null : narrowed ? (
            <ListEmpty variant="filtered" title="لا توجد فواتير مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={Receipt}
              title={text.emptyTitle}
              description={text.emptyDescription}
              action={newSale}
            />
          )
        ) : (
          <div aria-busy={invoices.isFetching} className={invoices.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="invoiceNumber" sort={sort} onSort={onSort}>رقم الفاتورة</TH>
                <TH sortKey="soldAt" sort={sort} onSort={onSort}>التاريخ</TH>
                <TH sortKey="clientName" sort={sort} onSort={onSort} firstDirection="asc">العميل</TH>
                <TH sortKey="employeeName" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="total" sort={sort} onSort={onSort} numeric>الإجمالي</TH>
                <TH sortKey="balanceDue" sort={sort} onSort={onSort} numeric>المتبقي</TH>
                <TH>الحالة</TH>
              </THead>
              <tbody>
                {items.map((invoice) => (
                  <TR key={invoice.id} onClick={() => openInvoice(invoice)} className="cursor-pointer">
                    <TD className="tabular">{invoiceTrigger(invoice)}</TD>
                    <TD>
                      <time dateTime={invoice.soldAt} className="block">{formatCairoDate.format(new Date(invoice.soldAt))}</time>
                      <span className="text-xs text-muted">{formatCairoTime.format(new Date(invoice.soldAt))}</span>
                    </TD>
                    <TD>
                      <span className="block max-w-48 truncate">{invoiceClientLabel(invoice.client)}</span>
                      {invoice.client.name && invoice.client.phone ? (
                        <span className="block text-end text-xs text-muted tabular" dir="ltr">{invoice.client.phone}</span>
                      ) : null}
                    </TD>
                    <TD>
                      {invoice.employees.length ? (
                        <span className="block max-w-44 truncate">{employeeNames(invoice.employees)}</span>
                      ) : <span className="text-muted">بدون موظف</span>}
                    </TD>
                    <TD numeric className="font-semibold">{invoice.total} ج.م</TD>
                    <TD numeric className={invoice.settlementStatus === 'open' ? 'font-semibold text-danger' : 'text-muted'}>
                      {invoice.settlementStatus === 'open' ? `${invoice.balanceDue} ج.م` : 'مسددة'}
                    </TD>
                    <TD><Badge variant={statusTones[invoice.status]}>{statusLabels[invoice.status]}</Badge></TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>

            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((invoice) => (
                <RowCard
                  key={invoice.id}
                  {...(refunds ? { onSelect: () => openInvoice(invoice) } : { href: invoiceHref(invoice.id, branchId) })}
                  title={<span className="tabular" dir="ltr">{invoice.invoiceNumber}</span>}
                  badge={<Badge variant={statusTones[invoice.status]}>{statusLabels[invoice.status]}</Badge>}
                  meta={(
                    <>
                      <p className="truncate text-ink">{invoiceClientLabel(invoice.client)}</p>
                      <p className="truncate text-xs text-muted">
                        {formatCairoDate.format(new Date(invoice.soldAt))} · {formatCairoTime.format(new Date(invoice.soldAt))}
                        {invoice.employees.length ? ` · ${employeeNames(invoice.employees)}` : ''}
                      </p>
                    </>
                  )}
                  aside={(
                    <>
                      <p className="font-semibold tabular">{invoice.total} ج.م</p>
                      {invoice.settlementStatus === 'open' ? (
                        <p className="text-xs font-medium text-danger tabular">متبقي {invoice.balanceDue} ج.م</p>
                      ) : null}
                    </>
                  )}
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
    </section>
  );
}
