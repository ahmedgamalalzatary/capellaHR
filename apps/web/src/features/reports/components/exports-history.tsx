'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleDot, Download, History, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';

import type { ReportExportOrderBy, ReportExportStatus, ReportType } from '@capella/contracts';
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
  QuickViews,
  RowCard,
  RowMenu,
  type RowMenuItem,
  SearchInput,
  Select,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { useDisplayFormatters } from '@/providers/runtime-config';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  deleteReportExportFile,
  downloadReportExport,
  listReportExports,
  retryReportExport,
  type ReportExport,
} from '../api/reports-api';
import { reportQueryKeys } from '../query-keys';
import { exportStatusBadge, REPORT_TABS, serverErrorMessage, tabLabel } from './reports-constants';

const STATUSES: readonly ReportExportStatus[] = ['queued', 'processing', 'completed', 'failed'];
/** The log's own filters and sort, kept in the address beside the report tab's (D5). */
const LIST_DEFAULTS: Readonly<Record<'eq' | 'etype' | 'estatus' | 'esort' | 'edir', string>> = {
  eq: '', etype: '', estatus: '', esort: '', edir: '',
};
const ORDER_KEYS = ['report', 'status', 'queued', 'rows'] as const satisfies readonly ReportExportOrderBy[];

function ExportBadges({ record }: { record: ReportExport }) {
  return (
    <span className="flex flex-wrap gap-1">
      <Badge variant={exportStatusBadge(record.status).variant}>{exportStatusBadge(record.status).label}</Badge>
      {record.fileDeletedAt !== null ? <Badge variant="neutral">تم حذف الملف</Badge> : null}
    </span>
  );
}

