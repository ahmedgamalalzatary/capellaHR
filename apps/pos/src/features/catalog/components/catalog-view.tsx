'use client';

import { useIsMutating, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, CircleCheck, CircleDot, FolderTree, Layers, Pencil, Percent, Plus, Scissors, Shapes, Trash2 } from 'lucide-react';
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
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import type { ErpCategoryType } from '@capella/contracts';

import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { SuccessState } from '@/components/feedback/success-state';
import { useCanEdit, useSession } from '@/features/auth';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  deleteCategory,
  listCategories,
  listServices,
  updateCategory,
  updateService,
  type Category,
  type ServiceListItem,
} from '../api/catalog-api';
import { catalogQueryKeys } from '../query-keys';
import { CATEGORY_TYPE_LABELS, serverErrorMessage } from './catalog-messages';
import { CategoryForm } from './category-form';
import { CommissionOverridesDialog } from './commission-overrides-dialog';
import { ServiceForm } from './service-form';

type Tab = 'services' | 'categories';

/**
 * The catalog's address (D5). The two tabs share the search box, status, sort and
 * page; changing tab clears them because each tab searches different things.
 */
const LIST_DEFAULTS: Readonly<Record<'tab' | 'q' | 'status' | 'type' | 'category' | 'sort' | 'dir', string>> = {
  /** Services are what the counter works with every day, so they open first. */
  tab: 'services',
  q: '',
  status: '',
  type: '',
  category: '',
  sort: '',
  dir: '',
};
type ListKey = keyof typeof LIST_DEFAULTS;
const CLEAR: Partial<Record<ListKey, string>> = { q: '', status: '', type: '', category: '', sort: '', dir: '' };
const STATUS_LABELS: Record<string, string> = { active: 'نشط', inactive: 'موقوف' };
const SERVICE_ORDER = ['name', 'category', 'price', 'commission'] as const;
const CATEGORY_ORDER = ['name', 'type'] as const;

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

const serviceStatus = (service: ServiceListItem) => (
  service.isActive && service.categoryIsActive
    ? <Badge variant="success">نشط</Badge>
    : service.isActive ? <Badge variant="warning">موقوف بالتصنيف</Badge> : <Badge variant="neutral">موقوف</Badge>
);

/**
 * Catalog management. An Admin belongs to no branch, so they work on the branch picked
 * in the top bar; a Cashier's branch is derived from their account by the server and
 * is never sent from the browser.
 */
