'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, LocateFixed, MapPin, Pencil, Plus, Radar, Trash2, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  Input,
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

import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  createBranch,
  deleteBranch,
  listBranches,
  updateBranch,
  type Branch,
  type BranchOrderBy,
} from '../api/branches-api';
import { branchFormSchema, type BranchFormValues } from '../schemas/branch-form';
import { branchQueryKeys } from '../query-keys';

type BranchFormInput = import('zod').input<typeof branchFormSchema>;

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

function BranchForm({ branch, onDone }: { branch: Branch | null; onDone: () => void }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<BranchFormInput, unknown, BranchFormValues>({
    resolver: zodResolver(branchFormSchema),
    ...(branch
      ? {
          defaultValues: {
            name: branch.name,
            location: branch.location,
            latitude: branch.latitude,
            longitude: branch.longitude,
            gpsAccuracyMeters: branch.gpsAccuracyMeters,
            attendanceRadiusMeters: branch.attendanceRadiusMeters,
          },
        }
      : {}),
  });
  const [gpsError, setGpsError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (values: BranchFormValues) =>
      branch ? updateBranch(branch.id, values) : createBranch(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: branchQueryKeys.all });
      notifySuccess(branch ? 'تم حفظ التعديل بنجاح.' : 'تمت إضافة الفرع بنجاح.');
      onDone();
    },
    onError: (error: unknown) => notifyError(error),
  });

  const captureLocation = () => {
    setGpsError(null);
    if (!navigator.geolocation) {
      setGpsError('المتصفح لا يدعم تحديد الموقع. أدخل الإحداثيات يدويًا.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setValue('latitude', position.coords.latitude, { shouldValidate: true });
        setValue('longitude', position.coords.longitude, { shouldValidate: true });
        setValue('gpsAccuracyMeters', Math.round(position.coords.accuracy), { shouldValidate: true });
      },
      () => setGpsError('تعذر تحديد الموقع. اسمح بالوصول للموقع أو أدخل الإحداثيات يدويًا.'),
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 30_000 },
    );
  };

  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) => save.mutate(values))}
      className="space-y-4"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="اسم الفرع" htmlFor="branch-name" required error={errors.name?.message}>
          <Input id="branch-name" {...register('name')} />
        </Field>
        <Field label="الموقع" htmlFor="branch-location" required error={errors.location?.message}>
          <Input id="branch-location" {...register('location')} />
        </Field>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="خط العرض" htmlFor="branch-latitude" required error={errors.latitude?.message}>
          <Input id="branch-latitude" inputMode="decimal" className="tabular" {...register('latitude')} />
        </Field>
        <Field label="خط الطول" htmlFor="branch-longitude" required error={errors.longitude?.message}>
          <Input id="branch-longitude" inputMode="decimal" className="tabular" {...register('longitude')} />
        </Field>
        <Field label="دقة التحديد (متر)" htmlFor="branch-accuracy" required error={errors.gpsAccuracyMeters?.message}>
          <Input id="branch-accuracy" inputMode="decimal" className="tabular" {...register('gpsAccuracyMeters')} />
        </Field>
        <Field label="نطاق الحضور (متر)" htmlFor="branch-radius" required error={errors.attendanceRadiusMeters?.message}>
          <Input id="branch-radius" inputMode="decimal" className="tabular" {...register('attendanceRadiusMeters')} />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={captureLocation}>
          <LocateFixed className="size-4" aria-hidden />
          التقاط الموقع الحالي
        </Button>
        {gpsError ? <p className="text-sm text-warning">{gpsError}</p> : null}
      </div>

      {save.error ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(save.error)}
        </p>
      ) : null}

      <div className="flex gap-2">
        <Button type="submit" disabled={save.isPending}>
          {save.isPending ? 'جارٍ الحفظ…' : 'حفظ الفرع'}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          إلغاء
        </Button>
      </div>
    </form>
  );
}

