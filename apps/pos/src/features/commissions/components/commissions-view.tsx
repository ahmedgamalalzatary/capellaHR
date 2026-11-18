'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, HandCoins, ListTree, Percent, Printer } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import type { CommissionSummary } from '@capella/contracts';
import {
  Badge,
  Button,
  Card,
  CardContent,
  type ColumnSort,
  DataTable,
  EmptyState,
  FilterTags,
  filterTags,
  Input,
  Label,
  LIST_PAGE_SIZE,
  ListEmpty,
  ListToolbar,
  Modal,
  MonthPicker,
  PageHeader,
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  SearchInput,
  SectionHeading,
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
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { useSession } from '@/features/auth';
import { listBookingEmployeeOptions } from '@/features/bookings';
import { PrintSheet, type PrintableReport } from '@/features/erp-reports';
import { ApiError } from '@/lib/api/client';
import { invalidateErpCaches } from '@/lib/erp-cache';
import { notifyError, notifySuccess } from '@/lib/notify';

import { createCommissionPayout, downloadCommissionExcel, getCommissionDetail, listCommissions, type CommissionOrderBy } from '../api/commissions-api';
import { commissionQueryKeys } from '../query-keys';

const currentCairoMonth = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}`;
};
const money = (amount: string) => `${amount} ج.م`;
const defaultMonth = currentCairoMonth();
/** The list's address (D5). Empty sort is the default: by employee code; empty employee is everyone. */
const LIST_DEFAULTS: Readonly<Record<'month' | 'q' | 'employee' | 'available' | 'sort' | 'dir', string>> = {
  month: defaultMonth, q: '', employee: '', available: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly CommissionOrderBy[] = ['code', 'name', 'earned', 'net', 'paid', 'available'];
const cairoDateTime = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', dateStyle: 'medium', timeStyle: 'short',
}).format(new Date(value));
const isPositiveMoney = (value: string) => /^\d{1,10}\.\d{2}$/.test(value) && /[1-9]/.test(value);

function CommissionTrace({ summary, branchId, month, onClose, onPaid }: {
  summary: CommissionSummary;
  branchId?: number;
  month: string;
  onClose: () => void;
  onPaid?: (() => void) | undefined;
}) {
  const query = useQuery({
    queryKey: commissionQueryKeys.detail(summary.employeeId, month, branchId),
    queryFn: () => getCommissionDetail(summary.employeeId, month, branchId),
  });
  return (
    <Card className="overflow-hidden shadow-card">
      <CardContent className="p-4 sm:p-5">
        <SectionHeading
          title={`تفاصيل عمولة ${summary.employeeName}`}
          description="كل قيد مرتبط ببند فاتورة، وأي عكس مرتبط بعملية الاسترداد الأصلية."
          actions={<Button variant="ghost" size="sm" onClick={onClose}>إغلاق التفاصيل</Button>}
        />
        <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
          <span className="text-muted">الصافي: <span className="tabular font-medium text-foreground">{money(summary.netAmount)}</span></span>
          <span className="text-muted">مدفوع: <span className="tabular font-medium text-foreground">{money(summary.paidAmount)}</span></span>
          <span className="text-muted">المتاح: <span className="tabular font-semibold text-foreground">{money(summary.availableAmount)}</span></span>
          {onPaid ? <Button size="sm" onClick={onPaid}>صرف عمولة</Button> : null}
        </div>
      </CardContent>
      {query.isPending ? <LoadingState label="جارٍ تحميل التفاصيل…" className="py-8" />
        : query.isError ? <EmptyState title="تعذر تحميل تفاصيل العمولة" action={<Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>} />
          : !query.data.entries.length ? <EmptyState title="لا توجد قيود تفصيلية" />
            : (
              <DataTable className="scroll-thin max-h-[65dvh] overflow-y-auto border-t border-line/70">
                <THead>
                  <TH>النوع</TH>
                  <TH>الفاتورة</TH>
                  <TH>الخدمة</TH>
                  <TH numeric>الأساس</TH>
                  <TH numeric>النسبة</TH>
                  <TH numeric>العمولة</TH>
                  <TH>مرجع العكس</TH>
                </THead>
                <tbody>
                  {query.data.entries.map((entry) => (
                    <TR key={entry.id}>
                      <TD>
                        <Badge variant={entry.type === 'earned' ? 'success' : 'warning'}>
                          {entry.type === 'earned' ? 'عمولة مكتسبة' : 'عكس عمولة'}
                        </Badge>
                        <time className="mt-1 block text-xs text-muted" dateTime={entry.occurredAt}>
                          {cairoDateTime(entry.occurredAt)}
                        </time>
                      </TD>
                      <TD><span className="tabular">{entry.invoiceNumber}</span></TD>
                      <TD>
                        {entry.serviceName}
                        <span className="mt-1 block text-xs text-muted">بند #{entry.lineNumber}</span>
                      </TD>
                      <TD numeric>{money(entry.baseAmount)}</TD>
                      <TD numeric>{entry.commissionRate}%</TD>
                      <TD numeric>{money(entry.amount)}</TD>
                      <TD className="tabular text-muted">
                        {entry.reversalId === null ? '—' : `#${entry.reversalId}`}
                      </TD>
                    </TR>
                  ))}
                </tbody>
                {query.data.payouts.length ? (
                  <tfoot>
                    {query.data.payouts.map((payout) => (
                      <TR key={payout.id}>
                        <TD>
                          <Badge variant="neutral">صرف عمولة</Badge>
                          <time className="mt-1 block text-xs text-muted" dateTime={payout.createdAt}>
                            {cairoDateTime(payout.createdAt)}
                          </time>
                        </TD>
                        <TD colSpan={4} className="text-muted">{payout.reason ?? '—'}</TD>
                        <TD numeric className="font-semibold">{money(payout.amount)}</TD>
                        <TD className="tabular text-muted">مصروف #{payout.expenseId}</TD>
                      </TR>
                    ))}
                  </tfoot>
                ) : null}
              </DataTable>
            )}
    </Card>
  );
}

