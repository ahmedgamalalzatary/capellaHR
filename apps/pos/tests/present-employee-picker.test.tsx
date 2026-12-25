import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { useState } from 'react';

const mocks = vi.hoisted(() => ({ listAssignableEmployees: vi.fn() }));

vi.mock('../src/features/employee-assignment/api/assignable-employees-api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listAssignableEmployees: mocks.listAssignableEmployees,
}));

import { api, ApiError } from '../src/lib/api/client';
import {
  PresentEmployeePicker,
  type AssignableEmployee,
} from '../src/features/employee-assignment';

const nada: AssignableEmployee = { id: 7, employeeCode: 42, fullName: 'ندى سمير', branchId: 1 };
const heba: AssignableEmployee = { id: 8, employeeCode: 43, fullName: 'هبة علي', branchId: 1 };

function renderPicker(
  selected: AssignableEmployee | null = null,
  onSelect = vi.fn(),
  forAdminReassignment = false,
) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PresentEmployeePicker selected={selected} onSelect={onSelect} forAdminReassignment={forAdminReassignment} branchId={1} />
    </QueryClientProvider>,
  );
  return onSelect;
}

beforeEach(() => {
  mocks.listAssignableEmployees.mockResolvedValue([nada, heba]);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

describe('PresentEmployeePicker', () => {
  test('offers all active branch employees across pages for admin service corrections', async () => {
    mocks.listAssignableEmployees.mockResolvedValue([]);
    vi.spyOn(api, 'getPage').mockImplementation(async (url: string) => ({
      items: url.includes('page=1&') ? [nada] : [heba],
      meta: { page: url.includes('page=1&') ? 1 : 2, pageSize: 100, total: 2, totalPages: 2 },
    }) as never);
    const onSelect = renderPicker(null, vi.fn(), true);
    expect(await screen.findByRole('button', { name: /هبة علي/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /ندى سمير/ })).toBeDefined();
    fireEvent.click(screen.getByRole('button', { name: /هبة علي/ }));
    expect(onSelect).toHaveBeenCalledWith(heba);
  });

  test('lists pinned employees before everyone else', async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PresentEmployeePicker onSelect={vi.fn()} branchId={1} pinnedEmployeeCodes={[43]} />
      </QueryClientProvider>,
    );
    await screen.findByRole('button', { name: /هبة علي/ });
    expect(screen.getAllByRole('listitem').map((item) => item.textContent)).toEqual(['هبة علي43', 'ندى سمير42']);
  });

  test('announces employee loading', () => {
    mocks.listAssignableEmployees.mockReturnValue(new Promise(() => undefined));
    renderPicker();
    expect(screen.getByRole('status', { name: 'جارٍ تحميل الموظفين…' })).toBeDefined();
  });

  test('lists the employees currently checked in at the branch', async () => {
    renderPicker();

    expect(await screen.findByRole('button', { name: /ندى سمير/ })).toBeDefined();
    expect(screen.getByRole('button', { name: /هبة علي/ })).toBeDefined();
  });

  test('assigns the invoice to the chosen present employee', async () => {
    const onSelect = renderPicker();

    fireEvent.click(await screen.findByRole('button', { name: /ندى سمير/ }));

    expect(onSelect).toHaveBeenCalledWith(nada);
  });

  test('states that an absent employee must check in, offering no override', async () => {
    mocks.listAssignableEmployees.mockResolvedValue([]);
    renderPicker();

    expect(await screen.findByText('لا يوجد موظف مسجل حضورًا في الفرع الآن')).toBeDefined();
    expect(screen.getByText('لا يمكن إسناد الفاتورة إلا لموظف مسجل حضوره، سجّل حضوره أولًا.')).toBeDefined();
    expect(screen.queryByRole('button', { name: /تجاوز|إسناد رغم/ })).toBeNull();
  });

  test('refreshes the list on demand', async () => {
    renderPicker();
    await screen.findByRole('button', { name: /ندى سمير/ });
    mocks.listAssignableEmployees.mockResolvedValue([heba]);

    fireEvent.click(screen.getByRole('button', { name: 'تحديث' }));

    await waitFor(() => expect(screen.queryByRole('button', { name: /ندى سمير/ })).toBeNull());
    expect(screen.getByRole('button', { name: /هبة علي/ })).toBeDefined();
  });

  test('drops a selected employee who checked out and warns the cashier', async () => {
    mocks.listAssignableEmployees.mockResolvedValue([heba]);
    const onSelect = renderPicker(nada);

    expect(await screen.findByText('انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.')).toBeDefined();
    await waitFor(() => expect(onSelect).toHaveBeenCalledWith(null));
  });

  test('keeps the stale-selection warning visible until another employee is chosen', async () => {
    mocks.listAssignableEmployees.mockResolvedValue([heba]);
    const ControlledPicker = () => {
      const [selected, setSelected] = useState<AssignableEmployee | null>(nada);
      return (
        <>
          <output data-testid="selected-employee">{selected?.id ?? 'none'}</output>
          <PresentEmployeePicker selected={selected} onSelect={setSelected} />
        </>
      );
    };
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <ControlledPicker />
      </QueryClientProvider>,
    );

    const warning = await screen.findByText('انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.');
    expect(warning).toBeDefined();
    await waitFor(() => expect(screen.getByTestId('selected-employee').textContent).toBe('none'));
    expect(screen.getByText('انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.')).toBeDefined();
    fireEvent.click(await screen.findByRole('button', { name: /هبة علي/ }));
    await waitFor(() => expect(screen.queryByText('انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.')).toBeNull());
  });

  test('keeps a selected employee who is still checked in', async () => {
    const onSelect = renderPicker(nada);

    expect(await screen.findByText('ندى سمير')).toBeDefined();
    await waitFor(() => expect(mocks.listAssignableEmployees).toHaveBeenCalled());
    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.queryByText('انصرف الموظف المحدد، اختر موظفًا مسجلًا حضوره الآن.')).toBeNull();
  });

  test('offers a retry when presence cannot be read', async () => {
    mocks.listAssignableEmployees.mockRejectedValue(
      new ApiError(500, { code: 'UNEXPECTED_ERROR', message: 'تعذر تحميل الموظفين' }),
    );
    renderPicker();

    expect(await screen.findByText('تعذر تحميل الموظفين المسجلين حضورًا')).toBeDefined();
    mocks.listAssignableEmployees.mockResolvedValue([nada]);

    fireEvent.click(screen.getByRole('button', { name: 'إعادة المحاولة' }));

    expect(await screen.findByRole('button', { name: /ندى سمير/ })).toBeDefined();
  });
});