export function CatalogView() {
  const queryClient = useQueryClient();
  const session = useSession();
  const commandPending = useIsMutating() > 0;
  const isAdmin = session.data?.actor.type === 'admin';
  // Reception browses only: no changes, and no commission figures.
  const canEdit = useCanEdit();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const tab: Tab = values.tab === 'categories' ? 'categories' : 'services';

  const { branchId: selectedBranchId } = usePageBranch();
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [confirmingCategory, setConfirmingCategory] = useState<Category | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null);
  const [creatingService, setCreatingService] = useState(false);
  const [editingService, setEditingService] = useState<ServiceListItem | null>(null);
  const [confirmingService, setConfirmingService] = useState<ServiceListItem | null>(null);
  const [overridesFor, setOverridesFor] = useState<ServiceListItem | null>(null);
  const [successMessage, setSuccessMessage] = useState<string>();
  // Category ids belong to one branch only: a pick from the previous branch would hide everything.
  const filtersBranch = useRef(selectedBranchId);
  useEffect(() => {
    if (filtersBranch.current === selectedBranchId) return;
    filtersBranch.current = selectedBranchId;
    if (values.category || page > 1) list.set({ category: '' });
  }, [selectedBranchId, values.category, page, list]);

  const branchId = isAdmin ? selectedBranchId : undefined;
  const branchScope = branchId === undefined ? {} : { branchId };
  // A cashier is scoped by their account; an admin must choose first.
  const scopeReady = session.isSuccess && (!isAdmin || selectedBranchId !== undefined);

  const search = values.q.trim();
  const status = values.status in STATUS_LABELS ? values.status : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const categoryType = values.type in CATEGORY_TYPE_LABELS ? values.type as ErpCategoryType : '';
  const categoryId = /^\d+$/.test(values.category) ? values.category : '';
  const categorySort: ColumnSort | null = tab === 'categories' && (CATEGORY_ORDER as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const serviceSort: ColumnSort | null = tab === 'services' && (SERVICE_ORDER as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const categoryParams = {
    ...branchScope,
    ...(search ? { search } : {}),
    ...(categoryType ? { type: categoryType } : {}),
    ...(status ? { isActive: status === 'active' } : {}),
    ...(categorySort ? { orderBy: categorySort.key as (typeof CATEGORY_ORDER)[number], orderDir: categorySort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const categoriesQuery = useQuery({
    queryKey: catalogQueryKeys.categories(categoryParams),
    queryFn: () => listCategories(categoryParams),
    enabled: scopeReady && tab === 'categories',
    placeholderData: (previous) => previous,
  });

  const categoryOptionsQuery = useQuery({
    queryKey: [...catalogQueryKeys.categories({ branchId, search: '', page: 1, pageSize: 100 }), 'options'],
    queryFn: () => fetchAllPages((optionPage) => listCategories({ ...branchScope, page: optionPage, pageSize: 100 })),
    enabled: scopeReady,
  });

  const serviceParams = {
    ...branchScope,
    ...(search ? { search } : {}),
    ...(categoryId ? { categoryId: Number(categoryId) } : {}),
    ...(status ? { isActive: status === 'active' } : {}),
    ...(serviceSort ? { orderBy: serviceSort.key as (typeof SERVICE_ORDER)[number], orderDir: serviceSort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const servicesQuery = useQuery({
    queryKey: catalogQueryKeys.services(serviceParams),
    queryFn: () => listServices(serviceParams),
    enabled: scopeReady && tab === 'services',
    placeholderData: (previous) => previous,
  });

  const invalidate = () => invalidateErpCaches(queryClient, 'catalog');

  const toggleCategory = useMutation({
    mutationFn: (category: Category) =>
      updateCategory(category.id, { isActive: !category.isActive, ...branchScope }),
    onSuccess: async (_saved, category) => { setConfirmingCategory(null); setSuccessMessage(category.isActive ? 'تم إيقاف التصنيف.' : 'تم تفعيل التصنيف.'); notifySuccess(category.isActive ? 'تم إيقاف التصنيف.' : 'تم تفعيل التصنيف.'); await invalidate(); },
    onError: (error: unknown) => notifyError(error),
  });

  const removeCategory = useMutation({
    mutationFn: (category: Category) => deleteCategory(category.id, branchId),
    onSuccess: async () => { setDeletingCategory(null); setSuccessMessage('تم حذف التصنيف.'); notifySuccess('تم حذف التصنيف.'); await invalidate(); },
    onError: (error: unknown) => notifyError(error),
  });

  const toggleService = useMutation({
    mutationFn: (service: ServiceListItem) =>
      updateService(service.id, { isActive: !service.isActive, ...branchScope }),
    onSuccess: async (_saved, service) => { setConfirmingService(null); setSuccessMessage(service.isActive ? 'تم إيقاف الخدمة.' : 'تم تفعيل الخدمة.'); notifySuccess(service.isActive ? 'تم إيقاف الخدمة.' : 'تم تفعيل الخدمة.'); await invalidate(); },
    onError: (error: unknown) => notifyError(error),
  });

  const categories = categoriesQuery.data?.items ?? [];
  const categoryOptions = categoryOptionsQuery.data ?? [];
  const services = servicesQuery.data?.items ?? [];

  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(undefined), 4_000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);

  const changeTab = (next: Tab) => { if (next !== tab && !commandPending) list.set({ ...CLEAR, tab: next }); };
  const statusFilter: FilterDef = {
    kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
    options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
    value: status, onChange: (value) => list.set({ status: value }),
  };
  const statusViews = [
    { key: 'inactive', label: 'الموقوفة', active: status === 'inactive', onToggle: () => list.set({ status: status === 'inactive' ? '' : 'inactive' }) },
  ];

  const categoryMenu = (category: Category): RowMenuItem[] => [
    { label: 'تعديل', icon: Pencil, disabled: commandPending, onSelect: () => { setEditingCategory(category); setCreatingCategory(false); } },
    { label: 'خدمات التصنيف', icon: Scissors, onSelect: () => list.set({ ...CLEAR, tab: 'services', category: String(category.id) }) },
    category.isActive
      ? { label: 'إيقاف', icon: Ban, separated: true, disabled: commandPending, onSelect: () => setConfirmingCategory(category) }
      : { label: 'تفعيل', icon: CircleCheck, separated: true, disabled: commandPending, onSelect: () => toggleCategory.mutate(category) },
    { label: 'حذف', icon: Trash2, tone: 'danger', disabled: commandPending, onSelect: () => setDeletingCategory(category) },
  ];
  // No delete: an invoice line snapshots the service and points back at it, so the row is never removed.
  const serviceMenu = (service: ServiceListItem): RowMenuItem[] => [
    { label: 'تعديل', icon: Pencil, disabled: commandPending, onSelect: () => { setEditingService(service); setCreatingService(false); } },
    // Editing commission percentages remains admin-only.
    ...(isAdmin ? [{ label: 'عمولات الموظفين', icon: Percent, disabled: commandPending, onSelect: () => setOverridesFor(service) }] : []),
    service.isActive
      ? { label: 'إيقاف', icon: Ban, tone: 'danger', separated: true, disabled: commandPending, onSelect: () => setConfirmingService(service) }
      : { label: 'تفعيل', icon: CircleCheck, separated: true, disabled: commandPending, onSelect: () => toggleService.mutate(service) },
  ];

  const categoriesPanel = () => {
    const filters: FilterDef[] = [
      {
        kind: 'select', key: 'type', label: 'النوع', icon: Shapes, allLabel: 'كل الأنواع',
        options: Object.entries(CATEGORY_TYPE_LABELS).map(([value, label]) => ({ value, label })),
        value: categoryType, onChange: (value) => list.set({ type: value }),
      },
      statusFilter,
    ];
    const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
    const clearAll = () => list.set({ q: '', status: '', type: '' });
    const total = categoriesQuery.data?.meta.total;
    const openCategory = (category: Category) => { if (canEdit) { setEditingCategory(category); setCreatingCategory(false); } };
    return (
      <div className="space-y-4">
        <div className="space-y-3">
          <ListToolbar
            search={<SearchInput shortcut label="بحث في التصنيفات" placeholder="اسم التصنيف" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
            filter={<FilterMenu filters={filters} onReset={() => list.set({ status: '', type: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
            count={total}
            noun="تصنيف"
          />
          <QuickViews views={statusViews} />
          <FilterTags tags={tags} onClearAll={clearAll} />
        </div>
        {categoriesQuery.isError ? <LoadError message={serverErrorMessage(categoriesQuery.error) ?? 'تعذر تحميل التصنيفات.'} onRetry={() => void categoriesQuery.refetch()} /> : null}
        <Card className="overflow-hidden">
          {categoriesQuery.isPending ? (
            <TableSkeleton columns={4} label="جارٍ تحميل التصنيفات…" />
          ) : categories.length === 0 ? (
            categoriesQuery.isError ? null : tags.length ? (
              <ListEmpty variant="filtered" title="لا يوجد تصنيف مطابق" onClear={clearAll} />
            ) : (
              <ListEmpty
                variant="empty"
                icon={FolderTree}
                title="لا توجد تصنيفات بعد"
                {...(canEdit ? {
                  description: 'ابدأ بإضافة أول تصنيف، ثم أضف خدماته.',
                  action: <Button size="sm" disabled={commandPending} onClick={() => { setCreatingCategory(true); setEditingCategory(null); }}><Plus className="size-4" aria-hidden />إضافة أول تصنيف</Button>,
                } : {})}
              />
            )
          ) : (
            <div aria-busy={categoriesQuery.isFetching} className={categoriesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
              <DataTable className="hidden lg:block">
                <THead>
                  <TH sortKey="name" sort={categorySort} onSort={onSort} firstDirection="asc">اسم التصنيف</TH>
                  <TH sortKey="type" sort={categorySort} onSort={onSort} firstDirection="asc">النوع</TH>
                  <TH>الحالة</TH>
                  {canEdit ? <TH><span className="sr-only">إجراءات</span></TH> : null}
                </THead>
                <tbody>
                  {categories.map((category) => (
                    <TR key={category.id} className={canEdit ? 'cursor-pointer' : undefined} onClick={() => openCategory(category)}>
                      <TD className="font-medium">{category.name}</TD>
                      <TD className="text-muted">{CATEGORY_TYPE_LABELS[category.type]}</TD>
                      <TD><Badge variant={category.isActive ? 'success' : 'neutral'}>{category.isActive ? 'نشط' : 'موقوف'}</Badge></TD>
                      {canEdit ? (
                        <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                          <RowMenu items={categoryMenu(category)} label={`إجراءات ${category.name}`} />
                        </TD>
                      ) : null}
                    </TR>
                  ))}
                </tbody>
              </DataTable>
              <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                {categories.map((category) => (
                  <RowCard
                    key={category.id}
                    {...(canEdit ? { onSelect: () => openCategory(category) } : {})}
                    title={category.name}
                    badge={<Badge variant={category.isActive ? 'success' : 'neutral'}>{category.isActive ? 'نشط' : 'موقوف'}</Badge>}
                    meta={<p className="text-muted">{CATEGORY_TYPE_LABELS[category.type]}</p>}
                    {...(canEdit ? { actions: <RowMenu items={categoryMenu(category)} label={`إجراءات ${category.name}`} /> } : {})}
                  />
                ))}
              </ul>
              <Paging page={page} total={total} totalPages={categoriesQuery.data?.meta.totalPages ?? 0} onPage={list.setPage} />
            </div>
          )}
        </Card>
      </div>
    );
  };

  const servicesPanel = () => {
    const filters: FilterDef[] = [
      {
        kind: 'select', key: 'category', label: 'التصنيف', icon: Layers, allLabel: 'كل التصنيفات',
        options: categoryOptions.map((category) => ({ value: String(category.id), label: category.name })),
        value: categoryId, onChange: (value) => list.set({ category: value }),
        disabled: !categoryOptionsQuery.isSuccess, disabledHint: categoryOptionsQuery.isError ? 'تعذر التحميل' : 'جارٍ التحميل…',
      },
      statusFilter,
    ];
    const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
    const clearAll = () => list.set({ q: '', status: '', category: '' });
    const total = servicesQuery.data?.meta.total;
    const openService = (service: ServiceListItem) => { if (canEdit) { setEditingService(service); setCreatingService(false); } };
    return (
      <div className="space-y-4">
        <div className="space-y-3">
          <ListToolbar
            search={<SearchInput shortcut label="بحث في الخدمات" placeholder="اسم الخدمة" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
            filter={<FilterMenu filters={filters} onReset={() => list.set({ status: '', category: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
            count={total}
            noun="خدمة"
          />
          <QuickViews views={statusViews} />
          <FilterTags tags={tags} onClearAll={clearAll} />
        </div>
        {servicesQuery.isError ? <LoadError message={serverErrorMessage(servicesQuery.error) ?? 'تعذر تحميل الخدمات.'} onRetry={() => void servicesQuery.refetch()} /> : null}
        <Card className="overflow-hidden">
          {servicesQuery.isPending ? (
            <TableSkeleton columns={5} label="جارٍ تحميل الخدمات…" />
          ) : services.length === 0 ? (
            servicesQuery.isError ? null : tags.length ? (
              <ListEmpty variant="filtered" title="لا توجد خدمة مطابقة" onClear={clearAll} />
            ) : (
              <ListEmpty
                variant="empty"
                icon={Scissors}
                title="لا توجد خدمات بعد"
                {...(!canEdit ? {} : categoryOptions.length === 0 ? {
                  description: 'أضف تصنيفًا قبل إضافة خدمة.',
                  action: <Button size="sm" onClick={() => changeTab('categories')}>أضف تصنيفًا أولًا</Button>,
                } : {
                  description: 'ابدأ بإضافة أول خدمة.',
                  action: <Button size="sm" disabled={commandPending} onClick={() => { setCreatingService(true); setEditingService(null); }}><Plus className="size-4" aria-hidden />إضافة أول خدمة</Button>,
                })}
              />
            )
          ) : (
            <div aria-busy={servicesQuery.isFetching} className={servicesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
              <DataTable className="hidden lg:block">
                <THead>
                  <TH sortKey="name" sort={serviceSort} onSort={onSort} firstDirection="asc">اسم الخدمة</TH>
                  <TH sortKey="category" sort={serviceSort} onSort={onSort} firstDirection="asc">التصنيف</TH>
                  <TH numeric sortKey="price" sort={serviceSort} onSort={onSort}>السعر (ج.م)</TH>
                  {canEdit ? <TH numeric sortKey="commission" sort={serviceSort} onSort={onSort}>العمولة</TH> : null}
                  <TH>الحالة</TH>
                  {canEdit ? <TH><span className="sr-only">إجراءات</span></TH> : null}
                </THead>
                <tbody>
                  {services.map((service) => (
                    <TR key={service.id} className={canEdit ? 'cursor-pointer' : undefined} onClick={() => openService(service)}>
                      <TD className="font-medium">{service.name}</TD>
                      <TD className="text-muted">{service.categoryName}</TD>
                      <TD numeric>{service.price ?? <span className="text-muted">عند البيع</span>}</TD>
                      {canEdit ? <TD numeric className="text-muted">{`${service.commissionPercent}%`}</TD> : null}
                      <TD>{serviceStatus(service)}</TD>
                      {canEdit ? (
                        <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                          <RowMenu items={serviceMenu(service)} label={`إجراءات ${service.name}`} />
                        </TD>
                      ) : null}
                    </TR>
                  ))}
                </tbody>
              </DataTable>
              <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                {services.map((service) => (
                  <RowCard
                    key={service.id}
                    {...(canEdit ? { onSelect: () => openService(service) } : {})}
                    title={service.name}
                    badge={serviceStatus(service)}
                    meta={<p className="text-muted">{service.categoryName}{canEdit ? ` · عمولة ${service.commissionPercent}%` : ''}</p>}
                    aside={<p className="text-sm font-semibold tabular">{service.price ? `${service.price} ج.م` : 'عند البيع'}</p>}
                    {...(canEdit ? { actions: <RowMenu items={serviceMenu(service)} label={`إجراءات ${service.name}`} /> } : {})}
                  />
                ))}
              </ul>
              <Paging page={page} total={total} totalPages={servicesQuery.data?.meta.totalPages ?? 0} onPage={list.setPage} />
            </div>
          )}
        </Card>
      </div>
    );
  };

  return (
    <section className="space-y-5">
      <PageHeader
        title="إدارة الكتالوج"
        description={canEdit ? 'إدارة تصنيفات الخدمات والأسعار ونسب العمولات.' : 'تصنيفات الخدمات وأسعارها.'}
        {...(canEdit && scopeReady ? {
          actions: tab === 'services' ? (
            <Button disabled={commandPending || categoryOptions.length === 0} onClick={() => { setCreatingService(true); setEditingService(null); }}>
              <Plus className="size-4" aria-hidden />خدمة جديدة
            </Button>
          ) : (
            <Button disabled={commandPending} onClick={() => { setCreatingCategory(true); setEditingCategory(null); }}>
              <Plus className="size-4" aria-hidden />تصنيف جديد
            </Button>
          ),
        } : {})}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}
      {!scopeReady ? (
        session.isPending ? (
          <Card><LoadingState label="جارٍ تحميل بيانات الحساب…" /></Card>
        ) : (
          <Card><BranchRequired what="الكتالوج" /></Card>
        )
      ) : (
        <>
          <div role="tablist" aria-label="أقسام الكتالوج" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
            {([['services', 'الخدمات', Scissors], ['categories', 'التصنيفات', FolderTree]] as const).map(([key, label, Icon]) => (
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

          {tab === 'categories' ? categoriesPanel() : servicesPanel()}

          {creatingCategory ? (
            <Modal title="إضافة تصنيف" className="max-h-[90dvh] overflow-y-auto" onClose={() => !commandPending && setCreatingCategory(false)}>
              <CategoryForm
                {...branchScope}
                onDone={() => { setCreatingCategory(false); setSuccessMessage('تم حفظ التصنيف.'); }}
                onCancel={() => setCreatingCategory(false)}
              />
            </Modal>
          ) : null}
          {editingCategory ? (
            <Modal title="تعديل تصنيف" className="max-h-[90dvh] overflow-y-auto" onClose={() => !commandPending && setEditingCategory(null)}>
              <CategoryForm
                category={editingCategory}
                {...branchScope}
                onDone={() => { setEditingCategory(null); setSuccessMessage('تم حفظ التصنيف.'); }}
                onCancel={() => setEditingCategory(null)}
              />
            </Modal>
          ) : null}
          {creatingService ? (
            <Modal title="إضافة خدمة" className="max-h-[90dvh] overflow-y-auto" onClose={() => !commandPending && setCreatingService(false)}>
              <ServiceForm
                categories={categoryOptions}
                {...branchScope}
                onDone={() => { setCreatingService(false); setSuccessMessage('تم حفظ الخدمة.'); }}
                onCancel={() => setCreatingService(false)}
              />
            </Modal>
          ) : null}
          {editingService ? (
            <Modal title="تعديل خدمة" className="max-h-[90dvh] overflow-y-auto" onClose={() => !commandPending && setEditingService(null)}>
              <ServiceForm
                service={editingService}
                categories={categoryOptions}
                {...branchScope}
                onDone={() => { setEditingService(null); setSuccessMessage('تم حفظ الخدمة.'); }}
                onCancel={() => setEditingService(null)}
              />
            </Modal>
          ) : null}

          {toggleCategory.isError && !confirmingCategory ? <FieldError>{serverErrorMessage(toggleCategory.error)}</FieldError> : null}
          {toggleService.isError && !confirmingService ? <FieldError>{serverErrorMessage(toggleService.error)}</FieldError> : null}

          {confirmingCategory ? (
            <ConfirmDialog
              title="إيقاف التصنيف"
              description={toggleCategory.isError
                ? serverErrorMessage(toggleCategory.error)
                : `لن تظهر خدمات ${confirmingCategory.name} في المبيعات الجديدة حتى إعادة تفعيله.`}
              confirmLabel="تأكيد إيقاف التصنيف"
              tone="danger"
              pending={commandPending}
              onConfirm={() => { if (!commandPending) toggleCategory.mutate(confirmingCategory); }}
              onCancel={() => {
                if (commandPending) return;
                toggleCategory.reset();
                setConfirmingCategory(null);
              }}
            />
          ) : null}

          {deletingCategory ? (
            <ConfirmDialog
              title="حذف التصنيف"
              description={
                removeCategory.isError
                  ? serverErrorMessage(removeCategory.error)
                  : 'سيُحذف التصنيف إن لم يكن مرتبطًا بخدمات. التصنيف المستخدَم يُوقَف بدل الحذف.'
              }
              confirmLabel="تأكيد الحذف"
              tone="danger"
              pending={commandPending}
              onConfirm={() => { if (!commandPending) removeCategory.mutate(deletingCategory); }}
              onCancel={() => {
                if (commandPending) return;
                removeCategory.reset();
                setDeletingCategory(null);
              }}
            />
          ) : null}

          {confirmingService ? (
            <ConfirmDialog
              title="إيقاف الخدمة"
              description={toggleService.isError
                ? serverErrorMessage(toggleService.error)
                : `لن تظهر ${confirmingService.name} في المبيعات الجديدة حتى إعادة تفعيلها.`}
              confirmLabel="تأكيد إيقاف الخدمة"
              tone="danger"
              pending={commandPending}
              onConfirm={() => { if (!commandPending) toggleService.mutate(confirmingService); }}
              onCancel={() => {
                if (commandPending) return;
                toggleService.reset();
                setConfirmingService(null);
              }}
            />
          ) : null}

          {overridesFor ? (
            <CommissionOverridesDialog
              service={overridesFor}
              {...branchScope}
              onClose={() => setOverridesFor(null)}
            />
          ) : null}
        </>
      )}
    </section>
  );
}
