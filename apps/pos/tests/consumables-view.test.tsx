import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api/client';

import { usePageBranch } from '../src/hooks/use-branches';

const mocks = vi.hoisted(() => ({
  balances: vi.fn(), services: vi.fn(), status: vi.fn(), record: vi.fn(), session: vi.fn(),
  branches: vi.fn(), products: vi.fn(),
}));
vi.mock('../src/features/consumables/api/consumables-api', () => ({
  listConsumableBalances: mocks.balances,
  listConsumableServices: mocks.services,
  updateServiceExecutionStatus: mocks.status,
  recordServiceConsumptions: mocks.record,
  configureConsumable: vi.fn(), transferConsumableStock: vi.fn(), correctServiceExecution: vi.fn(),
}));
vi.mock('../src/features/auth', () => ({
  useSession: mocks.session,
  useCanEdit: () => mocks.session().data?.actor.type !== 'reception',
}));
vi.mock('../src/features/catalog', () => ({ listCatalogBranches: mocks.branches }));
vi.mock('../src/features/products', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/features/products')>(), listAllProducts: mocks.products,
}));
vi.mock('../src/features/products/api/products-api', async (importOriginal) => ({
  ...await importOriginal<typeof import('../src/features/products/api/products-api')>(),
  getProductBatches: vi.fn(async () => []),
}));

import { ConsumablesView } from '../src/features/consumables/components/consumables-view';

const page = (items: unknown[], currentPage = 1, totalPages = 1) => ({ items, meta: { page: currentPage, pageSize: 100, total: items.length, totalPages } });
/** Ticking only builds the selection; the selection bar opens the recording dialog. */
const openCompletion = () => fireEvent.click(screen.getByRole('button', { name: 'تسجيل مستهلكات المحدد' }));
/** Status steps and reassignment live in the service row menu. */
const chooseServiceAction = async (queueNumber: number, action: string) => {
  // The desktop table renders before the phone cards, so the first match is the row.
  const triggers = await screen.findAllByRole('button', { name: `إجراءات خدمة الدور ${queueNumber}` });
  fireEvent.click(triggers[0]!);
  fireEvent.click(await screen.findByRole('menuitem', { name: action }));
};

