'use client';

import { expiryDateSchema } from '@capella/contracts';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PackageCheck, Plus, Truck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { Button, Card, LIST_PAGE_SIZE, PageHeader, useListState } from '@capella/ui';

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { LoadingState } from '@/components/feedback/loading-state';
import { SuccessState } from '@/components/feedback/success-state';
import { useCanEdit, useSession } from '@/features/auth';
import { listAllProducts, productQueryKeys } from '@/features/products';
import { notifyError, notifySuccess } from '@/lib/notify';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { useFormDraft } from '@/lib/form-draft';
import { createUuid } from '@/lib/uuid';

import {
  cancelPurchase,
  createSupplier,
  listSuppliers,
  listPurchases,
  postPurchase,
  updateSupplier,
  type Purchase,
  type Supplier,
} from '../api/suppliers-api';
import { supplierQueryKeys } from '../query-keys';
import { PurchaseHistorySection } from './purchase-history-section';
import { PurchaseInvoicePanel } from './purchase-invoice-panel';
import { SupplierFormModal } from './supplier-form-modal';
import { SupplierListSection } from './supplier-list-section';
import { PURCHASE_STATUS_LABELS, SUPPLIER_STATUS_LABELS, SUPPLIERS_CLEAR, SUPPLIERS_LIST_DEFAULTS } from './suppliers-list-state';
import {
  blankLine,
  cents,
  quantityValue,
  todayInCairo,
  type DraftLine,
} from './supplier-purchase-money';

