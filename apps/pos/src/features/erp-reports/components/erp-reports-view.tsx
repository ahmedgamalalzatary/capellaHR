'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CalendarClock, Download, FileText, Printer, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';

import {
  erpTabReportTypes,
  type CreateReportExportInput,
  type ReportCell,
  type ReportFilters,
  type ReportType,
} from '@capella/contracts';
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
  PageHeader,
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

import { Pagination } from '@/components/data/pagination';
import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, LoadError } from '@/components/feedback/notice';
import { useBranches } from '@/hooks/use-branches';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  createErpReportExport,
  deleteErpReportExportFile,
  downloadErpReportExport,
  downloadErpReportExcel,
  listErpReportExports,
  retryErpReportExport,
  viewErpReport,
  type ErpReportExport,
} from '../api/erp-reports-api';
import { erpReportQueryKeys } from '../query-keys';
import { PrintSheet, type PrintableReport } from './print-sheet';

type ErpTabReportType = (typeof erpTabReportTypes)[number];

const isErpTabReportType = (value: string | null): value is ErpTabReportType => (
  value !== null && (erpTabReportTypes as readonly string[]).includes(value)
);

const tabLabels: Record<ErpTabReportType, string> = {
  'erp-sales': 'تقرير المبيعات',
  'erp-payment-methods': 'تقرير طرق الدفع',
  'erp-services': 'تقرير الخدمات',
  'erp-products': 'تقرير المنتجات',
  'erp-employees': 'تقرير الموظفين',
  'erp-commissions': 'تقرير العمولات',
  'erp-discounts': 'تقرير الخصومات',
  'erp-refunds': 'تقرير المرتجعات',
  'erp-voids': 'تقرير الإلغاءات',
  'erp-expenses': 'تقرير المصروفات',
  'erp-purchases': 'تقرير المشتريات',
  'erp-transfers': 'تقرير التحويلات بين الفروع',
  'erp-expiry-data': 'بيانات الصلاحية',
  'erp-stock': 'تقرير المخزون',
  'erp-profit': 'تقرير الأرباح',
  'erp-profit-loss': 'تقرير الأرباح والخسائر',
  'erp-client-history': 'تقرير سجل العملاء',
  'erp-receivables': 'الدفعات الجزئية',
  'erp-service-queue': 'تقرير أرقام أدوار الخدمات',
  'erp-service-completions': 'تقارير إنهاء الخدمات',
  'erp-consumable-usage': 'استخدام المستهلكات',
  'erp-consumable-ledger': 'سجل مخزون المستهلكات',
  'erp-service-exceptions': 'الخدمات المتأخرة',
  'erp-bookings': 'تقرير الحجوزات',
};

