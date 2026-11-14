import type { Metadata } from 'next';

import { BonusesView } from '@/features/bonuses';

export const metadata: Metadata = { title: 'المكافآت' };

export default function BonusesPage() {
  return (
    <BonusesView />
  );
}
