'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Armchair, CircleDot, Pencil, Plus, Trash2 } from 'lucide-react';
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
  TotalsStrip,
  TR,
  useListState,
} from '@capella/ui';

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { SuccessState } from '@/components/feedback/success-state';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  createFixedAsset,
  deleteFixedAsset,
  listFixedAssets,
  updateFixedAsset,
  type FixedAsset,
  type FixedAssetOrderBy,
} from '../api/fixed-assets-api';
import { fixedAssetQueryKeys } from '../query-keys';

const errorText = (error: unknown) => error instanceof ApiError ? error.message : 'تعذر تنفيذ العملية. حاول مرة أخرى.';

const conditionLabels = {
  good: 'جيدة',
  needs_repair: 'تحتاج صيانة',
  broken: 'تالفة',
} as const;
const conditionTones = {
  good: 'success',
  needs_repair: 'warning',
  broken: 'danger',
} as const;

/**
 * Worked out for display instead of being stored, so the total can never
 * disagree with the count and the price it came from. A line missing either of
 * them has no total to show, which is a real answer here and not a zero.
 */
const totalValue = (asset: FixedAsset) => {
  if (asset.quantity === null || asset.unitPrice === null) return null;
  const cents = BigInt(asset.unitPrice.replace('.', '')) * BigInt(asset.quantity);
  return `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, '0')}`;
};

const formatDay = (day: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));
/** The list's address (D5). Empty sort is the default: the newest line first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'condition' | 'sort' | 'dir', string>> = { q: '', condition: '', sort: '', dir: '' };
const ORDER_KEYS: readonly FixedAssetOrderBy[] = ['name', 'location', 'quantity', 'unitPrice', 'total', 'purchasedOn'];

const emptyForm = {
  name: '', quantity: '', unitPrice: '', location: '', note: '', purchasedOn: '',
  condition: '' as '' | keyof typeof conditionLabels,
};

/**
 * The branch's fixed-assets register: the chairs, mirrors and machines it owns
 * rather than sells. Deliberately a standalone note — no sale, stock movement or
 * report reads it — so a line is edited and deleted outright.
 */
