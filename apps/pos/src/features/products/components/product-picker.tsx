'use client';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Button, Card, EmptyState, Input } from '@capella/ui';
import { LoadingState } from '@/components/feedback/loading-state';
import { Notice } from '@/components/feedback/notice';
import { ApiError } from '@/lib/api/client';
import { useBarcodeScanner } from '@/lib/barcode/use-barcode-scanner';
import { listSellableProducts, lookupProductByBarcode, type ProductSaleItem } from '../api/products-api';
import { productQueryKeys } from '../query-keys';

/** `fill`: on a wide till the results grow to fill the picker's height instead of a fixed box. */
export function ProductPicker({ branchId, onSelect, onAvailabilityChange, fill = false }: { branchId?: number; onSelect: (product: ProductSaleItem) => void; onAvailabilityChange?: (available: boolean) => void; fill?: boolean }) {
  const [search, setSearch] = useState('');
  const trimmed = search.trim();
  const result = useInfiniteQuery({
    queryKey: productQueryKeys.list({ branchId, search: trimmed, picker: true }),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => listSellableProducts({ ...(branchId === undefined ? {} : { branchId }), ...(trimmed ? { search: trimmed } : {}), page: pageParam, pageSize: 50 }),
    getNextPageParam: (lastPage) => lastPage.meta.page < lastPage.meta.totalPages ? lastPage.meta.page + 1 : undefined,
  });
  const items = result.data?.pages.flatMap((page) => page.items) ?? [];
  useEffect(() => {
    if (result.isSuccess && (!trimmed || items.length > 0)) onAvailabilityChange?.(items.length > 0);
  }, [items.length, onAvailabilityChange, result.isSuccess, trimmed]);

  /**
   * A scan drops the product straight into the sale. The stock rules are the
   * ones the list already applies — a stopped or empty product is refused here
   * exactly as its row is disabled there.
   */
  const [scanError, setScanError] = useState<string | null>(null);
  const onScan = useCallback(async (code: string) => {
    setScanError(null);
    try {
      const product = await lookupProductByBarcode(code, branchId === undefined ? {} : { branchId });
      if (!product.isActive) {
        setScanError(`${product.name}: المنتج موقوف عن البيع`);
        return;
      }
      if (product.quantity <= 0) {
        setScanError(`${product.name}: لا يوجد رصيد متاح`);
        return;
      }
      onSelect({ ...product, price: product.sellingPrice, quantityAvailable: product.quantity });
    } catch (cause) {
      setScanError(cause instanceof ApiError ? cause.message : 'تعذر قراءة الباركود. حاول مرة أخرى.');
    }
  }, [branchId, onSelect]);
  useBarcodeScanner({ onScan: (code) => void onScan(code) });

  return (
    <div className={fill ? 'space-y-3 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-2 lg:space-y-0' : 'space-y-3'}>
      <div className="relative">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" aria-hidden />
        <Input aria-label="بحث عن منتج" placeholder="اسم المنتج" className="ps-9" value={search} onChange={(event) => setSearch(event.target.value)} />
      </div>

      {scanError ? <Notice tone="danger" role="alert">{scanError}</Notice> : null}

      {result.isPending ? (
        <LoadingState label="جارٍ تحميل المنتجات…" align="start" className="p-0" />
      ) : result.isError && !result.data ? (
        <EmptyState title="تعذر تحميل المنتجات" action={<Button size="sm" onClick={() => void result.refetch()}>إعادة المحاولة</Button>} />
      ) : !items.length ? (
        <EmptyState title="لا توجد منتجات متاحة" />
      ) : (
        <Card className={fill ? 'scroll-thin max-h-96 overflow-y-auto p-3 shadow-card lg:max-h-none lg:min-h-0 lg:flex-1 lg:p-2 lg:[&_ul]:gap-2 lg:[&_li>button]:min-h-0 lg:[&_li>button]:gap-1.5 lg:[&_li>button]:p-2.5' : 'scroll-thin max-h-96 overflow-y-auto p-3 shadow-card'}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
            {items.map((product) => (
              <li key={product.id}>
                <button
                  type="button"
                  disabled={product.quantity <= 0}
                  className="flex h-full min-h-28 w-full flex-col justify-between gap-3 rounded-lg border border-line bg-paper p-3 text-start transition-colors hover:border-brand hover:bg-surface focus-visible:border-brand disabled:pointer-events-none disabled:opacity-50"
                  onClick={() => onSelect({ ...product, price: product.sellingPrice, quantityAvailable: product.quantity })}
                >
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-semibold leading-snug">{product.name}</span>
                    <span className="mt-1 block text-xs text-muted">متاح: {product.quantity}</span>
                  </span>
                  <span className="tabular text-sm font-semibold text-ink">{product.sellingPrice} ج.م</span>
                </button>
              </li>
            ))}
          </ul>
          {result.hasNextPage ? (
            <div className="mt-3 border-t border-line pt-3 text-center">
              <Button size="sm" variant="ghost" disabled={result.isFetchingNextPage} onClick={() => void result.fetchNextPage()}>
                {result.isFetchingNextPage ? 'جارٍ تحميل المزيد…' : result.isFetchNextPageError ? 'إعادة المحاولة' : 'تحميل المزيد'}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
