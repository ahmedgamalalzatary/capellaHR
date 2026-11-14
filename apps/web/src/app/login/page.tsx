import type { Metadata } from 'next';

import { BrandLogo } from '@capella/ui';

import { AdminLoginForm, RedirectSignedInAdmin } from '@/features/auth';
import { CairoClock } from '@/components/shell/cairo-clock';

export const metadata: Metadata = { title: 'تسجيل الدخول' };

export default function LoginPage() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-paper p-6">
      <div className="text-center">
        <h1>
          <BrandLogo className="mx-auto h-16" />
        </h1>
        <p className="mt-1 text-sm text-muted">نظام الموارد البشرية</p>
      </div>
      <RedirectSignedInAdmin>
        <AdminLoginForm />
      </RedirectSignedInAdmin>
      <CairoClock />
    </main>
  );
}
