'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CircleDot, Pencil, Plus, Power, PowerOff, Trash2, Users, Wallet } from 'lucide-react';
import { useState } from 'react';

import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  ConfirmDialog,
  DataTable,
  EmptyState,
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
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { notifyError, notifySuccess } from '@/lib/notify';
import { fetchAllPages } from '@/lib/api/fetch-all';

import { DeactivationDialog, type EmployeeDeparture } from './deactivation-dialog';
import { EmployeeSearch, employeeIdFrom, employeeTags } from './employee-search';
import { EmployeeSettlementPanel } from './employee-settlement-panel';
import { listBranches } from '../../branches/api/branches-api';
import { branchQueryKeys } from '../../branches/query-keys';
import {
  activateEmployee,
  deactivateEmployee,
  deleteEmployee,
  listEmployees,
  previewEmployeeDeactivation,
  type AdvanceDecision,
  type Employee,
  type EmployeeDeactivationPreview,
  type EmployeeOrderBy,
  type NegativeBalanceDecision,
} from '../api/employees-api';
import { employeeQueryKeys } from '../query-keys';
import { CreateEmployeeForm } from './create-employee-form';
import { EditEmployeeForm } from './edit-employee-form';
import { serverErrorMessage, type BranchOption } from './employee-form-fields';

/** The list's address (D5): search, filters, sort and page. Empty sort = by code. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'emp' | 'branch' | 'status' | 'sort' | 'dir', string>> = {
  q: '', emp: '', branch: '', status: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly EmployeeOrderBy[] = ['code', 'name', 'branch', 'shift', 'salary'];
const STATUS_LABELS = { active: 'نشط', inactive: 'غير نشط' } as const;

/** `8 س 30 د`: the shift length at a glance. */
const formatShift = (minutes: number) => (
  minutes % 60 ? `${Math.floor(minutes / 60)} س ${minutes % 60} د` : `${minutes / 60} س`
);

function StatusBadge({ employee }: { employee: Employee }) {
  return employee.employmentStatus === 'active'
    ? <Badge variant="success">نشط</Badge>
    : <Badge variant="danger">غير نشط</Badge>;
}

