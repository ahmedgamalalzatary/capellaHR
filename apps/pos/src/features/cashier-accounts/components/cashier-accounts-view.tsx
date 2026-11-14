'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Ban, Building2, CircleCheck, CircleDot, KeyRound, PencilLine, Plus, Trash2, UserCog } from 'lucide-react';
import { useState } from 'react';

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

import { LoadError } from '@/components/feedback/notice';
import { useBranches } from '@/hooks/use-branches';
import { notifyError, notifySuccess } from '@/lib/notify';
import { ApiError } from '@/lib/api/client';

import {
  deleteCashierAccount,
  listCashierAccounts,
  setCashierAccountStatus,
  type CashierAccount,
  type CashierAccountOrderBy,
} from '../api/cashier-accounts-api';
import { cashierAccountQueryKeys } from '../query-keys';
import { CashierAccountDialog, branchAccountRoleLabels } from './cashier-account-dialog';

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

/**
 * The list's address (D5). Branch accounts belong to every branch at once, so the
 * branch is a filter here (all branches by default) rather than the top-bar pick.
 */
const LIST_DEFAULTS: Readonly<Record<'q' | 'branch' | 'role' | 'status' | 'sort' | 'dir', string>> = {
  q: '', branch: '', role: '', status: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly CashierAccountOrderBy[] = ['username', 'branch', 'role'];
const STATUS_LABELS: Record<string, string> = { active: 'نشط', inactive: 'معطل' };

export function CashierAccountsView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const [confirmDisable, setConfirmDisable] = useState<CashierAccount | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<CashierAccount | null>(null);
  const [editingAccount, setEditingAccount] = useState<CashierAccount | null>(null);
  const [creating, setCreating] = useState(false);
  const branches = useBranches();

  const role: 'cashier' | 'reception' | '' = values.role === 'cashier' || values.role === 'reception' ? values.role : '';
  const status = values.status in STATUS_LABELS ? values.status : '';
  const branchId = /^\d+$/.test(values.branch) ? Number(values.branch) : undefined;
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(branchId === undefined ? {} : { branchId }),
    ...(role ? { role } : {}),
    ...(status ? { active: status === 'active' } : {}),
    ...(sort ? { orderBy: sort.key as CashierAccountOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const accountsQuery = useQuery({
    queryKey: cashierAccountQueryKeys.list(params),
    queryFn: () => listCashierAccounts(params),
    placeholderData: (previous) => previous,
  });

  const items = accountsQuery.data?.items ?? [];
  const total = accountsQuery.data?.meta.total;

  const setStatus = useMutation({
    mutationFn: ({ accountId, active }: { accountId: number; active: boolean }) =>
      setCashierAccountStatus(accountId, active),
    onSuccess: async () => {
      setConfirmDisable(null);
      await queryClient.invalidateQueries({ queryKey: cashierAccountQueryKeys.all });
      notifySuccess('تم تحديث حالة الحساب.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const remove = useMutation({
    mutationFn: (accountId: number) => deleteCashierAccount(accountId),
    onSuccess: async () => {
      setConfirmDelete(null);
      // Emptying a later page would otherwise refetch it and read as "no accounts".
      if (items.length === 1 && page > 1) list.setPage(page - 1);
      await queryClient.invalidateQueries({ queryKey: cashierAccountQueryKeys.all });
      notifySuccess('تم حذف الحساب.');
    },
    onError: (error: unknown) => notifyError(error),
  });

  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: (branches.data ?? []).map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchId === undefined ? '' : String(branchId), onChange: (value) => list.set({ branch: value }),
      disabled: !branches.isSuccess, disabledHint: branches.isError ? 'تعذر التحميل' : 'جارٍ التحميل…',
    },
    {
      kind: 'select', key: 'role', label: 'نوع الحساب', icon: UserCog, allLabel: 'كل الأنواع',
      options: Object.entries(branchAccountRoleLabels).map(([value, label]) => ({ value, label })),
      value: role, onChange: (value) => list.set({ role: value }),
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
      value: status, onChange: (value) => list.set({ status: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', branch: '', role: '', status: '' });
  const menu = (account: CashierAccount): RowMenuItem[] => [
    { label: 'تعديل', icon: PencilLine, onSelect: () => setEditingAccount(account) },
    account.active
      ? { label: 'تعطيل', icon: Ban, separated: true, onSelect: () => setConfirmDisable(account) }
      : { label: 'تفعيل', icon: CircleCheck, separated: true, disabled: setStatus.isPending, onSelect: () => setStatus.mutate({ accountId: account.id, active: true }) },
    { label: 'حذف', icon: Trash2, tone: 'danger', onSelect: () => { remove.reset(); setConfirmDelete(account); } },
  ];
  const statusBadge = (account: CashierAccount) => (
    account.active ? <Badge variant="success">نشط</Badge> : <Badge variant="neutral">معطل</Badge>
  );

  return (
    <section className="space-y-5">
      <PageHeader
        title="حسابات كاشير الفروع"
        description="لكل فرع حساب كاشير، ويمكن إضافة حساب استقبال."
        actions={<Button onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />حساب جديد</Button>}
      />

      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في الحسابات" placeholder="اسم المستخدم" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', role: '', status: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="حساب"
        />
        <QuickViews views={[
          { key: 'reception', label: 'حسابات الاستقبال', active: role === 'reception', onToggle: () => list.set({ role: role === 'reception' ? '' : 'reception' }) },
          { key: 'inactive', label: 'المعطلة', active: status === 'inactive', onToggle: () => list.set({ status: status === 'inactive' ? '' : 'inactive' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {setStatus.error && !confirmDisable ? <LoadError message={serverErrorMessage(setStatus.error) ?? 'تعذر تحديث الحالة.'} onRetry={() => setStatus.reset()} /> : null}
      {accountsQuery.isError ? <LoadError message={serverErrorMessage(accountsQuery.error) ?? 'تعذر تحميل الحسابات.'} onRetry={() => void accountsQuery.refetch()} /> : null}

      <Card className="overflow-hidden">
        {accountsQuery.isPending ? (
          <TableSkeleton columns={4} label="جارٍ تحميل الحسابات…" />
        ) : items.length === 0 ? (
          accountsQuery.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا يوجد حساب مطابق" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={KeyRound}
              title="لا توجد حسابات فروع بعد"
              description="أضف حساب كاشير أو استقبال للفرع."
              action={<Button size="sm" onClick={() => setCreating(true)}><Plus className="size-4" aria-hidden />إضافة أول حساب</Button>}
            />
          )
        ) : (
          <div aria-busy={accountsQuery.isFetching} className={accountsQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="username" sort={sort} onSort={onSort} firstDirection="asc">اسم المستخدم</TH>
                <TH sortKey="role" sort={sort} onSort={onSort} firstDirection="asc">نوع الحساب</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((account) => (
                  <TR key={account.id} className="cursor-pointer" onClick={() => setEditingAccount(account)}>
                    <TD className="font-medium" dir="ltr"><span className="block text-end">{account.username}</span></TD>
                    <TD>{branchAccountRoleLabels[account.role]}</TD>
                    <TD className="text-muted">{account.branchName}</TD>
                    <TD>{statusBadge(account)}</TD>
                    <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                      <RowMenu items={menu(account)} label={`إجراءات ${account.username}`} />
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((account) => (
                <RowCard
                  key={account.id}
                  onSelect={() => setEditingAccount(account)}
                  title={<span dir="ltr">{account.username}</span>}
                  badge={statusBadge(account)}
                  meta={<p className="text-muted">{branchAccountRoleLabels[account.role]} · {account.branchName}</p>}
                  actions={<RowMenu items={menu(account)} label={`إجراءات ${account.username}`} />}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={accountsQuery.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>

      {creating || editingAccount ? (
        <CashierAccountDialog
          account={editingAccount}
          onClose={() => { setCreating(false); setEditingAccount(null); }}
        />
      ) : null}

      {confirmDelete ? (
        <ConfirmDialog
          title={confirmDelete.role === 'reception' ? 'حذف حساب الاستقبال' : 'حذف حساب الكاشير'}
          description={remove.isError
            ? serverErrorMessage(remove.error)
            : `سيتوقف دخول ${confirmDelete.username} نهائيًا وتُلغى جلساته، ويصبح اسم المستخدم متاحًا من جديد. تبقى الفواتير والورديات المسجلة باسمه كما هي.`}
          confirmLabel="تأكيد الحذف"
          tone="danger"
          pending={remove.isPending}
          onConfirm={() => remove.mutate(confirmDelete.id)}
          onCancel={() => { remove.reset(); setConfirmDelete(null); }}
        />
      ) : null}

      {confirmDisable ? (
        <ConfirmDialog
          title={confirmDisable.role === 'reception' ? 'تعطيل حساب الاستقبال' : 'تعطيل حساب الكاشير'}
          description={setStatus.isError
            ? serverErrorMessage(setStatus.error)
            : `سيُمنع ${confirmDisable.username} من تسجيل الدخول وتُلغى جلساته الحالية.`}
          confirmLabel="تأكيد التعطيل"
          tone="danger"
          pending={setStatus.isPending}
          onConfirm={() => setStatus.mutate({ accountId: confirmDisable.id, active: false })}
          onCancel={() => { setStatus.reset(); setConfirmDisable(null); }}
        />
      ) : null}
    </section>
  );
}
