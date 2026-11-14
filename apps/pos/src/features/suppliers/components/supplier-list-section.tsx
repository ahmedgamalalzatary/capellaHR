'use client';

import type { UseQueryResult } from '@tanstack/react-query';
import { Ban, CircleCheck, CircleDot, Pencil, Plus, ReceiptText, Truck } from 'lucide-react';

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
  LIST_PAGE_SIZE,
  ListEmpty,
  type ListState,
  ListToolbar,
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

import { LoadError } from '@/components/feedback/notice';

import { type Supplier } from '../api/suppliers-api';
import { type SuppliersListKey, SUPPLIER_STATUS_LABELS } from './suppliers-list-state';
import { errorText } from './supplier-purchase-money';

const formatDay = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', day: 'numeric', month: 'short', year: 'numeric' });

/** The branch's suppliers: find one, edit it, pause it, or jump to its purchases. */
export function SupplierListSection({
  list,
  suppliers,
  commandPending,
  canEdit,
  toggleSupplier,
  confirmingToggle,
  setConfirmingToggle,
  openNewSupplier,
  onEdit,
  onShowPurchases,
}: {
  list: ListState<SuppliersListKey>;
  suppliers: UseQueryResult<{ items: Supplier[]; meta: { total: number; totalPages: number } }>;
  commandPending: boolean;
  canEdit: boolean;
  toggleSupplier: { isError: boolean; error: unknown; mutate: (supplier: Supplier) => void; reset: () => void };
  confirmingToggle: Supplier | null;
  setConfirmingToggle: (value: Supplier | null) => void;
  openNewSupplier: () => void;
  onEdit: (supplier: Supplier) => void;
  onShowPurchases: (supplier: Supplier) => void;
}) {
  const { values, page } = list;
  const status = values.status in SUPPLIER_STATUS_LABELS ? values.status : '';
  const dir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (values.sort === 'name' || values.sort === 'createdAt') && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const filters: FilterDef[] = [{
    kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
    options: Object.entries(SUPPLIER_STATUS_LABELS).map(([value, label]) => ({ value, label })),
    value: status, onChange: (value) => list.set({ status: value }),
  }];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', status: '' });
  const items = suppliers.data?.items ?? [];
  const total = suppliers.data?.meta.total;
  const menu = (supplier: Supplier): RowMenuItem[] => [
    ...(canEdit ? [{ label: 'تعديل', icon: Pencil, disabled: commandPending, onSelect: () => onEdit(supplier) }] : []),
    { label: 'مشتريات المورد', icon: ReceiptText, onSelect: () => onShowPurchases(supplier) },
    ...(!canEdit ? [] : [supplier.isActive
      ? { label: 'إيقاف', icon: Ban, tone: 'danger' as const, separated: true, disabled: commandPending, onSelect: () => setConfirmingToggle(supplier) }
      : { label: 'تفعيل', icon: CircleCheck, separated: true, disabled: commandPending, onSelect: () => toggleSupplier.mutate(supplier) }]),
  ];
  const open = (supplier: Supplier) => (canEdit ? onEdit(supplier) : onShowPurchases(supplier));
  const statusBadge = (supplier: Supplier) => (
    <Badge variant={supplier.isActive ? 'success' : 'neutral'}>{supplier.isActive ? 'نشط' : 'موقوف'}</Badge>
  );

  return (
    <div className="space-y-4">
      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في الموردين" placeholder="اسم المورد أو هاتفه" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ status: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="مورد"
        />
        <QuickViews views={[
          { key: 'active', label: 'النشطون', active: status === 'active', onToggle: () => list.set({ status: status === 'active' ? '' : 'active' }) },
          { key: 'inactive', label: 'الموقوفون', active: status === 'inactive', onToggle: () => list.set({ status: status === 'inactive' ? '' : 'inactive' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>
      {suppliers.isError ? <LoadError message="تعذر تحميل الموردين." onRetry={() => void suppliers.refetch()} /> : null}
      <Card className="overflow-hidden">
        {suppliers.isPending ? (
          <TableSkeleton columns={4} label="جارٍ تحميل الموردين…" />
        ) : items.length === 0 ? (
          suppliers.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا يوجد مورد مطابق" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={Truck}
              title="لا يوجد موردون بعد"
              description="المورد الموقوف يبقى في السجل ولا يظهر في مشتريات جديدة."
              {...(canEdit ? { action: <Button size="sm" disabled={commandPending} onClick={openNewSupplier}><Plus className="size-4" aria-hidden />إضافة أول مورد</Button> } : {})}
            />
          )
        ) : (
          <div aria-busy={suppliers.isFetching} className={suppliers.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">المورد</TH>
                <TH>الهاتف</TH>
                <TH>ملاحظات</TH>
                <TH sortKey="createdAt" sort={sort} onSort={onSort}>أضيف في</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((supplier) => (
                  <TR key={supplier.id} className="cursor-pointer" onClick={() => open(supplier)}>
                    <TD className="font-medium">{supplier.name}</TD>
                    <TD className="tabular text-muted"><span dir="ltr">{supplier.phone ?? '—'}</span></TD>
                    <TD className="text-muted"><span className="block max-w-64 truncate">{supplier.notes || '—'}</span></TD>
                    <TD className="tabular text-muted">{formatDay.format(new Date(supplier.createdAt))}</TD>
                    <TD>{statusBadge(supplier)}</TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={menu(supplier)} label={`إجراءات ${supplier.name}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((supplier) => (
                <RowCard
                  key={supplier.id}
                  onSelect={() => open(supplier)}
                  title={supplier.name}
                  badge={statusBadge(supplier)}
                  meta={(
                    <>
                      {supplier.phone ? <p className="text-ink tabular"><span dir="ltr">{supplier.phone}</span></p> : null}
                      {supplier.notes ? <p className="truncate text-xs text-muted">{supplier.notes}</p> : null}
                    </>
                  )}
                  actions={<RowMenu items={menu(supplier)} label={`إجراءات ${supplier.name}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={suppliers.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>

      {confirmingToggle ? <ConfirmDialog
        title="إيقاف المورد"
        description={toggleSupplier.isError
          ? errorText(toggleSupplier.error)
          : `لن يكون ${confirmingToggle.name} متاحاً للمشتريات الجديدة حتى إعادة تفعيله.`}
        confirmLabel="تأكيد إيقاف المورد"
        tone="danger"
        pending={commandPending}
        onConfirm={() => { if (!commandPending) toggleSupplier.mutate(confirmingToggle); }}
        onCancel={() => {
          if (commandPending) return;
          toggleSupplier.reset();
          setConfirmingToggle(null);
        }}
      /> : null}
    </div>
  );
}
