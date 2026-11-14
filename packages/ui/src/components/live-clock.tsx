'use client';

import { useTickingNow } from '../hooks/use-ticking-now';

const cairoTime = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', timeStyle: 'short' });
const cairoDate = new Intl.DateTimeFormat('ar-EG-u-nu-latn', { timeZone: 'Africa/Cairo', weekday: 'long', day: 'numeric', month: 'long' });

export interface LiveClockProps {
  /** Defaults to Cairo time in Arabic. HR passes the formatters from its runtime config. */
  formatTime?: (date: Date) => string;
  formatDate?: (date: Date) => string;
  className?: string;
}

/** Live time and date for the top bar, ticking once a second. */
export function LiveClock({
  formatTime = (date) => cairoTime.format(date),
  formatDate = (date) => cairoDate.format(date),
  className,
}: LiveClockProps) {
  const nowMs = useTickingNow();
  if (nowMs <= 0) return <div className={className} aria-hidden />;
  const now = new Date(nowMs);
  return (
    <div className={className}>
      <time dateTime={now.toISOString()} className="flex items-baseline gap-2 whitespace-nowrap text-sm text-ink tabular">
        <span className="font-semibold">{formatTime(now)}</span>
        <span className="text-muted">{formatDate(now)}</span>
      </time>
    </div>
  );
}
