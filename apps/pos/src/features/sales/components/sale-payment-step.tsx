'use client';

import type { PaymentMethod, SaleQuote } from '@capella/contracts';
import { CircleAlert } from 'lucide-react';
import { useState, type ReactNode } from 'react';

import { Button, Card, CardContent, CardHeader, CardTitle, cn, Input, Label, Select } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { ApiError } from '@/lib/api/client';

import { errorMessage, money, paymentMethods } from './sale-primitives';

export function SalePaymentStep({
  blockers,
  hasLines,
  quotePending,
  quoteIsError,
  quoteError,
  quoteData,
  onRecalculateQuote,
  onRemoveServices,
  payments,
  onPaymentChange,
  remaining,
  bookingCredit = null,
  bookingRefund = null,
  completionError,
  ambiguous,
  storageError,
  ready,
  onSubmit,
}: {
  blockers: string[];
  hasLines: boolean;
  quotePending: boolean;
  quoteIsError: boolean;
  quoteError: unknown;
  quoteData: SaleQuote | undefined;
  onRecalculateQuote: () => void;
  onRemoveServices: () => void;
  payments: Record<PaymentMethod, string>;
  onPaymentChange: (method: PaymentMethod, value: string) => void;
  remaining: bigint | null;
  /** Held booking money that pays first; the till collects only the rest. */
  bookingCredit?: string | null;
  /** How the booking money the invoice does not need goes back to the client. */
  bookingRefund?: ReactNode;
  completionError: unknown;
  ambiguous: boolean;
  storageError: boolean;
  ready: boolean;
  onSubmit: () => void;
}) {
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>('cash');
  const entered = paymentMethods.filter(({ method }) => payments[method]);
  return (
    <Card className="shadow-card lg:shrink-0">
      <CardHeader className="lg:px-4 lg:py-2.5"><CardTitle>الدفع</CardTitle></CardHeader>
      <CardContent className="space-y-4 p-5 lg:space-y-2.5 lg:p-3">
        {quotePending && hasLines ? (
          <LoadingState label="جارٍ حساب الإجمالي من الخادم…" className="justify-start p-0" />
        ) : null}
        {quoteIsError ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="text-sm text-danger">{errorMessage(quoteError)}</p>
            {quoteError instanceof ApiError && quoteError.code === 'PRICE_CHANGED' ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={onRemoveServices}
              >
                إزالة الخدمات وإعادة اختيارها
              </Button>
            ) : (
              <Button variant="secondary" size="sm" onClick={onRecalculateQuote}>
                إعادة حساب الإجمالي
              </Button>
            )}
          </div>
        ) : null}
        {quoteData ? (
          <dl className="space-y-1.5 rounded-control border border-line bg-surface/50 p-3 text-sm lg:space-y-1 lg:p-2.5">
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">المجموع الفرعي</dt>
              <dd className="tabular">{quoteData.totals.subtotal} ج.م</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">الخصم</dt>
              <dd className="tabular">{quoteData.totals.discountAmount} ج.م</dd>
            </div>
            <div className="flex items-center justify-between gap-3">
              <dt className="text-muted">الضريبة</dt>
              <dd className="tabular">{quoteData.totals.taxAmount} ج.م</dd>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-line pt-2">
              <dt className="font-semibold">الإجمالي</dt>
              <dd className="tabular text-xl font-semibold">{quoteData.totals.total} ج.م</dd>
            </div>
            {bookingCredit ? (
              <div className="flex items-center justify-between gap-3 text-success">
                <dt>مدفوع من المقدم</dt>
                <dd className="tabular">{bookingCredit} ج.م</dd>
              </div>
            ) : null}
          </dl>
        ) : null}
        {bookingRefund}
        <div className="space-y-3 lg:space-y-2">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-2">
            <div className="space-y-1.5">
              <Label htmlFor="sale-payment-method">طريقة الدفع</Label>
              <Select
                id="sale-payment-method"
                aria-label="طريقة الدفع"
                value={selectedMethod}
                onChange={(event) => setSelectedMethod(event.target.value as PaymentMethod)}
              >
                {paymentMethods.map(({ method, label }) => (
                  <option key={method} value={method}>{label}</option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sale-payment-amount">المبلغ</Label>
              <Input
                id="sale-payment-amount"
                aria-label="المبلغ"
                inputMode="decimal"
                className="text-start"
                value={payments[selectedMethod]}
                onChange={(event) => onPaymentChange(selectedMethod, event.target.value)}
              />
            </div>
          </div>
          {entered.length > 0 ? (
            <ul aria-label="المدفوعات المسجلة" className="space-y-1 text-sm">
              {entered.map(({ method, label }) => (
                <li key={method} className="flex items-center justify-between gap-3 rounded-control border border-line px-3 py-2">
                  <span>{label}</span>
                  <span className="tabular">{payments[method]} ج.م</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {remaining !== null ? (
          <p
            role="status"
            className={cn(
              'rounded-control border px-3 py-2 text-sm font-medium',
              remaining === BigInt(0)
                ? 'border-success/20 bg-success-soft text-success'
                : 'border-warning/20 bg-warning-soft text-warning',
            )}
          >
            {remaining === BigInt(0)
              ? 'تم سداد الإجمالي بالكامل'
              : remaining > BigInt(0)
                ? `المتبقي ${money(remaining)} ج.م`
                : `المدفوع زائد بمقدار ${money(-remaining)} ج.م`}
          </p>
        ) : null}
        {completionError && !ambiguous ? <p role="alert" className="text-sm text-danger">{errorMessage(completionError)}</p> : null}
        {storageError ? (
          <p role="alert" className="text-sm text-danger">
            تعذر حفظ طلب البيع بأمان. تأكد من إتاحة تخزين المتصفح ثم حاول مرة أخرى.
          </p>
        ) : null}
        {!ready && blockers.length > 0 ? (
          <ul aria-label="ما ينقص لإتمام البيع" className="space-y-1.5 rounded-control bg-surface px-3 py-2.5 text-sm text-muted lg:space-y-1 lg:py-2 lg:text-xs">
            {blockers.map((item) => (
              <li key={item} className="flex items-center gap-2">
                <CircleAlert className="size-4 shrink-0 text-warning" aria-hidden />
                {item}
              </li>
            ))}
          </ul>
        ) : null}
        {/* Pinned to the bottom of the payment column, so it is always on screen. */}
        <div className="lg:sticky lg:bottom-0 lg:-mx-3 lg:-mb-3 lg:rounded-b-card lg:border-t lg:border-line lg:bg-paper lg:p-3">
          <Button size="lg" className="w-full" disabled={!ready} onClick={onSubmit}>
            مراجعة وإتمام البيع + طباعة
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
