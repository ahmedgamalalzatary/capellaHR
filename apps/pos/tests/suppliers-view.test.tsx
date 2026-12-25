import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ branches: vi.fn(), createSupplier: vi.fn(), updateSupplier: vi.fn(), postPurchase: vi.fn(), cancelPurchase: vi.fn(), listPurchases: vi.fn(), listSuppliers: vi.fn(), listAllSuppliers: vi.fn(), listProducts: vi.fn() }));
const supplier = { id: 3, branchId: 2, name: 'مورد النيل', phone: '0100', notes: null, isActive: true, createdAt: '2026-08-05T10:00:00Z', updatedAt: '2026-08-05T10:00:00Z' };
const purchase = { id: 9, branchId: 2, supplierId: 3, supplierName: 'مورد النيل', status: 'posted', purchaseDate: '2026-08-05', total: '25.00', actingAccountId: 1, actingUsername: 'admin', cancelledAt: null, cancelledByAccountId: null, cancellationReason: null, correctsPurchaseId: null, correctedByPurchaseId: null, createdAt: '2026-08-05T10:00:00Z', lines: [{ id: 1, purchaseId: 9, branchId: 2, productId: 4, productNameSnapshot: 'شامبو', quantity: 2, unitCost: '12.50', previousUnitCost: '8.00', lineTotal: '25.00', postedBalanceAfter: 7, cancellationBalanceAfter: null }] };
const actor = vi.hoisted(() => ({ current: 'admin' as 'admin' | 'cashier' | 'reception' }));
vi.mock('../src/features/auth', () => ({
  useSession: () => ({
    isSuccess: true,
    data: { actor: actor.current === 'admin' ? { type: 'admin', accountId: 1 } : { type: actor.current, accountId: 2 } },
  }),
  useCanEdit: () => actor.current !== 'reception',
}));
vi.mock('../src/features/catalog', () => ({ listCatalogBranches: mocks.branches }));
vi.mock('../src/features/products/api/products-api', () => ({ listAllProducts: mocks.listProducts }));
vi.mock('../src/features/suppliers/api/suppliers-api', () => ({
  listAllSuppliers: mocks.listAllSuppliers, listSuppliers: mocks.listSuppliers,
  createSupplier: mocks.createSupplier, updateSupplier: mocks.updateSupplier, postPurchase: mocks.postPurchase,
  listPurchases: mocks.listPurchases, cancelPurchase: mocks.cancelPurchase,
}));

import { SuppliersPurchasesView } from '../src/features/suppliers';
import { api } from '../src/lib/api/client';
const renderView = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><SuppliersPurchasesView /></QueryClientProvider>);
  return queryClient;
};
const openPurchaseForm = async (withExpiry = true) => {
  fireEvent.click(await screen.findByRole('button', { name: 'إضافة فاتورة مشتريات' }));
  await screen.findByLabelText('المورد للمشتريات');
  if (withExpiry) fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
};
/** Suppliers live on their own tab; purchases open first. */
const showSuppliers = async () => fireEvent.click(await screen.findByRole('tab', { name: 'الموردون' }));
/** Row actions sit in the row's "⋯" menu; the desktop table renders before the phone cards. */
const rowAction = async (menu: string, action: string) => {
  fireEvent.click((await screen.findAllByRole('button', { name: menu }))[0]!);
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
};
const purchaseAction = (action: string) => rowAction('إجراءات المشتريات 9', action);
const supplierAction = (action: string) => rowAction(`إجراءات ${supplier.name}`, action);
const purchaseRow = async () => (await screen.findAllByText('#9'))[0]!.closest('tr')!;
/** Filters live in the "تصفية" menu: open it, pick a filter, choose an option. */
const filtersDialog = () => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  return existing ?? screen.getByRole('dialog', { name: 'تصفية' });
};
const pickFilter = async (label: string, option: string) => {
  const dialog = filtersDialog();
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(`^${label}`) }));
  fireEvent.click(await within(dialog).findByRole('menuitemradio', { name: option }));
};
const pickInvoiceProduct = (name: string | RegExp) => {
  fireEvent.click(screen.getByLabelText('المنتج'));
  fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name }));
};

