import type { TimeWindow } from '@/lib/types/segment';

/**
 * Turns a "when" choice into real dates. Shared by the picker, the summary text and the matching,
 * so what the screen says is what is sent. Days follow India time, which has no clock changes.
 */
const DAY = 86_400_000;
const INDIA_OFFSET = 5.5 * 60 * 60 * 1000;

export type TimeRangeMode = NonNullable<TimeWindow['mode']>;

/** `from` is included, `to` is not. A missing side is open. */
export interface TimeRange {
  from?: number;
  to?: number;
}

export const TIME_RANGE_MODES: Array<{ value: TimeRangeMode; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'last', label: 'In the last' },
  { value: 'exactly', label: 'Was exactly' },
  { value: 'between', label: 'Between' },
  { value: 'before', label: 'Before' },
  { value: 'after', label: 'After' },
  { value: 'on', label: 'On' },
  { value: 'this_month', label: 'This month' },
  { value: 'previous_month', label: 'Previous month' },
];

/** The India calendar day (YYYY-MM-DD) a moment falls on. */
export const indiaDay = (at: number): string => new Date(at + INDIA_OFFSET).toISOString().slice(0, 10);

/** The moment an India calendar day starts, or undefined when it is not a real date. */
export function startOfIndiaDay(day: string | undefined): number | undefined {
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return undefined;
  const utc = Date.parse(`${day}T00:00:00.000Z`);
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return undefined;
  return utc - INDIA_OFFSET;
}

function backwards(now: number, amount: number, unit: TimeWindow['unit']): number {
  const today = startOfIndiaDay(indiaDay(now)) as number;
  if (unit !== 'months') return today - amount * (unit === 'weeks' ? 7 : 1) * DAY;
  const [year, month, day] = indiaDay(now).split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, month - amount, 0)).getUTCDate();
  return Date.UTC(year, month - 1 - amount, Math.min(day, lastDay)) - INDIA_OFFSET;
}

export function isTimeWindowSet(window: TimeWindow | undefined | null): window is TimeWindow {
  if (!window) return false;
  // Conditions saved before the picker existed only have an amount and a unit.
  return window.mode ? true : (window.amount ?? 0) > 0;
}

/** Null means "any time"; undefined means the choice is not finished (a date is missing). */
export function resolveTimeRange(window: TimeWindow | undefined | null, now = Date.now()): TimeRange | null | undefined {
  if (!isTimeWindowSet(window)) return null;
  const today = startOfIndiaDay(indiaDay(now)) as number;
  const from = startOfIndiaDay(window.from);
  const to = startOfIndiaDay(window.to);
  const amount = window.amount ?? 0;
  switch (window.mode ?? 'last') {
    case 'today': return { from: today, to: today + DAY };
    case 'last': return amount > 0 ? { from: backwards(now, amount, window.unit) } : undefined;
    case 'exactly': {
      if (amount < 1) return undefined;
      const start = backwards(now, amount, window.unit);
      return { from: start, to: start + DAY };
    }
    case 'between': return from === undefined || to === undefined || to < from ? undefined : { from, to: to + DAY };
    case 'before': return from === undefined ? undefined : { to: from };
    case 'after': return from === undefined ? undefined : { from: from + DAY };
    case 'on': return from === undefined ? undefined : { from, to: from + DAY };
    case 'this_month':
    case 'previous_month': {
      const [year, month] = indiaDay(now).split('-').map(Number);
      const shift = window.mode === 'previous_month' ? -1 : 0;
      return {
        from: Date.UTC(year, month - 1 + shift, 1) - INDIA_OFFSET,
        to: Date.UTC(year, month + shift, 1) - INDIA_OFFSET,
      };
    }
    default: return undefined;
  }
}

export const inTimeRange = (at: number | null | undefined, range: TimeRange): boolean =>
  typeof at === 'number' && Number.isFinite(at) && at > 0
  && (range.from === undefined || at >= range.from)
  && (range.to === undefined || at < range.to);

/** The dates a date condition asks for, including the older "in last X days" / "before date" operators. */
export function dateConditionWindow(condition: { operator: string; value?: unknown; timeWindow?: TimeWindow }): TimeWindow | undefined {
  const day = String(condition.value ?? '').slice(0, 10);
  switch (condition.operator) {
    case 'in_last_days': return { mode: 'last', amount: Number(condition.value) || 0, unit: 'days' };
    case 'in_last_weeks': return { mode: 'last', amount: Number(condition.value) || 0, unit: 'weeks' };
    case 'in_last_months': return { mode: 'last', amount: Number(condition.value) || 0, unit: 'months' };
    case 'before_date': return { mode: 'before', from: day };
    case 'after_date': return { mode: 'after', from: day };
    case 'equals': return { mode: 'on', from: day };
    default: return condition.timeWindow;
  }
}

const dayLabel = (at: number) =>
  new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }).format(at);

/** The dates a choice covers right now, e.g. "23 Nov 2026 – 23 Dec 2026". */
export function describeRangeDates(window: TimeWindow | undefined | null, now = Date.now()): string {
  const range = resolveTimeRange(window, now);
  if (range === null) return 'Any time';
  if (!range) return 'Choose a date';
  if (range.from === undefined) return `Before ${dayLabel(range.to as number)}`;
  if (range.to === undefined && window?.mode === 'after') return `After ${dayLabel(range.from - DAY)}`;
  const start = dayLabel(range.from);
  const end = dayLabel(Math.min((range.to ?? now + 1) - 1, window?.mode === 'this_month' ? now : Infinity));
  return start === end ? start : `${start} – ${end}`;
}

/** Short wording for a condition, e.g. "in the last 30 days". */
export function describeTimeWindow(window: TimeWindow | undefined | null): string {
  if (!isTimeWindowSet(window)) return 'any time';
  const amount = window.amount ?? 0;
  const unit = amount === 1 ? (window.unit ?? 'days').replace(/s$/, '') : window.unit ?? 'days';
  const date = (day?: string) => { const at = startOfIndiaDay(day); return at === undefined ? '…' : dayLabel(at); };
  switch (window.mode ?? 'last') {
    case 'today': return 'today';
    case 'last': return `in the last ${amount} ${unit}`;
    case 'exactly': return `exactly ${amount} ${unit} ago`;
    case 'between': return `between ${date(window.from)} and ${date(window.to)}`;
    case 'before': return `before ${date(window.from)}`;
    case 'after': return `after ${date(window.from)}`;
    case 'on': return `on ${date(window.from)}`;
    case 'this_month': return 'this month';
    case 'previous_month': return 'last month';
    default: return 'any time';
  }
}
