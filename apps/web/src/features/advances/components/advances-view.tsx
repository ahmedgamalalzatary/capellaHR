'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, HandCoins, ListOrdered, Pencil, Plus, Trash2 } from 'lucide-react';
import { Fragment, useState } from 'react';
import { useForm } from 'react-hook-form';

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
import { LockBadge } from '../../financial-adjustments/components/lock-badge';
import { employeeQueryKeys } from '../../employees/query-keys';
import {
  createAdvance,
  deleteAdvance,
  listAdvances,
  updateAdvance,
  type Advance,
  type AdvanceOrderBy,
} from '../api/advances-api';
import type { AdjustmentLock } from '../../financial-adjustments/types';
import {
  advanceCreateFormSchema,
  advanceUpdateFormSchema,
  type AdvanceCreateFormValues,
  type AdvanceUpdateFormValues,
} from '../schemas/advance-form';
import { advanceQueryKeys } from '../query-keys';

const ADVANCE_COLUMN_COUNT = 8;

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  if (error instanceof ApiError) {
    return (
      error.fieldErrors.amount?.[0]
      ?? error.fieldErrors.reason?.[0]
      ?? error.fieldErrors.installmentCount?.[0]
      ?? error.fieldErrors.startMonth?.[0]
      ?? error.fieldErrors.employeeId?.[0]
      ?? error.message
    );
  }
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

type CreateFormInput = import('zod').input<typeof advanceCreateFormSchema>;
type UpdateFormInput = import('zod').input<typeof advanceUpdateFormSchema>;

function ScheduleFields({
  register,
  errors,
}: {
  register: ReturnType<typeof useForm<UpdateFormInput, unknown, AdvanceUpdateFormValues>>['register'];
  errors: Partial<Record<'amount' | 'installmentCount' | 'startMonth' | 'reason', { message?: string }>>;
}) {
  return (
    <>
      <Field label="المبلغ (ج.م)" htmlFor="advance-amount" required error={errors.amount?.message}>
        <Input
          id="advance-amount"
          inputMode="decimal"
          className="tabular"
          {...register('amount')}
        />
      </Field>
      <Field
        label="عدد الأقساط"
        htmlFor="advance-installments"
        required
        error={errors.installmentCount?.message}
      >
        <Select
          id="advance-installments"
          {...register('installmentCount')}
        >
          {Array.from({ length: 12 }, (_, index) => index + 1).map((count) => (
            <option key={count} value={count}>{count}</option>
          ))}
        </Select>
      </Field>
      <Field
        label="شهر البداية"
        htmlFor="advance-start-month"
        required
        error={errors.startMonth?.message}
      >
        <Input id="advance-start-month" type="month" {...register('startMonth')} />
      </Field>
      <Field label="سبب السلفة" htmlFor="advance-reason" required error={errors.reason?.message}>
        <Input id="advance-reason" maxLength={200} {...register('reason')} />
      </Field>
    </>
  );
}

