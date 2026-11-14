'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CircleDot, Copy, History, Link2, Plus, Smartphone, X } from 'lucide-react';
import QRCode from 'qrcode';
import { Fragment, useEffect, useState } from 'react';

import {
  Badge,
  Button,
  Card,
  type ColumnSort,
  ConfirmDialog,
  DataTable,
  EmptyState,
  Field,
  type FilterDef,
  FilterMenu,
  FilterTags,
  filterTags,
  Input,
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
  Select,
  SmartPagination,
  TableSkeleton,
  TD,
  TH,
  THead,
  TR,
  useListState,
} from '@capella/ui';

import { ApiError } from '@/lib/api/client';
import { fetchAllPages } from '@/lib/api/fetch-all';
import { notifyError, notifySuccess } from '@/lib/notify';
import { useDisplayFormatters } from '@/providers/runtime-config';

import { listBranches } from '../../branches/api/branches-api';
import { branchQueryKeys } from '../../branches/query-keys';
import { listEmployees } from '../../employees/api/employees-api';
import { employeeQueryKeys } from '../../employees/query-keys';
import {
  cancelPairing,
  createPairing,
  getDeviceHistory,
  listDevices,
  revokeDevice,
  type Device,
  type DeviceAssignmentType,
  type DeviceOrderBy,
  type DeviceStatus,
  type PairingRequest,
} from '../api/devices-api';
import { deviceQueryKeys } from '../query-keys';

// Backend event codes stay stable while the frontend owns their Arabic presentation.
const EVENT_LABELS: Record<'paired' | 'verified' | 'revoked', string> = {
  paired: 'تم الربط',
  verified: 'تم التحقق',
  revoked: 'تم الإلغاء',
};

const serverErrorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

interface AssignmentOptions {
  employees: { id: number; label: string }[];
  branches: { id: number; label: string }[];
}

