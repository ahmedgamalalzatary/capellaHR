'use client';

import { BrandLogo, cn } from '@capella/ui';
import { useState } from 'react';

import { AdminLoginForm } from './admin-login-form';
import { CashierLoginForm } from './cashier-login-form';

type LoginRole = 'cashier' | 'admin';

const tabs: { role: LoginRole; label: string }[] = [
  // Cashier and Reception both sign in with their branch login.
  { role: 'cashier', label: 'كاشير / استقبال' },
  { role: 'admin', label: 'مدير' },
];

export function LoginView() {
  const [role, setRole] = useState<LoginRole>('cashier');

  return (
    <div className="flex min-h-dvh items-center justify-center bg-surface p-4 sm:p-6">
      <div className="w-full max-w-sm space-y-5">
        <div className="text-center">
          <h1>
            <BrandLogo className="mx-auto h-16" />
          </h1>
          <p className="mt-1 text-sm text-muted">نقطة البيع</p>
        </div>

        <div
          role="group"
          aria-label="نوع الحساب"
          className="grid grid-cols-2 gap-1 rounded-control border border-line bg-paper p-1"
        >
          {tabs.map((tab) => (
            <button
              key={tab.role}
              type="button"
              aria-pressed={role === tab.role}
              onClick={() => setRole(tab.role)}
              className={cn(
                'min-h-11 rounded-control px-4 text-sm font-medium transition-colors',
                role === tab.role ? 'bg-brand text-paper' : 'text-muted hover:bg-gold-soft hover:text-ink',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div
          className={role !== 'cashier' ? 'hidden' : undefined}
          hidden={role !== 'cashier'}
          aria-hidden={role !== 'cashier'}
          inert={role !== 'cashier' ? true : undefined}
        >
          <CashierLoginForm />
        </div>
        <div
          className={role !== 'admin' ? 'hidden' : undefined}
          hidden={role !== 'admin'}
          aria-hidden={role !== 'admin'}
          inert={role !== 'admin' ? true : undefined}
        >
          <AdminLoginForm />
        </div>

        <p className="text-center text-xs text-muted">
          كل عملية بيع مسجّلة باسم الحساب الذي سجّل الدخول.
        </p>
      </div>
    </div>
  );
}
