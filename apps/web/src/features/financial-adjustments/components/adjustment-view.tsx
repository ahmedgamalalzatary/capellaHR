'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import {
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
  RowCard,
  RowMenu,
  type RowMenuItem,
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

import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { notifyError, notifySuccess } from '@/lib/notify';
import { useDisplayFormatters } from '@/providers/runtime-config';

import { listBranches } from '../../branches/api/branches-api';
import { branchQueryKeys } from '../../branches/query-keys';
import { listEmployees } from '../../employees/api/employees-api';
import { EmployeeSearch, employeeIdFrom, employeeTags } from '../../employees/components/employee-search';
import { employeeQueryKeys } from '../../employees/query-keys';
import {
  dayCountLabel,
  DayPresetPicker,
} from './day-preset-picker';
import {
  adjustmentCreateFormSchema,
  adjustmentUpdateFormSchema,
  bonusAdjustmentCreateFormSchema,
  bonusAdjustmentUpdateFormSchema,
  deductionAdjustmentCreateFormSchema,
  deductionAdjustmentUpdateFormSchema,
  type AdjustmentCreateFormValues,
  type AdjustmentUpdateFormValues,
} from '../schemas/adjustment-form';
import type {
  AdjustmentApi,
  AdjustmentLabels,
  AdjustmentOrderBy,
  FinancialAdjustment,
} from '../types';
import { pricedFields } from '../types';
import { LockBadge } from './lock-badge';

type AdjustmentQueryKeys = {
  all: readonly string[];
  list: (filters: object) => readonly unknown[];
};

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  if (error instanceof ApiError) {
    return (
      error.fieldErrors.amount?.[0]
      ?? error.fieldErrors.payrollMonth?.[0]
      ?? error.fieldErrors.employeeId?.[0]
      ?? error.fieldErrors.reason?.[0]
      ?? error.message
    );
  }
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

type CreateFormInput = import('zod').input<typeof adjustmentCreateFormSchema> & { reason?: string };

function AdjustmentCreateForm({
  api,
  queryKeys,
  reasonLabel,
  reasonMaxLength,
  onDone,
}: {
  api: AdjustmentApi;
  queryKeys: AdjustmentQueryKeys;
  reasonLabel: string | undefined;
  reasonMaxLength: 200 | 500 | undefined;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const employeesQuery = useQuery({
    queryKey: employeeQueryKeys.options(),
    queryFn: () => fetchAllPages((page) => listEmployees({ page })),
  });
  const employees = employeesQuery.data ?? [];

  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors },
  } = useForm<CreateFormInput, unknown, AdjustmentCreateFormValues>({
    resolver: zodResolver(
      reasonMaxLength === 200
        ? deductionAdjustmentCreateFormSchema
        : reasonLabel ? bonusAdjustmentCreateFormSchema : adjustmentCreateFormSchema,
    ),
    defaultValues: { employeeId: '', amount: '', days: '', payrollMonth: '', reason: '' },
  });

  const watchedDays = useWatch({ control, name: 'days' });

  /** A day count replaces a typed amount, so the two can never both claim to price it. */
  const chooseDays = (days: number) => {
    setValue('days', String(days), { shouldValidate: true, shouldDirty: true });
    setValue('amount', '', { shouldDirty: true });
  };
  const typeAmount = (value: string) => {
    setValue('amount', value, { shouldValidate: true, shouldDirty: true });
    setValue('days', '', { shouldDirty: true });
  };

  const save = useMutation({
    mutationFn: (values: AdjustmentCreateFormValues) => api.create({
      employeeId: values.employeeId,
      ...pricedFields(values),
      payrollMonth: values.payrollMonth,
      ...(values.reason === undefined ? {} : { reason: values.reason }),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.all });
      notifySuccess('تمت الإضافة بنجاح.');
      onDone();
    },
    onError: (error: unknown) => notifyError(error),
  });

  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) => save.mutate(values))}
      className="space-y-3"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="الموظف" htmlFor="adjustment-employee" required error={errors.employeeId?.message}>
          <div className="space-y-1">
            <Select
              id="adjustment-employee"
              disabled={employeesQuery.isPending || employeesQuery.isError}
              {...register('employeeId')}
            >
              <option value="">
                {employeesQuery.isPending ? 'جارٍ تحميل الموظفين…' : 'اختر الموظف'}
              </option>
              {employees.map((employee) => (
                <option key={employee.id} value={employee.id}>
                  {employee.employeeCode} — {employee.fullName}
                </option>
              ))}
            </Select>
            {employeesQuery.isError ? (
              <div className="flex items-center gap-2 text-xs text-danger">
                <span>تعذر تحميل الموظفين</span>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => void employeesQuery.refetch()}
                >
                  إعادة المحاولة
                </Button>
              </div>
            ) : null}
          </div>
        </Field>
        <Field
          label="المبلغ (ج.م)"
          htmlFor="adjustment-amount"
          error={errors.amount?.message}
        >
          <Input
            id="adjustment-amount"
            inputMode="decimal"
            className="tabular"
            {...register('amount', { onChange: (event) => typeAmount(event.target.value) })}
          />
        </Field>
        <Field label="أو بالأيام" htmlFor="adjustment-days" error={errors.days?.message}>
          <Input
            id="adjustment-days"
            inputMode="numeric"
            placeholder="مثال: 3"
            className="tabular"
            {...register('days', {
              onChange: (event) => {
                if (event.target.value) setValue('amount', '', { shouldValidate: true, shouldDirty: true });
              },
            })}
          />
        </Field>
        <div className="sm:col-span-2 lg:col-span-3">
          <p className="mb-1.5 text-sm font-medium text-ink">اختصارات</p>
          <DayPresetPicker selected={watchedDays} onSelect={chooseDays} />
        </div>
        <Field label="شهر الراتب" htmlFor="adjustment-month" required error={errors.payrollMonth?.message}>
          <Input id="adjustment-month" type="month" {...register('payrollMonth')} />
        </Field>
        {reasonLabel ? (
          <Field
            label={reasonLabel}
            htmlFor="adjustment-reason"
            required
            error={errors.reason?.message}
            className="sm:col-span-2 lg:col-span-3"
          >
            <textarea
              id="adjustment-reason"
              rows={3}
              maxLength={reasonMaxLength}
              className="w-full resize-y rounded-control border border-line bg-paper px-3 py-2 text-sm text-ink aria-invalid:border-danger"
              {...register('reason')}
            />
          </Field>
        ) : null}
      </div>
      {save.error ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(save.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? 'جارٍ الحفظ…' : 'حفظ'}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={onDone}>
          إلغاء
        </Button>
      </div>
    </form>
  );
}

