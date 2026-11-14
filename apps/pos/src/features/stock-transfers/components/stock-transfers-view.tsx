'use client';

import { isBatchSelectionComplete } from '@capella/contracts';
import { BatchPicker, BatchExpiry } from '@/features/products';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowLeftRight, ArrowUpRight, Plus, Printer, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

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
  ListToolbar,
  Modal,
  PageHeader,
  QuickViews,
  RowCard,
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
import { FieldError, LoadError } from '@/components/feedback/notice';
import { SuccessState } from '@/components/feedback/success-state';
import { ProductCombobox } from '@/components/form/product-combobox';
import { BranchRequired } from '@/components/shell/branch-picker';
import { useSession } from '@/features/auth';
import {
  cashierSessionQueryKeys,
  getCurrentCashierSession,
  listCashierSessionBranches,
} from '@/features/cashier-sessions';
import { listAllProducts } from '@/features/products';
import { usePageBranch } from '@/hooks/use-branches';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';
import { fetchAllPages } from '@/lib/api/fetch-all';

import { createStockTransfer, listStockTransfers, type StockTransfer } from '../api/stock-transfers-api';
import { stockTransferQueryKeys } from '../query-keys';
import { formatTransferCreatedAt, StockTransferReceipt } from './stock-transfer-receipt';

const errorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

const TRANSFER_PREVIEW_LIMIT = 2;

/** The list's address (D5): search, date range, direction, sort and page. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'from' | 'to' | 'direction' | 'sort' | 'dir', string>> = {
  q: '', from: '', to: '', direction: '', sort: '', dir: '',
};
const DIRECTION_LABELS: Record<string, string> = { sent: 'مرسلة من الفرع', received: 'مستلمة في الفرع' };
const formatDay = (day: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));

const toCents = (value: string) => {
  const [whole = '0', fraction = ''] = value.split('.');
  return Number(whole) * 100 + Number(fraction.padEnd(2, '0').slice(0, 2));
};
const money = (cents: number) => `${Math.trunc(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;

type TransferLine = { batches?: import("@capella/contracts").BatchSelection[] | undefined; key: string; productId: number | undefined; quantity: string };
const emptyLine = (): TransferLine => ({
  key: crypto.randomUUID(), productId: undefined, quantity: '1',
});

/**
 * Moving products between branches is internal trade: the sending branch sells
 * to the receiving one at cost, with no seller and no commission. One transfer
 * carries as many products as the operator needs to move. The list shows the
 * transfers of the page branch (the top-bar pick for an admin, a cashier's own).
 */
