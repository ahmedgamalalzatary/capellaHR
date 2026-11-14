import type { Metadata } from 'next';

import { BranchesView } from '@/features/branches';

export const metadata: Metadata = { title: 'الفروع' };

export default function BranchesPage() {
  return (
    <BranchesView />
  );
}
