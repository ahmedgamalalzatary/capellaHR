'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarX, Pencil, Plus, Trash2, Users, Wallet } from 'lucide-react';
import Link from 'next/link';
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
  RowActions,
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

import { BranchRequired } from '@/components/shell/branch-picker';
import { LoadingState } from '@/components/feedback/loading-state';
import { Notice } from '@/components/feedback/notice';
import { useCanEdit, useSession } from '@/features/auth';
import { usePageBranch } from '@/hooks/use-branches';
import { ApiError } from '@/lib/api/client';

import {
  deleteClient,
  listClientDebtInvoices,
  listClients,
  type Client,
  type ClientListItem,
  type ClientOrderBy,
} from '../api/clients-api';
import { clientQueryKeys } from '../query-keys';
import { ClientForm } from './client-form';
import { notifyError, notifySuccess } from '@/lib/notify';

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

const invoiceDate = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo',
  dateStyle: 'medium',
});

function ClientDebtInvoices({
  client,
  branchId,
  onClose,
}: {
  client: ClientListItem;
  branchId?: number;
  onClose: () => void;
}) {
  const invoices = useQuery({
    queryKey: clientQueryKeys.debtInvoices(client.id, branchId),
    queryFn: () => listClientDebtInvoices(client.id, branchId),
  });
  const name = client.fullName ?? client.phone ?? `#${client.id}`;

  return (
    <Modal title={`فواتير ${name} غير المسددة`} className="max-h-[90dvh] overflow-y-auto" onClose={onClose}>
      {invoices.isPending ? (
        <LoadingState label="جارٍ تحميل الفواتير غير المسددة…" className="py-12" />
      ) : invoices.isError ? (
        <EmptyState
          title="تعذر تحميل الفواتير غير المسددة"
          description={serverErrorMessage(invoices.error) ?? undefined}
          action={<Button variant="secondary" onClick={() => void invoices.refetch()}>إعادة المحاولة</Button>}
        />
      ) : invoices.data.items.length === 0 ? (
        <EmptyState title="لا توجد فواتير غير مسددة" />
      ) : (
        <div className="space-y-2">
          {invoices.data.items.map((invoice) => (
            <Link
              key={invoice.id}
              href={`/invoices/${invoice.id}${branchId === undefined ? '' : `?branchId=${branchId}`}`}
              className="block rounded-control border border-line p-3 transition-colors hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink/30"
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="tabular font-medium">{invoice.invoiceNumber}</p>
                  <time className="text-sm text-muted" dateTime={invoice.soldAt}>
                    {invoiceDate.format(new Date(invoice.soldAt))}
                  </time>
                </div>
                <p className="tabular font-semibold text-warning">المتبقي {invoice.balanceDue} ج.م</p>
              </div>
              <p className="tabular mt-2 text-sm text-muted">
                الإجمالي {invoice.total} ج.م · المدفوع {invoice.amountPaid} ج.م
              </p>
            </Link>
          ))}
        </div>
      )}
    </Modal>
  );
}

const formatVisit = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', dateStyle: 'medium' });

/** Everything this list keeps in the address (decision D5). An empty sort is the default order (name). */
const LIST_DEFAULTS: Readonly<Record<'q' | 'debt' | 'inactive' | 'sort' | 'dir', string>> = {
  q: '',
  debt: '',
  inactive: '',
  sort: '',
  dir: '',
};
const SEARCH_AND_FILTER_KEYS = ['q', 'debt', 'inactive'] as const;
const ORDER_KEYS: readonly ClientOrderBy[] = ['name', 'phone', 'lastVisit', 'balanceDue', 'visits', 'createdAt'];
const INACTIVE_OPTIONS = [30, 60, 90, 180].map((days) => ({ value: String(days), label: `لم يزر منذ ${days} يومًا` }));
const DEBT_OPTIONS = [
  { value: 'with_debt', label: 'عليهم مستحقات' },
  { value: 'without_debt', label: 'بدون مستحقات' },
];

