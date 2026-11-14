import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({
  listDevices: vi.fn(),
  createPairing: vi.fn(),
  cancelPairing: vi.fn(),
  revokeDevice: vi.fn(),
  getDeviceHistory: vi.fn(),
  listEmployees: vi.fn(),
  listBranches: vi.fn(),
}));

vi.mock('../src/features/devices/api/devices-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listDevices: mocks.listDevices,
  createPairing: mocks.createPairing,
  cancelPairing: mocks.cancelPairing,
  revokeDevice: mocks.revokeDevice,
  getDeviceHistory: mocks.getDeviceHistory,
}));

vi.mock('../src/features/employees/api/employees-api', () => ({
  listEmployees: mocks.listEmployees,
}));

vi.mock('../src/features/branches/api/branches-api', () => ({
  listBranches: mocks.listBranches,
}));

import { DevicesView } from '../src/features/devices/components/devices-view';

const activeDevice = {
  id: 1,
  assignmentType: 'employee' as const,
  assignmentId: 7,
  status: 'active' as const,
  browser: 'Chrome 126',
  platform: 'Android',
  pairedAt: '2026-07-01T08:00:00.000Z',
  lastUsedAt: null,
  revokedAt: null,
};

const revokedDevice = {
  ...activeDevice,
  id: 2,
  assignmentType: 'branch' as const,
  assignmentId: 3,
  status: 'revoked' as const,
  revokedAt: '2026-07-10T08:00:00.000Z',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderView() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <DevicesView />
    </QueryClientProvider>,
  );
}

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات جهاز ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

const openFilter = (label: string) => {
  const existing = screen.queryByRole('dialog', { name: 'تصفية' });
  if (!existing) fireEvent.click(screen.getByRole('button', { name: /^تصفية/ }));
  const dialog = existing ?? screen.getByRole('dialog', { name: 'تصفية' });
  fireEvent.click(within(dialog).getByRole('button', { name: new RegExp(label) }));
  return dialog;
};

