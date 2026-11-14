'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  Barcode,
  CalendarClock,
  CircleCheck,
  CircleDot,
  FlaskConical,
  History,
  Link2,
  ListFilter,
  Package,
  PackageX,
  Pencil,
  Plus,
  Printer,
  Scale,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  ConfirmDialog,
  DataTable,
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

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { DraftNotice } from '@/components/feedback/draft-notice';
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { SuccessState } from '@/components/feedback/success-state';

import { useCanEdit, useSession } from '@/features/auth';
import { ProductSyncView, listLinkedProductIds } from '@/features/product-sync';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { useFormDraft } from '@/lib/form-draft';

import {
  activateProduct,
  adjustProductStock,
  createProduct,
  generateProductBarcode,
  getProductActivationPrice,
  listProducts,
  listStockMovements,
  updateProduct,
  type Product,
  type MovementOrderBy,
  type ProductOrderBy,
  type StockMovementReason,
} from '../api/products-api';
import { productQueryKeys } from '../query-keys';
import { BatchManagement } from './batch-management';
import { BatchPicker } from './batch-picker';
import type { BatchSelection } from '@capella/contracts';
import { ProductLabelSheet } from './product-label-sheet';

const reasonLabels: Record<StockMovementReason, string> = {
  opening_stock: 'رصيد افتتاحي', count_correction: 'تصحيح جرد', wastage: 'هالك',
  damage: 'تالف', sale: 'بيع', purchase: 'شراء', purchase_cancellation: 'إلغاء شراء', refund: 'مرتجع', void: 'إلغاء بيع',
};
const REASONS = Object.keys(reasonLabels) as StockMovementReason[];
const sourceLabels: Record<string, string> = {
  adjustment: 'تسوية يدوية', sale: 'فاتورة بيع', purchase: 'فاتورة شراء',
  purchase_cancellation: 'إلغاء شراء', refund: 'مرتجع', void: 'إلغاء',
};
const errorText = (value: unknown) => value instanceof ApiError ? value.message : 'تعذر تنفيذ العملية. حاول مرة أخرى.';
const cairoDate = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo',
}).format(new Date(value));

type Tab = 'products' | 'history' | 'links';
const TABS: readonly Tab[] = ['products', 'history', 'links'];
/**
 * The page's address (D5). Both lists share the search box, sort and page; changing
 * tab clears them because each tab searches and sorts different things.
 */
const LIST_DEFAULTS: Readonly<Record<
  'tab' | 'q' | 'status' | 'stock' | 'sort' | 'dir' | 'reason' | 'from' | 'to',
  string
>> = { tab: 'products', q: '', status: '', stock: '', sort: '', dir: '', reason: '', from: '', to: '' };
type ListKey = keyof typeof LIST_DEFAULTS;
const FILTER_KEYS: readonly ListKey[] = ['status', 'stock', 'reason', 'from', 'to'];
const CLEAR_ALL: Partial<Record<ListKey, string>> = { q: '', status: '', stock: '', reason: '', from: '', to: '' };
const PRODUCT_ORDER: readonly ProductOrderBy[] = ['name', 'barcode', 'price', 'cost', 'quantity'];
const MOVEMENT_ORDER: readonly MovementOrderBy[] = ['createdAt', 'product', 'reason', 'source', 'actor'];
const STATUS_LABELS: Record<string, string> = { active: 'نشط', inactive: 'موقوف', awaiting: 'بانتظار أول مخزون' };
const STOCK_LABELS: Record<string, string> = { low: 'منخفض', out: 'نفد' };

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

