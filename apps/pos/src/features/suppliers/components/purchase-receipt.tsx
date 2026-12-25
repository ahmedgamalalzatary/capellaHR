'use client';

import { useEffect } from 'react';
import { createPortal } from 'react-dom';

import { Barcode } from '@/lib/barcode/render-barcode';
import { RECEIPT_PAGE_RULE } from '@/lib/print/hardware';
import { PrintPageRule } from '@/lib/print/page-rule';

import type { Purchase } from '../api/suppliers-api';

/** The sales receipt's bordered totals box, kept identical so both slips read alike. */
const SUMMARY_CLASS =
  'table ms-auto w-[72%] border-collapse border-0 [&>div]:table-row [&>div>span]:table-cell [&>div>span]:border [&>div>span]:border-black [&>div:first-child>span]:border-t-0 [&>div>span]:px-2 [&>div>span]:py-1 [&>div>span]:text-center';

const recordedAt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
});

/** What a purchase's barcode carries: its number, prefixed so it never reads as a sale. */
export const purchaseBarcodeValue = (purchase: Pick<Purchase, 'id'>) => `PUR-${purchase.id}`;

/**
 * One supplier purchase on the counter's 76 mm receipt roll, laid out like the
 * customer's sales receipt: the Capella mark, a barcode, the facts, the lines,
 * a count strip and the bordered totals. No customer footer and no Instagram QR.
 */
export function PurchaseReceipt({ purchase }: { purchase: Purchase }) {
  const totalQuantity = purchase.lines.reduce((sum, line) => sum + line.quantity, 0);
  return (
    <article
      data-receipt
      data-purchase-receipt
      className="mx-auto w-full max-w-[76mm] bg-paper p-4 text-sm font-semibold text-ink"
    >
      <header dir="ltr" className="flex items-end justify-between gap-3 border-b border-solid border-black pb-3">
        <p className="font-serif text-[26px] italic leading-none tracking-tight">Capella</p>
        <h1 className="text-lg font-bold" dir="rtl">فاتورة مشتريات</h1>
      </header>
      <div className="-mx-4 overflow-hidden border-b border-solid border-black px-2 py-2">
        <Barcode
          value={purchaseBarcodeValue(purchase)}
          symbology="code128"
          heightMm={10}
          className="block w-full [&_svg]:block [&_svg]:h-[10mm] [&_svg]:w-full"
        />
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-0.5 border-b border-solid border-black py-2 text-[12px]">
        <dt>رقم الفاتورة</dt><dd className="tabular">#{purchase.id}</dd>
        <dt>تاريخ الشراء</dt><dd className="tabular">{purchase.purchaseDate}</dd>
        <dt>المورد</dt><dd>{purchase.supplierName}</dd>
        <dt>الحالة</dt>
        <dd>{purchase.status === 'posted' ? 'مُرحّلة' : `ملغاة — ${purchase.cancellationReason ?? ''}`}</dd>
        {purchase.correctsPurchaseId !== null ? <><dt>تصحيح للفاتورة</dt><dd className="tabular">#{purchase.correctsPurchaseId}</dd></> : null}
        <dt>سجّلها</dt><dd>{purchase.actingUsername}</dd>
        <dt>وقت التسجيل</dt>
        <dd><time dateTime={purchase.createdAt}>{recordedAt.format(new Date(purchase.createdAt))}</time></dd>
      </dl>
      <table className="mt-2 w-full border-collapse text-[11px] [&_th]:border-black [&_td]:border-black">
        <thead>
          <tr className="bg-surface">
            <th scope="col" className="border border-line px-1.5 py-1.5 text-start font-medium">الصنف</th>
            <th scope="col" className="border border-line px-1 py-1.5 font-medium">عدد</th>
            <th scope="col" className="border border-line px-1 py-1.5 font-medium">سعر</th>
            <th scope="col" className="border border-line px-1 py-1.5 font-medium">قيمة</th>
          </tr>
        </thead>
        <tbody>
          {purchase.lines.map((line) => (
            <tr key={line.id}>
              <td className="border border-line px-1.5 py-1.5 text-start">
                <span>{line.productNameSnapshot}</span>
                <span className="block text-[10px]">
                  {line.batchId ? `دفعة #${line.batchId} · ` : ''}صلاحية {line.expiryDate ?? 'غير محددة'}
                </span>
              </td>
              <td className="border border-line px-1 py-1.5 text-center tabular">{line.quantity}</td>
              <td className="border border-line px-1 py-1.5 text-center tabular">{line.unitCost}</td>
              <td className="border border-line px-1 py-1.5 text-center tabular">{line.lineTotal}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="w-full border-collapse [&_td]:border [&_td]:border-black [&_td]:px-2 [&_td]:py-1 [&_td]:text-center [&_tr:first-child_td]:border-t-0">
        <tbody>
          <tr>
            <td>عدد الأصناف</td>
            <td className="tabular">{purchase.lines.length}</td>
            <td>إجمالي الكميات</td>
            <td className="tabular">{totalQuantity}</td>
          </tr>
        </tbody>
      </table>
      <div data-receipt-summary className={SUMMARY_CLASS}>
        <div>
          <span>إجمالي الفاتورة</span>
          <span className="tabular">{purchase.total} ج.م</span>
        </div>
      </div>
    </article>
  );
}

/**
 * Prints one purchase on the receipt roll the way the sale receipt prints: mounted
 * under body as the receipt print root, with the roll's own page rule, and gone
 * again once the print dialog closes.
 */
export function PurchaseReceiptPrint({ purchase, onPrinted }: { purchase: Purchase; onPrinted: () => void }) {
  useEffect(() => {
    window.addEventListener('afterprint', onPrinted, { once: true });
    window.print();
    return () => window.removeEventListener('afterprint', onPrinted);
  }, [onPrinted]);

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div data-sale-print-root className="hidden px-3 print:block" dir="rtl">
      <PrintPageRule rule={RECEIPT_PAGE_RULE} />
      <div className="mx-auto w-full max-w-[84mm] border border-transparent">
        <PurchaseReceipt purchase={purchase} />
      </div>
    </div>,
    document.body,
  );
}
