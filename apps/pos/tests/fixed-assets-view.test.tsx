import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../src/features/auth', () => ({
  useSession: () => ({ data: { actor: { type: 'admin', accountId: 1 } } }),
  useCanEdit: () => true,
}));
// The branch comes from the top-bar picker, which reads the admin's branch list.
vi.mock('../src/lib/api/client', async (original) => {
  const actual = await original<typeof import('../src/lib/api/client')>();
  return {
    ...actual,
    api: {
      ...actual.api,
      getPage: vi.fn(async () => ({
        items: [{ id: 2, name: 'الرئيسي' }],
        meta: { page: 1, pageSize: 100, total: 1, totalPages: 1 },
      })),
    },
  };
});
vi.mock('../src/features/fixed-assets/api/fixed-assets-api', () => ({
  listFixedAssets: mocks.list,
  createFixedAsset: mocks.create,
  updateFixedAsset: mocks.update,
  deleteFixedAsset: mocks.remove,
}));

import { FixedAssetsView } from '../src/features/fixed-assets';

const asset = {
  id: 10, branchId: 2, name: 'كرسي انتظار', quantity: 10, unitPrice: '350.00',
  location: 'الاستقبال', note: 'جلد بيج', purchasedOn: '2026-03-01', condition: 'good' as const,
  actingAccountId: 1, actingUsername: 'admin',
  createdAt: '2026-03-01T10:00:00Z', updatedAt: '2026-03-01T10:00:00Z',
};
const page = (items: unknown[], summary?: Record<string, unknown>) => ({
  items,
  meta: { page: 1, pageSize: 20, total: items.length, totalPages: 1, ...(summary ? { summary } : {}) },
});

const mount = () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<QueryClientProvider client={queryClient}><FixedAssetsView /></QueryClientProvider>);
  return queryClient;
};

/** The desktop table renders before the phone cards, so the first match is the row. */
const rowOf = (name: string) => screen.getAllByText(name)[0]!.closest('tr')!;

/** Every row action lives in the "⋯" menu. */
const chooseAction = (name: string, action: string) => {
  const existing = screen.queryByRole('menu');
  if (!existing) {
    fireEvent.click(within(rowOf(name)).getByRole('button', { name: `إجراءات ${name}` }));
  }
  fireEvent.click(screen.getByRole('menuitem', { name: action }));
};

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/fixed-assets');
});

afterEach(() => { cleanup(); vi.clearAllMocks(); sessionStorage.clear(); });

describe('FixedAssetsView', () => {
  it('places the add button next to the page header', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mount();

    await screen.findByRole('button', { name: 'أصل جديد' });
    const header = screen.getByRole('heading', { name: 'الأصول الثابتة' }).closest('div')!.parentElement!;
    expect(within(header).getByRole('button', { name: 'أصل جديد' })).toBeDefined();
  });

  it('applies the branch chosen on another page without asking again', async () => {
    // Every other POS page remembers the admin's branch in session storage;
    // landing here must pick up that choice instead of showing the prompt.
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mount();

    expect((await screen.findAllByText('كرسي انتظار')).length).toBeGreaterThan(0);
    expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ branchId: 2 }));
  });

  it('asks for a branch before showing any register', async () => {
    mocks.list.mockResolvedValue(page([]));
    mount();

    expect(await screen.findByText('اختر الفرع')).toBeDefined();
    expect(mocks.list).not.toHaveBeenCalled();
  });

  it('lists a branch register with the total value worked out for each line', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset], { totalValue: '3500.00' }));
    mount();

    expect((await screen.findAllByText('كرسي انتظار')).length).toBeGreaterThan(0);
    // The line total (10 × 350.00) and the register total agree because the server sums both.
    expect(screen.getAllByText('3500.00 ج.م').length).toBeGreaterThan(0);
  });

  it('writes a line carrying nothing but a name, because every other detail is optional', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([]));
    mocks.create.mockResolvedValue(asset);
    mount();

    fireEvent.click(await screen.findByRole('button', { name: 'أصل جديد' }));
    fireEvent.change(await screen.findByLabelText('اسم الأصل'), { target: { value: '  مرآة  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));

    await waitFor(() => expect(mocks.create).toHaveBeenCalledWith({ branchId: 2, name: 'مرآة' }));
  });

  it('refuses to submit a line with no name at all', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([]));
    mount();

    fireEvent.click(await screen.findByRole('button', { name: 'أصل جديد' }));
    expect((await screen.findByRole('button', { name: 'إضافة' })).hasAttribute('disabled')).toBe(true);
  });

  it('edits a line in place, sending only what the admin left in the form', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mocks.update.mockResolvedValue({ ...asset, quantity: 8 });
    mount();

    await screen.findAllByText('كرسي انتظار');
    chooseAction('كرسي انتظار', 'تعديل');
    fireEvent.change(screen.getByLabelText('الكمية'), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));

    await waitFor(() => expect(mocks.update).toHaveBeenCalledWith(10, expect.objectContaining({
      branchId: 2, name: 'كرسي انتظار', quantity: 8,
    })));
  });

  it('asks before deleting a line, since the delete is final', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mocks.remove.mockResolvedValue(undefined);
    mount();

    await screen.findAllByText('كرسي انتظار');
    chooseAction('كرسي انتظار', 'حذف');
    expect(mocks.remove).not.toHaveBeenCalled();

    fireEvent.click(await screen.findByRole('button', { name: 'تأكيد الحذف' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith(10, 2));
  });

  it('searches the register by whatever the admin wrote', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mount();

    await screen.findAllByText('كرسي انتظار');
    fireEvent.change(screen.getByRole('searchbox', { name: 'بحث في الأصول' }), { target: { value: '  كرسي  ' } });

    await waitFor(
      () => expect(mocks.list).toHaveBeenCalledWith(expect.objectContaining({ search: 'كرسي' })),
      { timeout: 2000 },
    );
  });

  it('opens the asset create form in a dialog instead of inline', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([]));
    mount();
    await waitFor(() => expect(screen.getByRole('button', { name: 'أصل جديد' })).toBeDefined());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('اسم الأصل')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'أصل جديد' }));
    const dialog = await screen.findByRole('dialog', { name: 'إضافة أصل' });
    expect(dialog).toBeDefined();
  });

  it('opens the asset edit form in a dialog', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mount();
    await screen.findAllByText('كرسي انتظار');
    chooseAction('كرسي انتظار', 'تعديل');
    const dialog = await screen.findByRole('dialog', { name: 'تعديل كرسي انتظار' });
    expect(dialog).toBeDefined();
  });

  it('ignores generic close requests while creating an asset', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([]));
    mocks.create.mockReturnValue(new Promise(() => undefined));
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'أصل جديد' }));
    fireEvent.change(screen.getByLabelText('اسم الأصل'), { target: { value: 'مرآة' } });
    fireEvent.click(screen.getByRole('button', { name: 'إضافة' }));
    await waitFor(() => expect(mocks.create).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'إضافة أصل' })).toBeDefined();
  });

  it('ignores generic close requests while updating an asset', async () => {
    sessionStorage.setItem('capella:pos-admin-branch', '2');
    mocks.list.mockResolvedValue(page([asset]));
    mocks.update.mockReturnValue(new Promise(() => undefined));
    mount();
    await screen.findAllByText('كرسي انتظار');
    chooseAction('كرسي انتظار', 'تعديل');
    fireEvent.click(screen.getByRole('button', { name: 'حفظ التعديل' }));
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1));

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByRole('dialog', { name: 'تعديل كرسي انتظار' })).toBeDefined();
  });
});