describe('PresentEmployeePicker in compact mode', () => {
  const renderCompact = (selected: AssignableEmployee | null = null, onSelect = vi.fn()) => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PresentEmployeePicker compact selected={selected} onSelect={onSelect} branchId={1} pinnedEmployeeCodes={[43]} />
      </QueryClientProvider>,
    );
    return onSelect;
  };

  test('picks the employee from one dropdown, pinned employees first', async () => {
    const onSelect = renderCompact();
    const select = await screen.findByRole('combobox', { name: 'الموظف المسجل حضوره' }) as HTMLSelectElement;
    expect([...select.options].map((option) => option.textContent)).toEqual([
      'اختر الموظف', 'هبة علي (43)', 'ندى سمير (42)',
    ]);
    fireEvent.change(select, { target: { value: '7' } });
    expect(onSelect).toHaveBeenCalledWith(nada);
  });

  test('shows the chosen employee as the dropdown value', async () => {
    renderCompact(heba);
    const select = await screen.findByRole('combobox', { name: 'الموظف المسجل حضوره' }) as HTMLSelectElement;
    await waitFor(() => expect(select.value).toBe('8'));
  });

  test('says in one line that nobody is checked in', async () => {
    mocks.listAssignableEmployees.mockResolvedValue([]);
    renderCompact();
    expect(await screen.findByText('لا يوجد موظف مسجل حضورًا في الفرع الآن')).toBeDefined();
    expect(screen.queryByRole('combobox')).toBeNull();
  });
});
