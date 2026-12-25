'use client';

import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ArrowRight, ChevronLeft, Search } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, Card, EmptyState, Input } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { listCategories, listServices, type Category, type ServiceListItem } from '../api/catalog-api';
import { catalogQueryKeys } from '../query-keys';
import { serverErrorMessage } from './catalog-messages';

/**
 * Counter-side service browsing and search. Only sellable services are offered —
 * the server treats "active" as the service and its category both being live —
 * and a fixed price is displayed when present. A price-less service is clearly
 * marked so the seller knows its unit price will be required on the sale line.
 *
 * Without `onSelect` this is a read-only catalog view; the ERP 9 sale workflow
 * passes a handler to turn each row into a selectable line.
 */
export function ServicePicker({
  onSelect,
  branchId,
  onAvailabilityChange,
  browseByCategory = false,
  fill = false,
}: {
  onSelect?: (service: ServiceListItem) => void;
  branchId?: number;
  onAvailabilityChange?: (available: boolean) => void;
  /** Two levels: pick a category card first, then its services. A search skips straight to services. */
  browseByCategory?: boolean;
  /** On a wide till the results grow to fill the picker's height instead of a fixed box. */
  fill?: boolean;
}) {
  const resultsBox = fill
    ? 'scroll-thin max-h-96 overflow-y-auto p-3 shadow-card lg:max-h-none lg:min-h-0 lg:flex-1 lg:p-2 lg:[&_ul]:gap-2 lg:[&_li>button]:min-h-0 lg:[&_li>button]:gap-1.5 lg:[&_li>button]:p-2.5'
    : 'scroll-thin max-h-96 overflow-y-auto p-3 shadow-card';
  const [search, setSearch] = useState('');
  const trimmed = search.trim();
  // Kept with the branch it was picked in, so switching branch returns to the category level.
  const [picked, setPicked] = useState<{ category: Category; branchId: number | undefined } | null>(null);
  const category = picked && picked.branchId === branchId ? picked.category : null;
  const setCategory = (next: Category | null) => setPicked(next ? { category: next, branchId } : null);
  const showCategories = browseByCategory && !trimmed && category === null;
  const categoryId = browseByCategory && !trimmed ? category?.id : undefined;

  const categoriesQuery = useQuery({
    queryKey: catalogQueryKeys.categories({ picker: true, branchId }),
    queryFn: () => listCategories({
      type: 'service',
      isActive: true,
      orderBy: 'name',
      orderDir: 'asc',
      pageSize: 100,
      ...(branchId === undefined ? {} : { branchId }),
    }),
    enabled: browseByCategory,
  });

  const servicesQuery = useInfiniteQuery({
    queryKey: catalogQueryKeys.services({ picker: true, search: trimmed, branchId, categoryId }),
    initialPageParam: 1,
    queryFn: ({ pageParam }) => listServices({
      isActive: true,
      page: pageParam,
      pageSize: 50,
      ...(branchId === undefined ? {} : { branchId }),
      ...(trimmed ? { search: trimmed } : {}),
      ...(categoryId === undefined ? {} : { categoryId }),
    }),
    enabled: !showCategories,
    getNextPageParam: (lastPage) => (
      lastPage.meta.page < lastPage.meta.totalPages ? lastPage.meta.page + 1 : undefined
    ),
  });

  const availabilityQuery = useQuery({
    queryKey: catalogQueryKeys.services({ picker: true, availability: true, branchId }),
    queryFn: () => listServices({
      isActive: true,
      pageSize: 1,
      ...(branchId === undefined ? {} : { branchId }),
    }),
  });

  const items = servicesQuery.data?.pages.flatMap((page) => page.items) ?? [];
  useEffect(() => {
    if (availabilityQuery.isSuccess) onAvailabilityChange?.(trimmed ? true : availabilityQuery.data.items.length > 0);
  }, [availabilityQuery.data?.items.length, availabilityQuery.isSuccess, onAvailabilityChange, trimmed]);

  return (
    <div className={fill ? 'space-y-3 lg:flex lg:h-full lg:min-h-0 lg:flex-col lg:gap-2 lg:space-y-0' : 'space-y-3'}>
      <div className="relative">
        <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" aria-hidden />
        <Input
          aria-label="بحث عن خدمة"
          placeholder="اسم الخدمة"
          className="ps-9"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </div>

      {browseByCategory && !trimmed && category ? (
        <div className="flex items-center gap-2">
          <Button variant="ghost" size="sm" onClick={() => setCategory(null)}>
            <ArrowRight className="size-4" aria-hidden />
            كل الأقسام
          </Button>
          <span className="truncate text-sm font-semibold text-ink">{category.name}</span>
        </div>
      ) : null}

      {showCategories ? (
        categoriesQuery.isPending ? (
          <LoadingState label="جارٍ تحميل الأقسام…" align="start" className="p-0" />
        ) : categoriesQuery.isError ? (
          <EmptyState
            title="تعذر تحميل الأقسام"
            description={serverErrorMessage(categoriesQuery.error) ?? undefined}
            action={
              <Button variant="secondary" size="sm" onClick={() => void categoriesQuery.refetch()}>
                إعادة المحاولة
              </Button>
            }
          />
        ) : categoriesQuery.data.items.length === 0 ? (
          <EmptyState title="لا توجد أقسام متاحة" description="أضف الأقسام والخدمات من إدارة الكتالوج." />
        ) : (
          <Card className={resultsBox}>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
              {categoriesQuery.data.items.map((item) => (
                <li key={item.id}>
                  <button
                    type="button"
                    className="flex h-full min-h-20 w-full items-center justify-between gap-2 rounded-lg border border-line bg-surface p-3 text-start transition-colors hover:border-brand hover:bg-paper focus-visible:border-brand"
                    onClick={() => setCategory(item)}
                  >
                    <span className="line-clamp-2 text-sm font-semibold leading-snug">{item.name}</span>
                    <ChevronLeft className="size-4 shrink-0 text-muted" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          </Card>
        )
      ) : servicesQuery.isPending ? (
        <LoadingState label="جارٍ تحميل الخدمات…" align="start" className="p-0" />
      ) : servicesQuery.isError && !servicesQuery.data ? (
        <EmptyState
          title="تعذر تحميل الخدمات"
          description={serverErrorMessage(servicesQuery.error) ?? undefined}
          action={
            <Button variant="secondary" size="sm" onClick={() => void servicesQuery.refetch()}>
              إعادة المحاولة
            </Button>
          }
        />
      ) : items.length === 0 ? (
        <EmptyState
          title={trimmed ? 'لا توجد خدمة مطابقة' : 'لا توجد خدمات متاحة'}
          description={trimmed ? 'جرب اسمًا آخر.' : 'أضف الخدمات من إدارة الكتالوج.'}
        />
      ) : (
        <Card className={resultsBox}>
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-2.5">
            {items.map((service) => {
              const body = (
                <>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-sm font-semibold leading-snug">{service.name}</span>
                    <span className="mt-1 block truncate text-xs text-muted">{service.categoryName}</span>
                  </span>
                  <span className="tabular text-sm font-semibold text-ink">
                    {service.price === null ? 'يحدد السعر عند البيع' : `${service.price} ج.م`}
                  </span>
                </>
              );
              const cardClass = 'flex h-full min-h-28 w-full flex-col justify-between gap-3 rounded-lg border border-line bg-paper p-3 text-start';

              return (
                <li key={service.id}>
                  {onSelect ? (
                    <button
                      type="button"
                      className={`${cardClass} transition-colors hover:border-brand hover:bg-surface focus-visible:border-brand`}
                      onClick={() => onSelect(service)}
                    >
                      {body}
                    </button>
                  ) : (
                    <div className={cardClass}>
                      {body}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {servicesQuery.hasNextPage ? (
            <div className="mt-3 border-t border-line pt-3 text-center">
              <Button
                size="sm"
                variant="ghost"
                disabled={servicesQuery.isFetchingNextPage}
                onClick={() => void servicesQuery.fetchNextPage()}
              >
                {servicesQuery.isFetchingNextPage ? 'جارٍ تحميل المزيد…' : 'تحميل المزيد'}
              </Button>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