beforeEach(() => vi.stubGlobal('scrollTo', vi.fn()));
beforeEach(() => {
  window.history.replaceState({}, '', '/suppliers');
  // The admin's branch is picked in the top bar, which lists branches through the API client.
  vi.spyOn(api, 'getPage').mockResolvedValue({ items: [{ id: 2, name: 'الرئيسي' }, { id: 5, name: 'الفرع الثاني' }], meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 } });
});
beforeEach(() => { sessionStorage.clear(); sessionStorage.setItem('capella:pos-admin-branch', '2'); actor.current = 'admin'; mocks.branches.mockResolvedValue({ items: [{ id: 2, name: 'الرئيسي' }, { id: 5, name: 'الفرع الثاني' }], meta: { page: 1, pageSize: 100, total: 2, totalPages: 1 } }); mocks.listSuppliers.mockResolvedValue({ items: [supplier], meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 } }); mocks.listAllSuppliers.mockResolvedValue([supplier]); mocks.listProducts.mockImplementation(async (params: { isActive?: boolean }) => ({ items: params.isActive ? [{ id: 4, name: 'شامبو', isActive: true }] : [{ id: 4, name: 'شامبو', isActive: true }, { id: 8, name: 'منتج قديم', isActive: false }] })); mocks.listPurchases.mockResolvedValue({ items: [purchase], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } }); mocks.createSupplier.mockResolvedValue(supplier); mocks.updateSupplier.mockResolvedValue(supplier); mocks.postPurchase.mockResolvedValue(purchase); mocks.cancelPurchase.mockResolvedValue({ ...purchase, status: 'cancelled' }); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.clearAllMocks(); });

