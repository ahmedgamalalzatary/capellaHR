'use client';

import {
  Boxes,
  ChevronLeft,
  ShoppingCart,
  UserCog,
  Wallet,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';

import { Button, Card, CardContent, PageHeader, SectionHeading } from '@capella/ui';

import { LoadingState } from '@/components/feedback/loading-state';
import { BranchRequired } from '@/components/shell/branch-picker';
import { useSession } from '@/features/auth';
import { CashierSessionView, ReceptionShiftStatus } from '@/features/cashier-sessions';
import { usePageBranch } from '@/hooks/use-branches';

import { TodayTiles } from './today-tiles';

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

  if (actor?.type === 'reception') return <ReceptionShiftStatus today={<TodayTiles audience="reception" />} />;
  if (actor && actor.type !== 'admin') return <CashierSessionView />;
  if (!actor) return <LoadingState label="جارٍ التحقق من الجلسة…" />;

  return (
    <section className="space-y-6">
      <PageHeader
        title="لوحة الإدارة"
        description={branchName ? `أرقام اليوم لفرع ${branchName}، واختصارات لكل أقسام الإدارة.` : 'أرقام اليوم لكل فرع، واختصارات لكل أقسام الإدارة.'}
      />
      {ready && branchId !== undefined ? <TodayTiles audience="admin" branchId={branchId} /> : <Card><BranchRequired what="أرقام اليوم" /></Card>}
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
