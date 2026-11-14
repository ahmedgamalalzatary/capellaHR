'use client';

import { Calendar, CalendarRange, Check, ChevronDown, ListFilter, RotateCcw, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { cn } from '../lib/cn';
import { cairoToday, dateRangeLabel, datePresets, matchDatePreset } from '../lib/date-presets';
import { Button } from './button';

export interface FilterOption {
  value: string;
  label: string;
}

interface FilterBase {
  /** Stable id, also used for the filter's tag. */
  key: string;
  label: string;
  icon?: LucideIcon;
  /** Shown as the value while the filter is off, e.g. "كل الحالات". */
  allLabel: string;
  /** Greyed out with `disabledHint` explaining why (e.g. "اختر فرعًا أولًا"). */
  disabled?: boolean;
  disabledHint?: string;
}

export interface SelectFilter extends FilterBase {
  kind: 'select';
  options: readonly FilterOption[];
  /** '' means off. */
  value: string;
  onChange: (value: string) => void;
}

export interface DateRangeFilter extends FilterBase {
  kind: 'date-range';
  /** `YYYY-MM-DD` or ''. */
  from: string;
  to: string;
  onChange: (from: string, to: string) => void;
}

export interface MonthFilter extends FilterBase {
  kind: 'month';
  /** `YYYY-MM`, or '' for every month. */
  value: string;
  onChange: (value: string) => void;
  /**
   * The list always shows one month (e.g. payroll): there is no "all months"
   * choice, and the month never counts as an active filter or gets a tag.
   */
  required?: boolean;
}

export type FilterDef = SelectFilter | DateRangeFilter | MonthFilter;

const monthFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'UTC', month: 'long', year: 'numeric' });
/** `2026-11` → "نوفمبر 2026". */
export const monthLabel = (month: string) => (
  /^\d{4}-\d{2}$/.test(month) ? monthFormat.format(new Date(`${month}-01T00:00:00Z`)) : month
);
/** The Cairo month `offset` months from now, as `YYYY-MM`. */
const cairoMonth = (offset = 0) => {
  const [year = 0, month = 1] = cairoToday().split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return date.toISOString().slice(0, 7);
};

/** The value a filter shows while it is on, or `null` while it is off. */
export function filterValueLabel(filter: FilterDef): string | null {
  if (filter.kind === 'date-range') {
    return filter.from || filter.to ? dateRangeLabel(filter.from, filter.to) : null;
  }
  if (filter.kind === 'month') return filter.value && !filter.required ? monthLabel(filter.value) : null;
  if (!filter.value) return null;
  return filter.options.find((option) => option.value === filter.value)?.label ?? filter.value;
}

/** Number of filters currently on. */
export function activeFilterCount(filters: readonly FilterDef[]): number {
  return filters.filter((filter) => filterValueLabel(filter) !== null).length;
}

/** Clears one filter. */
export function clearFilter(filter: FilterDef): void {
  if (filter.kind === 'date-range') filter.onChange('', '');
  else if (filter.kind === 'month' && filter.required) return;
  else filter.onChange('');
}

export interface FilterMenuProps {
  filters: readonly FilterDef[];
  /** Turns every filter off (search is cleared by the page's own "مسح الكل"). */
  onReset: () => void;
  /** Result count shown on the phone sheet's confirm button. */
  resultCount?: number;
  className?: string;
}

/** Long option lists get a filter box. */
const SEARCHABLE_FROM = 8;

/**
 * The single "تصفية" control every list uses (decision D4): one button with the number
 * of active filters; it opens a menu where each filter shows its current value and
 * expands to its choices. On phones the menu is a bottom sheet.
 */
