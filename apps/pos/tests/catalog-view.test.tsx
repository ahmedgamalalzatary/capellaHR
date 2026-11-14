import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { useAdminBranch } from '../src/hooks/use-admin-branch';
import { api, ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  getSession: vi.fn(),
  listCatalogBranches: vi.fn(),
  listCategories: vi.fn(),
  createCategory: vi.fn(),
  updateCategory: vi.fn(),
  deleteCategory: vi.fn(),
  listServices: vi.fn(),
  createService: vi.fn(),
  updateService: vi.fn(),
  listCommissionOverrides: vi.fn(),
  setCommissionOverride: vi.fn(),
  removeCommissionOverride: vi.fn(),
  listCatalogEmployeeOptions: vi.fn(),
}));

vi.mock('../src/features/auth/api/auth-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSession: mocks.getSession,
}));

vi.mock('../src/features/catalog/api/catalog-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...mocks,
  getSession: undefined,
}));

import { CatalogView } from '../src/features/catalog';

const hairCategory = {
  id: 1,
  branchId: 3,
  type: 'service' as const,
  name: 'شعر',
  isActive: true,
  hasEverBeenReferenced: false,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const colouring = {
  id: 5,
  branchId: 3,
  categoryId: 1,
  name: 'صبغة',
  description: null,
  price: '150.00',
  commissionPercent: '10.00',
  isActive: true,
  categoryName: 'شعر',
  categoryIsActive: true,
  createdAt: '2026-08-01T09:00:00.000Z',
  updatedAt: '2026-08-01T09:00:00.000Z',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <CatalogView />
    </QueryClientProvider>,
  );
  return queryClient;
}

