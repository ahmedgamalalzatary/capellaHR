'use client';

import { Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

import { cn } from '../lib/cn';

export interface SearchInputProps {
  /** The committed search (usually from `useListState`). */
  value: string;
  /** Called ~300ms after typing stops, and at once on clear or Enter. */
  onChange: (value: string) => void;
  /** Says what the box searches, e.g. "رقم الفاتورة أو اسم العميل أو الهاتف". */
  placeholder: string;
  /** Accessible name. */
  label: string;
  /** `/` anywhere on the page focuses this box. Give it to one box per page. */
  shortcut?: boolean;
  id?: string;
  className?: string;
}

const DEBOUNCE_MS = 300;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement
  && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

/**
 * The list search box. Typing waits for a pause before searching so the server is not
 * asked on every letter; Esc clears; a clear button appears once there is text.
 */
export function SearchInput({ value, onChange, placeholder, label, shortcut = false, id, className }: SearchInputProps) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  // Follow the committed value when something else changes it (clear-all, a barcode scan, Back).
  const [committed, setCommitted] = useState(value);
  if (committed !== value) {
    setCommitted(value);
    setDraft(value);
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

  const commit = (next: string) => {
    clearTimeout(timer.current);
    const trimmed = next.trim();
    if (trimmed !== value.trim()) onChange(trimmed);
  };

  return (
    <div className={cn('relative min-w-0 flex-1', className)}>
      <Search className="pointer-events-none absolute inset-y-0 start-3 my-auto size-4 text-muted" aria-hidden />
      <input
        ref={inputRef}
        id={id}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={draft}
        autoComplete="off"
        onChange={(event) => {
          const next = event.target.value;
          setDraft(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => commit(next), DEBOUNCE_MS);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') commit(draft);
          if (event.key === 'Escape' && draft) {
            event.preventDefault();
            setDraft('');
            commit('');
          }
        }}
        className={cn(
          'h-11 w-full rounded-control border border-line-strong bg-paper ps-9 pe-10 text-sm text-ink placeholder:text-muted hover:border-muted',
          '[&::-webkit-search-cancel-button]:hidden',
        )}
      />
      {draft ? (
        <button
          type="button"
          aria-label="مسح البحث"
          onClick={() => {
            setDraft('');
            commit('');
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
    </div>
  );
}
