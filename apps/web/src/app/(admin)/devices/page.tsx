import type { Metadata } from 'next';

import { DevicesView } from '@/features/devices';

export const metadata: Metadata = { title: 'الأجهزة' };

export default function DevicesPage() {
  return (
    <DevicesView />
  );
}