/** Services open first; categories live on their own tab. */
const openServicesTab = async () => fireEvent.click(await screen.findByRole('tab', { name: 'الخدمات' }));
const openCategoriesTab = async () => fireEvent.click(await screen.findByRole('tab', { name: 'التصنيفات' }));
/** The desktop table renders before the phone cards, so the first matching cell is the row. */
const rowOf = async (name: string) => (await screen.findAllByRole('cell', { name }))[0]!.closest('tr')!;
/** Row actions sit in the row's "⋯" menu. */
const openRowMenu = async (name: string) => fireEvent.click((await screen.findAllByRole('button', { name: `إجراءات ${name}` }))[0]!);
const rowAction = async (name: string, action: string) => {
  await openRowMenu(name);
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
};
/** Filters live in the "تصفية" menu: open it, pick a filter, choose an option. */
const pickFilter = async (label: string, option: string) => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(await screen.findByRole('button', { name: /^تصفية/ }));
  const dialog = existing ?? screen.getByRole('dialog', { name: 'تصفية' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(`^${label}`) }));
  fireEvent.click(await within(dialog).findByRole('menuitemradio', { name: option }));
};
/** Admins switch branches in the top bar, which shares the choice across pages. */
const switchBranch = (queryClient: QueryClient, id: number) => {
  // Same client as the page, so the picker sees the already-loaded admin session.
  const picker = renderHook(() => useAdminBranch(), {
    wrapper: ({ children }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>,
  });
  act(() => picker.result.current.setBranchId(id));
  picker.unmount();
};
const branches = (items: Array<{ id: number; name: string }>) => {
  vi.mocked(api.getPage).mockResolvedValue(pageOf(items, { pageSize: 100 }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  sessionStorage.clear();
  // The admin works on the branch picked in the top bar, which lists branches through the API client.
  sessionStorage.setItem('capella:pos-admin-branch', '3');
  window.history.replaceState({}, '', '/catalog');
  vi.spyOn(api, 'getPage').mockResolvedValue(pageOf([{ id: 3, name: 'الفرع الرئيسي' }], { pageSize: 100 }));
  mocks.getSession.mockResolvedValue({ actor: { type: 'admin', accountId: 1 } });
  mocks.listCatalogBranches.mockResolvedValue(pageOf([{ id: 3, name: 'الفرع الرئيسي' }]));
  mocks.listCategories.mockResolvedValue(pageOf([hairCategory]));
  mocks.listServices.mockResolvedValue(pageOf([colouring]));
  mocks.listCommissionOverrides.mockResolvedValue([]);
  mocks.listCatalogEmployeeOptions.mockResolvedValue(
    pageOf([{ id: 7, fullName: 'سارة' }, { id: 8, fullName: 'منى' }]),
  );
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('CatalogView branch scope', () => {
  test('announces category loading once the branch is known', async () => {
    mocks.listCategories.mockReturnValue(new Promise(() => undefined));
    renderView();
    await openCategoriesTab();

    expect(screen.getByRole('status', { name: 'جارٍ تحميل التصنيفات…' })).toBeDefined();
    expect(screen.getByRole('heading', { level: 1, name: 'إدارة الكتالوج' })).toBeDefined();
  });

  test('asks an admin to choose a branch before loading anything', async () => {
    sessionStorage.clear();
    branches([{ id: 3, name: 'الفرع الرئيسي' }, { id: 4, name: 'فرع آخر' }]);
    renderView();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(mocks.listCategories).not.toHaveBeenCalled();
    expect(mocks.listServices).not.toHaveBeenCalled();
  });

  test('scopes every catalog read to the branch the admin chose', async () => {
    renderView();
    await openCategoriesTab();

    await waitFor(() => {
      expect(mocks.listCategories.mock.calls.at(-1)?.[0]).toMatchObject({ branchId: 3 });
    });
    expect(mocks.listServices.mock.calls.at(-1)?.[0]).toMatchObject({ branchId: 3 });
  });

  test('derives the branch from the account for a cashier and hides the picker', async () => {
    mocks.getSession.mockResolvedValue({ actor: { type: 'cashier', accountId: 2, employeeId: 4 } });
    renderView();

    await waitFor(() => expect(mocks.listServices).toHaveBeenCalled());
    expect(mocks.listServices.mock.calls.at(-1)?.[0]?.branchId).toBeUndefined();
    expect(mocks.listCategories.mock.calls.at(-1)?.[0]?.branchId).toBeUndefined();
    expect(screen.queryByLabelText('الفرع')).toBeNull();
  });

  test('keeps per-employee commission overrides out of the cashier catalog', async () => {
    // Commission percentages are pay data: they stay on the admin-only screens.
    mocks.getSession.mockResolvedValue({ actor: { type: 'cashier', accountId: 2, employeeId: 4 } });
    renderView();

    await openRowMenu('صبغة');
    expect(await screen.findByRole('menuitem', { name: 'تعديل' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'عمولات الموظفين' })).toBeNull();
  });

  test('hides the commission field from the cashier service form', async () => {
    // A cashier may name and price a service, but not restate what the seller earns.
    mocks.getSession.mockResolvedValue({ actor: { type: 'cashier', accountId: 2, employeeId: 4 } });
    renderView();

    await rowOf('صبغة');
    await waitFor(() => expect(screen.getByRole('button', { name: 'خدمة جديدة' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'خدمة جديدة' }));

    // The form itself opens for a cashier, minus the pay field.
    expect(await screen.findByLabelText(/^اسم الخدمة/)).toBeDefined();
    expect(screen.queryByLabelText('نسبة العمولة %')).toBeNull();
  });
});

describe('CatalogView categories', () => {
  test('uses complete category options in both service forms while keeping the table paginated', async () => {
    const secondCategory = { ...hairCategory, id: 2, name: 'أظافر' };
    mocks.listCategories.mockImplementation(async ({ page = 1, pageSize = 20 }: { page?: number; pageSize?: number }) => (
      pageSize === 100
        ? pageOf(page === 1 ? [hairCategory] : [secondCategory], { page, total: 21, totalPages: 2 })
        : pageOf([hairCategory], { page, total: 21, totalPages: 2 })
    ));
    renderView();
    await rowOf('صبغة');
    await waitFor(() => expect(screen.getByRole('button', { name: 'خدمة جديدة' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'خدمة جديدة' }));

    const category = await screen.findByLabelText(/^التصنيف/);
    expect(within(category).getByRole('option', { name: 'شعر' })).toBeDefined();
    expect(within(category).getByRole('option', { name: 'أظافر' })).toBeDefined();
    expect(mocks.listCategories).toHaveBeenCalledWith({ branchId: 3, page: 1, pageSize: 100 });
    expect(mocks.listCategories).toHaveBeenCalledWith({ branchId: 3, page: 2, pageSize: 100 });

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء' }));
    await openCategoriesTab();
    await waitFor(() => expect(mocks.listCategories).toHaveBeenCalledWith({ branchId: 3, page: 1, pageSize: 20 }));
  });

  test('paginates category and service tables', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([hairCategory], { total: 2, totalPages: 2 }));
    mocks.listServices.mockResolvedValue(pageOf([colouring], { total: 2, totalPages: 2 }));
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.listServices).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
    await openCategoriesTab();
    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.listCategories).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  test('lists categories with their Arabic type and state', async () => {
    renderView();
    await openCategoriesTab();
    const row = await rowOf('شعر');

    expect(within(row).getByText('خدمات')).toBeDefined();
    expect(within(row).getByText('نشط')).toBeDefined();
  });

  test('shows an Arabic empty state when no category exists yet', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([]));
    renderView();
    await openCategoriesTab();

    expect(await screen.findByText('لا توجد تصنيفات بعد')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة أول تصنيف' }));
    expect(screen.getByRole('dialog', { name: 'إضافة تصنيف' })).toBeDefined();
  });

  test('distinguishes an empty search result from an empty catalog', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([]));
    renderView();
    await openCategoriesTab();
    fireEvent.change(await screen.findByRole('searchbox', { name: 'بحث في التصنيفات' }), { target: { value: 'شعر' } });

    expect(await screen.findByText('لا يوجد تصنيف مطابق')).toBeDefined();
  });

  test('surfaces the Arabic error when categories fail to load', async () => {
    mocks.listCategories.mockRejectedValue(
      new ApiError(500, { code: 'UNEXPECTED_ERROR', message: 'حدث خطأ غير متوقع. حاول مرة أخرى.' }),
    );
    renderView();
    await openCategoriesTab();

    expect(await screen.findByText('حدث خطأ غير متوقع. حاول مرة أخرى.')).toBeDefined();
  });

  test('creates a category with its type and the acting branch', async () => {
    mocks.createCategory.mockResolvedValue({ ...hairCategory, id: 2, name: 'أظافر' });
    const queryClient = renderView();
    queryClient.setQueryData(['erp-reports', 'existing'], {});
    await openCategoriesTab();
    fireEvent.click(await screen.findByRole('button', { name: 'تصنيف جديد' }));

    fireEvent.change(screen.getByLabelText(/^اسم التصنيف/), { target: { value: 'أظافر' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصنيف' }));

    await waitFor(() => expect(mocks.createCategory).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('status', { name: 'تم حفظ التصنيف.' })).toBeDefined();
    expect(mocks.createCategory.mock.calls[0]?.[0])
      .toEqual({ name: 'أظافر', type: 'service', branchId: 3 });
    expect(queryClient.getQueryState(['erp-reports', 'existing'])?.isInvalidated).toBe(true);
  });

  test('keeps the category editor open while saving', async () => {
    mocks.createCategory.mockReturnValue(new Promise(() => undefined));
    renderView();
    await openCategoriesTab();
    await rowOf('شعر');
    fireEvent.click(screen.getByRole('button', { name: 'تصنيف جديد' }));
    fireEvent.change(screen.getByLabelText(/^اسم التصنيف/), { target: { value: 'أظافر' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصنيف' }));
    await waitFor(() => expect(mocks.createCategory).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'إلغاء' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('tab', { name: 'الخدمات' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'تصنيف جديد' })).toHaveProperty('disabled', true);
    await openRowMenu('شعر');
    for (const name of ['تعديل', 'إيقاف', 'حذف']) {
      expect(screen.getByRole('menuitem', { name })).toHaveProperty('disabled', true);
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل' }));
    fireEvent.click(screen.getByRole('tab', { name: 'الخدمات' }));
    expect(screen.getByLabelText(/^اسم التصنيف/)).toHaveProperty('value', 'أظافر');
  });

  test('surfaces the duplicate-name conflict from the server', async () => {
    mocks.createCategory.mockRejectedValue(
      new ApiError(409, { code: 'CATEGORY_NAME_EXISTS', message: 'اسم التصنيف مستخدم بالفعل في هذا النوع' }),
    );
    renderView();
    await openCategoriesTab();
    fireEvent.click(await screen.findByRole('button', { name: 'تصنيف جديد' }));

    fireEvent.change(screen.getByLabelText(/^اسم التصنيف/), { target: { value: 'شعر' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصنيف' }));

    expect((await screen.findByRole('alert')).textContent).toContain('اسم التصنيف مستخدم بالفعل في هذا النوع');
  });

  test('deactivates a category instead of deleting it', async () => {
    mocks.updateCategory.mockResolvedValue({ ...hairCategory, isActive: false });
    renderView();
    await openCategoriesTab();
    await rowAction('شعر', 'إيقاف');

    expect(mocks.updateCategory).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد إيقاف التصنيف' }));
    await waitFor(() => expect(mocks.updateCategory).toHaveBeenCalledTimes(1));
    expect(mocks.updateCategory.mock.calls[0]?.slice(0, 2))
      .toEqual([1, { isActive: false, branchId: 3 }]);
  });

  test('locks a pre-opened confirmation while an editor save is pending', async () => {
    mocks.createCategory.mockReturnValue(new Promise(() => undefined));
    renderView();
    await openCategoriesTab();
    await rowAction('شعر', 'إيقاف');
    const dialog = screen.getByRole('dialog', { name: 'إيقاف التصنيف' });

    fireEvent.click(screen.getByRole('button', { name: 'تصنيف جديد' }));
    fireEvent.change(screen.getByLabelText(/^اسم التصنيف/), { target: { value: 'أظافر' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصنيف' }));

    await waitFor(() => expect(mocks.createCategory).toHaveBeenCalledTimes(1));
    const confirm = within(dialog).getByRole('button', { name: 'تأكيد إيقاف التصنيف' });
    const dismiss = within(dialog).getByRole('button', { name: 'إلغاء' });
    expect(confirm).toHaveProperty('disabled', true);
    expect(dismiss).toHaveProperty('disabled', true);
    fireEvent.click(confirm);
    fireEvent.click(dismiss);
    expect(mocks.updateCategory).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog', { name: 'إيقاف التصنيف' })).toBeDefined();
  });

  test('confirms before deleting an unused category', async () => {
    mocks.deleteCategory.mockResolvedValue(undefined);
    renderView();
    await openCategoriesTab();
    await rowAction('شعر', 'حذف');

    expect(mocks.deleteCategory).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد الحذف' }));

    await waitFor(() => expect(mocks.deleteCategory).toHaveBeenCalledWith(1, 3));
  });

  test('explains that a used category can only be deactivated', async () => {
    mocks.deleteCategory.mockRejectedValue(new ApiError(409, {
      code: 'CATEGORY_IN_USE',
      message: 'لا يمكن حذف تصنيف مستخدم؛ يمكن إيقافه بدلًا من ذلك',
    }));
    renderView();
    await openCategoriesTab();
    await rowAction('شعر', 'حذف');
    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد الحذف' }));

    await waitFor(() => expect(screen.getByRole('dialog', { name: 'حذف التصنيف' }).textContent)
      .toContain('لا يمكن حذف تصنيف مستخدم؛ يمكن إيقافه بدلًا من ذلك'));
  });
});

describe('CatalogView services', () => {
  test('loads only the current service page', async () => {
    mocks.listServices.mockResolvedValue(pageOf([colouring], { total: 2, totalPages: 2 }));
    renderView();

    expect(await rowOf('صبغة')).toBeDefined();
    expect(mocks.listServices).toHaveBeenCalledWith(expect.objectContaining({ branchId: 3, page: 1, pageSize: 20 }));
    expect(mocks.listServices).toHaveBeenCalledTimes(1);
  });

  test('lists services with their fixed price, commission and category', async () => {
    renderView();
    const row = await rowOf('صبغة');

    expect(within(row).getByText('150.00')).toBeDefined();
    expect(within(row).getByText('10.00%')).toBeDefined();
    expect(within(row).getByText('شعر')).toBeDefined();
  });

  test('shows an Arabic empty state when no service exists yet', async () => {
    mocks.listServices.mockResolvedValue(pageOf([]));
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'إضافة أول خدمة' }));
    expect(screen.getByText('لا توجد خدمات بعد')).toBeDefined();
    expect(screen.getByRole('dialog', { name: 'إضافة خدمة' })).toBeDefined();
  });

  test('sends an empty service list to categories when none exist', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([]));
    mocks.listServices.mockResolvedValue(pageOf([]));
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'أضف تصنيفًا أولًا' }));
    expect(screen.getByRole('tab', { name: 'التصنيفات' }).getAttribute('aria-selected')).toBe('true');
  });

  test('surfaces the Arabic error when services fail to load', async () => {
    mocks.listServices.mockRejectedValue(
      new ApiError(500, { code: 'UNEXPECTED_ERROR', message: 'حدث خطأ غير متوقع. حاول مرة أخرى.' }),
    );
    renderView();

    expect(await screen.findByText('حدث خطأ غير متوقع. حاول مرة أخرى.')).toBeDefined();
  });

  const openNewService = async () => {
    await rowOf('صبغة');
    await waitFor(() => expect(screen.getByRole('button', { name: 'خدمة جديدة' })).toHaveProperty('disabled', false));
    fireEvent.click(screen.getByRole('button', { name: 'خدمة جديدة' }));
    await screen.findByLabelText(/^اسم الخدمة/);
  };

  test('creates a service with the exact price the contract normalized', async () => {
    mocks.createService.mockResolvedValue({ ...colouring, id: 6 });
    renderView();
    await openNewService();

    fireEvent.change(screen.getByLabelText(/^اسم الخدمة/), { target: { value: 'قص' } });
    fireEvent.change(screen.getByLabelText(/^التصنيف/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/^السعر/), { target: { value: '99.5' } });
    fireEvent.change(screen.getByLabelText(/^نسبة العمولة/), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الخدمة' }));

    await waitFor(() => expect(mocks.createService).toHaveBeenCalledTimes(1));
    expect(mocks.createService.mock.calls[0]?.[0]).toMatchObject({
      name: 'قص', categoryId: 1, price: '99.50', commissionPercent: '15.00', branchId: 3,
    });
  });

  test('creates an open-price service when the optional price is blank', async () => {
    mocks.createService.mockResolvedValue({ ...colouring, id: 6, price: null });
    renderView();
    await openNewService();

    fireEvent.change(screen.getByLabelText(/^اسم الخدمة/), { target: { value: 'بروتين الشعر' } });
    fireEvent.change(screen.getByLabelText(/^التصنيف/), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الخدمة' }));

    await waitFor(() => expect(mocks.createService).toHaveBeenCalledTimes(1));
    expect(mocks.createService.mock.calls[0]?.[0]).toMatchObject({
      name: 'بروتين الشعر', categoryId: 1, price: null, branchId: 3,
    });
  });

  test('locks a fixed price until the admin deletes it', async () => {
    mocks.updateService.mockResolvedValue({ ...colouring, price: null });
    renderView();
    await rowAction('صبغة', 'تعديل');

    expect(screen.getByLabelText(/^السعر/)).toHaveProperty('disabled', true);
    fireEvent.click(screen.getByRole('button', { name: 'حذف السعر الثابت' }));
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد حذف السعر' }));

    await waitFor(() => expect(mocks.updateService).toHaveBeenCalledWith(5, {
      price: null,
      branchId: 3,
    }));
  });

  test('keeps the service editor open while saving', async () => {
    mocks.createService.mockReturnValue(new Promise(() => undefined));
    renderView();
    await openNewService();
    fireEvent.change(screen.getByLabelText(/^اسم الخدمة/), { target: { value: 'تصفيف' } });
    fireEvent.change(screen.getByLabelText(/^التصنيف/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/^السعر/), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الخدمة' }));
    await waitFor(() => expect(mocks.createService).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'إلغاء' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByRole('tab', { name: 'التصنيفات' })).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'خدمة جديدة' })).toHaveProperty('disabled', true);
    await openRowMenu('صبغة');
    for (const name of ['تعديل', 'إيقاف', 'عمولات الموظفين']) {
      expect(screen.getByRole('menuitem', { name })).toHaveProperty('disabled', true);
    }
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل' }));
    fireEvent.click(screen.getByRole('tab', { name: 'التصنيفات' }));
    expect(screen.getByLabelText(/^اسم الخدمة/)).toHaveProperty('value', 'تصفيف');
  });

  test('blocks an invalid price in the browser without calling the API', async () => {
    renderView();
    await openNewService();

    fireEvent.change(screen.getByLabelText(/^اسم الخدمة/), { target: { value: 'قص' } });
    fireEvent.change(screen.getByLabelText(/^التصنيف/), { target: { value: '1' } });
    fireEvent.change(screen.getByLabelText(/^السعر/), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الخدمة' }));

    expect(await screen.findByText('السعر يجب أن يكون أكبر من صفر')).toBeDefined();
    expect(mocks.createService).not.toHaveBeenCalled();
  });

  test('retires a service by deactivating it and offers no delete action', async () => {
    mocks.updateService.mockResolvedValue({ ...colouring, isActive: false });
    renderView();
    await openRowMenu('صبغة');

    expect(await screen.findByRole('menuitem', { name: 'إيقاف' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'حذف' })).toBeNull();
    fireEvent.click(screen.getByRole('menuitem', { name: 'إيقاف' }));

    expect(mocks.updateService).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد إيقاف الخدمة' }));
    await waitFor(() => expect(mocks.updateService).toHaveBeenCalledTimes(1));
    expect(mocks.updateService.mock.calls[0]?.slice(0, 2))
      .toEqual([5, { isActive: false, branchId: 3 }]);
  });

  test('keeps a retired current category selectable while editing a service', async () => {
    const legacyService = {
      ...colouring,
      id: 6,
      name: 'خدمة قديمة',
      categoryId: 2,
      categoryName: 'قديم',
      categoryIsActive: false,
    };
    // The retained category search may omit the retired category entirely.
    mocks.listCategories.mockResolvedValue(pageOf([hairCategory]));
    mocks.listServices.mockResolvedValue(pageOf([legacyService]));
    renderView();
    await rowAction('خدمة قديمة', 'تعديل');

    const categorySelect = await screen.findByLabelText(/^التصنيف/);
    expect(within(categorySelect).getByRole('option', { name: 'شعر' })).toBeDefined();
    expect(within(categorySelect).getByRole('option', { name: 'قديم' })).toBeDefined();
    expect((categorySelect as HTMLSelectElement).value).toBe('2');
  });
});

describe('CatalogView list filters', () => {
  test('filters categories by type and status and returns to the first page', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([hairCategory], { total: 2, totalPages: 2 }));
    renderView();
    await openCategoriesTab();

    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.listCategories)
      .toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));

    await pickFilter('النوع', 'خدمات');
    await pickFilter('الحالة', 'موقوف');

    await waitFor(() => expect(mocks.listCategories).toHaveBeenLastCalledWith({
      branchId: 3, type: 'service', isActive: false, page: 1, pageSize: 20,
    }));
  });

  test('filters services by category and status and returns to the first page', async () => {
    mocks.listServices.mockResolvedValue(pageOf([colouring], { total: 2, totalPages: 2 }));
    renderView();

    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.listServices)
      .toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));

    await pickFilter('التصنيف', 'شعر');
    await pickFilter('الحالة', 'نشط');

    await waitFor(() => expect(mocks.listServices).toHaveBeenLastCalledWith({
      branchId: 3, categoryId: 1, isActive: true, page: 1, pageSize: 20,
    }));
  });

  test('clears the service category filter when the admin switches branch', async () => {
    branches([{ id: 3, name: 'الفرع الرئيسي' }, { id: 4, name: 'فرع آخر' }]);
    const queryClient = renderView();
    await rowOf('صبغة');
    await pickFilter('التصنيف', 'شعر');
    await waitFor(() => expect(mocks.listServices)
      .toHaveBeenLastCalledWith(expect.objectContaining({ categoryId: 1 })));

    switchBranch(queryClient, 4);

    await waitFor(() => expect(mocks.listServices).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ categoryId: expect.anything() }),
    ));
    expect(mocks.listServices.mock.calls.at(-1)?.[0]).toMatchObject({ branchId: 4, page: 1 });
  });

  test('offers the add-service action even when a category search hid every category row', async () => {
    mocks.listCategories.mockImplementation(async ({ search, pageSize }: { search?: string; pageSize?: number }) => (
      pageSize === 100
        // The service form's option list is never filtered.
        ? pageOf([hairCategory])
        : pageOf(search ? [] : [hairCategory])
    ));
    mocks.listServices.mockResolvedValue(pageOf([]));
    renderView();
    await openCategoriesTab();
    fireEvent.change(await screen.findByRole('searchbox', { name: 'بحث في التصنيفات' }), { target: { value: 'ززز' } });
    expect(await screen.findByText('لا يوجد تصنيف مطابق')).toBeDefined();

    await openServicesTab();

    expect(await screen.findByText('ابدأ بإضافة أول خدمة.')).toBeDefined();
    expect(screen.getByRole('button', { name: 'إضافة أول خدمة' })).toBeDefined();
    expect(screen.queryByRole('button', { name: 'أضف تصنيفًا أولًا' })).toBeNull();
  });

  test('shows the filtered empty state instead of the first-run prompt', async () => {
    mocks.listCategories.mockResolvedValue(pageOf([]));
    renderView();
    await openCategoriesTab();
    await screen.findByText('لا توجد تصنيفات بعد');
    await pickFilter('الحالة', 'موقوف');

    expect(await screen.findByText('لا يوجد تصنيف مطابق')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'إضافة أول تصنيف' })).toBeNull();
  });
});