export function FixedAssetsView() {
  const client = useQueryClient();
  // The branch chosen on any other POS page carries over, and a change here
  // carries over to them, through the shared admin-branch hook.
  const { branchId } = usePageBranch();
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<FixedAsset | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [deleting, setDeleting] = useState<FixedAsset | null>(null);
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const condition = values.condition in conditionLabels || values.condition === 'none' ? values.condition : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [successMessage, setSuccessMessage] = useState<string>();

  const scopeReady = branchId !== undefined;
  const params = {
    ...(branchId === undefined ? {} : { branchId }),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(condition ? { condition: condition as 'good' | 'needs_repair' | 'broken' | 'none' } : {}),
    ...(sort ? { orderBy: sort.key as FixedAssetOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const assets = useQuery({
    queryKey: fixedAssetQueryKeys.list(params),
    queryFn: () => listFixedAssets(params),
    enabled: scopeReady,
    placeholderData: (previous) => previous,
  });
  const refresh = () => client.invalidateQueries({ queryKey: fixedAssetQueryKeys.all });

  const set = (field: keyof typeof emptyForm) => (value: string) => setForm((current) => ({ ...current, [field]: value }));
  const clearForm = () => { setEditing(null); setCreateOpen(false); setForm(emptyForm); create.reset(); edit.reset(); };
  // Open forms and a search belong to the branch they were made in.
  const [scopeBranchId, setScopeBranchId] = useState(branchId);
  if (scopeBranchId !== branchId) {
    setScopeBranchId(branchId);
    setEditing(null); setCreateOpen(false); setForm(emptyForm);
    setDeleting(null);
  }
  // A page number from the previous branch's list means nothing in the next one.
  const pageBranch = useRef(branchId);
  useEffect(() => {
    if (pageBranch.current === branchId) return;
    pageBranch.current = branchId;
    if (page > 1) list.setPage(1);
  }, [branchId, page, list]);
  /** An untouched field is left out entirely, so it stays unwritten rather than becoming a zero. */
  const payload = () => ({
    ...(branchId === undefined ? {} : { branchId }),
    name: form.name.trim(),
    ...(form.quantity ? { quantity: Number(form.quantity) } : {}),
    ...(form.unitPrice ? { unitPrice: form.unitPrice } : {}),
    ...(form.location.trim() ? { location: form.location.trim() } : {}),
    ...(form.note.trim() ? { note: form.note.trim() } : {}),
    ...(form.purchasedOn ? { purchasedOn: form.purchasedOn } : {}),
    ...(form.condition ? { condition: form.condition } : {}),
  });

  const create = useMutation({
    mutationFn: () => createFixedAsset(payload()),
    onSuccess: async () => { setForm(emptyForm); setCreateOpen(false); setSuccessMessage('تمت إضافة الأصل.'); notifySuccess('تمت إضافة الأصل.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const edit = useMutation({
    mutationFn: () => updateFixedAsset(editing!.id, payload()),
    onSuccess: async () => { clearForm(); setSuccessMessage('تم حفظ التعديل.'); notifySuccess('تم حفظ التعديل.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });
  const remove = useMutation({
    mutationFn: () => deleteFixedAsset(deleting!.id, branchId),
    onSuccess: async () => { setDeleting(null); setSuccessMessage('تم حذف الأصل.'); notifySuccess('تم حذف الأصل.'); await refresh(); },
    onError: (error: unknown) => notifyError(error),
  });

  const beginEdit = (asset: FixedAsset) => {
    create.reset(); edit.reset();
    setCreateOpen(false);
    setEditing(asset);
    setForm({
      name: asset.name,
      quantity: asset.quantity === null ? '' : String(asset.quantity),
      unitPrice: asset.unitPrice ?? '',
      location: asset.location,
      note: asset.note,
      purchasedOn: asset.purchasedOn ?? '',
      condition: asset.condition ?? '',
    });
  };

  const openCreate = () => {
    create.reset(); edit.reset();
    setEditing(null);
    setForm(emptyForm);
    setCreateOpen(true);
  };

  const commandPending = create.isPending || edit.isPending || remove.isPending;
  const canSubmit = scopeReady && form.name.trim().length > 0 && !commandPending;

  return (
    <section className="space-y-6">
      <PageHeader
        title="الأصول الثابتة"
        description="سجل ما يملكه الفرع من كراسي وأجهزة ومعدات. سجل للاطلاع فقط، لا يؤثر على المبيعات أو المخزون."
        actions={<Button disabled={!scopeReady} onClick={openCreate}><Plus className="size-4" aria-hidden />أصل جديد</Button>}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}

      {!scopeReady ? (
        <Card>
          <BranchRequired what="الأصول الثابتة" />
        </Card>
      ) : (
        <>
          {createOpen ? (
            <Modal title="إضافة أصل" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!create.isPending) clearForm(); }}>
              <p className="text-sm text-muted">الاسم وحده مطلوب؛ اكتب ما تريد تذكره واترك الباقي فارغًا.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="asset-name">اسم الأصل</Label>
                  <Input id="asset-name" aria-label="اسم الأصل" disabled={commandPending} value={form.name} onChange={(event) => set('name')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-quantity">الكمية</Label>
                  <Input id="asset-quantity" aria-label="الكمية" type="number" min="1" className="text-start" disabled={commandPending} value={form.quantity} onChange={(event) => set('quantity')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-price">سعر القطعة</Label>
                  <Input id="asset-price" aria-label="سعر القطعة" inputMode="decimal" className="text-start" disabled={commandPending} value={form.unitPrice} onChange={(event) => set('unitPrice')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-location">المكان</Label>
                  <Input id="asset-location" aria-label="المكان" disabled={commandPending} value={form.location} onChange={(event) => set('location')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-purchased">تاريخ الشراء</Label>
                  <Input id="asset-purchased" aria-label="تاريخ الشراء" type="date" disabled={commandPending} value={form.purchasedOn} onChange={(event) => set('purchasedOn')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-condition">الحالة</Label>
                  <Select id="asset-condition" aria-label="الحالة" disabled={commandPending} value={form.condition} onChange={(event) => set('condition')(event.target.value)}>
                    <option value="">غير محددة</option>
                    <option value="good">جيدة</option>
                    <option value="needs_repair">تحتاج صيانة</option>
                    <option value="broken">تالفة</option>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="asset-note">ملاحظة</Label>
                  <Input id="asset-note" aria-label="ملاحظة" disabled={commandPending} value={form.note} onChange={(event) => set('note')(event.target.value)} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                <Button disabled={!canSubmit} onClick={() => create.mutate()}>إضافة</Button>
                <Button variant="ghost" disabled={commandPending} onClick={clearForm}>إلغاء</Button>
              </div>

              {create.isError ? (
                <FieldError>{errorText(create.error)}</FieldError>
              ) : null}
            </Modal>
          ) : null}

          {editing ? (
            <Modal title={`تعديل ${editing.name}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!edit.isPending) clearForm(); }}>
              <p className="text-sm text-muted">الاسم وحده مطلوب؛ اكتب ما تريد تذكره واترك الباقي فارغًا.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="asset-name">اسم الأصل</Label>
                  <Input id="asset-name" aria-label="اسم الأصل" disabled={commandPending} value={form.name} onChange={(event) => set('name')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-quantity">الكمية</Label>
                  <Input id="asset-quantity" aria-label="الكمية" type="number" min="1" className="text-start" disabled={commandPending} value={form.quantity} onChange={(event) => set('quantity')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-price">سعر القطعة</Label>
                  <Input id="asset-price" aria-label="سعر القطعة" inputMode="decimal" className="text-start" disabled={commandPending} value={form.unitPrice} onChange={(event) => set('unitPrice')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-location">المكان</Label>
                  <Input id="asset-location" aria-label="المكان" disabled={commandPending} value={form.location} onChange={(event) => set('location')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-purchased">تاريخ الشراء</Label>
                  <Input id="asset-purchased" aria-label="تاريخ الشراء" type="date" disabled={commandPending} value={form.purchasedOn} onChange={(event) => set('purchasedOn')(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="asset-condition">الحالة</Label>
                  <Select id="asset-condition" aria-label="الحالة" disabled={commandPending} value={form.condition} onChange={(event) => set('condition')(event.target.value)}>
                    <option value="">غير محددة</option>
                    <option value="good">جيدة</option>
                    <option value="needs_repair">تحتاج صيانة</option>
                    <option value="broken">تالفة</option>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-2">
                  <Label htmlFor="asset-note">ملاحظة</Label>
                  <Input id="asset-note" aria-label="ملاحظة" disabled={commandPending} value={form.note} onChange={(event) => set('note')(event.target.value)} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                <Button disabled={!canSubmit} onClick={() => edit.mutate()}>حفظ التعديل</Button>
                <Button variant="ghost" disabled={commandPending} onClick={clearForm}>إلغاء</Button>
              </div>

              {edit.isError ? (
                <FieldError>{errorText(edit.error)}</FieldError>
              ) : null}
            </Modal>
          ) : null}

          {deleting ? (
            <ConfirmDialog
              title={`حذف ${deleting.name}`}
              description={remove.isError ? errorText(remove.error) : 'سيُحذف السطر نهائيًا من السجل ولا يمكن استرجاعه.'}
              confirmLabel="تأكيد الحذف"
              tone="danger"
              pending={commandPending}
              onConfirm={() => remove.mutate()}
              onCancel={() => { if (!commandPending) { setDeleting(null); remove.reset(); } }}
            />
          ) : null}

          {(() => {
            const filters: FilterDef[] = [{
              kind: 'select', key: 'condition', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
              options: [...Object.entries(conditionLabels).map(([value, label]) => ({ value, label })), { value: 'none', label: 'غير محددة' }],
              value: condition, onChange: (value) => list.set({ condition: value }),
            }];
            const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
            const clearAll = () => list.set({ q: '', condition: '' });
            const items = assets.data?.items ?? [];
            const total = assets.data?.meta.total;
            const menu = (asset: FixedAsset): RowMenuItem[] => [
              { label: 'تعديل', icon: Pencil, disabled: commandPending, onSelect: () => beginEdit(asset) },
              { label: 'حذف', icon: Trash2, tone: 'danger', separated: true, disabled: commandPending, onSelect: () => { remove.reset(); setDeleting(asset); } },
            ];
            const conditionBadge = (asset: FixedAsset) => asset.condition
              ? <Badge variant={conditionTones[asset.condition]}>{conditionLabels[asset.condition]}</Badge>
              : <span className="text-muted">—</span>;
            return (
              <div className="space-y-4">
                <div className="space-y-3">
                  <ListToolbar
                    search={<SearchInput shortcut label="بحث في الأصول" placeholder="الاسم أو المكان أو الملاحظة" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
                    filter={<FilterMenu filters={filters} onReset={() => list.set({ condition: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
                    count={total}
                    noun="أصل"
                  />
                  <QuickViews views={[
                    { key: 'repair', label: 'تحتاج صيانة', active: condition === 'needs_repair', onToggle: () => list.set({ condition: condition === 'needs_repair' ? '' : 'needs_repair' }) },
                    { key: 'broken', label: 'تالفة', active: condition === 'broken', onToggle: () => list.set({ condition: condition === 'broken' ? '' : 'broken' }) },
                  ]} />
                  <FilterTags tags={tags} onClearAll={clearAll} />
                </div>
                {assets.data?.meta.summary ? (
                  <TotalsStrip items={[
                    { label: 'عدد الأصول', value: total ?? 0 },
                    { label: 'القيمة الإجمالية', value: `${assets.data.meta.summary.totalValue} ج.م` },
                  ]} />
                ) : null}
                {assets.isError ? <LoadError message="تعذر تحميل الأصول." onRetry={() => void assets.refetch()} /> : null}
                <Card className="overflow-hidden">
                  {assets.isPending ? (
                    <TableSkeleton columns={6} label="جارٍ تحميل الأصول…" />
                  ) : items.length === 0 ? (
                    assets.isError ? null : tags.length ? (
                      <ListEmpty variant="filtered" title="لا توجد أصول مطابقة" onClear={clearAll} />
                    ) : (
                      <ListEmpty
                        variant="empty"
                        icon={Armchair}
                        title="لا توجد أصول مسجلة"
                        description="سجّل كراسي الفرع وأجهزته ومعداته لتعرف ما يملكه وحالته."
                        action={<Button size="sm" onClick={openCreate}><Plus className="size-4" aria-hidden />إضافة أول أصل</Button>}
                      />
                    )
                  ) : (
                    <div aria-busy={assets.isFetching} className={assets.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                      <DataTable className="hidden lg:block">
                        <THead>
                          <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الأصل</TH>
                          <TH sortKey="location" sort={sort} onSort={onSort} firstDirection="asc">المكان</TH>
                          <TH numeric sortKey="quantity" sort={sort} onSort={onSort}>الكمية</TH>
                          <TH numeric sortKey="unitPrice" sort={sort} onSort={onSort}>سعر القطعة</TH>
                          <TH numeric sortKey="total" sort={sort} onSort={onSort}>الإجمالي</TH>
                          <TH sortKey="purchasedOn" sort={sort} onSort={onSort}>تاريخ الشراء</TH>
                          <TH>الحالة</TH>
                          <TH><span className="sr-only">إجراءات</span></TH>
                        </THead>
                        <tbody>
                          {items.map((asset) => {
                            const value = totalValue(asset);
                            return (
                              <TR key={asset.id} className="cursor-pointer" onClick={() => beginEdit(asset)}>
                                <TD className="font-medium">
                                  {asset.name}
                                  {asset.note ? <span className="block max-w-64 truncate text-xs font-normal text-muted">{asset.note}</span> : null}
                                </TD>
                                <TD className="text-muted">{asset.location || '—'}</TD>
                                <TD numeric>{asset.quantity ?? '—'}</TD>
                                <TD numeric className="whitespace-nowrap">{asset.unitPrice === null ? '—' : `${asset.unitPrice} ج.م`}</TD>
                                <TD numeric className="whitespace-nowrap font-semibold">{value === null ? '—' : `${value} ج.م`}</TD>
                                <TD className="tabular text-muted">{asset.purchasedOn ? formatDay(asset.purchasedOn) : '—'}</TD>
                                <TD>{conditionBadge(asset)}</TD>
                                <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                                  <RowMenu items={menu(asset)} label={`إجراءات ${asset.name}`} />
                                </TD>
                              </TR>
                            );
                          })}
                        </tbody>
                      </DataTable>
                      <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                        {items.map((asset) => {
                          const value = totalValue(asset);
                          return (
                            <RowCard
                              key={asset.id}
                              onSelect={() => beginEdit(asset)}
                              title={asset.name}
                              badge={asset.condition ? conditionBadge(asset) : null}
                              meta={(
                                <>
                                  <p className="text-xs text-muted tabular">{[asset.location, asset.quantity === null ? null : `${asset.quantity} قطعة`, asset.purchasedOn ? formatDay(asset.purchasedOn) : null].filter(Boolean).join(' · ') || '—'}</p>
                                  {asset.note ? <p className="truncate text-xs text-muted">{asset.note}</p> : null}
                                </>
                              )}
                              {...(value === null ? {} : { aside: <p className="text-sm font-semibold tabular">{value} ج.م</p> })}
                              actions={<RowMenu items={menu(asset)} label={`إجراءات ${asset.name}`} />}
                            />
                          );
                        })}
                      </ul>
                      <SmartPagination
                        page={page}
                        totalPages={assets.data?.meta.totalPages ?? 0}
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
        </>
      )}
    </section>
  );
}