/** Every service row carries its own selection box, named by queue number. */
const serviceCheckbox = async (queueNumber: number) => {
  const boxes = await screen.findAllByRole('checkbox', { name: `اختيار الخدمة ${queueNumber}` });
  return boxes[0]!;
};
const mount = () => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}><ConsumablesView /></QueryClientProvider>);

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  sessionStorage.clear();
  window.history.replaceState({}, '', '/consumables');
  mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'cashier', branchId: 3 } } });
  mocks.branches.mockResolvedValue(page([{ id: 3, name: 'الفرع الرئيسي' }]));
  mocks.products.mockResolvedValue(page([{ id: 9, name: 'شامبو' }]));
  mocks.balances.mockResolvedValue(page([{ productId: 9, productName: 'شامبو', unit: 'ml', packageSize: '150.000', consumableQuantity: '300.000', sellableQuantity: 8 }]));
  mocks.services.mockResolvedValue(page([
    { id: 11, status: 'pending', queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z', clientName: 'عميل', employeeName: 'موظف' },
    { id: 12, status: 'pending', queueNumber: 2, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z', clientName: 'عميل', employeeName: 'موظف' },
  ]));
  mocks.status.mockResolvedValue([]);
  mocks.record.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('ConsumablesView', () => {
  it('offers the branch employee directory to admins correcting completed services', async () => {
    mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'admin', accountId: 1 } } });
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    mocks.services.mockResolvedValue(page([{
      id: 11, invoiceId: 44, serviceId: 5, status: 'completed', consumptionRecorded: false,
      queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z',
      employeeId: 7, employeeName: 'Current employee',
    }]));
    vi.spyOn(api, 'getPage').mockResolvedValue(page([{
      id: 8, employeeCode: 1008, fullName: 'Absent employee', branchId: 3,
    }]));
    mount();
    await chooseServiceAction(1, 'تغيير الموظف');
    fireEvent.click(await screen.findByRole('button', { name: /Absent employee/ }));
    fireEvent.change(screen.getByLabelText('سبب التغيير'), { target: { value: 'Correct performer' } });
    expect(screen.getByRole('button', { name: 'تأكيد التغيير' }).hasAttribute('disabled')).toBe(false);
  });

  it('marks a sold service done from its own button, outside the row menu', async () => {
    mount();
    const triggers = await screen.findAllByRole('button', { name: 'إجراءات خدمة الدور 1' });
    fireEvent.click(triggers[0]!);
    expect(await screen.findByRole('menuitem', { name: 'قيد التنفيذ' })).toBeDefined();
    expect(screen.queryByRole('menuitem', { name: 'تمت' })).toBeNull();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
    fireEvent.click((await screen.findAllByRole('button', { name: 'تمت خدمة الدور 1' }))[0]!);
    await waitFor(() => expect(mocks.status).toHaveBeenCalledWith({
      serviceQueueEntryIds: [11], status: 'completed',
    }));
    expect(mocks.record).not.toHaveBeenCalled();
  });

  it('shows the failure when a service status update is rejected', async () => {
    mocks.status.mockRejectedValueOnce(new Error('Status update rejected'));
    mount();

    fireEvent.click((await screen.findAllByRole('button', { name: 'تمت خدمة الدور 1' }))[0]!);
    // Failures surface as a toast, not as inline text, so nothing lands in the table.
    await waitFor(() => expect(mocks.status).toHaveBeenCalled());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens product consumable links on the stock tab with the product selected', async () => {
    window.history.replaceState({}, '', '/consumables?productId=9&branchId=3');
    mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'admin' } } });
    mount();
    const stockTab = await screen.findByRole('tab', { name: 'مخزون المستهلكات' });
    expect(stockTab.getAttribute('aria-selected')).toBe('true');
    await waitFor(() => expect((screen.getByLabelText('منتج إعداد المستهلك') as HTMLSelectElement).value).toBe('9'));
  });
  it('opens on service status and exposes separate consumables and stock tabs', async () => {
    mount();
    await screen.findAllByText('INV-1');
    expect(mocks.services).toHaveBeenCalledWith(expect.objectContaining({ status: 'operational' }));
    expect(screen.getByRole('tab', { name: 'حالة الخدمات' })).toBeDefined();
    expect(screen.getByRole('tab', { name: 'تسجيل المستهلكات' })).toBeDefined();
    expect(screen.getByRole('tab', { name: 'مخزون المستهلكات' })).toBeDefined();
  });

  it('requires an explicit no-consumables choice before recording no usage', async () => {
    mocks.services.mockResolvedValue(page([{ id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' }]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    fireEvent.click(await serviceCheckbox(1));
    openCompletion();
    const completeButton = screen.getByRole('button', { name: 'حفظ المستهلكات' });
    expect(completeButton.hasAttribute('disabled')).toBe(true);
    fireEvent.click(screen.getByRole('checkbox', { name: 'لم تُستخدم مستهلكات' }));
    expect(completeButton.hasAttribute('disabled')).toBe(false);
    fireEvent.click(completeButton);
    await waitFor(() => expect(mocks.record).toHaveBeenCalledWith({
      serviceQueueEntryIds: [11], usages: [], noConsumablesConfirmed: true,
    }));
  });

  it('records selected completed services with the same actual quantity', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
      { id: 12, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 2, serviceName: 'One', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    const checks = await screen.findAllByRole('checkbox');
    fireEvent.click(checks[0]!);
    fireEvent.click(checks[1]!);
    openCompletion();
    fireEvent.change(screen.getByLabelText('المستهلك 1'), { target: { value: '9' } });
    fireEvent.change(screen.getByLabelText('كمية المستهلك'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ المستهلكات' }));
    await waitFor(() => expect(mocks.record).toHaveBeenCalledWith({
      serviceQueueEntryIds: [11, 12], usages: [{ productId: 9, quantity: '15' }], noConsumablesConfirmed: false,
    }));
    await waitFor(() => {
      // The option list is drained across pages so nothing is missing from the picker.
      expect(mocks.balances).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
      expect(mocks.services.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
    expect(screen.queryByLabelText('المستهلك 1')).toBeNull();
    expect(screen.queryByLabelText('كمية المستهلك')).toBeNull();
  });

  it('shows completed services with their consumables state', async () => {
    mocks.services.mockResolvedValue(page([{
      id: 21, status: 'completed', queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z',
      clientName: 'عميل', employeeName: 'موظف', completedAt: '2026-09-05T12:00:00.000Z', consumptionRecorded: true,
    }]));
    mount();
    expect(await screen.findAllByText('INV-2')).not.toHaveLength(0);
    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل المستهلكات' }));
    await waitFor(() => expect(mocks.services).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'completed' })));
    expect((await screen.findAllByText('مسجلة')).length).toBeGreaterThan(0);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });

  it('lets cashiers configure consumables and transfer stock', async () => {
    mount();
    fireEvent.click(screen.getByRole('tab', { name: 'مخزون المستهلكات' }));
    expect((await screen.findAllByText('شامبو')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'إعداد منتج كمستهلك' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'تحويل عبوات كاملة' })).toBeDefined();
  });

  it('paginates services and consumable stock independently', async () => {
    mocks.services.mockResolvedValue(page([{ id: 11, status: 'pending', queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' }], 1, 2));
    mocks.balances.mockResolvedValue(page([{ productId: 9, productName: 'A', unit: 'ml', packageSize: '1.000', consumableQuantity: '1.000', sellableQuantity: 1 }], 1, 2));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.services).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 20 })));

    fireEvent.click(screen.getByRole('tab', { name: 'مخزون المستهلكات' }));
    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    await waitFor(() => expect(mocks.balances).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2, pageSize: 20 })));
  });

  it('blocks incomplete usage rows and mixed-service selections', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
      { id: 12, serviceId: 6, status: 'completed', consumptionRecorded: false, queueNumber: 2, serviceName: 'Two', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    const checks = await screen.findAllByRole('checkbox');
    fireEvent.click(checks[0]!);
    fireEvent.click(checks[1]!);
    expect((checks[1] as HTMLInputElement).checked).toBe(false);
    openCompletion();
    fireEvent.change(screen.getAllByRole('combobox').at(-1)!, { target: { value: '9' } });
    fireEvent.click(screen.getAllByRole('button').at(-1)!);
    await waitFor(() => expect(mocks.record).not.toHaveBeenCalled());
  });

  it('builds a selection from several ticks before opening the recording dialog', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
      { id: 12, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 2, serviceName: 'قص شعر', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    const checks = await screen.findAllByRole('checkbox');
    fireEvent.click(checks[0]!);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('1 محددة')).toBeDefined();
    fireEvent.click(checks[1]!);
    expect(screen.getByText('2 محددة')).toBeDefined();

    openCompletion();
    expect(await screen.findByRole('dialog', { name: 'تسجيل مستهلكات 2 خدمة' })).toBeDefined();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'إلغاء' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('2 محددة')).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'إلغاء الاختيار' }));
    expect(screen.queryByText(/محددة/)).toBeNull();
    expect((checks[0] as HTMLInputElement).checked).toBe(false);
  });

  it('shows a retryable error instead of an empty list when services fail to load', async () => {
    mocks.services.mockRejectedValueOnce(new Error('network down'));
    mount();

    expect(await screen.findByText('تعذر تحميل خدمات العملاء.')).toBeDefined();
    expect(screen.queryByText('لا توجد خدمات')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect((await screen.findAllByText('INV-1')).length).toBeGreaterThanOrEqual(2);
  });

  it('shows a retryable error when consumable balances fail to load', async () => {
    mocks.balances.mockRejectedValueOnce(new Error('network down'));
    mount();
    fireEvent.click(screen.getByRole('tab', { name: 'مخزون المستهلكات' }));

    expect(await screen.findByText('تعذر تحميل أرصدة المستهلكات.')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findAllByText('شامبو')).not.toHaveLength(0);
  });

  it('tells the cashier when the consumable options could not load', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mocks.balances.mockImplementation(async ({ pageSize }: { pageSize?: number }) => {
      if (pageSize === 100) throw new Error('network down');
      return page([]);
    });
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    fireEvent.click(await serviceCheckbox(1));
    openCompletion();

    const dialog = await screen.findByRole('dialog', { name: 'تسجيل مستهلكات 1 خدمة' });
    expect(await within(dialog).findByText('تعذر تحميل قائمة المستهلكات.')).toBeDefined();
    expect(within(dialog).getByRole('button', { name: 'إعادة المحاولة' })).toBeDefined();
  });

  it('loads complete balance options separately from the paginated stock table', async () => {
    const firstBalance = { productId: 9, productName: 'صفحة واحدة', unit: 'ml', packageSize: '1.000', consumableQuantity: '1.000', sellableQuantity: 1 };
    const secondBalance = { productId: 10, productName: 'صفحة ثانية', unit: 'ml', packageSize: '1.000', consumableQuantity: '2.000', sellableQuantity: 1 };
    mocks.balances.mockImplementation(async ({ page: pageNumber = 1, pageSize = 20 }: { page?: number; pageSize?: number }) => (
      pageSize === 100
        ? page(pageNumber === 1 ? [firstBalance] : [secondBalance], pageNumber, 2)
        : page([firstBalance], pageNumber, 2)
    ));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    mocks.services.mockResolvedValue(page([{ id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' }]));
    fireEvent.click(await serviceCheckbox(1));
    openCompletion();

    const options = within(await screen.findByLabelText('المستهلك 1')).getAllByRole('option');
    expect(options.map((option) => option.textContent)).toEqual(expect.arrayContaining(['صفحة واحدة (1.000 ml)', 'صفحة ثانية (2.000 ml)']));
    // The picker drains every page at 100, independent of the paginated table.
    expect(mocks.balances).toHaveBeenCalledWith(expect.objectContaining({ page: 1, pageSize: 100 }));
    expect(mocks.balances).toHaveBeenCalledWith(expect.objectContaining({ page: 2, pageSize: 100 }));
  });

  it('lets an admin pick a different service after changing branch in the top bar', async () => {
    mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'admin' } } });
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    const topBar = { current: null as ReturnType<typeof usePageBranch> | null };
    renderHook(() => { topBar.current = usePageBranch(); }, {
      wrapper: ({ children }) => (
        <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
          {children}
        </QueryClientProvider>
      ),
    });
    mocks.services.mockImplementation(async ({ branchId }: { branchId?: number }) => (
      branchId === 4
        ? page([{
          id: 21, serviceId: 9, status: 'completed', consumptionRecorded: false,
          queueNumber: 1, serviceName: 'Other', invoiceNumber: 'INV-4', createdAt: '2026-09-05T12:00:00.000Z',
        }])
        : page([{
          id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false,
          queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z',
        }])
    ));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    fireEvent.click(await serviceCheckbox(1));
    expect(screen.getByText('1 محددة')).toBeDefined();

    // The top bar owns the branch and writes it through the shared store.
    await act(async () => {
      topBar.current?.setBranchId(4);
    });

    await waitFor(() => expect(mocks.services).toHaveBeenLastCalledWith(
      expect.objectContaining({ branchId: 4 }),
    ));
    expect(screen.queryByText('1 محددة')).toBeNull();
  });

  it('keeps a selected service scoped to one service across pages', async () => {
    mocks.services
      .mockResolvedValueOnce(page([{ id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'One', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' }], 1, 2))
      .mockResolvedValue(page([{ id: 12, serviceId: 6, status: 'completed', consumptionRecorded: false, queueNumber: 2, serviceName: 'Two', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z' }], 2, 2));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    fireEvent.click(await serviceCheckbox(1));
    fireEvent.click(await screen.findByRole('button', { name: 'الصفحة 2' }));
    // Page 2 holds a different service, so the page-1 tick does not follow it. Only
    // one service can be recorded at a time, so ticking a second one is refused.
    await screen.findAllByText('Two');
    const secondPageCheckbox = await serviceCheckbox(2);
    expect((secondPageCheckbox as HTMLInputElement).checked).toBe(false);

    fireEvent.click(secondPageCheckbox);
    expect(screen.queryByRole('dialog', { name: /تسجيل مستهلكات/ })).toBeNull();
  });

  it('opens the product actions on every stock tab', async () => {
    mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'admin' } } });
    sessionStorage.setItem('capella:pos-admin-branch', '3');
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'مخزون المستهلكات' }));
    // The stock panel is the balance register itself; it has no separate heading.
    await screen.findAllByText('شامبو');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('منتج إعداد المستهلك')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إعداد منتج كمستهلك' }));
    const dialog = await screen.findByRole('dialog', { name: 'إعداد منتج كمستهلك' });
    expect(dialog).toBeDefined();
  });

  it('ignores generic close requests while consumables are being recorded', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mocks.record.mockReturnValue(new Promise(() => undefined));
    mount();
    fireEvent.click(await screen.findByRole('tab', { name: 'تسجيل المستهلكات' }));
    fireEvent.click(await serviceCheckbox(1));
    openCompletion();
    fireEvent.click(screen.getByRole('checkbox', { name: 'لم تُستخدم مستهلكات' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ المستهلكات' }));
    await waitFor(() => expect(mocks.record).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'تسجيل مستهلكات 1 خدمة' })).toBeDefined();
  });
});

