'use client';

import { Card, CardContent, CardHeader, CardTitle } from '@capella/ui';

import { PresentEmployeePicker, type AssignableEmployee } from '@/features/employee-assignment';

import { type Line } from './sale-primitives';

/** The branches' shared cashier employees: كاشير بيوتى سنتر (67) and كاشير كابيلا ستور (68). */
const PINNED_EMPLOYEE_CODES = [67, 68] as const;

/** The employee assigned to any line left unassigned. */
export function SaleDefaultEmployeeStep({
  branchId,
  employee,
  setEmployee,
  setLines,
}: {
  branchId?: number;
  employee: AssignableEmployee | null;
  setEmployee: (next: AssignableEmployee | null) => void;
  setLines: (update: (current: Line[]) => Line[]) => void;
}) {
  return (
    <Card className="shadow-card lg:shrink-0">
      <CardHeader className="lg:px-4 lg:py-2.5"><CardTitle>الموظف الافتراضي</CardTitle></CardHeader>
      <CardContent className="p-5 lg:p-3">
        <p className="mb-3 text-sm text-muted lg:mb-2 lg:text-xs">
          يُسند تلقائيًا للبنود التي لم يُحدد لها موظف، ويمكن تغيير موظف كل بند من قائمته.
        </p>
        <PresentEmployeePicker
          selected={employee}
          pinnedEmployeeCodes={PINNED_EMPLOYEE_CODES}
          compact
          onSelect={(next) => {
            setEmployee(next);
            // Fills the lines nobody has been assigned to yet; a line
            // the counter set by hand keeps its own employee.
            if (next) {
              setLines((current) => current.map((line) => (
                !line.employee
                  ? { ...line, employee: next }
                  : line
              )));
            }
          }}
          {...(branchId === undefined ? {} : { branchId })}
        />
      </CardContent>
    </Card>
  );
}
