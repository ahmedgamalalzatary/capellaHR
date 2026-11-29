import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import AttendancePage from '../src/app/(admin)/attendance/page';
import { cairoLocalDateTimeToIso, isoToCairoDateTimeLocal } from '../src/features/attendance/lib/cairo-time';

const session = {
  id: 11,
  employeeId: 7,
  employeeCode: 42,
  employeeName: 'أحمد سالم',
  branchId: 3,
  branchName: 'فرع القاهرة',
  attendanceDate: '2026-07-20',
  requiredMinutes: 480,
  checkInAt: '2026-07-20T06:00:00.000Z',
  checkOutAt: '2026-07-20T14:30:00.000Z',
  workedMinutes: 510,
  overtimeMinutes: 30,
  shortageMinutes: 0,
  automaticTimeoutAt: '2026-07-20T22:00:00.000Z',
  automaticTimeoutCorrectedAt: null,
  flagged: true,
  createdAt: '2026-07-20T06:00:00.000Z',
  updatedAt: '2026-07-20T14:30:00.000Z',
};

const attempt = {
  id: 21,
  eventType: 'check_in',
  claimedEmployeeCode: 42,
  employeeId: 7,
  source: 'personal_device',
  deviceId: 4,
  occurredAt: '2026-07-20T05:55:00.000Z',
  latitude: 30.0444,
  longitude: 31.2357,
  gpsAccuracyMeters: 8,
  distanceMeters: 225,
  branchLatitude: 30.05,
  branchLongitude: 31.24,
  branchRadiusMeters: 100,
  failureReason: 'OUT_OF_RANGE',
  suspicious: true,
  approvedAt: null,
  approvedSessionId: null,
  dismissedAt: null,
  createdAt: '2026-07-20T05:55:00.000Z',
};
const dismissibleAttempt = {
  ...attempt,
  id: 22,
  claimedEmployeeCode: 43,
  failureReason: 'DEVICE_INVALID',
};
const unknownAttempt = {
  ...attempt,
  id: 23,
  claimedEmployeeCode: 999,
  employeeId: null,
  deviceId: null,
  failureReason: 'EMPLOYEE_NOT_FOUND',
};

const absence = {
  id: 31,
  employeeId: 8,
  employeeCode: 43,
  employeeName: 'منى علي',
  branchId: 3,
  branchName: 'فرع القاهرة',
  attendanceDate: '2026-07-19',
  status: 'absence',
  absenceRequiredMinutes: 480,
  requiredMinutes: 480,
  withoutPermissionAt: null as string | null,
  dayOffConvertedAt: null,
  createdAt: '2026-07-20T00:00:00.000Z',
  updatedAt: '2026-07-20T00:00:00.000Z',
};

const page = (items: unknown[], meta: Partial<Record<'page' | 'pageSize' | 'total' | 'totalPages', number>> = {}) => ({
  data: items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...meta },
});

const response = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
}));