function AdvanceCreateForm({ onDone }: { onDone: () => void }) {
  const queryClient = useQueryClient();
  const employeesQuery = useQuery({
    queryKey: employeeQueryKeys.options(),
    queryFn: () => fetchAllPages((page) => listEmployees({ page })),
  });
  const employees = employeesQuery.data ?? [];

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<CreateFormInput, unknown, AdvanceCreateFormValues>({
    resolver: zodResolver(advanceCreateFormSchema),
    defaultValues: { employeeId: '', amount: '', installmentCount: 1, startMonth: '', reason: '' },
  });

  const save = useMutation({
    mutationFn: (values: AdvanceCreateFormValues) => createAdvance(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: advanceQueryKeys.all });
      notifySuccess('تمت إضافة السلفة بنجاح.');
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
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="الموظف" htmlFor="advance-employee" required error={errors.employeeId?.message}>
          <div className="space-y-1">
            <Select
              id="advance-employee"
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
        <ScheduleFields register={register} errors={errors} />
      </div>
      <p className="text-sm text-muted">
        تُقسم السلفة بالتساوي على أقساط شهرية متتالية، ويوضع باقي التقريب في القسط الأخير.
        تعتبر السلفة مصروفة فور إنشائها وتُقفل بالكامل بمجرد اعتماد أي قسط منها.
      </p>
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

function AdvanceEditForm({ advance, onDone }: { advance: Advance; onDone: () => void }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<UpdateFormInput, unknown, AdvanceUpdateFormValues>({
    resolver: zodResolver(advanceUpdateFormSchema),
    defaultValues: {
      amount: advance.amount,
      installmentCount: advance.installmentCount,
      startMonth: advance.startMonth,
      reason: advance.reason,
    },
  });

  const save = useMutation({
    mutationFn: (values: AdvanceUpdateFormValues) => updateAdvance(advance.id, values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: advanceQueryKeys.all });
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
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <ScheduleFields register={register} errors={errors} />
      </div>
      <p className="text-sm text-muted">
        يعيد التعديل إنشاء جدول الأقساط بالكامل، ولا يمكن التعديل أو الحذف بعد اعتماد أي قسط.
      </p>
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

function InstallmentsList({ advance }: { advance: Advance }) {
  const formatters = useDisplayFormatters();
  const formatMoney = (amount: string) =>
    formatters ? formatters.formatMoney(amount) : `${amount} ج.م`;
  return (
    <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-4">
      {advance.installments.map((installment) => (
        <div key={installment.id} className="flex items-center justify-between gap-4">
          <dt className="text-muted">
            قسط <span className="tabular">{installment.ordinal}</span> —{' '}
            <span className="tabular">{installment.payrollMonth}</span>
          </dt>
          <dd className="tabular">{formatMoney(installment.amount)}</dd>
        </div>
      ))}
    </dl>
  );
}

function InstallmentsRow({ advance }: { advance: Advance }) {
  return (
    <tr className="border-b border-line/60 bg-ink/[0.02] last:border-b-0">
      <td colSpan={ADVANCE_COLUMN_COUNT} className="px-4 py-4">
        <InstallmentsList advance={advance} />
      </td>
    </tr>
  );
}

const installmentLabel = (count: number) => (
  count === 1 ? 'قسط واحد' : count === 2 ? 'قسطان' : `${count} أقساط`
);

/** The list's address (D5). Empty sort = by first installment month, newest first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'emp' | 'branch' | 'month' | 'sort' | 'dir', string>> = {
  q: '', emp: '', branch: '', month: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly AdvanceOrderBy[] = ['start', 'code', 'name', 'branch', 'amount', 'installments'];

export function AdvancesView() {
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
  const [editing, setEditing] = useState<Advance | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<Advance | null>(null);

  const employeeFilter = employeeIdFrom(values.emp);
  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(employeeFilter === undefined ? {} : { employeeId: employeeFilter }),
    ...(branchFilter === undefined ? {} : { branchId: branchFilter }),
    ...(monthFilter ? { payrollMonth: monthFilter } : {}),
    ...(sort ? { orderBy: sort.key as AdvanceOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const advancesQuery = useQuery({
    queryKey: advanceQueryKeys.list(params),
    queryFn: () => listAdvances(params),
    placeholderData: (previous) => previous,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches = branchesQuery.data ?? [];

  const removal = useMutation({
    mutationFn: (id: number) => deleteAdvance(id),
    onSuccess: async () => {
      setDeleting(null);
      await queryClient.invalidateQueries({ queryKey: advanceQueryKeys.all });
      notifySuccess('تم حذف السلفة بنجاح.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
  };
  const beginEdit = (advance: Advance) => {
    setCreating(false);
    setEditing(advance);
  };
  const toggle = (advance: Advance) => setExpandedId((current) => (current === advance.id ? null : advance.id));

  const items = advancesQuery.data?.items ?? [];
  const total = advancesQuery.data?.meta.total;
  const amountTotal = advancesQuery.data?.meta.summary?.amountTotal;

  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === undefined ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    {
      kind: 'month', key: 'month', label: 'قسط في شهر', allLabel: 'كل الشهور',
      value: monthFilter, onChange: (value) => list.set({ month: value }),
    },
  ];
  const tags = [
    ...filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) }),
    ...employeeTags(values.emp, () => list.set({ emp: '' })),
  ];
  const clearAll = () => list.set({ q: '', emp: '', branch: '', month: '' });

  const menu = (advance: Advance & AdjustmentLock): RowMenuItem[] => [
    { label: 'الأقساط', icon: ListOrdered, onSelect: () => toggle(advance) },
    ...(advance.editable ? [
      { label: 'تعديل', icon: Pencil, onSelect: () => beginEdit(advance) },
      { label: 'حذف', icon: Trash2, tone: 'danger' as const, separated: true, onSelect: () => { removal.reset(); setDeleting(advance); } },
    ] : []),
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        title="السلف"
        description="سلف الموظفين وأقساطها الشهرية التي تُخصم من الراتب."
        actions={(
          <Button
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            إضافة سلفة
          </Button>
        )}
      />

      {creating ? (
        <Modal title="سلفة جديدة" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <AdvanceCreateForm onDone={closeForm} />
        </Modal>
      ) : editing ? (
        <Modal title={`تعديل سلفة ${editing.employeeName}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <AdvanceEditForm key={editing.id} advance={editing} onDone={closeForm} />
        </Modal>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="حذف السلفة"
          description={(
            <>
              <span>ستُحذف سلفة {deleting.employeeName} بقيمة <span className="tabular">{formatMoney(deleting.amount)}</span> وكل أقساطها نهائيًا.</span>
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
              label="بحث في السلف" className="basis-64"
              value={values.q} onChange={(q) => list.set({ q })}
              employeeId={values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', month: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="سلفة"
        />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {amountTotal !== undefined && total ? (
        <TotalsStrip items={[
          { label: 'عدد السلف', value: total },
          { label: 'إجمالي السلف', value: formatMoney(amountTotal) },
        ]} />
      ) : null}

      <Card className="overflow-hidden">
        {advancesQuery.isPending ? (
          <TableSkeleton columns={ADVANCE_COLUMN_COUNT} label="جارٍ تحميل السلف…" />
        ) : advancesQuery.isError ? (
          <EmptyState
            title="تعذر تحميل السلف"
            description={serverErrorMessage(advancesQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void advancesQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد سلف مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={HandCoins} title="لا توجد سلف" description="يمكن إضافة سلفة للموظف وتقسيطها من شهر إلى اثني عشر شهرًا متتاليًا." />
          )
        ) : (
          <div aria-busy={advancesQuery.isFetching} className={advancesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH numeric sortKey="amount" sort={sort} onSort={onSort}>المبلغ</TH>
                <TH>السبب</TH>
                <TH sortKey="installments" sort={sort} onSort={onSort}>الأقساط</TH>
                <TH sortKey="start" sort={sort} onSort={onSort}>شهر البداية</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((advance) => (
                  <Fragment key={advance.id}>
                    <TR className="cursor-pointer" onClick={() => toggle(advance)} aria-expanded={expandedId === advance.id}>
                      <TD className="tabular text-muted">{advance.employeeCode}</TD>
                      <TD className="font-medium">{advance.employeeName}</TD>
                      <TD className="text-muted">{advance.branchName}</TD>
                      <TD numeric className="font-semibold">{formatMoney(advance.amount)}</TD>
                      <TD className="max-w-64 whitespace-normal text-muted">{advance.reason}</TD>
                      <TD>{installmentLabel(advance.installmentCount)}</TD>
                      <TD className="tabular">{advance.startMonth}</TD>
                      <TD className="text-end" onClick={(event) => event.stopPropagation()}>
                        <span className="inline-flex items-center gap-2">
                          {advance.editable ? null : <LockBadge record={advance} />}
                          <RowMenu items={menu(advance)} label={`إجراءات سلفة ${advance.employeeName}`} />
                        </span>
                      </TD>
                    </TR>
                    {expandedId === advance.id ? <InstallmentsRow advance={advance} /> : null}
                  </Fragment>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((advance) => (
                <Fragment key={advance.id}>
                  <RowCard
                    onSelect={() => toggle(advance)}
                    title={<><span className="tabular text-muted">{advance.employeeCode}</span> · {advance.employeeName}</>}
                    {...(advance.editable ? {} : { badge: <LockBadge record={advance} /> })}
                    meta={(
                      <>
                        <p className="text-xs text-muted">{advance.branchName} · {installmentLabel(advance.installmentCount)} من <span className="tabular">{advance.startMonth}</span></p>
                        {advance.reason ? <p className="text-xs text-muted">{advance.reason}</p> : null}
                      </>
                    )}
                    aside={<p className="text-sm font-semibold tabular">{formatMoney(advance.amount)}</p>}
                    actions={<RowMenu items={menu(advance)} label={`إجراءات سلفة ${advance.employeeName}`} />}
                  />
                  {expandedId === advance.id ? (
                    <li className="rounded-card border border-line bg-paper p-4"><InstallmentsList advance={advance} /></li>
                  ) : null}
                </Fragment>
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={advancesQuery.data?.meta.totalPages ?? 0}
              onPage={(next) => {
                setExpandedId(null);
                list.setPage(next);
              }}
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
