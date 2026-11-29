/** Keeps all employee cache reads and invalidations under one feature-owned root. */
export const employeeQueryKeys = {
  all: ['employees'] as const,
  list: <T extends object>(filters: T) => ['employees', 'list', filters] as const,
  options: () => ['employees', 'options'] as const,
  /** Every employee, current and former, for the search box's suggestions. */
  searchOptions: () => ['employees', 'search-options'] as const,
  debts: (id: number) => ['employees', id, 'debts'] as const,
  settlement: (id: number) => ['employees', id, 'settlement'] as const,
};
