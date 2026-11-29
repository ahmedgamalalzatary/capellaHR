'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, BadgeCheck, Building2, CalendarCheck, ChevronDown, CircleDot, Printer, UserCheck, Wallet } from 'lucide-react';
import Link from 'next/link';
import { Fragment, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

import {
  Badge,
  Button,
  buttonVariants,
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
  TotalsStrip,
  TR,
  useListState,
} from '@capella/ui';

import { fetchAllPages } from '@/lib/api/fetch-all';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';
import { formatDuration } from '@/lib/utils/format';
import { useDisplayFormatters } from '@/providers/runtime-config';

import { listBranches } from '../../branches/api/branches-api';
import { reconcileAttendanceDay } from '../../attendance/api/attendance-api';
import { invalidateAttendanceDependents } from '../../attendance/lib/invalidate-attendance';
import { branchQueryKeys } from '../../branches/query-keys';
import { EmployeeSearch, employeeIdFrom, employeeTags } from '../../employees/components/employee-search';
import {
  finalizeBranchPayroll,
  finalizePayroll,
  listPayrollMonths,
  type PayrollListItem,
  type PayrollOrderBy,
  type PayrollRecord,
  type PayrollStatusFilter,
  type BlockedPayrollRecord,
} from '../api/payroll-api';
import { payrollQueryKeys } from '../query-keys';
import { currentCairoMonth, serverErrorMessage } from './payroll-helpers';
import { PayrollFinalizationDialog, type FinalizationFailureContext } from './payroll-finalization-dialog';
import { payrollFinalizationFailure } from './payroll-finalization-errors';

/**
 * The line items, kept in one place so the expanded row and the printed sheet
 * can never quote different figures for the same payroll. `asTable` swaps the
 * loose layout for a ruled one, which is what the printed sheet wants.
 */
function PayrollBreakdownSheet({ record, asTable = false }: { record: PayrollRecord; asTable?: boolean }) {
  const formatters = useDisplayFormatters();
  const formatMoney = (amount: string) =>
    formatters ? formatters.formatMoney(amount) : `${amount} ج.م`;
  const entries: Array<[string, string]> = [
    ['الراتب الأساسي', formatMoney(record.baseSalary)],
    ['الراتب الأساسي بعد الاستحقاق', formatMoney(record.proratedBase)],
    ['ساعات الوقت الإضافي', formatDuration(record.overtimeMinutes)],
    ['قيمة الوقت الإضافي', formatMoney(record.overtimeAmount)],
    ['المكافآت', formatMoney(record.bonusAmount)],
    ['العمولات', formatMoney(record.commissionAmount)],
    ['عمولة مصروفة', formatMoney(record.commissionPaidAmount)],
    ['عمولة مرحلة للشهر التالي', formatMoney(record.commissionCarryAmount)],
    // The attendance deduction, split into its two causes; the total follows them.
    ['ساعات أيام الغياب', formatDuration(record.absenceMinutes)],
    ['قيمة أيام الغياب', formatMoney(record.absenceDeductionAmount)],
    ['ساعات العجز', formatDuration(record.workShortageMinutes)],
    ['قيمة ساعات العجز', formatMoney(record.workShortageDeductionAmount)],
    ['خصومات الحضور', formatMoney(record.attendanceDeductionAmount)],
    ['الخصومات اليدوية', formatMoney(record.manualDeductionAmount)],
    ['خصومات عمولات سابقة', formatMoney(record.commissionDeductionAmount)],
    ['أقساط السلف', formatMoney(record.advanceAmount)],
    ['الترحيل السالب السابق', formatMoney(record.priorNegativeCarry)],
    ['صافي الراتب', formatMoney(record.netSalary)],
    ['أيام العمل المستحقة', `${record.eligibleWorkdays} من ${record.fullMonthWorkdays}`],
    ['الدقائق المطلوبة', formatDuration(record.requiredMinutes)],
  ];
  const attendance = record.attendanceSummary;
  if (attendance) entries.push(
    ['ساعات الشهر المطلوبة', formatDuration(attendance.monthRequiredMinutes)],
    ['الساعات المطلوبة حتى تاريخ التقرير', formatDuration(attendance.requiredMinutesThroughDate)],
    ['ساعات الحضور الفعلية', formatDuration(attendance.workedMinutes)],
    ['عجز ساعات الحضور الفعلي', formatDuration(attendance.actualShortageMinutes)],
    ['زيادة ساعات الحضور الفعلية', formatDuration(attendance.actualOvertimeMinutes)],
    ['أيام الغياب بإذن', String(attendance.absenceDaysWithPermission)],
    ['أيام الغياب بدون إذن', String(attendance.absenceDaysWithoutPermission)],
    ['أيام الإجازة الأسبوعية', String(attendance.weeklyDayOffDays)],
    ['الحضور حتى تاريخ', attendance.asOfDate],
  );
  const attendanceNotes = (
    <div className="mt-3 space-y-1 text-xs text-muted">
      {attendance ? <p>الساعات بصيغة ساعة:دقيقة. ساعات الشهر حسب مدة العمل وأيام الإجازة المسجلة.</p>
        : <p>ملخص ساعات الحضور والإجازات غير متاح لهذا السجل.</p>}
      {attendance?.provisional ? <p>الحضور مؤقت ويشمل الجلسة المفتوحة حتى وقت إعداد التقرير؛ يتأكد بعد تسجيل الانصراف.</p> : null}
      {attendance?.reconstructed ? <p>أعيد تكوين ملخص الحضور من السجلات المتاحة؛ مبالغ الراتب المعتمد محفوظة كما هي.</p> : null}
    </div>
  );

  if (asTable) {
    return (
      <>
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr className="border-b-2 border-line">
              <th scope="col" className="px-2 py-2 text-start font-medium text-muted">البيان</th>
              <th scope="col" className="px-2 py-2 text-end font-medium text-muted">المبلغ</th>
            </tr>
          </thead>
          <tbody>
            {entries.map(([label, value]) => (
              <tr key={label} className="border-b border-line/60 last:border-b-0">
                <td className="px-2 py-1.5">{label}</td>
                <td className="tabular px-2 py-1.5 text-end">{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {attendanceNotes}
      </>
    );
  }

  return (
    <>
      <dl className="grid gap-x-8 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
        {entries.map(([label, value]) => (
          <div key={label} className="flex items-center justify-between gap-4">
            <dt className="text-muted">{label}</dt>
            <dd className="tabular">{value}</dd>
          </div>
        ))}
      </dl>
      {attendanceNotes}
    </>
  );
}

function PayrollBreakdownRow({ record }: { record: PayrollRecord }) {
  return (
    <tr className="border-b border-line/60 bg-ink/[0.02] last:border-b-0">
      <td colSpan={6} className="px-4 py-4">
        <PayrollBreakdownSheet record={record} />
      </td>
    </tr>
  );
}

type BlockedAttendanceProps = {
  record: BlockedPayrollRecord;
  pendingDate: string | null;
  onResolve: (attendanceDate: string, resolution: 'absence' | 'weekly_day_off') => void;
};

function BlockedAttendanceRows(props: BlockedAttendanceProps) {
  return (
    <tr className="border-b border-warning/20 bg-warning/[0.04] last:border-b-0">
      <td colSpan={6} className="px-4 py-4">
        <BlockedAttendanceBody {...props} />
      </td>
    </tr>
  );
}

function BlockedAttendanceBody({ record, pendingDate, onResolve }: BlockedAttendanceProps) {
  const blockerLabels: Record<string, string> = {
    OPEN_SESSION: 'توجد جلسة حضور مفتوحة ويجب تسجيل الانصراف.',
    DENIED_ATTEMPT: 'توجد محاولة حضور مرفوضة تحتاج إلى مراجعة.',
    PAYROLL_AMOUNT_OUT_OF_RANGE: 'قيمة الراتب المحسوبة خارج النطاق المسموح.',
    ATTENDANCE_RECONCILIATION_PENDING: 'توجد أيام حضور غير مكتملة.',
  };
  return (
    <>
        <div className="mb-3 flex items-start gap-2 text-sm text-ink">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
          <p>{record.missingAttendanceDates.length
            ? 'اختر ما حدث في كل يوم ناقص. لا يمكن حساب الراتب قبل استكمال هذه الأيام.'
            : 'راجع أسباب التعذر قبل اعتماد الراتب.'}</p>
        </div>
        {record.missingAttendanceDates.length === 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-paper px-3 py-3">
            <p className="text-sm text-muted">
              {record.blockers.map((blocker) => blockerLabels[blocker] ?? blocker).join('، ')}
            </p>
            {record.blockers.some((code) => ['OPEN_SESSION', 'DENIED_ATTEMPT', 'ATTENDANCE_RECONCILIATION_PENDING'].includes(code)) ? <Link href="/attendance" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
              <UserCheck className="size-4" aria-hidden />
              فتح الحضور والغياب
            </Link> : null}
          </div>
        ) : <ul className="grid gap-2">
          {record.missingAttendanceDates.map((attendanceDate) => (
            <li key={attendanceDate} className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-line bg-paper px-3 py-2.5">
              <time className="tabular font-medium" dateTime={attendanceDate}>{attendanceDate}</time>
              <div className="flex flex-wrap items-center gap-1.5">
                <Button size="sm" variant="secondary" disabled={pendingDate === attendanceDate} onClick={() => onResolve(attendanceDate, 'absence')}>
                  <AlertTriangle className="size-4" aria-hidden />
                  تسجيل غياب
                </Button>
                <Button size="sm" variant="secondary" disabled={pendingDate === attendanceDate} onClick={() => onResolve(attendanceDate, 'weekly_day_off')}>
                  <CalendarCheck className="size-4" aria-hidden />
                  إجازة أسبوعية
                </Button>
                <Link href="/attendance" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
                  <UserCheck className="size-4" aria-hidden />
                  تسجيل حضور فعلي
                </Link>
              </div>
            </li>
          ))}
        </ul>}
    </>
  );
}

/** The list's address (D5). The month defaults to the current Cairo month. */
const defaultMonth = currentCairoMonth();
const LIST_DEFAULTS: Readonly<Record<'month' | 'q' | 'emp' | 'branch' | 'status' | 'sort' | 'dir', string>> = {
  month: defaultMonth, q: '', emp: '', branch: '', status: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly PayrollOrderBy[] = ['code', 'name', 'branch', 'net'];
const STATUS_LABELS: Record<PayrollStatusFilter, string> = {
  open: 'غير معتمد', finalized: 'معتمد نهائيًا', blocked: 'يحتاج مراجعة',
};
const ATTENDANCE_BLOCKERS = ['OPEN_SESSION', 'DENIED_ATTEMPT', 'ATTENDANCE_RECONCILIATION_PENDING'];

function PayrollStatusBadge({ record }: { record: PayrollListItem }) {
  if (record.state === 'blocked') {
    return (
      <Badge variant="warning">
        {record.blockers.every((code) => ATTENDANCE_BLOCKERS.includes(code)) ? 'يحتاج مراجعة الحضور' : 'يتعذر اعتماد الراتب'}
      </Badge>
    );
  }
  return record.status === 'finalized'
    ? <Badge variant="success">معتمد نهائيًا</Badge>
    : <Badge variant="neutral">مفتوح</Badge>;
}

export function MonthlyPayrollSection() {
  const queryClient = useQueryClient();
  const formatters = useDisplayFormatters();
  const formatMoney = (amount: string) =>
    formatters ? formatters.formatMoney(amount) : `${amount} ج.م`;
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const month = /^\d{4}-\d{2}$/.test(values.month) ? values.month : defaultMonth;
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : null;
  const status = values.status in STATUS_LABELS ? values.status as PayrollStatusFilter : '';
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  /**
   * Row identity is the employee, not `record.id`: the API returns open
   * previews with `id: 0`, so keying on `id` expands (and finalizes) every
   * open row at once. The month is fixed per list, so employeeId is unique.
   */
  const [expandedEmployeeId, setExpandedEmployeeId] = useState<number | null>(null);
  /**
   * Which employee's sheet is armed for printing. It is set by that row's own
   * button rather than derived from the row list, so a page change between
   * clicking and printing can never swap the name on the sheet.
   */
  const [printEmployeeId, setPrintEmployeeId] = useState<number | null>(null);
  const [confirmFinalizeEmployeeId, setConfirmFinalizeEmployeeId] = useState<number | null>(null);
  const [confirmBranchFinalize, setConfirmBranchFinalize] = useState(false);
  const [finalizationFailure, setFinalizationFailure] = useState<FinalizationFailureContext | null>(null);
  const [showFinalizationFailure, setShowFinalizationFailure] = useState(false);
  const [pendingResolution, setPendingResolution] = useState<{
    employeeId: number;
    employeeName: string;
    attendanceDate: string;
    resolution: 'absence' | 'weekly_day_off';
  } | null>(null);

  // A new month, branch or page is a different list: nothing opened or armed on the old one carries over.
  const scope = `${month}|${branchFilter ?? ''}|${page}`;
  const [shownScope, setShownScope] = useState(scope);
  if (shownScope !== scope) {
    setShownScope(scope);
    setExpandedEmployeeId(null);
    setConfirmBranchFinalize(false);
    setFinalizationFailure(null);
    setShowFinalizationFailure(false);
  }

  const employeeFilter = employeeIdFrom(values.emp);
  const params = {
    month,
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(employeeFilter === undefined ? {} : { employeeId: employeeFilter }),
    ...(branchFilter !== null ? { branchId: branchFilter } : {}),
    ...(status ? { status } : {}),
    ...(sort ? { orderBy: sort.key as PayrollOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const payrollQuery = useQuery({
    queryKey: payrollQueryKeys.list(params),
    queryFn: () => listPayrollMonths(params),
    placeholderData: (previous) => previous,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches = branchesQuery.data ?? [];
  const selectedBranch = branches.find((branch) => branch.id === branchFilter);

  const invalidate = () => queryClient.invalidateQueries({ queryKey: payrollQueryKeys.all });
  const finalizeOne = useMutation({
    mutationFn: (record: PayrollRecord) =>
      finalizePayroll(record.employeeId, record.payrollMonth),
    onSettled: () => setConfirmFinalizeEmployeeId(null),
    onMutate: () => { setFinalizationFailure(null); setShowFinalizationFailure(false); },
    onSuccess: async () => { await invalidate(); notifySuccess('تم اعتماد الراتب.'); },
    onError: (error: unknown, record) => {
      const failure = payrollFinalizationFailure(error);
      setFinalizationFailure({ ...failure, title: `تعذر اعتماد راتب ${record.employeeName}`,
        subject: `${record.employeeName} · كود ${record.employeeCode}`, month: record.payrollMonth });
      setShowFinalizationFailure(true);
      notifyError(new Error(failure.summary));
    },
  });
  const finalizeBranch = useMutation({
    mutationFn: (target: { branchId: number; month: string; name: string }) => finalizeBranchPayroll(target.branchId, target.month),
    onMutate: () => { setFinalizationFailure(null); setShowFinalizationFailure(false); },
    onSettled: () => setConfirmBranchFinalize(false),
    onSuccess: async () => { await invalidate(); notifySuccess('تم اعتماد رواتب الفرع.'); },
    onError: (error: unknown, target) => {
      const failure = payrollFinalizationFailure(error);
      setFinalizationFailure({ ...failure, title: `تعذر اعتماد رواتب ${target.name}`, subject: target.name, month: target.month });
      setShowFinalizationFailure(true);
      notifyError(new Error(failure.summary));
    },
  });
  const reconcileDay = useMutation({
    mutationFn: (input: Parameters<typeof reconcileAttendanceDay>[0]) => reconcileAttendanceDay(input),
    onSuccess: async () => {
      await invalidateAttendanceDependents(queryClient);
      notifySuccess('تم استكمال يوم الحضور.');
    },
    onSettled: () => setPendingResolution(null),
    onError: (error: unknown) => notifyError(error, 'تعذر استكمال يوم الحضور.'),
  });

  const items = payrollQuery.data?.items ?? [];
  const total = payrollQuery.data?.meta.total;
  const netTotal = payrollQuery.data?.meta.summary?.netTotal;
  const finalizeTarget = items.find((record): record is PayrollRecord => (
    record.state !== 'blocked' && record.employeeId === confirmFinalizeEmployeeId
  )) ?? null;
  const printableRecord = items.find((record): record is PayrollRecord => (
    record.state !== 'blocked' && record.employeeId === printEmployeeId
  )) ?? null;

  /**
   * The sheet is printed from an effect rather than from the click handler:
   * `window.print()` snapshots the document as it stands, and a state set in the
   * same tick has not rendered the sheet yet, so printing straight from the
   * click would come out blank.
   *
   * The selection is cleared once the dialog has been handed off, so asking for the
   * same employee again is a real change and prints again, and so a later data change
   * cannot reopen the print dialog for someone the user never asked about.
   */
  useEffect(() => {
    if (printEmployeeId === null) return undefined;
    if (printableRecord === null) {
      queueMicrotask(() => setPrintEmployeeId((current) => (
        current === printEmployeeId ? null : current
      )));
      return undefined;
    }
    const handle = window.setTimeout(() => {
      window.print();
      setPrintEmployeeId(null);
    }, 0);
    return () => window.clearTimeout(handle);
  }, [printEmployeeId, printableRecord]);

  const showBlockers = (record: BlockedPayrollRecord) => {
    const failure = payrollFinalizationFailure(new ApiError(409, {
      code: 'PAYROLL_BLOCKED', message: 'تعذر اعتماد الراتب',
      details: { blockers: record.blockers, issues: record.issues },
    }));
    setFinalizationFailure({ ...failure, title: `تعذر اعتماد راتب ${record.employeeName}`,
      subject: `${record.employeeName} · كود ${record.employeeCode}`, month: record.payrollMonth });
    setShowFinalizationFailure(true);
  };
  const toggle = (record: PayrollListItem) => setExpandedEmployeeId((current) => (
    current === record.employeeId ? null : record.employeeId
  ));
  const menu = (record: PayrollListItem): RowMenuItem[] => record.state === 'blocked' ? [
    { label: 'مراجعة الأيام', icon: ChevronDown, onSelect: () => toggle(record) },
    { label: 'عرض أسباب التعذر', icon: AlertTriangle, onSelect: () => showBlockers(record) },
  ] : [
    { label: 'التفاصيل', icon: ChevronDown, onSelect: () => toggle(record) },
    { label: 'طباعة', icon: Printer, onSelect: () => setPrintEmployeeId(record.employeeId) },
    ...(record.status === 'open'
      ? [{ label: 'اعتماد', icon: BadgeCheck, separated: true, onSelect: () => setConfirmFinalizeEmployeeId(record.employeeId) }]
      : []),
  ];
  const resolveFor = (record: BlockedPayrollRecord) => (attendanceDate: string, resolution: 'absence' | 'weekly_day_off') => setPendingResolution({
    employeeId: record.employeeId,
    employeeName: record.employeeName,
    attendanceDate,
    resolution,
  });
  const pendingDate = reconcileDay.isPending ? reconcileDay.variables?.attendanceDate ?? null : null;

  const filters: FilterDef[] = [
    {
      kind: 'month', key: 'month', label: 'شهر الاستحقاق', allLabel: '', required: true,
      value: month, onChange: (value) => { if (value) list.set({ month: value }); },
    },
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === null ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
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

  return (
    <section className="space-y-6">
      <PageHeader
        title="الرواتب"
        description="اعتماد الراتب نهائي ولا يمكن التراجع عنه، ولا يتم إلا بعد نهاية الشهر وبترتيب الشهور من الأقدم إلى الأحدث."
        {...(branchFilter !== null ? {
          actions: (
            <Button variant="secondary" onClick={() => setConfirmBranchFinalize(true)}>
              <BadgeCheck className="size-4" aria-hidden />
              اعتماد رواتب {selectedBranch?.name ?? 'الفرع'}
            </Button>
          ),
        } : {})}
      />

      {branchFilter !== null && confirmBranchFinalize ? (
        <ConfirmDialog
          title="اعتماد رواتب الفرع"
          description={
            <>
              اعتماد نهائي لرواتب {selectedBranch?.name ?? 'الفرع المحدد'} لشهر{' '}
              <span className="tabular">{month}</span>؟
            </>
          }
          confirmLabel="تأكيد اعتماد الفرع"
          tone="danger"
          pending={finalizeBranch.isPending}
          onConfirm={() => finalizeBranch.mutate({ branchId: branchFilter, month, name: selectedBranch?.name ?? 'الفرع المحدد' })}
          onCancel={() => setConfirmBranchFinalize(false)}
        />
      ) : null}

      {finalizationFailure ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-control border border-danger/30 px-4 py-3">
          <div>
            <p className="text-sm font-medium">{finalizationFailure.subject} · <bdi className="tabular">{finalizationFailure.month}</bdi></p>
            <p role="alert" className="mt-1 text-sm text-danger">{finalizationFailure.summary}</p>
          </div>
          <Button variant="secondary" onClick={() => setShowFinalizationFailure(true)}>عرض أسباب التعذر</Button>
        </div>
      ) : null}

      {showFinalizationFailure && finalizationFailure ? (
        <PayrollFinalizationDialog failure={finalizationFailure} onClose={() => setShowFinalizationFailure(false)}
          onSelectMonth={(next, employeeCode) => {
            setConfirmFinalizeEmployeeId(null);
            setFinalizationFailure(null); setShowFinalizationFailure(false);
            list.set({ month: next, branch: '', status: '', q: employeeCode === undefined ? '' : String(employeeCode) });
          }} />
      ) : null}

      {finalizeTarget ? (
        <ConfirmDialog
          title={`اعتماد راتب ${finalizeTarget.employeeName}`}
          description={
            <>
              اعتماد نهائي لراتب {finalizeTarget.employeeName} لشهر{' '}
              <span className="tabular">{finalizeTarget.payrollMonth}</span>؟ لا يمكن التراجع عن
              الاعتماد.
            </>
          }
          confirmLabel="تأكيد الاعتماد"
          tone="danger"
          pending={finalizeOne.isPending}
          onConfirm={() => finalizeOne.mutate(finalizeTarget)}
          onCancel={() => setConfirmFinalizeEmployeeId(null)}
        />
      ) : null}

      {pendingResolution ? (
        <ConfirmDialog
          title={pendingResolution.resolution === 'absence' ? 'تسجيل غياب' : 'تسجيل إجازة أسبوعية'}
          description={
            <>تأكيد حالة {pendingResolution.employeeName} يوم <span className="tabular">{pendingResolution.attendanceDate}</span>؟ سيؤثر هذا الاختيار في حساب الراتب.</>
          }
          confirmLabel={pendingResolution.resolution === 'absence' ? 'تأكيد تسجيل الغياب' : 'تأكيد الإجازة الأسبوعية'}
          tone="danger"
          pending={reconcileDay.isPending}
          onConfirm={() => reconcileDay.mutate({
            employeeId: pendingResolution.employeeId,
            attendanceDate: pendingResolution.attendanceDate,
            resolution: pendingResolution.resolution,
          })}
          onCancel={() => setPendingResolution(null)}
        />
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          search={(
            <EmployeeSearch
              label="بحث في الرواتب" className="basis-64"
              value={values.q} onChange={(q) => list.set({ q })}
              employeeId={values.emp} onEmployee={(emp) => list.set({ emp, q: '' })}
            />
          )}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ branch: '', status: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="راتب"
        />
        <QuickViews views={[
          { key: 'open', label: 'غير معتمد', active: status === 'open', onToggle: () => list.set({ status: status === 'open' ? '' : 'open' }) },
          { key: 'blocked', label: 'يحتاج مراجعة', active: status === 'blocked', onToggle: () => list.set({ status: status === 'blocked' ? '' : 'blocked' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {netTotal !== undefined && total ? (
        <TotalsStrip items={[
          { label: 'عدد الرواتب', value: total },
          { label: 'صافي الرواتب', value: formatMoney(netTotal) },
        ]} />
      ) : null}

      <Card className="overflow-hidden">
        {payrollQuery.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل الرواتب…" />
        ) : payrollQuery.isError ? (
          <EmptyState
            title="تعذر تحميل الرواتب"
            description={serverErrorMessage(payrollQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void payrollQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد رواتب مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={Wallet} title="لا توجد رواتب لهذا الشهر" description="لا توجد رواتب مستحقة لهذا الشهر." />
          )
        ) : (
          <div aria-busy={payrollQuery.isFetching} className={payrollQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="code" sort={sort} onSort={onSort} firstDirection="asc">الكود</TH>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">الموظف</TH>
                <TH sortKey="branch" sort={sort} onSort={onSort} firstDirection="asc">الفرع</TH>
                <TH numeric sortKey="net" sort={sort} onSort={onSort}>صافي الراتب</TH>
                <TH>الحالة</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((record) => (
                  <Fragment key={record.employeeId}>
                    <TR className="cursor-pointer" onClick={() => toggle(record)} aria-expanded={expandedEmployeeId === record.employeeId}>
                      <TD className="tabular text-muted">{record.employeeCode}</TD>
                      <TD className="font-medium">{record.employeeName}</TD>
                      <TD className="text-muted">{record.branchName}</TD>
                      <TD numeric className="font-semibold">{record.state === 'blocked' ? '—' : formatMoney(record.netSalary)}</TD>
                      <TD><PayrollStatusBadge record={record} /></TD>
                      <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                        <RowMenu items={menu(record)} label={`إجراءات راتب ${record.employeeName}`} />
                      </TD>
                    </TR>
                    {expandedEmployeeId === record.employeeId ? (
                      record.state === 'blocked'
                        ? <BlockedAttendanceRows record={record} pendingDate={pendingDate} onResolve={resolveFor(record)} />
                        : <PayrollBreakdownRow record={record} />
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((record) => (
                <Fragment key={record.employeeId}>
                  <RowCard
                    onSelect={() => toggle(record)}
                    title={<><span className="tabular text-muted">{record.employeeCode}</span> · {record.employeeName}</>}
                    badge={<PayrollStatusBadge record={record} />}
                    meta={<p className="text-xs text-muted">{record.branchName}</p>}
                    aside={<p className="text-sm font-semibold tabular">{record.state === 'blocked' ? '—' : formatMoney(record.netSalary)}</p>}
                    actions={<RowMenu items={menu(record)} label={`إجراءات راتب ${record.employeeName}`} />}
                  />
                  {expandedEmployeeId === record.employeeId ? (
                    <li className="rounded-card border border-line bg-paper p-4">
                      {record.state === 'blocked'
                        ? <BlockedAttendanceBody record={record} pendingDate={pendingDate} onResolve={resolveFor(record)} />
                        : <PayrollBreakdownSheet record={record} />}
                    </li>
                  ) : null}
                </Fragment>
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={payrollQuery.data?.meta.totalPages ?? 0}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}</span>,
              })}
            />
          </div>
        )}
      </Card>

      {/*
        Mounted on <body> beside the app, so printing can remove the app outright;
        merely hiding it keeps its height and the sheet spills onto blank pages.
      */}
      {printableRecord ? createPortal(
        <section className="print-statement space-y-2">
          <h3 className="text-sm font-medium">
            كشف راتب {printableRecord.employeeName} — {printableRecord.branchName}
          </h3>
          <p className="text-sm text-muted">
            شهر الاستحقاق <span className="tabular">{printableRecord.payrollMonth}</span>
          </p>
          <PayrollBreakdownSheet record={printableRecord} asTable />
          {/* Blank ruled lines signed by hand on the paper copy; the sheet only exists while printing. */}
          <div className="grid grid-cols-3 gap-8 pt-16 text-sm">
            {['توقيع الموظف', 'توقيع المحاسب', 'توقيع المدير'].map((label) => (
              <div key={label} data-signature className="space-y-2 text-center">
                <div data-signature-line className="h-10 border-b border-ink" />
                <p>{label}</p>
              </div>
            ))}
          </div>
        </section>,
        document.body,
      ) : null}
    </section>
  );
}