function installFetch() {
  type DeniedFixture = Omit<typeof attempt, 'employeeId' | 'deviceId' | 'approvedAt' | 'approvedSessionId' | 'dismissedAt'> & {
    employeeId: number | null;
    deviceId: number | null;
    approvedAt: string | null;
    approvedSessionId: number | null;
    dismissedAt: string | null;
  };
  let deniedAttempts: DeniedFixture[] = [attempt, dismissibleAttempt, unknownAttempt];
  let dailyRecord = { ...absence };
  vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/attendance/sessions') && init?.method === 'PATCH') {
      return response({ data: { ...session, automaticTimeoutCorrectedAt: '2026-07-21T08:00:00.000Z' } });
    }
    if (url.includes('/attendance/sessions')) {
      if (url.includes('state=absent')) {
        return response(page([{
          ...session,
          id: 0,
          employeeId: 8,
          employeeCode: 43,
          employeeName: 'منى علي',
          checkInAt: null,
          checkOutAt: null,
          workedMinutes: null,
          overtimeMinutes: null,
          shortageMinutes: null,
          automaticTimeoutAt: null,
          flagged: false,
        }]));
      }
      return response(page([session]));
    }
    if (url.includes('/attendance/denied-attempts') && init?.method === 'POST') {
      const id = url.includes('/22/') ? 22 : 21;
      if (url.endsWith('/approve')) {
        deniedAttempts = deniedAttempts.map((item) => item.id === id
          ? { ...item, approvedAt: '2026-07-21T08:00:00.000Z', approvedSessionId: 11 }
          : item);
        return response({ data: session });
      }
      deniedAttempts = deniedAttempts.map((item) => item.id === id
        ? { ...item, dismissedAt: '2026-07-21T08:00:00.000Z' }
        : item);
      return response({ data: deniedAttempts.find((item) => item.id === id) });
    }
    if (url.includes('/attendance/denied-attempts')) {
      return response(page(url.includes('approvalState=pending')
        ? deniedAttempts.filter((item) => !item.approvedAt && !item.dismissedAt)
        : deniedAttempts));
    }
    if (url.includes('/attendance/manual/')) return response({ data: session });
    if (url.includes('/weekly-day-offs') && init?.method === 'POST') {
      dailyRecord = {
        ...dailyRecord,
        withoutPermissionAt: url.endsWith('/mark-without-permission')
          ? '2026-07-21T08:00:00.000Z'
          : null,
      };
      return response({ data: dailyRecord });
    }
    if (url.includes('/weekly-day-offs')) return response(page([dailyRecord]));
    if (url.includes('/employees')) return response(page([{
      id: 7, employeeCode: 42, fullName: 'أحمد سالم', branchId: 3,
    }, {
      id: 8, employeeCode: 43, fullName: 'منى علي', branchId: 3,
    }]));
    if (url.includes('/branches')) return response(page([{ id: 3, name: 'فرع القاهرة' }]));
    return response({ data: null });
  }));
}

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    queryClient,
    ...render(
    <QueryClientProvider client={queryClient}>
      <AttendancePage />
    </QueryClientProvider>,
    ),
  };
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn());
  // The page keeps its tab, search and filters in the address (D5).
  window.history.replaceState({}, '', '/attendance');
  sessionStorage.setItem('capella:protected-area:attendance-manual', 'unlocked');
  sessionStorage.setItem('capella:protected-area:attendance-absence', 'unlocked');
  installFetch();
});

/** Desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

/** The approve/dismiss pair sits in the review cell, not in a row menu. */
const chooseAction = (row: HTMLElement, name: string) => {
  fireEvent.click(within(row).getByRole('button', { name }));
};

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

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('AttendancePage', () => {
  it('records both times of a historical attendance session together', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل يدوي' }));
    await screen.findByRole('option', { name: '42 — أحمد سالم' });
    fireEvent.change(screen.getByLabelText('الموظف'), { target: { value: '7' } });
    fireEvent.click(screen.getByRole('checkbox', { name: 'تسجيل جلسة سابقة مكتملة' }));
    fireEvent.change(screen.getByLabelText('وقت الحدث بتوقيت القاهرة'), { target: { value: '2026-07-19T09:00' } });
    fireEvent.change(screen.getByLabelText('وقت الانصراف بتوقيت القاهرة'), { target: { value: '2026-07-19T17:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ الجلسة السابقة' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(expect.stringContaining('/attendance/manual/session'), expect.objectContaining({ method: 'POST', body: JSON.stringify({ employeeId: 7, checkInAt: '2026-07-19T09:00:00.000+03:00', checkOutAt: '2026-07-19T17:00:00.000+03:00' }) })));
  });
  it('requires separate access before opening each protected attendance tab', async () => {
    sessionStorage.clear();
    renderPage();

    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل يدوي' }));
    expect(await screen.findByRole('dialog', { name: 'فتح تسجيل يدوي' })).toBeDefined();
    expect(screen.getByRole('tab', { name: 'سجل الحضور' }).getAttribute('aria-selected')).toBe('true');

    vi.mocked(fetch).mockImplementation((input) => (
      String(input) === '/protected-area-access'
        ? response({ unlocked: true })
        : response({ data: null })
    ));
    fireEvent.change(screen.getByLabelText('كلمة مرور الوصول'), {
      target: { value: 'Cap2255' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'فتح القسم' }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'تسجيل يدوي' }).getAttribute('aria-selected')).toBe('true');
    });
    expect(sessionStorage.getItem('capella:protected-area:attendance-manual')).toBe('unlocked');
    expect(sessionStorage.getItem('capella:protected-area:attendance-absence')).toBeNull();
  });

  it('renders an accessible attendance operations ledger with real session data', async () => {
    renderPage();

    expect(await screen.findByRole('heading', { name: 'الحضور والغياب', level: 1 })).toBeDefined();
    const sessionsTab = screen.getByRole('tab', { name: 'سجل الحضور' });
    expect(sessionsTab.getAttribute('aria-selected')).toBe('true');
    expect(sessionsTab.getAttribute('aria-controls')).toBe('attendance-panel-sessions');
    expect(screen.getByRole('tabpanel').getAttribute('aria-labelledby')).toBe('attendance-tab-sessions');
    const row = (await screen.findAllByText('أحمد سالم'))[0]!.closest('tr')!;
    expect(within(row).getByText('42')).toBeDefined();
    expect(within(row).getByText('فرع القاهرة')).toBeDefined();
    expect(within(row).getByText('8:30')).toBeDefined();
    expect(within(row).getByText('خروج تلقائي')).toBeDefined();
  });

  it('supports combined session filters and an explicit reset', async () => {
    renderPage();
    await screen.findAllByText('أحمد سالم');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في سجلات الحضور' }), {
      target: { value: 'أحمد' },
    });
    pickFilter('الحالة', 'مغلقة');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenLastCalledWith(
      expect.stringMatching(/attendance\/sessions\?.*search=.*&.*state=closed|attendance\/sessions\?.*state=closed&.*search=/),
      expect.anything(),
    ));
    pickFilter('الحالة', 'لم يحضر');
    // The badge and the quick view both read "لم يحضر", so assert on the row.
    expect((await screen.findAllByText('لم يحضر')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('منى علي').length).toBeGreaterThan(0);
    expect(screen.queryByText('لم يسجل الانصراف')).toBeNull();

    // "إعادة الضبط" is inside the filter dialog that is already open.
    fireEvent.click(within(screen.getByRole('dialog', { name: 'تصفية' })).getByRole('button', { name: /إعادة الضبط/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenLastCalledWith(
      expect.not.stringContaining('state='),
      expect.anything(),
    ));
  });

  it('sorts each list by its column headers and starts a new tab unsorted', async () => {
    renderPage();
    await screen.findAllByText('أحمد سالم');
    const lastUrl = () => String(vi.mocked(fetch).mock.calls.at(-1)?.[0]);

    fireEvent.click(screen.getByRole('button', { name: 'المدة' }));
    await waitFor(() => expect(lastUrl()).toMatch(/attendance\/sessions\?.*orderBy=worked&orderDir=desc/));
    expect(screen.getByRole('button', { name: 'المدة' }).closest('th')!.getAttribute('aria-sort')).toBe('descending');
    for (const name of ['الموظف', 'الفرع', 'تاريخ العمل', 'الدخول / الخروج']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }

    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    await waitFor(() => expect(lastUrl()).toMatch(/attendance\/denied-attempts\?/));
    expect(lastUrl()).not.toContain('orderBy=');
    fireEvent.click(await screen.findByRole('button', { name: 'كود الموظف' }));
    await waitFor(() => expect(lastUrl()).toMatch(/denied-attempts\?.*orderBy=code&orderDir=asc/));
    for (const name of ['الحدث والمصدر', 'الوقت', 'سبب الرفض', 'الموقع']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }

    fireEvent.click(screen.getByRole('tab', { name: 'الغياب وأيام الراحة' }));
    await screen.findAllByText('منى علي');
    fireEvent.click(screen.getByRole('button', { name: 'التاريخ' }));
    await waitFor(() => expect(lastUrl()).toMatch(/weekly-day-offs\?.*orderBy=date&orderDir=desc/));
    for (const name of ['الموظف', 'الفرع', 'الحالة', 'الدقائق المطلوبة']) {
      expect(screen.getByRole('button', { name })).toBeDefined();
    }
  });

  it('explains when an edited attendance time is not a real Cairo wall time', async () => {
    renderPage();
    await screen.findAllByText('أحمد سالم');
    fireEvent.click(within(rowOf('أحمد سالم')).getByRole('button', { name: 'إجراءات حضور أحمد سالم' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل الأوقات' }));
    fireEvent.change(screen.getByLabelText('وقت الحضور المصحح'), {
      target: { value: '2026-04-24T00:30' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيح' }));

    expect((await screen.findByRole('alert')).textContent).toContain('أدخل وقتًا صالحًا بتوقيت القاهرة.');
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false);
  });

  it('records separate manual check-in and check-out actions using Cairo wall time', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل يدوي' }));
    await screen.findByRole('option', { name: '42 — أحمد سالم' });
    fireEvent.change(screen.getByLabelText('الموظف'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('وقت الحدث بتوقيت القاهرة'), {
      target: { value: '2026-07-20T09:15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل حضور يدوي' }));

    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/manual/check-in'),
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('2026-07-20T09:15:00.000+03:00'),
      }),
    ));

    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل انصراف' }));
    fireEvent.click(screen.getByRole('button', { name: 'تسجيل انصراف يدوي' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/manual/check-out'),
      expect.objectContaining({ method: 'POST' }),
    ));
  });

  it('reviews denied attempts through approve and dismiss actions', async () => {
    const { queryClient } = renderPage();
    queryClient.setQueryData(['payroll', 'preview'], { stale: true });
    queryClient.setQueryData(['reports', 'view'], { stale: true });
    queryClient.setQueryData(['weekly-day-off', 'list'], { stale: true });
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    const deniedRow = (await screen.findByText('خارج نطاق الفرع')).closest('tr')!;
    expect(within(deniedRow).getByText('مشتبه بها')).toBeDefined();
    chooseAction(deniedRow, 'اعتماد');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/denied-attempts/21/approve'),
      expect.objectContaining({ method: 'POST' }),
    ));
    const dismissRow = (await screen.findByText('الجهاز غير مسجل أو ملغى')).closest('tr')!;
    fireEvent.click(within(dismissRow).getByRole('button', { name: 'رفض نهائي' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/denied-attempts/22/dismiss'),
      expect.objectContaining({ method: 'POST' }),
    ));
    expect(queryClient.getQueryState(['payroll', 'preview'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['reports', 'view'])?.isInvalidated).toBe(true);
    expect(queryClient.getQueryState(['weekly-day-off', 'list'])?.isInvalidated).toBe(true);
  });

  it.each([
    ['FACE_SPOOF_DETECTED', 'تم اكتشاف محاولة تزييف في فحص الوجه'],
    ['EMPLOYEE_INACTIVE', 'تم إيقاف الموظف'],
    ['EMPLOYMENT_INACTIVE', 'الموظف غير معيّن في تاريخ المحاولة'],
    ['LOCATION_UNRELIABLE', 'دقة الموقع غير كافية للتحقق من الحضور'],
  ])('explains the %s denial on the attendance review screen', async (failureReason, label) => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => String(input).includes('/attendance/denied-attempts') && !init?.method
      ? response(page([{ ...attempt, failureReason }]))
      : normalFetch(input, init));
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    const row = (await screen.findByText(label)).closest('tr')!;
    expect(within(row).getByRole('button', { name: 'رفض نهائي' })).toBeDefined();
  });

  it('offers only dismissal when a denied attempt has no known employee', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    const row = (await screen.findAllByText('999'))[0]!.closest('tr')!;
    expect(within(row).getByText('الموظف غير موجود')).toBeDefined();
    expect(within(row).queryByRole('button', { name: 'اعتماد' })).toBeNull();
    expect(within(row).getByText('تعذر تحديد الموظف؛ الرفض النهائي فقط.')).toBeDefined();
    expect(within(row).getByRole('button', { name: 'رفض نهائي' })).toBeDefined();
  });

  it('filters flagged attempts separately from ordinary denials', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    await screen.findByText('خارج نطاق الفرع');
    pickFilter('نوع المحاولة', 'مشتبه بها');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('suspicious=true'),
      expect.anything(),
    ));
  });

  it('returns to page one after reviewing the final pending row on a later page', async () => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    let reviewed = false;
    vi.mocked(fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes('/attendance/denied-attempts') && init?.method === 'POST') {
        reviewed = true;
        return response({ data: session });
      }
      if (url.includes('/attendance/denied-attempts')) {
        if (url.includes('page=2')) return response(page(reviewed ? [] : [attempt], {
          page: 2, total: reviewed ? 20 : 21, totalPages: reviewed ? 1 : 2,
        }));
        return response(page([dismissibleAttempt], { total: reviewed ? 20 : 21, totalPages: reviewed ? 1 : 2 }));
      }
      return normalFetch(input, init);
    });
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    await screen.findByText('الجهاز غير مسجل أو ملغى');
    fireEvent.click(screen.getByRole('button', { name: 'التالي' }));
    const pendingRow = (await screen.findByText('خارج نطاق الفرع')).closest('tr')!;
    chooseAction(pendingRow, 'اعتماد');
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([input]) => (
      reviewed && String(input).includes('/attendance/denied-attempts') && String(input).includes('page=1')
    ))).toBe(true));
    expect(await screen.findByText('الجهاز غير مسجل أو ملغى')).toBeDefined();
  });

  it('supports roving keyboard navigation for the main and manual tabs', async () => {
    renderPage();
    const sessions = screen.getByRole('tab', { name: 'سجل الحضور' });
    const denied = screen.getByRole('tab', { name: 'المحاولات المرفوضة' });
    expect(sessions.getAttribute('tabindex')).toBe('0');
    expect(denied.getAttribute('tabindex')).toBe('-1');
    sessions.focus();
    fireEvent.keyDown(sessions, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(denied);
    expect(denied.getAttribute('aria-selected')).toBe('true');

    fireEvent.click(screen.getByRole('tab', { name: 'تسجيل يدوي' }));
    const checkIn = screen.getByRole('tab', { name: 'تسجيل حضور' });
    const checkOut = screen.getByRole('tab', { name: 'تسجيل انصراف' });
    checkIn.focus();
    fireEvent.keyDown(checkIn, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(checkOut);
    expect(screen.getByRole('tabpanel', { name: 'تسجيل انصراف' })).toBeDefined();
  });

  it('shows automatic absences and edits both times of a closed session with its saved version', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'الغياب وأيام الراحة' }));
    expect((await screen.findAllByText('منى علي')).length).toBeGreaterThan(0);
    expect(screen.getAllByText('غياب').length).toBeGreaterThan(0);

    fireEvent.click(screen.getByRole('tab', { name: 'سجل الحضور' }));
    const row = (await screen.findAllByText('أحمد سالم'))[0]!.closest('tr')!;
    expect(within(row).getByRole('button', { name: 'إجراءات حضور أحمد سالم' })).toBeDefined();
    fireEvent.click(within(row).getByRole('button', { name: 'إجراءات حضور أحمد سالم' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل الأوقات' }));
    // The editor opens prefilled with the stored times in Cairo wall time.
    expect((screen.getByLabelText('وقت الحضور المصحح') as HTMLInputElement).value).toBe('2026-07-20T09:00');
    expect((screen.getByLabelText('وقت الانصراف المصحح') as HTMLInputElement).value).toBe('2026-07-20T17:30');
    fireEvent.change(screen.getByLabelText('وقت الحضور المصحح'), {
      target: { value: '2026-07-20T10:00' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيح' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/sessions/11/times'),
      expect.objectContaining({ method: 'PATCH' }),
    ));
    const patch = vi.mocked(fetch).mock.calls.find(([input]) => String(input).includes('/attendance/sessions/11/times'));
    // The unedited check-out keeps its exact original instant instead of being
    // rebuilt from truncated wall time.
    expect(JSON.parse(String((patch![1] as RequestInit).body))).toEqual({
      checkInAt: '2026-07-20T10:00:00.000+03:00',
      checkOutAt: '2026-07-20T14:30:00.000Z',
      expectedUpdatedAt: '2026-07-20T14:30:00.000Z',
    });
  });

  it('edits only the check-in of an open session and sends a null check-out', async () => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes('/attendance/sessions') && url.includes('state=open')) {
        return response(page([{
          ...session,
          checkOutAt: null,
          workedMinutes: null,
          overtimeMinutes: null,
          shortageMinutes: null,
          automaticTimeoutAt: null,
          flagged: false,
        }]));
      }
      return normalFetch(input, init);
    });
    renderPage();
    await screen.findAllByText('أحمد سالم');
    pickFilter('الحالة', 'مفتوحة');
    // Wait for the open-session row to replace the closed one before opening it.
    await waitFor(() => expect(screen.queryByText('8:30')).toBeNull());
    const openRow = (await screen.findAllByText('أحمد سالم'))[0]!.closest('tr')!;
    fireEvent.click(within(openRow).getByRole('button', { name: 'إجراءات حضور أحمد سالم' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل الأوقات' }));
    // An open session has no check-out to correct, so that field is absent.
    expect(screen.queryByLabelText('وقت الانصراف المصحح')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيح' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/sessions/11/times'),
      expect.objectContaining({
        method: 'PATCH',
        body: expect.stringContaining('"checkOutAt":null'),
      }),
    ));
  });

  it('refreshes the record and closes the editor when the saved version changed', async () => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (String(input).includes('/attendance/sessions/11/times')) {
        return response({
          error: { code: 'ATTENDANCE_SESSION_STALE', message: 'تغيّر السجل أثناء التحرير؛ أعد المحاولة' },
        }, 409);
      }
      return normalFetch(input, init);
    });
    renderPage();
    await screen.findAllByText('أحمد سالم');
    fireEvent.click(within(rowOf('أحمد سالم')).getByRole('button', { name: 'إجراءات حضور أحمد سالم' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'تعديل الأوقات' }));
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التصحيح' }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('/attendance/sessions/11/times'),
      expect.objectContaining({ method: 'PATCH' }),
    ));
    // The editor closes and the sessions list reloads so reopening shows the
    // current saved version instead of repeating the stale one.
    expect(screen.queryByRole('button', { name: 'حفظ التصحيح' })).toBeNull();
    const calls = vi.mocked(fetch).mock.calls;
    const patchIndex = calls.findIndex(([input]) => String(input).includes('/attendance/sessions/11/times'));
    await waitFor(() => expect(calls.slice(patchIndex + 1).some(([input, init]) => (
      String(input).includes('/attendance/sessions') && (init?.method ?? 'GET') === 'GET'
    ))).toBe(true));
  });

  it('filters the absence register and resets it explicitly', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'الغياب وأيام الراحة' }));
    await screen.findAllByText('منى علي');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في سجل الغياب' }), {
      target: { value: 'منى' },
    });
    pickFilter('الحالة', 'غياب');
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringMatching(/weekly-day-offs\?.*search=.*&.*status=absence|weekly-day-offs\?.*status=absence&.*search=/),
      expect.anything(),
    ));

    // The reset lives inside the filter dialog that is already open.
    fireEvent.click(within(screen.getByRole('dialog', { name: 'تصفية' })).getByRole('button', { name: /إعادة الضبط/ }));
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenLastCalledWith(
      expect.not.stringContaining('status='),
      expect.anything(),
    ));
  });

  it('has no without-permission tab; that action lives on the weekly day off page', () => {
    renderPage();
    expect(screen.queryByRole('tab', { name: 'غياب بدون إذن' })).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(4);
  });

  it('searches sessions by employee name or code instead of an employee picker', async () => {
    renderPage();
    await screen.findAllByText('أحمد سالم');
    // The employee filter became a search field, so the term travels as `search`.
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في سجلات الحضور' }), {
      target: { value: '42' },
    });
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('search=42'),
      expect.anything(),
    ), { timeout: 2000 });
  });

  it('suggests employees while typing and narrows each tab to the one picked', async () => {
    renderPage();
    await screen.findAllByText('أحمد سالم');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في سجلات الحضور' }), { target: { value: '42' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد سالم/ }));
    await waitFor(() => expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0]))
      .toMatch(/attendance\/sessions\?.*employeeId=7/));
    expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0])).not.toContain('search=');

    // Another tab starts without the pick, and its own box suggests the same people.
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    await waitFor(() => expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0])).toMatch(/denied-attempts\?/));
    expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0])).not.toContain('employeeId=');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في المحاولات المرفوضة' }), { target: { value: 'أحمد' } });
    fireEvent.click(await screen.findByRole('option', { name: /أحمد سالم/ }));
    await waitFor(() => expect(String(vi.mocked(fetch).mock.calls.at(-1)?.[0]))
      .toMatch(/denied-attempts\?.*employeeId=7/));
  });

  it('searches denied attempts by employee code instead of an employee picker', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'المحاولات المرفوضة' }));
    await screen.findByText('خارج نطاق الفرع');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في المحاولات المرفوضة' }), {
      target: { value: '42' },
    });
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('search=42'),
      expect.anything(),
    ), { timeout: 2000 });
  });

  it('searches the absence register by employee name or code', async () => {
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'الغياب وأيام الراحة' }));
    await screen.findAllByText('منى علي');
    fireEvent.change(screen.getByRole('combobox', { name: 'بحث في سجل الغياب' }), {
      target: { value: '43' },
    });
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalledWith(
      expect.stringContaining('search=43'),
      expect.anything(),
    ), { timeout: 2000 });
  });

  it('still flags a marked absence inside the general absence register', async () => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation((input, init) => {
      const url = String(input);
      if (url.includes('/weekly-day-offs')) {
        return response(page([{ ...absence, withoutPermissionAt: '2026-07-21T08:00:00.000Z' }]));
      }
      return normalFetch(input, init);
    });
    renderPage();
    fireEvent.click(screen.getByRole('tab', { name: 'الغياب وأيام الراحة' }));
    const row = (await screen.findAllByText('منى علي'))[0]!.closest('tr')!;
    expect(within(row).getByText('بدون إذن')).toBeDefined();
  });

  it('shows a retry state when loading fails instead of hiding the error', async () => {
    const normalFetch = vi.mocked(fetch).getMockImplementation()!;
    let failSessions = true;
    vi.mocked(fetch).mockImplementation((input, init) => {
      if (failSessions && String(input).includes('/attendance/sessions')) {
        failSessions = false;
        return response({
          error: { code: 'INTERNAL_ERROR', message: 'تعذر تحميل سجل الحضور' },
        }, 500);
      }
      return normalFetch(input, init);
    });
    renderPage();
    const retry = await screen.findByRole('button', { name: 'إعادة المحاولة' });
    expect(screen.getByRole('alert').textContent).toContain('تعذر تحميل سجل الحضور');
    fireEvent.click(retry);
    expect((await screen.findAllByText('أحمد سالم')).length).toBeGreaterThan(0);
  });
});

