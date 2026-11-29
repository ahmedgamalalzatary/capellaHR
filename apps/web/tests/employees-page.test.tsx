import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listEmployees: vi.fn(),
  createEmployee: vi.fn(),
  updateEmployee: vi.fn(),
  updateBaseSalary: vi.fn(),
  deleteEmployee: vi.fn(),
  previewEmployeeDeactivation: vi.fn(),
  deactivateEmployee: vi.fn(),
  activateEmployee: vi.fn(),
  listBranches: vi.fn(),
}));

vi.mock('../src/features/employees/api/employees-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listEmployees: mocks.listEmployees,
  createEmployee: mocks.createEmployee,
  updateEmployee: mocks.updateEmployee,
  deleteEmployee: mocks.deleteEmployee,
  previewEmployeeDeactivation: mocks.previewEmployeeDeactivation,
  deactivateEmployee: mocks.deactivateEmployee,
  activateEmployee: mocks.activateEmployee,
}));

vi.mock('../src/features/payroll/api/payroll-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  updateBaseSalary: mocks.updateBaseSalary,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

vi.mock('../src/features/employees/components/employee-face-capture', () => ({
  EmployeeFaceCapture: ({ onChange }: { onChange: (file: File) => void }) => (
    <button type="button" onClick={() => onChange(new File(['face'], 'personal.jpg', { type: 'image/jpeg' }))}>
      التقاط وجه صالح
    </button>
  ),
}));

import { EmployeesView } from '../src/features/employees/components/employees-view';

const employee = {
  id: 1,
  employeeCode: 1001,
  fullName: 'أحمد جمال',
  personalPhone: '01012345678',
  whatsappPhone: '01112345678',
  age: 28,
  address: 'مدينة نصر، القاهرة',
  branchId: 3,
  shiftDurationMinutes: 480,
  monthlyBaseSalary: '6500.00',
  employmentStatus: 'active' as const,
  images: {
    personal: { originalName: 'p.jpg', mimeType: 'image/jpeg', sizeBytes: 100 },
    idFront: { originalName: 'f.jpg', mimeType: 'image/jpeg', sizeBytes: 100 },
    idBack: { originalName: 'b.jpg', mimeType: 'image/jpeg', sizeBytes: 100 },
  },
  deletedAt: null,
  createdAt: '2026-07-01T08:00:00.000Z',
  updatedAt: '2026-07-01T08:00:00.000Z',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderView(queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={queryClient}>
      <EmployeesView />
    </QueryClientProvider>,
  );
}

const image = (name: string) => new File(['x'], name, { type: 'image/jpeg' });

const setFile = (label: RegExp, file: File) => {
  fireEvent.change(screen.getByLabelText(label), { target: { files: [file] } });
};

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

/** Row actions live in the "⋯" menu rather than as inline buttons. */
const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

/** Opens the screen-reader-named row menu without picking anything. */
const openRowMenu = (name: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` }));
  return screen.getByRole('menu', { name: `إجراءات ${name}` });
};

const pickFilter = (label: string, option: string) => {
  fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  const dialog = screen.getByRole('dialog', { name: 'تصفية' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(label) }));
  fireEvent.click(within(dialog).getByRole('menuitemradio', { name: option }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/employees');
  mocks.listEmployees.mockResolvedValue(pageOf([employee]));
  mocks.listBranches.mockResolvedValue(pageOf([
    { id: 3, name: 'فرع القاهرة' },
    { id: 4, name: 'فرع الجيزة' },
  ]));
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('EmployeesView', () => {
  test('lists employees with code, phone, and the branch name', async () => {
    renderView();
    expect((await screen.findAllByText('أحمد جمال')).length).toBeGreaterThan(0);
    const row = rowOf('أحمد جمال');
    expect(within(row).getByText('1001')).toBeDefined();
    expect(within(row).getByText('01012345678')).toBeDefined();
    await waitFor(() => expect(within(row).getByText('فرع القاهرة')).toBeDefined());
  });

  test('shows an Arabic empty state when there are no employees', async () => {
    mocks.listEmployees.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا يوجد موظفون بعد')).toBeDefined();
  });

  test('search resets to the first page and passes the term', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الموظفين' }), {
      target: { value: 'منى' },
    });
    await waitFor(() => {
      expect(mocks.listEmployees).toHaveBeenLastCalledWith(
        expect.objectContaining({ search: 'منى', page: 1 }),
      );
    }, { timeout: 2000 });
  });

  test('suggests employees by code while typing and shows only the one picked', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في الموظفين' }), { target: { value: '1001' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد جمال/ }));
    await waitFor(() => expect(mocks.listEmployees).toHaveBeenLastCalledWith(
      expect.objectContaining({ employeeId: 1, page: 1 }),
    ));
  });

  test('filters by branch', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    pickFilter('الفرع', 'فرع القاهرة');
    await waitFor(() => {
      expect(mocks.listEmployees).toHaveBeenLastCalledWith(
        expect.objectContaining({ branchId: 3, page: 1 }),
      );
    });
  });

  test('opens the create form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة موظف' }));
    const dialog = await screen.findByRole('dialog', { name: 'موظف جديد' });
    expect(within(dialog).getByLabelText(/الاسم الكامل/)).toBeDefined();
  });

  test('opens the edit form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('أحمد جمال', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل الموظف/ });
    expect(within(dialog).getByLabelText(/الاسم الكامل/)).toBeDefined();
  });

  test('creates an employee with normalized fields and the three images', async () => {
    mocks.createEmployee.mockResolvedValue({ ...employee, id: 2 });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة موظف' }));

    fireEvent.change(screen.getByLabelText(/الاسم الكامل/), { target: { value: 'منى علي' } });
    fireEvent.change(screen.getByLabelText(/الهاتف الشخصي/), { target: { value: '012 1234 5678' } });
    fireEvent.change(screen.getByLabelText(/هاتف واتساب/), { target: { value: '01512345678' } });
    fireEvent.change(screen.getByLabelText(/الرقم السري/), { target: { value: '4321' } });
    fireEvent.change(screen.getByLabelText(/العمر/), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/العنوان/), { target: { value: 'الإسكندرية' } });
    fireEvent.change(screen.getByLabelText(/^الفرع/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/مدة الوردية/), { target: { value: '480' } });
    fireEvent.change(screen.getByLabelText(/الراتب الأساسي/), { target: { value: '7000' } });
    fireEvent.click(screen.getByRole('button', { name: 'التقاط وجه صالح' }));
    setFile(/صورة البطاقة \(وجه\)/, image('front.jpg'));
    setFile(/صورة البطاقة \(ظهر\)/, image('back.jpg'));

    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(mocks.createEmployee).toHaveBeenCalledTimes(1));
    const payload = mocks.createEmployee.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload).toMatchObject({
      fullName: 'منى علي',
      personalPhone: '01212345678',
      whatsappPhone: '01512345678',
      pin: '4321',
      age: 30,
      address: 'الإسكندرية',
      branchId: 3,
      shiftDurationMinutes: 480,
      monthlyBaseSalary: '7000',
    });
    expect(payload['personal']).toBeInstanceOf(File);
    expect(payload['idFront']).toBeInstanceOf(File);
    expect(payload['idBack']).toBeInstanceOf(File);
  });

  test('clearing an optional selected image removes it so a stale file is not uploaded', async () => {
    mocks.createEmployee.mockResolvedValue({ ...employee, id: 2 });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة موظف' }));

    fireEvent.change(screen.getByLabelText(/الاسم الكامل/), { target: { value: 'منى علي' } });
    fireEvent.change(screen.getByLabelText(/الهاتف الشخصي/), { target: { value: '01212345678' } });
    fireEvent.change(screen.getByLabelText(/هاتف واتساب/), { target: { value: '01512345678' } });
    fireEvent.change(screen.getByLabelText(/الرقم السري/), { target: { value: '4321' } });
    fireEvent.change(screen.getByLabelText(/العمر/), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/العنوان/), { target: { value: 'الإسكندرية' } });
    fireEvent.change(screen.getByLabelText(/^الفرع/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/مدة الوردية/), { target: { value: '480' } });
    fireEvent.change(screen.getByLabelText(/الراتب الأساسي/), { target: { value: '7000' } });
    fireEvent.click(screen.getByRole('button', { name: 'التقاط وجه صالح' }));
    setFile(/صورة البطاقة \(وجه\)/, image('front.jpg'));
    setFile(/صورة البطاقة \(ظهر\)/, image('back.jpg'));

    fireEvent.change(screen.getByLabelText(/صورة البطاقة \(وجه\)/), { target: { files: [] } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(mocks.createEmployee).toHaveBeenCalledTimes(1));
    const payload = mocks.createEmployee.mock.calls[0]?.[0] as Record<string, File | undefined>;
    expect(payload['personal']?.name).toBe('personal.jpg');
    expect(payload['idFront']).toBeUndefined();
    expect(payload['idBack']?.name).toBe('back.jpg');
  });

  test('blocks adding an employee until branches load, with a retry path', async () => {
    mocks.listBranches.mockRejectedValueOnce(
      new ApiError(0, { code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.' }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');

    const addButton = (await screen.findByRole('button', { name: 'إضافة موظف' })) as HTMLButtonElement;
    await waitFor(() => expect(addButton.disabled).toBe(true));
    expect(screen.getByText(/تعذر تحميل الفروع/)).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: 'إعادة تحميل الفروع' }));
    await waitFor(() => expect(addButton.disabled).toBe(false));
  });

  test('loads branches beyond the first page for the filter and the form', async () => {
    mocks.listBranches.mockImplementation((params: { page?: number }) =>
      Promise.resolve(
        params.page === 2
          ? pageOf([{ id: 9, name: 'فرع أسوان' }], { page: 2, total: 101, totalPages: 2 })
          : pageOf([{ id: 3, name: 'فرع القاهرة' }], { total: 101, totalPages: 2 }),
      ),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');

    fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
    const dialog = screen.getByRole('dialog', { name: 'تصفية' });
    fireEvent.click(within(dialog).getByRole('button', { name: /الفرع/ }));

    // The branch filter lists every branch, not just the first page.
    await waitFor(() => expect(within(dialog).getByRole('menuitemradio', { name: 'فرع أسوان' })).toBeDefined());
  });

  test('shows the API field error for an out-of-range shift duration', async () => {
    mocks.createEmployee.mockRejectedValue(
      new ApiError(400, {
        code: 'VALIDATION_ERROR',
        message: 'بيانات الطلب غير صالحة',
        fieldErrors: {
          shiftDurationMinutes: ['مدة الوردية يجب أن تكون بين دقيقة واحدة و12 ساعة'],
        },
      }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'إضافة موظف' }));

    fireEvent.change(screen.getByLabelText(/الاسم الكامل/), { target: { value: 'منى علي' } });
    fireEvent.change(screen.getByLabelText(/الهاتف الشخصي/), { target: { value: '01212345678' } });
    fireEvent.change(screen.getByLabelText(/هاتف واتساب/), { target: { value: '01512345678' } });
    fireEvent.change(screen.getByLabelText(/الرقم السري/), { target: { value: '4321' } });
    fireEvent.change(screen.getByLabelText(/العمر/), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText(/العنوان/), { target: { value: 'الإسكندرية' } });
    fireEvent.change(screen.getByLabelText(/^الفرع/), { target: { value: '3' } });
    fireEvent.change(screen.getByLabelText(/مدة الوردية/), { target: { value: '721' } });
    fireEvent.change(screen.getByLabelText(/الراتب الأساسي/), { target: { value: '7000' } });
    fireEvent.click(screen.getByRole('button', { name: 'التقاط وجه صالح' }));
    setFile(/صورة البطاقة \(وجه\)/, image('front.jpg'));
    setFile(/صورة البطاقة \(ظهر\)/, image('back.jpg'));

    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'مدة الوردية يجب أن تكون بين دقيقة واحدة و12 ساعة',
    );
  });

  test('offers view and download actions for saved national ID images while editing', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');

    const frontPreview = screen.getByRole('img', { name: '\u0635\u0648\u0631\u0629 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 (\u0648\u062c\u0647)' });
    expect(frontPreview.getAttribute('src')).toBe('/api/v1/employees/1/images/idFront');

    const viewFront = screen.getByRole('link', { name: '\u0639\u0631\u0636 \u0635\u0648\u0631\u0629 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 (\u0648\u062c\u0647)' });
    expect(viewFront.getAttribute('href')).toBe('/api/v1/employees/1/images/idFront');
    expect(viewFront.getAttribute('target')).toBe('_blank');

    const downloadBack = screen.getByRole('link', { name: '\u062a\u0646\u0632\u064a\u0644 \u0635\u0648\u0631\u0629 \u0627\u0644\u0628\u0637\u0627\u0642\u0629 (\u0638\u0647\u0631)' });
    expect(downloadBack.getAttribute('href')).toBe('/api/v1/employees/1/images/idBack');
    expect(downloadBack.getAttribute('download')).toBe('b.jpg');
  });

  test('edits an employee without requiring a new pin or images', async () => {
    mocks.updateEmployee.mockResolvedValue(employee);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');

    const nameInput = screen.getByLabelText(/الاسم الكامل/) as HTMLInputElement;
    expect(nameInput.value).toBe('أحمد جمال');
    fireEvent.change(nameInput, { target: { value: 'أحمد جمال الزتاري' } });
    const branchSelect = screen.getByLabelText(/^الفرع/) as HTMLSelectElement;
    expect(branchSelect.value).toBe('3');
    fireEvent.change(branchSelect, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(mocks.updateEmployee).toHaveBeenCalledTimes(1));
    expect(mocks.updateEmployee.mock.calls[0]?.[0]).toBe(1);
    expect(mocks.updateEmployee.mock.calls[0]?.[1]).toMatchObject({
      fullName: 'أحمد جمال الزتاري',
      branchId: 4,
    });
    expect((mocks.updateEmployee.mock.calls[0]?.[1] as Record<string, unknown>)['pin']).toBeUndefined();
  });

  test('edits an employee base salary atomically with the employee update', async () => {
    mocks.updateEmployee.mockResolvedValue(employee);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');

    const salaryInput = screen.getByLabelText(/الراتب الأساسي/) as HTMLInputElement;
    expect(salaryInput.value).toBe('6500.00');
    fireEvent.change(salaryInput, { target: { value: '7000' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(mocks.updateEmployee).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ monthlyBaseSalary: '7000' }),
    ));
  });

  test('edit form no longer says salary is not editable', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    expect(screen.queryByText(/غير قابلين للتعديل/)).toBeNull();
  });

  test('invalidates cached payroll after an employee salary edit', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const payrollKey = ['payroll', 'list', { month: '2026-09' }];
    queryClient.setQueryData(payrollKey, { baseSalary: '6500.00' });
    mocks.updateEmployee.mockResolvedValue({ ...employee, monthlyBaseSalary: '7000.00' });
    renderView(queryClient);
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    fireEvent.change(screen.getByLabelText(/الراتب الأساسي/), { target: { value: '7000' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(queryClient.getQueryState(payrollKey)?.isInvalidated).toBe(true));
  });

  test('validates the edited salary before submitting', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    fireEvent.change(screen.getByLabelText(/الراتب الأساسي/), { target: { value: 'invalid' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    expect(await screen.findByText('أدخل مبلغًا صالحًا بالجنيه')).toBeDefined();
    expect(mocks.updateEmployee).not.toHaveBeenCalled();
  });

  test('omits an unchanged salary when editing employee details', async () => {
    mocks.updateEmployee.mockResolvedValue(employee);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعديل');
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الموظف' }));

    await waitFor(() => expect(mocks.updateEmployee).toHaveBeenCalled());
    expect(mocks.updateEmployee.mock.calls[0]?.[1]).not.toHaveProperty('monthlyBaseSalary');
  });

  test('deletes only after confirmation and surfaces the checked-in error', async () => {
    mocks.deleteEmployee.mockRejectedValue(
      new ApiError(409, { code: 'EMPLOYEE_CHECKED_IN', message: 'يجب تسجيل خروج الموظف أولاً' }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'حذف');
    expect(mocks.deleteEmployee).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(mocks.deleteEmployee).toHaveBeenCalledTimes(1));
    expect(mocks.deleteEmployee.mock.calls[0]?.[0]).toBe(1);
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'يجب تسجيل خروج الموظف أولاً',
    );
  });

  const previewOf = (overrides: Record<string, unknown> = {}) => ({
    unpaidInstallmentCount: 3,
    unpaidAdvanceAmount: '3000.00',
    currentNetSalary: '2000.00',
    projectedNetSalary: '-1000.00',
    amountOwed: '1000.00',
    canZeroSalary: true,
    hasOpenSession: false,
    ...overrides,
  });

  const openDeactivation = async (preview = previewOf()) => {
    mocks.previewEmployeeDeactivation.mockResolvedValue(preview);
    mocks.deactivateEmployee.mockResolvedValue({ ...employee, employmentStatus: 'inactive' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعطيل');
    const dialog = await screen.findByRole('dialog');
    // The confirm stage will not release "متابعة" until why and when are recorded.
    fireEvent.change(screen.getByLabelText(/سبب ترك العمل/), { target: { value: 'استقالة' } });
    fireEvent.change(screen.getByLabelText(/آخر يوم عمل/), { target: { value: '2026-08-19' } });
    return dialog;
  };
  const departure = { reason: 'استقالة', lastWorkingDay: '2026-08-19' };

  test('walks confirm, advance decision, and shortfall decision before deactivating', async () => {
    await openDeactivation();

    expect(mocks.listEmployees).toHaveBeenCalledWith(expect.objectContaining({ status: 'all' }));
    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: /تجميع الأقساط/ }));
    fireEvent.click(await screen.findByRole('button', { name: /تسجيل المبلغ كمديونية/ }));

    await waitFor(() => expect(mocks.deactivateEmployee).toHaveBeenCalledWith(
      1, 'sum_all', 'record_debt', previewOf(), departure,
    ));
  });

  test('settles the shortfall in cash when the admin collected it', async () => {
    await openDeactivation();

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: /تجميع الأقساط/ }));
    fireEvent.click(await screen.findByRole('button', { name: /استلام المبلغ نقدًا/ }));

    await waitFor(() => expect(mocks.deactivateEmployee).toHaveBeenCalledWith(
      1, 'sum_all', 'collect_cash', previewOf(), departure,
    ));
  });

  test.each([
    [/تصفية الراتب مقابل المديونية/, 'zero_salary'],
    [/إلغاء المديونية وصرف الراتب/, 'ignore_debt'],
  ] as const)('terminates at the advance decision for %s', async (label, decision) => {
    await openDeactivation();

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: label }));

    // Both settle the balance themselves, so no shortfall decision is ever requested.
    await waitFor(() => expect(mocks.deactivateEmployee).toHaveBeenCalledWith(
      1, decision, undefined, previewOf(), departure,
    ));
  });

  test('hides the zero-salary option when the debt is smaller than the salary', async () => {
    await openDeactivation(previewOf({
      unpaidAdvanceAmount: '500.00', projectedNetSalary: '1500.00', amountOwed: '0.00',
      canZeroSalary: false,
    }));

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));

    expect(await screen.findByRole('button', { name: /تجميع الأقساط/ })).toBeTruthy();
    expect(screen.queryByRole('button', { name: /تصفية الراتب مقابل المديونية/ })).toBeNull();
  });

  test('skips the advance decision when the shortfall has no advances behind it', async () => {
    await openDeactivation(previewOf({
      unpaidInstallmentCount: 0, unpaidAdvanceAmount: '0.00',
      currentNetSalary: '-200.00', projectedNetSalary: '-200.00', amountOwed: '200.00',
      canZeroSalary: false,
    }));

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));

    // Nothing to accelerate, so the admin goes straight to resolving the shortfall.
    expect(screen.queryByRole('button', { name: /تجميع الأقساط/ })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: /تسجيل المبلغ كمديونية/ }));
    await waitFor(() => expect(mocks.deactivateEmployee).toHaveBeenCalledWith(
      1, 'sum_all', 'record_debt', expect.objectContaining({ amountOwed: '200.00' }), departure,
    ));
  });

  test('deactivates directly when nothing is owed either way', async () => {
    await openDeactivation(previewOf({
      unpaidInstallmentCount: 0, unpaidAdvanceAmount: '0.00',
      currentNetSalary: '2000.00', projectedNetSalary: '2000.00', amountOwed: '0.00',
      canZeroSalary: false,
    }));

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));

    await waitFor(() => expect(mocks.deactivateEmployee).toHaveBeenCalledWith(
      1, 'sum_all', undefined, expect.objectContaining({ amountOwed: '0.00' }), departure,
    ));
  });

  test('warns that a checked-in employee is deactivated only after check-out', async () => {
    const dialog = await openDeactivation(previewOf({ hasOpenSession: true }));

    expect(within(dialog).getByText(/مسجّل حضور حاليًا/)).toBeTruthy();
  });

  test('abandons the deactivation without calling the API', async () => {
    await openDeactivation();

    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));
    fireEvent.click(await screen.findByRole('button', { name: /تجميع الأقساط/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'إلغاء التعطيل' }));

    expect(mocks.deactivateEmployee).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('surfaces a failed deactivation instead of silently re-enabling the button', async () => {
    mocks.previewEmployeeDeactivation.mockResolvedValue({
      unpaidInstallmentCount: 0,
      unpaidAdvanceAmount: '0.00',
      currentNetSalary: '1000.00',
      projectedNetSalary: '1000.00',
      amountOwed: '0.00',
      canZeroSalary: false,
      hasOpenSession: false,
    });
    mocks.deactivateEmployee.mockRejectedValue(
      new ApiError(409, { code: 'EMPLOYEE_DEACTIVATION_PREVIEW_CHANGED', message: 'تغيرت بيانات المعاينة. راجع القيم وأكد مرة أخرى' }),
    );
    renderView();

    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تعطيل');
    fireEvent.change(await screen.findByLabelText(/سبب ترك العمل/), { target: { value: 'استقالة' } });
    fireEvent.change(screen.getByLabelText(/آخر يوم عمل/), { target: { value: '2026-08-19' } });
    fireEvent.click(await screen.findByRole('button', { name: 'متابعة' }));

    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      'تغيرت بيانات المعاينة. راجع القيم وأكد مرة أخرى',
    );
  });

  test('surfaces a failed reactivation', async () => {
    mocks.listEmployees.mockResolvedValue(pageOf([{ ...employee, employmentStatus: 'inactive' }]));
    mocks.activateEmployee.mockRejectedValue(
      new ApiError(409, { code: 'EMPLOYEE_ALREADY_ACTIVE', message: 'الموظف نشط بالفعل' }),
    );
    renderView();

    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تفعيل');

    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'الموظف نشط بالفعل');
  });

  test('marks inactive employees in the list', async () => {
    mocks.listEmployees.mockResolvedValue(pageOf([{ ...employee, employmentStatus: 'inactive' }]));
    renderView();

    expect(await screen.findByText('غير نشط')).toBeTruthy();
  });

  test('reactivates an inactive employee without starting the deactivation flow', async () => {
    mocks.listEmployees.mockResolvedValue(pageOf([{ ...employee, employmentStatus: 'inactive' }]));
    mocks.activateEmployee.mockResolvedValue(employee);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'تفعيل');

    await waitFor(() => expect(mocks.activateEmployee).toHaveBeenCalledWith(1));
    expect(mocks.previewEmployeeDeactivation).not.toHaveBeenCalled();
  });

  test('paginates with the next button', async () => {
    mocks.listEmployees.mockResolvedValue(pageOf([employee], { total: 25, totalPages: 2 }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listEmployees.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });

  test('retries loading after a failure', async () => {
    // Only the list read fails once; the search box's own employee read still succeeds.
    let failed = false;
    mocks.listEmployees.mockImplementation(async (params: { pageSize?: number }) => {
      if (params.pageSize !== undefined && !failed) {
        failed = true;
        throw new ApiError(0, { code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم. تحقق من اتصالك بالإنترنت.' });
      }
      return pageOf([employee]);
    });
    renderView();
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    fireEvent.click(retry);
    expect(await screen.findByText('أحمد جمال')).toBeDefined();
  });
});

describe('EmployeesView row details', () => {
  test('shows shift duration and salary in the table', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const row = rowOf('أحمد جمال');
    // The compact shift format the shared table uses, plus the salary with its unit.
    expect(within(row).getByText('8 س')).toBeDefined();
    expect(within(row).getByText(/6500\.00/)).toBeDefined();
  });
});
