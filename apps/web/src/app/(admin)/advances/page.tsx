import type { Metadata } from 'next';

import { AdvancesView } from '@/features/advances';

export const metadata: Metadata = { title: 'السلف' };

export default function AdvancesPage() {
  return (
    <AdvancesView />
  );
}
