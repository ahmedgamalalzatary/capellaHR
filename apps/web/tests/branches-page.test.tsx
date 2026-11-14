import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { BranchesView } from '../src/features/branches';
import { ApiError } from '../src/lib/api/client';

const { listBranchesMock, createBranchMock, updateBranchMock, deleteBranchMock } = vi.hoisted(() => ({
  listBranchesMock: vi.fn(),
  createBranchMock: vi.fn(),
  updateBranchMock: vi.fn(),
  deleteBranchMock: vi.fn(),
}));

vi.mock('../src/features/branches/api/branches-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listBranches: listBranchesMock,
  createBranch: createBranchMock,
  updateBranch: updateBranchMock,
  deleteBranch: deleteBranchMock,
}));

const cairo = {
  id: 1,
  name: 'فرع القاهرة',
  location: 'مدينة نصر',
  latitude: 30.0561,
  longitude: 31.3301,
  gpsAccuracyMeters: 8,
  attendanceRadiusMeters: 50,
  hasEverBeenReferenced: false,
  createdAt: '2026-07-17T10:00:00.000Z',
  updatedAt: '2026-07-17T10:00:00.000Z',
};

const page = (items: unknown[], meta?: Partial<{ page: number; total: number; totalPages: number }>) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderView() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <BranchesView />
    </QueryClientProvider>,
  );
}

