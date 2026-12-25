'use client';

import { Minus, Plus, Trash2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';

import {
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  EmptyState,
  Input,
} from '@capella/ui';

import { ServicePicker, type ServiceListItem } from '@/features/catalog';
import { BatchPicker } from '@/features/products';
import { ProductPicker, type ProductSaleItem } from '@/features/products';
import type { AssignableEmployee } from '@/features/employee-assignment';

import { LineEmployeeSelect } from './line-employee-select';
import {
  appendServiceLine,
  appendProductLine,
  decrementLine,
  removeLine,
  type Line,
} from './sale-primitives';
import { createUuid } from '@/lib/uuid';

/** The services and products to tap into the sale. On a wide till it fills its column. */
export function SaleCatalogStep({
  branchId,
  employee,
  setLines,
  hasServices,
  hasProducts,
  onServicesAvailability,
  onProductsAvailability,
}: {
  branchId?: number;
  employee: AssignableEmployee | null;
  setLines: Dispatch<SetStateAction<Line[]>>;
  hasServices: boolean;
  hasProducts: boolean;
  onServicesAvailability: (available: boolean) => void;
  onProductsAvailability: (available: boolean) => void;
}) {
  return (
    <Card className="shadow-card lg:flex lg:h-full lg:min-h-0 lg:flex-col">
      <CardHeader className="lg:px-4 lg:py-2.5"><CardTitle>{hasServices === hasProducts ? 'الخدمات والمنتجات' : hasServices ? 'الخدمات' : 'المنتجات'}</CardTitle></CardHeader>
      <CardContent className="p-5 lg:min-h-0 lg:flex-1 lg:p-3">
        <div className={hasServices && hasProducts
          ? 'grid gap-4 md:grid-cols-2 lg:h-full lg:grid-cols-1 lg:grid-rows-2 lg:gap-3 2xl:grid-cols-2 2xl:grid-rows-1'
          : 'grid gap-4 lg:h-full'}>
          {!hasServices && !hasProducts ? <EmptyState title="لا توجد خدمات أو منتجات متاحة" /> : null}
          {hasServices ? (
          // Every tap adds one more unit as its own line, so each unit of the same
          // service can be performed — and commissioned — by a different employee.
          <ServicePicker fill browseByCategory {...(branchId === undefined ? {} : { branchId })} onSelect={(service) => setLines((current) => appendServiceLine(current, service, employee, createUuid))} onAvailabilityChange={onServicesAvailability} />
          ) : null}
          {hasProducts ? <ProductPicker fill {...(branchId === undefined ? {} : { branchId })}
            onSelect={(product) => setLines((current) => appendProductLine(current, product, employee, createUuid))}
            onAvailabilityChange={onProductsAvailability} /> : null}
        </div>
      </CardContent>
    </Card>
  );
}

/** What the sale holds so far: one line per unit, each with its own employee. */
export function SaleLinesStep({
  branchId,
  lines,
  setLines,
}: {
  branchId?: number;
  lines: Line[];
  setLines: Dispatch<SetStateAction<Line[]>>;
}) {
  return (
    <Card className="shadow-card lg:flex lg:min-h-48 lg:flex-1 lg:flex-col">
      <CardHeader className="lg:px-4 lg:py-2.5"><CardTitle>البنود{lines.length ? ` (${lines.length})` : ''}</CardTitle></CardHeader>
      <CardContent className="scroll-thin p-5 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:p-3">
        {lines.length > 0 ? (
          <ul className="space-y-2">
            {lines.map((line) => (
              <li
                key={line.lineId}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-control border border-line bg-surface/50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(8rem,12rem)_auto] lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-x-2 lg:p-2 lg:[&>*:last-child]:col-start-2 lg:[&>*:last-child]:row-start-1 lg:[&>*:not(:first-child):not(:last-child)]:col-span-2"
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{line.service.name}</span>
                  {line.itemType !== 'product' && line.service.price === null ? (
                    <Input
                      aria-label={`سعر ${line.service.name}`}
                      inputMode="decimal"
                      className="mt-1 w-36 text-start"
                      placeholder="سعر الوحدة"
                      value={line.unitPrice}
                      onChange={(event) => setLines((current) => current.map((item) => (
                        item.lineId === line.lineId
                          ? { ...item, unitPrice: event.target.value }
                          : item
                      )))}
                    />
                  ) : (
                    <span className="tabular text-sm text-muted">{line.service.price} ج.م</span>
                  )}
                </span>
                {(
                  <LineEmployeeSelect
                    line={line}
                    {...(branchId === undefined ? {} : { branchId })}
                    onSelect={(performer) => setLines((current) => current.map((item) => (
                      item.lineId === line.lineId
                        ? { ...item, employee: performer }
                        : item
                    )))}
                  />
                )}
                {line.itemType === 'product' ? <BatchPicker productId={line.service.id} branchId={branchId} quantity={`${line.quantity}.000`} selected={line.batches}
                  reserved={lines.filter((other) => other.lineId !== line.lineId && other.itemType === 'product' && other.service.id === line.service.id).flatMap((other) => other.batches ?? [])}
                  priorQuantity={`${lines.slice(0, lines.findIndex((other) => other.lineId === line.lineId)).filter((other) => other.itemType === 'product' && other.service.id === line.service.id && other.batches === undefined).reduce((sum, other) => sum + other.quantity, 0)}.000`}
                  onChange={(batches) => setLines((current) => current.map((entry) => entry.lineId === line.lineId ? { ...entry, batches } : entry))} /> : null}
                {/* The most-tapped control in the app: kept at a 44px touch target. */}
                <span className="flex items-center gap-1 rounded-control border border-line bg-paper p-0.5">
                  <Button variant="ghost" className="size-11 px-0" aria-label={`تقليل ${line.service.name}`} onClick={() => setLines((current) => (line.quantity > 1 ? decrementLine(current, line.lineId) : removeLine(current, line.lineId)))}><Minus className="size-4" aria-hidden /></Button>
                  <span className="tabular w-8 text-center text-sm font-semibold">{line.quantity}</span>
                  <Button variant="ghost" className="size-11 px-0" disabled={line.itemType === 'product' && lines.filter((item) => item.itemType === 'product' && item.service.id === line.service.id).reduce((sum, item) => sum + item.quantity, 0) >= (line.service as ProductSaleItem).quantityAvailable} aria-label={`زيادة ${line.service.name}`} onClick={() => setLines((current) => (
                    line.itemType === 'product'
                      ? appendProductLine(current, line.service as ProductSaleItem, line.employee ?? null, createUuid)
                      : appendServiceLine(current, line.service as ServiceListItem, line.employee ?? null, createUuid)
                  ))}><Plus className="size-4" aria-hidden /></Button>
                  <Button variant="ghost" className="size-11 px-0 hover:bg-danger-soft hover:text-danger" aria-label={`حذف ${line.service.name}`} onClick={() => setLines((current) => removeLine(current, line.lineId))}><Trash2 className="size-4" aria-hidden /></Button>
                </span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">لم يُضف أي بند بعد. اختر خدمة أو منتجًا.</p>}
      </CardContent>
    </Card>
  );
}
