'use client';

import { ChevronDown } from 'lucide-react';

import { AdjustmentInput } from './sale-adjustment-input';
import { type AdjustmentKind } from './sale-primitives';

export function SaleAdjustmentsStep({
  discountKind,
  discountValue,
  onDiscountKind,
  onDiscountValue,
  taxKind,
  taxValue,
  onTaxKind,
  onTaxValue,
}: {
  discountKind: AdjustmentKind;
  discountValue: string;
  onDiscountKind: (kind: AdjustmentKind) => void;
  onDiscountValue: (value: string) => void;
  taxKind: AdjustmentKind;
  taxValue: string;
  onTaxKind: (kind: AdjustmentKind) => void;
  onTaxValue: (value: string) => void;
}) {
  return (
    <details open className="group shrink-0 rounded-card border border-line bg-paper shadow-card">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-card px-5 py-3 text-base lg:min-h-0 lg:px-4 lg:py-2.5 font-semibold text-ink [&::-webkit-details-marker]:hidden">
        خصم / ضريبة
        <ChevronDown className="size-4 shrink-0 text-muted transition-transform group-open:rotate-180" aria-hidden />
      </summary>
      <div className="grid gap-3 border-t border-line p-5 sm:grid-cols-2 lg:grid-cols-1 lg:gap-2 lg:p-3">
        <AdjustmentInput label="الخصم" kind={discountKind} value={discountValue} onKind={onDiscountKind} onValue={onDiscountValue} />
        <AdjustmentInput label="الضريبة" kind={taxKind} value={taxValue} onKind={onTaxKind} onValue={onTaxValue} />
      </div>
    </details>
  );
}
