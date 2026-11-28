export const cashierSessionQueryKeys = {
  all: ['cashier-sessions'] as const,
  current: (branchId?: number) => ['cashier-sessions', 'current', branchId ?? 'cashier'] as const,
  branches: ['cashier-sessions', 'branches'] as const,
  branchCashiers: ['cashier-sessions', 'branch-cashiers'] as const,
  list: (params: object) => ['cashier-sessions', 'list', params] as const,
  summary: (sessionId: number) => ['cashier-sessions', 'summary', sessionId] as const,
  report: (sessionId: number) => ['cashier-sessions', 'report', sessionId] as const,
  detail: (sessionId: number) => ['cashier-sessions', 'detail', sessionId] as const,
};
