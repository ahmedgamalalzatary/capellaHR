'use client';

import { SearchX, X, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';

import { cn } from '../lib/cn';
import { clearFilter, filterValueLabel, type FilterDef } from './filter-menu';
import { Button } from './button';

/* ------------------------------------------------------------------ toolbar */

export interface ListToolbarProps {
  /** The `SearchInput`. */
  search?: ReactNode;
  /** The `FilterMenu`. */
  filter?: ReactNode;
  /** Controls that sit before the search, e.g. the admin branch picker. */
  leading?: ReactNode;
  /** Total matching records, e.g. `37`, with its noun, e.g. "فاتورة". */
  count?: number | undefined;
  noun?: string;
  className?: string;
}

/** One row: [leading] [search] [تصفية] [count]. Wraps on narrow screens. */
export function ListToolbar({ search, filter, leading, count, noun, className }: ListToolbarProps) {
  return (
    <div className={cn('flex flex-wrap items-center gap-2', className)}>
      {leading}
      {search}
      {filter}
      {count === undefined ? null : (
        <p className="whitespace-nowrap text-sm text-muted" aria-live="polite">
          <span className="font-semibold text-ink tabular">{count}</span> {noun}
        </p>
      )}
    </div>
  );
}

/* --------------------------------------------------------------------- tags */

export interface FilterTag {
  key: string;
  label: string;
  onRemove: () => void;
}

/** Tags for the active search and filters, ready for `FilterTags`. */
export function filterTags(
  filters: readonly FilterDef[],
  search?: { value: string; onClear: () => void },
): FilterTag[] {
  const tags: FilterTag[] = [];
  if (search?.value) tags.push({ key: 'search', label: `بحث: ${search.value}`, onRemove: search.onClear });
  for (const filter of filters) {
    const value = filterValueLabel(filter);
    if (value !== null) tags.push({ key: filter.key, label: `${filter.label}: ${value}`, onRemove: () => clearFilter(filter) });
  }
  return tags;
}

/** Removable tags for what is narrowing the list, plus "مسح الكل". Renders nothing when empty. */
export function FilterTags({ tags, onClearAll, className }: { tags: readonly FilterTag[]; onClearAll: () => void; className?: string }) {
  if (!tags.length) return null;
  return (
    <ul aria-label="عوامل التصفية النشطة" className={cn('flex flex-wrap items-center gap-2', className)}>
      {tags.map((tag) => (
        <li key={tag.key} className="inline-flex h-8 items-center gap-1 rounded-full bg-gold-soft ps-3 pe-1 text-xs font-medium text-gold-on-soft">
          <span className="max-w-60 truncate">{tag.label}</span>
          <button
            type="button"
            aria-label={`إزالة ${tag.label}`}
            onClick={tag.onRemove}
            className="grid size-6 place-items-center rounded-full hover:bg-gold-text/15"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          onClick={onClearAll}
          className="min-h-8 px-1 text-xs font-semibold text-gold-text underline underline-offset-4 hover:text-brand"
        >
          مسح الكل
        </button>
      </li>
    </ul>
  );
}

/* -------------------------------------------------------------- quick views */

export interface QuickView {
  key: string;
  label: string;
  active: boolean;
  /** Turns the view on, or off when it is already on. */
  onToggle: () => void;
}

/** 2–4 one-tap shortcuts above a list (decision D4e). */
export function QuickViews({ views, className }: { views: readonly QuickView[]; className?: string }) {
  return (
    <div role="group" aria-label="اختصارات سريعة" className={cn('flex flex-wrap gap-2', className)}>
      {views.map((view) => (
        <button
          key={view.key}
          type="button"
          aria-pressed={view.active}
          onClick={view.onToggle}
          className={cn(
            'h-9 rounded-full border px-3.5 text-xs font-medium transition-colors',
            view.active
              ? 'border-brand bg-brand text-paper hover:bg-brand-deep'
              : 'border-line-strong bg-paper text-ink hover:border-muted',
          )}
        >
          {view.label}
        </button>
      ))}
    </div>
  );
}

/* ----------------------------------------------------------------- totals */

export interface TotalItem {
  label: string;
  value: ReactNode;
  tone?: 'default' | 'danger' | 'success';
}

/** Count and money totals for the filtered set (decision D4, S6). */
export function TotalsStrip({ items, className }: { items: readonly TotalItem[]; className?: string }) {
  return (
    <dl className={cn('flex flex-wrap gap-x-8 gap-y-2 rounded-card border border-line bg-paper px-4 py-3 shadow-card', className)}>
      {items.map((item) => (
        <div key={item.label} className="grid">
          <dt className="text-xs text-muted">{item.label}</dt>
          <dd
            className={cn(
              'text-lg font-semibold tabular',
              item.tone === 'danger' && 'text-danger',
              item.tone === 'success' && 'text-success',
            )}
          >
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/* ----------------------------------------------------------- empty states */

export interface ListEmptyProps {
  /**
   * `empty`: there is nothing yet — say what will appear and how to add it.
   * `filtered`: nothing matches — offer to clear the search and filters.
   */
  variant: 'empty' | 'filtered';
  title: string;
  description?: string;
  icon?: LucideIcon;
  /** `empty`: the create action. */
  action?: ReactNode;
  /** `filtered`: clears search and filters. */
  onClear?: () => void;
  className?: string;
}

export function ListEmpty({ variant, title, description, icon, action, onClear, className }: ListEmptyProps) {
  const Icon = icon ?? SearchX;
  return (
    <div className={cn('flex flex-col items-center justify-center gap-2 px-6 py-14 text-center', className)}>
      <span className="mb-1 grid size-12 place-items-center rounded-full bg-gold-soft text-gold-text">
        <Icon className="size-5" aria-hidden />
      </span>
      <p className="text-base font-semibold text-ink">{title}</p>
      <p className="max-w-sm text-sm text-muted">
        {description ?? (variant === 'filtered' ? 'جرّب تغيير البحث أو إزالة بعض عوامل التصفية.' : null)}
      </p>
      {variant === 'filtered' && onClear ? (
        <Button variant="secondary" className="mt-2" onClick={onClear}>مسح التصفية</Button>
      ) : null}
      {variant === 'empty' && action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

/* ---------------------------------------------------------------- loading */

/** Placeholder shaped like the table while the first page loads. */
export function TableSkeleton({ rows = 6, columns = 5, label = 'جارٍ التحميل…', className }: { rows?: number; columns?: number; label?: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn('divide-y divide-line', className)}>
      {Array.from({ length: rows }, (_row, row) => (
        <div key={row} className="flex gap-4 px-4 py-4">
          {Array.from({ length: columns }, (_column, column) => (
            <span
              key={column}
              className={cn('h-3 flex-1 animate-pulse rounded-full bg-gold-soft', column === 0 && 'max-w-24')}
            />
          ))}
        </div>
      ))}
    </div>
  );
}
