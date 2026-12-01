'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import { CircleDot, FilePenLine, PackageCheck, Printer, Truck, XCircle } from 'lucide-react';
import { useCallback, useState } from 'react';

import {
  Badge,
  Button,
  Card,
  cairoToday,
  type ColumnSort,
  DataTable,
  datePresets,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  Input,
  Label,
  LIST_PAGE_SIZE,
  ListEmpty,
  type ListState,
  ListToolbar,
  Modal,
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  SearchInput,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
} from '@capella/ui';

import { FieldError, LoadError } from '@/components/feedback/notice';

import { type listPurchases, type Purchase, type Supplier } from '../api/suppliers-api';
import { errorText } from './supplier-purchase-money';
import { PrintSheet, type PrintableReport } from '@/features/erp-reports';
import { PurchaseHistoryPrint, purchaseInvoiceSheet } from './purchase-history-print';
import { PURCHASE_STATUS_LABELS, type SuppliersListKey } from './suppliers-list-state';

const PURCHASE_ORDER = ['id', 'purchaseDate', 'total', 'supplierName'] as const;
const formatDay = (day: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));

function StatusBadge({ purchase }: { purchase: Purchase }) {
  return purchase.status === 'posted'
    ? <Badge variant="success">مُرحّلة</Badge>
    : <Badge variant="danger">ملغاة</Badge>;
}