export function StockTransfersView() {
  const queryClient = useQueryClient();
  const actor = useSession().data?.actor;
  const isCashier = actor?.type === 'cashier';
  const cashierSession = useQuery({
    queryKey: cashierSessionQueryKeys.current(),
    queryFn: () => getCurrentCashierSession(),
    enabled: isCashier,
  });
  const cashierBranchId = isCashier ? cashierSession.data?.branchId : undefined;
  const { branchId: pageBranchId, isAdmin } = usePageBranch();
  const listBranchId = cashierBranchId ?? (isAdmin ? pageBranchId : undefined);
  /** The form starts from the page branch; picking another sender here leaves the top bar alone. */
  const [chosenSourceBranchId, setChosenSourceBranchId] = useState<number>();
  const [destinationBranchId, setDestinationBranchId] = useState<number>();
  const [lines, setLines] = useState<TransferLine[]>([emptyLine()]);
  const [note, setNote] = useState('');
  // One key for this draft, not one per click: a retry after a lost response
  // must land on the transfer already posted rather than move the stock again.
  const [formOpen, setFormOpen] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string>();
  const [successMessage, setSuccessMessage] = useState<string>();
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);
  const [printTransfer, setPrintTransfer] = useState<StockTransfer | null>(null);
  const finishPrinting = useCallback(() => setPrintTransfer(null), []);
  const effectiveSourceBranchId = cashierBranchId ?? chosenSourceBranchId ?? pageBranchId;
  const setSourceBranchId = setChosenSourceBranchId;
  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const search = values.q.trim();
  const direction: 'sent' | 'received' | '' = values.direction === 'sent' || values.direction === 'received' ? values.direction : '';
  const sortDir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (values.sort === 'transferDate' || values.sort === 'totalCost') && sortDir ? { key: values.sort, direction: sortDir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const listParams = {
    ...(listBranchId === undefined ? {} : { branchId: listBranchId }),
    ...(search ? { search } : {}),
    ...(direction ? { direction } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(sort ? { orderBy: sort.key as 'transferDate' | 'totalCost', orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };

  const branches = useQuery({
    queryKey: ['erp-stock-transfers', 'branches'],
    queryFn: () => fetchAllPages((branchPage) => listCashierSessionBranches(branchPage)),
  });
  const products = useQuery({
    queryKey: ['erp-stock-transfers', 'products', effectiveSourceBranchId ?? null],
    queryFn: () => listAllProducts({ branchId: effectiveSourceBranchId!, isActive: true }),
    enabled: formOpen && effectiveSourceBranchId !== undefined,
  });
  const transfers = useQuery({
    queryKey: stockTransferQueryKeys.list(listParams),
    queryFn: () => listStockTransfers(listParams),
    enabled: listBranchId !== undefined,
    placeholderData: (previous) => previous,
  });

  const available = products.data?.items ?? [];
  const productById = new Map(available.map((product) => [product.id, product]));
  const chosenIds = lines.flatMap((line) => (line.productId === undefined ? [] : [line.productId]));
  const totalCost = money(lines.reduce((sum, line) => {
    const product = line.productId === undefined ? undefined : productById.get(line.productId);
    const count = Number(line.quantity);
    // A half-typed quantity counts as nothing rather than as fractional cents.
    return product && Number.isInteger(count) && count > 0
      ? sum + toCents(product.lastPurchaseCost) * count
      : sum;
  }, 0));

  const updateLine = (key: string, changes: Partial<TransferLine>) => {
    setLines((current) => current.map((line) => (
      line.key === key ? { ...line, ...(changes.productId !== undefined && changes.productId !== line.productId ? { batches: undefined } : {}), ...changes } : line
    )));
  };

  const transfer = useMutation({
    mutationFn: createStockTransfer,
    onSuccess: async () => {
      setLines([emptyLine()]);
      setNote('');
      setIdempotencyKey(crypto.randomUUID());
      setFormError(undefined);
      setFormOpen(false);
      setSuccessMessage('تم تنفيذ التحويل.');
      notifySuccess('تم تنفيذ التحويل.');
      await queryClient.invalidateQueries({ queryKey: stockTransferQueryKeys.all });
    },
    onError: (error: unknown) => notifyError(error),
  });

  const submit = () => {
    const filled = lines.flatMap((line) => {
      const count = Number(line.quantity);
      return line.productId === undefined || !Number.isInteger(count) || count < 1 || !isBatchSelectionComplete(line.batches, String(count), true)
        ? []
        : [{ ...(line.batches === undefined ? {} : { batches: line.batches }), productId: line.productId, quantity: count }];
    });
    if (effectiveSourceBranchId === undefined || destinationBranchId === undefined || !filled.length
      || filled.length !== lines.length) {
      setFormError('اختر الفرع المُرسِل والمستلم، ولكل بند منتجًا وكمية صحيحة');
      return;
    }
    setFormError(undefined);
    transfer.mutate({
      idempotencyKey,
      sourceBranchId: effectiveSourceBranchId,
      destinationBranchId,
      lines: filled,
      // A note is optional; a transfer stands on its own without one.
      ...(note.trim() ? { note: note.trim() } : {}),
    });
  };

  const items = transfers.data?.items ?? [];
  const selected = items.find((record) => record.id === selectedId) ?? null;
  const openTransfer = (id: number) => {
    setPrintError(null);
    setSelectedId(id);
  };
  const printSelected = () => {
    setPrintError(null);
    if (!selected || printTransfer) return;
    if (typeof window.print !== 'function') {
      setPrintError('الطباعة غير متاحة في هذا المتصفح. استخدم متصفحًا يدعم الطباعة.');
      return;
    }
    setPrintTransfer(selected);
  };

  return (
    <section className="space-y-6">
      <PageHeader
        title="تحويل المنتجات بين الفروع"
        description="تجارة داخلية: تنتقل المنتجات بسعر التكلفة كبيع من الفرع المُرسِل إلى الفرع المستلم، دون بائع ودون عمولة."
        actions={<Button onClick={() => setFormOpen(true)}><Plus className="size-4" aria-hidden />تحويل جديد</Button>}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}

      {formOpen ? (
        <Modal title="تحويل جديد" className="max-h-[90dvh] max-w-xl overflow-y-auto" dismissOnBackdrop={!transfer.isPending} onClose={() => { if (!transfer.isPending) setFormOpen(false); }}>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="transfer-source">الفرع المُرسِل</Label>
              <Select
                id="transfer-source"
                aria-label="الفرع المُرسِل"
                disabled={isCashier || branches.isPending || branches.isError}
                value={effectiveSourceBranchId ?? ''}
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : undefined;
                  setSourceBranchId(value);
                  setLines([emptyLine()]);
                  if (value !== undefined && value === destinationBranchId) {
                    setDestinationBranchId(undefined);
                  }
                }}
              >
                <option value="">اختر الفرع</option>
                {(branches.data ?? []).map((branch) => (
                  <option key={branch.id} value={branch.id}>{branch.name}</option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="transfer-destination">الفرع المستلم</Label>
              <Select
                id="transfer-destination"
                aria-label="الفرع المستلم"
                disabled={branches.isPending || branches.isError}
                value={destinationBranchId ?? ''}
                onChange={(event) => setDestinationBranchId(
                  event.target.value ? Number(event.target.value) : undefined,
                )}
              >
                <option value="">اختر الفرع</option>
                {/* A branch never transfers to itself. */}
                {(branches.data ?? []).filter((branch) => branch.id !== effectiveSourceBranchId)
                  .map((branch) => (
                    <option key={branch.id} value={branch.id}>{branch.name}</option>
                  ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="transfer-note">ملاحظة (اختياري)</Label>
              <Input
                id="transfer-note"
                aria-label="ملاحظة"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2 border-t border-line/70 pt-4">
            <p className="text-sm font-medium">المنتجات المحوَّلة</p>
            <ul className="space-y-2">
              {lines.map((line, index) => {
                const product = line.productId === undefined
                  ? undefined : productById.get(line.productId);
                return (
                  <li key={line.key} className="grid gap-2 sm:grid-cols-[2fr_1fr_auto] sm:items-end">
                    <div className="space-y-1.5">
                      <Label htmlFor={`transfer-product-${line.key}`}>
                        {`المنتج ${index + 1}`}
                      </Label>
                      <ProductCombobox
                        id={`transfer-product-${line.key}`}
                        label={`المنتج ${index + 1}`}
                        disabled={effectiveSourceBranchId === undefined || products.isPending
                          || products.isError}
                        value={line.productId === undefined ? '' : String(line.productId)}
                        products={available.filter((entry) => (
                          entry.id === line.productId || !chosenIds.includes(entry.id)
                        ))}
                        onChange={(productId) => updateLine(line.key, { productId: Number(productId) })}
                      />
                    </div>
                    <div className="space-y-1.5">
                      <Label htmlFor={`transfer-quantity-${line.key}`}>
                        {`الكمية ${index + 1}`}
                      </Label>
                      <Input
                        id={`transfer-quantity-${line.key}`}
                        aria-label={`الكمية ${index + 1}`}
                        type="number"
                        min={1}
                        max={product?.quantity}
                        value={line.quantity}
                        onChange={(event) => updateLine(line.key, { quantity: event.target.value })}
                      />
                    </div>
                    {line.productId ? <BatchPicker disabled={transfer.isPending} productId={line.productId} branchId={effectiveSourceBranchId} quantity={line.quantity || '0'} selected={line.batches}
                      onChange={(batches) => updateLine(line.key, { batches })} /> : null}
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={`حذف البند ${index + 1}`}
                      disabled={lines.length === 1}
                      onClick={() => setLines((current) => current.filter((entry) => (
                        entry.key !== line.key
                      )))}
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                );
              })}
            </ul>
            <Button
              variant="secondary"
              size="sm"
              disabled={effectiveSourceBranchId === undefined || chosenIds.length >= available.length}
              onClick={() => setLines((current) => [emptyLine(), ...current])}
            >
              <Plus className="size-4" aria-hidden />
              إضافة منتج
            </Button>
          </div>

          <p className="text-sm text-muted">
            إجمالي تكلفة التحويل: <span className="tabular font-semibold text-ink">{totalCost}</span>
          </p>
          {formError ? <FieldError>{formError}</FieldError> : null}
          {transfer.isError ? <FieldError>{errorMessage(transfer.error)}</FieldError> : null}
          {branches.isError ? <FieldError>{errorMessage(branches.error)}</FieldError> : null}
          {/* Without the branch's products there is nothing to choose from, so
              the failure has to be said rather than left as an empty list. */}
          {products.isError ? <FieldError>{errorMessage(products.error)}</FieldError> : null}

          <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
            <Button disabled={transfer.isPending} onClick={submit}>
              <ArrowLeftRight className="size-4" aria-hidden />
              تنفيذ التحويل
            </Button>
            <Button variant="ghost" disabled={transfer.isPending} onClick={() => setFormOpen(false)}>إلغاء</Button>
          </div>
        </Modal>
      ) : null}

      {(() => {
        if (listBranchId === undefined) {
          return isCashier
            ? <Card><LoadingState label="جارٍ تحميل الوردية…" className="py-16" /></Card>
            : <Card><BranchRequired what="تحويلات المنتجات" /></Card>;
        }
        const filters: FilterDef[] = [
          {
            kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
            from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
          },
          {
            kind: 'select', key: 'direction', label: 'الاتجاه', icon: ArrowLeftRight, allLabel: 'المرسلة والمستلمة',
            options: Object.entries(DIRECTION_LABELS).map(([value, label]) => ({ value, label })),
            value: direction, onChange: (value) => list.set({ direction: value }),
          },
        ];
        const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
        const clearAll = () => list.set({ q: '', from: '', to: '', direction: '' });
        const month = datePresets(cairoToday()).find((preset) => preset.key === 'month');
        const thisMonth = Boolean(month && values.from === month.from && values.to === month.to);
        const total = transfers.data?.meta.total;
        const directionBadge = (record: StockTransfer) => (record.sourceBranchId === listBranchId
          ? <Badge variant="warning"><ArrowUpRight className="size-3.5" aria-hidden />مرسلة</Badge>
          : <Badge variant="success"><ArrowDownLeft className="size-3.5" aria-hidden />مستلمة</Badge>);
        const preview = (record: StockTransfer) => {
          const visible = record.lines.slice(0, TRANSFER_PREVIEW_LIMIT);
          return { text: visible.map((line) => `${line.productName} × ${line.quantity}`).join('، '), remaining: record.lines.length - visible.length };
        };
        return (
          <div className="space-y-4">
            <div className="space-y-3">
              <ListToolbar
                search={<SearchInput shortcut label="بحث في التحويلات" placeholder="رقم الفاتورة أو المنتج أو الملاحظة" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
                filter={<FilterMenu filters={filters} onReset={() => list.set({ from: '', to: '', direction: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
                count={total}
                noun="تحويل"
              />
              <QuickViews views={[
                { key: 'sent', label: 'المرسلة', active: direction === 'sent', onToggle: () => list.set({ direction: direction === 'sent' ? '' : 'sent' }) },
                { key: 'received', label: 'المستلمة', active: direction === 'received', onToggle: () => list.set({ direction: direction === 'received' ? '' : 'received' }) },
                {
                  key: 'month', label: 'هذا الشهر', active: thisMonth,
                  onToggle: () => list.set(thisMonth || !month ? { from: '', to: '' } : { from: month.from, to: month.to }),
                },
              ]} />
              <FilterTags tags={tags} onClearAll={clearAll} />
            </div>
            {transfers.isError ? <LoadError message={errorMessage(transfers.error) ?? 'تعذر تحميل التحويلات.'} onRetry={() => void transfers.refetch()} /> : null}
            <Card className="overflow-hidden">
              {transfers.isPending ? (
                <TableSkeleton columns={6} label="جارٍ تحميل التحويلات…" />
              ) : items.length === 0 ? (
                transfers.isError ? null : tags.length ? (
                  <ListEmpty variant="filtered" title="لا توجد تحويلات مطابقة" onClear={clearAll} />
                ) : (
                  <ListEmpty
                    variant="empty"
                    icon={ArrowLeftRight}
                    title="لا توجد تحويلات بعد"
                    description="ما يرسله الفرع أو يستلمه من الفروع الأخرى يظهر هنا."
                    action={<Button size="sm" onClick={() => setFormOpen(true)}><Plus className="size-4" aria-hidden />تحويل جديد</Button>}
                  />
                )
              ) : (
                <div aria-busy={transfers.isFetching} className={transfers.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                  <DataTable className="hidden lg:block">
                    <THead>
                      <TH sortKey="transferDate" sort={sort} onSort={onSort}>التاريخ</TH>
                      <TH>الاتجاه</TH>
                      <TH>من فرع</TH>
                      <TH>إلى فرع</TH>
                      <TH>المنتجات</TH>
                      <TH>الفاتورة</TH>
                      <TH numeric sortKey="totalCost" sort={sort} onSort={onSort}>التكلفة</TH>
                    </THead>
                    <tbody>
                      {items.map((record) => {
                        const { text, remaining } = preview(record);
                        return (
                          <TR
                            key={record.id}
                            className="cursor-pointer"
                            tabIndex={0}
                            aria-label={`تفاصيل التحويل ${record.invoiceNumber}`}
                            onClick={() => openTransfer(record.id)}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                openTransfer(record.id);
                              }
                            }}
                          >
                            <TD className="tabular">{formatDay(record.transferDate)}</TD>
                            <TD>{directionBadge(record)}</TD>
                            <TD>{record.sourceBranchName}</TD>
                            <TD>{record.destinationBranchName}</TD>
                            <TD className="max-w-72 text-muted" title={record.lines.map((line) => `${line.productName} × ${line.quantity}`).join('، ')}>
                              <div className="flex min-w-0 items-center">
                                <span className="min-w-0 truncate">{text}</span>
                                {remaining > 0 ? <Badge variant="neutral" className="ms-2 shrink-0">+{remaining} أخرى</Badge> : null}
                              </div>
                            </TD>
                            <TD className="tabular text-muted" dir="ltr">{record.invoiceNumber}</TD>
                            <TD numeric className="font-semibold">{record.totalCost} ج.م</TD>
                          </TR>
                        );
                      })}
                    </tbody>
                  </DataTable>
                  <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                    {items.map((record) => {
                      const { text, remaining } = preview(record);
                      return (
                        <RowCard
                          key={record.id}
                          onSelect={() => openTransfer(record.id)}
                          title={<>{record.sourceBranchName} ← {record.destinationBranchName}</>}
                          badge={directionBadge(record)}
                          meta={(
                            <>
                              <p className="text-xs text-muted tabular">{formatDay(record.transferDate)} · <span dir="ltr">{record.invoiceNumber}</span></p>
                              <p className="truncate text-xs text-muted">{text}{remaining > 0 ? ` +${remaining}` : ''}</p>
                            </>
                          )}
                          aside={<p className="text-sm font-semibold tabular">{record.totalCost} ج.م</p>}
                        />
                      );
                    })}
                  </ul>
                  <SmartPagination
                    page={page}
                    totalPages={transfers.data?.meta.totalPages ?? 0}
                    onPage={list.setPage}
                    {...(total === undefined ? {} : {
                      summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
                    })}
                  />
                </div>
              )}
            </Card>
          </div>
        );
      })()}

      {selected ? (
        <Modal
          title={`تفاصيل التحويل ${selected.invoiceNumber}`}
          className="max-h-[90dvh] max-w-2xl overflow-y-auto"
          onClose={() => setSelectedId(null)}
        >
          <div className="rounded-control border border-line bg-surface/40 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium">
                <span className="truncate">{selected.sourceBranchName}</span>
                <ArrowLeftRight className="size-4 shrink-0 text-muted" aria-hidden />
                <span className="truncate">{selected.destinationBranchName}</span>
              </div>
              <Badge variant="neutral">{formatDay(selected.transferDate)}</Badge>
            </div>
            <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">الفاتورة</dt>
                <dd className="tabular font-medium">{selected.invoiceNumber}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">التكلفة الإجمالية</dt>
                <dd className="tabular font-semibold">{selected.totalCost}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">الملاحظة</dt>
                <dd className="font-medium">{selected.note ?? '—'}</dd>
              </div>
              <div className="flex items-center justify-between gap-2">
                <dt className="text-muted">تاريخ الإنشاء</dt>
                <dd className="tabular text-muted"><time dateTime={selected.createdAt}>{formatTransferCreatedAt(selected.createdAt)}</time></dd>
              </div>
            </dl>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">المنتجات ({selected.lines.length})</p>
            <Card className="overflow-hidden">
              <DataTable>
                <THead>
                  <TH>المنتج</TH>
                  <TH>الكمية</TH>
                  <TH>سعر الوحدة</TH>
                  <TH>الإجمالي</TH>
                </THead>
                <tbody>
                  {selected.lines.map((line) => (
                    <TR key={`${line.sourceProductId}-${line.destinationProductId}`}>
                      <TD className="font-medium">{line.productName}<div className="space-y-1 text-xs">{line.batches?.map((batch) => <p key={batch.batchId}>#{batch.batchId} × {Number(batch.quantity)} · <BatchExpiry expiryDate={batch.expiryDate} /></p>)}</div></TD>
                      <TD className="tabular">× {line.quantity}</TD>
                      <TD className="tabular text-muted">{line.unitCost}</TD>
                      <TD className="tabular font-semibold">{line.lineTotal}</TD>
                    </TR>
                  ))}
                </tbody>
              </DataTable>
            </Card>
          </div>

          {printError ? <FieldError>{printError}</FieldError> : null}
          <div className="flex justify-end gap-2 border-t border-line/70 pt-3">
            <Button
              variant="secondary"
              disabled={printTransfer !== null}
              onClick={printSelected}
            >
              <Printer className="size-4" aria-hidden />
              طباعة التحويل
            </Button>
            <Button variant="ghost" onClick={() => setSelectedId(null)}>إغلاق</Button>
          </div>
        </Modal>
      ) : null}
      {printTransfer ? (
        <StockTransferReceipt
          transfer={printTransfer}
          onPrinted={finishPrinting}
          onPrintError={setPrintError}
        />
      ) : null}
    </section>
  );
}
