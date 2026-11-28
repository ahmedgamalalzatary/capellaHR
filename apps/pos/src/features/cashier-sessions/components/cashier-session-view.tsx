'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, Clock3, LockOpen, ShoppingCart, UserRound } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Badge, Button, buttonVariants, Card, CardContent, CardHeader, CardTitle, ConfirmDialog, EmptyState, PageHeader } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { FieldError, Notice } from '@/components/feedback/notice';
import { useSession } from '@/features/auth';
import { BranchRequired } from '@/components/shell/branch-picker';
import { usePageBranch } from '@/hooks/use-branches';
import { ApiError } from '@/lib/api/client';
import { notifyError, notifySuccess } from '@/lib/notify';

import {
  closeCashierSession,
  getCashierSessionSummary,
  getCurrentCashierSession,
  openCashierSession,
  recoveryCloseCashierSession,
} from '../api/cashier-sessions-api';
import { cashierSessionQueryKeys } from '../query-keys';
import { AdminOpenShiftDialog } from './admin-open-shift-dialog';
import { RecoveryCloseDialog } from './recovery-close-dialog';
import { ShiftHistoryView } from './shift-history-view';
import { cashLeftInDrawer, formatShiftMoney, ShiftMoney } from './shift-money';

const formatCairoDateTime = (value: string) => new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo',
  dateStyle: 'medium',
  timeStyle: 'short',
}).format(new Date(value));