/** One purchase in full: its lines, their expiry, and what each did to the stock. */
function PurchaseDetails({ purchase, onClose, actions }: { purchase: Purchase; onClose: () => void; actions: RowMenuItem[] }) {
  return (
    <Modal title={`فاتورة مشتريات #${purchase.id}`} className="max-h-[90dvh] max-w-2xl overflow-y-auto" onClose={onClose}>
      <dl className="grid gap-2 rounded-control border border-line bg-surface/50 p-3 text-sm sm:grid-cols-2">
        <div className="flex justify-between gap-2"><dt className="text-muted">المورد</dt><dd className="font-medium">{purchase.supplierName}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">التاريخ</dt><dd className="tabular">{formatDay(purchase.purchaseDate)}</dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">الحالة</dt><dd><StatusBadge purchase={purchase} /></dd></div>
        <div className="flex justify-between gap-2"><dt className="text-muted">سجّلها</dt><dd>{purchase.actingUsername}</dd></div>
        {purchase.cancellationReason ? <div className="flex justify-between gap-2 sm:col-span-2"><dt className="text-muted">سبب الإلغاء</dt><dd className="text-danger">{purchase.cancellationReason}</dd></div> : null}
        {purchase.correctsPurchaseId ? <div className="flex justify-between gap-2 sm:col-span-2"><dt className="text-muted">تصحيح لـ</dt><dd className="tabular">#{purchase.correctsPurchaseId}</dd></div> : null}
        {purchase.correctedByPurchaseId ? <div className="flex justify-between gap-2 sm:col-span-2"><dt className="text-muted">صُححت بـ</dt><dd className="tabular">#{purchase.correctedByPurchaseId}</dd></div> : null}
      </dl>
      <Card className="overflow-hidden">
        <DataTable>
          <THead>
            <TH>المنتج</TH>
            <TH numeric>الكمية</TH>
            <TH numeric>سعر الوحدة</TH>
            <TH numeric>الإجمالي</TH>
            <TH numeric>الرصيد بعد</TH>
          </THead>
          <tbody>
            {purchase.lines.map((line) => (
              <TR key={line.id}>
                <TD>
                  <span className="font-medium">{line.productNameSnapshot}</span>
                  <span className="block text-xs text-muted">صلاحية {line.expiryDate ?? 'غير محددة'}</span>
                </TD>
                <TD numeric>{line.quantity}</TD>
                <TD numeric className="text-muted">{line.unitCost}</TD>
                <TD numeric className="font-semibold">{line.lineTotal}</TD>
                <TD numeric className="text-muted">
                  {line.postedBalanceAfter ?? '—'}
                  {line.cancellationBalanceAfter === null ? null : <span className="block text-xs">بعد الإلغاء {line.cancellationBalanceAfter}</span>}
                </TD>
              </TR>
            ))}
          </tbody>
        </DataTable>
      </Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
        <p className="text-sm">الإجمالي <span className="tabular text-lg font-semibold">{purchase.total} ج.م</span></p>
        <div className="flex gap-2">
          {actions.map((action) => (
            <Button key={action.label} variant={action.tone === 'danger' ? 'danger' : 'secondary'} disabled={action.disabled} onClick={() => { onClose(); action.onSelect?.(); }}>
              {action.label}
            </Button>
          ))}
          <Button variant="ghost" onClick={onClose}>إغلاق</Button>
        </div>
      </div>
    </Modal>
  );
}

/** Every posted and cancelled purchase of the branch, searchable and sortable. */
export function PurchaseHistorySection({
  list,
  printFilters,
  allSuppliers,
  purchases,
  commandPending,
  canEdit,
  openCancellation,
  beginCorrection,
  cancelling,
  reason,
  setReason,
  cancel,
  closeCancellation,
}: {
  list: ListState<SuppliersListKey>;
  printFilters: NonNullable<Parameters<typeof listPurchases>[0]>;
  allSuppliers: UseQueryResult<Supplier[]>;
  purchases: UseQueryResult<{ items: Purchase[]; meta: { total: number; totalPages: number } }>;
  commandPending: boolean;
  canEdit: boolean;
  openCancellation: (purchase: Purchase) => void;
  beginCorrection: (purchase: Purchase) => void;
  cancelling: Purchase | null;
  reason: string;
  setReason: (value: string) => void;
  cancel: { isError: boolean; error: unknown; mutate: () => void };
  closeCancellation: () => void;
}) {
  const { values, page } = list;
  const [viewing, setViewing] = useState<Purchase | null>(null);
  const [printing, setPrinting] = useState<PrintableReport>();
  const finishPrinting = useCallback(() => setPrinting(undefined), []);
  const status = values.status in PURCHASE_STATUS_LABELS ? values.status : '';
  const supplierId = /^\d+$/.test(values.supplier) ? values.supplier : '';
  const dir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (PURCHASE_ORDER as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'supplier', label: 'المورد', icon: Truck, allLabel: 'كل الموردين',
      options: (allSuppliers.data ?? []).map((supplier) => ({ value: String(supplier.id), label: supplier.name })),
      value: supplierId, onChange: (value) => list.set({ supplier: value }),
      disabled: !allSuppliers.isSuccess, disabledHint: allSuppliers.isError ? 'تعذر التحميل' : 'جارٍ التحميل…',
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(PURCHASE_STATUS_LABELS).map(([value, label]) => ({ value, label })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', status: '', supplier: '', from: '', to: '' });
  const month = datePresets(cairoToday()).find((preset) => preset.key === 'month');
  const thisMonth = Boolean(month && values.from === month.from && values.to === month.to);
  const items = purchases.data?.items ?? [];
  const total = purchases.data?.meta.total;
  const editActions = (purchase: Purchase): RowMenuItem[] => !canEdit ? [] : purchase.status === 'posted'
    ? [{ label: 'إلغاء المشتريات', icon: XCircle, tone: 'danger', separated: true, disabled: commandPending, onSelect: () => openCancellation(purchase) }]
    : purchase.correctedByPurchaseId === null
      ? [{ label: 'إنشاء تصحيح', icon: FilePenLine, separated: true, disabled: commandPending, onSelect: () => beginCorrection(purchase) }]
      : [];
  const actions = (purchase: Purchase): RowMenuItem[] => [
    { label: 'طباعة الفاتورة', icon: Printer, disabled: printing !== undefined, onSelect: () => setPrinting(purchaseInvoiceSheet(purchase)) },
    ...editActions(purchase),
  ];
  const linesSummary = (purchase: Purchase) => purchase.lines.map((line) => `${line.productNameSnapshot} × ${line.quantity}`).join('، ');
  const subtitle = [
    allSuppliers.data?.find((supplier) => String(supplier.id) === supplierId)?.name ?? 'كل الموردين',
    status ? PURCHASE_STATUS_LABELS[status] : 'كل الحالات',
  ].join(' — ');

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في المشتريات" placeholder="رقم الفاتورة أو المورد أو المنتج" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={(
            <div className="flex flex-wrap items-center gap-2">
              <FilterMenu filters={filters} onReset={() => list.set({ status: '', supplier: '', from: '', to: '' })} {...(total === undefined ? {} : { resultCount: total })} />
              <PurchaseHistoryPrint filters={printFilters} disabled={commandPending || !items.length || purchases.isError || purchases.isPending} subtitle={subtitle} />
            </div>
          )}
          count={total}
          noun="فاتورة"
        />
        <QuickViews views={[
          {
            key: 'month', label: 'هذا الشهر', active: thisMonth,
            onToggle: () => list.set(thisMonth || !month ? { from: '', to: '' } : { from: month.from, to: month.to }),
          },
          { key: 'cancelled', label: 'ملغاة', active: status === 'cancelled', onToggle: () => list.set({ status: status === 'cancelled' ? '' : 'cancelled' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>
      {purchases.isError ? <LoadError message="تعذر تحميل سجل المشتريات." onRetry={() => void purchases.refetch()} /> : null}
      <Card className="overflow-hidden">
        {purchases.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل سجل المشتريات…" />
        ) : items.length === 0 ? (
          purchases.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد مشتريات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={PackageCheck} title="لا توجد مشتريات بعد" description="كل فاتورة مشتريات تُرحَّل إلى المخزون وتظهر هنا." />
          )
        ) : (
          <div aria-busy={purchases.isFetching} className={purchases.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="id" sort={sort} onSort={onSort}>الرقم</TH>
                <TH sortKey="purchaseDate" sort={sort} onSort={onSort}>التاريخ</TH>
                <TH sortKey="supplierName" sort={sort} onSort={onSort} firstDirection="asc">المورد</TH>
                <TH>البنود</TH>
                <TH numeric sortKey="total" sort={sort} onSort={onSort}>الإجمالي</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((purchase) => (
                  <TR key={purchase.id} className="cursor-pointer" onClick={() => setViewing(purchase)}>
                    <TD className="tabular font-medium">#{purchase.id}</TD>
                    <TD className="tabular text-muted">{formatDay(purchase.purchaseDate)}</TD>
                    <TD className="font-medium">{purchase.supplierName}</TD>
                    <TD className="text-muted">
                      <span className="block max-w-72 truncate" title={linesSummary(purchase)}>{linesSummary(purchase)}</span>
                      <span className="text-xs">{purchase.lines.length === 1 ? 'بند واحد' : `${purchase.lines.length} بنود`}</span>
                    </TD>
                    <TD numeric className="font-semibold">{purchase.total} ج.م</TD>
                    <TD>
                      <StatusBadge purchase={purchase} />
                      {purchase.correctsPurchaseId ? <span className="mt-1 block text-xs text-muted">تصحيح #{purchase.correctsPurchaseId}</span> : null}
                    </TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={actions(purchase)} label={`إجراءات المشتريات ${purchase.id}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((purchase) => (
                <RowCard
                  key={purchase.id}
                  onSelect={() => setViewing(purchase)}
                  title={<><span className="tabular text-muted">#{purchase.id}</span> {purchase.supplierName}</>}
                  badge={<StatusBadge purchase={purchase} />}
                  meta={(
                    <>
                      <p className="text-xs text-muted tabular">{formatDay(purchase.purchaseDate)}</p>
                      <p className="truncate text-xs text-muted">{linesSummary(purchase)}</p>
                    </>
                  )}
                  aside={<p className="text-sm font-semibold tabular">{purchase.total} ج.م</p>}
                  actions={<RowMenu items={actions(purchase)} label={`إجراءات المشتريات ${purchase.id}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={purchases.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>

      {viewing ? <PurchaseDetails purchase={viewing} actions={actions(viewing)} onClose={() => setViewing(null)} /> : null}
      {printing ? <PrintSheet report={printing} onPrinted={finishPrinting} /> : null}

      {cancelling ? <Modal
        title={`إلغاء المشتريات #${cancelling.id}`}
        dismissOnBackdrop={!commandPending}
        onClose={() => { if (!commandPending) closeCancellation(); }}
      >
        <p className="text-sm text-muted">سيُعكس المخزون فقط إذا كانت الكميات الحالية كافية. السجل الأصلي سيظل محفوظاً.</p>
        <div className="space-y-1.5">
          <Label htmlFor="cancel-reason">سبب الإلغاء</Label>
          <Input id="cancel-reason" aria-label="سبب الإلغاء" disabled={commandPending} value={reason} onChange={(event) => { if (!commandPending) setReason(event.target.value); }} />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="danger" disabled={!reason.trim() || commandPending} onClick={() => { if (!commandPending) cancel.mutate(); }}>تأكيد الإلغاء</Button>
          <Button variant="ghost" disabled={commandPending} onClick={() => { if (!commandPending) closeCancellation(); }}>رجوع</Button>
        </div>
        {cancel.isError ? <FieldError>{errorText(cancel.error)}</FieldError> : null}
      </Modal> : null}
    </div>
  );
}