/** The list's address (D5): search, filters, sort and page. Empty sort = creation order. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'usage' | 'radius' | 'staff' | 'sort' | 'dir', string>> = {
  q: '', usage: '', radius: '', staff: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly BranchOrderBy[] = ['name', 'location', 'radius', 'employees'];
const USAGE_LABELS = { used: 'مستخدم (لا يمكن حذفه)', unused: 'غير مستخدم' } as const;
const RADIUS_LABELS = { small: 'حتى 50 م', medium: 'من 51 إلى 100 م', large: 'أكثر من 100 م' } as const;
const STAFF_LABELS = { with: 'به موظفون نشطون', without: 'بدون موظفين نشطين' } as const;
const FILTER_RESET = { usage: '', radius: '', staff: '' } as const;

export function BranchesView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const usage = values.usage in USAGE_LABELS ? values.usage as keyof typeof USAGE_LABELS : '';
  const radius = values.radius in RADIUS_LABELS ? values.radius as keyof typeof RADIUS_LABELS : '';
  const staff = values.staff in STAFF_LABELS ? values.staff as keyof typeof STAFF_LABELS : '';
  const [editing, setEditing] = useState<Branch | null>(null);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<Branch | null>(null);

  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(sort ? { orderBy: sort.key as BranchOrderBy, orderDir: sort.direction } : {}),
    ...(usage ? { usage } : {}),
    ...(radius ? { radius } : {}),
    ...(staff ? { staff } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.list(params),
    queryFn: () => listBranches(params),
    placeholderData: (previous) => previous,
  });

  const removal = useMutation({
    mutationFn: deleteBranch,
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: branchQueryKeys.all });
      notifySuccess('تم حذف الفرع.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
  };
  const beginEdit = (branch: Branch) => {
    setCreating(false);
    setDeleting(null);
    setEditing(branch);
  };

  const items = branchesQuery.data?.items ?? [];
  const total = branchesQuery.data?.meta.total;
  const menu = (branch: Branch): RowMenuItem[] => [
    { label: 'تعديل', icon: Pencil, onSelect: () => beginEdit(branch) },
    // A branch that anything has ever pointed at is kept for its history.
    branch.hasEverBeenReferenced
      ? { label: 'لا يمكن حذف فرع مستخدم', icon: Trash2, disabled: true, separated: true }
      : { label: 'حذف', icon: Trash2, tone: 'danger', separated: true, onSelect: () => { removal.reset(); setDeleting(branch); } },
  ];
  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'staff', label: 'الموظفون', icon: Users, allLabel: 'كل الفروع',
      options: Object.entries(STAFF_LABELS).map(([value, label]) => ({ value, label })),
      value: staff, onChange: (value) => list.set({ staff: value }),
    },
    {
      kind: 'select', key: 'radius', label: 'نطاق الحضور', icon: Radar, allLabel: 'كل النطاقات',
      options: Object.entries(RADIUS_LABELS).map(([value, label]) => ({ value, label })),
      value: radius, onChange: (value) => list.set({ radius: value }),
    },
    {
      kind: 'select', key: 'usage', label: 'الاستخدام', icon: CircleDot, allLabel: 'الكل',
      options: Object.entries(USAGE_LABELS).map(([value, label]) => ({ value, label })),
      value: usage, onChange: (value) => list.set({ usage: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', ...FILTER_RESET });
  const employeeCount = (branch: Branch) => branch.activeEmployeeCount ?? '—';
  const coordinates = (branch: Branch) => `${branch.latitude.toFixed(4)}, ${branch.longitude.toFixed(4)}`;

  return (
    <section className="space-y-6">
      <PageHeader
        title="الفروع"
        description="فروع الشركة ومواقعها ونطاق تسجيل الحضور لكل فرع."
        actions={(
          <Button
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            إضافة فرع
          </Button>
        )}
      />

      {creating ? (
        <Modal title="فرع جديد" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <BranchForm key="create" branch={null} onDone={closeForm} />
        </Modal>
      ) : editing ? (
        <Modal title={`تعديل الفرع — ${editing.name}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <BranchForm key={editing.id} branch={editing} onDone={closeForm} />
        </Modal>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="حذف الفرع"
          description={(
            <>
              <span>سيتم حذف الفرع &quot;{deleting.name}&quot; نهائيًا. لا يمكن التراجع عن الحذف.</span>
              {removal.error ? <span role="alert" className="mt-2 block text-danger">{serverErrorMessage(removal.error)}</span> : null}
            </>
          )}
          confirmLabel="تأكيد الحذف"
          tone="danger"
          pending={removal.isPending}
          onConfirm={() => removal.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في الفروع" placeholder="الاسم أو الموقع" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set(FILTER_RESET)} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="فرع"
        />
        <QuickViews views={[
          { key: 'without', label: 'بدون موظفين', active: staff === 'without', onToggle: () => list.set({ staff: staff === 'without' ? '' : 'without' }) },
          { key: 'unused', label: 'غير مستخدم', active: usage === 'unused', onToggle: () => list.set({ usage: usage === 'unused' ? '' : 'unused' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {branchesQuery.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل الفروع…" />
        ) : branchesQuery.isError ? (
          <EmptyState
            title="تعذر تحميل الفروع"
            description={serverErrorMessage(branchesQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void branchesQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد فروع مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={MapPin} title="لا توجد فروع بعد" description="ابدأ بإضافة أول فرع للشركة." />
          )
        ) : (
          <div aria-busy={branchesQuery.isFetching} className={branchesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الاسم</TH>
                <TH sortKey="location" sort={sort} onSort={onSort} firstDirection="asc">الموقع</TH>
                <TH numeric sortKey="employees" sort={sort} onSort={onSort}>الموظفون</TH>
                <TH numeric sortKey="radius" sort={sort} onSort={onSort}>نطاق الحضور</TH>
                <TH>الإحداثيات</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((branch) => (
                  <TR key={branch.id} className="cursor-pointer" onClick={() => beginEdit(branch)}>
                    <TD className="font-medium">
                      {branch.name}
                      {branch.hasEverBeenReferenced ? <Badge variant="neutral" className="ms-2">مُستخدم</Badge> : null}
                    </TD>
                    <TD className="text-muted">{branch.location}</TD>
                    <TD numeric>{employeeCount(branch)}</TD>
                    <TD numeric>{branch.attendanceRadiusMeters} م</TD>
                    <TD className="tabular text-muted" dir="ltr">{coordinates(branch)}</TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={menu(branch)} label={`إجراءات ${branch.name}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((branch) => (
                <RowCard
                  key={branch.id}
                  onSelect={() => beginEdit(branch)}
                  title={branch.name}
                  {...(branch.hasEverBeenReferenced ? { badge: <Badge variant="neutral">مُستخدم</Badge> } : {})}
                  meta={(
                    <>
                      <p className="text-xs text-muted">{branch.location} · {employeeCount(branch)} موظف</p>
                      <p className="text-xs text-muted tabular" dir="ltr">{coordinates(branch)}</p>
                    </>
                  )}
                  aside={<p className="text-sm tabular">{branch.attendanceRadiusMeters} م</p>}
                  actions={<RowMenu items={menu(branch)} label={`إجراءات ${branch.name}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={branchesQuery.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>
    </section>
  );
}