export function FilterMenu({ filters, onReset, resultCount, className }: FilterMenuProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const count = activeFilterCount(filters);

  const close = (restoreFocus = true) => {
    setOpen(false);
    setExpanded(null);
    if (restoreFocus) buttonRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setExpanded(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
        setExpanded(null);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={cn('relative', className)}>
      <Button
        ref={buttonRef}
        variant="secondary"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
        className={cn(open && 'border-brand')}
      >
        <SlidersHorizontal className="size-4" aria-hidden />
        تصفية
        {count ? (
          <span className="grid h-5 min-w-5 place-items-center rounded-full bg-brand px-1.5 text-xs text-paper tabular">
            <span className="sr-only">عدد عوامل التصفية النشطة: </span>
            {count}
          </span>
        ) : null}
      </Button>

      {open ? (
        <>
          <div aria-hidden className="fixed inset-0 z-40 bg-ink/40 md:hidden" onClick={() => close(false)} />
          <div
            id={panelId}
            role="dialog"
            aria-label="تصفية"
            className={cn(
              'fixed inset-x-0 bottom-0 z-50 flex max-h-[85dvh] flex-col rounded-t-2xl bg-paper shadow-panel',
              'pb-[max(0.75rem,env(safe-area-inset-bottom))]',
              'md:absolute md:inset-x-auto md:bottom-auto md:end-0 md:top-full md:mt-1.5 md:max-h-[min(32rem,80dvh)] md:w-80 md:rounded-card md:border md:border-line md:pb-0',
            )}
          >
            <div className="px-4 pt-2 md:hidden">
              <span aria-hidden className="mx-auto mb-2 block h-1 w-10 rounded-full bg-line-strong" />
              <p className="text-lg font-semibold">تصفية</p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-2 md:p-1.5">
              {filters.map((filter) => (
                <FilterRow
                  key={filter.key}
                  filter={filter}
                  expanded={expanded === filter.key}
                  onToggle={() => setExpanded((current) => (current === filter.key ? null : filter.key))}
                  onDone={() => setExpanded(null)}
                />
              ))}
            </div>
            <div className="flex gap-2 border-t border-line p-2 md:p-1.5">
              <button
                type="button"
                disabled={!count}
                onClick={() => {
                  onReset();
                  setExpanded(null);
                }}
                className="flex min-h-11 flex-1 items-center gap-2.5 rounded-control px-2.5 text-sm text-muted hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-50 md:min-h-10"
              >
                <RotateCcw className="size-4" aria-hidden />
                إعادة الضبط
              </button>
              <Button className="flex-[2] md:hidden" onClick={() => close()}>
                {resultCount === undefined ? 'عرض النتائج' : `عرض ${resultCount} نتيجة`}
              </Button>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

function FilterRow({
  filter,
  expanded,
  onToggle,
  onDone,
}: {
  filter: FilterDef;
  expanded: boolean;
  onToggle: () => void;
  onDone: () => void;
}) {
  const Icon = filter.icon ?? (filter.kind === 'date-range' ? Calendar : filter.kind === 'month' ? CalendarRange : ListFilter);
  // A required month is always set: it shows its month without counting as "on".
  const value = filter.kind === 'month' && filter.required && filter.value ? monthLabel(filter.value) : filterValueLabel(filter);
  const listId = useId();

  return (
    <div className={cn('rounded-control', expanded && 'bg-surface')}>
      <button
        type="button"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        disabled={filter.disabled}
        onClick={onToggle}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-control px-2.5 text-start text-sm font-medium text-ink hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60 md:min-h-10"
      >
        <Icon className="size-4 shrink-0 text-muted" aria-hidden />
        <span className="shrink-0">{filter.label}</span>
        <span className={cn('ms-auto truncate text-xs', value ? 'font-semibold text-gold-text' : 'font-normal text-muted')}>
          {filter.disabled && filter.disabledHint ? filter.disabledHint : (value ?? filter.allLabel)}
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-muted transition-transform', expanded && 'rotate-180')} aria-hidden />
      </button>
      {expanded ? (
        <div id={listId} className="px-1.5 pb-1.5">
          {filter.kind === 'select' ? (
            <SelectOptions filter={filter} onDone={onDone} />
          ) : filter.kind === 'month' ? (
            <MonthOptions filter={filter} onDone={onDone} />
          ) : (
            <DateOptions filter={filter} onDone={onDone} />
          )}
        </div>
      ) : null}
    </div>
  );
}

function OptionButton({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: string }) {
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={selected}
      onClick={onClick}
      className={cn(
        'flex min-h-11 w-full items-center justify-between gap-2 rounded-control px-2.5 text-start text-sm hover:bg-paper md:min-h-9',
        selected ? 'font-semibold text-brand' : 'text-ink',
      )}
    >
      <span className="truncate">{children}</span>
      {selected ? <Check className="size-4 shrink-0 text-gold-text" aria-hidden /> : null}
    </button>
  );
}

function SelectOptions({ filter, onDone }: { filter: SelectFilter; onDone: () => void }) {
  const [query, setQuery] = useState('');
  const searchable = filter.options.length >= SEARCHABLE_FROM;
  const needle = query.trim();
  const options = needle ? filter.options.filter((option) => option.label.includes(needle)) : filter.options;
  const pick = (value: string) => {
    filter.onChange(value);
    onDone();
  };

  return (
    <div role="menu" aria-label={filter.label} className="grid gap-0.5">
      {searchable ? (
        <input
          type="search"
          aria-label={`بحث في ${filter.label}`}
          placeholder="ابحث…"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="mb-1 h-10 w-full rounded-control border border-line-strong bg-paper px-2.5 text-sm placeholder:text-muted"
        />
      ) : null}
      <OptionButton selected={!filter.value} onClick={() => pick('')}>{filter.allLabel}</OptionButton>
      <div className={cn('grid gap-0.5', searchable && 'max-h-60 overflow-y-auto scroll-thin')}>
        {options.map((option) => (
          <OptionButton key={option.value} selected={filter.value === option.value} onClick={() => pick(option.value)}>
            {option.label}
          </OptionButton>
        ))}
        {needle && options.length === 0 ? <p className="px-2.5 py-2 text-xs text-muted">لا توجد نتائج مطابقة.</p> : null}
      </div>
    </div>
  );
}

function MonthOptions({ filter, onDone }: { filter: MonthFilter; onDone: () => void }) {
  const inputId = useId();
  const current = cairoMonth();
  const previous = cairoMonth(-1);
  const pick = (value: string) => {
    filter.onChange(value);
    onDone();
  };
  return (
    <div role="menu" aria-label={filter.label} className="grid gap-0.5">
      {filter.required ? null : (
        <OptionButton selected={!filter.value} onClick={() => pick('')}>{filter.allLabel}</OptionButton>
      )}
      <OptionButton selected={filter.value === current} onClick={() => pick(current)}>هذا الشهر</OptionButton>
      <OptionButton selected={filter.value === previous} onClick={() => pick(previous)}>الشهر الماضي</OptionButton>
      <label htmlFor={inputId} className="grid gap-1 px-1 pt-1 text-xs text-muted">
        شهر محدد
        <input
          id={inputId}
          type="month"
          value={filter.value}
          {...(filter.required ? { max: current } : {})}
          onChange={(event) => { if (event.target.value || !filter.required) filter.onChange(event.target.value); }}
          className="h-10 w-full rounded-control border border-line-strong bg-paper px-2 text-sm text-ink tabular"
        />
      </label>
    </div>
  );
}

function DateOptions({ filter, onDone }: { filter: DateRangeFilter; onDone: () => void }) {
  const presets = datePresets();
  const active = matchDatePreset(filter.from, filter.to);
  const custom = Boolean((filter.from || filter.to) && !active);
  const [showCustom, setShowCustom] = useState(custom);
  const fromId = useId();
  const toId = useId();

  return (
    <div role="menu" aria-label={filter.label} className="grid gap-0.5">
      <OptionButton selected={!filter.from && !filter.to} onClick={() => { filter.onChange('', ''); onDone(); }}>
        {filter.allLabel}
      </OptionButton>
      {presets.map((preset) => (
        <OptionButton
          key={preset.key}
          selected={active?.key === preset.key}
          onClick={() => { filter.onChange(preset.from, preset.to); onDone(); }}
        >
          {preset.label}
        </OptionButton>
      ))}
      <OptionButton selected={custom || showCustom} onClick={() => setShowCustom(true)}>فترة محددة</OptionButton>
      {showCustom || custom ? (
        <div className="grid grid-cols-2 gap-2 px-1 pt-1">
          <label htmlFor={fromId} className="grid gap-1 text-xs text-muted">
            من
            <input
              id={fromId}
              type="date"
              value={filter.from}
              max={filter.to || undefined}
              onChange={(event) => filter.onChange(event.target.value, filter.to)}
              className="h-10 w-full rounded-control border border-line-strong bg-paper px-2 text-sm text-ink tabular"
            />
          </label>
          <label htmlFor={toId} className="grid gap-1 text-xs text-muted">
            إلى
            <input
              id={toId}
              type="date"
              value={filter.to}
              min={filter.from || undefined}
              onChange={(event) => filter.onChange(filter.from, event.target.value)}
              className="h-10 w-full rounded-control border border-line-strong bg-paper px-2 text-sm text-ink tabular"
            />
          </label>
        </div>
      ) : null}
    </div>
  );
}