function AdjustmentEditForm({
  api,
  queryKeys,
  record,
  reasonLabel,
  reasonMaxLength,
  onDone,
}: {
  api: AdjustmentApi;
  queryKeys: AdjustmentQueryKeys;
  record: FinancialAdjustment;
  reasonLabel: string | undefined;
  reasonMaxLength: 200 | 500 | undefined;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    setValue,
    control,
    formState: { errors },
  } = useForm<AdjustmentUpdateFormValues>({
    resolver: zodResolver(
      reasonMaxLength === 200
        ? deductionAdjustmentUpdateFormSchema
        : reasonLabel ? bonusAdjustmentUpdateFormSchema : adjustmentUpdateFormSchema,
    ),
    defaultValues: {
      // A day-priced record opens on its day count, so the preset that made it is
      // still pressed rather than the money it happened to come out at.
      amount: record.days === null || record.days === undefined ? record.amount : '',
      days: record.days === null || record.days === undefined ? '' : String(record.days),
      payrollMonth: record.payrollMonth,
      reason: record.reason ?? '',
    },
  });

  const watchedDays = useWatch({ control, name: 'days' });

  const chooseDays = (days: number) => {
    setValue('days', String(days), { shouldValidate: true, shouldDirty: true });
    setValue('amount', '', { shouldDirty: true });
  };
  const typeAmount = (value: string) => {
    setValue('amount', value, { shouldValidate: true, shouldDirty: true });
    setValue('days', '', { shouldDirty: true });
  };

  const save = useMutation({
    mutationFn: (values: AdjustmentUpdateFormValues) => api.update(record.id, {
      ...pricedFields(values),
      payrollMonth: values.payrollMonth,
      ...(values.reason === undefined ? {} : { reason: values.reason }),
    }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.all });
      notifySuccess('تم حفظ التعديل بنجاح.');
      onDone();
    },
    onError: (error: unknown) => notifyError(error),
  });

  return (
    <form
      noValidate
      onSubmit={handleSubmit((values) => save.mutate(values))}
      className="space-y-3"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Field label="المبلغ (ج.م)" htmlFor="adjustment-amount" error={errors.amount?.message}>
          <Input
            id="adjustment-amount"
            inputMode="decimal"
            className="tabular"
            {...register('amount', { onChange: (event) => typeAmount(event.target.value) })}
          />
        </Field>
        <Field label="أو بالأيام" htmlFor="adjustment-days" error={errors.days?.message}>
          <Input
            id="adjustment-days"
            inputMode="numeric"
            placeholder="مثال: 3"
            className="tabular"
            {...register('days', {
              onChange: (event) => {
                if (event.target.value) setValue('amount', '', { shouldValidate: true, shouldDirty: true });
              },
            })}
          />
        </Field>
        <div className="sm:col-span-2 lg:col-span-3">
          <p className="mb-1.5 text-sm font-medium text-ink">اختصارات</p>
          <DayPresetPicker selected={watchedDays} onSelect={chooseDays} />
        </div>
        <Field label="شهر الراتب" htmlFor="adjustment-month" required error={errors.payrollMonth?.message}>
          <Input id="adjustment-month" type="month" {...register('payrollMonth')} />
        </Field>
        {reasonLabel ? (
          <Field
            label={reasonLabel}
            htmlFor="adjustment-reason"
            required
            error={errors.reason?.message}
            className="sm:col-span-2 lg:col-span-3"
          >
            <textarea
              id="adjustment-reason"
              rows={3}
              maxLength={reasonMaxLength}
              className="w-full resize-y rounded-control border border-line bg-paper px-3 py-2 text-sm text-ink aria-invalid:border-danger"
              {...register('reason')}
            />
          </Field>
        ) : null}
      </div>
      {save.error ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(save.error)}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={save.isPending}>
          {save.isPending ? 'جارٍ الحفظ…' : 'حفظ'}
        </Button>
        <Button type="button" variant="ghost" size="sm" disabled={save.isPending} onClick={onDone}>
          إلغاء
        </Button>
      </div>
    </form>
  );
}