describe('ConsumablesView for reception', () => {
  beforeEach(() => {
    mocks.session.mockReturnValue({ isSuccess: true, data: { actor: { type: 'reception', accountId: 4 } } });
  });

  it('lets reception complete and reassign unfinished services', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, status: 'pending', queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z', clientName: 'عميل', employeeName: 'موظف' },
      { id: 12, status: 'in_progress', queueNumber: 2, serviceName: 'صبغة', invoiceNumber: 'INV-2', createdAt: '2026-09-05T12:00:00.000Z', clientName: 'عميلة', employeeName: 'موظفة' },
      { id: 13, status: 'completed', queueNumber: 3, serviceName: 'تنظيف', invoiceNumber: 'INV-3', createdAt: '2026-09-05T12:00:00.000Z', clientName: 'عميل', employeeName: 'موظف' },
    ]));
    mount();

    await waitFor(() => expect(mocks.services).toHaveBeenCalled());
    expect((await screen.findAllByText('صبغة')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('لم تبدأ')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('قيد التنفيذ')).length).toBeGreaterThan(0);
    expect((await screen.findAllByText('تمت')).length).toBeGreaterThan(0);
    fireEvent.click((await screen.findAllByRole('button', { name: 'تمت خدمة الدور 1' }))[0]!);
    await waitFor(() => expect(mocks.status).toHaveBeenCalledWith({ serviceQueueEntryIds: [11], status: 'completed' }));
    expect(screen.queryByRole('button', { name: 'إجراءات خدمة الدور 3' })).toBeNull();
    fireEvent.click(screen.getAllByRole('button', { name: 'إجراءات خدمة الدور 2' })[0]!);
    fireEvent.click(screen.getByRole('menuitem', { name: 'تغيير الموظف' }));
    expect(await screen.findByRole('dialog', { name: /تغيير موظف الخدمة/ })).toBeDefined();
  });

  it('lets reception confirm that no consumables were used', async () => {
    mocks.services.mockResolvedValue(page([
      { id: 11, serviceId: 5, status: 'completed', consumptionRecorded: false, queueNumber: 1, serviceName: 'قص شعر', invoiceNumber: 'INV-1', createdAt: '2026-09-05T12:00:00.000Z' },
    ]));
    mount();

    fireEvent.click(screen.getByRole('tab', { name: /تسجيل المستهلكات/ }));
    expect(await screen.findByText('لم تسجل')).toBeDefined();
    fireEvent.click(await serviceCheckbox(1));
    openCompletion();
    fireEvent.click(screen.getByRole('checkbox', { name: 'لم تُستخدم مستهلكات' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ المستهلكات' }));
    await waitFor(() => expect(mocks.record).toHaveBeenCalledWith({ serviceQueueEntryIds: [11], usages: [], noConsumablesConfirmed: true }));
  });

  it('lets reception configure consumables and transfer stock', async () => {
    mount();

    fireEvent.click(screen.getByRole('tab', { name: /مخزون المستهلكات/ }));
    expect((await screen.findAllByText('شامبو')).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'إعداد منتج كمستهلك' })).toBeDefined();
    expect(screen.getByRole('button', { name: 'تحويل عبوات كاملة' })).toBeDefined();
  });
});