export function EmployeesView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : undefined;
  const status: 'active' | 'inactive' | '' = values.status === 'active' || values.status === 'inactive' ? values.status : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [editing, setEditing] = useState<Employee | null>(null);
  const [creating, setCreating] = useState(false);
  const [settling, setSettling] = useState<Employee | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);

  const employeeId = employeeIdFrom(values.emp);
  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(employeeId === undefined ? {} : { employeeId }),
    ...(branchFilter === undefined ? {} : { branchId: branchFilter }),
    status: status || 'all',
    ...(sort ? { orderBy: sort.key as EmployeeOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  } as const;
  const employeesQuery = useQuery({
    queryKey: employeeQueryKeys.list(params),
    queryFn: () => listEmployees(params),
    placeholderData: (previous) => previous,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches: BranchOption[] = branchesQuery.data ?? [];
  const branchNameOf = (id: number) => branches.find((branch) => branch.id === id)?.name;

  const removal = useMutation({
    mutationFn: deleteEmployee,
    onSuccess: async () => {
      setConfirmDeleteId(null);
      await queryClient.invalidateQueries({ queryKey: employeeQueryKeys.all });
      notifySuccess('تم حذف الموظف.');
    },
    onError: (error: unknown) => notifyError(error),
  });
  // Deactivation is a guided decision, so the preview is loaded first and the dialog drives the
  // rest; reactivation has nothing to decide and applies straight away.
  const [deactivating, setDeactivating] = useState<
    { employee: Employee; preview: EmployeeDeactivationPreview } | null
  >(null);

  const reactivation = useMutation({
    mutationFn: (employee: Employee) => activateEmployee(employee.id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: employeeQueryKeys.all });
      notifySuccess('تمت إعادة تفعيل الموظف.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const startDeactivation = useMutation({
    mutationFn: async (employee: Employee) => ({
      employee,
      preview: await previewEmployeeDeactivation(employee.id),
    }),
    onSuccess: setDeactivating,
    onError: (error: unknown) => notifyError(error),
  });

  const deactivation = useMutation({
    mutationFn: ({ employee, preview, advanceDecision, negativeBalanceDecision, departure }: {
      employee: Employee;
      preview: EmployeeDeactivationPreview;
      advanceDecision: AdvanceDecision;
      negativeBalanceDecision: NegativeBalanceDecision | undefined;
      departure: EmployeeDeparture;
    }) => deactivateEmployee(employee.id, advanceDecision, negativeBalanceDecision, preview, departure),
    onSuccess: async () => {
      setDeactivating(null);
      await queryClient.invalidateQueries({ queryKey: employeeQueryKeys.all });
      notifySuccess('تم إيقاف الموظف.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const employmentStateError = reactivation.error
    ?? startDeactivation.error
    ?? deactivation.error;
  const employmentStatePending = reactivation.isPending
    || startDeactivation.isPending
    || deactivation.isPending;

  const closeForm = () => {
    setCreating(false);
    setEditing(null);
  };

  const items = employeesQuery.data?.items ?? [];
  const total = employeesQuery.data?.meta.total;
  const canCreate = !branchesQuery.isPending && !branchesQuery.isError && branches.length > 0;
  const beginEdit = (employee: Employee) => {
    setCreating(false);
    setConfirmDeleteId(null);
    setEditing(employee);
  };

  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === undefined ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
  ];
  const tags = [
    ...filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) }),
    ...employeeTags(values.emp, () => list.set({ emp: '' })),
  ];
  const clearAll = () => list.set({ q: '', emp: '', branch: '', status: '' });

  const menu = (employee: Employee): RowMenuItem[] => [
    { label: 'تعديل', icon: Pencil, onSelect: () => beginEdit(employee) },
    { label: 'التسوية', icon: Wallet, onSelect: () => setSettling(employee) },
    employee.employmentStatus === 'active'
      ? { label: 'تعطيل', icon: PowerOff, disabled: employmentStatePending, onSelect: () => startDeactivation.mutate(employee) }
      : { label: 'تفعيل', icon: Power, disabled: employmentStatePending, onSelect: () => reactivation.mutate(employee) },
    { label: 'حذف', icon: Trash2, tone: 'danger', separated: true, onSelect: () => setConfirmDeleteId(employee.id) },
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        title="الموظفون"
        description="بيانات الموظفين وفروعهم وورديّاتهم ورواتبهم الأساسية."
        actions={(
          <Button
            disabled={!canCreate}
            onClick={() => {
              setEditing(null);
              setCreating(true);
            }}
          >
            <Plus className="size-4" aria-hidden />
            إضافة موظف
          </Button>
        )}
      />

      {branchesQuery.isError ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-danger">
          <span>تعذر تحميل الفروع، ولا يمكن إضافة موظف بدونها.</span>
          <Button variant="secondary" size="sm" onClick={() => void branchesQuery.refetch()}>
            إعادة تحميل الفروع
          </Button>
        </div>
      ) : null}

      {creating ? (
        <Modal title="موظف جديد" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <CreateEmployeeForm branches={branches} onDone={closeForm} />
        </Modal>
      ) : editing ? (
        <Modal title={`تعديل الموظف — ${editing.fullName}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={closeForm}>
          <EditEmployeeForm
            key={editing.id}
            employee={editing}
            branches={branches}
            onDone={closeForm}
          />
        </Modal>
      ) : null}

      {removal.error || employmentStateError ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(removal.error ?? employmentStateError)}
        </p>
      ) : null}

      {confirmDeleteId !== null ? (
        <ConfirmDialog
          title="حذف الموظف"
          description="سيتم إخفاء الموظف مع الاحتفاظ بسجلاته. لا يمكن التراجع عن الحذف."
          confirmLabel="تأكيد الحذف"
          tone="danger"
          pending={removal.isPending}
          onConfirm={() => removal.mutate(confirmDeleteId)}
          onCancel={() => setConfirmDeleteId(null)}
        />
      ) : null}

      {deactivating ? (
        <DeactivationDialog
          key={deactivating.employee.id}
          employee={deactivating.employee}
          preview={deactivating.preview}
          pending={deactivation.isPending}
          onCancel={() => setDeactivating(null)}
          onConfirm={(advanceDecision, negativeBalanceDecision, departure) => deactivation.mutate({
            ...deactivating,
            advanceDecision,
            negativeBalanceDecision,
            departure,
          })}
        />
      ) : null}

      {settling ? (
        <EmployeeSettlementPanel employee={settling} onClose={() => setSettling(null)} />
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          search={(
            <EmployeeSearch
              label="بحث في الموظفين" placeholder="الاسم أو الهاتف أو الكود" className="basis-64"
              value={values.q} onChange={(q) => list.set({ q })}
              employeeId={values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', status: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="موظف"
        />
        <QuickViews views={[
          { key: 'inactive', label: 'غير نشط', active: status === 'inactive', onToggle: () => list.set({ status: status === 'inactive' ? '' : 'inactive' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {employeesQuery.isPending ? (
          <TableSkeleton columns={7} label="جارٍ تحميل الموظفين…" />
        ) : employeesQuery.isError ? (
          <EmptyState
            title="تعذر تحميل الموظفين"
            description={serverErrorMessage(employeesQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void employeesQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا يوجد موظفون مطابقون" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={Users} title="لا يوجد موظفون بعد" description="ابدأ بإضافة أول موظف للشركة." />
          )
        ) : (
          <div aria-busy={employeesQuery.isFetching} className={employeesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الاسم</TH>
                <TH>الهاتف</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH numeric sortKey="shift" sort={sort} onSort={onSort}>الوردية</TH>
                <TH numeric sortKey="salary" sort={sort} onSort={onSort}>الراتب الأساسي</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((employee) => (
                  <TR key={employee.id} className="cursor-pointer" onClick={() => beginEdit(employee)}>
                    <TD className="tabular text-muted">{employee.employeeCode}</TD>
                    <TD className="font-medium">{employee.fullName}</TD>
                    <TD className="tabular text-end" dir="ltr">{employee.personalPhone}</TD>
                    <TD className="text-muted">{branchNameOf(employee.branchId) ?? '—'}</TD>
                    <TD numeric className="text-muted">{formatShift(employee.shiftDurationMinutes)}</TD>
                    <TD numeric className="font-semibold">{employee.monthlyBaseSalary} ج.م</TD>
                    <TD><StatusBadge employee={employee} /></TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={menu(employee)} label={`إجراءات ${employee.fullName}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((employee) => (
                <RowCard
                  key={employee.id}
                  onSelect={() => beginEdit(employee)}
                  title={<><span className="tabular text-muted">{employee.employeeCode}</span> · {employee.fullName}</>}
                  badge={<StatusBadge employee={employee} />}
                  meta={(
                    <>
                      <p className="text-xs text-muted">{branchNameOf(employee.branchId) ?? '—'} · وردية {formatShift(employee.shiftDurationMinutes)}</p>
                      <p className="text-xs text-muted tabular" dir="ltr">{employee.personalPhone}</p>
                    </>
                  )}
                  aside={<p className="text-sm font-semibold tabular">{employee.monthlyBaseSalary} ج.م</p>}
                  actions={<RowMenu items={menu(employee)} label={`إجراءات ${employee.fullName}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={employeesQuery.data?.meta.totalPages ?? 0}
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
