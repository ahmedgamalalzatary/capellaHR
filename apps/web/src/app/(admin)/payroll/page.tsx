import type { Metadata } from 'next';

import { PayrollView } from '@/features/payroll';
import { ProtectedAreaGate } from '@/features/protected-area';

export const metadata: Metadata = { title: 'الرواتب' };

export default function PayrollPage() {
  return (
    <ProtectedAreaGate area="payroll">
      <PayrollView />
    </ProtectedAreaGate>
  );
}
