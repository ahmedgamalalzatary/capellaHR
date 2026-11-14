'use client';

import type { ReactNode } from 'react';

import { cn } from '../lib/cn';
import { getNextSort, type SortState } from '../lib/sort';

export interface SortableTHProps {
  label: ReactNode;
  sortKey: string;
  sort: SortState | null;
  onSort: (next: SortState | null) => void;
  className?: string;
}

/**
 * Table header cell with sort control. Renders a plain `<th>` so it works in
 * any table; announce state via `aria-sort` on the cell.
 */
export function SortableTH({ label, sortKey, sort, onSort, className }: SortableTHProps) {
  const active = sort?.key === sortKey;
  return (
    <th
      aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={cn('px-3 py-2.5 text-start text-xs font-semibold text-muted', className)}
    >
      <button
        type="button"
        onClick={() => onSort(getNextSort(sort, sortKey))}
        aria-label={typeof label === 'string' ? `ترتيب حسب ${label}` : 'تبديل الترتيب'}
        className="inline-flex min-h-11 items-center gap-1 hover:text-ink lg:min-h-0"
      >
        {label}
        <span aria-hidden className={cn('text-xs', active ? 'text-gold-text' : 'opacity-40')}>
          {active ? (sort.direction === 'asc' ? '▲' : '▼') : '△'}
        </span>
      </button>
    </th>
  );
}
