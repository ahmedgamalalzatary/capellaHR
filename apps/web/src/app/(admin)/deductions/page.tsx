import type { Metadata } from 'next';

import { DeductionsView } from '@/features/deductions';

export const metadata: Metadata = { title: 'الخصومات' };

export default function DeductionsPage() {
  return (
    <DeductionsView />
  );
}
