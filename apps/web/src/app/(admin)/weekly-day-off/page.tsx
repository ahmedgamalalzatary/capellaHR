import type { Metadata } from 'next';

import { WeeklyDayOffView } from '@/features/weekly-day-off';

export const metadata: Metadata = { title: 'الإجازة الأسبوعية' };

export default function WeeklyDayOffPage() {
  return (
    <WeeklyDayOffView />
  );
}
