'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CalendarDays,
  Clock3,
  HandCoins,
  PackageMinus,
  Receipt,
  TrendingUp,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { cairoToday, cn, datePresets, SectionHeading } from '@capella/ui';

import { listBookingsPage } from '@/features/bookings';
import { listConsumableServices } from '@/features/consumables';
import { listProducts } from '@/features/products';
import { listInvoices } from '@/features/sales';

const money = (value: string | undefined) => value === undefined ? undefined
  : `${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ج.م`;

const toneText = { default: 'text-ink', warning: 'text-warning', danger: 'text-danger' } as const;

/** One figure of the day; the whole tile opens the list behind it. */
function StatTile({ href, icon: Icon, label, value, hint, tone = 'default', loading, failed }: {
  href: string;
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  hint?: string | undefined;
  tone?: keyof typeof toneText;
  loading: boolean;
  failed: boolean;
}) {
  return (
    <Link
      href={href}
      className="flex min-w-0 flex-col gap-2 rounded-card border border-line bg-paper p-4 shadow-card transition-shadow hover:shadow-raised"
    >
      <span className="flex items-center justify-between gap-2 text-sm text-muted">
        <span className="truncate">{label}</span>
        <Icon className={cn('size-4 shrink-0', tone === 'default' ? 'text-gold-text' : toneText[tone])} aria-hidden />
      </span>
      {loading ? (
        <span className="my-0.5 block h-7 w-24 animate-pulse rounded-control bg-surface" aria-label="جارٍ التحميل…" />
      ) : failed ? (
        <span className="text-sm text-danger">تعذر التحميل</span>
      ) : (
        <span className={cn('truncate text-xl font-semibold tabular sm:text-2xl', toneText[tone])}>{value}</span>
      )}
      <span className="min-h-4 truncate text-xs text-muted">{loading || failed ? '' : hint}</span>
    </Link>
  );
}

export type TodayAudience = 'admin' | 'reception';

/**
 * Today at a glance for one branch: money in (admin only, as the API sends totals to
 * an admin only), what is still owed, the diary, services still running and stock that
 * needs ordering. Every figure is the count or total of the list its tile opens, so the
 * number and the list always agree. Reception's branch is resolved by the API, so it
 * passes no `branchId`.
 */
export function TodayTiles({ audience, branchId }: { audience: TodayAudience; branchId?: number }) {
  const today = cairoToday();
  const yesterday = datePresets(today).find((preset) => preset.key === 'yesterday')?.from ?? today;
  const isAdmin = audience === 'admin';
  const scope = { ...(branchId === undefined ? {} : { branchId }), page: 1, pageSize: 1 } as const;
  const invoiceScope = { ...scope, orderBy: 'soldAt', orderDir: 'desc' } as const;
  const branchKey = branchId ?? 'own';
  const sales = useQuery({
    queryKey: ['erp-sales', 'dashboard', branchKey, today],
    queryFn: () => listInvoices({ ...invoiceScope, fromDate: today, toDate: today }),
    enabled: isAdmin,
  });
  const salesYesterday = useQuery({
    queryKey: ['erp-sales', 'dashboard', branchKey, yesterday],
    queryFn: () => listInvoices({ ...invoiceScope, fromDate: yesterday, toDate: yesterday }),
    enabled: isAdmin,
  });
  const owed = useQuery({
    queryKey: ['erp-sales', 'dashboard-open', branchKey],
    queryFn: () => listInvoices({ ...invoiceScope, settlementStatus: 'open' }),
  });
  const bookings = useQuery({
    queryKey: ['erp-bookings', 'dashboard', branchKey, today],
    queryFn: () => listBookingsPage({ ...scope, from: today, to: today }),
  });
  const running = useQuery({
    queryKey: ['consumables-services', 'dashboard', branchKey],
    queryFn: () => listConsumableServices({ ...scope, status: 'unfinished' }),
  });
  const lowStock = useQuery({
    queryKey: ['erp-products', 'dashboard-low', branchKey],
    queryFn: () => listProducts({ ...scope, lowStock: true, isActive: true }),
    enabled: isAdmin,
  });
  const state = (query: { isPending: boolean; isError: boolean }) => ({ loading: query.isPending, failed: query.isError });
  const day = `from=${today}&to=${today}`;
  const yesterdayTotal = money(salesYesterday.data?.meta.summary?.salesTotal);
  const openCount = owed.data?.meta.total ?? 0;
  const lowCount = lowStock.data?.meta.total ?? 0;

  const salesTile = (
    <StatTile
      key="sales"
      href={`/invoices?${day}`} icon={TrendingUp} label="مبيعات اليوم"
      value={money(sales.data?.meta.summary?.salesTotal) ?? '—'}
      hint={yesterdayTotal ? `أمس ${yesterdayTotal}` : undefined}
      {...state(sales)}
    />
  );
  const invoicesTile = (
    <StatTile
      key="invoices"
      href={`/invoices?${day}`} icon={Receipt} label="فواتير اليوم"
      value={sales.data?.meta.total ?? 0}
      hint={salesYesterday.data ? `أمس ${salesYesterday.data.meta.total}` : undefined}
      {...state(sales)}
    />
  );
  const owedTile = (
    <StatTile
      key="owed"
      href="/invoices?settlement=open" icon={HandCoins} label={isAdmin ? 'مستحق على العملاء' : 'فواتير غير مسددة'}
      value={isAdmin ? money(owed.data?.meta.summary?.balanceDue) ?? '—' : openCount}
      hint={openCount ? (isAdmin ? `${openCount} فاتورة غير مسددة` : 'تحتاج تحصيل باقي المبلغ') : 'كل الفواتير مسددة'}
      tone={openCount > 0 ? 'warning' : 'default'}
      {...state(owed)}
    />
  );
  const bookingsTile = (
    <StatTile
      key="bookings"
      href={`/bookings?view=all&${day}`} icon={CalendarDays} label="حجوزات اليوم"
      value={bookings.data?.meta.total ?? 0}
      {...state(bookings)}
    />
  );
  const runningTile = (
    <StatTile
      key="running"
      href="/consumables" icon={Clock3} label="خدمات لم تنته"
      value={running.data?.meta.total ?? 0}
      hint="لم تبدأ أو قيد التنفيذ أو متأخرة"
      {...state(running)}
    />
  );
  const lowStockTile = (
    <StatTile
      key="low"
      href="/products?stock=low&status=active" icon={PackageMinus} label="مخزون منخفض"
      value={lowCount}
      hint={lowCount ? 'منتجات تحتاج طلب شراء' : 'كل المنتجات فوق الحد'}
      tone={lowCount > 0 ? 'danger' : 'default'}
      {...state(lowStock)}
    />
  );

  const tiles = isAdmin
    ? [salesTile, invoicesTile, owedTile, bookingsTile, runningTile, lowStockTile]
    : [bookingsTile, runningTile, owedTile];

  return (
    <section aria-labelledby="today-heading" className="space-y-3">
      <SectionHeading id="today-heading" title="اليوم" />
      <div className={cn(
        'grid grid-cols-2 gap-3',
        audience === 'admin' && 'md:grid-cols-3 2xl:grid-cols-6',
        audience === 'reception' && 'md:grid-cols-3',
      )}
      >
        {tiles}
      </div>
    </section>
  );
}
