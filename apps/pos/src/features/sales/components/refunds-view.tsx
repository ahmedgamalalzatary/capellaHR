'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { Button, Modal } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { Notice } from '@/components/feedback/notice';
import { invoiceClientLabel } from '@/lib/client-label';
import { invalidateErpCaches } from '@/lib/erp-cache';

import { getInvoice } from '../api/sales-api';
import { salesQueryKeys } from '../query-keys';
import { formatCairoDateTime, responseMessage } from './invoice-format';
import { InvoiceListView } from './invoice-history-view';
import { InvoiceReversalControls } from './invoice-reversal-controls';

/**
 * The chosen invoice takes over the screen instead of unfolding under its row: a
 * reversal is one decision at a time, and the till operator should see nothing else.
 */
function ReversalDialog({
  invoiceId,
  invoiceNumber,
  branchId,
  onClose,
}: {
  invoiceId: number;
  invoiceNumber: string;
  branchId?: number;
  onClose(): void;
}) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(false);
  const close = () => { if (!pending) onClose(); };
  const invoice = useQuery({
    queryKey: salesQueryKeys.invoice(invoiceId, branchId),
    queryFn: () => getInvoice(invoiceId, branchId),
    retry: false,
  });

  return (
    <Modal title={`مرتجع الفاتورة ${invoiceNumber}`} className="max-h-[90dvh] max-w-xl overflow-y-auto" dismissOnBackdrop={!pending} onClose={close}>
      {invoice.isPending ? (
        <LoadingState label="جارٍ تحميل الفاتورة…" align="start" className="p-0" />
      ) : null}
      {invoice.isError ? (
        <Notice tone="danger" role="alert">
          <p>{responseMessage(invoice.error, 'تعذر تحميل الفاتورة.')}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => void invoice.refetch()}>
            إعادة المحاولة
          </Button>
        </Notice>
      ) : null}
      {invoice.data ? (
        <>
          <div className="rounded-control border border-line bg-surface/50 p-3">
            <p className="text-sm text-ink">{invoiceClientLabel(invoice.data.client)}</p>
            <p className="tabular text-lg font-semibold text-ink">
              {invoice.data.totals.total} ج.م
            </p>
            <time className="block text-sm text-muted" dateTime={invoice.data.soldAt}>
              {formatCairoDateTime(invoice.data.soldAt)}
            </time>
          </div>
          {invoice.data.eligibility.canRefund || invoice.data.eligibility.canVoid ? null : (
            <p className="text-sm text-muted">لا يمكن استرداد أو إلغاء هذه الفاتورة.</p>
          )}
          <InvoiceReversalControls
            invoice={invoice.data}
            embedForms
            onPendingChange={setPending}
            {...(branchId === undefined ? {} : { branchId })}
            onUpdated={(updated) => {
              queryClient.setQueryData(salesQueryKeys.invoice(invoiceId, branchId), updated);
              void invalidateErpCaches(queryClient, 'reversal');
            }}
          />
        </>
      ) : null}
      <div className="flex justify-end">
        <Button variant="ghost" disabled={pending} onClick={close}>إغلاق</Button>
      </div>
    </Modal>
  );
}

interface RefundTarget {
  invoiceId: number;
  invoiceNumber: string;
  branchId: number | undefined;
}

/**
 * The refunds page: the shared invoice list limited to refundable invoices, where each
 * row (or a scanned receipt) opens the reversal for that invoice.
 */
export function RefundsView({ initialBranchId }: { initialBranchId?: number }) {
  const [target, setTarget] = useState<RefundTarget | null>(null);
  return (
    <>
      <InvoiceListView
        mode="refunds"
        {...(initialBranchId === undefined ? {} : { initialBranchId })}
        onRefund={(invoice, branchId) => setTarget({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, branchId })}
      />
      {target ? (
        <ReversalDialog
          invoiceId={target.invoiceId}
          invoiceNumber={target.invoiceNumber}
          {...(target.branchId === undefined ? {} : { branchId: target.branchId })}
          onClose={() => setTarget(null)}
        />
      ) : null}
    </>
  );
}