const clientName = (client: ClientListItem) => client.fullName ?? client.phone ?? `#${client.id}`;

export function ClientsView() {
  const cache = useQueryClient();
  const session = useSession();
  // Reception reads only.
  const canEdit = useCanEdit();
  const { branchId, ready: branchReady } = usePageBranch();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const [createOpen, setCreateOpen] = useState(false);
  const [editing, setEditing] = useState<Client | null>(null);
  const [debtClient, setDebtClient] = useState<ClientListItem | null>(null);
  const [deleting, setDeleting] = useState<ClientListItem | null>(null);
  const [formPending, setFormPending] = useState(false);
  // Open forms belong to the branch they were opened in.
  const [scopeBranchId, setScopeBranchId] = useState(branchId);
  if (scopeBranchId !== branchId) {
    setScopeBranchId(branchId);
    setCreateOpen(false);
    setEditing(null);
  }

  const branchScope = branchId === undefined ? {} : { branchId };
  const scopeReady = session.isSuccess && branchReady;
  const debtStatus: '' | 'with_debt' | 'without_debt' = values.debt === 'with_debt' || values.debt === 'without_debt' ? values.debt : '';
  const inactiveDays = /^\d+$/.test(values.inactive) ? Number(values.inactive) : undefined;
  const orderBy = (ORDER_KEYS as readonly string[]).includes(values.sort) ? (values.sort as ClientOrderBy) : undefined;
  const orderDir: 'asc' | 'desc' = values.dir === 'desc' ? 'desc' : 'asc';
  const sort: ColumnSort | null = orderBy ? { key: orderBy, direction: orderDir } : null;
  const search = values.q.trim();
  const params = {
    page,
    pageSize: LIST_PAGE_SIZE,
    ...branchScope,
    ...(search ? { search } : {}),
    ...(debtStatus ? { debtStatus } : {}),
    ...(inactiveDays === undefined ? {} : { inactiveDays }),
    ...(orderBy ? { orderBy, orderDir } : {}),
  } as const;

  const clientsQuery = useQuery({
    queryKey: clientQueryKeys.list(params),
    queryFn: () => listClients(params),
    enabled: scopeReady,
    placeholderData: (previous) => previous,
  });

  const items = clientsQuery.data?.items ?? [];
  const total = clientsQuery.data?.meta.total;
  const totalPages = clientsQuery.data?.meta.totalPages ?? 0;

  const openCreate = () => { setCreateOpen(true); setEditing(null); };

  const removal = useMutation({
    mutationFn: (id: number) => deleteClient(id, branchId),
    onSuccess: async () => {
      await cache.invalidateQueries({ queryKey: clientQueryKeys.all });
      notifySuccess('تم حذف العميل.');
    },
    onError: (cause: unknown) => {
      const message = cause instanceof ApiError ? cause.message : 'تعذر حذف العميل.';
      notifyError(cause, message);
    },
  });

  const filters: FilterDef[] = [
    {
      kind: 'select', key: 'debt', label: 'المستحقات', icon: Wallet, allLabel: 'كل العملاء',
      options: DEBT_OPTIONS, value: debtStatus, onChange: (value) => list.set({ debt: value }),
    },
    {
      kind: 'select', key: 'inactive', label: 'آخر زيارة', icon: CalendarX, allLabel: 'أي وقت',
      options: INACTIVE_OPTIONS, value: inactiveDays === undefined ? '' : String(inactiveDays),
      onChange: (value) => list.set({ inactive: value }),
    },
  ];
  const clearAll = () => list.reset(SEARCH_AND_FILTER_KEYS);
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const quickViews = [
    {
      key: 'debt', label: 'عليهم مستحقات', active: debtStatus === 'with_debt',
      onToggle: () => list.set(debtStatus === 'with_debt' ? { debt: '' } : { debt: 'with_debt', sort: 'balanceDue', dir: 'desc' }),
    },
    {
      key: 'inactive', label: 'لم يزوروا منذ 60 يومًا', active: inactiveDays === 60,
      onToggle: () => list.set(inactiveDays === 60 ? { inactive: '' } : { inactive: '60', sort: 'lastVisit', dir: 'asc' }),
    },
  ];
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });

  const debtBadge = (client: ClientListItem) => (Number(client.balanceDue) > 0 ? (
    <button
      type="button"
      aria-label={`عرض الفواتير غير المسددة ل${clientName(client)}`}
      className="rounded-full"
      onClick={() => setDebtClient(client)}
    >
      <Badge variant="danger" className="cursor-pointer tabular hover:opacity-80">{client.balanceDue} ج.م</Badge>
    </button>
  ) : <span className="text-muted">—</span>);
  const rowActions = (client: ClientListItem) => (canEdit ? (
    <RowActions>
      <Button
        variant="secondary"
        size="sm"
        disabled={formPending}
        aria-label={`تعديل ${clientName(client)}`}
        onClick={() => { setEditing(client); setCreateOpen(false); }}
      >
        <Pencil className="size-4" aria-hidden />
        تعديل
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={formPending || removal.isPending || Number(client.balanceDue) > 0}
        title={Number(client.balanceDue) > 0 ? 'لا يمكن حذف عميل عليه مستحقات' : 'حذف العميل'}
        aria-label={`حذف ${clientName(client)}`}
        onClick={() => setDeleting(client)}
      >
        <Trash2 className="size-4" aria-hidden />
      </Button>
    </RowActions>
  ) : null);
  const addButton = canEdit ? (
    <Button disabled={!scopeReady || formPending} onClick={openCreate}>
      <Plus className="size-4" aria-hidden />
      إضافة عميل
    </Button>
  ) : null;

  return (
    <section className="space-y-4">
      <PageHeader
        title="العملاء"
        description={canEdit ? 'عملاء الفرع: البحث والمستحقات وآخر زيارة، والإضافة والتعديل.' : 'البحث في عملاء الفرع ومستحقاتهم.'}
        {...(addButton ? { actions: addButton } : {})}
      />

      {!scopeReady ? null : (
        <div className="space-y-3">
          <ListToolbar
            search={(
              <SearchInput
                shortcut
                label="بحث في العملاء"
                placeholder="اسم العميل أو رقم هاتفه"
                value={values.q}
                onChange={(q) => list.set({ q })}
                className="basis-60"
              />
            )}
            filter={(
              <FilterMenu
                filters={filters}
                onReset={() => list.reset(['debt', 'inactive'])}
                {...(total === undefined ? {} : { resultCount: total })}
              />
            )}
            count={total}
            noun="عميل"
          />
          <QuickViews views={quickViews} />
          <FilterTags tags={tags} onClearAll={clearAll} />
        </div>
      )}

      {createOpen ? (
        <Modal title="إضافة عميل" className="max-h-[90dvh] overflow-y-auto" onClose={() => !formPending && setCreateOpen(false)}>
          <ClientForm {...branchScope} onDone={() => setCreateOpen(false)} onCancel={() => setCreateOpen(false)} onPendingChange={setFormPending} />
        </Modal>
      ) : null}

      {editing ? (
        <Modal title="تعديل عميل" className="max-h-[90dvh] overflow-y-auto" onClose={() => !formPending && setEditing(null)}>
          <ClientForm
            client={editing}
            {...branchScope}
            onDone={() => setEditing(null)}
            onCancel={() => setEditing(null)}
            onPendingChange={setFormPending}
          />
        </Modal>
      ) : null}

      {debtClient ? (
        <ClientDebtInvoices
          client={debtClient}
          {...(branchId === undefined ? {} : { branchId })}
          onClose={() => setDebtClient(null)}
        />
      ) : null}

      {clientsQuery.isError ? (
        <Notice tone="danger" role="alert">
          <p>{serverErrorMessage(clientsQuery.error) ?? 'تعذر تحميل العملاء.'}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void clientsQuery.refetch()}>إعادة المحاولة</Button>
        </Notice>
      ) : null}

      <Card className="overflow-hidden">
        {!branchReady ? (
          <BranchRequired what="العملاء" />
        ) : !scopeReady || clientsQuery.isPending ? (
          <TableSkeleton columns={5} label="جارٍ تحميل العملاء…" />
        ) : items.length === 0 ? (
          clientsQuery.isError ? null : tags.length ? (
            <ListEmpty variant="filtered" title="لا يوجد عميل مطابق" onClear={clearAll} />
          ) : (
            <ListEmpty
              variant="empty"
              icon={Users}
              title="لا يوجد عملاء بعد"
              description={canEdit ? 'أضف أول عميل لهذا الفرع.' : 'سيظهر العملاء هنا عند تسجيلهم.'}
              action={addButton}
            />
          )
        ) : (
          <div aria-busy={clientsQuery.isFetching} className={clientsQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="name" sort={sort} onSort={onSort} firstDirection="asc">العميل</TH>
                <TH sortKey="phone" sort={sort} onSort={onSort} firstDirection="asc">الهاتف</TH>
                <TH sortKey="lastVisit" sort={sort} onSort={onSort}>آخر زيارة</TH>
                <TH sortKey="visits" sort={sort} onSort={onSort} numeric>الزيارات</TH>
                <TH sortKey="balanceDue" sort={sort} onSort={onSort} numeric>المستحق</TH>
                {canEdit ? <TH><span className="sr-only">إجراءات</span></TH> : null}
              </THead>
              <tbody>
                {items.map((client) => (
                  <TR key={client.id}>
                    <TD className="font-medium">{client.fullName ?? <span className="text-muted">بدون اسم</span>}</TD>
                    <TD className="tabular"><span dir="ltr">{client.phone ?? '—'}</span></TD>
                    <TD>{client.lastVisitAt ? formatVisit.format(new Date(client.lastVisitAt)) : <span className="text-muted">لم يزر بعد</span>}</TD>
                    <TD numeric>{client.visitCount}</TD>
                    <TD numeric>{debtBadge(client)}</TD>
                    {canEdit ? <TD>{rowActions(client)}</TD> : null}
                  </TR>
                ))}
              </tbody>
            </DataTable>

            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((client) => (
                <RowCard
                  key={client.id}
                  title={client.fullName ?? <span className="text-muted">بدون اسم</span>}
                  badge={Number(client.balanceDue) > 0 ? debtBadge(client) : null}
                  meta={(
                    <>
                      {client.phone ? <p className="tabular text-ink"><span dir="ltr">{client.phone}</span></p> : null}
                      <p className="text-xs text-muted">
                        {client.lastVisitAt ? `آخر زيارة ${formatVisit.format(new Date(client.lastVisitAt))}` : 'لم يزر بعد'}
                        {client.visitCount ? ` · ${client.visitCount} زيارة` : ''}
                      </p>
                    </>
                  )}
                  {...(canEdit ? { actions: rowActions(client) } : {})}
                />
              ))}
            </ul>

            <SmartPagination
              page={page}
              totalPages={totalPages}
              onPage={list.setPage}
              {...(total === undefined ? {} : {
                summary: (
                  <span className="tabular">
                    {(page - 1) * LIST_PAGE_SIZE + 1}–{Math.min(page * LIST_PAGE_SIZE, total)} من {total}
                  </span>
                ),
              })}
            />
          </div>
        )}
      </Card>
      {deleting ? (
        <ConfirmDialog
          title="حذف العميل"
          description={`سيُحذف ${clientName(deleting)} نهائيًا.`}
          confirmLabel="تأكيد الحذف"
          tone="danger"
          pending={removal.isPending}
          onConfirm={() => {
            removal.mutate(deleting.id, { onSettled: () => setDeleting(null) });
          }}
          onCancel={() => setDeleting(null)}
        />
      ) : null}
    </section>
  );
}
