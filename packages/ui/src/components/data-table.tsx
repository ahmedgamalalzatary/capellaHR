'use client';

import { ArrowDown, ArrowUp, ArrowUpDown, Ellipsis } from 'lucide-react';
import Link from 'next/link';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
  type TdHTMLAttributes,
  type ThHTMLAttributes,
} from 'react';

import { cn } from '../lib/cn';
import type { SortDirection } from '../lib/sort';
import { Button } from './button';

/**
 * The ledger table. Every list uses the same frame so column rhythm, header weight and
 * row separation never drift, and a wide table scrolls inside its own card instead of
 * pushing the page sideways.
 */
export function DataTable({
  children,
  className,
  minWidth,
}: {
  children: ReactNode;
  className?: string;
  /**
   * The default holds every column at its full content width, right for a ledger of
   * dates and amounts. Pass `min-w-full` for a table with many columns and let wide
   * cells wrap.
   */
  minWidth?: string;
}) {
  return (
    <div className={cn('scroll-thin w-full overflow-x-auto', className)}>
      <table className={cn('w-full text-sm', minWidth ?? 'min-w-max')}>{children}</table>
    </div>
  );
}

/** Header row wrapper: pass `TH` cells as children. */
export function THead({ children }: { children: ReactNode }) {
  return (
    <thead>
      <tr className="border-b border-line bg-surface">{children}</tr>
    </thead>
  );
}

export interface ColumnSort {
  key: string;
  direction: SortDirection;
}

export interface THProps extends ThHTMLAttributes<HTMLTableCellElement> {
  numeric?: boolean;
  pinned?: boolean;
  /** Makes the header a sort control for this key. */
  sortKey?: string;
  /** The list's current sort. */
  sort?: ColumnSort;
  onSort?: (next: ColumnSort) => void;
  /** Direction of the first click: `desc` for dates and amounts (newest / largest first). */
  firstDirection?: SortDirection;
}

export function TH({ className, numeric, pinned, sortKey, sort, onSort, firstDirection = 'desc', children, ...props }: THProps) {
  const sortable = sortKey !== undefined && onSort !== undefined;
  const active = sortable && sort?.key === sortKey;
  const Arrow = !active ? ArrowUpDown : sort?.direction === 'asc' ? ArrowUp : ArrowDown;
  return (
    <th
      scope="col"
      aria-sort={active ? (sort?.direction === 'asc' ? 'ascending' : 'descending') : sortable ? 'none' : undefined}
      className={cn(
        'whitespace-nowrap px-3 py-2.5 text-start text-xs font-semibold text-muted',
        numeric && 'tabular',
        pinned && 'sticky end-0 z-10 bg-surface',
        className,
      )}
      {...props}
    >
      {sortable ? (
        <button
          type="button"
          onClick={() => onSort({
            key: sortKey,
            direction: active ? (sort?.direction === 'asc' ? 'desc' : 'asc') : firstDirection,
          })}
          className={cn('inline-flex min-h-8 items-center gap-1 rounded hover:text-ink', active && 'text-ink')}
        >
          {children}
          <Arrow className={cn('size-3.5', active ? 'text-gold-text' : 'opacity-40')} aria-hidden />
        </button>
      ) : children}
    </th>
  );
}

export function TR({ className, ...props }: HTMLAttributes<HTMLTableRowElement>) {
  return (
    <tr
      className={cn('group border-b border-line last:border-b-0 transition-colors hover:bg-surface/70', className)}
      {...props}
    />
  );
}

export function TD({
  className,
  numeric,
  pinned,
  ...props
}: TdHTMLAttributes<HTMLTableCellElement> & { numeric?: boolean; pinned?: boolean }) {
  return (
    <td
      className={cn(
        'px-3 py-2.5 text-start align-middle',
        numeric && 'tabular',
        pinned && 'sticky end-0 z-10 bg-paper group-hover:bg-surface',
        className,
      )}
      {...props}
    />
  );
}

/** Row action cluster: 1–2 visible actions, then an optional `RowMenu`. */
export function RowActions({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('flex flex-wrap items-center justify-end gap-1', className)}>{children}</div>;
}

export interface RowMenuItem {
  label: string;
  onSelect?: () => void;
  href?: string;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}

/** The "⋯" menu holding a row's secondary actions. */
export function RowMenu({ items, label }: { items: readonly RowMenuItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const itemClass = (tone: RowMenuItem['tone']) => cn(
    'flex min-h-11 w-full items-center rounded-control px-3 text-start text-sm hover:bg-surface md:min-h-9',
    tone === 'danger' ? 'text-danger' : 'text-ink',
  );

  return (
    <div ref={rootRef} className="relative">
      <Button
        variant="ghost"
        size="sm"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((current) => !current)}
        className="w-11 px-0 lg:w-9"
      >
        <Ellipsis className="size-4" aria-hidden />
      </Button>
      {open ? (
        <div
          id={menuId}
          role="menu"
          className="absolute end-0 top-full z-30 mt-1 min-w-44 rounded-card border border-line bg-paper p-1 shadow-panel"
        >
          {items.map((item) => item.href && !item.disabled ? (
            <Link key={item.label} role="menuitem" href={item.href} className={itemClass(item.tone)} onClick={() => setOpen(false)}>
              {item.label}
            </Link>
          ) : (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              className={cn(itemClass(item.tone), 'disabled:opacity-50')}
              onClick={() => { setOpen(false); item.onSelect?.(); }}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * A table row as a card, for phones (decision D7). Render a list of these under
 * `md:hidden` and the `DataTable` under `hidden md:block`.
 */
export function RowCard({
  href,
  title,
  badge,
  meta,
  aside,
  actions,
  className,
}: {
  href?: string;
  /** The record's identity, e.g. the invoice number. */
  title: ReactNode;
  /** Status badge at the top end. */
  badge?: ReactNode;
  /** Secondary lines (client, date, employee). */
  meta?: ReactNode;
  /** Key figure at the bottom end, e.g. the amount. */
  aside?: ReactNode;
  actions?: ReactNode;
  className?: string;
}) {
  const body = (
    <>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 font-semibold text-ink">{title}</div>
        {badge}
      </div>
      {meta || aside ? (
        <div className="flex items-end justify-between gap-3">
          <div className="min-w-0 space-y-0.5 text-sm">{meta}</div>
          {aside ? <div className="shrink-0 text-end">{aside}</div> : null}
        </div>
      ) : null}
    </>
  );
  return (
    <li className={cn('rounded-card border border-line bg-paper shadow-card', className)}>
      {href ? (
        <Link href={href} className="grid gap-2 rounded-card p-3.5 transition-colors hover:bg-surface/70">
          {body}
        </Link>
      ) : (
        <div className="grid gap-2 p-3.5">{body}</div>
      )}
      {actions ? <div className="flex justify-end gap-1 border-t border-line px-2 py-1.5">{actions}</div> : null}
    </li>
  );
}
