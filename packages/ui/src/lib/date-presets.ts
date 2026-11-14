/**
 * Date shortcuts for list filters (decision D4c). Every date is a Cairo calendar day
 * (`YYYY-MM-DD`), and the week starts on Saturday.
 */

export type DatePresetKey = 'today' | 'yesterday' | 'week' | 'month' | 'last-month';

export interface DatePreset {
  key: DatePresetKey;
  label: string;
  from: string;
  to: string;
}

const cairoDayFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Africa/Cairo',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Today's Cairo calendar day. */
export function cairoToday(now: Date = new Date()): string {
  return cairoDayFormat.format(now);
}

const toUtc = (day: string) => new Date(`${day}T00:00:00Z`);
const fromUtc = (date: Date) => date.toISOString().slice(0, 10);

function addDays(day: string, days: number): string {
  const date = toUtc(day);
  date.setUTCDate(date.getUTCDate() + days);
  return fromUtc(date);
}

/** The five shortcuts, computed for the given Cairo day. */
export function datePresets(today: string = cairoToday()): DatePreset[] {
  const date = toUtc(today);
  // getUTCDay: 0 = Sunday … 6 = Saturday. Days elapsed since the last Saturday:
  const sinceSaturday = (date.getUTCDay() + 1) % 7;
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { key: 'today', label: 'اليوم', from: today, to: today },
    { key: 'yesterday', label: 'أمس', from: addDays(today, -1), to: addDays(today, -1) },
    { key: 'week', label: 'هذا الأسبوع', from: addDays(today, -sinceSaturday), to: today },
    { key: 'month', label: 'هذا الشهر', from: monthStart, to: today },
    { key: 'last-month', label: 'الشهر الماضي', from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  ];
}

/** The shortcut whose range equals `from`–`to`, if any. */
export function matchDatePreset(from: string, to: string, today?: string): DatePreset | undefined {
  if (!from || !to) return undefined;
  return datePresets(today).find((preset) => preset.from === from && preset.to === to);
}

/** Short label for any range: the shortcut's name, or the dates themselves. */
export function dateRangeLabel(from: string, to: string): string {
  const preset = matchDatePreset(from, to);
  if (preset) return preset.label;
  if (from && to) return from === to ? from : `${from} ← ${to}`;
  if (from) return `من ${from}`;
  if (to) return `حتى ${to}`;
  return '';
}