/** One line under the picker saying what the report counts. */
const reportNotes: Record<ErpTabReportType, string> = {
  'erp-sales': 'كل فاتورة بيع في الفترة بقيمتها قبل الخصم وبعده، مع العميل والموظف.',
  'erp-payment-methods': 'كل مبلغ دُفع أو رُدّ في الفترة، مقسّماً حسب طريقة الدفع.',
  'erp-services': 'الخدمات المباعة والمرتجعة وإيرادها بعد الخصم، مع صف مجمّع لكل خدمة.',
  'erp-products': 'المنتجات المباعة والمرتجعة وإيرادها بعد الخصم، مع صف مجمّع لكل منتج.',
  'erp-employees': 'لكل موظف: عدد الفواتير والخدمات والمنتجات وصافي ما باعه.',
  'erp-commissions': 'عمولات كل موظف المكتسبة، وما عُكس منها بالمرتجعات، وصافي المستحق.',
  'erp-discounts': 'الخصومات الممنوحة على الفواتير، بنسبة أو بقيمة ثابتة.',
  'erp-refunds': 'الأصناف المرتجعة: من أي فاتورة وبأي مبلغ ولماذا ومن نفّذ.',
  'erp-voids': 'الفواتير الملغاة بالكامل ومبالغها وسبب الإلغاء.',
  'erp-expenses': 'مصروفات الفرع في الفترة، وتظهر التصحيحات بالسالب.',
  'erp-purchases': 'فواتير الشراء من الموردين، ويظهر إلغاء الشراء بالسالب.',
  'erp-transfers': 'المنتجات المحوّلة بين الفروع بكمياتها وتكلفتها.',
  'erp-expiry-data': 'دفعات المنتجات وتواريخ صلاحيتها والكمية المتبقية في كل دفعة.',
  'erp-stock': 'الكمية المتاحة الآن من كل منتج وقيمتها بآخر سعر شراء.',
  'erp-profit': 'ربح كل منتج مباع: الإيراد بعد الخصم ناقص تكلفة الشراء.',
  'erp-profit-loss': 'لكل فرع: ما باعه بسعر البيع بعد الخصم والمرتجعات، ناقص مشتريات الموردين والمصروفات، فيظهر الربح أو الخسارة.',
  'erp-client-history': 'كل ما اشتراه أو استرده كل عميل في الفترة.',
  'erp-receivables': 'فواتير لم تُدفع بالكامل والمبلغ الباقي على العميل.',
  'erp-service-queue': 'أرقام الأدوار الصادرة لكل خدمة وحالة كل دور.',
  'erp-service-completions': 'الخدمات المنتهية والمستهلكات المسجلة لكل منها وتكلفتها.',
  'erp-consumable-usage': 'المستهلكات المستخدمة في الخدمات بكمياتها وتكلفتها.',
  'erp-consumable-ledger': 'كل حركة على مخزون المستهلكات والرصيد بعدها.',
  'erp-service-exceptions': 'الخدمات التي تأخر إنهاؤها عن موعدها.',
  'erp-bookings': 'كل حجز وخدماته، وما دُفع مقدماً وما استُخدم منه أو رُدّ.',
};

type SalesScope = NonNullable<ReportFilters['salesScope']>;
/** The profit and loss report's views: which sales it weighs against the costs. */
const SALES_SCOPES: ReadonlyArray<{ value: SalesScope | ''; label: string }> = [
  { value: '', label: 'المنتجات والخدمات' },
  { value: 'products', label: 'المنتجات فقط' },
  { value: 'services', label: 'الخدمات فقط' },
];
const salesScopeLabel = (scope: ReportFilters['salesScope']) => (
  SALES_SCOPES.find(({ value }) => value === (scope ?? ''))?.label ?? ''
);

const summaryLabels: Record<string, string> = {
  expiredBatches: 'دفعات منتهية', expiringSoonBatches: 'تنتهي خلال 30 يوماً', unknownExpiryBatches: 'دفعات غير محددة الصلاحية',
  totalBalanceDue: 'إجمالي الأرصدة المستحقة',
  totalRecords: 'إجمالي السجلات', totalSales: 'إجمالي المبيعات',
  totalDiscount: 'إجمالي الخصومات', totalTax: 'إجمالي الضرائب',
  totalQuantity: 'صافي الكمية', totalRevenue: 'صافي الإيراد',
  totalNetPayments: 'صافي المدفوعات', totalNetSales: 'صافي المبيعات',
  totalCommission: 'صافي العمولات', totalRefunds: 'إجمالي المرتجعات',
  totalVoids: 'إجمالي الإلغاءات', totalNetExpenses: 'صافي المصروفات',
  totalNetPurchases: 'صافي المشتريات', netQuantityChange: 'صافي تغير المخزون',
  totalCost: 'إجمالي التكلفة', totalProfit: 'إجمالي الربح',
  totalServices: 'إجمالي الخدمات',
  totalProducts: 'إجمالي المنتجات',
  totalServiceSales: 'صافي مبيعات الخدمات',
  totalProductSales: 'صافي مبيعات المنتجات',
  totalTransferCost: 'إجمالي تكلفة التحويلات',
  totalNetCashPayments: 'صافي المدفوع نقدي',
  totalNetVisaPayments: 'صافي المدفوع فيزا',
  totalNetInstapayPayments: 'صافي المدفوع إنستا باي',
  totalNetVodafoneCashPayments: 'صافي المدفوع فودافون كاش',
  totalAvailableQuantity: 'إجمالي الكمية المتاحة',
  totalInventoryValue: 'إجمالي قيمة المخزون',
  totalMadeServices: 'إجمالي الخدمات المنفذة',
  totalRefundedServices: 'إجمالي الخدمات المرتجعة',
  totalSoldProducts: 'إجمالي المنتجات المباعة',
  totalRefundedProducts: 'إجمالي المنتجات المرتجعة',
  totalNetProfit: 'صافي الربح / الخسارة',
};

