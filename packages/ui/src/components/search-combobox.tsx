'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import { cn } from '../lib/cn';

export interface SearchComboboxOption {
  value: string;
  label: string;
  /** A second thing to match and show, e.g. the employee code. */
  hint?: string;
}

export interface SearchComboboxProps {
  /** The committed free-text search (usually from `useListState`). */
  value: string;
  /** Free text: called ~300ms after typing stops, and at once on clear or Enter. */
  onChange: (value: string) => void;
  /** Everything the box can suggest; it filters them itself on every keystroke. */
  options: readonly SearchComboboxOption[];
  /** The picked option's value, or empty for none. */
  selected?: string;
  /** A suggestion was picked, or `null` when typing or clearing drops the pick. */
  onSelect: (value: string | null) => void;
  placeholder: string;
  /** Accessible name. */
  label: string;
  /** `/` anywhere on the page focuses this box. Give it to one box per page. */
  shortcut?: boolean;
  /** At most this many suggestions show at once; the default shows them all. */
  maxResults?: number;
  className?: string;
}

const DEBOUNCE_MS = 300;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

const normalize = (text: string) => text.trim().toLocaleLowerCase('ar');

/**
 * The list search box with suggestions: clicking it lists every option, every keystroke
 * narrows that list, and picking one narrows the page to it. Text that is not picked
 * still searches, as the plain search box does.
 */
export function SearchCombobox({
  value, onChange, options, selected = '', onSelect, placeholder, label, shortcut = false, maxResults, className,
}: SearchComboboxProps) {
  const id = useId();
  const listId = `${id}-options`;
  const picked = options.find((option) => option.value === selected);
  const shown = picked?.label ?? value;
  const [draft, setDraft] = useState(shown);
  const [open, setOpen] = useState(false);
  /** Whether the text was typed since the list opened; until then it lists everything. */
  const [typed, setTyped] = useState(false);
  const [active, setActive] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Follow the committed text or pick when something else changes it (clear-all, Back).
  const [synced, setSynced] = useState(shown);
  if (synced !== shown) {
    setSynced(shown);
    setDraft(shown);
  }

  useEffect(() => () => clearTimeout(timer.current), []);

  useEffect(() => {
    if (!shortcut) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === '/' && !event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target)) {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [shortcut]);

  const needle = typed ? normalize(draft) : '';
  const matches = !open ? [] : (needle
    ? options.filter((option) => normalize(option.label).includes(needle)
      || (option.hint !== undefined && normalize(option.hint).includes(needle)))
    : options).slice(0, maxResults);
  // An empty list waiting for the employees to load stays closed; a search with no match says so.
  const expanded = open && (matches.length > 0 || needle.length > 0);
  const openAll = () => {
    if (open) return;
    setOpen(true);
    setTyped(false);
    setActive(-1);
  };

  const commit = (next: string) => {
    clearTimeout(timer.current);
    const trimmed = next.trim();
    if (trimmed !== value.trim()) onChange(trimmed);
  };
  const pick = (option: SearchComboboxOption) => {
    clearTimeout(timer.current);
    setDraft(option.label);
    setOpen(false);
    setActive(-1);
    onSelect(option.value);
  };
  const clear = () => {
    setDraft('');
    setOpen(false);
    setActive(-1);
    if (selected) onSelect(null);
    commit('');
  };

  return (
    <div className={cn('relative min-w-0 flex-1', className)}>
      <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" aria-hidden />
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={label}
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        {...(expanded && active >= 0 && matches[active] ? { 'aria-activedescendant': `${id}-option-${active}` } : {})}
        placeholder={placeholder}
        value={draft}
        autoComplete="off"
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          setOpen(true);
          setTyped(true);
          setActive(-1);
          if (selected) onSelect(null);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), DEBOUNCE_MS);
        }}
        onClick={openAll}
        onFocus={openAll}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && !open) {
            event.preventDefault();
            openAll();
          } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!matches.length) return;
            event.preventDefault();
            const step = event.key === 'ArrowDown' ? 1 : -1;
            setActive((current) => (current + step + matches.length) % matches.length);
          } else if (event.key === 'Enter') {
            const option = expanded && active >= 0 ? matches[active] : undefined;
            if (option) {
              event.preventDefault();
              pick(option);
            } else {
              setOpen(false);
              commit(draft);
            }
          } else if (event.key === 'Escape') {
            if (expanded) {
              event.preventDefault();
              setOpen(false);
            } else if (draft) {
              event.preventDefault();
              clear();
            }
          }
        }}
        className="h-11 w-full rounded-control border border-line-strong bg-paper ps-9 pe-10 text-sm text-ink placeholder:text-muted hover:border-muted"
      />
      {draft ? (
        <button
          type="button"
          aria-label="مسح البحث"
          onClick={() => {
            clear();
            inputRef.current?.focus();
          }}
          className="absolute inset-y-0 end-1 my-auto grid size-9 place-items-center rounded-control text-muted hover:bg-gold-soft hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      ) : shortcut ? (
        <kbd
          aria-hidden
          className="pointer-events-none absolute inset-y-0 end-3 my-auto hidden h-5 items-center rounded border border-line px-1.5 text-xs text-muted lg:inline-flex"
        >
          /
        </kbd>
      ) : null}
      {expanded ? (
        <div className="absolute inset-x-0 top-full z-30 mt-1 rounded-control border border-line bg-paper p-1 shadow-lg">
          <ul id={listId} role="listbox" aria-label={label} className="scroll-thin max-h-72 overflow-y-auto">
            {matches.map((option, index) => (
              <li
                key={option.value}
                id={`${id}-option-${index}`}
                role="option"
                aria-selected={option.value === selected}
                // Keep focus in the box so the click lands before blur closes the list.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => pick(option)}
                onMouseEnter={() => setActive(index)}
                className={cn(
                  'flex min-h-10 cursor-pointer items-center justify-between gap-3 rounded-control px-3 py-2 text-sm',
                  index === active ? 'bg-surface text-ink' : 'text-ink hover:bg-surface',
                )}
              >
                <span className="min-w-0 truncate">{option.label}</span>
                {option.hint ? <span className="tabular shrink-0 text-xs text-muted">{option.hint}</span> : null}
              </li>
            ))}
          </ul>
          {!matches.length ? <p className="px-3 py-3 text-center text-sm text-muted">لا توجد نتائج مطابقة</p> : null}
        </div>
      ) : null}
    </div>
  );
}