export function CommissionsView() {
  const client = useQueryClient();
  const actor = useSession().data?.actor;
  const isAdmin = actor?.type === 'admin';
  const { branchId: selectedBranchId, branchName } = usePageBranch();
  const branchId = isAdmin ? selectedBranchId : undefined;
  const scopeReady = isAdmin ? branchId !== undefined : actor?.type === 'cashier';
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const month = /^\d{4}-\d{2}$/.test(values.month) ? values.month : defaultMonth;
  const hasAvailable = values.available === 'yes';
  const employeeId = /^\d+$/.test(values.employee) ? Number(values.employee) : undefined;
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [selected, setSelected] = useState<CommissionSummary | null>(null);
  const [payoutOpen, setPayoutOpen] = useState(false);
  const [payoutFromDetails, setPayoutFromDetails] = useState(false);
  const [payoutAmount, setPayoutAmount] = useState('');
  const [payoutReason, setPayoutReason] = useState('');
  // Employees belong to one branch, so a pick cannot survive a branch switch.
  const [scopeBranchId, setScopeBranchId] = useState(branchId);
  if (scopeBranchId !== branchId) {
    setScopeBranchId(branchId);
    setSelected(null);
    setPayoutOpen(false);
  }
  // A page number or an employee from the previous branch's list means nothing in the next one.
  const pageBranch = useRef(branchId);
  useEffect(() => {
    if (pageBranch.current === branchId) return;
    pageBranch.current = branchId;
    if (values.employee) list.set({ employee: '' });
    else if (page > 1) list.setPage(1);
  }, [branchId, page, list, values.employee]);
  const employees = useQuery({
    queryKey: ['commission-employee-options', branchId],
    queryFn: () => listBookingEmployeeOptions(branchId),
    enabled: scopeReady,
    staleTime: 5 * 60_000,
  });
  const employeeName = employeeId === undefined ? undefined
    : employees.data?.find((employee) => employee.id === employeeId)?.name ?? `#${employeeId}`;
  const listParams = {
    ...(branchId === undefined ? {} : { branchId }),
    month,
    ...(employeeId === undefined ? {} : { employeeId }),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(hasAvailable ? { hasAvailable: true } : {}),
    ...(sort ? { orderBy: sort.key as CommissionOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const commissions = useQuery({
    queryKey: commissionQueryKeys.list(listParams),
    queryFn: () => listCommissions(listParams),
    enabled: scopeReady,
    placeholderData: (previous) => previous,
  });
  const [sheet, setSheet] = useState<PrintableReport>();
  const exportExcel = useMutation({
    mutationFn: downloadCommissionExcel,
    onSuccess: (blob, input) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `commissions-${input.month}.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notifySuccess('تم تنزيل ملف Excel.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر تصدير Excel.'),
  });
  const finishPrinting = useCallback(() => setSheet(undefined), []);
  const print = useMutation({
    mutationFn: async (employeeId: number): Promise<PrintableReport> => {
      const detail = await getCommissionDetail(employeeId, month, branchId);
      return {
        title: `تفاصيل عمولة ${detail.summary.employeeName} — #${detail.summary.employeeCode}`,
        subtitle: [month, branchName].filter(Boolean).join(' — '),
        columns: [
          { key: 'type', label: 'النوع' },
          { key: 'date', label: 'التاريخ' },
          { key: 'invoice', label: 'الفاتورة' },
          { key: 'service', label: 'الخدمة / السبب' },
          { key: 'base', label: 'الأساس' },
          { key: 'rate', label: 'النسبة' },
          { key: 'amount', label: 'العمولة / المصروف' },
          { key: 'reference', label: 'المرجع' },
        ],
        rows: [
          ...detail.entries.map((entry) => ({
            id: `entry:${entry.id}`,
            type: entry.type === 'earned' ? 'عمولة مكتسبة' : 'عكس عمولة',
            date: cairoDateTime(entry.occurredAt),
            invoice: entry.invoiceNumber,
            service: `${entry.serviceName} — بند #${entry.lineNumber}`,
            base: money(entry.baseAmount), rate: `${entry.commissionRate}%`, amount: money(entry.amount),
            reference: entry.reversalId === null ? null : `#${entry.reversalId}`,
          })),
          ...detail.payouts.map((payment) => ({
            id: `payout:${payment.id}`, type: 'صرف عمولة', date: cairoDateTime(payment.createdAt),
            invoice: null, service: payment.reason, base: null, rate: null,
            amount: money(payment.amount), reference: `مصروف #${payment.expenseId}`,
          })),
        ],
        summary: [
          { label: 'مكتسبة', value: money(detail.summary.earnedAmount) },
          { label: 'معكوسة', value: money(detail.summary.reversedAmount) },
          { label: 'الصافي', value: money(detail.summary.netAmount) },
          { label: 'مدفوع (كل الفروع)', value: money(detail.summary.paidAmount) },
          { label: 'المتاح (كل الفروع)', value: money(detail.summary.availableAmount) },
        ],
      };
    },
    onSuccess: setSheet,
    onError: (error: unknown) => notifyError(error, 'تعذر تجهيز الطباعة.'),
  });
  const openPayout = (summary: CommissionSummary, fromDetails = false) => {
    setSelected(summary);
    setPayoutFromDetails(fromDetails);
    setPayoutAmount(summary.availableAmount);
    setPayoutReason('');
    payout.reset();
    setPayoutOpen(true);
  };
  const closePayout = () => {
    if (payout.isPending) return;
    setPayoutOpen(false);
    if (!payoutFromDetails) setSelected(null);
    setPayoutFromDetails(false);
    setPayoutAmount('');
    setPayoutReason('');
    payout.reset();
  };
  const payout = useMutation({
    mutationFn: () => createCommissionPayout(selected!.employeeId, month, {
      amount: payoutAmount.trim(),
      ...(branchId === undefined ? {} : { branchId }),
      ...(payoutReason.trim() ? { reason: payoutReason.trim() } : {}),
    }),
    onSuccess: async (data) => {
      setPayoutOpen(false);
      setPayoutAmount('');
      setPayoutReason('');
      setSelected(payoutFromDetails ? data.summary : null);
      setPayoutFromDetails(false);
      notifySuccess('تم صرف العمولة وتسجيل مصروف الصرف.');
      await invalidateErpCaches(client, 'commission');
    },
    onError: (error: unknown) => notifyError(error),
  });
  const amountError = payoutAmount && !isPositiveMoney(payoutAmount.trim())
    ? 'أدخل مبلغًا موجبًا بصيغة 0.00'
    : undefined;
  const canPayout = Boolean(selected)
    && isPositiveMoney(payoutAmount.trim())
    && scopeReady
    && !payout.isPending;
  const summaryError = payout.error instanceof ApiError ? payout.error.message : undefined;

  const items = commissions.data?.items ?? [];
  const total = commissions.data?.meta.total;
  const summary = commissions.data?.meta.summary;
  const searchActive = Boolean(values.q.trim()) || hasAvailable || employeeId !== undefined;
  const clearAll = () => list.set({ q: '', employee: '', available: '' });
  const menu = (item: CommissionSummary): RowMenuItem[] => [
    { label: 'التفاصيل', icon: ListTree, onSelect: () => setSelected(item) },
    { label: 'صرف عمولة', icon: HandCoins, disabled: item.availableAmount === '0.00', onSelect: () => openPayout(item) },
    { label: 'طباعة', icon: Printer, separated: true, disabled: print.isPending || Boolean(sheet), onSelect: () => print.mutate(item.employeeId) },
    {
      label: exportExcel.isPending && exportExcel.variables.employeeId === item.employeeId ? 'جارٍ تجهيز Excel…' : 'تنزيل Excel',
      icon: Download,
      disabled: exportExcel.isPending,
      onSelect: () => exportExcel.mutate({ month, employeeId: item.employeeId, ...(branchId === undefined ? {} : { branchId }) }),
    },
  ];

  return (
    <section className="space-y-5">
      <PageHeader
        title="العمولات"
        description="مراجعة إجماليات الموظفين، تتبّع القيود، وصرف جزء من العمولة خلال الشهر."
      />

      {!scopeReady ? (
        <Card>{isAdmin ? <BranchRequired what="العمولات" /> : <LoadingState label="جارٍ تحميل العمولات…" className="py-16" />}</Card>
      ) : (
        <div className="space-y-4">
          <div className="space-y-3">
            <ListToolbar
              search={<SearchInput shortcut label="بحث في العمولات" placeholder="اسم الموظف أو كوده" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
              filter={(
                // Compact controls beside the search box, which keeps the width.
                <div className="flex flex-wrap items-center gap-2">
                  <Select
                    aria-label="الموظف"
                    className="w-auto min-w-40 shrink-0"
                    value={employeeId === undefined ? '' : String(employeeId)}
                    disabled={!employees.isSuccess}
                    onChange={(event) => { list.set({ employee: event.target.value }); setSelected(null); setPayoutOpen(false); }}
                  >
                    <option value="">{employees.isError ? 'تعذر تحميل الموظفين' : employees.isSuccess ? 'كل الموظفين' : 'جارٍ التحميل…'}</option>
                    {(employees.data ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.name}</option>)}
                  </Select>
                  <MonthPicker
                    id="commissions-month"
                    filterLabel="شهر العمولة"
                    className="shrink-0"
                    value={month}
                    onChange={(next) => { list.set({ month: next || defaultMonth }); setSelected(null); setPayoutOpen(false); }}
                  />
                </div>
              )}
              count={total}
              noun="موظف"
            />
            <QuickViews views={[
              { key: 'available', label: 'متاح للصرف', active: hasAvailable, onToggle: () => list.set({ available: hasAvailable ? '' : 'yes' }) },
            ]} />
            <FilterTags
              tags={[
                ...filterTags([], { value: values.q, onClear: () => list.set({ q: '' }) }),
                ...(employeeName === undefined ? [] : [{ key: 'employee', label: `الموظف: ${employeeName}`, onRemove: () => list.set({ employee: '' }) }]),
                ...(hasAvailable ? [{ key: 'available', label: 'متاح للصرف', onRemove: () => list.set({ available: '' }) }] : []),
              ]}
              onClearAll={clearAll}
            />
          </div>
          {isAdmin && summary ? (
            <TotalsStrip items={[
              { label: 'مكتسبة', value: money(summary.earned) },
              { label: 'الصافي', value: money(summary.net) },
              { label: 'مدفوع', value: money(summary.paid) },
              { label: 'المتاح للصرف', value: money(summary.available), tone: 'success' },
            ]} />
          ) : null}
          {commissions.isError ? <LoadError message="تعذر تحميل العمولات." onRetry={() => void commissions.refetch()} /> : null}
          <Card className="overflow-hidden">
            {commissions.isPending ? (
              <TableSkeleton columns={8} label="جارٍ تحميل العمولات…" />
            ) : items.length === 0 ? (
              commissions.isError ? null : searchActive ? (
                <ListEmpty variant="filtered" title="لا يوجد موظف مطابق" onClear={clearAll} />
              ) : (
                <ListEmpty variant="empty" icon={Percent} title="لا توجد عمولات لهذا الشهر" description="كل خدمة تُباع بعمولة تظهر لصاحبها هنا." />
              )
            ) : (
              <div aria-busy={commissions.isFetching} className={commissions.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                <DataTable className="hidden lg:block">
                  <THead>
                    <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                    <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                    <TH numeric sortKey="earned" sort={sort} onSort={onSort}>مكتسبة</TH>
                    <TH numeric>معكوسة</TH>
                    <TH numeric sortKey="net" sort={sort} onSort={onSort}>الصافي</TH>
                    <TH numeric sortKey="paid" sort={sort} onSort={onSort}>مدفوع (كل الفروع)</TH>
                    <TH numeric sortKey="available" sort={sort} onSort={onSort}>المتاح (كل الفروع)</TH>
                    <TH numeric>البنود / العكس</TH>
                    <TH><span className="sr-only">إجراءات</span></TH>
                  </THead>
                  <tbody>
                    {items.map((item) => (
                      <TR key={item.employeeId} className="cursor-pointer" onClick={() => setSelected(item)}>
                        <TD className="tabular text-muted">#{item.employeeCode}</TD>
                        <TD className="font-medium">{item.employeeName}</TD>
                        <TD numeric>{money(item.earnedAmount)}</TD>
                        <TD numeric className="text-muted">{money(item.reversedAmount)}</TD>
                        <TD numeric className="font-semibold">{money(item.netAmount)}</TD>
                        <TD numeric className="text-muted">{money(item.paidAmount)}</TD>
                        <TD numeric className={item.availableAmount === '0.00' ? 'text-muted' : 'font-semibold text-success'}>{money(item.availableAmount)}</TD>
                        <TD numeric className="text-muted">{item.serviceUnitCount ?? item.invoiceLineCount} / {item.reversalCount}</TD>
                        <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                          <RowMenu items={menu(item)} label={`إجراءات عمولة ${item.employeeName}`} />
                        </TD>
                      </TR>
                    ))}
                  </tbody>
                </DataTable>
                <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
                  {items.map((item) => (
                    <RowCard
                      key={item.employeeId}
                      onSelect={() => setSelected(item)}
                      title={<>{item.employeeName} <span className="tabular text-muted">#{item.employeeCode}</span></>}
                      meta={<p className="text-xs text-muted tabular">الصافي {money(item.netAmount)} · مدفوع {money(item.paidAmount)}</p>}
                      aside={<p className="text-sm font-semibold tabular text-success">{money(item.availableAmount)}</p>}
                      actions={<RowMenu items={menu(item)} label={`إجراءات عمولة ${item.employeeName}`} />}
                    />
                  ))}
                </ul>
                <SmartPagination
                  page={page}
                  totalPages={commissions.data?.meta.totalPages ?? 0}
                  onPage={(next) => { list.setPage(next); setSelected(null); }}
                  {...(total === undefined ? {} : {
                    summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
                  })}
                />
              </div>
            )}
          </Card>
        </div>
      )}

      {selected && scopeReady && !payoutOpen ? (
        <Modal
          title={`تفاصيل عمولة ${selected.employeeName}`}
          className="max-w-[calc(100vw-2rem)] sm:max-w-6xl"
          onClose={() => setSelected(null)}
        >
          <CommissionTrace
            summary={selected}
            {...(branchId === undefined ? {} : { branchId })}
            month={month}
            onClose={() => setSelected(null)}
            onPaid={selected.availableAmount !== '0.00' ? () => openPayout(selected, true) : undefined}
          />
        </Modal>
      ) : null}

      {payoutOpen && selected ? (
        <Modal
          title={`صرف عمولة ${selected.employeeName}`}
          className="max-w-md"
          onClose={closePayout}
        >
          <p className="text-sm text-muted">
            المتاح للصرف هذا الشهر من كل الفروع: <span className="tabular font-semibold text-foreground">{money(selected.availableAmount)}</span>
            . سيتم تسجيل مصروف «صرف عمولة» في الدرج.
          </p>
          <div className="mt-4 space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="payout-amount">المبلغ</Label>
              <Input
                id="payout-amount"
                inputMode="decimal"
                value={payoutAmount}
                onChange={(event) => setPayoutAmount(event.target.value)}
                aria-invalid={amountError ? true : undefined}
              />
              {amountError ? <FieldError>{amountError}</FieldError> : null}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="payout-reason">السبب (اختياري)</Label>
              <Input
                id="payout-reason"
                value={payoutReason}
                maxLength={200}
                onChange={(event) => setPayoutReason(event.target.value)}
              />
            </div>
            {summaryError ? <FieldError>{summaryError}</FieldError> : null}
            <div className="flex justify-end gap-2">
              <Button variant="ghost" disabled={payout.isPending} onClick={closePayout}>إلغاء</Button>
              <Button disabled={!canPayout} onClick={() => payout.mutate()}>
                {payout.isPending ? 'جارٍ الصرف…' : 'تأكيد الصرف'}
              </Button>
            </div>
          </div>
        </Modal>
      ) : null}
      {sheet ? <PrintSheet report={sheet} onPrinted={finishPrinting} /> : null}
    </section>
  );
}
