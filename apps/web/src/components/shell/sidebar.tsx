'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { BrandLogo, cn } from '@capella/ui';

import { ADMIN_NAV } from './nav';

export function Sidebar({ open = false, onNavigate }: { open?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const navigation = process.env.NEXT_PUBLIC_CAPELLA_EDITION === 'erp'
    ? ADMIN_NAV.map((group) => ({
        ...group,
        items: group.items.filter((item) => [
          '/employees', '/devices', '/attendance',
          '/branches', '/audit',
        ].includes(item.href)),
      })).filter((group) => group.items.length > 0)
    : ADMIN_NAV;

  return (
    <aside
      id="admin-sidebar"
      data-state={open ? 'open' : 'closed'}
      className={cn(
        'fixed inset-y-0 start-0 z-30 flex w-64 flex-col border-e border-line bg-paper',
        'transition-[transform,visibility] duration-200 lg:visible lg:translate-x-0',
        // visibility (not just transform) removes the closed mobile drawer
        // from keyboard and screen-reader navigation below lg.
        open ? 'visible translate-x-0' : 'invisible translate-x-full',
      )}
    >
      <div className="flex h-14 items-center gap-2 border-b border-line px-5">
        <BrandLogo />
        <span className="truncate rounded-full bg-gold-soft px-2 py-0.5 text-xs font-medium text-gold-on-soft">
          {process.env.NEXT_PUBLIC_CAPELLA_EDITION === 'erp' ? 'الحضور' : 'الموارد البشرية'}
        </span>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {navigation.map((group, groupIndex) => (
          <div key={group.label ?? groupIndex} className="mb-3 last:mb-0">
            {group.label ? (
              <p className="mb-1 px-2 text-xs font-semibold text-muted">{group.label}</p>
            ) : null}
            <ul>
              {group.items.map((item) => {
                const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? 'page' : undefined}
                      onClick={() => onNavigate?.()}
                      className={cn(
                        'flex min-h-11 items-center gap-2.5 rounded-control px-2.5 text-sm transition-colors duration-150 lg:min-h-9',
                        active ? 'bg-gold-soft font-semibold text-brand' : 'text-ink hover:bg-surface',
                      )}
                    >
                      <item.icon className="size-4 shrink-0" aria-hidden />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>
    </aside>
  );
}