describe('CatalogView employee commission overrides', () => {
  const openOverrides = async () => {
    renderView();
    await rowAction('صبغة', 'عمولات الموظفين');
  };

  test('shows the service default when no employee override exists', async () => {
    await openOverrides();

    expect(await screen.findByText('لا توجد نسب خاصة؛ يطبَّق افتراضي الخدمة 10.00%')).toBeDefined();
  });

  test('loads every employee page within the selected branch cache scope', async () => {
    mocks.listCatalogEmployeeOptions.mockImplementation(async (page: number) => (
      page === 1
        ? pageOf([{ id: 7, fullName: 'سارة' }], { total: 2, totalPages: 2 })
        : pageOf([{ id: 8, fullName: 'منى' }], { page: 2, total: 2, totalPages: 2 })
    ));
    await openOverrides();

    expect(await screen.findByRole('option', { name: 'منى' })).toBeDefined();
    expect(mocks.listCatalogEmployeeOptions).toHaveBeenNthCalledWith(1, 1, 3);
    expect(mocks.listCatalogEmployeeOptions).toHaveBeenNthCalledWith(2, 2, 3);
  });

  test('surfaces employee-loading errors in the form', async () => {
    mocks.listCatalogEmployeeOptions.mockRejectedValue(new ApiError(500, {
      code: 'UNEXPECTED_ERROR', message: 'تعذر تحميل الموظفين',
    }));
    await openOverrides();

    expect((await screen.findByRole('alert')).textContent).toContain('تعذر تحميل الموظفين');
  });

  test('sets a per-employee override', async () => {
    mocks.setCommissionOverride.mockResolvedValue({
      id: 1, serviceId: 5, employeeId: 7, commissionPercent: '25.00',
      createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-01T09:00:00.000Z',
    });
    await openOverrides();

    fireEvent.change(await screen.findByLabelText(/^الموظف/), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText(/^النسبة/), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ النسبة' }));

    await waitFor(() => expect(mocks.setCommissionOverride).toHaveBeenCalledTimes(1));
    expect(await screen.findByRole('status', { name: 'تم حفظ نسبة العمولة.' })).toBeDefined();
    expect(mocks.setCommissionOverride.mock.calls[0]?.slice(0, 2))
      .toEqual([5, { employeeId: 7, commissionPercent: '25.00', branchId: 3 }]);
  });

  test('announces override loading', async () => {
    mocks.listCommissionOverrides.mockReturnValue(new Promise(() => undefined));
    await openOverrides();
    expect(await screen.findByRole('status', { name: 'جارٍ تحميل النسب…' })).toBeDefined();
  });

  test('keeps the override dialog open while saving', async () => {
    mocks.setCommissionOverride.mockReturnValue(new Promise(() => undefined));
    await openOverrides();
    fireEvent.change(await screen.findByLabelText(/^الموظف/), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText(/^النسبة/), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ النسبة' }));
    await waitFor(() => expect(mocks.setCommissionOverride).toHaveBeenCalledTimes(1));
    expect(screen.getByRole('button', { name: 'إغلاق' }).hasAttribute('disabled')).toBe(true);
    expect(screen.getByLabelText(/^الموظف/)).toHaveProperty('disabled', true);
    expect(screen.getByLabelText(/^النسبة/)).toHaveProperty('disabled', true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: /نسب العمولة/ })).toBeDefined();
  });

  test('lists an existing override with its employee name and removes it', async () => {
    mocks.listCommissionOverrides.mockResolvedValue([
      {
        id: 1, serviceId: 5, employeeId: 7, commissionPercent: '25.00',
        createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-01T09:00:00.000Z',
      },
    ]);
    mocks.removeCommissionOverride.mockResolvedValue(undefined);
    await openOverrides();

    // Scoped to the table: the same name also appears in the employee select.
    const row = (await screen.findByRole('cell', { name: 'سارة' })).closest('tr')!;
    expect(within(row).getByText('25.00%')).toBeDefined();

    fireEvent.click(within(row).getByRole('button', { name: 'إزالة' }));

    await waitFor(() => expect(mocks.removeCommissionOverride).toHaveBeenCalledWith(5, 7, 3));
  });

  test('locks override editing while removing an existing override', async () => {
    mocks.listCommissionOverrides.mockResolvedValue([
      {
        id: 1, serviceId: 5, employeeId: 7, commissionPercent: '25.00',
        createdAt: '2026-08-01T09:00:00.000Z', updatedAt: '2026-08-01T09:00:00.000Z',
      },
    ]);
    mocks.removeCommissionOverride.mockReturnValue(new Promise(() => undefined));
    await openOverrides();
    fireEvent.click((await screen.findByRole('button', { name: 'إزالة' })));
    await waitFor(() => expect(mocks.removeCommissionOverride).toHaveBeenCalledTimes(1));

    expect(screen.getByLabelText(/^الموظف/)).toHaveProperty('disabled', true);
    expect(screen.getByLabelText(/^النسبة/)).toHaveProperty('disabled', true);
    expect(screen.getByRole('button', { name: 'حفظ النسبة' })).toHaveProperty('disabled', true);
  });

  test('surfaces the Arabic error when an override cannot be saved', async () => {
    mocks.setCommissionOverride.mockRejectedValue(new ApiError(404, {
      code: 'CATALOG_EMPLOYEE_NOT_FOUND',
      message: 'الموظف غير موجود في هذا الفرع',
    }));
    await openOverrides();

    fireEvent.change(await screen.findByLabelText(/^الموظف/), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText(/^النسبة/), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ النسبة' }));

    expect(await screen.findByText('الموظف غير موجود في هذا الفرع')).toBeDefined();
  });
});

describe('CatalogView for reception', () => {
  test('browses services and categories without any way to change them or see commissions', async () => {
    mocks.getSession.mockResolvedValue({ actor: { type: 'reception', accountId: 4 } });
    renderView();

    expect(await rowOf(colouring.name)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'خدمة جديدة' })).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^إجراءات / })).toHaveLength(0);
    expect(screen.queryByRole('columnheader', { name: 'العمولة' })).toBeNull();

    await openCategoriesTab();
    expect(await rowOf(hairCategory.name)).toBeDefined();
    expect(screen.queryByRole('button', { name: 'تصنيف جديد' })).toBeNull();
    expect(screen.queryAllByRole('button', { name: /^إجراءات / })).toHaveLength(0);
    expect(api.getPage).not.toHaveBeenCalled();
  });

  test('offers reception no way to add the first category or service', async () => {
    mocks.getSession.mockResolvedValue({ actor: { type: 'reception', accountId: 4 } });
    mocks.listCategories.mockResolvedValue(pageOf([]));
    mocks.listServices.mockResolvedValue(pageOf([]));
    renderView();

    expect(await screen.findByText('لا توجد خدمات بعد')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'إضافة أول خدمة' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'أضف تصنيفًا أولًا' })).toBeNull();
    await openCategoriesTab();
    expect(await screen.findByText('لا توجد تصنيفات بعد')).toBeDefined();
    expect(screen.queryByRole('button', { name: 'إضافة أول تصنيف' })).toBeNull();
  });
});
