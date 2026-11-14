'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, FilePenLine, Plus, Wallet } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import {
  Badge,
  Button,
  cairoToday,
  Card,
  type ColumnSort,
  DataTable,
  datePresets,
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
import { DraftNotice } from '@/components/feedback/draft-notice';
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { SuccessState } from '@/components/feedback/success-state';
import { useSession } from '@/features/auth';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { useFormDraft } from '@/lib/form-draft';

import { correctExpense, createExpense, listExpenses, type Expense, type ExpenseOrderBy } from '../api/expenses-api';
import { expenseQueryKeys } from '../query-keys';

const errorText = (error: unknown) => error instanceof ApiError ? error.message : 'تعذر تنفيذ العملية. حاول مرة أخرى.';
const todayInCairo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date());
const recordingTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', timeStyle: 'short' });
const expenseNameLabel = (name: string) => name === 'advance' ? 'سلفة' : name;
const kindLabel = (expense: Expense) => expense.kind === 'reversal' ? 'قيد عكسي' : expense.status === 'corrected' ? 'تم تصحيحه' : expense.supersedesId ? 'بديل تصحيح' : 'مصروف';
const formatDay = (day: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(`${day}T00:00:00Z`));
/** The list's address (D5). Empty sort is the default: newest expense date first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'from' | 'to' | 'status' | 'sort' | 'dir', string>> = { q: '', from: '', to: '', status: '', sort: '', dir: '' };
const ORDER_KEYS: readonly ExpenseOrderBy[] = ['expenseDate', 'createdAt', 'name', 'amount', 'actor'];
const kindTone = (expense: Expense) => expense.kind === 'reversal'
  ? 'warning' as const
  : expense.status === 'corrected'
    ? 'neutral' as const
    : 'success' as const;

export function ExpensesView() {
  const client = useQueryClient();
  /**
   * A cashier records, reads and corrects the spending of their own branch: the server pins
   * every request to the branch of their account, so there is no branch to choose.
   */
  const actor = useSession().data?.actor;
  const isAdmin = actor?.type === 'admin';
  const { branchId } = usePageBranch();
  const [name, setName] = useState('');
  const [amount, setAmount] = useState(''); const [expenseDate, setExpenseDate] = useState(todayInCairo()); const [description, setDescription] = useState('');
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const status: '' | 'active' | 'corrected' = values.status === 'active' || values.status === 'corrected' ? values.status : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [correcting, setCorrecting] = useState<Expense | null>(null); const [reason, setReason] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [successMessage, setSuccessMessage] = useState<string>();
  /** An admin works one chosen branch at a time; a cashier waits only for the session to resolve. */
  const scopeReady = isAdmin ? branchId !== undefined : Boolean(actor);
  const branchScope = branchId === undefined ? {} : { branchId };
  const params = {
    ...branchScope,
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(values.from ? { fromDate: values.from } : {}),
    ...(values.to ? { toDate: values.to } : {}),
    ...(status ? { status } : {}),
    ...(sort ? { orderBy: sort.key as ExpenseOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const expenses = useQuery({ queryKey: expenseQueryKeys.list(params), queryFn: () => listExpenses(params), enabled: scopeReady, placeholderData: (previous) => previous });
  const refresh = () => invalidateErpCaches(client, 'expense');
  const create = useMutation({ mutationFn: () => createExpense({ ...branchScope, name: name.trim(), amount, expenseDate, description }), onSuccess: async () => { setName(''); setAmount(''); setDescription(''); setCreateOpen(false); setSuccessMessage('تم تسجيل المصروف.'); notifySuccess('تم تسجيل المصروف.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const correction = useMutation({ mutationFn: () => correctExpense(correcting!.id, { ...branchScope, name: name.trim(), amount, expenseDate, description, reason }), onSuccess: async () => { setCorrecting(null); setReason(''); setName(''); setAmount(''); setDescription(''); setSuccessMessage('تم تصحيح المصروف.'); notifySuccess('تم تصحيح المصروف.'); await refresh(); }, onError: (error: unknown) => notifyError(error) });
  const clearDraft = () => { setCorrecting(null); setCreateOpen(false); setName(''); setAmount(''); setExpenseDate(todayInCairo()); setDescription(''); setReason(''); create.reset(); correction.reset(); };
  // A draft and a search belong to the branch they were made in.
  const [scopeBranchId, setScopeBranchId] = useState(branchId);
  if (scopeBranchId !== branchId) {
    setScopeBranchId(branchId);
    setCorrecting(null); setCreateOpen(false); setName(''); setAmount(''); setExpenseDate(todayInCairo()); setDescription(''); setReason('');
  }
  // A page number from the previous branch's list means nothing in the next one.
  const pageBranch = useRef(branchId);
  useEffect(() => {
    if (pageBranch.current === branchId) return;
    pageBranch.current = branchId;
    if (page > 1) list.setPage(1);
  }, [branchId, page, list]);
  const beginCorrection = (expense: Expense) => { create.reset(); correction.reset(); setCreateOpen(false); setCorrecting(expense); setName(expenseNameLabel(expense.name)); setAmount(expense.amount); setExpenseDate(expense.expenseDate); setDescription(expense.description); setReason(''); };
  const openCreate = () => { create.reset(); correction.reset(); setCorrecting(null); setReason(''); setCreateOpen(true); };
  /** Only a new expense is remembered; a correction is started from a stored row. */
  const draft = useFormDraft(
    correcting === null ? `expense:${branchId ?? 'own'}` : null,
    { name, amount, expenseDate, description },
    // Only typed wording or money counts as work; clearing them on save is what
    // retires the stored copy.
    name !== '' || amount !== '' || description !== '',
  );
  useEffect(() => {
    if (!successMessage) return;
    const timer = window.setTimeout(() => setSuccessMessage(undefined), 4000);
    return () => window.clearTimeout(timer);
  }, [successMessage]);
  const canSubmit = scopeReady && name.trim() && amount && expenseDate;
  const commandPending = create.isPending || correction.isPending;
  const amountLabel = correcting ? 'المبلغ الصحيح' : 'المبلغ';

  return (
    <section className="space-y-6">
      <PageHeader
        title="المصروفات"
        description="سجل مصروفات الفروع وتصحيحها دون تغيير أو حذف التاريخ الأصلي."
        actions={<Button disabled={!scopeReady} onClick={openCreate}><Plus className="size-4" aria-hidden />مصروف جديد</Button>}
      />
      {successMessage ? <SuccessState message={successMessage} /> : null}

      {!scopeReady ? (
        <Card>
          {isAdmin
            ? <BranchRequired what="المصروفات" />
            : <LoadingState label="جارٍ التحقق من الجلسة…" className="py-16" />}
        </Card>
      ) : (
        <>
          {createOpen ? (
            <Modal title="تسجيل مصروف جديد" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!create.isPending) setCreateOpen(false); }}>
              <p className="text-sm text-muted">الاسم والمبلغ والتاريخ مطلوبة لكل مصروف؛ الوصف اختياري.</p>
              {draft.pending ? (
                <DraftNotice
                  onRestore={() => {
                    const stored = draft.restore();
                    if (!stored) return;
                    setName(stored.name);
                    setAmount(stored.amount);
                    setExpenseDate(stored.expenseDate);
                    setDescription(stored.description);
                  }}
                  onDiscard={draft.discard}
                />
              ) : null}
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="expense-name">اسم المصروف</Label>
                  <Input id="expense-name" aria-label="اسم المصروف" disabled={commandPending} value={name} onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-amount">المبلغ</Label>
                  <Input id="expense-amount" aria-label="المبلغ" inputMode="decimal" className="text-start" disabled={commandPending} value={amount} onChange={(event) => setAmount(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-date">تاريخ المصروف</Label>
                  <Input id="expense-date" aria-label="تاريخ المصروف" type="date" disabled={commandPending} value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-description">الوصف</Label>
                  <Input id="expense-description" aria-label="الوصف" disabled={commandPending} value={description} onChange={(event) => setDescription(event.target.value)} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                <Button disabled={!canSubmit || create.isPending} onClick={() => create.mutate()}>تسجيل المصروف</Button>
                <Button variant="ghost" disabled={create.isPending} onClick={clearDraft}>إلغاء</Button>
              </div>

              {create.isError ? (
                <FieldError>{errorText(create.error)}</FieldError>
              ) : null}
            </Modal>
          ) : null}

          {correcting ? (
            <Modal title={`تصحيح مصروف #${correcting.id}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!correction.isPending) clearDraft(); }}>
              <p className="text-sm text-muted">يُسجَّل التصحيح كقيد جديد؛ القيد الأصلي يبقى في السجل.</p>
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <div className="space-y-1.5">
                  <Label htmlFor="expense-name">اسم المصروف</Label>
                  <Input id="expense-name" aria-label="اسم المصروف" disabled={commandPending} value={name} onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-amount">{amountLabel}</Label>
                  <Input id="expense-amount" aria-label={amountLabel} inputMode="decimal" className="text-start" disabled={commandPending} value={amount} onChange={(event) => setAmount(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-date">تاريخ المصروف</Label>
                  <Input id="expense-date" aria-label="تاريخ المصروف" type="date" disabled={commandPending} value={expenseDate} onChange={(event) => setExpenseDate(event.target.value)} />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="expense-description">الوصف</Label>
                  <Input id="expense-description" aria-label="الوصف" disabled={commandPending} value={description} onChange={(event) => setDescription(event.target.value)} />
                </div>
                <div className="space-y-1.5 sm:col-span-2 xl:col-span-4">
                  <Label htmlFor="expense-reason">سبب التصحيح</Label>
                  <Input id="expense-reason" aria-label="سبب التصحيح" disabled={commandPending} value={reason} onChange={(event) => setReason(event.target.value)} />
                </div>
              </div>

              <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                <Button disabled={!canSubmit || !reason.trim() || correction.isPending} onClick={() => correction.mutate()}>تأكيد التصحيح</Button>
                <Button variant="ghost" disabled={correction.isPending} onClick={clearDraft}>إلغاء</Button>
              </div>

              {correction.isError ? (
                <FieldError>{errorText(correction.error)}</FieldError>
              ) : null}
            </Modal>
          ) : null}

          {(() => {
            const filters: FilterDef[] = [
              {
                kind: 'date-range', key: 'date', label: 'تاريخ المصروف', allLabel: 'كل التواريخ',
                from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
              },
              {
                kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
                options: [{ value: 'active', label: 'نشط' }, { value: 'corrected', label: 'تم تصحيحه' }],
                value: status, onChange: (value) => list.set({ status: value }),
              },
            ];
            const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
            const clearAll = () => list.set({ q: '', from: '', to: '', status: '' });
            const presets = datePresets(cairoToday());
            const view = (key: 'today' | 'month') => {
              const preset = presets.find((entry) => entry.key === key)!;
              const active = values.from === preset.from && values.to === preset.to;
              return { key, label: preset.label, active, onToggle: () => list.set(active ? { from: '', to: '' } : { from: preset.from, to: preset.to }) };
            };
            const items = expenses.data?.items ?? [];
            const total = expenses.data?.meta.total;
            const summary = expenses.data?.meta.summary;
            const menu = (expense: Expense): RowMenuItem[] => expense.kind === 'expense' && expense.status === 'active'
              ? [{ label: 'تصحيح', icon: FilePenLine, disabled: commandPending, onSelect: () => beginCorrection(expense) }]
              : [];
            const amount = (expense: Expense) => (
              <span className={expense.kind === 'reversal' ? 'text-danger' : undefined}>{expense.kind === 'reversal' ? '-' : ''}{expense.amount} ج.م</span>
            );
            const reference = (expense: Expense) => expense.reversalOfId ? `يعكس #${expense.reversalOfId}` : expense.supersedesId ? `بديل #${expense.supersedesId}` : null;
            return (
              <div className="space-y-4">
                <div className="space-y-3">
                  <ListToolbar
                    search={<SearchInput shortcut label="بحث في المصروفات" placeholder="اسم المصروف أو وصفه" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
                    filter={<FilterMenu filters={filters} onReset={() => list.set({ from: '', to: '', status: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
                    count={total}
                    noun="قيد"
                  />
                  <QuickViews views={[
                    view('today'),
                    view('month'),
                    { key: 'corrected', label: 'المصححة', active: status === 'corrected', onToggle: () => list.set({ status: status === 'corrected' ? '' : 'corrected' }) },
                  ]} />
                  <FilterTags tags={tags} onClearAll={clearAll} />
                </div>
                {isAdmin && summary ? (
                  <TotalsStrip items={[
                    { label: 'عدد القيود', value: total ?? 0 },
                    { label: 'صافي المصروفات', value: `${summary.netTotal} ج.م`, tone: 'danger' },
                  ]} />
                ) : null}
                {expenses.isError ? <LoadError message="تعذر تحميل المصروفات." onRetry={() => void expenses.refetch()} /> : null}
                <Card className="overflow-hidden">
                  {expenses.isPending ? (
                    <TableSkeleton columns={6} label="جارٍ تحميل المصروفات…" />
                  ) : items.length === 0 ? (
                    expenses.isError ? null : tags.length ? (
                      <ListEmpty variant="filtered" title="لا توجد مصروفات مطابقة" onClear={clearAll} />
                    ) : (
                      <ListEmpty
                        variant="empty"
                        icon={Wallet}
                        title="لا توجد مصروفات بعد"
                        description="كل مصروف يُسجَّل من الدرج يظهر هنا، والتصحيح يبقي الأصل في السجل."
                        action={<Button size="sm" onClick={openCreate}><Plus className="size-4" aria-hidden />تسجيل أول مصروف</Button>}
                      />
                    )
                  ) : (
                    <div aria-busy={expenses.isFetching} className={expenses.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                      <DataTable className="hidden lg:block">
                        <THead>
                          <TH sortKey="expenseDate" sort={sort} onSort={onSort}>التاريخ</TH>
                          <TH sortKey="createdAt" sort={sort} onSort={onSort}>وقت التسجيل</TH>
                          <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">المصروف</TH>
                          <TH>الوصف</TH>
                          <TH numeric sortKey="amount" sort={sort} onSort={onSort}>المبلغ</TH>
                          <TH>الحالة</TH>
                          <TH sortKey="actor" sort={sort} onSort={onSort} firstDirection="asc">المنفذ</TH>
                          <TH><span className="sr-only">إجراءات</span></TH>
                        </THead>
                        <tbody>
                          {items.map((expense) => (
                            <TR key={expense.id}>
                              <TD className="tabular whitespace-nowrap">{formatDay(expense.expenseDate)}</TD>
                              <TD className="tabular whitespace-nowrap text-muted"><time dateTime={expense.createdAt}>{recordingTime.format(new Date(expense.createdAt))}</time></TD>
                              <TD className="font-medium">{expenseNameLabel(expense.name)}</TD>
                              <TD>
                                <span className="block max-w-72 truncate">{expense.description || '—'}</span>
                                {expense.correctionReason ? <span className="block text-xs text-muted">السبب: {expense.correctionReason}</span> : null}
                              </TD>
                              <TD numeric className="whitespace-nowrap font-semibold">{amount(expense)}</TD>
                              <TD>
                                <Badge variant={kindTone(expense)}>{kindLabel(expense)}</Badge>
                                {reference(expense) ? <span className="mt-1 block text-xs text-muted tabular">{reference(expense)}</span> : null}
                              </TD>
                              <TD className="text-muted">{expense.actingUsername}</TD>
                              <TD className="w-12 text-end">{menu(expense).length ? <RowMenu items={menu(expense)} label={`إجراءات المصروف ${expense.id}`} /> : null}</TD>
                            </TR>
                          ))}
                        </tbody>
                      </DataTable>
                      <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                        {items.map((expense) => (
                          <RowCard
                            key={expense.id}
                            title={expenseNameLabel(expense.name)}
                            badge={<Badge variant={kindTone(expense)}>{kindLabel(expense)}</Badge>}
                            meta={(
                              <>
                                <p className="text-xs text-muted tabular">{formatDay(expense.expenseDate)} · {recordingTime.format(new Date(expense.createdAt))} · {expense.actingUsername}</p>
                                {expense.description ? <p className="truncate text-xs text-muted">{expense.description}</p> : null}
                                {reference(expense) ? <p className="text-xs text-muted tabular">{reference(expense)}</p> : null}
                              </>
                            )}
                            aside={<p className="text-sm font-semibold tabular">{amount(expense)}</p>}
                            {...(menu(expense).length ? { actions: <RowMenu items={menu(expense)} label={`إجراءات المصروف ${expense.id}`} /> } : {})}
                          />
                        ))}
                      </ul>
                      <SmartPagination
                        page={page}
                        totalPages={expenses.data?.meta.totalPages ?? 0}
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
