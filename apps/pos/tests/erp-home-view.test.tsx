import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const session = vi.hoisted(() => ({
  current: {
    data: undefined as { actor: { type: string } } | undefined,
    isPending: false,
    isError: false,
    refetch: vi.fn(),
  },
}));

vi.mock('../src/features/auth', () => ({
  useSession: () => session.current,
  useCanEdit: () => session.current.data?.actor.type !== 'reception',
}));

/** The dashboard tiles read today's numbers, so they need a query client. */
vi.mock('../src/components/shell/today-tiles', () => ({
  TodayTiles: () => <p>أرقام اليوم</p>,
}));

import { ErpHomeView } from '../src/components/shell/erp-home-view';

const renderView = () => render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ErpHomeView />
  </QueryClientProvider>,
);

beforeEach(() => {
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  session.current = { ...session.current, data: { actor: { type: 'admin' } } };
});

afterEach(() => {
  cleanup();
  session.current = { ...session.current, data: undefined };
});

describe('ErpHomeView', () => {
  it('offers the fixed assets register from the admin dashboard', () => {
    renderView();

    expect(screen.getByRole('link', { name: 'الأصول الثابتة' }).getAttribute('href')).toBe('/fixed-assets');
    expect(screen.getByRole('link', { name: 'المرتجعات' }).getAttribute('href')).toBe('/refunds');
    expect(screen.getByRole('link', { name: 'خدمات العملاء والمستهلكات' }).getAttribute('href')).toBe('/consumables');
    expect(screen.getByRole('heading', { name: 'لوحة الإدارة' })).toBeDefined();
  });

  it('keeps the workspace hidden while the actor is unresolved', () => {
    session.current = { ...session.current, data: undefined };
    renderView();

    expect(screen.getByRole('status', { name: 'جارٍ التحقق من الجلسة…' })).toBeDefined();
    expect(screen.queryByRole('heading', { name: 'لوحة الإدارة' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'وردية الكاشير' })).toBeNull();
  });
});