/** Every PDF export: its progress, and its file to download, retry or delete. */
export function ExportsHistory() {
  const queryClient = useQueryClient();
  const formatters = useDisplayFormatters();
  const formatDateTime = (value: string) =>
    formatters ? formatters.formatDateTime(value) : value;
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const reportType = REPORT_TABS.some((tab) => tab.type === values.etype) ? values.etype as ReportType : '';
  const status = (STATUSES as readonly string[]).includes(values.estatus) ? values.estatus as ReportExportStatus : '';
  const [deleting, setDeleting] = useState<ReportExport | null>(null);
  const dir = values.edir === 'asc' || values.edir === 'desc' ? values.edir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.esort) && dir
    ? { key: values.esort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { esort: next.key, edir: next.direction } : { esort: '', edir: '' });

  const params = {
    ...(values.eq.trim() ? { search: values.eq.trim() } : {}),
    ...(reportType ? { reportType } : {}),
    ...(status ? { status } : {}),
    ...(sort ? { orderBy: sort.key as ReportExportOrderBy, orderDir: sort.direction } : {}),
    page,
  };
  const exportsQuery = useQuery({
    queryKey: [...reportQueryKeys.exports(), params],
    queryFn: () => listReportExports(params),
    placeholderData: (previous) => previous,
    // Keep the history live while background jobs are still running.
    refetchInterval: (query) =>
      query.state.data?.items.some(
        (item) => item.status === 'queued' || item.status === 'processing',
      )
        ? 5000
        : false,
  });

  const invalidate = () =>
    queryClient.invalidateQueries({ queryKey: reportQueryKeys.exports() });
  const retry = useMutation({
    mutationFn: (id: number) => retryReportExport(id),
    onSuccess: async () => { await invalidate(); notifySuccess('تتم إعادة تجهيز الملف.'); },
    onError: (error: unknown) => notifyError(error, 'تعذر إعادة تجهيز الملف.'),
  });
  const removeFile = useMutation({
    mutationFn: (id: number) => deleteReportExportFile(id),
    onSuccess: async () => {
      setDeleting(null);
      await invalidate();
      notifySuccess('تم حذف الملف.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر حذف الملف.'),
  });
  const download = useMutation({
    mutationFn: (record: ReportExport) => downloadReportExport(record.id),
    onSuccess: (blob, record) => {
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `${record.reportType}-report-${record.id}.pdf`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      // Revoking synchronously can cancel the download before it starts.
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notifySuccess('تم تنزيل الملف.');
    },
    onError: (error: unknown) => notifyError(error, 'تعذر تنزيل الملف.'),
  });

  const actionError = retry.error ?? download.error;
  const items = exportsQuery.data?.items ?? [];
  const total = exportsQuery.data?.meta.total;
  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'estatus', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: STATUSES.map((value) => ({ value, label: exportStatusBadge(value).label })),
      value: status, onChange: (value) => list.set({ estatus: value }),
    },
  ];
  const tags = [
    ...filterTags(filters, { value: values.eq, onClear: () => list.set({ eq: '' }) }),
    ...(reportType ? [{ key: 'etype', label: `التقرير: ${tabLabel(reportType)}`, onRemove: () => list.set({ etype: '' }) }] : []),
  ];
  const clearAll = () => list.set({ eq: '', etype: '', estatus: '' });
  const canDownload = (record: ReportExport) => record.status === 'completed' && record.fileDeletedAt === null;
  const menu = (record: ReportExport): RowMenuItem[] => [
    ...(canDownload(record) ? [{ label: 'تنزيل PDF', icon: Download, disabled: download.isPending, onSelect: () => download.mutate(record) }] : []),
    ...(record.status === 'failed' ? [{ label: 'إعادة محاولة التصدير', icon: RotateCcw, disabled: retry.isPending, onSelect: () => retry.mutate(record.id) }] : []),
    ...(canDownload(record) ? [{ label: 'حذف الملف', icon: Trash2, tone: 'danger' as const, separated: true, onSelect: () => { removeFile.reset(); setDeleting(record); } }] : []),
  ];
  const rows = (record: ReportExport) => (record.rowCount === null ? '—' : record.rowCount);

  return (
    <div className="space-y-4">
      {actionError ? (
        <p role="alert" className="text-sm text-danger">
          {serverErrorMessage(actionError)}
        </p>
      ) : null}

      {deleting ? (
        <ConfirmDialog
          title="حذف ملف التصدير"
          description={(
            <>
              <span>سيُحذف ملف PDF لتقرير {tabLabel(deleting.reportType)} نهائيًا، ويبقى سجل التصدير.</span>
              {removeFile.error ? <span role="alert" className="mt-2 block text-danger">{serverErrorMessage(removeFile.error)}</span> : null}
            </>
          )}
          confirmLabel="تأكيد الحذف"
          tone="danger"
          pending={removeFile.isPending}
          onConfirm={() => removeFile.mutate(deleting.id)}
          onCancel={() => setDeleting(null)}
        />
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          leading={(
            <Select
              aria-label="نوع التقرير"
              className="w-auto min-w-44 shrink-0"
              value={reportType}
              onChange={(event) => list.set({ etype: event.target.value })}
            >
              <option value="">كل التقارير</option>
              {REPORT_TABS.map((tab) => <option key={tab.type} value={tab.type}>تقرير {tab.label}</option>)}
            </Select>
          )}
          search={<SearchInput shortcut label="بحث في سجل التصديرات" placeholder="رقم التصدير أو اسم التقرير" value={values.eq} onChange={(eq) => list.set({ eq })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ estatus: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="تصدير"
        />
        <QuickViews views={[
          { key: 'failed', label: 'فشل', active: status === 'failed', onToggle: () => list.set({ estatus: status === 'failed' ? '' : 'failed' }) },
          { key: 'running', label: 'قيد التجهيز', active: status === 'processing', onToggle: () => list.set({ estatus: status === 'processing' ? '' : 'processing' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {exportsQuery.isPending ? (
          <TableSkeleton columns={5} label="جارٍ تحميل سجل التصديرات…" />
        ) : exportsQuery.isError ? (
          <EmptyState
            title="تعذر تحميل سجل التصديرات"
            description={serverErrorMessage(exportsQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void exportsQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد تصديرات مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={History} title="لا توجد تصديرات بعد" description="تُنفذ تصديرات PDF في الخلفية وتظهر هنا فور إنشائها." />
          )
        ) : (
          <div aria-busy={exportsQuery.isFetching} className={exportsQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="report" sort={sort} onSort={onSort} firstDirection="asc">التقرير</TH>
                <TH sortKey="status" sort={sort} onSort={onSort} firstDirection="asc">الحالة</TH>
                <TH sortKey="queued" sort={sort} onSort={onSort}>وقت الطلب</TH>
                <TH numeric sortKey="rows" sort={sort} onSort={onSort}>السجلات</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((record) => (
                  <TR key={record.id} data-testid={`export-${record.id}`}>
                    <TD className="font-medium">تقرير {tabLabel(record.reportType)} <span className="tabular text-muted">#{record.id}</span></TD>
                    <TD><ExportBadges record={record} /></TD>
                    <TD className="tabular whitespace-nowrap text-muted">{formatDateTime(record.queuedAt)}</TD>
                    <TD numeric>{rows(record)}</TD>
                    <TD className="w-12 text-end">
                      {menu(record).length ? <RowMenu items={menu(record)} label={`إجراءات التصدير ${record.id}`} /> : null}
                    </TD>
                  </TR>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((record) => (
                <RowCard
                  key={record.id}
                  title={<>تقرير {tabLabel(record.reportType)} <span className="tabular text-muted">#{record.id}</span></>}
                  badge={<ExportBadges record={record} />}
                  meta={<p className="text-xs text-muted tabular">{formatDateTime(record.queuedAt)}</p>}
                  aside={<p className="text-sm tabular">{rows(record)} سجل</p>}
                  {...(menu(record).length ? { actions: <RowMenu items={menu(record)} label={`إجراءات التصدير ${record.id}`} /> } : {})}
                />
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={exportsQuery.data?.meta.totalPages ?? 0}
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
}
