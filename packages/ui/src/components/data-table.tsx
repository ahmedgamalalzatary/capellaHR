'use client';

import { ArrowDown, ArrowUp, ArrowUpDown, Check, Ellipsis, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { createPortal } from 'react-dom';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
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
    // `relative` makes this box the containing block for anything absolutely positioned in
    // the table (screen-reader labels, menus); otherwise those escape the scroll box and
    // widen the whole page.
    <div className={cn('scroll-thin relative w-full overflow-x-auto', className)}>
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
  /** The list's current sort; `null` is the list's default order (no column highlighted). */
  sort?: ColumnSort | null;
  /** Receives the next state of the three-click cycle; `null` returns to the default order. */
  onSort?: (next: ColumnSort | null) => void;
  /** Direction of the first click: `desc` for dates and amounts (newest / largest first), `asc` for names. */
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
          // Three clicks: first direction, then the opposite, then back to the default order.
          onClick={() => onSort(
            !active ? { key: sortKey, direction: firstDirection }
              : sort?.direction === firstDirection
                ? { key: sortKey, direction: firstDirection === 'asc' ? 'desc' : 'asc' }
                : null,
          )}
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
  /** Leading icon (pencil, percent, …). */
  icon?: LucideIcon;
  tone?: 'default' | 'danger';
  disabled?: boolean;
  /** Marks the row's current state (e.g. its status) with a check. */
  current?: boolean;
  /** Draws a divider above this item, to set apart a different kind of action. */
  separated?: boolean;
}

interface MenuPlacement { top: number; left: number; maxHeight: number }

const MENU_GAP = 4;
const VIEWPORT_MARGIN = 8;

/**
 * The "⋯" menu holding a row's actions. It floats above the page (a portal with fixed
 * position) so a table's scroll box never clips it, opens upward when there is no room
 * below, and closes on scroll, resize, Escape or a click outside. Arrow keys move
 * between items.
 */