const cairoDate = (value: Date) => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value);
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
};

const initialDates = () => {
  const today = cairoDate(new Date());
  return { dateFrom: `${today.slice(0, 7)}-01`, dateTo: today };
};

const extraHiddenOnScreen: Partial<Record<ErpTabReportType, readonly string[]>> = {
  'erp-sales': ['clientPhone', 'authorizedBy', 'saleKind'],
  'erp-products': ['eventType', 'rowType'],
  'erp-services': ['rowType'],
  'erp-employees': ['employeeCode'],
  'erp-commissions': ['employeeCode'],
  'erp-client-history': ['clientPhone'],
};

const screenColumns = (
  reportType: ErpTabReportType,
  columns: Array<{ key: string; label: string }>,
) => {
  const hidden = new Set(['id', 'invoiceNumber', ...(extraHiddenOnScreen[reportType] ?? [])]);
  return columns.filter((column) => !hidden.has(column.key));
};

const displayCell = (value: ReportCell) => {
  if (value === null) return '—';
  if (typeof value === 'boolean') return value ? 'نعم' : 'لا';
  const text = String(value);
  const dateOnly = text.match(/^(\d{4}-\d{2}-\d{2})[ T]\d/);
  return dateOnly?.[1] ?? text;
};

const salesEmployeeSummary = (value: ReportCell) => {
  if (typeof value !== 'string') return displayCell(value);
  const employees = value.split(' | ').map((employee) => employee.trim()).filter(Boolean);
  if (employees.length <= 2) return displayCell(value);
  return `${employees.slice(0, 2).join(', ')} +${employees.length - 2}`;
};

const errorMessage = (error: unknown) => error instanceof Error
  ? error.message
  : 'تعذر إكمال العملية. حاول مرة أخرى.';

type ExportStatusBadge = {
  label: string;
  variant: 'neutral' | 'warning' | 'success' | 'danger';
};

const exportStatusBadges: Partial<Record<ErpReportExport['status'], ExportStatusBadge>> = {
  queued: { label: 'في الانتظار', variant: 'neutral' as const },
  processing: { label: 'قيد الإنشاء', variant: 'warning' as const },
  completed: { label: 'مكتمل', variant: 'success' as const },
  failed: { label: 'فشل', variant: 'danger' as const },
};

const statusBadge = (status: ErpReportExport['status']): ExportStatusBadge => (
  exportStatusBadges[status] ?? { label: 'حالة غير معروفة', variant: 'neutral' }
);

/** Every row behind the export, not just the page the screen happens to show. */
const collectReportRows = async (record: ErpReportExport) => {
  const selection = record.selection.mode === 'selected'
    ? { selection: 'selected' as const, selectedIds: record.selection.ids.join(',') }
    : {};
  const first = await viewErpReport(record.reportType, {
    ...record.filters, ...selection, page: 1, pageSize: 100,
  });
  const rows = [...first.snapshot.rows];
  for (let page = 2; page <= first.meta.totalPages; page += 1) {
    rows.push(...(await viewErpReport(
      record.reportType, { ...record.filters, ...selection, page, pageSize: 100 },
    )).snapshot.rows);
  }
  return { snapshot: first.snapshot, rows };
};

