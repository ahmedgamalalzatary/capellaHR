import type { PublicCashierAccount, SaveCashierAccountInput } from '@capella/contracts';

import { api } from '@/lib/api/client';

export type CashierAccount = PublicCashierAccount;

export type CashierAccountOrderBy = 'username' | 'branch' | 'role';

export interface ListCashierAccountsParams {
  search?: string;
  branchId?: number;
  role?: 'cashier' | 'reception';
  active?: boolean;
  orderBy?: CashierAccountOrderBy;
  orderDir?: 'asc' | 'desc';
  page?: number;
  pageSize?: number;
}

export function listCashierAccounts(params: ListCashierAccountsParams = {}) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') query.set(key, String(value));
  }
  const suffix = query.size > 0 ? `?${query.toString()}` : '';
  return api.getPage<CashierAccount>(`/auth/cashier-accounts${suffix}`);
}

/** Branch cashier credentials are saved together. */
export function saveCashierAccount(input: SaveCashierAccountInput) {
  return api.put<CashierAccount>('/auth/cashier-accounts', input);
}

export function setCashierAccountStatus(accountId: number, active: boolean) {
  return api.patch<CashierAccount>(`/auth/cashier-accounts/${accountId}/status`, { active });
}

/**
 * Retires the branch login for good. The invoices and shifts it acted on keep
 * pointing at it, so the account is withdrawn rather than erased.
 */
export function deleteCashierAccount(accountId: number) {
  return api.delete<CashierAccount>(`/auth/cashier-accounts/${accountId}`);
}

