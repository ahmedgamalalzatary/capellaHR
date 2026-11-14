/**
 * The suppliers page keeps its tab, search, filters, sort and page in the address
 * (decision D5). The two tabs share the search box, status, sort and page; changing
 * tab clears them because each tab searches and sorts different things.
 */
export const SUPPLIERS_LIST_DEFAULTS: Readonly<Record<
  'tab' | 'q' | 'status' | 'supplier' | 'from' | 'to' | 'sort' | 'dir',
  string
>> = {
  /** Purchases are the daily work, so they open first. */
  tab: 'purchases',
  q: '',
  status: '',
  supplier: '',
  from: '',
  to: '',
  sort: '',
  dir: '',
};

export type SuppliersListKey = keyof typeof SUPPLIERS_LIST_DEFAULTS;

export const SUPPLIERS_CLEAR: Partial<Record<SuppliersListKey, string>> = {
  q: '', status: '', supplier: '', from: '', to: '', sort: '', dir: '',
};

export const SUPPLIER_STATUS_LABELS: Record<string, string> = { active: 'نشط', inactive: 'موقوف' };
export const PURCHASE_STATUS_LABELS: Record<string, string> = { posted: 'مُرحّلة', cancelled: 'ملغاة' };