const errorMessage = (error: unknown): string | null => {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

function SessionFact({
  icon: Icon,
  label,
  children,
}: {
  icon: typeof Clock3;
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="rounded-control border border-line bg-surface/60 px-3 py-2.5">
      <dt className="flex items-center gap-1.5 text-xs text-muted">
        <Icon className="size-3.5 shrink-0" aria-hidden />
        {label}
      </dt>
      <dd className="mt-1 truncate text-sm font-medium text-ink">{children}</dd>
    </div>
  );
}

/** The till's shift: open it, watch its money, close it. */
export function CashierSessionView() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const authQuery = useSession();
  const actor = authQuery.data?.actor;
  const isAdmin = actor?.type === 'admin';
  const isCashier = actor?.type === 'cashier';
  // The admin follows the branch picked in the top bar, like on every other page.
  const { branchId: selectedBranchId } = usePageBranch();
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [recoveryOpen, setRecoveryOpen] = useState(false);

  const currentKey = cashierSessionQueryKeys.current(isAdmin ? selectedBranchId : undefined);
  const currentQuery = useQuery({
    queryKey: currentKey,
    queryFn: () => getCurrentCashierSession(isAdmin ? selectedBranchId : undefined),
    enabled: isCashier || (isAdmin && selectedBranchId !== undefined),
  });

  // The same read the history uses, polled while the page is open so the till
  // sees its own money move. There is no second code path for "live".
  const summaryQuery = useQuery({
    queryKey: cashierSessionQueryKeys.summary(currentQuery.data?.id ?? 0),
    queryFn: () => getCashierSessionSummary(currentQuery.data!.id),
    enabled: currentQuery.data != null,
    refetchInterval: 30_000,
  });

  const openMutation = useMutation({
    mutationFn: (input?: { branchId: number }) => openCashierSession(input),
    onSuccess: (openedSession) => {
      setConfirmOpen(false);
      // An Admin may open a branch other than the one on screen; cache it under its own.
      queryClient.setQueryData(
        cashierSessionQueryKeys.current(isAdmin ? openedSession.branchId : undefined),
        openedSession,
      );
      notifySuccess('تم فتح الوردية.');
    },
    onError: async (error: unknown) => {
      if (error instanceof ApiError && error.code === 'ERP_CASHIER_SESSION_ALREADY_OPEN') {
        await currentQuery.refetch();
        setConfirmOpen(false);
      } else notifyError(error, 'تعذر فتح الوردية.');
    },
  });

  const closeMutation = useMutation({
    mutationFn: closeCashierSession,
    onSuccess: (closedSession) => {
      setConfirmClose(false);
      queryClient.setQueryData(currentKey, null);
      notifySuccess('تم إغلاق الوردية.');
      router.push(`/cashier-sessions/${closedSession.id}/report`);
    },
    onError: async (error: unknown) => {
      if (error instanceof ApiError && (
        error.code === 'ERP_CASHIER_SESSION_NOT_OPEN'
        || error.code === 'ERP_CASHIER_SESSION_NOT_OWNER'
      )) {
        await currentQuery.refetch();
        setConfirmClose(false);
      } else notifyError(error, 'تعذر إغلاق الوردية.');
    },
  });

  const recoveryMutation = useMutation({
    mutationFn: ({ sessionId, reason }: { sessionId: number; reason: string }) => (
      recoveryCloseCashierSession(sessionId, { reason })
    ),
    onSuccess: () => {
      setRecoveryOpen(false);
      queryClient.setQueryData(currentKey, null);
      notifySuccess('تم إغلاق الوردية.');
    },
    onError: async (error: unknown) => {
      if (error instanceof ApiError && error.code === 'ERP_CASHIER_SESSION_ALREADY_CLOSED') {
        await currentQuery.refetch();
        setRecoveryOpen(false);
      } else notifyError(error, 'تعذر إغلاق الوردية.');
    },
  });

  const session = currentQuery.data;
  const actionError = errorMessage(
    openMutation.error ?? closeMutation.error ?? recoveryMutation.error,
  );
  const unfinishedServices = closeMutation.error instanceof ApiError
    && closeMutation.error.code === 'ERP_CASHIER_SESSION_UNFINISHED_SERVICES';
  const unresolvedBookings = closeMutation.error instanceof ApiError
    && closeMutation.error.code === 'ERP_CASHIER_SESSION_UNRESOLVED_BOOKINGS';
  const ownsSession = isCashier
    && session !== null
    && session !== undefined
    && session.openedByAccountId === actor.accountId;

  return (
    <section className="space-y-6">
      <PageHeader
        title="وردية الكاشير"
        description="فتح الوردية ومتابعة مالكها وإغلاقها بأمان."
        {...(ownsSession ? {
          actions: (
            <Link href="/sales" className={buttonVariants({ size: 'lg' })}>
              <ShoppingCart className="size-5" aria-hidden />
              بيع جديد
            </Link>
          ),
        } : (isCashier || (isAdmin && selectedBranchId !== undefined)) && session === null ? {
          actions: (
            <Button size="lg" disabled={openMutation.isPending} onClick={() => setConfirmOpen(true)}>
              <LockOpen className="size-5" aria-hidden />
              فتح الوردية
            </Button>
          ),
        } : {})}
      />

      <div className="max-w-3xl">
      {!isAdmin && !isCashier ? (
        <Card className="shadow-card">
          <LoadingState label="جارٍ تحميل بيانات الحساب…" />
        </Card>
      ) : isAdmin && selectedBranchId === undefined ? (
        <Card>
          <BranchRequired what="وردية الكاشير" />
        </Card>
      ) : currentQuery.isPending ? (
        <Card className="shadow-card">
          <LoadingState label="جارٍ تحميل الوردية…" />
        </Card>
      ) : currentQuery.isError ? (
        <Card className="shadow-card">
          <EmptyState
            title="تعذر تحميل الوردية"
            description={errorMessage(currentQuery.error) ?? undefined}
            action={(
              <Button variant="secondary" size="sm" onClick={() => void currentQuery.refetch()}>
                إعادة المحاولة
              </Button>
            )}
          />
        </Card>
      ) : session ? (
        <Card className="shadow-card">
          <CardHeader className="flex flex-row items-center justify-between gap-3">
            <CardTitle>الوردية الحالية</CardTitle>
            <Badge variant="success">مفتوحة</Badge>
          </CardHeader>
          <CardContent className="space-y-4 p-5">
            <dl className="grid gap-2 sm:grid-cols-3">
              <SessionFact icon={Building2} label="الفرع">{session.branchName}</SessionFact>
              <SessionFact icon={UserRound} label="فتحها">{session.openedByUsername}</SessionFact>
              <SessionFact icon={Clock3} label="وقت الفتح — القاهرة">
                <time dateTime={session.openedAt}>{formatCairoDateTime(session.openedAt)}</time>
              </SessionFact>
            </dl>

            {summaryQuery.data ? (
              <>
                <section
                  aria-label="المتبقي في الدرج"
                  className="rounded-control border border-brand bg-brand px-4 py-4 text-paper"
                >
                  <p className="text-xs text-paper/70">المتبقي في الدرج</p>
                  <p className="mt-1 tabular text-2xl font-semibold tracking-tight">
                    {formatShiftMoney(cashLeftInDrawer(summaryQuery.data))}
                  </p>
                </section>
                <ShiftMoney summary={summaryQuery.data} />
              </>
            ) : null}

            {isCashier && !ownsSession ? (
              <Notice tone="warning">الوردية مفتوحة بواسطة كاشير آخر</Notice>
            ) : null}

            {actionError ? <FieldError>{actionError}</FieldError> : null}

            {ownsSession ? (
              <div className="flex flex-wrap gap-2 border-t border-line/70 pt-4">
                <Button variant="danger" disabled={closeMutation.isPending} onClick={() => setConfirmClose(true)}>
                  إغلاق الوردية
                </Button>
              </div>
            ) : isAdmin ? (
              <div className="border-t border-line/70 pt-4">
                <Button variant="danger" onClick={() => setRecoveryOpen(true)}>
                  إغلاق استثنائي
                </Button>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <Card className="shadow-card">
          <EmptyState
            title="لا توجد وردية مفتوحة"
            description={isCashier ? 'افتح ورديتك من الزر أعلى الصفحة قبل بدء عمليات البيع.' : 'لا توجد وردية مفتوحة لهذا الفرع. يمكنك فتحها باسم كاشير الفرع من الزر أعلى الصفحة.'}
          />
          {actionError ? (
            <FieldError className="px-5 pb-4 text-center">{actionError}</FieldError>
          ) : null}
        </Card>
      )}
      </div>

      {isAdmin && selectedBranchId === undefined ? null : (
        <ShiftHistoryView
          {...(isAdmin && selectedBranchId !== undefined ? { branchId: selectedBranchId } : {})}
        />
      )}

      {confirmOpen && isAdmin && selectedBranchId !== undefined ? (
        <AdminOpenShiftDialog
          defaultBranchId={selectedBranchId}
          pending={openMutation.isPending}
          serverError={errorMessage(openMutation.error)}
          onConfirm={(branchId) => openMutation.mutate({ branchId })}
          onCancel={() => { if (!openMutation.isPending) { openMutation.reset(); setConfirmOpen(false); } }}
        />
      ) : confirmOpen ? (
        <ConfirmDialog
          title="فتح الوردية"
          description={(
            <>
              <span>سيتم فتح وردية جديدة لاستقبال المبيعات.</span>
              {openMutation.error ? (
                <span role="alert" className="mt-2 block text-danger">
                  {errorMessage(openMutation.error)}
                </span>
              ) : null}
            </>
          )}
          confirmLabel="تأكيد فتح الوردية"
          pending={openMutation.isPending}
          onConfirm={() => openMutation.mutate(undefined)}
          onCancel={() => { if (!openMutation.isPending) { openMutation.reset(); setConfirmOpen(false); } }}
        />
      ) : null}

      {confirmClose ? (
        <ConfirmDialog
          title="إغلاق وردية الكاشير"
          description={(
            <>
              <span>لن تتمكن من تنفيذ مبيعات جديدة قبل فتح وردية أخرى.</span>
              {closeMutation.error ? (
                <span role="alert" className="mt-2 block text-danger">
                  {errorMessage(closeMutation.error)}
                  {unfinishedServices && session ? (
                    <Link
                      href={`/consumables?cashierSessionId=${session.id}`}
                      className="mt-2 block w-fit rounded-control border border-danger/30 px-3 py-1.5 font-medium hover:bg-danger-soft"
                    >
                      إكمال خدمات العملاء
                    </Link>
                  ) : null}
                  {unresolvedBookings ? (
                    <Link
                      href="/bookings"
                      className="mt-2 block w-fit rounded-control border border-danger/30 px-3 py-1.5 font-medium hover:bg-danger-soft"
                    >
                      معالجة الحجوزات
                    </Link>
                  ) : null}
                </span>
              ) : null}
            </>
          )}
          confirmLabel="تأكيد إغلاق الوردية"
          tone="danger"
          pending={closeMutation.isPending}
          onConfirm={() => closeMutation.mutate()}
          onCancel={() => setConfirmClose(false)}
        />
      ) : null}

      {recoveryOpen && session ? (
        <RecoveryCloseDialog
          pending={recoveryMutation.isPending}
          serverError={errorMessage(recoveryMutation.error)}
          onConfirm={(reason) => recoveryMutation.mutate({ sessionId: session.id, reason })}
          onCancel={() => setRecoveryOpen(false)}
        />
      ) : null}
    </section>
  );
}