export function ProductStockView() {
  const queryClient = useQueryClient();
  /**
   * A cashier manages the products of their own branch: the server pins every request to the
   * branch of their account, so only an admin picks which branch to work on.
   */
  const session = useSession();
  const isAdmin = session.data?.actor.type === 'admin';
  // Reception browses and prints labels only.
  const canEdit = useCanEdit();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const requestedTab: Tab = (TABS as readonly string[]).includes(values.tab) ? values.tab as Tab : 'products';
  const tab: Tab = !isAdmin && requestedTab === 'links' ? 'products' : requestedTab;
  const tabs = [
    { id: 'products' as const, label: 'المنتجات', icon: Package },
    { id: 'history' as const, label: 'سجل المخزون', icon: History },
    ...(isAdmin ? [{ id: 'links' as const, label: 'ربط الفروع', icon: Link2 }] : []),
  ];
  const { branchId: selectedBranchId } = usePageBranch();
  const [createOpen, setCreateOpen] = useState(false);
  const branchId = isAdmin ? selectedBranchId : undefined;
  const scopeReady = session.isSuccess && (!isAdmin || selectedBranchId !== undefined);
  const [editing, setEditing] = useState<Product | null>(null);
  const [confirmingToggle, setConfirmingToggle] = useState<Product | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('0');
  const [commissionPercent, setCommissionPercent] = useState('0');
  const [threshold, setThreshold] = useState('0');
  const [barcode, setBarcode] = useState('');
  const [labelling, setLabelling] = useState<Product | null>(null);
  const [labelCopies, setLabelCopies] = useState('1');
  const [labelJob, setLabelJob] = useState<Product[] | null>(null);
  const labelCount = Number(labelCopies);
  const validLabelCount = Number.isInteger(labelCount) && labelCount >= 1 && labelCount <= 1000;
  const [managingBatches, setManagingBatches] = useState<Product | null>(null);
  const [activating, setActivating] = useState<Product | null>(null);
  /** Null until the Admin types; until then the sender's price shows through. */
  const [activationPrice, setActivationPrice] = useState<string | null>(null);
  const [adjustmentBatches, setAdjustmentBatches] = useState<BatchSelection[] | undefined>();
  const [adjustmentExpiry, setAdjustmentExpiry] = useState('');
  const [adjusting, setAdjusting] = useState<Product | null>(null);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState<'count_correction' | 'wastage' | 'damage'>('count_correction');
  const [note, setNote] = useState('');
  const [successMessage, setSuccessMessage] = useState<string>();

  // Open forms and product/batch picks belong to the previous branch: drop them on a branch switch.
  const [scopeBranchId, setScopeBranchId] = useState(selectedBranchId);
  if (scopeBranchId !== selectedBranchId) {
    setScopeBranchId(selectedBranchId);
    setEditing(null); setCreateOpen(false); setConfirmingToggle(null); setAdjusting(null);
    setManagingBatches(null);
    setLabelling(null);
  }
  // A page number from the previous branch's list means nothing in the next one.
  const pageBranch = useRef(selectedBranchId);
  useEffect(() => {
    if (pageBranch.current === selectedBranchId) return;
    pageBranch.current = selectedBranchId;
    if (page > 1) list.setPage(1);
  }, [selectedBranchId, page, list]);

  const search = values.q.trim();
  const status = values.status in STATUS_LABELS ? values.status : '';
  const stock = values.stock in STOCK_LABELS ? values.stock : '';
  const chosenDir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const productOrder = (PRODUCT_ORDER as readonly string[]).includes(values.sort) ? values.sort as ProductOrderBy : undefined;
  const productSort: ColumnSort | null = productOrder && chosenDir ? { key: productOrder, direction: chosenDir } : null;
  const movementSort: ColumnSort | null = (MOVEMENT_ORDER as readonly string[]).includes(values.sort) && chosenDir ? { key: values.sort, direction: chosenDir } : null;
  const movementReason = (REASONS as readonly string[]).includes(values.reason) ? values.reason as StockMovementReason : '';
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const productParams = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(search ? { search } : {}),
    ...(stock === 'low' ? { lowStock: true } : stock === 'out' ? { outOfStock: true } : {}),
    ...(status === 'awaiting' ? { awaitingFirstStock: true }
      : status ? { isActive: status === 'active' } : {}),
    ...(productSort ? { orderBy: productSort.key as ProductOrderBy, orderDir: productSort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const movementParams = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(search ? { search } : {}),
    ...(movementReason ? { reason: movementReason } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(movementSort ? { orderBy: movementSort.key as MovementOrderBy, orderDir: movementSort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const products = useQuery({
    queryKey: productQueryKeys.list(productParams),
    queryFn: () => listProducts(productParams),
    enabled: scopeReady && tab === 'products',
    placeholderData: (previous) => previous,
  });
  const movements = useQuery({
    queryKey: productQueryKeys.movements(movementParams),
    queryFn: () => listStockMovements(movementParams),
    enabled: scopeReady && tab === 'history',
    placeholderData: (previous) => previous,
  });
  /** Which products are tied to another branch; the badge is the Admin's view. */
  const linkedProducts = useQuery({
    queryKey: ['sync-linked', branchId],
    queryFn: () => listLinkedProductIds(branchId!),
    enabled: isAdmin && branchId !== undefined && tab === 'products',
  });
  const linkedIds = new Set(linkedProducts.data ?? []);
  const refresh = () => invalidateErpCaches(queryClient, 'product');
  const clearProductForm = () => {
    setEditing(null);
    setCreateOpen(false);
    setName(''); setDescription(''); setPrice(''); setCost('0'); setCommissionPercent('0'); setThreshold('0'); setBarcode('');
  };
  const beginEdit = (product: Product) => {
    setCreateOpen(false);
    setAdjusting(null);
    setEditing(product);
    setName(product.name);
    setDescription(product.description ?? '');
    setPrice(product.sellingPrice);
    setCost(product.lastPurchaseCost);
    setCommissionPercent(product.commissionPercent ?? '0');
    setThreshold(String(product.lowStockThreshold));
    setBarcode(product.barcode ?? '');
  };
  const formOpen = createOpen || editing !== null;

  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(undefined), 4_000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  /** A new product only: editing starts from a stored row. */
  const draft = useFormDraft(
    editing === null && createOpen ? `product:${branchId ?? 'own'}` : null,
    { name, description, price, cost, commissionPercent, threshold, barcode },
    name.trim() !== '' || description.trim() !== '' || price.trim() !== '',
  );

  const save = useMutation({
    /**
     * A cashier's edit never carries a commission percentage, so the stored rate
     * stays untouched — hiding the field cannot quietly reset it to zero. A new
     * product has no rate to preserve, so its create still sends the form value.
     */
    mutationFn: () => {
      const facts = {
        branchId, name, description, sellingPrice: price, lastPurchaseCost: cost,
        lowStockThreshold: Number(threshold), barcode,
      };
      if (!editing) return createProduct({ ...facts, commissionPercent });
      return isAdmin
        ? updateProduct(editing.id, { ...facts, commissionPercent })
        : updateProduct(editing.id, facts);
    },
    onSuccess: async () => { clearProductForm(); setSuccessMessage('تم حفظ المنتج.'); notifySuccess('تم حفظ المنتج.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const toggle = useMutation({
    mutationFn: (product: Product) => updateProduct(
      product.id,
      { branchId, isActive: !product.isActive },
    ),
    onSuccess: async (_saved, product) => { setConfirmingToggle(null); setSuccessMessage(product.isActive ? 'تم إيقاف المنتج.' : 'تم تفعيل المنتج.'); notifySuccess(product.isActive ? 'تم إيقاف المنتج.' : 'تم تفعيل المنتج.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  /** The count on the shelf is what the operator knows; the delta is derived from it. */
  const countedNumber = Number(counted);
  const wholeUnits = counted.trim() !== '' && Number.isInteger(countedNumber) && countedNumber >= 0;
  const quantityDelta = adjusting && wholeUnits ? countedNumber - adjusting.quantity : 0;
  const destructiveReason = reason === 'wastage' || reason === 'damage';
  const adjustHint = !adjusting ? null
    : counted.trim() !== '' && !wholeUnits ? 'الكمية وحدات صحيحة: أدخل عدد الوحدات بدون كسور'
      : wholeUnits && quantityDelta === 0 ? `لا يوجد تغيير — الرصيد الحالي ${adjusting.quantity}`
        : wholeUnits && destructiveReason && quantityDelta > 0 ? 'الهالك والتالف يجب أن يخفضا المخزون'
          : wholeUnits ? `الفرق: ${quantityDelta > 0 ? '+' : ''}${quantityDelta} ${quantityDelta > 0 ? '(زيادة)' : '(تخفيض)'}`
            : null;
  const adjustBlocked = !wholeUnits || quantityDelta === 0 || (destructiveReason && quantityDelta > 0);
  const adjust = useMutation({
    mutationFn: () => adjustProductStock(adjusting!.id, { ...(branchId === undefined ? {} : { branchId }), quantityDelta, reason, ...(quantityDelta < 0 && adjustmentBatches ? { batches: adjustmentBatches } : {}), ...(quantityDelta > 0 && adjustmentExpiry ? { expiryDate: adjustmentExpiry } : {}), ...(note.trim() ? { note: note.trim() } : {}) }),
    onSuccess: async () => { setAdjusting(null); setCounted(''); setNote(''); setSuccessMessage('تم حفظ تسوية المخزون.'); notifySuccess('تم حفظ تسوية المخزون.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  /**
   * A product whose box already carries a supplier code keeps it and gets no
   * sticker. Only a product with no code of its own is given one of ours, which
   * is less printing and less sticking for the same scan at the till.
   */
  const generate = useMutation({
    mutationFn: (product: Product) => generateProductBarcode(product.id, branchId === undefined ? {} : { branchId }),
    onSuccess: async () => { setSuccessMessage('تم توليد الباركود.'); notifySuccess('تم توليد الباركود.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  /**
   * A product another branch copied here has no price of its own yet. The
   * sending branch's current price is the natural starting point, but the Admin
   * still types the price this branch will sell at.
   */
  const activationSuggestion = useQuery({
    queryKey: ['product-activation-price', branchId, activating?.id],
    queryFn: () => getProductActivationPrice(activating!.id, branchId === undefined ? {} : { branchId }),
    enabled: activating !== null,
  });
  const activationPriceValue = activationPrice ?? activationSuggestion.data?.sellingPrice ?? '';
  const activationPriceValid = Number(activationPriceValue) > 0;
  const activate = useMutation({
    mutationFn: () => activateProduct(activating!.id, {
      ...(branchId === undefined ? {} : { branchId }), sellingPrice: activationPriceValue,
    }),
    onSuccess: async () => { setActivating(null); setSuccessMessage('تم تفعيل المنتج.'); notifySuccess('تم تفعيل المنتج.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const commandPending = save.isPending || toggle.isPending || adjust.isPending || generate.isPending || activate.isPending;

  return (
    <section className="space-y-6">
      <PageHeader
        title="المنتجات والمخزون"
        description="إدارة الأسعار والأرصدة وحركات المخزون لكل فرع."
        actions={canEdit && scopeReady && tab === 'products' ? (
          <Button
            disabled={commandPending}
            onClick={() => { setAdjusting(null); setEditing(null); setCreateOpen(true); }}
          >
            <Plus className="size-4" aria-hidden />
            منتج جديد
          </Button>
        ) : undefined}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}

      <div role="tablist" aria-label="المنتجات والمخزون" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
        {tabs.map((item, index) => (
          <button key={item.id} id={`stock-tab-${item.id}`} type="button" role="tab"
            aria-selected={tab === item.id} aria-controls={`stock-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1}
            disabled={commandPending}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium disabled:opacity-50 ${tab === item.id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}
            onClick={() => {
              if (item.id === tab) return;
              clearProductForm(); setConfirmingToggle(null); setAdjusting(null); setManagingBatches(null); setLabelling(null); setActivating(null);
              // Each tab searches, filters and sorts different things, so it starts clean.
              list.set({ ...CLEAR_ALL, sort: '', dir: '', tab: item.id });
            }}
            onKeyDown={(event) => {
              const nextIndex = event.key === 'ArrowLeft' ? (index + 1) % tabs.length
                : event.key === 'ArrowRight' ? (index - 1 + tabs.length) % tabs.length
                  : event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : undefined;
              if (nextIndex === undefined) return;
              event.preventDefault();
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.click();
              event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIndex]?.focus();
            }}>
            <item.icon className="size-4" aria-hidden />{item.label}
          </button>
        ))}
      </div>

      {isAdmin ? <div role="tabpanel" id="stock-panel-links" aria-labelledby="stock-tab-links" hidden={tab !== 'links'}>
        {tab === 'links' ? <ProductSyncView /> : null}
      </div> : null}

      {tab === 'links' ? null : !scopeReady ? (
        <Card>
          {isAdmin
            ? <BranchRequired what="المخزون" />
            : <LoadingState label="جارٍ التحقق من الجلسة…" className="py-16" />}
        </Card>
      ) : (
        <>
          <div role="tabpanel" id="stock-panel-products" aria-labelledby="stock-tab-products" hidden={tab !== 'products'}>
          {tab === 'products' ? <>
          {formOpen ? (
            <Modal
              title={editing ? `تعديل ${editing.name}` : 'إضافة منتج'}
              className="max-h-[90dvh] max-w-2xl overflow-y-auto"
              onClose={() => { if (!commandPending) clearProductForm(); }}
            >
              <div className="space-y-4">
                <p className="text-sm text-muted">السعر والتكلفة بالجنيه؛ حد المخزون المنخفض يشغّل التنبيه في القائمة.</p>
                {draft.pending ? (
                  <DraftNotice
                    onRestore={() => {
                      const stored = draft.restore();
                      if (!stored) return;
                      setName(stored.name);
                      setDescription(stored.description);
                      setPrice(stored.price);
                      setCost(stored.cost);
                      setCommissionPercent(stored.commissionPercent ?? '0');
                      setThreshold(stored.threshold);
                      setBarcode(stored.barcode ?? '');
                    }}
                    onDiscard={draft.discard}
                  />
                ) : null}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="product-name">اسم المنتج</Label>
                    <Input id="product-name" aria-label="اسم المنتج" placeholder="اسم المنتج" disabled={commandPending} value={name} onChange={(event) => setName(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="product-description">وصف المنتج</Label>
                    <Input id="product-description" aria-label="وصف المنتج" placeholder="الوصف (اختياري)" disabled={commandPending} value={description} onChange={(event) => setDescription(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="product-price">سعر البيع</Label>
                    <Input id="product-price" aria-label="سعر البيع" className="text-start" placeholder="سعر البيع" disabled={commandPending} value={price} onChange={(event) => setPrice(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="product-cost">آخر تكلفة شراء</Label>
                    <Input id="product-cost" aria-label="آخر تكلفة شراء" className="text-start" placeholder="آخر تكلفة شراء" disabled={commandPending} value={cost} onChange={(event) => setCost(event.target.value)} />
                  </div>
                  {isAdmin ? <div className="space-y-1.5">
                    <Label htmlFor="product-commission">عمولة البائع %</Label>
                    <Input id="product-commission" aria-label="عمولة البائع %" type="number" min="0" max="100" step="0.01" className="text-start" disabled={commandPending} value={commissionPercent} onChange={(event) => setCommissionPercent(event.target.value)} />
                  </div> : null}
                  <div className="space-y-1.5">
                    <Label htmlFor="product-barcode">الباركود</Label>
                    <Input id="product-barcode" aria-label="الباركود" className="text-start" placeholder="امسح باركود العلبة أو اتركه فارغًا" disabled={commandPending} value={barcode} onChange={(event) => setBarcode(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="product-threshold">حد المخزون المنخفض</Label>
                    <Input id="product-threshold" aria-label="حد المخزون المنخفض" type="number" min="0" className="text-start" disabled={commandPending} value={threshold} onChange={(event) => setThreshold(event.target.value)} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                  <Button disabled={!name.trim() || !price || commandPending} onClick={() => { if (!commandPending) save.mutate(); }}>
                    {editing ? 'حفظ التعديل' : 'إضافة منتج'}
                  </Button>
                  <Button variant="ghost" disabled={commandPending} onClick={clearProductForm}>إلغاء</Button>
                </div>
                {save.isError ? <FieldError>{errorText(save.error)}</FieldError> : null}
              </div>
            </Modal>
          ) : null}

          {managingBatches ? <BatchManagement product={managingBatches} branchId={branchId} isAdmin={isAdmin} onClose={() => setManagingBatches(null)} /> : null}
          {adjusting ? (
            <Modal
              title={`تسوية مخزون ${adjusting.name}`}
              className="max-h-[90dvh] max-w-lg overflow-y-auto"
              onClose={() => { if (!commandPending) setAdjusting(null); }}
            >
              <div className="space-y-4">
                <p className="text-sm text-muted">اكتب الكمية بعد الجرد الفعلي؛ الفرق عن الرصيد الحالي يُحسب ويُسجَّل فورًا.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="adjust-counted">الكمية بعد الجرد</Label>
                    <Input id="adjust-counted" aria-label="الكمية بعد الجرد" type="number" min={0} step={1} className="text-start" disabled={commandPending} value={counted} onChange={(event) => setCounted(event.target.value)} />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="adjust-reason">سبب التسوية</Label>
                    <Select id="adjust-reason" aria-label="سبب التسوية" disabled={commandPending} value={reason} onChange={(event) => setReason(event.target.value as typeof reason)}>
                      <option value="count_correction">تصحيح جرد</option>
                      <option value="wastage">هالك</option>
                      <option value="damage">تالف</option>
                    </Select>
                  </div>
                  <div className="space-y-1.5 sm:col-span-2">
                    <Label htmlFor="adjust-note">ملاحظة التسوية</Label>
                    <Input id="adjust-note" aria-label="ملاحظة التسوية" placeholder="ملاحظة" disabled={commandPending} value={note} onChange={(event) => setNote(event.target.value)} />
                  </div>
                </div>
                {adjustHint ? <p className="text-sm text-muted">{adjustHint}</p> : null}
                {quantityDelta < 0 ? <BatchPicker disabled={commandPending} productId={adjusting.id} branchId={branchId} quantity={`${-quantityDelta}.000`} selected={adjustmentBatches} onChange={setAdjustmentBatches} /> : quantityDelta > 0 ? <div className="space-y-1.5">
                  <Label htmlFor="adjustment-expiry">صلاحية الدفعة المضافة (اختياري)</Label>
                  <Input id="adjustment-expiry" type="date" value={adjustmentExpiry} onChange={(event) => setAdjustmentExpiry(event.target.value)} />
                </div> : null}
                <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                  <Button disabled={adjustBlocked || commandPending} onClick={() => { if (!commandPending && !adjustBlocked) adjust.mutate(); }}>حفظ</Button>
                  <Button variant="ghost" disabled={commandPending} onClick={() => setAdjusting(null)}>إلغاء</Button>
                </div>
                {adjust.isError ? <FieldError>{errorText(adjust.error)}</FieldError> : null}
              </div>
            </Modal>
          ) : null}

          {activating ? (
            <Modal
              title={`تفعيل ${activating.name}`}
              className="max-w-md"
              onClose={() => { if (!activate.isPending) setActivating(null); }}
            >
              <div className="space-y-4">
                <p className="text-sm text-muted">
                  هذا المنتج وصل من فرع آخر وما زال بانتظار أول مخزون. أدخل سعر البيع ليصبح متاحًا للبيع. الرصيد الحالي {activating.quantity}.
                </p>
                <div className="space-y-1.5">
                  <Label htmlFor="activation-price">سعر البيع</Label>
                  <Input id="activation-price" aria-label="سعر البيع" className="text-start" disabled={activate.isPending}
                    value={activationPriceValue} onChange={(event) => setActivationPrice(event.target.value)} />
                </div>
                {activationSuggestion.data?.sellingPrice
                  ? <p className="text-sm text-muted">السعر الحالي في الفرع المُرسِل: {activationSuggestion.data.sellingPrice}</p>
                  : null}
                <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                  <Button disabled={!activationPriceValid || activate.isPending} onClick={() => activate.mutate()}>تفعيل المنتج</Button>
                  <Button variant="ghost" disabled={activate.isPending} onClick={() => setActivating(null)}>إلغاء</Button>
                </div>
                {activate.isError ? <FieldError>{errorText(activate.error)}</FieldError> : null}
              </div>
            </Modal>
          ) : null}

          {(() => {
            const filters: FilterDef[] = [
              {
                kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
                options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
                value: status, onChange: (value) => list.set({ status: value }),
              },
              {
                kind: 'select', key: 'stock', label: 'المخزون', icon: PackageX, allLabel: 'كل الأرصدة',
                options: Object.entries(STOCK_LABELS).map(([value, label]) => ({ value, label })),
                value: stock, onChange: (value) => list.set({ stock: value }),
              },
            ];
            const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
            const clearAll = () => list.set(CLEAR_ALL);
            const quickViews = [
              { key: 'low', label: 'مخزون منخفض', active: stock === 'low', onToggle: () => list.set({ stock: stock === 'low' ? '' : 'low' }) },
              { key: 'out', label: 'نفد', active: stock === 'out', onToggle: () => list.set({ stock: stock === 'out' ? '' : 'out' }) },
              { key: 'awaiting', label: 'بانتظار أول مخزون', active: status === 'awaiting', onToggle: () => list.set({ status: status === 'awaiting' ? '' : 'awaiting' }) },
            ];
            const items = products.data?.items ?? [];
            const total = products.data?.meta.total;
            const openProduct = (product: Product) => { if (canEdit) beginEdit(product); else setManagingBatches(product); };
            const menu = (product: Product): RowMenuItem[] => {
              const toggleItem: RowMenuItem[] = !canEdit ? [] : product.awaitingFirstStock
                // Activation needs a price, so it opens a dialog instead of toggling directly.
                ? (isAdmin ? [{ label: 'تفعيل', icon: CircleCheck, separated: true, disabled: commandPending, onSelect: () => { setActivationPrice(null); setActivating(product); } }] : [])
                : [product.isActive
                  ? { label: 'إيقاف', icon: Ban, tone: 'danger', separated: true, disabled: commandPending, onSelect: () => setConfirmingToggle(product) }
                  : { label: 'تفعيل', icon: CircleCheck, separated: true, disabled: commandPending, onSelect: () => toggle.mutate(product) }];
              return [
                ...(canEdit ? [{ label: 'تعديل', icon: Pencil, disabled: commandPending, onSelect: () => beginEdit(product) }] : []),
                ...(isAdmin ? [{ label: 'تسوية المخزون', icon: Scale, disabled: commandPending, onSelect: () => { setCreateOpen(false); setEditing(null); setAdjustmentBatches(undefined); setAdjustmentExpiry(''); setAdjusting(product); } }] : []),
                { label: 'دفعات الصلاحية', icon: CalendarClock, onSelect: () => setManagingBatches(product) },
                ...(product.barcode
                  ? [{ label: 'طباعة ملصق', icon: Printer, disabled: commandPending || labelJob !== null, onSelect: () => { setLabelCopies('1'); setLabelling(product); } }]
                  : canEdit ? [{ label: 'توليد باركود', icon: Barcode, disabled: commandPending, onSelect: () => generate.mutate(product) }] : []),
                ...(isAdmin ? [{ label: 'ربط كمستهلك', icon: FlaskConical, href: `/consumables?productId=${product.id}&branchId=${product.branchId}` }] : []),
                ...toggleItem,
              ];
            };
            const badges = (product: Product) => (
              <>
                {product.awaitingFirstStock ? <Badge variant="warning">بانتظار أول مخزون</Badge> : null}
                {!product.isActive && !product.awaitingFirstStock ? <Badge variant="neutral">موقوف</Badge> : null}
                {linkedIds.has(product.id) ? <Badge variant="brand">مرتبط</Badge> : null}
                {product.quantity <= 0 ? <Badge variant="danger">نفد</Badge>
                  : product.quantity <= product.lowStockThreshold ? <Badge variant="warning">منخفض</Badge> : null}
              </>
            );
            return (
              <div className="space-y-4">
                <div className="space-y-3">
                  <ListToolbar
                    search={<SearchInput shortcut label="بحث في المنتجات" placeholder="اسم المنتج أو امسح الباركود" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
                    filter={<FilterMenu filters={filters} onReset={() => list.reset(FILTER_KEYS)} {...(total === undefined ? {} : { resultCount: total })} />}
                    count={total}
                    noun="منتج"
                  />
                  <QuickViews views={quickViews} />
                  <FilterTags tags={tags} onClearAll={clearAll} />
                </div>
                {products.isError ? <LoadError message="تعذر تحميل المنتجات." onRetry={() => void products.refetch()} /> : null}
                <Card className="overflow-hidden">
                  {products.isPending ? (
                    <TableSkeleton columns={6} label="جارٍ تحميل المنتجات…" />
                  ) : items.length === 0 ? (
                    products.isError ? null : page > 1 ? (
                      // A page past the end (an old link, or rows removed meanwhile): offer the way back.
                      <>
                        <ListEmpty variant="empty" title="لا توجد منتجات في هذه الصفحة" description="ارجع إلى صفحة سابقة من الأرقام بالأسفل." />
                        <Paging page={page} total={total} totalPages={products.data?.meta.totalPages ?? 0} onPage={list.setPage} />
                      </>
                    ) : tags.length ? (
                      <ListEmpty variant="filtered" title="لا توجد منتجات مطابقة" onClear={clearAll} />
                    ) : (
                      <ListEmpty
                        variant="empty"
                        icon={Package}
                        title="لا توجد منتجات بعد"
                        {...(canEdit ? {
                          description: 'أضف أول منتج لهذا الفرع.',
                          action: <Button size="sm" disabled={commandPending} onClick={() => setCreateOpen(true)}><Plus className="size-4" aria-hidden />إضافة أول منتج</Button>,
                        } : {})}
                      />
                    )
                  ) : (
                    <div aria-busy={products.isFetching} className={products.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                      <DataTable className="hidden lg:block">
                        <THead>
                          <TH sortKey="name" sort={productSort} onSort={onSort} firstDirection="asc">المنتج</TH>
                          <TH sortKey="barcode" sort={productSort} onSort={onSort} firstDirection="asc">الباركود</TH>
                          <TH numeric sortKey="price" sort={productSort} onSort={onSort}>السعر</TH>
                          <TH numeric sortKey="cost" sort={productSort} onSort={onSort}>التكلفة</TH>
                          {canEdit ? <TH numeric>عمولة البائع</TH> : null}
                          <TH numeric sortKey="quantity" sort={productSort} onSort={onSort}>الرصيد</TH>
                          <TH><span className="sr-only">إجراءات</span></TH>
                        </THead>
                        <tbody>
                          {items.map((product) => (
                            <TR key={product.id} className="cursor-pointer" onClick={() => openProduct(product)}>
                              <TD>
                                <span className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium">{product.name}</span>
                                  {badges(product)}
                                </span>
                              </TD>
                              <TD className="tabular text-muted" dir="ltr">{product.barcode ?? '—'}</TD>
                              <TD numeric>{product.sellingPrice}</TD>
                              <TD numeric className="text-muted">{product.lastPurchaseCost}</TD>
                              {canEdit ? <TD numeric className="text-muted">{product.commissionPercent ?? '0.00'}%</TD> : null}
                              <TD numeric className="font-semibold">{product.quantity}</TD>
                              <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                                <RowMenu items={menu(product)} label={`إجراءات ${product.name}`} />
                              </TD>
                            </TR>
                          ))}
                        </tbody>
                      </DataTable>
                      <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                        {items.map((product) => (
                          <RowCard
                            key={product.id}
                            onSelect={() => openProduct(product)}
                            title={product.name}
                            badge={<span className="flex gap-1">{badges(product)}</span>}
                            meta={(
                              <>
                                <p className="text-ink tabular">{product.sellingPrice} ج.م{canEdit ? <span className="text-muted"> · تكلفة {product.lastPurchaseCost}</span> : null}</p>
                                {product.barcode ? <p className="text-xs text-muted tabular" dir="ltr">{product.barcode}</p> : null}
                              </>
                            )}
                            aside={<p className="text-sm font-semibold tabular">{product.quantity} <span className="text-xs font-normal text-muted">بالمخزون</span></p>}
                            actions={<RowMenu items={menu(product)} label={`إجراءات ${product.name}`} />}
                          />
                        ))}
                      </ul>
                      <Paging page={page} total={total} totalPages={products.data?.meta.totalPages ?? 0} onPage={list.setPage} />
                    </div>
                  )}
                </Card>
              </div>
            );
          })()}

          {toggle.isError ? <FieldError>{errorText(toggle.error)}</FieldError> : null}
          {generate.isError ? <FieldError>{errorText(generate.error)}</FieldError> : null}

          {labelling ? (
            <Modal title="طباعة الملصقات" className="max-w-sm" onClose={() => setLabelling(null)}>
              <div className="space-y-4">
                <p className="text-sm">{labelling.name}</p>
                <div className="space-y-1.5">
                  <Label htmlFor="product-label-copies">عدد الملصقات</Label>
                  <Input id="product-label-copies" type="number" min={1} max={1000} step={1} value={labelCopies} onChange={(event) => setLabelCopies(event.target.value)} />
                </div>
                <p className="text-sm text-muted">كل صفحة طباعة تسع ملصقين. اختر العدد هنا واترك عدد النسخ في نافذة الطباعة 1.</p>
                <div className="flex gap-2">
                  <Button disabled={!validLabelCount} onClick={() => {
                    if (!validLabelCount) return;
                    setLabelJob(Array.from({ length: labelCount }, () => labelling));
                    setLabelling(null);
                  }}>طباعة</Button>
                  <Button variant="ghost" onClick={() => setLabelling(null)}>إلغاء</Button>
                </div>
              </div>
            </Modal>
          ) : null}
          {labelJob ? <ProductLabelSheet products={labelJob} onPrinted={() => setLabelJob(null)} /> : null}

          {confirmingToggle ? <ConfirmDialog
            title="إيقاف المنتج"
            description={toggle.isError
              ? errorText(toggle.error)
              : `لن يظهر ${confirmingToggle.name} في المبيعات الجديدة حتى إعادة تفعيله.`}
            confirmLabel="تأكيد إيقاف المنتج"
            tone="danger"
            pending={commandPending}
            onConfirm={() => { if (!commandPending) toggle.mutate(confirmingToggle); }}
            onCancel={() => {
              if (commandPending) return;
              toggle.reset();
              setConfirmingToggle(null);
            }}
          /> : null}

          </> : null}
          </div>

          <div role="tabpanel" id="stock-panel-history" aria-labelledby="stock-tab-history" hidden={tab !== 'history'}>
          {tab === 'history' ? (() => {
            const filters: FilterDef[] = [
              {
                kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
                from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
              },
              {
                kind: 'select', key: 'reason', label: 'السبب', icon: ListFilter, allLabel: 'كل الأسباب',
                options: REASONS.map((value) => ({ value, label: reasonLabels[value] })),
                value: movementReason, onChange: (value) => list.set({ reason: value }),
              },
            ];
            const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
            const clearAll = () => list.set(CLEAR_ALL);
            const items = movements.data?.items ?? [];
            const total = movements.data?.meta.total;
            const delta = (value: number) => (
              <span className={value > 0 ? 'text-success' : value < 0 ? 'text-danger' : 'text-muted'}>{value > 0 ? '+' : ''}{value}</span>
            );
            return (
              <div className="space-y-4">
                <div className="space-y-3">
                  <ListToolbar
                    search={<SearchInput shortcut label="بحث في سجل المخزون" placeholder="اسم المنتج" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
                    filter={<FilterMenu filters={filters} onReset={() => list.reset(FILTER_KEYS)} {...(total === undefined ? {} : { resultCount: total })} />}
                    count={total}
                    noun="حركة"
                  />
                  <QuickViews views={[
                    { key: 'adjustments', label: 'تصحيح جرد', active: movementReason === 'count_correction', onToggle: () => list.set({ reason: movementReason === 'count_correction' ? '' : 'count_correction' }) },
                    { key: 'wastage', label: 'هالك', active: movementReason === 'wastage', onToggle: () => list.set({ reason: movementReason === 'wastage' ? '' : 'wastage' }) },
                    { key: 'purchases', label: 'شراء', active: movementReason === 'purchase', onToggle: () => list.set({ reason: movementReason === 'purchase' ? '' : 'purchase' }) },
                  ]} />
                  <FilterTags tags={tags} onClearAll={clearAll} />
                </div>
                {movements.isError ? <LoadError message="تعذر تحميل حركات المخزون." onRetry={() => void movements.refetch()} /> : null}
                <Card className="overflow-hidden">
                  {movements.isPending ? (
                    <TableSkeleton columns={6} label="جارٍ تحميل حركات المخزون…" />
                  ) : items.length === 0 ? (
                    movements.isError ? null : tags.length ? (
                      <ListEmpty variant="filtered" title="لا توجد حركات مطابقة" onClear={clearAll} />
                    ) : (
                      <ListEmpty variant="empty" icon={History} title="لا توجد حركات بعد" description="كل بيع وشراء وتسوية يغيّر المخزون يُسجَّل هنا." />
                    )
                  ) : (
                    <div aria-busy={movements.isFetching} className={movements.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                      <DataTable className="hidden lg:block">
                        <THead>
                          <TH sortKey="createdAt" sort={movementSort} onSort={onSort}>الوقت</TH>
                          <TH sortKey="product" sort={movementSort} onSort={onSort} firstDirection="asc">المنتج</TH>
                          <TH sortKey="reason" sort={movementSort} onSort={onSort} firstDirection="asc">السبب</TH>
                          <TH numeric>التغيير</TH>
                          <TH numeric>الرصيد بعد</TH>
                          <TH sortKey="source" sort={movementSort} onSort={onSort} firstDirection="asc">المصدر</TH>
                          <TH sortKey="actor" sort={movementSort} onSort={onSort} firstDirection="asc">المنفذ</TH>
                        </THead>
                        <tbody>
                          {items.map((movement) => (
                            <TR key={movement.id}>
                              <TD className="whitespace-nowrap text-muted tabular">{cairoDate(movement.createdAt)}</TD>
                              <TD className="font-medium">
                                {movement.productName}
                                {movement.batches?.map((batch) => <p key={batch.batchId} className="text-xs font-normal text-muted tabular">دفعة #{batch.batchId} × {Number(batch.quantity)} · صلاحية {batch.expiryDate ?? 'غير محددة'}</p>)}
                              </TD>
                              <TD>
                                {reasonLabels[movement.reason as StockMovementReason] ?? movement.reason}
                                {movement.note ? <span className="block text-xs text-muted">{movement.note}</span> : null}
                              </TD>
                              <TD numeric className="font-semibold">{delta(movement.quantityDelta)}</TD>
                              <TD numeric>{movement.balanceAfter}</TD>
                              <TD className="text-muted">{sourceLabels[movement.sourceType] ?? movement.sourceType}{movement.sourceId ? <span className="tabular"> #{movement.sourceId}</span> : null}</TD>
                              <TD className="text-muted">{movement.actingUsername}</TD>
                            </TR>
                          ))}
                        </tbody>
                      </DataTable>
                      <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                        {items.map((movement) => (
                          <RowCard
                            key={movement.id}
                            title={movement.productName}
                            badge={<Badge variant="neutral">{reasonLabels[movement.reason as StockMovementReason] ?? movement.reason}</Badge>}
                            meta={(
                              <>
                                <p className="text-xs text-muted tabular">{cairoDate(movement.createdAt)} · {movement.actingUsername}</p>
                                <p className="text-xs text-muted">{sourceLabels[movement.sourceType] ?? movement.sourceType}{movement.sourceId ? ` #${movement.sourceId}` : ''}{movement.note ? ` · ${movement.note}` : ''}</p>
                              </>
                            )}
                            aside={<p className="text-sm font-semibold tabular">{delta(movement.quantityDelta)} <span className="text-xs font-normal text-muted">← {movement.balanceAfter}</span></p>}
                          />
                        ))}
                      </ul>
                      <Paging page={page} total={total} totalPages={movements.data?.meta.totalPages ?? 0} onPage={list.setPage} />
                    </div>
                  )}
                </Card>
              </div>
            );
          })() : null}
          </div>
        </>
      )}
    </section>
  );
}
