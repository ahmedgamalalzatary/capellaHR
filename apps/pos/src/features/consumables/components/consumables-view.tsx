'use client';

import { BatchPicker, BatchExpiry } from '@/features/products';
import { isBatchSelectionComplete } from '@capella/contracts';
import type { BatchSelection } from '@capella/contracts';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, PackageOpen } from 'lucide-react';
import { type ReactNode, type SetStateAction, useEffect, useMemo, useState } from 'react';
import { Badge, Button, Card, CardContent, DataTable, EmptyState, Input, Label, Modal, PageHeader, SectionHeading, Select, SortableTH, type SortState, TD, TH, THead, TR } from '@capella/ui';

import { Pagination } from '@/components/data/pagination';
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError, Notice } from '@/components/feedback/notice';
import { useCanEdit, useSession } from '@/features/auth';
import { QueueReassignmentDialog } from '@/features/sales';
import { listCatalogBranches } from '@/features/catalog';
import { useAdminBranch } from '@/hooks/use-admin-branch';
import { notifyError, notifySuccess } from '@/lib/notify';
import { listAllProducts } from '@/features/products';
import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';
import {
  configureConsumable, listConsumableBalances, listConsumableServices,
  recordServiceConsumptions, transferConsumableStock, updateServiceExecutionStatus, type ConsumableBalance,
  type ConsumableServiceExecution,
} from '../api/consumables-api';

type Tab = 'status' | 'consumables' | 'stock';
type Usage = { batches?: BatchSelection[] | undefined; productId: number | ''; quantity: string };
const emptyUsages = (): Usage[] => [{ productId: '', quantity: '' }];
const errorText = (error: unknown) => error instanceof ApiError || error instanceof Error
  ? error.message : 'تعذر تنفيذ العملية.';

/**
 * Service status actions carry the tone of the state they move the row to, and the
 * row's current state is the filled one, so a row's state reads at a glance instead
 * of from three identical buttons. Passed to `Button`, whose class merge replaces its
 * own variant colours with these.
 */
const statusActionClass = {
  pending: 'border border-line-strong bg-paper text-muted hover:border-brand hover:bg-surface hover:text-ink aria-pressed:border-brand aria-pressed:bg-brand aria-pressed:text-paper aria-pressed:hover:bg-brand-deep',
  inProgress: 'border border-warning/25 bg-warning-soft text-warning hover:border-warning/45 hover:bg-warning-soft aria-pressed:border-warning aria-pressed:bg-warning aria-pressed:text-paper aria-pressed:hover:bg-warning aria-pressed:hover:brightness-90',
  /** Finishing is the terminal step, so it is the solid call to action in every row. */
  done: 'border border-success bg-success text-paper hover:bg-success hover:brightness-90',
  quiet: 'px-2 text-muted',
} as const;

