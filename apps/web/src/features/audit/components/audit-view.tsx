'use client';

import { useQuery } from '@tanstack/react-query';
import { Activity, Boxes, ScrollText, UserRound } from 'lucide-react';
import { Fragment, useState } from 'react';

import type { AuditActorType, AuditEventDto, AuditEventOrderBy } from '@capella/contracts';
import {
  Badge,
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
  QuickViews,
  RowCard,
  SearchInput,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { ApiError } from '@/lib/api/client';
import { useDisplayFormatters } from '@/providers/runtime-config';

import { listAuditEvents } from '../api/audit-api';
import { auditQueryKeys } from '../query-keys';

const ACTOR_LABELS: Record<AuditActorType, string> = {
  admin: 'المشرف',
  account: 'الحساب',
  employee: 'الموظف',
  system: 'النظام',
};

/** Actor type is colour-coded so a scan separates human actions from automated ones. */
const ACTOR_VARIANTS: Record<AuditActorType, 'neutral' | 'success' | 'warning'> = {
  admin: 'warning',
  account: 'warning',
  employee: 'success',
  system: 'neutral',
};

const MODULE_LABELS: Record<string, string> = {
  auth: 'المصادقة',
  attendance: 'الحضور',
  branches: 'الفروع',
  employees: 'الموظفون',
  shifts: 'الورديات',
  'weekly-day-off': 'الراحة الأسبوعية',
  payroll: 'الرواتب',
  bonuses: 'المكافآت',
  deductions: 'الخصومات',
  advances: 'السلف',
  devices: 'الأجهزة',
  reports: 'التقارير',
};

const ACTION_LABELS: Record<string, string> = {
  create: 'إنشاء',
  update: 'تعديل',
  delete: 'حذف',
  pin_reset: 'إعادة تعيين الرقم السري',
  reference_lock: 'قفل مرجع',
  convert: 'تحويل إلى يوم راحة',
  revert: 'إعادة إلى غياب',
  correct_session_times: 'تصحيح أوقات الحضور',
  correct_automatic_timeout: 'تصحيح الخروج التلقائي',
  automatic_timeout: 'خروج تلقائي',
  manual_check_in: 'حضور يدوي',
  manual_check_out: 'انصراف يدوي',
  finalize: 'إقفال الراتب',
  accelerate: 'تعجيل السلفة',
  credential_sync: 'مزامنة بيانات الدخول',
  login_succeeded: 'نجاح تسجيل الدخول',
  login_failed: 'فشل تسجيل الدخول',
  session_create: 'إنشاء جلسة',
  logout: 'تسجيل الخروج',
  session_revoke: 'إلغاء جلسة',
  pairing_create: 'بدء ربط جهاز',
  pairing_cancel: 'إلغاء ربط جهاز',
  pairing_options: 'إنشاء خيارات الربط',
  pairing_complete: 'إكمال ربط جهاز',
  replace: 'استبدال جهاز',
  revoke: 'إلغاء جهاز',
  authentication_challenge_create: 'بدء تحقق الجهاز',
  authentication_challenge_supersede: 'استبدال تحدي التحقق',
  authentication_challenge_consume: 'استهلاك تحدي التحقق',
  installation_marker_release: 'تحرير معرّف تثبيت الجهاز',
  verify: 'نجاح تحقق الجهاز',
  export_create: 'إنشاء تصدير',
  export_processing: 'بدء معالجة التصدير',
  export_failure: 'فشل التصدير',
  export_retry: 'إعادة محاولة التصدير',
  export_complete: 'اكتمال التصدير',
  export_recover: 'استعادة تصدير متوقف',
  file_delete_mark: 'بدء حذف ملف',
  file_delete_complete: 'اكتمال حذف ملف',
};

/** Destructive and failed events read as danger; creations read as success. */
const DANGER_ACTIONS = new Set([
  'delete',
  'revoke',
  'session_revoke',
  'login_failed',
  'export_failure',
  'file_delete_mark',
  'file_delete_complete',
  'pairing_cancel',
  'revert',
]);
const SUCCESS_ACTIONS = new Set([
  'create',
  'login_succeeded',
  'session_create',
  'pairing_complete',
  'verify',
  'export_complete',
  'finalize',
]);

const actionVariant = (action: string): 'neutral' | 'success' | 'danger' => {
  if (DANGER_ACTIONS.has(action)) return 'danger';
  if (SUCCESS_ACTIONS.has(action)) return 'success';
  return 'neutral';
};

/**
 * System events carry the identifier "system", which the badge already says.
 * Admin and employee identifiers are real usernames, so they still render.
 */
const redundantIdentifier = (event: AuditEventDto) =>
  !event.actorIdentifier
  || event.actorIdentifier.trim().toLowerCase() === event.actorType.toLowerCase();

const MODULE_OPTIONS = Object.entries(MODULE_LABELS);
const ACTION_OPTIONS = Object.entries(ACTION_LABELS);

const serverErrorMessage = (error: unknown): string => {
  if (error instanceof ApiError) return error.message;
  return 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

const jsonDetails = (event: AuditEventDto) => JSON.stringify({
  before: event.beforeState,
  after: event.afterState,
  relatedIds: event.relatedIds,
  ipAddress: event.ipAddress,
  userAgent: event.userAgent,
}, null, 2);

/** The log's address (D5): search, filters, sort and page. Empty sort = newest first. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'actor' | 'module' | 'action' | 'from' | 'to' | 'sort' | 'dir', string>> = {
  q: '', actor: '', module: '', action: '', from: '', to: '', sort: '', dir: '',
};
const ORDER_KEYS = ['date', 'actor', 'module', 'action', 'entity', 'request'] as const satisfies readonly AuditEventOrderBy[];

function AuditDetails({ event }: { event: AuditEventDto }) {
  return (
    <pre className="max-h-80 overflow-auto rounded-control border border-line bg-paper p-3 text-xs leading-relaxed whitespace-pre-wrap" dir="ltr">
      {jsonDetails(event)}
    </pre>
  );
}

export function AuditView() {
  const formatters = useDisplayFormatters();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const actorType = values.actor in ACTOR_LABELS ? values.actor as AuditActorType : '';
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const params = {
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(actorType ? { actorType } : {}),
    ...(values.module ? { module: values.module } : {}),
    ...(values.action ? { action: values.action } : {}),
    ...(values.from ? { dateFrom: values.from } : {}),
    ...(values.to ? { dateTo: values.to } : {}),
    ...(sort ? { orderBy: sort.key as AuditEventOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const eventsQuery = useQuery({
    queryKey: auditQueryKeys.list(params),
    queryFn: () => listAuditEvents(params),
    retry: false,
    placeholderData: (previous) => previous,
  });
  const events = eventsQuery.data?.items ?? [];
  const total = eventsQuery.data?.meta.total;

  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'التاريخ', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'actor', label: 'المنفذ', icon: UserRound, allLabel: 'كل المنفذين',
      options: Object.entries(ACTOR_LABELS).map(([value, label]) => ({ value, label })),
      value: actorType, onChange: (value) => list.set({ actor: value }),
    },
    {
      kind: 'select', key: 'module', label: 'الوحدة', icon: Boxes, allLabel: 'كل الوحدات',
      options: MODULE_OPTIONS.map(([value, label]) => ({ value, label })),
      value: values.module, onChange: (value) => list.set({ module: value }),
    },
    {
      kind: 'select', key: 'action', label: 'الإجراء', icon: Activity, allLabel: 'كل الإجراءات',
      options: ACTION_OPTIONS.map(([value, label]) => ({ value, label })),
      value: values.action, onChange: (value) => list.set({ action: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', actor: '', module: '', action: '', from: '', to: '' });
  const toggle = (event: AuditEventDto) => setExpandedId((current) => (current === event.id ? null : event.id));
  const when = (event: AuditEventDto) => formatters?.formatDateTime(event.createdAt) ?? event.createdAt;
  const actor = (event: AuditEventDto) => (
    <>
      <Badge variant={ACTOR_VARIANTS[event.actorType]}>{ACTOR_LABELS[event.actorType]}</Badge>
      {redundantIdentifier(event) ? null : <span className="mt-1 block text-xs text-muted">{event.actorIdentifier}</span>}
    </>
  );
  const actionBadge = (event: AuditEventDto) => (
    <Badge variant={actionVariant(event.action)}>{ACTION_LABELS[event.action] ?? event.action}</Badge>
  );

  return (
    <section className="space-y-6">
      <PageHeader title="سجل المراجعة" description="كل إجراء تم على النظام: من نفّذه ومتى وعلى أي سجل." />

      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في سجل المراجعة" placeholder="المنفذ أو الكيان أو المعرّف أو معرّف الطلب" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set({ actor: '', module: '', action: '', from: '', to: '' })} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="حدث"
        />
        <QuickViews views={[
          { key: 'admin', label: 'إجراءات المشرف', active: actorType === 'admin', onToggle: () => list.set({ actor: actorType === 'admin' ? '' : 'admin' }) },
          { key: 'failed-login', label: 'فشل تسجيل الدخول', active: values.action === 'login_failed', onToggle: () => list.set({ action: values.action === 'login_failed' ? '' : 'login_failed' }) },
          { key: 'delete', label: 'حذف', active: values.action === 'delete', onToggle: () => list.set({ action: values.action === 'delete' ? '' : 'delete' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {eventsQuery.isPending ? (
          <TableSkeleton columns={6} label="جارٍ تحميل سجل المراجعة…" />
        ) : eventsQuery.isError ? (
          <EmptyState
            title="تعذر تحميل سجل المراجعة"
            description={serverErrorMessage(eventsQuery.error)}
            action={(
              <Button variant="secondary" size="sm" onClick={() => void eventsQuery.refetch()}>
                إعادة المحاولة
              </Button>
            )}
          />
        ) : events.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد أحداث مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={ScrollText} title="لا توجد أحداث بعد" description="ستظهر هنا كل الإجراءات التي تتم على النظام." />
          )
        ) : (
          <div aria-busy={eventsQuery.isFetching} className={eventsQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="date" sort={sort} onSort={onSort}>التاريخ والوقت</TH>
                <TH sortKey="actor" sort={sort} onSort={onSort} firstDirection="asc">المنفذ</TH>
                <TH sortKey="module" sort={sort} onSort={onSort} firstDirection="asc">الوحدة</TH>
                <TH sortKey="action" sort={sort} onSort={onSort} firstDirection="asc">الحدث</TH>
                <TH sortKey="entity" sort={sort} onSort={onSort} firstDirection="asc">الكيان</TH>
                <TH sortKey="request" sort={sort} onSort={onSort} firstDirection="asc">معرّف الطلب</TH>
              </THead>
              <tbody>
                {events.map((auditEvent) => {
                  const expanded = expandedId === auditEvent.id;
                  return (
                    <Fragment key={auditEvent.id}>
                      <TR className="cursor-pointer" aria-expanded={expanded} onClick={() => toggle(auditEvent)}>
                        <TD className="tabular whitespace-nowrap text-muted">{when(auditEvent)}</TD>
                        <TD>{actor(auditEvent)}</TD>
                        <TD className="text-muted">{MODULE_LABELS[auditEvent.module] ?? auditEvent.module}</TD>
                        <TD>{actionBadge(auditEvent)}</TD>
                        <TD className="whitespace-nowrap">
                          <span className="text-ink">{auditEvent.entityType}</span>
                          <span className="tabular text-muted"> #{auditEvent.entityId}</span>
                        </TD>
                        <TD className="text-xs text-muted">{auditEvent.requestId ?? '—'}</TD>
                      </TR>
                      {expanded ? (
                        <tr className="border-b border-line/60 bg-surface/60">
                          <td colSpan={6} className="px-4 pb-4 pt-2"><AuditDetails event={auditEvent} /></td>
                        </tr>
                      ) : null}
                    </Fragment>
                  );
                })}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {events.map((auditEvent) => (
                <Fragment key={auditEvent.id}>
                  <RowCard
                    onSelect={() => toggle(auditEvent)}
                    title={<>{ACTION_LABELS[auditEvent.action] ?? auditEvent.action} · {MODULE_LABELS[auditEvent.module] ?? auditEvent.module}</>}
                    badge={<Badge variant={ACTOR_VARIANTS[auditEvent.actorType]}>{ACTOR_LABELS[auditEvent.actorType]}</Badge>}
                    meta={(
                      <>
                        <p className="text-xs text-muted tabular">{when(auditEvent)}</p>
                        <p className="text-xs text-muted">{auditEvent.entityType} <span className="tabular">#{auditEvent.entityId}</span>{redundantIdentifier(auditEvent) ? '' : ` · ${auditEvent.actorIdentifier}`}</p>
                      </>
                    )}
                  />
                  {expandedId === auditEvent.id ? <li><AuditDetails event={auditEvent} /></li> : null}
                </Fragment>
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={eventsQuery.data?.meta.totalPages ?? 0}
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