/** The list's address (D5). Empty sort = by payroll month, newest first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'emp' | 'branch' | 'month' | 'sort' | 'dir', string>> = {
  q: '', emp: '', branch: '', month: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly AdjustmentOrderBy[] = ['month', 'code', 'name', 'branch', 'amount'];

export function AdjustmentView({
  api,
  queryKeys,
  labels,
  reasonLabel,
  reasonMaxLength,
}: {
  api: AdjustmentApi;
  queryKeys: AdjustmentQueryKeys;
  labels: AdjustmentLabels;
  reasonLabel?: string;
  reasonMaxLength?: 200 | 500;
}) {
  const queryClient = useQueryClient();
  const formatters = useDisplayFormatters();
  const formatMoney = (amount: string) =>
    formatters ? formatters.formatMoney(amount) : `${amount} ج.م`;
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : undefined;
  const monthFilter = /^\d{4}-\d{2}$/.test(values.month) ? values.month : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<FinancialAdjustment | null>(null);
  const [deleting, setDeleting] = useState<FinancialAdjustment | null>(null);

  const employeeFilter = employeeIdFrom(values.emp);
  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(employeeFilter === undefined ? {} : { employeeId: employeeFilter }),
    ...(branchFilter === undefined ? {} : { branchId: branchFilter }),
    ...(monthFilter ? { payrollMonth: monthFilter } : {}),
    ...(sort ? { orderBy: sort.key as AdjustmentOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const listQuery = useQuery({
    queryKey: queryKeys.list(params),
    queryFn: () => api.list(params),
    placeholderData: (previous) => previous,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches = branchesQuery.data ?? [];

  const removal = useMutation({
    mutationFn: (id: number) => api.remove(id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: queryKeys.all });
      notifySuccess('تم الحذف بنجاح.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
  };
  const beginEdit = (record: FinancialAdjustment) => {
    setCreating(false);
    setEditing(record);
  };

  const items = listQuery.data?.items ?? [];
  const total = listQuery.data?.meta.total;
  const amountTotal = listQuery.data?.meta.summary?.amountTotal;

  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === undefined ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    {
      kind: 'month', key: 'month', label: 'شهر الراتب', allLabel: 'كل الشهور',
      value: monthFilter, onChange: (value) => list.set({ month: value }),
    },
  ];
  const tags = [
    ...filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) }),
    ...employeeTags(values.emp, () => list.set({ emp: '' })),
  ];
  const clearAll = () => list.set({ q: '', emp: '', branch: '', month: '' });

  const menu = (record: FinancialAdjustment): RowMenuItem[] => [
    { label: 'تعديل', icon: Pencil, onSelect: () => beginEdit(record) },
    { label: 'حذف', icon: Trash2, tone: 'danger', separated: true, onSelect: () => { removal.reset(); setDeleting(record); } },
  ];
  const amountCell = (record: FinancialAdjustment) => (
    <>
      <span className="tabular">{formatMoney(record.amount)}</span>
      {/* The days are why the figure is what it is, so a priced
          record says so instead of leaving the number unexplained. */}
      {record.days === null || record.days === undefined ? null : (
        <span className="ms-2 text-xs font-normal text-muted">({dayCountLabel(record.days)})</span>
      )}
    </>
  );

  return (
    <section className="space-y-6">
      <PageHeader
        title={labels.title}
        description={labels.description}
        actions={(
          <Button
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            {labels.addLabel}
          </Button>
        )}
      />

      {creating ? (
        <Modal title={labels.formTitleCreate} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <AdjustmentCreateForm
            api={api}
            queryKeys={queryKeys}
            reasonLabel={reasonLabel}
            reasonMaxLength={reasonMaxLength}
            onDone={closeForm}
          />
        </Modal>
      ) : editing ? (
        <Modal title={`${labels.formTitleEdit} — ${editing.employeeName}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <AdjustmentEditForm
            key={editing.id}
            api={api}
            queryKeys={queryKeys}
            record={editing}
            reasonLabel={reasonLabel}
            reasonMaxLength={reasonMaxLength}
            onDone={closeForm}
          />
        </Modal>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title={`حذف ${labels.totalNoun}`}
          description={(
            <>
              <span>سيُحذف هذا السجل لـ {deleting.employeeName} عن شهر <span className="tabular">{deleting.payrollMonth}</span> نهائيًا.</span>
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
          search={(
            <EmployeeSearch
              label={`بحث في ${labels.title}`} className="basis-64"
              value={values.q} onChange={(q) => list.set({ q })}
              employeeId={values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', month: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun={labels.totalNoun}
        />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {amountTotal !== undefined && total ? (
        <TotalsStrip items={[
          { label: 'عدد السجلات', value: total },
          { label: 'إجمالي المبلغ', value: formatMoney(amountTotal) },
        ]} />
      ) : null}

      <Card className="overflow-hidden">
        {listQuery.isPending ? (
          <TableSkeleton columns={reasonLabel ? 7 : 6} label={labels.loadingText} />
        ) : listQuery.isError ? (
          <EmptyState
            title={labels.loadErrorTitle}
            description={serverErrorMessage(listQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void listQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد سجلات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={labels.icon} title={labels.emptyTitle} description={labels.emptyDescription} />
          )
        ) : (
          <div aria-busy={listQuery.isFetching} className={listQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH sortKey="month" sort={sort} onSort={onSort}>شهر الراتب</TH>
                <TH numeric sortKey="amount" sort={sort} onSort={onSort}>المبلغ</TH>
                {reasonLabel ? <TH>السبب</TH> : null}
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((record) => (
                  <TR
                    key={record.id}
                    {...(record.editable ? { className: 'cursor-pointer', onClick: () => beginEdit(record) } : {})}
                  >
                    <TD className="tabular text-muted">{record.employeeCode}</TD>
                    <TD className="font-medium">{record.employeeName}</TD>
                    <TD className="text-muted">{record.branchName}</TD>
                    <TD className="tabular">{record.payrollMonth}</TD>
                    <TD numeric className="font-semibold">{amountCell(record)}</TD>
                    {reasonLabel ? <TD className="max-w-80 whitespace-normal text-muted">{record.reason ?? '—'}</TD> : null}
                    <TD className="text-end" onClick={(event) => event.stopPropagation()}>
                      {record.editable
                        ? <RowMenu items={menu(record)} label={`إجراءات ${record.employeeName}`} />
                        : <LockBadge record={record} />}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((record) => (
                <RowCard
                  key={record.id}
                  {...(record.editable ? { onSelect: () => beginEdit(record) } : {})}
                  title={<><span className="tabular text-muted">{record.employeeCode}</span> · {record.employeeName}</>}
                  {...(record.editable ? {} : { badge: <LockBadge record={record} /> })}
                  meta={(
                    <>
                      <p className="text-xs text-muted">{record.branchName} · <span className="tabular">{record.payrollMonth}</span></p>
                      {reasonLabel && record.reason ? <p className="text-xs text-muted">{record.reason}</p> : null}
                    </>
                  )}
                  aside={<p className="text-sm font-semibold">{amountCell(record)}</p>}
                  {...(record.editable ? { actions: <RowMenu items={menu(record)} label={`إجراءات ${record.employeeName}`} /> } : {})}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={listQuery.data?.meta.totalPages ?? 0}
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
