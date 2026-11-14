'use client';

import { useIsMutating } from '@tanstack/react-query';
import { Building2 } from 'lucide-react';

import { cn, ListEmpty } from '@capella/ui';

import { usePageBranch } from '@/hooks/use-branches';

/**
 * The admin's single branch control, in the top bar on every page (the branch every
 * POS page works on). Cashiers and reception never see it: they are pinned to their branch.
 */
export function BranchPicker({ className }: { className?: string }) {
  const { isAdmin, branchId, setBranchId, branches } = usePageBranch();
  // Switching branch while a change is being saved would apply it to the wrong branch's view.
  const saving = useIsMutating() > 0;
  if (!isAdmin) return null;
  const single = branches.data?.length === 1;
  return (
    <label className={cn('relative flex min-w-0 items-center', className)}>
      <span className="sr-only">الفرع</span>
      <Building2 className="pointer-events-none absolute start-2.5 size-4 text-muted" aria-hidden />
      <select
        value={branchId ?? ''}
        disabled={branches.isPending || branches.isError || single || saving}
        onChange={(event) => setBranchId(event.target.value ? Number(event.target.value) : undefined)}
        className={cn(
          'h-11 w-full min-w-0 truncate rounded-control border bg-paper ps-8 pe-3 text-sm font-medium text-ink lg:h-9',
          branchId === undefined ? 'border-gold-text text-gold-text' : 'border-line-strong hover:border-muted',
          'disabled:opacity-100',
        )}
      >
        {branches.isPending ? <option value="">جارٍ تحميل الفروع…</option> : null}
        {branches.isError ? <option value="">تعذر تحميل الفروع</option> : null}
        {branches.isSuccess && !single ? <option value="">اختر الفرع</option> : null}
        {branches.data?.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}
      </select>
    </label>
  );
}

/** Shown by a page while an admin has not picked a branch in the top bar. */
export function BranchRequired({ what }: { what: string }) {
  const { branches } = usePageBranch();
  if (branches.isSuccess && branches.data.length === 0) {
    return <ListEmpty variant="empty" icon={Building2} title="لا توجد فروع" description="أضف فرعًا من نظام الموارد البشرية أولًا." />;
  }
  return (
    <ListEmpty
      variant="empty"
      icon={Building2}
      title="اختر الفرع"
      description={`اختر الفرع من الشريط العلوي لعرض ${what}.`}
    />
  );
}