/** The desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

/** Rows expose their actions through the "⋯" menu rather than inline buttons. */
const chooseAction = (name: string, action: string) => {
  fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` }));
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  window.history.replaceState({}, '', '/branches');
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('BranchesView', () => {
  test('allows a recent GPS reading and waits 30 seconds when capturing branch location', async () => {
    const getCurrentPosition = vi.fn();
    vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition } });
    listBranchesMock.mockResolvedValue(page([]));
    renderView();

    await waitFor(() => expect(listBranchesMock).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'إضافة فرع' }));
    fireEvent.click(screen.getByRole('button', { name: /التقاط الموقع الحالي/ }));

    expect(getCurrentPosition).toHaveBeenCalledWith(
      expect.any(Function),
      expect.any(Function),
      { enableHighAccuracy: true, maximumAge: 60_000, timeout: 30_000 },
    );
  });

  test('lists branches with name and location', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    renderView();

    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));
    expect(screen.getAllByText('مدينة نصر').length).toBeGreaterThan(0);
    expect(screen.getAllByText('50 م').length).toBeGreaterThan(0);
  });

  test('shows an Arabic empty state when there are no branches', async () => {
    listBranchesMock.mockResolvedValue(page([]));
    renderView();

    expect(await screen.findByText('لا توجد فروع بعد')).toBeDefined();
  });

  test('searching narrows the query without a submit button', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    renderView();
    await waitFor(() => expect(listBranchesMock).toHaveBeenCalled());

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في الفروع' }), {
      target: { value: 'القاهرة' },
    });

    await waitFor(
      () => expect(listBranchesMock.mock.calls.at(-1)?.[0]).toMatchObject({ search: 'القاهرة', page: 1 }),
      { timeout: 2000 },
    );
  });

  test('opens the create form in a dialog instead of inline', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'إضافة فرع' }));
    const dialog = await screen.findByRole('dialog', { name: 'فرع جديد' });
    expect(dialog.className.split(/\s+/)).toContain('max-w-xl');
    expect(within(dialog).getByLabelText(/اسم الفرع/)).toBeDefined();
  });

  test('opens the edit form in a dialog instead of inline', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('فرع القاهرة', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل الفرع/ });
    expect(dialog.className.split(/\s+/)).toContain('max-w-xl');
    expect(within(dialog).getByLabelText(/اسم الفرع/)).toBeDefined();
  });

  test('asks for delete confirmation in a dialog', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    deleteBranchMock.mockResolvedValue(undefined);
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));
    expect(screen.queryByRole('dialog')).toBeNull();
    chooseAction('فرع القاهرة', 'حذف');
    const dialog = await screen.findByRole('dialog', { name: 'حذف الفرع' });
    expect(within(dialog).getByRole('button', { name: 'تأكيد الحذف' })).toBeDefined();
    fireEvent.click(within(dialog).getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(deleteBranchMock.mock.calls[0]?.[0]).toBe(1));
  });

  test('creates a branch from the new-branch form', async () => {
    listBranchesMock.mockResolvedValue(page([]));
    createBranchMock.mockResolvedValue({ ...cairo, id: 2 });
    renderView();
    await waitFor(() => expect(listBranchesMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'إضافة فرع' }));
    const dialog = await screen.findByRole('dialog', { name: 'فرع جديد' });
    fireEvent.change(within(dialog).getByLabelText(/اسم الفرع/), { target: { value: 'فرع الجيزة' } });
    fireEvent.change(within(dialog).getByLabelText(/الموقع/), { target: { value: 'الدقي' } });
    fireEvent.change(within(dialog).getByLabelText(/خط العرض/), { target: { value: '30.03' } });
    fireEvent.change(within(dialog).getByLabelText(/خط الطول/), { target: { value: '31.21' } });
    fireEvent.change(within(dialog).getByLabelText(/دقة التحديد/), { target: { value: '10' } });
    fireEvent.change(within(dialog).getByLabelText(/نطاق الحضور/), { target: { value: '75' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ الفرع' }));

    await waitFor(() => {
      expect(createBranchMock.mock.calls[0]?.[0]).toEqual({
        name: 'فرع الجيزة',
        location: 'الدقي',
        latitude: 30.03,
        longitude: 31.21,
        gpsAccuracyMeters: 10,
        attendanceRadiusMeters: 75,
      });
    });
  });

  test('shows the Arabic duplicate-name error from the API', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    createBranchMock.mockRejectedValue(
      new ApiError(409, { code: 'BRANCH_NAME_EXISTS', message: 'اسم الفرع مستخدم بالفعل' }),
    );
    renderView();
    await waitFor(() => expect(listBranchesMock).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'إضافة فرع' }));
    const dialog = await screen.findByRole('dialog', { name: 'فرع جديد' });
    fireEvent.change(within(dialog).getByLabelText(/اسم الفرع/), { target: { value: 'فرع القاهرة' } });
    fireEvent.change(within(dialog).getByLabelText(/الموقع/), { target: { value: 'مدينة نصر' } });
    fireEvent.change(within(dialog).getByLabelText(/خط العرض/), { target: { value: '30' } });
    fireEvent.change(within(dialog).getByLabelText(/خط الطول/), { target: { value: '31' } });
    fireEvent.change(within(dialog).getByLabelText(/دقة التحديد/), { target: { value: '5' } });
    fireEvent.change(within(dialog).getByLabelText(/نطاق الحضور/), { target: { value: '50' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'حفظ الفرع' }));

    await waitFor(() => {
      expect(within(dialog).getByRole('alert').textContent).toBe('اسم الفرع مستخدم بالفعل');
    });
  });

  test('switching from editing one branch to another shows and targets the new branch', async () => {
    const giza = { ...cairo, id: 2, name: 'فرع الجيزة', location: 'الدقي' };
    listBranchesMock.mockResolvedValue(page([cairo, giza]));
    updateBranchMock.mockResolvedValue(giza);
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع الجيزة').length).toBeGreaterThan(0));

    chooseAction('فرع القاهرة', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: /تعديل الفرع/ });
    expect((within(dialog).getByLabelText(/اسم الفرع/) as HTMLInputElement).value).toBe('فرع القاهرة');

    fireEvent.click(within(dialog).getByRole('button', { name: 'إلغاء' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    chooseAction('فرع الجيزة', 'تعديل');
    const gizaDialog = await screen.findByRole('dialog', { name: /تعديل الفرع/ });
    expect((within(gizaDialog).getByLabelText(/اسم الفرع/) as HTMLInputElement).value).toBe('فرع الجيزة');

    fireEvent.change(within(gizaDialog).getByLabelText(/اسم الفرع/), { target: { value: 'فرع الجيزة الجديد' } });
    fireEvent.click(within(gizaDialog).getByRole('button', { name: 'حفظ الفرع' }));

    await waitFor(() => expect(updateBranchMock).toHaveBeenCalledTimes(1));
    expect(updateBranchMock.mock.calls[0]?.[0]).toBe(2);
    expect(updateBranchMock.mock.calls[0]?.[1]).toMatchObject({ name: 'فرع الجيزة الجديد' });
  });

  test('deletes a branch only after explicit confirmation', async () => {
    listBranchesMock.mockResolvedValue(page([cairo]));
    deleteBranchMock.mockResolvedValue(undefined);
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));

    chooseAction('فرع القاهرة', 'حذف');
    await screen.findByRole('dialog', { name: 'حذف الفرع' });
    expect(deleteBranchMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(deleteBranchMock.mock.calls[0]?.[0]).toBe(1));
  });

  test('keeps a referenced branch undeletable', async () => {
    listBranchesMock.mockResolvedValue(page([{ ...cairo, hasEverBeenReferenced: true }]));
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));

    fireEvent.click(within(rowOf('فرع القاهرة')).getByRole('button', { name: 'إجراءات فرع القاهرة' }));
    const blocked = screen.getByRole('menuitem', { name: /لا يمكن حذف فرع مستخدم/ });
    expect(blocked).toHaveProperty('disabled', true);
  });

  test('requests the next page from the pagination controls', async () => {
    listBranchesMock.mockResolvedValue(page([cairo], { total: 45, totalPages: 3 }));
    renderView();
    await waitFor(() => expect(screen.getAllByText('فرع القاهرة').length).toBeGreaterThan(0));

    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));

    await waitFor(() => {
      const params = listBranchesMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2, pageSize: 20 });
    });
  });
});