export function RowMenu({ items, label, className }: { items: readonly RowMenuItem[]; label: string; className?: string }) {
  const [placement, setPlacement] = useState<MenuPlacement | null>(null);
  const open = placement !== null;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const close = (refocus = false) => {
    setPlacement(null);
    if (refocus) triggerRef.current?.focus();
  };

  const place = () => {
    const trigger = triggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = menuRef.current?.offsetWidth ?? 192;
    const menuHeight = menuRef.current?.offsetHeight ?? 0;
    const rtl = getComputedStyle(trigger).direction === 'rtl';
    // The menu's end edge lines up with the trigger's end edge (left in Arabic).
    const preferredLeft = rtl ? rect.left : rect.right - menuWidth;
    const left = Math.min(Math.max(preferredLeft, VIEWPORT_MARGIN), window.innerWidth - menuWidth - VIEWPORT_MARGIN);
    const below = window.innerHeight - rect.bottom - VIEWPORT_MARGIN;
    const above = rect.top - VIEWPORT_MARGIN;
    const upward = menuHeight > below && above > below;
    const room = (upward ? above : below) - MENU_GAP;
    const top = upward ? rect.top - MENU_GAP - Math.min(menuHeight, room) : rect.bottom + MENU_GAP;
    setPlacement({ top, left, maxHeight: room });
  };

  useEffect(() => {
    if (!open) return undefined;
    // Second pass once the menu has its real size (it may need to open upward).
    place();
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not(:disabled)')?.focus();
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target) && !triggerRef.current?.contains(target)) close();
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(true); };
    const onScroll = (event: Event) => { if (!menuRef.current?.contains(event.target as Node)) close(); };
    const onResize = () => close();
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
    // `place` and `close` only touch refs and state setters; this runs once per opening.
  }, [open]);

  const onMenuKey = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const found = menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled)');
    const entries: HTMLElement[] = found ? Array.from(found) : [];
    if (!entries.length) return;
    const index = entries.findIndex((entry) => entry === document.activeElement);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? entries.length - 1
        : (index + (event.key === 'ArrowDown' ? 1 : -1) + entries.length) % entries.length;
    entries[next]?.focus();
  };

  const itemClass = (item: RowMenuItem) => cn(
    'flex min-h-11 w-full items-center gap-2.5 rounded-control px-3 text-start text-sm outline-none transition-colors hover:bg-surface focus-visible:bg-surface lg:min-h-9',
    item.tone === 'danger' ? 'text-danger hover:bg-danger-soft focus-visible:bg-danger-soft' : 'text-ink',
    item.current && 'font-semibold',
  );
  const itemBody = (item: RowMenuItem) => (
    <>
      {item.icon ? <item.icon className={cn('size-4 shrink-0', item.tone === 'danger' ? 'text-danger' : 'text-muted')} aria-hidden /> : null}
      <span className="flex-1">{item.label}</span>
      {item.current ? <Check className="size-4 shrink-0 text-brand" aria-hidden /> : null}
    </>
  );

  return (
    <>
      <Button
        ref={triggerRef}
        variant="ghost"
        size="sm"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={(event) => { event.stopPropagation(); if (open) close(); else place(); }}
        className={cn('w-11 px-0 text-muted hover:text-ink lg:w-9', open && 'bg-surface text-ink', className)}
      >
        <Ellipsis className="size-4" aria-hidden />
      </Button>
      {placement && typeof document !== 'undefined' ? createPortal(
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKey}
          onClick={(event) => event.stopPropagation()}
          style={{ top: placement.top, left: placement.left, maxHeight: placement.maxHeight }}
          className="scroll-thin fixed z-50 min-w-48 overflow-y-auto rounded-card border border-line bg-paper p-1 shadow-panel"
        >
          {items.map((item) => (
            <div key={item.label} role="none">
              {item.separated ? <div role="separator" className="mx-1 my-1 border-t border-line" /> : null}
              {item.href && !item.disabled ? (
                <Link role="menuitem" href={item.href} className={itemClass(item)} onClick={() => close()}>
                  {itemBody(item)}
                </Link>
              ) : (
                <button
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  aria-current={item.current || undefined}
                  className={cn(itemClass(item), 'disabled:pointer-events-none disabled:opacity-50')}
                  onClick={() => { close(true); item.onSelect?.(); }}
                >
                  {itemBody(item)}
                </button>
              )}
            </div>
          ))}
        </div>,
        document.body,
      ) : null}
    </>
  );
}

/**
 * A table row as a card, for phones (decision D7). Render a list of these under
 * `lg:hidden` and the `DataTable` under `hidden lg:block`.
 */
export function RowCard({
  href,
  onSelect,
  title,
  badge,
  meta,
  aside,
  actions,
  className,
}: {
  href?: string;
  /** Makes the whole card a button (when there is no page to link to). */
  onSelect?: () => void;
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
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="min-w-0 truncate font-semibold text-ink">{title}</div>
        {badge ? <div className="shrink-0">{badge}</div> : null}
      </div>
      {meta || aside ? (
        <div className="flex min-w-0 items-end justify-between gap-3">
          <div className="min-w-0 space-y-0.5 text-sm">{meta}</div>
          {aside ? <div className="shrink-0 text-end">{aside}</div> : null}
        </div>
      ) : null}
    </>
  );
  return (
    // `min-w-0` + one shrinkable grid column: a long one-line name must truncate, not widen the card.
    <li className={cn('min-w-0 rounded-card border border-line bg-paper shadow-card', className)}>
      {href ? (
        <Link href={href} className="grid grid-cols-1 gap-2 rounded-card p-3.5 transition-colors hover:bg-surface/70">
          {body}
        </Link>
      ) : onSelect ? (
        <button type="button" onClick={onSelect} className="grid w-full grid-cols-1 gap-2 rounded-card p-3.5 text-start transition-colors hover:bg-surface/70">
          {body}
        </button>
      ) : (
        <div className="grid grid-cols-1 gap-2 p-3.5">{body}</div>
      )}
      {actions ? <div className="flex justify-end gap-1 border-t border-line px-2 py-1.5">{actions}</div> : null}
    </li>
  );
}
