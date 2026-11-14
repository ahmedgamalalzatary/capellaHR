'use client';

import { LiveClock } from '@capella/ui';

import { useDisplayFormatters } from '@/providers/runtime-config';

/** Live date and time rendered with the backend-provided locale and time zone. */
export function CairoClock({ className }: { className?: string }) {
  const formatters = useDisplayFormatters();
  if (!formatters) return <div className={className} aria-hidden />;
  return <LiveClock {...(className === undefined ? {} : { className })} formatTime={formatters.formatTime} formatDate={formatters.formatDate} />;
}
