'use client';

import { LiveClock } from '@capella/ui';

/**
 * Live Cairo date and time, in the same format as the POS top bar
 * ("9:58 م · السبت، 14 نوفمبر"), so both apps read the clock the same way.
 */
export function CairoClock({ className }: { className?: string }) {
  return <LiveClock {...(className === undefined ? {} : { className })} />;
}