function ExportHistory({ reportType }: { reportType: ErpTabReportType }) {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [confirmDelete, setConfirmDelete] = useState<number>();
  const query = useQuery({
    queryKey: [...erpReportQueryKeys.exports(reportType), page],
    queryFn: () => listErpReportExports({ reportType, page, pageSize: 20 }),
    refetchInterval: (result) => result.state.data?.items.some(
      ({ status }) => status === 'queued' || status === 'processing',
    ) ? 5_000 : false,
  });
  const invalidate = () => queryClient.invalidateQueries({
    queryKey: erpReportQueryKeys.exports(reportType),
  });
  const retry = useMutation({
    mutationFn: retryErpReportExport,
    onSuccess: async () => { await invalidate(); notifySuccess('تتم إعادة تجهيز الملف.'); },
    onError: (error: unknown) => notifyError(error, 'تعذر إعادة تجهيز الملف.'),
  });
  const removeFile = useMutation({
    mutationFn: deleteErpReportExportFile,
    onSuccess: async () => { setConfirmDelete(undefined); await invalidate(); notifySuccess('تم حذف الملف.'); },
    onError: (error: unknown) => notifyError(error, 'تعذر حذف الملف.'),
  });
  const download = useMutation({
    mutationFn: (record: ErpReportExport) => downloadErpReportExport(record.id),
    onSuccess: (blob, record) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${record.reportType}-report-${record.id}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notifySuccess('تم تنزيل الملف.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر تنزيل الملف.'),
  });
  const [sheet, setSheet] = useState<PrintableReport>();
  const print = useMutation({
    mutationFn: async (record: ErpReportExport) => ({
      report: await collectReportRows(record), record,
    }),
    onSuccess: ({ report, record }) => {
      setSheet({
        title: tabLabels[record.reportType as ErpTabReportType] ?? report.snapshot.title,
        subtitle: [
          [record.filters.dateFrom, record.filters.dateTo].filter(Boolean).join(' — ') || 'كل الفترات',
          record.reportType === 'erp-profit-loss' ? salesScopeLabel(record.filters.salesScope) : '',
        ].filter(Boolean).join(' • '),
        columns: report.snapshot.columns,
        rows: report.rows,
        summary: Object.entries(report.snapshot.summary)
          .map(([key, value]) => ({ label: summaryLabels[key] ?? key, value })),
      });
    },
    onError: (error: unknown) => notifyError(error, 'تعذر تجهيز الطباعة.'),
  });
  const actionError = retry.error ?? removeFile.error ?? download.error ?? print.error;
  const items = query.data?.items ?? [];
  const meta = query.data?.meta;
  const deleteTarget = items.find(({ id }) => id === confirmDelete);

  return (
    <section className="space-y-3" aria-labelledby="erp-export-history-title">
      <SectionHeading id="erp-export-history-title" title="سجل تصدير التقرير الحالي" />
      {actionError ? <FieldError>{errorMessage(actionError)}</FieldError> : null}
      <Card className="overflow-hidden shadow-card">
        {query.isPending ? <LoadingState label="جارٍ تحميل سجل التصدير…" className="py-16" />
          : query.isError ? <EmptyState title="تعذر تحميل سجل التصدير" action={<Button onClick={() => void query.refetch()}>إعادة المحاولة</Button>} />
            : !items.length ? <EmptyState title="لا توجد تصديرات لهذا التقرير" />
              : (
                <ul className="divide-y divide-line/60">
                  {items.map((record) => {
                    const badge = statusBadge(record.status);
                    return (
                      <li key={record.id} className="flex flex-wrap items-center gap-2 px-4 py-3 text-sm">
                        <FileText className="size-4 shrink-0 text-muted" aria-hidden />
                        <span className="font-medium">ملف #{record.id}</span>
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                        {record.fileDeletedAt ? <Badge variant="neutral">تم حذف الملف</Badge> : null}
                        {record.rowCount !== null ? <span className="tabular text-muted">{record.rowCount} سجل</span> : null}
                        <span className="ms-auto flex flex-wrap gap-1">
                          {record.status === 'failed' ? (
                            <Button size="sm" variant="ghost" disabled={retry.isPending} onClick={() => retry.mutate(record.id)}>
                              <RotateCcw className="size-4" aria-hidden />
                              إعادة محاولة التصدير
                            </Button>
                          ) : null}
                          {record.status === 'completed' && !record.fileDeletedAt ? (
                            <>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={print.isPending}
                                onClick={() => print.mutate(record)}
                              >
                                <Printer className="size-4" aria-hidden />
                                طباعة
                              </Button>
                              <Button size="sm" variant="ghost" disabled={download.isPending} onClick={() => download.mutate(record)}>
                                <Download className="size-4" aria-hidden />
                                تنزيل PDF
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => setConfirmDelete(record.id)}>
                                <Trash2 className="size-4" aria-hidden />
                                حذف الملف
                              </Button>
                            </>
                          ) : null}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
        {meta && meta.totalPages > 1 ? (
          <Pagination
            summary={<>صفحة <span className="tabular">{page}</span></>}
            previousDisabled={page <= 1}
            nextDisabled={page >= meta.totalPages}
            onPrevious={() => setPage((value) => value - 1)}
            onNext={() => setPage((value) => value + 1)}
            page={page}
            totalPages={meta.totalPages}
            onPage={setPage}
            persistenceKey="pos:reports:export-history"
          />
        ) : null}
      </Card>
      {sheet ? <PrintSheet report={sheet} onPrinted={() => setSheet(undefined)} /> : null}
      {deleteTarget ? <ConfirmDialog
        title="حذف ملف التصدير"
        description={removeFile.isError
          ? errorMessage(removeFile.error)
          : `سيُحذف ملف PDF رقم ${deleteTarget.id} نهائياً مع بقاء سجل التصدير.`}
        confirmLabel="تأكيد حذف الملف"
        tone="danger"
        pending={removeFile.isPending}
        onConfirm={() => removeFile.mutate(deleteTarget.id)}
        onCancel={() => { removeFile.reset(); setConfirmDelete(undefined); }}
      /> : null}
    </section>
  );
}

const REPORT_GROUPS = [
  ['مبيعات', ['erp-sales', 'erp-payment-methods', 'erp-services', 'erp-products', 'erp-employees', 'erp-commissions', 'erp-discounts']],
  ['عكس وقيود', ['erp-refunds', 'erp-voids', 'erp-expenses', 'erp-purchases', 'erp-transfers']],
  ['مخزون وأرباح', ['erp-stock', 'erp-expiry-data', 'erp-profit', 'erp-profit-loss', 'erp-client-history', 'erp-receivables']],
  ['أرضية الصالون', ['erp-service-queue', 'erp-service-completions', 'erp-consumable-usage', 'erp-consumable-ledger', 'erp-service-exceptions']],
  ['الحجوزات', ['erp-bookings']],
] as const satisfies ReadonlyArray<readonly [string, readonly ErpTabReportType[]]>;

const EXPIRY_LABELS: Record<NonNullable<ReportFilters['expiryStatus']>, string> = {
  expired: 'منتهية', soon: 'تنتهي خلال 30 يوماً', unknown: 'غير محددة', valid: 'سارية',
};

const monthDates = initialDates();
/**
 * The report's address (D5): which report, its search and filters, and the page.
 * Reports read across branches, so the branch is a filter here (all branches by
 * default) and never the top-bar pick. Dates open on this month.
 */
const LIST_DEFAULTS: Readonly<Record<'type' | 'q' | 'from' | 'to' | 'branch' | 'source' | 'dest' | 'expiry' | 'scope' | 'sort' | 'dir', string>> = {
  type: 'erp-sales',
  q: '',
  from: monthDates.dateFrom,
  to: monthDates.dateTo,
  branch: '',
  source: '',
  dest: '',
  expiry: '',
  scope: '',
  sort: '',
  dir: '',
};

export function ErpReportsView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const reportType: ErpTabReportType = isErpTabReportType(values.type) ? values.type : 'erp-sales';
  const isTransfers = reportType === 'erp-transfers';
  const isExpiry = reportType === 'erp-expiry-data';
  const isProfitLoss = reportType === 'erp-profit-loss';
  const salesScope = values.scope === 'products' || values.scope === 'services' ? values.scope : undefined;
  const idOf = (value: string) => (/^\d+$/.test(value) ? Number(value) : undefined);
  const branchId = idOf(values.branch);
  const sourceBranchId = idOf(values.source);
  const destinationBranchId = idOf(values.dest);
  const expiryStatus = values.expiry in EXPIRY_LABELS ? values.expiry as NonNullable<ReportFilters['expiryStatus']> : undefined;
  const filters: ReportFilters = {
    ...(isExpiry && expiryStatus ? { expiryStatus } : {}),
    ...(isProfitLoss && salesScope ? { salesScope } : {}),
    ...(isTransfers
      ? {
        ...(sourceBranchId === undefined ? {} : { sourceBranchId }),
        ...(destinationBranchId === undefined ? {} : { destinationBranchId }),
      }
      : branchId === undefined ? {} : { branchId }),
    // Expiry data is a snapshot of the shelf, not a period.
    ...(!isExpiry && values.from ? { dateFrom: values.from } : {}),
    ...(!isExpiry && values.to ? { dateTo: values.to } : {}),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
  };
  // Columns differ per report, so any column key is a sort; the server ignores an unknown one.
  const dir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = values.sort && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string | number>>(new Set());
  // A selection belongs to the rows it was made on: new filters or a new order start a new one.
  const selectionScope = JSON.stringify({ reportType, filters, page, sort });
  const [selectedFor, setSelectedFor] = useState(selectionScope);
  if (selectedFor !== selectionScope) {
    setSelectedFor(selectionScope);
    if (selectedIds.size) setSelectedIds(new Set());
  }
  const branches = useBranches();
  const params = {
    ...filters,
    ...(sort ? { orderBy: sort.key, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const report = useQuery({
    queryKey: erpReportQueryKeys.view(reportType, params),
    queryFn: () => viewErpReport(reportType, params),
    placeholderData: (previous) => previous,
  });
  const exportInput: CreateReportExportInput = {
    reportType, filters, selection: selectedIds.size
      ? { mode: 'selected', ids: [...selectedIds] }
      : { mode: 'all' },
  };
  const createExport = useMutation({
    mutationFn: () => createErpReportExport(exportInput),
    onSuccess: async () => {
      setSelectedIds(new Set());
      await queryClient.invalidateQueries({ queryKey: erpReportQueryKeys.exports(reportType) });
      notifySuccess('بدأ تجهيز ملف التصدير.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر بدء التصدير.'),
  });
  const exportExcel = useMutation({
    mutationFn: (input: CreateReportExportInput) => downloadErpReportExcel(input),
    onSuccess: (blob, input) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${input.reportType}-report.xlsx`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notifySuccess('تم تنزيل ملف Excel.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر تصدير Excel.'),
  });
  const switchReport = (next: ErpTabReportType) => {
    if (next === reportType) return;
    list.set({
      type: next,
      expiry: '',
      scope: '',
      // Each report has its own columns, so another report starts in its own order.
      sort: '',
      dir: '',
      // Transfers read two branches; every other report reads one.
      ...(next === 'erp-transfers' ? { branch: '' } : { source: '', dest: '' }),
      // The expiry snapshot has no period; the others go back to this month.
      ...(next === 'erp-expiry-data' ? { from: '', to: '' } : isExpiry ? { from: LIST_DEFAULTS.from, to: LIST_DEFAULTS.to } : {}),
    });
  };
  const branchOptions = (branches.data ?? []).map((branch) => ({ value: String(branch.id), label: branch.name }));
  const branchState = { disabled: !branches.isSuccess, disabledHint: branches.isError ? 'تعذر التحميل' : 'جارٍ التحميل…' };
  const filterDefs: FilterDef[] = [
    ...(isExpiry ? [] : [{
      kind: 'date-range' as const, key: 'date', label: 'الفترة', allLabel: 'كل الفترات',
      from: values.from, to: values.to, onChange: (from: string, to: string) => list.set({ from, to }),
    }]),
    ...(isTransfers ? [
      {
        kind: 'select' as const, key: 'source', label: 'من فرع', icon: Building2, allLabel: 'كل الفروع',
        options: branchOptions, value: values.source, onChange: (value: string) => list.set({ source: value }), ...branchState,
      },
      {
        kind: 'select' as const, key: 'dest', label: 'إلى فرع', icon: Building2, allLabel: 'كل الفروع',
        options: branchOptions, value: values.dest, onChange: (value: string) => list.set({ dest: value }), ...branchState,
      },
    ] : [{
      kind: 'select' as const, key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branchOptions, value: values.branch, onChange: (value: string) => list.set({ branch: value }), ...branchState,
    }]),
    ...(isExpiry ? [{
      kind: 'select' as const, key: 'expiry', label: 'حالة الصلاحية', icon: CalendarClock, allLabel: 'كل الحالات',
      options: Object.entries(EXPIRY_LABELS).map(([value, label]) => ({ value, label })),
      value: values.expiry, onChange: (value: string) => list.set({ expiry: value }),
    }] : []),
  ];
  const tags = filterTags(filterDefs, { value: values.q, onClear: () => list.set({ q: '' }) });
  const resetFilters = () => list.set({ branch: '', source: '', dest: '', expiry: '', ...(isExpiry ? {} : { from: '', to: '' }) });
  const clearAll = () => list.set({ q: '', branch: '', source: '', dest: '', expiry: '', ...(isExpiry ? {} : { from: '', to: '' }) });
  const snapshot = report.data?.snapshot;
  const meta = report.data?.meta;
  const toggleSelected = (id: string | number) => setSelectedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const exportBusy = createExport.isPending || exportExcel.isPending;

  return (
    <section className="space-y-5">
      <PageHeader
        title="التقارير والتصدير"
        description="عرض التقارير المالية والتشغيلية وتصدير PDF وExcel."
        actions={(
          <>
            <Button variant="secondary" disabled={exportBusy || report.isPending || report.isError} onClick={() => exportExcel.mutate(exportInput)}>
              <Download className="size-4" aria-hidden />
              {exportExcel.isPending ? 'جارٍ تجهيز Excel…' : selectedIds.size ? `Excel المحدد (${selectedIds.size})` : 'تصدير Excel'}
            </Button>
            <Button disabled={exportBusy} onClick={() => createExport.mutate()}>
              <FileText className="size-4" aria-hidden />
              {createExport.isPending ? 'جارٍ وضع التصدير…' : selectedIds.size ? `PDF المحدد (${selectedIds.size})` : 'تصدير PDF'}
            </Button>
          </>
        )}
      />

      <div className="space-y-3">
        <ListToolbar
          leading={(
            <Select
              aria-label="نوع التقرير"
              className="min-w-0 flex-1 basis-56 font-medium sm:max-w-72"
              value={reportType}
              onChange={(event) => { if (isErpTabReportType(event.target.value)) switchReport(event.target.value); }}
            >
              {REPORT_GROUPS.map(([group, types]) => (
                <optgroup key={group} label={group}>
                  {types.map((type) => <option key={type} value={type}>{tabLabels[type]}</option>)}
                </optgroup>
              ))}
            </Select>
          )}
          search={<SearchInput label="بحث في التقرير" placeholder="بحث في التقرير" value={values.q} onChange={(q) => list.set({ q })} className="basis-56" />}
          filter={<FilterMenu filters={filterDefs} onReset={resetFilters} {...(meta ? { resultCount: meta.total } : {})} />}
          count={meta?.total}
          noun="سجل"
        />
        <p className="text-sm text-muted">{reportNotes[reportType]}</p>
        {isProfitLoss ? (
          <div role="tablist" aria-label="المبيعات المحسوبة" className="inline-flex flex-wrap gap-1 rounded-control border border-line bg-paper p-1">
            {SALES_SCOPES.map(({ value, label }) => (
              <button
                key={label}
                type="button"
                role="tab"
                aria-selected={(salesScope ?? '') === value}
                onClick={() => list.set({ scope: value })}
                className={`min-h-11 rounded-control px-4 text-sm font-medium transition-colors ${(salesScope ?? '') === value ? 'bg-brand text-paper' : 'text-muted hover:bg-gold-soft hover:text-ink'}`}
              >
                {label}
              </button>
            ))}
          </div>
        ) : null}
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>
      {createExport.isError ? <FieldError>{errorMessage(createExport.error)}</FieldError> : null}
      {exportExcel.isError ? <FieldError>{errorMessage(exportExcel.error)}</FieldError> : null}

      {snapshot && Object.keys(snapshot.summary).length ? (
        <TotalsStrip items={Object.entries(snapshot.summary).map(([key, value]) => ({ label: summaryLabels[key] ?? key, value: displayCell(value) }))} />
      ) : null}
      {report.isError ? <LoadError message={errorMessage(report.error)} onRetry={() => void report.refetch()} /> : null}

      <Card className="overflow-hidden">
        {report.isPending ? <TableSkeleton columns={6} label="جارٍ تحميل التقرير…" />
          : !snapshot?.rows.length ? (
            report.isError ? null : tags.length ? (
              <ListEmpty variant="filtered" title="لا توجد سجلات مطابقة" onClear={clearAll} />
            ) : (
              <ListEmpty variant="empty" icon={FileText} title="لا توجد سجلات في هذه الفترة" description="غيّر الفترة أو الفرع لعرض سجلات أخرى." />
            )
          ) : (() => {
            const columns = screenColumns(reportType, snapshot.columns);
            return (
              // Report columns differ per report, so the table scrolls sideways on
              // phones instead of turning into cards.
              <div aria-busy={report.isFetching} className={report.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
                <DataTable>
                  <THead>
                    <TH><span className="sr-only">تحديد</span></TH>
                    {columns.map((column) => (
                      <TH key={column.key} sortKey={column.key} sort={sort} onSort={onSort} firstDirection="asc">{column.label}</TH>
                    ))}
                  </THead>
                  <tbody>
                    {snapshot.rows.map((row, index) => {
                      const combined = row.rowType === 'مجمع' || (
                        typeof row.id === 'string' && row.id.startsWith('combined:')
                      );
                      const rowId = combined
                        ? null
                        : typeof row.id === 'string' || typeof row.id === 'number'
                          ? row.id
                          : null;
                      return (
                        <TR
                          key={String(row.id ?? index)}
                          className={combined
                            ? 'report-combined-row bg-brand font-semibold text-paper hover:bg-brand [print-color-adjust:exact]'
                            : rowId !== null && selectedIds.has(rowId) ? 'bg-gold-soft/60' : undefined}
                        >
                          <TD className="w-10">
                            {rowId !== null ? (
                              <input
                                type="checkbox"
                                className="size-4 accent-brand"
                                aria-label={`تحديد الصف ${rowId}`}
                                checked={selectedIds.has(rowId)}
                                onChange={() => toggleSelected(rowId)}
                              />
                            ) : null}
                          </TD>
                          {columns.map((column) => (
                            <TD key={column.key} className="whitespace-nowrap">
                              {reportType === 'erp-sales' && column.key === 'employeeName'
                                ? salesEmployeeSummary(row[column.key] ?? null)
                                : displayCell(row[column.key] ?? null)}
                            </TD>
                          ))}
                        </TR>
                      );
                    })}
                  </tbody>
                </DataTable>
                <SmartPagination
                  page={page}
                  totalPages={meta?.totalPages ?? 0}
                  onPage={list.setPage}
                  {...(meta ? {
                    summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, meta.total)} من {meta.total}</span>,
                  } : {})}
                />
              </div>
            );
          })()}
      </Card>

      <ExportHistory key={reportType} reportType={reportType} />
    </section>
  );
}
