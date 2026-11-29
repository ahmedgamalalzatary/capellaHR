'use client';

import { useQuery } from '@tanstack/react-query';

import { SearchCombobox, type SearchComboboxOption } from '@capella/ui';

import { fetchAllPages } from '@/lib/api/fetch-all';

import { listEmployees } from '../api/employees-api';
import { employeeQueryKeys } from '../query-keys';

/** Reads a picked employee id from the address; anything else is no pick. */
export const employeeIdFrom = (value: string): number | undefined =>
  /^\d+$/.test(value) ? Number(value) : undefined;

/** The filter tag for a picked employee, so "clear all" and the empty state see it. */
export const employeeTags = (employeeId: string, onRemove: () => void) =>
  employeeIdFrom(employeeId) === undefined ? [] : [{ key: 'emp', label: 'موظف محدد', onRemove }];

/**
 * A list page's search box that also suggests employees by name or code as you type.
 * Picking one narrows the page to that employee; other text searches as before.
 */
export function EmployeeSearch({ value, onChange, employeeId, onEmployee, label, placeholder = 'اسم الموظف أو الكود', className }: {
  value: string;
  onChange: (value: string) => void;
  /** The picked employee's id from the address, or empty. */
  employeeId: string;
  onEmployee: (employeeId: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  // Former employees still own past records, so they are suggested too.
  const employees = useQuery({
    queryKey: employeeQueryKeys.searchOptions(),
    queryFn: () => fetchAllPages((page) => listEmployees({ page, status: 'all' })),
    staleTime: 5 * 60_000,
  });
  const options: SearchComboboxOption[] = (employees.data ?? []).map((employee) => ({
    value: String(employee.id),
    label: employee.fullName,
    hint: String(employee.employeeCode),
  }));
  return (
    <SearchCombobox
      shortcut
      label={label}
      placeholder={placeholder}
      value={value}
      onChange={onChange}
      options={options}
      selected={employeeId}
      onSelect={(next) => onEmployee(next ?? '')}
      {...(className === undefined ? {} : { className })}
    />
  );
}
