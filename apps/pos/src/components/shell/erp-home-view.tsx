'use client';

import { useQuery } from '@tanstack/react-query';
import {
  Boxes,
  CalendarDays,
  ChevronLeft,
  Clock3,
  HandCoins,
  PackageMinus,
  Receipt,
  ShoppingCart,
  TrendingUp,
  UserCog,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { Button, cairoToday, Card, CardContent, cn, datePresets, PageHeader, SectionHeading } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { BranchRequired } from '@/components/shell/branch-picker';
import { useSession } from '@/features/auth';
import { listBookingsPage } from '@/features/bookings';
import { CashierSessionView, ReceptionShiftStatus } from '@/features/cashier-sessions';
import { listConsumableServices } from '@/features/consumables';
import { listProducts } from '@/features/products';
import { listInvoices } from '@/features/sales';
import { usePageBranch } from '@/hooks/use-branches';

const adminGroups: ReadonlyArray<{
  title: string;
  description: string;
  icon: LucideIcon;
  links: ReadonlyArray<{ href: string; label: string }>;
}> = [
  {
    title: 'المبيعات والعملاء',
    description: 'تشغيل البيع ومراجعة الفواتير وبيانات العملاء.',
    icon: ShoppingCart,
    links: [
      { href: '/sales', label: 'بيع جديد' },
      { href: '/bookings', label: 'دفتر المواعيد' },
      { href: '/invoices', label: 'الفواتير والإيصالات' },
      { href: '/refunds', label: 'المرتجعات' },
      { href: '/clients', label: 'العملاء' },
    ],
  },
  {
    title: 'الكتالوج والمخزون',
    description: 'إدارة ما يُباع وما يُشترى وأرصدة كل فرع.',
    icon: Boxes,
    links: [
      { href: '/catalog', label: 'إدارة الكتالوج' },
      { href: '/products', label: 'المنتجات والمخزون' },
      { href: '/suppliers', label: 'الموردون والمشتريات' },
      { href: '/transfers', label: 'تحويل المنتجات بين الفروع' },
      { href: '/fixed-assets', label: 'الأصول الثابتة' },
    ],
  },
  {
    title: 'المال والمتابعة',
    description: 'متابعة المصروفات والعمولات والتقارير والتصدير.',
    icon: Wallet,
    links: [
      { href: '/expenses', label: 'المصروفات' },
      { href: '/consumables', label: 'خدمات العملاء والمستهلكات' },
      { href: '/commissions', label: 'العمولات' },
      { href: '/reports', label: 'التقارير والتصدير' },
    ],
  },
  {
    title: 'التشغيل والصلاحيات',
    description: 'متابعة ورديات الكاشير وحركة أموالها وإدارة حسابات التشغيل.',
    icon: UserCog,
    links: [
      { href: '/cashier-sessions', label: 'ورديات الكاشير والسجل' },
      { href: '/cashier-accounts', label: 'حسابات الكاشير' },
    ],
  },
];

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

/**
 * Today at a glance for the branch picked in the top bar: money in, what is still owed,
 * the diary, services still running and stock that needs ordering. Every figure is the
 * count or total of the list its tile opens, so the number and the list always agree.
 */
function TodayAtAGlance({ branchId }: { branchId: number }) {
  const today = cairoToday();
  const yesterday = datePresets(today).find((preset) => preset.key === 'yesterday')?.from ?? today;
  const scope = { branchId, page: 1, pageSize: 1 } as const;
  const invoiceScope = { ...scope, orderBy: 'soldAt', orderDir: 'desc' } as const;
  const sales = useQuery({
    queryKey: ['erp-sales', 'dashboard', branchId, today],
    queryFn: () => listInvoices({ ...invoiceScope, fromDate: today, toDate: today }),
  });
  const salesYesterday = useQuery({
    queryKey: ['erp-sales', 'dashboard', branchId, yesterday],
    queryFn: () => listInvoices({ ...invoiceScope, fromDate: yesterday, toDate: yesterday }),
  });
  const owed = useQuery({
    queryKey: ['erp-sales', 'dashboard-open', branchId],
    queryFn: () => listInvoices({ ...invoiceScope, settlementStatus: 'open' }),
  });
  const bookings = useQuery({
    queryKey: ['erp-bookings', 'dashboard', branchId, today],
    queryFn: () => listBookingsPage({ ...scope, from: today, to: today }),
  });
  const running = useQuery({
    queryKey: ['consumables-services', 'dashboard', branchId],
    queryFn: () => listConsumableServices({ ...scope, status: 'unfinished' }),
  });
  const lowStock = useQuery({
    queryKey: ['erp-products', 'dashboard-low', branchId],
    queryFn: () => listProducts({ ...scope, lowStock: true, isActive: true }),
  });
  const state = (query: { isPending: boolean; isError: boolean }) => ({ loading: query.isPending, failed: query.isError });
  const day = `from=${today}&to=${today}`;
  const yesterdayTotal = money(salesYesterday.data?.meta.summary?.salesTotal);
  const openCount = owed.data?.meta.total ?? 0;
  const lowCount = lowStock.data?.meta.total ?? 0;

  return (
    <section aria-labelledby="today-heading" className="space-y-3">
      <SectionHeading id="today-heading" title="اليوم" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
        <StatTile
          href={`/invoices?${day}`} icon={TrendingUp} label="مبيعات اليوم"
          value={money(sales.data?.meta.summary?.salesTotal) ?? '—'}
          hint={yesterdayTotal ? `أمس ${yesterdayTotal}` : undefined}
          {...state(sales)}
        />
        <StatTile
          href={`/invoices?${day}`} icon={Receipt} label="فواتير اليوم"
          value={sales.data?.meta.total ?? 0}
          hint={salesYesterday.data ? `أمس ${salesYesterday.data.meta.total}` : undefined}
          {...state(sales)}
        />
        <StatTile
          href="/invoices?settlement=open" icon={HandCoins} label="مستحق على العملاء"
          value={money(owed.data?.meta.summary?.balanceDue) ?? '—'}
          hint={openCount ? `${openCount} فاتورة غير مسددة` : 'كل الفواتير مسددة'}
          tone={openCount > 0 ? 'warning' : 'default'}
          {...state(owed)}
        />
        <StatTile
          href={`/bookings?view=all&${day}`} icon={CalendarDays} label="حجوزات اليوم"
          value={bookings.data?.meta.total ?? 0}
          {...state(bookings)}
        />
        <StatTile
          href="/consumables" icon={Clock3} label="خدمات لم تنته"
          value={running.data?.meta.total ?? 0}
          hint="لم تبدأ أو قيد التنفيذ أو متأخرة"
          {...state(running)}
        />
        <StatTile
          href="/products" icon={PackageMinus} label="مخزون منخفض"
          value={lowCount}
          hint={lowCount ? 'منتجات تحتاج طلب شراء' : 'كل المنتجات فوق الحد'}
          tone={lowCount > 0 ? 'danger' : 'default'}
          {...state(lowStock)}
        />
      </div>
    </section>
  );
}

export function ErpHomeView() {
  const session = useSession();
  const actor = session.data?.actor;
  const { branchId, branchName, ready } = usePageBranch();

  if (session.isPending) return <LoadingState label="جارٍ التحقق من الجلسة…" />;
  if (session.isError) {
    return (
      <Card className="mx-auto max-w-md shadow-card">
        <CardContent role="alert" className="flex flex-col items-center gap-3 p-6 text-center">
          <p className="text-sm text-danger">تعذر التحقق من الجلسة. تأكد من اتصالك بالخادم.</p>
          <Button variant="secondary" size="sm" onClick={() => void session.refetch()}>
            إعادة المحاولة
          </Button>
        </CardContent>
      </Card>
    );
  }

  if (actor?.type === 'reception') return <ReceptionShiftStatus />;
  if (actor && actor.type !== 'admin') return <CashierSessionView />;
  if (!actor) return <LoadingState label="جارٍ التحقق من الجلسة…" />;

  return (
    <section className="space-y-6">
      <PageHeader
        title="لوحة الإدارة"
        description={branchName ? `أرقام اليوم لفرع ${branchName}، واختصارات لكل أقسام الإدارة.` : 'أرقام اليوم لكل فرع، واختصارات لكل أقسام الإدارة.'}
      />
      {ready && branchId !== undefined ? <TodayAtAGlance branchId={branchId} /> : <Card><BranchRequired what="أرقام اليوم" /></Card>}
      <section aria-labelledby="sections-heading" className="space-y-3">
        <SectionHeading id="sections-heading" title="الأقسام" />
        <div className="grid gap-4 sm:grid-cols-2 2xl:grid-cols-4">
          {adminGroups.map((group) => (
            <Card key={group.title} className="transition-shadow hover:shadow-raised">
              <CardContent className="flex h-full flex-col gap-4 p-5">
                <div className="flex items-start gap-3">
                  <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-control bg-gold-soft text-gold-on-soft">
                    <group.icon className="size-5" aria-hidden />
                  </span>
                  <div className="min-w-0">
                    <h3 className="text-base font-semibold text-ink">{group.title}</h3>
                    <p className="mt-0.5 text-sm leading-relaxed text-muted">{group.description}</p>
                  </div>
                </div>
                <ul className="mt-auto space-y-0.5 border-t border-line pt-3">
                  {group.links.map((item) => (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className="flex min-h-11 items-center justify-between gap-2 rounded-control px-2 text-sm font-medium text-ink transition-colors hover:bg-surface lg:min-h-9"
                      >
                        {item.label}
                        <ChevronLeft className="size-4 shrink-0 text-muted" aria-hidden />
                      </Link>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          ))}
        </div>
      </section>
    </section>
  );
}