const pickFilter = (label: string, option: string) => {
  const dialog = openFilter(label);
  fireEvent.click(within(dialog).getByRole('menuitemradio', { name: option }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/devices');
  mocks.listDevices.mockResolvedValue(pageOf([activeDevice, revokedDevice]));
  mocks.listEmployees.mockResolvedValue(pageOf([{ id: 7, fullName: 'أحمد جمال', employeeCode: 1 }]));
  mocks.listBranches.mockResolvedValue(pageOf([{ id: 3, name: 'فرع القاهرة' }]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('DevicesView', () => {
  test('loads inactive employees for existing device assignments', async () => {
    renderView();
    await waitFor(() => {
      expect(mocks.listEmployees).toHaveBeenCalledWith(
        expect.objectContaining({ page: 1, status: 'all' }),
      );
    });
  });

  test('lists devices with resolved assignment names and status badges', async () => {
    renderView();
    const employeeRow = (await screen.findAllByText('أحمد جمال'))[0]!.closest('tr')!;
    const branchRow = (await screen.findAllByText('فرع القاهرة'))[0]!.closest('tr')!;
    expect(within(employeeRow).getByText('نشط')).toBeDefined();
    expect(within(branchRow).getByText('ملغي')).toBeDefined();
    expect(within(employeeRow).getByText(/Chrome 126/)).toBeDefined();
  });

  test('shows an Arabic empty state when there are no devices', async () => {
    mocks.listDevices.mockResolvedValue(pageOf([]));
    renderView();
    expect(await screen.findByText('لا توجد أجهزة مسجلة بعد')).toBeDefined();
  });

  test('filters by status and assignment type', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');

    pickFilter('الحالة', 'نشط');
    await waitFor(() => expect(mocks.listDevices).toHaveBeenLastCalledWith(
      expect.objectContaining({ status: 'active', page: 1 }),
    ));

    pickFilter('النوع', 'هاتف فرع');
    await waitFor(() => expect(mocks.listDevices).toHaveBeenLastCalledWith(
      expect.objectContaining({ assignmentType: 'branch', status: 'active', page: 1 }),
    ));
  });

  test('filters by search text', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في الأجهزة' }), {
      target: { value: 'أحمد' },
    });
    await waitFor(() => expect(mocks.listDevices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'أحمد', page: 1 }),
    ), { timeout: 2000 });
  });

  test('clears search text', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    const searchInput = screen.getByRole('searchbox', { name: 'بحث في الأجهزة' });
    fireEvent.change(searchInput, { target: { value: 'أحمد' } });
    await waitFor(() => expect(mocks.listDevices).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'أحمد' }),
    ), { timeout: 2000 });

    fireEvent.click(screen.getByRole('button', { name: 'مسح البحث' }));
    await waitFor(() => {
      const params = mocks.listDevices.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).not.toHaveProperty('search');
    });
  });

  test('opens the pairing form in a dialog instead of inline', async () => {
    renderView();
    await screen.findAllByText('أحمد جمال');
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'ربط جهاز جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط جهاز جديد' });
    expect(dialog.className.split(/\s+/)).toContain('max-w-xl');
    expect(within(dialog).getByLabelText(/نوع التعيين/)).toBeDefined();
  });

  test('creates an employee pairing and shows the single-use link and QR code', async () => {
    mocks.createPairing.mockResolvedValue({ id: 11, pairingToken: 'tok-abc123' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'ربط جهاز جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط جهاز جديد' });

    fireEvent.change(within(dialog).getByLabelText(/نوع التعيين/), { target: { value: 'employee' } });
    fireEvent.change(within(dialog).getByLabelText(/^التعيين/), { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إنشاء طلب الربط' }));

    await waitFor(() => expect(mocks.createPairing).toHaveBeenCalledTimes(1));
    expect(mocks.createPairing.mock.calls[0]?.[0]).toEqual({
      assignmentType: 'employee',
      assignmentId: 7,
    });

    const link = (await within(dialog).findByLabelText('رابط الربط')) as HTMLInputElement;
    expect(link.value).toContain('/pair/tok-abc123');
    await waitFor(() => expect(within(dialog).getByTestId('pairing-qr').innerHTML).toContain('svg'));
  });

  test('disables closing the pairing form while creation is pending', async () => {
    mocks.createPairing.mockReturnValue(new Promise(() => {}));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'ربط جهاز جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط جهاز جديد' });
    fireEvent.change(within(dialog).getByLabelText(/^التعيين/), { target: { value: '7' } });

    const cancel = within(dialog).getByRole('button', { name: 'إلغاء' }) as HTMLButtonElement;
    expect(cancel.disabled).toBe(false);
    fireEvent.click(within(dialog).getByRole('button', { name: 'إنشاء طلب الربط' }));
    await waitFor(() => expect(cancel.disabled).toBe(true));
  });

  test('cancels a pending pairing request', async () => {
    mocks.createPairing.mockResolvedValue({ id: 11, pairingToken: 'tok-abc123' });
    mocks.cancelPairing.mockResolvedValue(undefined);
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'ربط جهاز جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط جهاز جديد' });
    fireEvent.change(within(dialog).getByLabelText(/نوع التعيين/), { target: { value: 'employee' } });
    fireEvent.change(within(dialog).getByLabelText(/^التعيين/), { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إنشاء طلب الربط' }));
    await within(dialog).findByLabelText('رابط الربط');

    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء طلب الربط' }));
    await waitFor(() => expect(mocks.cancelPairing).toHaveBeenCalledTimes(1));
    expect(mocks.cancelPairing.mock.calls[0]?.[0]).toBe(11);
  });

  test('ignores generic close requests after a pairing request is created', async () => {
    mocks.createPairing.mockResolvedValue({ id: 11, pairingToken: 'tok-abc123' });
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'ربط جهاز جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'ربط جهاز جديد' });
    fireEvent.change(within(dialog).getByLabelText(/^التعيين/), { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'إنشاء طلب الربط' }));
    await within(dialog).findByLabelText('رابط الربط');

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'ربط جهاز جديد' })).toBeDefined();
  });

  test('revokes an active device only after confirmation', async () => {
    mocks.revokeDevice.mockResolvedValue(undefined);
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'إلغاء التسجيل');
    const dialog = await screen.findByRole('dialog', { name: 'إلغاء تسجيل الجهاز' });
    expect(mocks.revokeDevice).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الإلغاء' }));
    await waitFor(() => expect(mocks.revokeDevice).toHaveBeenCalledTimes(1));
    expect(mocks.revokeDevice.mock.calls[0]?.[0]).toBe(1);
  });

  test('offers no revoke action for an already revoked device', async () => {
    renderView();
    await screen.findAllByText('فرع القاهرة');
    fireEvent.click(within(rowOf('فرع القاهرة')).getByRole('button', { name: 'إجراءات جهاز فرع القاهرة' }));
    expect(screen.queryByRole('menuitem', { name: 'إلغاء التسجيل' })).toBeNull();
    expect(screen.getByRole('menuitem', { name: 'سجل الجهاز' })).toBeDefined();
  });

  test('surfaces the Arabic error when revocation fails', async () => {
    mocks.revokeDevice.mockRejectedValue(
      new ApiError(404, { code: 'DEVICE_NOT_FOUND', message: 'الجهاز غير موجود' }),
    );
    renderView();
    await screen.findAllByText('أحمد جمال');
    chooseAction('أحمد جمال', 'إلغاء التسجيل');
    const dialog = await screen.findByRole('dialog', { name: 'إلغاء تسجيل الجهاز' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الإلغاء' }));
    expect(await within(dialog).findByRole('alert')).toHaveProperty('textContent', 'الجهاز غير موجود');
  });

  test('shows the device history with Arabic event labels', async () => {
    mocks.getDeviceHistory.mockResolvedValue([
      { event: 'paired', createdAt: '2026-07-01T08:00:00.000Z' },
      { event: 'revoked', createdAt: '2026-07-10T08:00:00.000Z' },
    ]);
    renderView();
    await screen.findAllByText('أحمد جمال');
    // The row toggles its own history.
    fireEvent.click(rowOf('أحمد جمال'));
    await waitFor(() => expect(mocks.getDeviceHistory).toHaveBeenCalledTimes(1));
    expect(mocks.getDeviceHistory.mock.calls[0]?.[0]).toBe(1);
    expect((await screen.findAllByText('تم الربط')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('تم الإلغاء').length).toBeGreaterThan(0);
  });

  test('paginates with the next button', async () => {
    mocks.listDevices.mockResolvedValue(pageOf([activeDevice], { total: 30, totalPages: 2 }));
    renderView();
    await screen.findAllByText('أحمد جمال');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listDevices.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });
});
