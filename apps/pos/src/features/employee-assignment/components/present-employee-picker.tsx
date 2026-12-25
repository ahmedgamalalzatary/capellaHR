'use client';

import { useQuery } from '@tanstack/react-query';
import { Check, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';

import { Button, Card, EmptyState, Select, cn } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { Notice } from '@/components/feedback/notice';
import { ApiError } from '@/lib/api/client';

import { listAssignableEmployees, listReassignmentEmployees, type AssignableEmployee } from '../api/assignable-employees-api';
import { employeeAssignmentQueryKeys } from '../query-keys';

const serverErrorMessage = (error: unknown): string | undefined => {
  if (!error) return undefined;
  return error instanceof ApiError ? error.message : 'حدث خطأ غير متوقع. حاول مرة أخرى.';
};

const STALE_SELECTION_MESSAGE = 'انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.';

/**
 * Picks the one employee an invoice is assigned to.
 *
 * Sales and cashier corrections require live attendance. Admin service
 * corrections may instead show the active branch directory; the server
 * independently checks the account role and employee eligibility.
 */
export function PresentEmployeePicker({
  selected,
  onSelect,
  branchId,
  forAdminReassignment = false,
  pinnedEmployeeCodes = [],
  compact = false,
}: {
  selected?: AssignableEmployee | null;
  onSelect: (employee: AssignableEmployee | null) => void;
  branchId?: number;
  forAdminReassignment?: boolean;
  /** Shown before everyone else, whenever they are in the list. */
  pinnedEmployeeCodes?: readonly number[];
  /** One dropdown instead of a list, and a one-line empty notice: for the one-screen sale. */
  compact?: boolean;
}) {
  const presentQuery = useQuery({
    queryKey: forAdminReassignment
      ? employeeAssignmentQueryKeys.reassignment(branchId)
      : employeeAssignmentQueryKeys.present(branchId),
    queryFn: () => forAdminReassignment
      ? listReassignmentEmployees(branchId!)
      : listAssignableEmployees(branchId === undefined ? {} : { branchId }),
    enabled: !forAdminReassignment || branchId !== undefined,
  });

  const isPinned = (employee: AssignableEmployee) => pinnedEmployeeCodes.includes(employee.employeeCode);
  const items = presentQuery.data && [
    ...presentQuery.data.filter(isPinned),
    ...presentQuery.data.filter((employee) => !isPinned(employee)),
  ];
  const [staleNotice, setStaleNotice] = useState(false);
  const staleSelection = Boolean(
    selected && items && !items.some(({ id }) => id === selected.id),
  );

  if (staleSelection && !staleNotice) setStaleNotice(true);
  useEffect(() => {
    if (staleSelection) onSelect(null);
  }, [staleSelection, onSelect]);

  return (
    <div className={cn('space-y-3', compact && 'space-y-2')}>
      {compact && (items?.length ?? 0) > 0 ? null : (
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm font-medium">{forAdminReassignment ? 'موظف الفرع' : 'الموظف المسجل حضوره'}</p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => void presentQuery.refetch()}
            disabled={presentQuery.isFetching}
          >
            <RefreshCw className="size-4" aria-hidden />
            تحديث
          </Button>
        </div>
      )}

      {staleNotice ? (
        <Notice tone="warning">{forAdminReassignment ? 'الموظف المحدد لم يعد متاحًا في هذا الفرع، اختر موظفًا آخر.' : STALE_SELECTION_MESSAGE}</Notice>
      ) : null}

      {presentQuery.isPending ? (
        <LoadingState label="جارٍ تحميل الموظفين…" align="start" className="p-0" />
      ) : presentQuery.isError ? (
        <EmptyState
          title={forAdminReassignment ? 'تعذر تحميل موظفي الفرع' : 'تعذر تحميل الموظفين المسجلين حضورًا'}
          description={serverErrorMessage(presentQuery.error)}
          action={
            <Button variant="secondary" size="sm" onClick={() => void presentQuery.refetch()}>
              إعادة المحاولة
            </Button>
          }
        />
      ) : compact && items && items.length > 0 ? (
        <div className="flex items-center gap-2">
          <Select
            aria-label={forAdminReassignment ? 'موظف الفرع' : 'الموظف المسجل حضوره'}
            className="min-w-0 flex-1"
            value={selected && !staleNotice ? String(selected.id) : ''}
            onChange={(event) => {
              setStaleNotice(false);
              onSelect(items.find(({ id }) => String(id) === event.target.value) ?? null);
            }}
          >
            <option value="">اختر الموظف</option>
            {items.map((employee) => (
              <option key={employee.id} value={employee.id}>{`${employee.fullName} (${employee.employeeCode})`}</option>
            ))}
          </Select>
          <Button
            variant="ghost"
            size="sm"
            aria-label="تحديث قائمة الموظفين"
            onClick={() => void presentQuery.refetch()}
            disabled={presentQuery.isFetching}
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        </div>
      ) : (items?.length ?? 0) === 0 && compact ? (
        <Notice tone="warning" className="text-xs">
          <p className="font-medium">{forAdminReassignment ? 'لا يوجد موظفون نشطون في هذا الفرع' : 'لا يوجد موظف مسجل حضورًا في الفرع الآن'}</p>
          <p>{forAdminReassignment ? 'أضف موظفًا نشطًا إلى الفرع أولًا.' : 'لا يمكن إسناد الفاتورة إلا لموظف مسجل حضوره، سجّل حضوره أولًا.'}</p>
        </Notice>
      ) : (items?.length ?? 0) === 0 ? (
        <EmptyState
          title={forAdminReassignment ? 'لا يوجد موظفون نشطون في هذا الفرع' : 'لا يوجد موظف مسجل حضورًا في الفرع الآن'}
          description={forAdminReassignment ? 'أضف موظفًا نشطًا إلى الفرع أولًا.' : 'لا يمكن إسناد الفاتورة إلا لموظف مسجل حضوره، سجّل حضوره أولًا.'}
        />
      ) : (
        <Card className="scroll-thin max-h-72 overflow-y-auto shadow-card">
          <ul>
            {(items ?? []).map((employee) => {
              const isSelected = selected?.id === employee.id && !staleNotice;
              return (
                <li key={employee.id} className="border-b border-line/60 last:border-b-0">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    className={cn(
                      'flex w-full items-center justify-between gap-3 px-4 py-3 text-start transition-colors hover:bg-surface',
                      isSelected && 'bg-surface',
                    )}
                    onClick={() => {
                      setStaleNotice(false);
                      onSelect(employee);
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-medium">{employee.fullName}</span>
                      <span className="tabular block text-sm text-muted">
                        {employee.employeeCode}
                      </span>
                    </span>
                    {isSelected ? (
                      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-success text-paper">
                        <Check className="size-3.5" aria-hidden />
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
      )}
    </div>
  );
}
