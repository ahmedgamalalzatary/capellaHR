'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CircleDot, Download, FileDown, FileText, History, Smartphone, type LucideIcon } from 'lucide-react';
import { useState } from 'react';

import {
  Button,
  Card,
  type ColumnSort,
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

import type {
  CreateReportExportInput,
  ReportFilters,
  ReportType,
} from '@capella/contracts';

import { fetchAllPages } from '@/lib/api/fetch-all';
import { notifyError, notifySuccess } from '@/lib/notify';

import { listBranches } from '../../branches/api/branches-api';
import { branchQueryKeys } from '../../branches/query-keys';
import { createReportExport, downloadReportExcel, viewReport } from '../api/reports-api';
import { reportQueryKeys } from '../query-keys';
import { ExportsHistory } from './exports-history';
import {
  cellText,
  DATE_RANGE_TABS,
  idKeyOf,
  MONTH_RANGE_TABS,
  REPORT_TABS,
  rowKeyOf,
  serverErrorMessage,
  SUMMARY_LABELS,
} from './reports-constants';

/** The page's address (D5): the report, its search and filters, and the page. */
const LIST_DEFAULTS: Readonly<Record<
  'view' | 'type' | 'q' | 'branch' | 'from' | 'to' | 'mfrom' | 'mto' | 'assign' | 'dstatus' | 'sort' | 'dir', string
>> = { view: 'report', type: 'branches', q: '', branch: '', from: '', to: '', mfrom: '', mto: '', assign: '', dstatus: '', sort: '', dir: '' };
type View = 'report' | 'exports';
const VIEWS: ReadonlyArray<{ id: View; label: string; icon: LucideIcon }> = [
  { id: 'report', label: 'التقرير', icon: FileText },
  { id: 'exports', label: 'سجل التصديرات', icon: History },
];
const CLEAR_FILTERS = { q: '', branch: '', from: '', to: '', mfrom: '', mto: '', assign: '', dstatus: '' } as const;
const REPORT_TYPES = REPORT_TABS.map((tab) => tab.type);

export function ReportsView() {
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const view: View = values.view === 'exports' ? 'exports' : 'report';
  const reportType = (REPORT_TYPES as readonly string[]).includes(values.type) ? values.type as ReportType : 'branches';
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : null;
  const assignmentType = values.assign === 'employee' || values.assign === 'branch' ? values.assign : '';
  const deviceStatus = values.dstatus === 'active' || values.dstatus === 'revoked' ? values.dstatus : '';
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<number>>(new Set());

  const filters: ReportFilters = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(branchFilter !== null ? { branchId: branchFilter } : {}),
    ...(DATE_RANGE_TABS.has(reportType) && values.from ? { dateFrom: values.from } : {}),
    ...(DATE_RANGE_TABS.has(reportType) && values.to ? { dateTo: values.to } : {}),
    ...(MONTH_RANGE_TABS.has(reportType) && values.mfrom ? { monthFrom: values.mfrom } : {}),
    ...(MONTH_RANGE_TABS.has(reportType) && values.mto ? { monthTo: values.mto } : {}),
    ...(reportType === 'devices' && assignmentType ? { deviceAssignmentType: assignmentType } : {}),
    ...(reportType === 'devices' && deviceStatus ? { deviceStatus } : {}),
  };
  // A selection belongs to one result set: new filters or another report start with none.
  const resultSet = JSON.stringify({ reportType, filters });
  const [shownResultSet, setShownResultSet] = useState(resultSet);
  if (shownResultSet !== resultSet) {
    setShownResultSet(resultSet);
    setSelectedIds(new Set());
  }

  // Columns differ per report, so any column key is a sort; the server ignores an unknown one.
  const dir = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = values.sort && dir ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const viewParams = {
    ...filters,
    ...(sort ? { orderBy: sort.key, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const reportQuery = useQuery({
    queryKey: reportQueryKeys.view(reportType, viewParams),
    queryFn: () => viewReport(reportType, viewParams),
    placeholderData: (previous) => previous,
    // The export log tab shows no report.
    enabled: view === 'report',
  });

  const selectionParams = {
    ...filters,
    selection: 'selected' as const,
    selectedIds: [...selectedIds].sort((left, right) => left - right),
    pageSize: 1,
  };
  // The server aggregates the entire selection, including records on other pages.
  const selectionQuery = useQuery({
    queryKey: reportQueryKeys.view(reportType, selectionParams),
    queryFn: () => viewReport(reportType, selectionParams),
    enabled: view === 'report' && selectedIds.size > 0,
  });

  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });
  const branches = branchesQuery.data ?? [];

  const exportReport = useMutation({
    mutationFn: (input: CreateReportExportInput) => createReportExport(input),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: reportQueryKeys.exports() });
      notifySuccess('بدأ تجهيز ملف التصدير.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر بدء التصدير.'),
  });

  const exportExcel = useMutation({
    mutationFn: (input: CreateReportExportInput) => downloadReportExcel(input),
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

  const snapshot = reportQuery.data?.snapshot;
  const totalsSnapshot = selectedIds.size > 0 ? selectionQuery.data?.snapshot : snapshot;
  const meta = reportQuery.data?.meta;
  const idKey = idKeyOf(reportType);

  const toggleSelected = (id: number) =>
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const exportInput: CreateReportExportInput = {
    reportType,
    filters,
    selection: selectedIds.size > 0
      ? { mode: 'selected', ids: [...selectedIds] }
      : { mode: 'all' },
  };

  const filterDefs: FilterDef[] = [
    ...(DATE_RANGE_TABS.has(reportType) ? [{
      kind: 'date-range' as const, key: 'date', label: 'الفترة', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from: string, to: string) => list.set({ from, to }),
    }] : []),
    ...(MONTH_RANGE_TABS.has(reportType) ? [
      {
        kind: 'month' as const, key: 'mfrom', label: 'من شهر', allLabel: 'البداية',
        value: values.mfrom, onChange: (value: string) => list.set({ mfrom: value }),
      },
      {
        kind: 'month' as const, key: 'mto', label: 'إلى شهر', allLabel: 'حتى الآن',
        value: values.mto, onChange: (value: string) => list.set({ mto: value }),
      },
    ] : []),
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: branches.map((branch) => ({ value: String(branch.id), label: branch.name })),
      value: branchFilter === null ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    ...(reportType === 'devices' ? [
      {
        kind: 'select' as const, key: 'assign', label: 'نوع التعيين', icon: Smartphone, allLabel: 'كل التعيينات',
        options: [{ value: 'employee', label: 'موظف' }, { value: 'branch', label: 'فرع' }],
        value: assignmentType, onChange: (value: string) => list.set({ assign: value }),
      },
      {
        kind: 'select' as const, key: 'dstatus', label: 'حالة الجهاز', icon: CircleDot, allLabel: 'كل الحالات',
        options: [{ value: 'active', label: 'نشط' }, { value: 'revoked', label: 'ملغى' }],
        value: deviceStatus, onChange: (value: string) => list.set({ dstatus: value }),
      },
    ] : []),
  ];
  const tags = filterTags(filterDefs, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set(CLEAR_FILTERS);
  const busy = exportReport.isPending || exportExcel.isPending || reportQuery.isPending;
  const summaryItems = totalsSnapshot && snapshot && snapshot.rows.length > 0
    ? Object.entries(totalsSnapshot.summary).map(([key, value]) => ({ label: SUMMARY_LABELS[key] ?? key, value: cellText(value) }))
    : [];

  return (
    <section className="space-y-6">
      <PageHeader
        title="التقارير"
        description="يُنشأ ملف PDF واحد مجمّع في الخلفية لكل تصدير ويظل متاحًا في سجل التصديرات حتى حذفه."
        {...(view === 'report' ? { actions: (
          <>
            <Button variant="secondary" disabled={busy || reportQuery.isError} onClick={() => exportExcel.mutate(exportInput)}>
              <Download className="size-4" aria-hidden />
              {exportExcel.isPending ? 'جارٍ تجهيز Excel…'
                : selectedIds.size ? `Excel المحدد (${selectedIds.size})` : 'تصدير Excel'}
            </Button>
            <Button disabled={busy} onClick={() => exportReport.mutate(exportInput)}>
              <FileDown className="size-4" aria-hidden />
              {selectedIds.size > 0 ? `PDF المحدد (${selectedIds.size})` : 'تصدير PDF'}
            </Button>
          </>
        ) } : {})}
      />

      <div role="tablist" aria-label="أقسام التقارير" className="scroll-thin flex gap-1 overflow-x-auto border-b border-line">
        {VIEWS.map((item) => (
          <button
            key={item.id}
            id={`reports-tab-${item.id}`}
            type="button"
            role="tab"
            aria-selected={view === item.id}
            aria-controls={`reports-panel-${item.id}`}
            tabIndex={view === item.id ? 0 : -1}
            className={`inline-flex min-h-11 shrink-0 items-center gap-2 border-b-2 px-3 text-sm font-medium ${view === item.id ? 'border-brand text-brand' : 'border-transparent text-muted hover:text-ink'}`}
            onClick={() => list.set({ view: item.id })}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              const next = item.id === 'report' ? 'exports' : 'report';
              list.set({ view: next });
              document.getElementById(`reports-tab-${next}`)?.focus();
            }}
          >
            <item.icon className="size-4" aria-hidden />
            {item.label}
          </button>
        ))}
      </div>

      {view === 'exports' ? (
        <section id="reports-panel-exports" role="tabpanel" aria-labelledby="reports-tab-exports">
          <ExportsHistory />
        </section>
      ) : (
      <section id="reports-panel-report" role="tabpanel" aria-labelledby="reports-tab-report" className="space-y-6">

      {exportReport.error || exportExcel.error ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(exportReport.error ?? exportExcel.error)}
        </p>
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          leading={(
            <Select
              aria-label="نوع التقرير"
              className="w-auto min-w-44 shrink-0"
              value={reportType}
              onChange={(event) => list.set({ ...CLEAR_FILTERS, sort: '', dir: '', type: event.target.value })}
            >
              {REPORT_TABS.map((tab) => <option key={tab.type} value={tab.type}>تقرير {tab.label}</option>)}
            </Select>
          )}
          search={<SearchInput shortcut label="بحث في التقرير" placeholder="ابحث في التقرير" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filterDefs} onReset={() => list.set({ ...CLEAR_FILTERS, q: values.q })} {...(meta === undefined ? {} : { resultCount: meta.total })} />}
          count={meta?.total}
          noun="سجل"
        />
        <p className="text-sm text-muted">{REPORT_TABS.find((tab) => tab.type === reportType)?.note}</p>
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      {summaryItems.length ? <TotalsStrip items={summaryItems} /> : null}

      <Card className="overflow-hidden">
        {reportQuery.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل التقرير…" />
        ) : reportQuery.isError ? (
          <EmptyState
            title="تعذر تحميل التقرير"
            description={serverErrorMessage(reportQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void reportQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : !snapshot || snapshot.rows.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد سجلات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={FileText} title="لا توجد سجلات في هذا التقرير" />
          )
        ) : (
          <div aria-busy={reportQuery.isFetching} className={reportQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable>
              <THead>
                <TH className="w-10"><span className="sr-only">تحديد</span></TH>
                {snapshot.columns.map((column) => (
                  <TH key={column.key} sortKey={column.key} sort={sort} onSort={onSort} firstDirection="asc">{column.label}</TH>
                ))}
              </THead>
              <tbody>
                {snapshot.rows.map((row, index) => {
                  const rowId = typeof row[idKey] === 'number' ? (row[idKey] as number) : null;
                  return (
                    <TR key={rowKeyOf(reportType, row, index)}>
                      <TD>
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
                      {snapshot.columns.map((column) => (
                        <TD key={column.key} className="tabular">{cellText(row[column.key] ?? null)}</TD>
                      ))}
                    </TR>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-line bg-surface font-semibold" aria-busy={selectedIds.size > 0 && selectionQuery.isFetching}>
                  <th scope="row" className="whitespace-nowrap px-3 py-3 text-start">
                    الإجمالي
                    <span className="mt-1 block text-xs font-normal text-muted">
                      {selectedIds.size > 0 ? `المحدد (${selectedIds.size})` : 'كل النتائج المطابقة'}
                    </span>
                  </th>
                  {selectedIds.size > 0 && (selectionQuery.isPending || selectionQuery.isError) ? (
                    <td colSpan={snapshot.columns.length} className="px-4 py-3">
                      {selectionQuery.isError ? (
                        <span role="alert" className="flex flex-wrap items-center gap-2 text-danger">
                          تعذر حساب الإجمالي.
                          <Button size="sm" variant="secondary" onClick={() => void selectionQuery.refetch()}>إعادة المحاولة</Button>
                        </span>
                      ) : <span role="status" className="text-muted">جارٍ حساب الإجمالي…</span>}
                    </td>
                  ) : snapshot.columns.map((column) => (
                    <td key={column.key} className="px-4 py-3">
                      <span className="tabular">{cellText(totalsSnapshot?.totals?.[column.key] ?? null)}</span>
                    </td>
                  ))}
                </tr>
              </tfoot>
            </DataTable>
            <SmartPagination
              page={page}
              totalPages={meta?.totalPages ?? 0}
              onPage={list.setPage}
              {...(meta === undefined ? {} : {
                summary: <span className="tabular">{(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, meta.total)} من {meta.total}</span>,
              })}
            />
          </div>
        )}
      </Card>
      </section>
      )}
    </section>
  );
}