export function SuppliersPurchasesView() {
  const queryClient = useQueryClient();
  /**
   * A cashier runs the suppliers and purchases of their own branch: the server pins every
   * request to the branch of their account, so only an admin picks which branch to work on.
   */
  const session = useSession();
  const isAdmin = session.data?.actor.type === 'admin';
  const canEdit = useCanEdit();
  // Reception may receive stock from a supplier; managing suppliers and
  // cancelling purchases stay with the cashier and admin.
  const canPostPurchase = canEdit || session.data?.actor.type === 'reception';
  const list = useListState(SUPPLIERS_LIST_DEFAULTS);
  const { values, page } = list;
  const tab = values.tab === 'suppliers' ? 'suppliers' : 'purchases';
  const { branchId: selectedBranchId } = usePageBranch();
  const [supplierFormOpen, setSupplierFormOpen] = useState(false);
  const branchId = isAdmin ? selectedBranchId : undefined;
  const scopeReady = session.isSuccess && (!isAdmin || selectedBranchId !== undefined);
  const [supplierName, setSupplierName] = useState('');
  const [phone, setPhone] = useState('');
  const [notes, setNotes] = useState('');
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [confirmingToggle, setConfirmingToggle] = useState<Supplier | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [purchaseDate, setPurchaseDate] = useState(todayInCairo);
  const [lineKey, setLineKey] = useState(2);
  const [lines, setLines] = useState<DraftLine[]>([blankLine(1)]);
  const [idempotencyKey, setIdempotencyKey] = useState(createUuid);
  const [correctionOf, setCorrectionOf] = useState<number>();
  const [cancelling, setCancelling] = useState<Purchase | null>(null);
  const [reason, setReason] = useState('');
  const [successMessage, setSuccessMessage] = useState<string>();
  const [purchasePanelOpen, setPurchasePanelOpen] = useState(false);

  const branchScope = branchId === undefined ? {} : { branchId };
  const search = values.q.trim();
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const supplierStatus = tab === 'suppliers' && values.status in SUPPLIER_STATUS_LABELS ? values.status : '';
  const supplierParams = {
    ...branchScope,
    ...(tab === 'suppliers' && search ? { search } : {}),
    ...(supplierStatus ? { isActive: supplierStatus === 'active' } : {}),
    ...(tab === 'suppliers' && (values.sort === 'name' || values.sort === 'createdAt') && dir ? { orderBy: values.sort as 'name' | 'createdAt', orderDir: dir } : {}),
    page: tab === 'suppliers' ? page : 1,
    pageSize: LIST_PAGE_SIZE,
  };
  const suppliers = useQuery({
    queryKey: supplierQueryKeys.suppliers(supplierParams),
    queryFn: () => listSuppliers(supplierParams),
    enabled: scopeReady && tab === 'suppliers',
    placeholderData: (previous) => previous,
  });
  const allSuppliers = useQuery({
    queryKey: supplierQueryKeys.suppliers({ ...branchScope, options: true }),
    queryFn: () => fetchAllPages((page) => listSuppliers({ ...branchScope, page, pageSize: 100 })),
    enabled: scopeReady,
  });
  const activeProductParams = { ...(branchId === undefined ? {} : { branchId }), isActive: true };
  const activeProducts = useQuery({
    queryKey: productQueryKeys.list(activeProductParams),
    queryFn: () => listAllProducts(activeProductParams),
    enabled: scopeReady,
  });
  const purchaseStatus = tab === 'purchases' && values.status in PURCHASE_STATUS_LABELS ? values.status : '';
  const purchaseSort = ['id', 'purchaseDate', 'total', 'supplierName'].includes(values.sort) && dir
    ? { orderBy: values.sort as 'id' | 'purchaseDate' | 'total' | 'supplierName', orderDir: dir } : {};
  const historyParams = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(tab === 'purchases' && search ? { search } : {}),
    ...(/^\d+$/.test(values.supplier) ? { supplierId: Number(values.supplier) } : {}),
    ...(purchaseStatus ? { status: purchaseStatus } : {}),
    ...(values.from ? { from: values.from } : {}),
    ...(values.to ? { to: values.to } : {}),
    ...(tab === 'purchases' ? purchaseSort : {}),
    page: tab === 'purchases' ? page : 1,
    pageSize: LIST_PAGE_SIZE,
  };
  const purchases = useQuery({
    queryKey: supplierQueryKeys.purchases(historyParams),
    queryFn: () => listPurchases(historyParams),
    enabled: scopeReady && tab === 'purchases',
    placeholderData: (previous) => previous,
  });

  const refresh = () => queryClient.invalidateQueries({ queryKey: supplierQueryKeys.all });
  const refreshPurchase = () => invalidateErpCaches(queryClient, 'purchase');
  const clearSupplier = () => {
    setEditing(null); setSupplierFormOpen(false); setSupplierName(''); setPhone(''); setNotes('');
  };
  const openNewSupplier = () => {
    setEditing(null);
    setSupplierName(''); setPhone(''); setNotes('');
    setSupplierFormOpen(true);
  };
  const resetDraft = () => {
    setSupplierId(''); setCorrectionOf(undefined); setLines([blankLine(lineKey)]);
    setPurchaseDate(todayInCairo());
    setIdempotencyKey(createUuid());
    setLineKey((value) => value + 1);
  };
  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(undefined), 4_000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  const supplierDraft = useFormDraft(
    editing === null && supplierFormOpen ? `supplier:${branchId ?? 'own'}` : null,
    { supplierName, phone, notes },
    supplierName.trim() !== '' || phone.trim() !== '' || notes.trim() !== '',
  );
  const purchaseDraft = useFormDraft(
    correctionOf === undefined ? `purchase:${branchId ?? 'own'}` : null,
    { supplierId, purchaseDate, lines },
    supplierId !== '' || lines.some((line) => line.productId !== '' || line.unitCost !== ''),
  );

  // Drafts, picks and filters belong to the previous branch: drop them on a branch switch
  // (the top-bar picker is locked while anything is being saved).
  const [scopeBranchId, setScopeBranchId] = useState(selectedBranchId);
  if (scopeBranchId !== selectedBranchId) {
    setScopeBranchId(selectedBranchId);
    clearSupplier(); resetDraft(); setPurchasePanelOpen(false); setConfirmingToggle(null); setCancelling(null); setReason('');
  }
  // Supplier ids and page numbers belong to the previous branch's lists.
  const listBranch = useRef(selectedBranchId);
  useEffect(() => {
    if (listBranch.current === selectedBranchId) return;
    listBranch.current = selectedBranchId;
    if (values.supplier || page > 1) list.set({ supplier: '' });
  }, [selectedBranchId, values.supplier, page, list]);
  const changeTab = (next: 'purchases' | 'suppliers') => {
    if (next !== tab) list.set({ ...SUPPLIERS_CLEAR, tab: next });
  };
  const updateLine = (key: number, changes: Partial<DraftLine>) => {
    if (commandPending) return;
    setIdempotencyKey(createUuid());
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...changes } : line));
  };
  const beginCorrection = (purchase: Purchase) => {
    setIdempotencyKey(createUuid());
    setCorrectionOf(purchase.id);
    setSupplierId(String(purchase.supplierId));
    setPurchaseDate(todayInCairo());
    setLines(purchase.lines.map((line, index) => ({
      key: lineKey + index,
      productId: String(line.productId),
      quantity: String(line.quantity),
      unitCost: line.unitCost,
      expiryDate: line.expiryDate ?? '',
    })));
    setLineKey((value) => value + purchase.lines.length);
    setPurchasePanelOpen(true);
  };
  const openCancellation = (purchase: Purchase) => { setReason(''); setCancelling(purchase); };
  const closeCancellation = () => { setCancelling(null); setReason(''); };

  const saveSupplier = useMutation({
    mutationFn: () => editing
      ? updateSupplier(editing.id, { ...branchScope, name: supplierName, phone, notes })
      : createSupplier({
          ...branchScope, name: supplierName,
          ...(phone.trim() ? { phone: phone.trim() } : {}), notes,
        }),
    onSuccess: async () => { supplierDraft.clear(); clearSupplier(); setSuccessMessage('تم حفظ المورد.'); notifySuccess('تم حفظ المورد.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const toggleSupplier = useMutation({
    mutationFn: (supplier: Supplier) => updateSupplier(
      supplier.id,
      { ...branchScope, isActive: !supplier.isActive },
    ),
    onSuccess: async (_updated, supplier) => {
      setConfirmingToggle(null);
      if (supplier.isActive && supplierId === String(supplier.id)) {
        resetDraft();
      }
      setSuccessMessage(supplier.isActive ? 'تم إيقاف المورد.' : 'تم تفعيل المورد.');
      notifySuccess(supplier.isActive ? 'تم إيقاف المورد.' : 'تم تفعيل المورد.');
      await refresh();
    },
    onError: (error: unknown) => notifyError(error),
  });
  const post = useMutation({
    mutationFn: () => postPurchase({
      ...branchScope, idempotencyKey, supplierId: Number(supplierId), purchaseDate,
      lines: lines.map((line) => ({
        productId: Number(line.productId), quantity: Number(line.quantity), unitCost: line.unitCost, expiryDate: line.expiryDate,
      })),
      ...(correctionOf === undefined ? {} : { correctsPurchaseId: correctionOf }),
    }),
    onSuccess: async () => { purchaseDraft.clear(); resetDraft(); setPurchasePanelOpen(false); setSuccessMessage('تم ترحيل المشتريات إلى المخزون.'); notifySuccess('تم ترحيل المشتريات إلى المخزون.'); await refreshPurchase(); },
    onError: (error: unknown) => notifyError(error),
  });
  const cancel = useMutation({
    mutationFn: () => cancelPurchase(cancelling!.id, { ...branchScope, reason }),
    onSuccess: async () => { closeCancellation(); setSuccessMessage('تم إلغاء المشتريات وعكس أثر المخزون.'); notifySuccess('تم إلغاء المشتريات وعكس أثر المخزون.'); await refreshPurchase(); },
    onError: (error: unknown) => notifyError(error),
  });
  const validLines = lines.length > 0 && lines.every((line) => (
    Number(line.productId) && quantityValue(line.quantity) !== null && cents(line.unitCost) > BigInt(0) && expiryDateSchema.safeParse(line.expiryDate).success
  ));
  const activeSuppliers = allSuppliers.data?.filter((supplier: Supplier) => supplier.isActive) ?? [];
  const commandPending = saveSupplier.isPending || toggleSupplier.isPending || post.isPending || cancel.isPending;
  const closePurchasePanel = () => {
    if (commandPending) return;
    setPurchasePanelOpen(false);
  };

  useEffect(() => {
    if (!purchasePanelOpen) return;
    const html = document.documentElement;
    const previousOverflow = html.style.overflow;
    html.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || commandPending) return;
      event.stopPropagation();
      setPurchasePanelOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => {
      html.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKey);
    };
  }, [purchasePanelOpen, commandPending]);

  return (
    <section className="space-y-6">
      <PageHeader
        title="الموردون والمشتريات"
        description="ترحيل مشتريات مدفوعة بالكامل إلى المخزون مع سجل غير قابل للتعديل."
        actions={scopeReady && canPostPurchase ? (
          <>
            {canEdit ? (
              <Button variant="secondary" disabled={commandPending} onClick={openNewSupplier}>
                <Plus className="size-4" aria-hidden />
                مورد جديد
              </Button>
            ) : null}
            <Button disabled={commandPending} onClick={() => setPurchasePanelOpen(true)}>
              <Plus className="size-4" aria-hidden />
              إضافة فاتورة مشتريات
            </Button>
          </>
        ) : undefined}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}

      {!scopeReady ? (
        <Card>
          {isAdmin
            ? <BranchRequired what="الموردين والمشتريات" />
            : <LoadingState label="جارٍ التحقق من الجلسة…" className="py-16" />}
        </Card>
      ) : (
        <>
          {supplierFormOpen || editing ? (
            <SupplierFormModal
              editing={editing}
              commandPending={commandPending}
              supplierName={supplierName}
              phone={phone}
              notes={notes}
              supplierDraft={supplierDraft}
              saveSupplier={saveSupplier}
              setSupplierName={setSupplierName}
              setPhone={setPhone}
              setNotes={setNotes}
              clearSupplier={clearSupplier}
            />
          ) : null}

          <div role="tablist" aria-label="الموردون والمشتريات" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
            {([['purchases', 'المشتريات', PackageCheck], ['suppliers', 'الموردون', Truck]] as const).map(([key, label, Icon]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                disabled={commandPending}
                onClick={() => changeTab(key)}
                className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium disabled:opacity-50 ${tab === key ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}
              >
                <Icon className="size-4" aria-hidden />{label}
              </button>
            ))}
          </div>

          {tab === 'suppliers' ? (
            <SupplierListSection
              list={list}
              suppliers={suppliers}
              commandPending={commandPending}
              canEdit={canEdit}
              toggleSupplier={toggleSupplier}
              confirmingToggle={confirmingToggle}
              setConfirmingToggle={setConfirmingToggle}
              openNewSupplier={openNewSupplier}
              onEdit={(supplier) => { setSupplierFormOpen(true); setEditing(supplier); setSupplierName(supplier.name); setPhone(supplier.phone ?? ''); setNotes(supplier.notes ?? ''); }}
              onShowPurchases={(supplier) => list.set({ ...SUPPLIERS_CLEAR, tab: 'purchases', supplier: String(supplier.id) })}
            />
          ) : null}

          {purchasePanelOpen ? (
            <PurchaseInvoicePanel
              correctionOf={correctionOf}
              commandPending={commandPending}
              closePurchasePanel={closePurchasePanel}
              purchaseDraft={purchaseDraft}
              setSupplierId={setSupplierId}
              setPurchaseDate={setPurchaseDate}
              setLines={setLines}
              setLineKey={setLineKey}
              // The full option list, not the tab's paged one: that one is off on the purchases tab.
              suppliers={allSuppliers}
              activeProducts={activeProducts}
              purchaseDate={purchaseDate}
              supplierId={supplierId}
              activeSuppliers={activeSuppliers}
              {...(canEdit ? { openNewSupplier } : {})}
              lines={lines}
              lineKey={lineKey}
              updateLine={updateLine}
              validLines={validLines}
              post={post}
              resetDraft={resetDraft}
              setPurchasePanelOpen={setPurchasePanelOpen}
              setIdempotencyKey={setIdempotencyKey}
            />
          ) : null}

          {tab === 'purchases' ? (
            <PurchaseHistorySection
              list={list}
              printFilters={historyParams}
              allSuppliers={allSuppliers}
              purchases={purchases}
              commandPending={commandPending}
              canEdit={canEdit}
              openCancellation={openCancellation}
              beginCorrection={beginCorrection}
              cancelling={cancelling}
              reason={reason}
              setReason={setReason}
              cancel={cancel}
              closeCancellation={closeCancellation}
            />
          ) : null}
        </>
      )}
    </section>
  );
}