function TabButton({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" role="tab" aria-selected={active} onClick={onClick} className={`inline-flex min-h-11 items-center gap-2 border-b-2 px-3 text-sm font-medium ${active ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}>{children}</button>;
}

/** What Reception sees in place of the status buttons. */
const serviceStatusLabel: Record<ConsumableServiceExecution['status'], string> = {
  pending: 'لم تبدأ', in_progress: 'قيد التنفيذ', completed: 'تمت', overdue: 'متأخرة', canceled: 'ملغاة',
};

function ServicesTable({ items, mode, selected, onToggle, onStatus, statusPending, page, totalPages, onPage, isAdmin, canEdit, canReassign, onReassign }: {
  items: ConsumableServiceExecution[]; mode: 'status' | 'consumables'; selected: number[];
  onToggle: (item: ConsumableServiceExecution) => void;
  onStatus: (item: ConsumableServiceExecution, status: 'pending' | 'in_progress' | 'completed') => void;
  statusPending: boolean;
  page: number;
  totalPages: number;
  onPage: (page: number) => void;
  isAdmin: boolean;
  /** Reception: plain status labels, no selection. */
  canEdit: boolean;
  /** Reception may still move an unfinished service to another employee. */
  canReassign: boolean;
  onReassign: (item: ConsumableServiceExecution) => void;
}) {
  const selectable = mode === 'consumables' && canEdit;
  if (!items.length) return <EmptyState title={mode === 'status' ? 'لا توجد خدمات' : 'لا توجد خدمات مكتملة'} />;
  return <><DataTable><THead>{selectable ? <TH>اختيار</TH> : null}<TH>الخدمة</TH><TH>الدور</TH><TH>العميل</TH><TH>الموظف</TH><TH>الفاتورة</TH><TH>الحالة</TH></THead><tbody>{items.map((item) => <TR key={item.id}>
    {selectable ? <TD>{item.consumptionRecorded ? null : <input type="checkbox" aria-label={`اختيار الخدمة ${item.queueNumber}`} checked={selected.includes(item.id)} onChange={() => onToggle(item)} />}</TD> : null}
    <TD className="font-medium">{item.serviceName}</TD>
    <TD><Badge variant={item.status === 'overdue' ? 'warning' : 'neutral'}>{item.queueNumber}</Badge></TD>
    <TD>{item.clientName ?? item.clientPhone ?? '—'}</TD><TD>{item.employeeName ?? '—'}</TD><TD>{item.invoiceNumber}</TD>
    <TD>
      {mode === 'consumables' ? <Badge variant={item.consumptionRecorded ? 'success' : 'warning'}>{item.consumptionRecorded ? 'مسجلة' : 'لم تسجل'}</Badge>
        : !canEdit ? <div className="flex flex-wrap items-center gap-1"><Badge variant={item.status === 'completed' ? 'success' : item.status === 'overdue' ? 'warning' : 'neutral'}>{serviceStatusLabel[item.status]}</Badge>{canReassign && item.status !== 'completed' && item.status !== 'canceled' ? <Button size="sm" variant="ghost" className={statusActionClass.quiet} onClick={() => onReassign(item)}>تغيير الموظف</Button> : null}</div>
        : item.status === 'completed' ? <div className="flex flex-wrap items-center gap-1"><Badge variant="success">تمت</Badge>{isAdmin ? <Button size="sm" variant="ghost" className={statusActionClass.quiet} onClick={() => onReassign(item)}>تغيير الموظف</Button> : null}</div>
          : <div className="flex flex-wrap items-center gap-1">
            <Button size="sm" aria-pressed={item.status === 'pending'} className={statusActionClass.pending} disabled={statusPending} onClick={() => onStatus(item, 'pending')}>لم تبدأ</Button>
            <Button size="sm" aria-pressed={item.status === 'in_progress'} className={statusActionClass.inProgress} disabled={statusPending} onClick={() => onStatus(item, 'in_progress')}>قيد التنفيذ</Button>
            <Button size="sm" className={statusActionClass.done} disabled={statusPending} onClick={() => onStatus(item, 'completed')}>تمت</Button>
            {item.status !== 'canceled' ? <Button size="sm" variant="ghost" className={statusActionClass.quiet} onClick={() => onReassign(item)}>تغيير الموظف</Button> : null}
          </div>}
    </TD>
  </TR>)}</tbody></DataTable><Pagination summary={<>صفحة <span className="tabular">{page}</span></>} previousDisabled={page <= 1} nextDisabled={page >= totalPages} onPrevious={() => onPage(page - 1)} onNext={() => onPage(page + 1)} page={page} totalPages={totalPages} onPage={onPage} persistenceKey={mode === 'status' ? 'pos:consumables:services' : 'pos:consumables:usage'} resultSetKey={JSON.stringify({ mode })} /></>;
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
    <label className="flex w-fit items-center gap-2 rounded-control border border-line px-3 py-2 text-sm"><input type="checkbox" checked={noConsumables} onChange={(event) => { setNoConsumables(event.target.checked); if (event.target.checked) rawSetUsages(emptyUsages()); }} />لم تُستخدم مستهلكات</label>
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

function StockPanel({ branchId, balances, allBalances, meta, onPage, refresh, isAdmin, initialProductId }: { branchId: number | undefined; balances: ConsumableBalance[]; allBalances: ConsumableBalance[]; meta: { page: number; totalPages: number }; onPage: (page: number) => void; refresh: () => Promise<void>; isAdmin: boolean; initialProductId?: number }) {
  const [configProductId, setConfigProductId] = useState<number | ''>(initialProductId ?? '');
  const [configOpen, setConfigOpen] = useState(initialProductId !== undefined);
  const [transferOpen, setTransferOpen] = useState(false);
  const [unit, setUnit] = useState<'ml' | 'gm'>('ml'); const [packageSize, setPackageSize] = useState('');
  const [transferProductId, setTransferProductId] = useState<number | ''>(''); const [direction, setDirection] = useState<'reserve' | 'return'>('reserve'); const [packages, setPackages] = useState('1');
  const [transferBatches, setTransferBatches] = useState<BatchSelection[] | undefined>();
  const params = branchId === undefined ? {} : { branchId };
  const products = useQuery({ queryKey: ['consumables-products', branchId], queryFn: () => listAllProducts(params), enabled: isAdmin });
  const configure = useMutation({ mutationFn: () => configureConsumable(Number(configProductId), { ...params, unit, packageSize }), onSuccess: async () => { setConfigOpen(false); notifySuccess('تم حفظ إعداد المستهلك.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const transfer = useMutation({ mutationFn: () => transferConsumableStock(Number(transferProductId), { ...params, direction, packages: Number(packages), ...(transferBatches === undefined ? {} : { batches: transferBatches }) }), onSuccess: async () => { setTransferOpen(false); notifySuccess('تم تنفيذ التحويل.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const pending = configure.isPending || transfer.isPending;
  const [sort, setSort] = useState<SortState | null>(null);
  const ordered = useMemo(() => {
    if (!sort) return balances;
    const dir = sort.direction === 'asc' ? 1 : -1;
    return [...balances].sort((a, b) => {
      switch (sort.key) {
        case 'product': return a.productName.localeCompare(b.productName, 'ar') * dir;
        case 'sellable': return (Number(a.sellableQuantity) - Number(b.sellableQuantity)) * dir;
        case 'consumable': return (Number(a.consumableQuantity) - Number(b.consumableQuantity)) * dir;
        default: return 0;
      }
    });
  }, [balances, sort]);
  return <div className="space-y-5">{isAdmin ? <>
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" onClick={() => setConfigOpen(true)}>إعداد منتج كمستهلك</Button>
      <Button variant="secondary" onClick={() => setTransferOpen(true)}>تحويل عبوات كاملة</Button>
    </div>
    {configOpen ? (
      <Modal title="إعداد منتج كمستهلك" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!pending) setConfigOpen(false); }}>
        <Select aria-label="منتج إعداد المستهلك" value={configProductId} onChange={(event) => setConfigProductId(event.target.value ? Number(event.target.value) : '')}><option value="">اختر المنتج</option>{products.data?.items.map((product) => <option key={product.id} value={product.id}>{product.name}</option>)}</Select><div className="flex gap-2"><Select aria-label="وحدة المستهلك" value={unit} onChange={(event) => setUnit(event.target.value as 'ml' | 'gm')}><option value="ml">ml</option><option value="gm">gm</option></Select><Input aria-label="حجم العبوة" type="number" min="0.001" step="0.001" value={packageSize} onChange={(event) => setPackageSize(event.target.value)} /></div>
        {configure.error ? <FieldError>{errorText(configure.error)}</FieldError> : null}
        <div className="flex flex-wrap gap-2">
          <Button disabled={!configProductId || !Number(packageSize) || pending} onClick={() => configure.mutate()}>حفظ الإعداد</Button>
          <Button variant="ghost" disabled={pending} onClick={() => setConfigOpen(false)}>إلغاء</Button>
        </div>
      </Modal>
    ) : null}
    {transferOpen ? (
      <Modal title="تحويل عبوات كاملة" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!pending) setTransferOpen(false); }}>
        <Select aria-label="منتج التحويل" value={transferProductId} onChange={(event) => (() => { setTransferBatches(undefined); setTransferProductId(event.target.value ? Number(event.target.value) : ''); })()}><option value="">اختر المستهلك</option>{allBalances.map((item) => <option key={item.productId} value={item.productId}>{item.productName}</option>)}</Select><div className="flex gap-2"><Select aria-label="اتجاه التحويل" value={direction} onChange={(event) => (() => { setTransferBatches(undefined); setDirection(event.target.value as 'reserve' | 'return'); })()}><option value="reserve">حجز من مخزون البيع</option><option value="return">إرجاع لمخزون البيع</option></Select><Input aria-label="عدد العبوات" type="number" min="1" step="1" value={packages} onChange={(event) => setPackages(event.target.value)} /></div>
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
  </> : null}
    <Card><CardContent className="p-4"><SectionHeading title="أرصدة المستهلكات" /><DataTable><THead><SortableTH label="المنتج" sortKey="product" sort={sort} onSort={setSort} className="whitespace-nowrap px-2 py-2.5 text-xs font-semibold tracking-wide" /><SortableTH label="مخزون البيع" sortKey="sellable" sort={sort} onSort={setSort} className="whitespace-nowrap px-2 py-2.5 text-xs font-semibold tracking-wide" /><SortableTH label="رصيد المستهلك" sortKey="consumable" sort={sort} onSort={setSort} className="whitespace-nowrap px-2 py-2.5 text-xs font-semibold tracking-wide" /><TH>حجم العبوة</TH></THead><tbody>{ordered.map((item) => <TR key={item.productId}><TD>{item.productName}<div className="space-y-1 text-xs">{item.batches?.filter((batch) => batch.quantity > 0 || Number(batch.consumableQuantity) > 0).map((batch) => <p key={batch.batchId}>#{batch.batchId} · <BatchExpiry expiryDate={batch.expiryDate} /> · {batch.quantity} عبوة / {batch.consumableQuantity} {item.unit}</p>)}</div></TD><TD>{item.sellableQuantity}</TD><TD>{item.consumableQuantity} {item.unit}</TD><TD>{item.packageSize} {item.unit}</TD></TR>)}</tbody></DataTable><Pagination summary={<>صفحة <span className="tabular">{meta.page}</span></>} previousDisabled={meta.page <= 1} nextDisabled={meta.page >= meta.totalPages} onPrevious={() => onPage(meta.page - 1)} onNext={() => onPage(meta.page + 1)} page={meta.page} totalPages={meta.totalPages} onPage={onPage} persistenceKey="pos:consumables:stock" resultSetKey={JSON.stringify({ branchId })} /></CardContent></Card></div>;
}

export function ConsumablesView() {
  const cache = useQueryClient(); const session = useSession(); const { branchId, setBranchId, isAdmin } = useAdminBranch();
  // Reception follows client services and stock; its one change is moving an unfinished service to another employee.
  const canEdit = useCanEdit();
  const isReception = session.data?.actor.type === 'reception';
  const search = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
  // Deep links (e.g. product label → ?productId=&branchId=) adopt their branch once, then shared state takes over.
  useEffect(() => {
    const urlBranch = Number(search?.get('branchId'));
    if (urlBranch > 0) setBranchId(urlBranch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [tab, setTab] = useState<Tab>(() => search?.has('productId') ? 'stock' : 'status');
  const [statusPage, setStatusPage] = useState(1);
  const [consumablesPage, setConsumablesPage] = useState(1);
  const [stockPage, setStockPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [reassigning, setReassigning] = useState<ConsumableServiceExecution | null>(null);
  const [selectedServiceId, setSelectedServiceId] = useState<number>();
  const [selectionHint, setSelectionHint] = useState<string>();
  const [completionOpen, setCompletionOpen] = useState(false);
  const clearSelection = () => { setSelected([]); setSelectedServiceId(undefined); setSelectionHint(undefined); setCompletionOpen(false); };
  const cashierSessionId = Number(search?.get('cashierSessionId')) || undefined;
  const productId = Number(search?.get('productId')) || undefined;
  const ready = session.isSuccess && (!isAdmin || branchId !== undefined);
  // Cashiers are server-pinned to their session branch: never send a stored
  // admin branch on their queries or mutations.
  const params = !isAdmin || branchId === undefined ? {} : { branchId };
  const branches = useQuery({ queryKey: ['consumables-branches'], queryFn: () => fetchAllPages((page) => listCatalogBranches(page)), enabled: isAdmin });
  const balances = useQuery({ queryKey: ['consumables-balances', branchId, stockPage], queryFn: () => listConsumableBalances({ ...params, page: stockPage, pageSize: 20 }), enabled: ready });
  const balanceOptions = useQuery({ queryKey: ['consumables-balance-options', branchId], queryFn: () => fetchAllPages((page) => listConsumableBalances({ ...params, page, pageSize: 100 }), (balance) => balance.productId), enabled: ready });
  const services = useQuery({ queryKey: ['consumables-services', branchId, tab, cashierSessionId, tab === 'status' ? statusPage : consumablesPage], queryFn: () => listConsumableServices({ ...params, ...(cashierSessionId ? { cashierSessionId } : {}), status: tab === 'consumables' ? 'completed' : 'operational', page: tab === 'consumables' ? consumablesPage : statusPage, pageSize: 20 }), enabled: ready && tab !== 'stock' });
  const refresh = async () => { await Promise.all([cache.invalidateQueries({ queryKey: ['product-batches'] }), cache.invalidateQueries({ queryKey: ['erp-products'] }), cache.invalidateQueries({ queryKey: ['consumables-balance-options'] }), cache.invalidateQueries({ queryKey: ['erp-reports'] }),cache.invalidateQueries({ queryKey: ['consumables-balances'] }), cache.invalidateQueries({ queryKey: ['consumables-services'] })]); };
  const statusMutation = useMutation({
    mutationFn: ({ item, status }: { item: ConsumableServiceExecution; status: 'pending' | 'in_progress' | 'completed' }) => updateServiceExecutionStatus({
      ...params, serviceQueueEntryIds: [item.id], status,
    }),
    onSuccess: async () => { notifySuccess('تم تحديث حالة الخدمة.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const changeTab = (next: Tab) => { setTab(next); clearSelection(); if (next === 'status') setStatusPage(1); if (next === 'consumables') setConsumablesPage(1); if (next === 'stock') setStockPage(1); };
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
  return <section className="space-y-6"><PageHeader title="خدمات العملاء والمستهلكات" description={canEdit ? 'تابع خدمات العملاء، سجّل استهلاكها، وأدر رصيد المنتجات المستخدمة.' : 'تابع خدمات العملاء ورصيد المنتجات المستخدمة.'} />
    {isAdmin ? <Card><CardContent className="space-y-1.5 p-4"><Label htmlFor="consumables-branch">الفرع</Label><Select id="consumables-branch" className="max-w-sm" disabled={branches.isPending || branches.isError} value={branchId ?? ''} onChange={(event) => { setBranchId(event.target.value ? Number(event.target.value) : undefined); clearSelection(); setStatusPage(1); setConsumablesPage(1); setStockPage(1); }}><option value="">اختر الفرع</option>{branches.data?.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</Select>{branches.isError ? <FieldError>تعذر تحميل الفروع. <Button variant="secondary" size="sm" className="mt-2" onClick={() => void branches.refetch()}>إعادة المحاولة</Button></FieldError> : null}</CardContent></Card> : null}
    <div role="tablist" aria-label="خدمات العملاء والمستهلكات" className="flex gap-1 overflow-x-auto border-b border-line"><TabButton active={tab === 'status'} onClick={() => changeTab('status')}><Clock3 className="size-4" />حالة الخدمات</TabButton><TabButton active={tab === 'consumables'} onClick={() => changeTab('consumables')}><CheckCircle2 className="size-4" />تسجيل المستهلكات</TabButton><TabButton active={tab === 'stock'} onClick={() => changeTab('stock')}><PackageOpen className="size-4" />مخزون المستهلكات</TabButton></div>
    {!session.isSuccess ? <LoadingState label="جارٍ التحقق من الجلسة…" /> : !ready ? <EmptyState title="اختر فرعاً للمتابعة" /> : tab === 'stock' ? (balances.isPending ? <LoadingState label="جارٍ تحميل المستهلكات…" /> : balances.isError ? <LoadError message="تعذر تحميل أرصدة المستهلكات." onRetry={() => void balances.refetch()} /> : <StockPanel branchId={branchId} balances={balances.data?.items ?? []} allBalances={balanceOptions.data ?? []} meta={{ page: balances.data?.meta.page ?? stockPage, totalPages: balances.data?.meta.totalPages ?? 1 }} onPage={setStockPage} refresh={refresh} isAdmin={isAdmin} {...(productId === undefined ? {} : { initialProductId: productId })} />) : <Card><CardContent className="p-0">{selectionHint ? <p role="status" className="border-b border-line px-4 py-2 text-sm text-warning">{selectionHint}</p> : null}{services.isPending ? <LoadingState label="جارٍ تحميل خدمات العملاء…" /> : services.isError ? <LoadError className="m-4" message="تعذر تحميل خدمات العملاء." onRetry={() => void services.refetch()} /> : <ServicesTable items={services.data?.items ?? []} mode={tab} selected={selected} onToggle={toggle} statusPending={statusMutation.isPending} page={services.data?.meta.page ?? (tab === 'consumables' ? consumablesPage : statusPage)} totalPages={services.data?.meta.totalPages ?? 1} onPage={tab === 'consumables' ? setConsumablesPage : setStatusPage} onStatus={(item, status) => statusMutation.mutate({ item, status })} isAdmin={isAdmin} canEdit={canEdit} canReassign={canEdit || isReception} onReassign={setReassigning} />}{statusMutation.isError ? <FieldError>{errorText(statusMutation.error)}</FieldError> : null}</CardContent></Card>}
    {canEdit && tab === 'consumables' && selected.length && ready ? (
      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-2 rounded-card border border-line bg-paper p-3 shadow-raised pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <span role="status" className="tabular me-auto text-sm font-medium text-ink">{`${selected.length} محددة`}</span>
        <Button variant="ghost" onClick={clearSelection}>إلغاء الاختيار</Button>
        <Button aria-label="تسجيل مستهلكات المحدد" onClick={() => setCompletionOpen(true)}>تسجيل المستهلكات</Button>
      </div>
    ) : null}
    {canEdit && tab === 'consumables' && selected.length && ready && completionOpen ? <CompletionPanel selected={selected} balances={balanceOptions.data ?? []} balancesError={balanceOptions.isError} onRetryBalances={() => void balanceOptions.refetch()} branchId={branchId} onCompleted={async () => { clearSelection(); await refresh(); }} onClose={() => setCompletionOpen(false)} /> : null}
    {canEdit && reassigning ? <QueueReassignmentDialog ticket={reassigning} isAdmin={isAdmin} {...(branchId === undefined ? {} : { branchId })} onClose={() => setReassigning(null)} onUpdated={() => { void refresh(); void cache.invalidateQueries({ queryKey: ['erp-sales'] }); void cache.invalidateQueries({ queryKey: ['erp-commissions'] }); void cache.invalidateQueries({ queryKey: ['erp-reports'] }); }} /> : null}
  </section>;
}
