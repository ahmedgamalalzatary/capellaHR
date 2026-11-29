import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

import { ApiError } from '../src/lib/api/client';

const mocks = vi.hoisted(() => ({ listAuditEvents: vi.fn() }));

vi.mock('../src/features/audit/api/audit-api', () => ({
  listAuditEvents: mocks.listAuditEvents,
}));

import AuditPage from '../src/app/(admin)/audit/page';

const event = {
  id: 1,
  actorType: 'admin' as const,
  actorIdentifier: 'admin',
  module: 'employees',
  action: 'pin_reset',
  entityType: 'employee',
  entityId: '17',
  beforeState: { fullName: 'أحمد', pinHash: '[REDACTED]' },
  afterState: { fullName: 'أحمد علي', pinHash: '[REDACTED]' },
  relatedIds: { branchId: '3' },
  requestId: 'request-17',
  ipAddress: '127.0.0.1',
  userAgent: 'Chrome Android',
  createdAt: '2026-07-20T10:00:00.000Z',
};

const pageOf = (items: unknown[], meta: Partial<Record<string, number>> = {}) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuditPage />
    </QueryClientProvider>,
  );
}

/** Opens the "تصفية" dialog (unless it is already open) and expands one filter row. */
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
  window.history.replaceState({}, '', '/audit');
  mocks.listAuditEvents.mockResolvedValue(pageOf([event]));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('AuditPage', () => {
  test('renders read-only audit metadata and expandable redacted changes', async () => {
    renderPage();
    const row = (await screen.findByText('إعادة تعيين الرقم السري')).closest('tr')!;
    expect(within(row).getByText('الموظفون')).toBeDefined();
    expect(within(row).getByText('المشرف')).toBeDefined();
    expect(row.textContent).toContain('employee');
    expect(row.textContent).toContain('#17');
    expect(within(row).getByText('request-17')).toBeDefined();

    // The row itself is the expand control; details appear beneath it.
    fireEvent.click(row);
    expect((await screen.findAllByText(/أحمد علي/)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/\[REDACTED\]/).length).toBeGreaterThan(0);
    // The log is read-only: no row exposes edit or delete actions.
    expect(screen.queryByRole('menuitem', { name: /حذف|تعديل/ })).toBeNull();
  });

  test('combines search and filters and resets them to defaults', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');

    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في سجل المراجعة' }), {
      target: { value: 'أحمد' },
    });
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'أحمد', page: 1 }),
    ));

    pickFilter('المنفذ', 'المشرف');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ search: 'أحمد', actorType: 'admin', page: 1 }),
    ));

    pickFilter('الوحدة', 'الموظفون');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ actorType: 'admin', module: 'employees', page: 1 }),
    ));

    // Picking a value leaves the filter dialog open, so reset from there.
    fireEvent.click(within(screen.getByRole('dialog', { name: 'تصفية' })).getByRole('button', { name: /إعادة الضبط/ }));

    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1 }),
    ));
  });

  test('sorts by a column header and returns to newest first on the third click', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    const header = () => screen.getByRole('button', { name: 'التاريخ والوقت' });

    fireEvent.click(header());
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'date', orderDir: 'desc', page: 1 }),
    ));
    expect(header().closest('th')!.getAttribute('aria-sort')).toBe('descending');
    fireEvent.click(header());
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'date', orderDir: 'asc' }),
    ));
    fireEvent.click(header());
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.not.objectContaining({ orderBy: expect.anything() }),
    ));

    fireEvent.click(screen.getByRole('button', { name: 'المنفذ' }));
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ orderBy: 'actor', orderDir: 'asc' }),
    ));
    for (const name of ['الوحدة', 'الحدث', 'الكيان', 'معرّف الطلب']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }
  });

  test('labels attendance modules and time corrections readably', async () => {
    mocks.listAuditEvents.mockResolvedValue(pageOf([{
      ...event,
      module: 'attendance',
      action: 'correct_session_times',
      entityType: 'attendance_session',
    }]));
    renderPage();
    const row = (await screen.findByText('تصحيح أوقات الحضور')).closest('tr')!;
    expect(within(row).getByText('الحضور')).toBeDefined();

    pickFilter('الوحدة', 'الحضور');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ module: 'attendance', page: 1 }),
    ));
  });

  test('shows empty and retryable error states', async () => {
    mocks.listAuditEvents
      .mockRejectedValueOnce(new ApiError(0, { code: 'NETWORK_ERROR', message: 'تعذر الاتصال بالخادم' }))
      .mockResolvedValueOnce(pageOf([]));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'إعادة المحاولة' }));
    expect(await screen.findByText('لا توجد أحداث بعد')).toBeDefined();
  });

  test('paginates without overriding the API page size', async () => {
    mocks.listAuditEvents.mockResolvedValue(pageOf([event], { total: 30, totalPages: 2 }));
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    await waitFor(() => {
      const params = mocks.listAuditEvents.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(params).toMatchObject({ page: 2 });
      expect(params).toHaveProperty('pageSize');
    });
  });

  test('filters by actor type', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    pickFilter('المنفذ', 'النظام');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ actorType: 'system', page: 1 }),
    ));
  });

  test('filters by module', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    pickFilter('الوحدة', 'الأجهزة');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ module: 'devices', page: 1 }),
    ));
  });

  test('filters by action', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    pickFilter('الإجراء', 'إنشاء');
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: 'create', page: 1 }),
    ));
  });

  test('filters by a date range', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    const dialog = openFilter('التاريخ');
    fireEvent.click(within(dialog).getByRole('menuitemradio', { name: 'فترة محددة' }));
    fireEvent.change(within(dialog).getByLabelText('من'), { target: { value: '2026-07-01' } });
    fireEvent.change(within(dialog).getByLabelText('إلى'), { target: { value: '2026-07-20' } });
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ dateFrom: '2026-07-01', dateTo: '2026-07-20', page: 1 }),
    ));
  });

  test('shows a filtered empty state that clears the search', async () => {
    renderPage();
    await screen.findByText('إعادة تعيين الرقم السري');
    mocks.listAuditEvents.mockResolvedValue(pageOf([]));
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في سجل المراجعة' }), {
      target: { value: 'لا يوجد' },
    });
    expect(await screen.findByText('لا توجد أحداث مطابقة')).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: 'مسح التصفية' }));
    await waitFor(() => expect(mocks.listAuditEvents).toHaveBeenLastCalledWith(
      expect.objectContaining({ page: 1 }),
    ));
  });
});
