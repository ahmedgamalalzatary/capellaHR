import type { Metadata } from 'next';

import { EmployeesView } from '@/features/employees';
import { ProtectedAreaGate } from '@/features/protected-area';

export const metadata: Metadata = { title: 'الموظفون' };

export default function EmployeesPage() {
  return (
    <ProtectedAreaGate area="employees">
      <EmployeesView />
    </ProtectedAreaGate>
  );
}