function PairingQr({ link }: { link: string }) {
  const [svg, setSvg] = useState('');

  useEffect(() => {
    let cancelled = false;
    QRCode.toString(link, { type: 'svg', margin: 1, width: 192 })
      .then((markup) => {
        if (!cancelled) setSvg(markup);
      })
      .catch(() => {
        if (!cancelled) setSvg('');
      });
    return () => {
      cancelled = true;
    };
  }, [link]);

  return (
    <div
      data-testid="pairing-qr"
      className="mx-auto w-48 max-w-full [&_svg]:h-auto [&_svg]:w-full"
      // qrcode emits a self-contained inline SVG built only from our own link.
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

function PairingCard({ options, onDone, onPairingCreated }: { options: AssignmentOptions; onDone: () => void; onPairingCreated: () => void }) {
  const [assignmentType, setAssignmentType] = useState<DeviceAssignmentType>('employee');
  const [assignmentId, setAssignmentId] = useState('');
  const [pairing, setPairing] = useState<PairingRequest | null>(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: (input: { assignmentType: DeviceAssignmentType; assignmentId: number }) =>
      createPairing(input),
    onSuccess: (created) => { setPairing(created); onPairingCreated(); notifySuccess('تم إنشاء رابط الربط.'); },
    onError: (error: unknown) => notifyError(error),
  });

  const cancel = useMutation({
    mutationFn: (id: number) => cancelPairing(id),
    onSuccess: () => {
      setPairing(null);
      notifySuccess('تم إلغاء رابط الربط.');
      onDone();
    },
    onError: (error: unknown) => notifyError(error),
  });

  const candidates = assignmentType === 'employee' ? options.employees : options.branches;
  const pairingLink = pairing
    ? `${typeof window === 'undefined' ? '' : window.location.origin}/pair/${pairing.pairingToken}`
    : null;

  const copyLink = async () => {
    if (!pairingLink) return;
    try {
      await navigator.clipboard.writeText(pairingLink);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <>
      {pairingLink ? (
          <div className="space-y-4">
            <p className="text-sm font-medium">
              افتح هذا الرابط على الهاتف المطلوب ربطه. الرابط صالح لاستخدام واحد فقط ولن يُعرض مرة أخرى.
            </p>
            <PairingQr link={pairingLink} />
            <Field label="رابط الربط" htmlFor="pairing-link">
              <Input id="pairing-link" readOnly value={pairingLink} />
            </Field>
            {cancel.error ? (
              <p role="alert" className="text-sm text-danger">
                {serverErrorMessage(cancel.error)}
              </p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="secondary" size="sm" onClick={() => void copyLink()}>
                <Copy className="size-4" aria-hidden />
                {copied ? 'تم النسخ' : 'نسخ الرابط'}
              </Button>
              <Button
                type="button"
                variant="danger"
                size="sm"
                disabled={cancel.isPending}
                onClick={() => pairing && cancel.mutate(pairing.id)}
              >
                <X className="size-4" aria-hidden />
                إلغاء طلب الربط
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={onDone}>
                تم
              </Button>
            </div>
          </div>
        ) : (
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              const id = Number(assignmentId);
              if (!Number.isInteger(id) || id <= 0) return;
              create.mutate({ assignmentType, assignmentId: id });
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="نوع التعيين" htmlFor="pairing-type" required>
                <Select
                  id="pairing-type"
                  value={assignmentType}
                  onChange={(event) => {
                    setAssignmentType(event.target.value as DeviceAssignmentType);
                    setAssignmentId('');
                  }}
                >
                  <option value="employee">هاتف موظف شخصي</option>
                  <option value="branch">هاتف فرع مشترك</option>
                </Select>
              </Field>
              <Field label="التعيين" htmlFor="pairing-assignment" required>
                <Select
                  id="pairing-assignment"
                  value={assignmentId}
                  onChange={(event) => setAssignmentId(event.target.value)}
                >
                  <option value="" disabled>
                    {assignmentType === 'employee' ? 'اختر الموظف…' : 'اختر الفرع…'}
                  </option>
                  {candidates.map((candidate) => (
                    <option key={candidate.id} value={candidate.id}>
                      {candidate.label}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
            {create.error ? (
              <p role="alert" className="text-sm text-danger">
                {serverErrorMessage(create.error)}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" disabled={create.isPending || assignmentId === ''}>
                <Link2 className="size-4" aria-hidden />
                إنشاء طلب الربط
              </Button>
              <Button type="button" variant="ghost" disabled={create.isPending} onClick={onDone}>
                إلغاء
              </Button>
            </div>
          </form>
        )}
    </>
  );
}

function DeviceHistory({ deviceId }: { deviceId: number }) {
  const formatters = useDisplayFormatters();
  const historyQuery = useQuery({
    queryKey: deviceQueryKeys.history(deviceId),
    queryFn: () => getDeviceHistory(deviceId),
  });

  return (
    <>
      <p className="mb-2 text-sm font-medium">سجل الجهاز</p>
      {historyQuery.isPending ? (
        <p className="text-sm text-muted">جارٍ تحميل السجل…</p>
      ) : historyQuery.isError ? (
        <p className="text-sm text-danger">{serverErrorMessage(historyQuery.error)}</p>
      ) : historyQuery.data.length === 0 ? (
        <p className="text-sm text-muted">لا توجد أحداث مسجلة.</p>
      ) : (
        <ul className="space-y-1 text-sm">
          {historyQuery.data.map((entry, index) => (
            <li key={index} className="flex items-center gap-2">
              <span className="font-medium">{EVENT_LABELS[entry.event]}</span>
              <span className="tabular text-muted">{formatters?.formatDateTime(entry.createdAt) ?? '—'}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const STATUS_LABELS: Record<DeviceStatus, string> = { active: 'نشط', revoked: 'ملغي' };
const TYPE_LABELS: Record<DeviceAssignmentType, string> = { employee: 'هاتف موظف', branch: 'هاتف فرع' };
/** The list's address (D5): search, filters, sort and page. Empty sort = pairing order. */
const LIST_DEFAULTS: Readonly<Record<'q' | 'status' | 'type' | 'branch' | 'from' | 'to' | 'sort' | 'dir', string>> = {
  q: '', status: '', type: '', branch: '', from: '', to: '', sort: '', dir: '',
};
const ORDER_KEYS: readonly DeviceOrderBy[] = ['assignment', 'type', 'status', 'paired', 'lastUsed'];
const FILTER_RESET = { status: '', type: '', branch: '', from: '', to: '' } as const;

function DeviceStatusBadge({ device }: { device: Device }) {
  return device.status === 'active' ? <Badge variant="success">نشط</Badge> : <Badge variant="neutral">ملغي</Badge>;
}

export function DevicesView() {
  const formatters = useDisplayFormatters();
  const queryClient = useQueryClient();
  const list = useListState(LIST_DEFAULTS);
  const { values, page } = list;
  const statusFilter = values.status in STATUS_LABELS ? values.status as DeviceStatus : '';
  const typeFilter = values.type in TYPE_LABELS ? values.type as DeviceAssignmentType : '';
  const branchFilter = /^\d+$/.test(values.branch) ? Number(values.branch) : undefined;
  const dir: 'asc' | 'desc' | undefined = values.dir === 'asc' || values.dir === 'desc' ? values.dir : undefined;
  const sort: ColumnSort | null = (ORDER_KEYS as readonly string[]).includes(values.sort) && dir
    ? { key: values.sort, direction: dir } : null;
  const onSort = (next: ColumnSort | null) => list.set(next ? { sort: next.key, dir: next.direction } : { sort: '', dir: '' });
  const [pairingOpen, setPairingOpen] = useState(false);
  const [pairingCreated, setPairingCreated] = useState(false);
  const [revoking, setRevoking] = useState<Device | null>(null);
  const [historyId, setHistoryId] = useState<number | null>(null);

  const params = {
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(typeFilter ? { assignmentType: typeFilter } : {}),
    ...(values.q.trim() ? { search: values.q.trim() } : {}),
    ...(branchFilter === undefined ? {} : { branchId: branchFilter }),
    ...(values.from ? { dateFrom: values.from } : {}),
    ...(values.to ? { dateTo: values.to } : {}),
    ...(sort ? { orderBy: sort.key as DeviceOrderBy, orderDir: sort.direction } : {}),
    page,
    pageSize: LIST_PAGE_SIZE,
  };
  const devicesQuery = useQuery({
    queryKey: deviceQueryKeys.list(params),
    queryFn: () => listDevices(params),
    placeholderData: (previous) => previous,
  });

  const employeesQuery = useQuery({
    queryKey: employeeQueryKeys.options(),
    queryFn: () =>
      fetchAllPages((optionsPage) => listEmployees({ page: optionsPage, status: 'all' })),
  });
  const branchesQuery = useQuery({
    queryKey: branchQueryKeys.options(),
    queryFn: () => fetchAllPages((optionsPage) => listBranches({ page: optionsPage })),
  });

  const options: AssignmentOptions = {
    employees: (employeesQuery.data ?? []).map((employee) => ({
      id: employee.id,
      label: employee.fullName,
    })),
    branches: (branchesQuery.data ?? []).map((branch) => ({
      id: branch.id,
      label: branch.name,
    })),
  };

  const assignmentLabel = (device: Device) => device.assignmentName ??
    (device.assignmentType === 'employee'
      ? options.employees.find((candidate) => candidate.id === device.assignmentId)
      : options.branches.find((candidate) => candidate.id === device.assignmentId)
    )?.label ?? `#${device.assignmentId}`;

  const revocation = useMutation({
    mutationFn: revokeDevice,
    onSuccess: async () => {
      setRevoking(null);
      notifySuccess('تم إلغاء الجهاز.');
      await queryClient.invalidateQueries({ queryKey: deviceQueryKeys.all });
    },
    onError: (error: unknown) => notifyError(error),
  });

  const items = devicesQuery.data?.items ?? [];
  const total = devicesQuery.data?.meta.total;
  const filters: FilterDef[] = [
    {
      kind: 'date-range', key: 'date', label: 'تاريخ الربط', allLabel: 'كل التواريخ',
      from: values.from, to: values.to, onChange: (from, to) => list.set({ from, to }),
    },
    {
      kind: 'select', key: 'branch', label: 'الفرع', icon: Building2, allLabel: 'كل الفروع',
      options: options.branches.map((branch) => ({ value: String(branch.id), label: branch.label })),
      value: branchFilter === undefined ? '' : String(branchFilter), onChange: (value) => list.set({ branch: value }),
    },
    {
      kind: 'select', key: 'status', label: 'الحالة', icon: CircleDot, allLabel: 'كل الحالات',
      options: Object.entries(STATUS_LABELS).map(([value, label]) => ({ value, label })),
      value: statusFilter, onChange: (value) => list.set({ status: value }),
    },
    {
      kind: 'select', key: 'type', label: 'النوع', icon: Smartphone, allLabel: 'كل الأنواع',
      options: Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
      value: typeFilter, onChange: (value) => list.set({ type: value }),
    },
  ];
  const tags = filterTags(filters, { value: values.q, onClear: () => list.set({ q: '' }) });
  const clearAll = () => list.set({ q: '', ...FILTER_RESET });
  const toggleHistory = (device: Device) => setHistoryId((current) => (current === device.id ? null : device.id));
  const menu = (device: Device): RowMenuItem[] => [
    { label: 'سجل الجهاز', icon: History, onSelect: () => toggleHistory(device) },
    ...(device.status === 'active'
      ? [{ label: 'إلغاء التسجيل', icon: X, tone: 'danger' as const, separated: true, onSelect: () => { revocation.reset(); setRevoking(device); } }]
      : []),
  ];
  const when = (value: string | null) => (value ? formatters?.formatDateTime(value) ?? '—' : '—');

  return (
    <section className="space-y-6">
      <PageHeader
        title="الأجهزة"
        description="هواتف الموظفين وهواتف الفروع المربوطة لتسجيل الحضور."
        actions={(
          <Button onClick={() => { setPairingCreated(false); setPairingOpen(true); }}>
            <Plus className="size-4" aria-hidden />
            ربط جهاز جديد
          </Button>
        )}
      />

      {pairingOpen ? (
        <Modal title="ربط جهاز جديد" className="max-h-[90dvh] max-w-xl overflow-y-auto" onClose={() => { if (!pairingCreated) setPairingOpen(false); }}>
          <PairingCard options={options} onPairingCreated={() => setPairingCreated(true)} onDone={() => { setPairingCreated(false); setPairingOpen(false); }} />
        </Modal>
      ) : null}

      {revoking ? (
        <ConfirmDialog
          title="إلغاء تسجيل الجهاز"
          description={(
            <>
              <span>لن يتمكن {revoking.assignmentType === 'employee' ? 'هاتف' : 'هاتف فرع'} {assignmentLabel(revoking)} من تسجيل الحضور بعد الإلغاء، ويلزم ربطه من جديد.</span>
              {revocation.error ? <span role="alert" className="mt-2 block text-danger">{serverErrorMessage(revocation.error)}</span> : null}
            </>
          )}
          confirmLabel="تأكيد الإلغاء"
          tone="danger"
          pending={revocation.isPending}
          onConfirm={() => revocation.mutate(revoking.id)}
          onCancel={() => setRevoking(null)}
        />
      ) : null}

      <div className="space-y-3">
        <ListToolbar
          search={<SearchInput shortcut label="بحث في الأجهزة" placeholder="الموظف أو الفرع أو المتصفح" value={values.q} onChange={(q) => list.set({ q })} className="basis-64" />}
          filter={<FilterMenu filters={filters} onReset={() => list.set(FILTER_RESET)} {...(total === undefined ? {} : { resultCount: total })} />}
          count={total}
          noun="جهاز"
        />
        <QuickViews views={[
          { key: 'active', label: 'النشطة', active: statusFilter === 'active', onToggle: () => list.set({ status: statusFilter === 'active' ? '' : 'active' }) },
          { key: 'branch', label: 'هواتف الفروع', active: typeFilter === 'branch', onToggle: () => list.set({ type: typeFilter === 'branch' ? '' : 'branch' }) },
        ]} />
        <FilterTags tags={tags} onClearAll={clearAll} />
      </div>

      <Card className="overflow-hidden">
        {devicesQuery.isPending ? (
          <TableSkeleton columns={7} label="جارٍ تحميل الأجهزة…" />
        ) : devicesQuery.isError ? (
          <EmptyState
            title="تعذر تحميل الأجهزة"
            description={serverErrorMessage(devicesQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void devicesQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : items.length === 0 ? (
          tags.length ? (
            <ListEmpty variant="filtered" title="لا توجد أجهزة مطابقة" onClear={clearAll} />
          ) : (
            <ListEmpty variant="empty" icon={Smartphone} title="لا توجد أجهزة مسجلة بعد" description="ابدأ بإنشاء طلب ربط لهاتف موظف أو فرع." />
          )
        ) : (
          <div aria-busy={devicesQuery.isFetching} className={devicesQuery.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <DataTable className="hidden lg:block">
              <THead>
                <TH sortKey="assignment" sort={sort} onSort={onSort} firstDirection="asc">التعيين</TH>
                <TH sortKey="type" sort={sort} onSort={onSort} firstDirection="asc">النوع</TH>
                <TH sortKey="status" sort={sort} onSort={onSort} firstDirection="asc">الحالة</TH>
                <TH>المتصفح</TH>
                <TH sortKey="paired" sort={sort} onSort={onSort}>تاريخ الربط</TH>
                <TH sortKey="lastUsed" sort={sort} onSort={onSort}>آخر استخدام</TH>
                <TH><span className="sr-only">إجراءات</span></TH>
              </THead>
              <tbody>
                {items.map((device) => (
                  <Fragment key={device.id}>
                    <TR className="cursor-pointer" aria-expanded={historyId === device.id} onClick={() => toggleHistory(device)}>
                      <TD className="font-medium">{assignmentLabel(device)}</TD>
                      <TD className="text-muted">{TYPE_LABELS[device.assignmentType]}</TD>
                      <TD><DeviceStatusBadge device={device} /></TD>
                      <TD className="text-muted">{device.browser} — {device.platform}</TD>
                      <TD className="tabular whitespace-nowrap">{when(device.pairedAt)}</TD>
                      <TD className="tabular whitespace-nowrap text-muted">{when(device.lastUsedAt)}</TD>
                      <TD className="w-12 text-end" onClick={(event) => event.stopPropagation()}>
                        <RowMenu items={menu(device)} label={`إجراءات جهاز ${assignmentLabel(device)}`} />
                      </TD>
                    </TR>
                    {historyId === device.id ? (
                      <tr className="border-b border-line/60 bg-surface/60">
                        <td colSpan={7} className="px-4 py-3"><DeviceHistory deviceId={device.id} /></td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </DataTable>
            <ul className="grid grid-cols-1 gap-2 p-2 lg:hidden">
              {items.map((device) => (
                <Fragment key={device.id}>
                  <RowCard
                    onSelect={() => toggleHistory(device)}
                    title={assignmentLabel(device)}
                    badge={<DeviceStatusBadge device={device} />}
                    meta={(
                      <>
                        <p className="text-xs text-muted">{TYPE_LABELS[device.assignmentType]} · {device.browser} — {device.platform}</p>
                        <p className="text-xs text-muted tabular">آخر استخدام {when(device.lastUsedAt)}</p>
                      </>
                    )}
                    actions={<RowMenu items={menu(device)} label={`إجراءات جهاز ${assignmentLabel(device)}`} />}
                  />
                  {historyId === device.id ? (
                    <li className="rounded-card border border-line bg-paper p-4"><DeviceHistory deviceId={device.id} /></li>
                  ) : null}
                </Fragment>
              ))}
            </ul>
            <SmartPagination
              page={page}
              totalPages={devicesQuery.data?.meta.totalPages ?? 0}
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