describe('SuppliersPurchasesView', () => {
  it('prints every filtered purchase page and restores the screen afterward', async () => {
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    mocks.listPurchases.mockImplementation(async (params: { page?: number; pageSize?: number }) => ({
      items: params.page === 2 ? [{ ...purchase, id: 10, supplierName: 'مشتريات الصفحة الثانية', status: 'cancelled', cancellationReason: 'خطأ إدخال' }] : [purchase],
      meta: { page: params.page ?? 1, pageSize: params.pageSize ?? 20, total: 2, totalPages: 2 },
    }));
    renderView();
    await screen.findByRole('cell', { name: 'مورد النيل' });
    await pickFilter('المورد', 'مورد النيل');
    await waitFor(() => expect(screen.getByRole('button', { name: 'طباعة سجل المشتريات' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'طباعة سجل المشتريات' }));
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(mocks.listPurchases).toHaveBeenCalledWith({ branchId: 2, supplierId: 3, page: 2, pageSize: 100 });
    const sheet = document.querySelector('#print-root')!;
    expect(sheet.textContent).toContain('مشتريات الصفحة الثانية');
    expect(sheet.textContent).toContain('خطأ إدخال');
    expect(sheet.textContent).toContain('شامبو');
    expect(sheet.textContent).toContain('إجمالي المشتريات المُرحّلة');
    fireEvent(window, new Event('afterprint'));
    expect(document.querySelector('#print-root')).toBeNull();
    expect(document.body.classList.contains('printing-report')).toBe(false);
  });
  it.each(['admin', 'reception'] as const)('prints one purchase invoice from its row menu (%s)', async (role) => {
    actor.current = role;
    const print = vi.spyOn(window, 'print').mockImplementation(() => undefined);
    renderView();
    await screen.findByRole('cell', { name: 'مورد النيل' });
    await purchaseAction('طباعة الفاتورة');
    await waitFor(() => expect(print).toHaveBeenCalledOnce());
    expect(mocks.listPurchases).toHaveBeenCalledTimes(1);
    // The sales receipt's paper and shape, not an A4 report sheet.
    expect(document.querySelector('#print-root')).toBeNull();
    const slip = document.querySelector('[data-sale-print-root] [data-purchase-receipt]')!;
    expect(slip).not.toBeNull();
    expect(document.querySelector('[data-sale-print-root] style')!.textContent).toContain('@page');
    const text = slip.textContent!;
    expect(text).toContain('فاتورة مشتريات');
    expect(text).toContain('#9');
    expect(text).toContain('مورد النيل');
    expect(text).toContain('شامبو');
    expect(text).toContain('12.50');
    expect(text).toContain('25.00');
    expect(text).toContain('إجمالي الفاتورة');
    // A supplier slip carries no customer footer.
    expect(text).not.toContain('شكرًا لزيارتكم');
    fireEvent(window, new Event('afterprint'));
    await waitFor(() => expect(document.querySelector('[data-sale-print-root]')).toBeNull());
  });
  it('requires purchase batch expiry and warns without blocking an expired batch', async () => {
    renderView();
    await openPurchaseForm(false);
    fireEvent.change(screen.getByLabelText('المورد للمشتريات'), { target: { value: '3' } });
    pickInvoiceProduct(/شامبو/);
    fireEvent.change(screen.getByLabelText('تكلفة الوحدة'), { target: { value: '12.50' } });
    expect((screen.getByRole('button', { name: 'ترحيل المشتريات' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2020-01-01' } });
    expect(screen.getByText('هذه الدفعة منتهية الصلاحية. يمكن متابعة العملية.')).toBeDefined();
    expect((screen.getByRole('button', { name: 'ترحيل المشتريات' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('runs suppliers and purchases for a cashier branch without asking which branch', async () => {
    actor.current = 'cashier';
    renderView();

    // The server pins a cashier to the branch of their own account, so there is nothing to pick.
    await purchaseRow();
    expect(screen.queryByLabelText('الفرع')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'مورد جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المورد'), { target: { value: 'مورد جديد' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة المورد' }));

    await waitFor(() => expect(mocks.createSupplier).toHaveBeenCalledWith(expect.not.objectContaining({ branchId: expect.anything() })));
    expect(mocks.listPurchases).toHaveBeenCalledWith(expect.not.objectContaining({ branchId: expect.anything() }));
  });

  it('lets reception post a new purchase without managing suppliers or cancelling purchases', async () => {
    actor.current = 'reception';
    renderView();

    await purchaseRow();
    expect(screen.queryByRole('button', { name: 'مورد جديد' })).toBeNull();
    // Reception may print a purchase but not cancel or correct it.
    fireEvent.click(screen.getAllByRole('button', { name: 'إجراءات المشتريات 9' })[0]!);
    expect(await screen.findByRole('menuitem', { name: 'طباعة الفاتورة' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'إلغاء المشتريات' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    await openPurchaseForm();
    expect(screen.queryByRole('button', { name: 'مورد جديد' })).toBeNull();
    fireEvent.change(screen.getByLabelText('المورد للمشتريات'), { target: { value: '3' } });
    pickInvoiceProduct(/شامبو/);
    fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('تكلفة الوحدة'), { target: { value: '12.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'ترحيل المشتريات' }));

    await waitFor(() => expect(mocks.postPurchase).toHaveBeenCalledWith(expect.objectContaining({
      supplierId: 3, lines: [{ expiryDate: '2027-01-01', productId: 4, quantity: 2, unitCost: '12.50' }],
    })));
    expect(mocks.postPurchase).toHaveBeenCalledWith(expect.not.objectContaining({ branchId: expect.anything() }));
  });

  it('paginates the suppliers table', async () => {
    mocks.listSuppliers.mockResolvedValue({ items: [supplier], meta: { page: 1, pageSize: 20, total: 2, totalPages: 2 } });
    renderView();
    await showSuppliers();

    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, page: 2, pageSize: 20 }));
  });
  it('searches suppliers and resets to the first page', async () => {
    renderView();
    await showSuppliers();
    await screen.findByRole('cell', { name: 'مورد النيل' });

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في الموردين' }), { target: { value: 'نيل' } });
    await waitFor(() => expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, search: 'نيل', page: 1, pageSize: 20 }));
  });

  it('filters suppliers by status and resets to the first page', async () => {
    renderView();
    await showSuppliers();
    await screen.findByRole('cell', { name: 'مورد النيل' });

    await pickFilter('الحالة', 'موقوف');
    await waitFor(() => expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, isActive: false, page: 1, pageSize: 20 }));
  });

  it('loads complete supplier options separately from the paginated table', async () => {
    const secondSupplier = { ...supplier, id: 8, name: 'مورد الصفحة الثانية' };
    mocks.listSuppliers.mockImplementation(async (params: { page?: number; pageSize?: number }) => params.pageSize === 100
      ? { items: params.page === 1 ? [supplier] : [secondSupplier], meta: { page: params.page ?? 1, pageSize: 100, total: 2, totalPages: 2 } }
      : { items: [supplier], meta: { page: params.page ?? 1, pageSize: 20, total: 2, totalPages: 2 } });
    renderView();
    await openPurchaseForm();

    expect(within(screen.getByLabelText('المورد للمشتريات')).getByRole('option', { name: 'مورد الصفحة الثانية' })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'إغلاق فاتورة المشتريات' }));
    const dialog = filtersDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: /^المورد/ }));
    expect(within(dialog).getByRole('menuitemradio', { name: 'مورد الصفحة الثانية' })).toBeDefined();
    expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, page: 1, pageSize: 100 });
    expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, page: 2, pageSize: 100 });
    // The paged table belongs to the suppliers tab and is not fetched on the purchases tab.
    expect(mocks.listSuppliers).not.toHaveBeenCalledWith(expect.objectContaining({ pageSize: 20 }));
  });

  it('announces supplier and purchase-history loading', async () => {
    mocks.listSuppliers.mockReturnValue(new Promise(() => undefined));
    mocks.listPurchases.mockReturnValue(new Promise(() => undefined));
    renderView();

    expect(await screen.findByRole('status', { name: 'جارٍ تحميل سجل المشتريات…' })).toBeDefined();
    await showSuppliers();
    expect(await screen.findByRole('status', { name: 'جارٍ تحميل الموردين…' })).toBeDefined();
  });

  it('creates a supplier and posts a purchase with an exact visible total', async () => {
    const queryClient = renderView(); queryClient.setQueryData(['erp-reports', 'existing'], {});     fireEvent.click(screen.getByRole('button', { name: 'مورد جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المورد'), { target: { value: 'مورد جديد' } }); fireEvent.click(screen.getByRole('button', { name: 'إضافة المورد' }));
    await waitFor(() => expect(mocks.createSupplier).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2, name: 'مورد جديد' })));
    await openPurchaseForm();
    fireEvent.change(screen.getByLabelText('المورد للمشتريات'), { target: { value: '3' } }); pickInvoiceProduct(/شامبو/);
    fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '2' } }); fireEvent.change(screen.getByLabelText('تكلفة الوحدة'), { target: { value: '12.50' } });
    expect(screen.getByText('الإجمالي: 25.00 ج.م')).toBeDefined(); fireEvent.click(screen.getByRole('button', { name: 'ترحيل المشتريات' }));
    await waitFor(() => expect(mocks.postPurchase).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2, supplierId: 3, lines: [{ expiryDate: '2027-01-01', productId: 4, quantity: 2, unitCost: '12.50' }] })));
    expect(await screen.findByRole('status', { name: 'تم ترحيل المشتريات إلى المخزون.' })).toBeDefined();
    await waitFor(() => expect(mocks.listProducts.mock.calls.filter(([params]) => params.isActive === true)).toHaveLength(2));
    expect(queryClient.getQueryState(['erp-reports', 'existing'])?.isInvalidated).toBe(true);
  });

  it('shows immutable posted history and confirms one-time cancellation', async () => {
    renderView();     const row = await purchaseRow(); expect(within(row).getByText('مُرحّلة')).toBeDefined();
    await purchaseAction('إلغاء المشتريات'); fireEvent.change(screen.getByLabelText('سبب الإلغاء'), { target: { value: 'خطأ في الكمية' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإلغاء' })); await waitFor(() => expect(mocks.cancelPurchase).toHaveBeenCalledWith(9, { branchId: 2, reason: 'خطأ في الكمية' }));
  });

  it('clears the cancellation reason whenever the dialog closes or reopens', async () => {
    renderView();     const open = () => purchaseAction('إلغاء المشتريات');
    await open(); fireEvent.change(screen.getByLabelText('سبب الإلغاء'), { target: { value: 'سبب قديم' } }); fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    await open(); expect((screen.getByLabelText('سبب الإلغاء') as HTMLInputElement).value).toBe('');
  });

  it('clears a selected supplier when that supplier is deactivated', async () => {
    const now = new Date('2026-08-09T21:30:00.000Z');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(now);
    const randomUUID = vi.spyOn(crypto, 'randomUUID');
    mocks.listPurchases.mockResolvedValue({ items: [{ ...purchase, status: 'cancelled', cancellationReason: 'خطأ' }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    renderView();     await purchaseAction('إنشاء تصحيح');
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
    const purchaseSupplier = screen.getByLabelText('المورد للمشتريات');
    const purchaseDate = screen.getByLabelText('تاريخ المشتريات') as HTMLInputElement;
    fireEvent.change(purchaseDate, { target: { value: '2020-01-01' } });
    const keyCallsBeforeDeactivation = randomUUID.mock.calls.length;
    await showSuppliers();
    await supplierAction('إيقاف');
    expect(mocks.updateSupplier).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد إيقاف المورد' }));
    await waitFor(() => expect(mocks.updateSupplier).toHaveBeenCalledWith(3, {
      branchId: 2, isActive: false,
    }));
    await waitFor(() => expect((purchaseSupplier as HTMLSelectElement).value).toBe(''));
    expect(purchaseDate.value).toBe(
      new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(now),
    );
    expect(screen.queryByText('تصحيح للمشتريات #9')).toBeNull();
    expect(screen.getAllByLabelText('المنتج')).toHaveLength(1);
    expect(randomUUID.mock.calls.length).toBe(keyCallsBeforeDeactivation + 1);
  });

  it('creates a lineage-linked correction from a cancelled purchase', async () => {
    mocks.listPurchases.mockResolvedValue({ items: [{ ...purchase, status: 'cancelled', cancellationReason: 'خطأ' }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    renderView();     await purchaseAction('إنشاء تصحيح');
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
    expect(screen.getByText('تصحيح للمشتريات #9')).toBeDefined(); pickInvoiceProduct(/شامبو/); fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '2' } }); fireEvent.change(screen.getByLabelText('تكلفة الوحدة'), { target: { value: '12.50' } }); fireEvent.click(screen.getByRole('button', { name: 'ترحيل التصحيح' }));
    await waitFor(() => expect(mocks.postPurchase).toHaveBeenCalledWith(expect.objectContaining({ correctsPurchaseId: 9 })));
  });

  it('keeps the purchase correction open while posting', async () => {
    const randomUUID = vi.spyOn(crypto, 'randomUUID');
    mocks.listPurchases.mockResolvedValue({ items: [{ ...purchase, status: 'cancelled', cancellationReason: 'خطأ' }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    mocks.postPurchase.mockReturnValue(new Promise(() => undefined));
    renderView();     await purchaseAction('إنشاء تصحيح');
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
    pickInvoiceProduct(/شامبو/);
    fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '2' } });
    fireEvent.change(screen.getByLabelText('تكلفة الوحدة'), { target: { value: '12.50' } });
    fireEvent.click(screen.getByRole('button', { name: 'ترحيل التصحيح' }));
    await waitFor(() => expect(mocks.postPurchase).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'إلغاء التصحيح' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('المنتج').hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText('الكمية').hasAttribute('disabled')).toBe(true);
    expect(screen.queryByLabelText('اسم المورد')).toBeNull();
    expect(screen.getAllByRole('button', { name: 'مورد جديد' }).every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
    const keyCalls = randomUUID.mock.calls.length;
    fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '99' } });
    expect(randomUUID.mock.calls.length).toBe(keyCalls);
    expect(mocks.postPurchase.mock.calls[0]?.[0]).toEqual(expect.objectContaining({
      lines: [expect.objectContaining({ quantity: 2 })],
    }));
  });

  it('locks the purchase draft while a supplier save is pending', async () => {
    mocks.createSupplier.mockReturnValue(new Promise(() => undefined));
    renderView();
    await openPurchaseForm();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'ترحيل مشتريات جديدة' })).getByRole('button', { name: 'مورد جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المورد'), { target: { value: 'مورد جديد' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة المورد' }));

    await waitFor(() => expect(mocks.createSupplier).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('المورد للمشتريات')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('تاريخ المشتريات')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('المنتج')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('الكمية')).toHaveProperty('disabled', true);
    expect(screen.getByLabelText('تكلفة الوحدة')).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'إضافة بند' })).toHaveProperty('disabled', true);
  });

  it('locks pre-opened supplier lifecycle dialogs while another command is pending', async () => {
    mocks.createSupplier.mockReturnValue(new Promise(() => undefined));
    renderView();
    await showSuppliers();
    await supplierAction('إيقاف');
    fireEvent.click(screen.getByRole('button', { name: 'مورد جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المورد'), { target: { value: 'مورد جديد' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة المورد' }));

    await waitFor(() => expect(mocks.createSupplier).toHaveBeenCalledTimes(1));
    const confirm = screen.getByRole('button', { name: 'تأكيد إيقاف المورد' });
    const dismiss = within(screen.getByRole('dialog', { name: 'إيقاف المورد' })).getByRole('button', { name: 'إلغاء' });
    expect(confirm).toHaveProperty('disabled', true);
    expect(dismiss).toHaveProperty('disabled', true);
    fireEvent.click(confirm);
    fireEvent.click(dismiss);
    expect(mocks.updateSupplier).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'إيقاف المورد' })).toBeDefined();
  });

  it('locks a pre-opened cancellation dialog while another supplier command is pending', async () => {
    mocks.createSupplier.mockReturnValue(new Promise(() => undefined));
    renderView();
    await purchaseAction('إلغاء المشتريات');
    fireEvent.change(screen.getByLabelText('سبب الإلغاء'), { target: { value: 'خطأ في الكمية' } });
    fireEvent.click(screen.getByRole('button', { name: 'مورد جديد' }));
    fireEvent.change(screen.getByLabelText('اسم المورد'), { target: { value: 'مورد جديد' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة المورد' }));

    await waitFor(() => expect(mocks.createSupplier).toHaveBeenCalledTimes(1));
    expect(screen.getByLabelText('سبب الإلغاء')).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'تأكيد الإلغاء' })).toHaveProperty('disabled', true);
    const dismiss = screen.getByRole('button', { name: 'رجوع' });
    expect(dismiss).toHaveProperty('disabled', true);
    fireEvent.click(dismiss);
    expect(screen.getByRole('dialog', { name: 'إلغاء المشتريات #9' })).toBeDefined();
  });

  it('shows an unavailable marker when a posted stock balance is missing', async () => {
    mocks.listPurchases.mockResolvedValue({
      items: [{ ...purchase, lines: [{ ...purchase.lines[0], postedBalanceAfter: null }] }],
      meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
    });
    renderView();
    fireEvent.click(await purchaseRow());
    const details = await screen.findByRole('dialog', { name: 'فاتورة مشتريات #9' });
    expect(within(details).getByRole('columnheader', { name: 'الرصيد بعد' })).toBeDefined();
    expect(within(details).getAllByRole('cell').at(-1)?.textContent).toBe('—');
  });

  it('keeps inactive suppliers visible so they can be reactivated and used in history filters', async () => {
    mocks.listSuppliers.mockResolvedValue({ items: [{ ...supplier, isActive: false }], meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 } });
    renderView();     await showSuppliers();
    expect((await screen.findAllByText('موقوف')).length).toBeGreaterThan(0);
    expect(mocks.listSuppliers).toHaveBeenCalledWith({ branchId: 2, page: 1, pageSize: 20 });
  });

  it('clears branch-specific draft, correction, and history state when the branch changes', async () => {
    mocks.listPurchases.mockResolvedValue({ items: [{ ...purchase, status: 'cancelled', cancellationReason: 'خطأ' }], meta: { page: 1, pageSize: 20, total: 1, totalPages: 1 } });
    renderView();     await purchaseAction('إنشاء تصحيح');
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
    expect(screen.getByText('تصحيح للمشتريات #9')).toBeDefined();
    window.history.replaceState({}, '', '/suppliers?supplier=3');

    sessionStorage.setItem('capella:pos-admin-branch', '5');
    window.dispatchEvent(new Event('storage'));

    await waitFor(() => expect(screen.queryByText('تصحيح للمشتريات #9')).toBeNull());
    await openPurchaseForm();
    expect(screen.getByText('ترحيل مشتريات جديدة')).toBeDefined();
    expect((await screen.findByLabelText('المورد للمشتريات') as HTMLSelectElement).value).toBe('');
    expect(new URLSearchParams(window.location.search).get('supplier')).toBeNull();
  });

  it('rejects non-integer quantities without crashing the exact-total render', async () => {
    renderView();     await openPurchaseForm();
    await screen.findByLabelText('الكمية'); fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '1.5' } });
    expect(screen.getByText('الإجمالي: 0.00 ج.م')).toBeDefined();
    expect(screen.getByRole('button', { name: 'ترحيل المشتريات' }).hasAttribute('disabled')).toBe(true);
  });

  it('keeps inactive products out of purchase entry', async () => {
    renderView();     await openPurchaseForm();
    fireEvent.click(await screen.findByLabelText('المنتج'));
    const entryOptions = within(screen.getByRole('listbox'));
    expect(entryOptions.getByRole('option', { name: /شامبو/ })).toBeDefined();
    expect(entryOptions.queryByRole('option', { name: /منتج قديم/ })).toBeNull();
  });

  it('shows supplier activation failures beside the lifecycle controls', async () => {
    mocks.updateSupplier.mockRejectedValueOnce(new Error('failed'));
    renderView();     await showSuppliers();
    await supplierAction('إيقاف');
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد إيقاف المورد' }));
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'إيقاف المورد' }).textContent).toContain('تعذر تنفيذ العملية'));
  });

  it('searches invoice products by name or barcode before selecting one', async () => {
    mocks.listProducts.mockImplementation(async (params: { isActive?: boolean }) => ({
      items: params.isActive
        ? [
          { id: 4, name: 'شامبو', barcode: '62210001', isActive: true },
          { id: 8, name: 'بلسم', barcode: '62210002', isActive: true },
        ]
        : [
          { id: 4, name: 'شامبو', barcode: '62210001', isActive: true },
          { id: 8, name: 'بلسم', barcode: '62210002', isActive: true },
        ],
    }));
    renderView();     await openPurchaseForm();

    const picker = await screen.findByRole('combobox', { name: 'المنتج' });
    fireEvent.click(picker);
    const search = screen.getByRole('searchbox', { name: 'بحث عن المنتج' });
    fireEvent.change(search, { target: { value: '62210002' } });

    const listbox = screen.getByRole('listbox');
    expect(within(listbox).queryByRole('option', { name: /شامبو/ })).toBeNull();
    fireEvent.click(within(listbox).getByRole('option', { name: /بلسم/ }));
    expect(picker.textContent).toContain('بلسم');
  });

  it('keeps cancellation controls and reason locked while cancellation is pending', async () => {
    mocks.cancelPurchase.mockReturnValue(new Promise(() => undefined));
    renderView();
    await purchaseAction('إلغاء المشتريات');
    fireEvent.change(screen.getByLabelText('سبب الإلغاء'), { target: { value: 'خطأ في الكمية' } });
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الإلغاء' }));

    await waitFor(() => expect(mocks.cancelPurchase).toHaveBeenCalledTimes(1));
    expect((screen.getByLabelText('سبب الإلغاء') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'رجوع' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'رجوع' }));
    expect(screen.getByLabelText('سبب الإلغاء')).toBeDefined();
    expect((screen.getByLabelText('سبب الإلغاء') as HTMLInputElement).value).toBe('خطأ في الكمية');
  });

  it('allows the same product in two purchase batches with different expiry dates', async () => {
    mocks.listProducts.mockImplementation(async (params: { isActive?: boolean }) => ({
      items: params.isActive
        ? [{ id: 4, name: 'شامبو', isActive: true }, { id: 8, name: 'بلسم', isActive: true }]
        : [{ id: 4, name: 'شامبو', isActive: true }, { id: 8, name: 'بلسم', isActive: true }],
    }));
    renderView();     await openPurchaseForm();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة بند' }));

    // New lines are prepended, so the first combobox belongs to the blank line.
    fireEvent.click(screen.getAllByRole('combobox', { name: 'المنتج' })[0]!);
    fireEvent.click(within(screen.getByRole('listbox')).getByRole('option', { name: 'شامبو' }));
    expect(screen.getAllByRole('combobox', { name: 'المنتج' })[0]!.textContent).toContain('شامبو');

    fireEvent.click(screen.getAllByRole('combobox', { name: 'المنتج' })[1]!);
    const secondLine = within(screen.getByRole('listbox'));
    expect(secondLine.getByRole('option', { name: 'شامبو' })).toBeDefined();
    fireEvent.click(secondLine.getByRole('option', { name: 'شامبو' }));

    fireEvent.change(screen.getByLabelText('المورد للمشتريات'), { target: { value: '3' } });
    const quantities = screen.getAllByLabelText('الكمية');
    const costs = screen.getAllByLabelText('تكلفة الوحدة');
    fireEvent.change(quantities[0]!, { target: { value: '1' } });
    fireEvent.change(costs[0]!, { target: { value: '10.00' } });
    fireEvent.change(quantities[1]!, { target: { value: '2' } });
    fireEvent.change(costs[1]!, { target: { value: '5.00' } });
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 1'), { target: { value: '2027-01-01' } });
    fireEvent.change(screen.getByLabelText('تاريخ صلاحية البند 2'), { target: { value: '2027-02-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'ترحيل المشتريات' }));
    await waitFor(() => expect(mocks.postPurchase).toHaveBeenCalledWith(expect.objectContaining({
      lines: expect.arrayContaining([
        { expiryDate: '2027-01-01', productId: 4, quantity: 1, unitCost: '10.00' },
        { expiryDate: '2027-02-01', productId: 4, quantity: 2, unitCost: '5.00' },
      ]),
    })));
  });

  it('requires missing expiry dates on restored purchase draft batches', async () => {
    sessionStorage.setItem('capella:form-draft:purchase:2', JSON.stringify({
      supplierId: '3',
      purchaseDate: '2026-08-05',
      lines: [
        { key: 1, productId: '4', quantity: '1', unitCost: '10.00' },
        { key: 2, productId: '4', quantity: '2', unitCost: '5.00' },
      ],
    }));
    renderView();     await openPurchaseForm();
    fireEvent.click(await screen.findByRole('button', { name: 'استعادة' }));

    expect(screen.getAllByRole('combobox', { name: 'المنتج' })).toHaveLength(2);
    const post = screen.getByRole('button', { name: 'ترحيل المشتريات' });
    expect(post).toHaveProperty('disabled', true);
    fireEvent.click(post);
    expect(mocks.postPurchase).not.toHaveBeenCalled();
  });
});