describe('cairo time conversions', () => {
  it('converts a Cairo wall time to an explicit ISO instant in both winter and summer', () => {
    expect(cairoLocalDateTimeToIso('2026-01-15T09:00')).toBe('2026-01-15T09:00:00.000+02:00');
    expect(cairoLocalDateTimeToIso('2026-07-20T09:15')).toBe('2026-07-20T09:15:00.000+03:00');
    expect(new Date(cairoLocalDateTimeToIso('2026-01-15T09:00')!).getTime())
      .toBe(new Date('2026-01-15T07:00:00.000Z').getTime());
  });

  it('rejects wall times that do not exist in Cairo', () => {
    // Daylight saving starts at midnight on the last Friday of April 2026.
    expect(cairoLocalDateTimeToIso('2026-04-24T00:30')).toBeNull();
    expect(cairoLocalDateTimeToIso('not-a-time')).toBeNull();
  });

  it('resolves the repeated fall-back hour to its later occurrence', () => {
    // Cairo repeats 23:00–23:59 on October 29 when DST ends in 2026.
    expect(cairoLocalDateTimeToIso('2026-10-29T23:30')).toBe('2026-10-29T23:30:00.000+02:00');
  });

  it('renders a stored instant as the Cairo wall clock for the editor', () => {
    expect(isoToCairoDateTimeLocal('2026-07-20T06:00:00.000Z')).toBe('2026-07-20T09:00');
    expect(isoToCairoDateTimeLocal('2026-01-15T22:30:00.000Z')).toBe('2026-01-16T00:30');
  });

  it('round-trips through the editor without shifting the instant', () => {
    const iso = '2026-07-20T14:30:00.000Z';
    expect(new Date(cairoLocalDateTimeToIso(isoToCairoDateTimeLocal(iso)!)!).getTime())
      .toBe(new Date(iso).getTime());
  });

  it('rejects non-instant input instead of throwing', () => {
    expect(isoToCairoDateTimeLocal('garbage')).toBeNull();
  });
});
