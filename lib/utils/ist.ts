/**
 * DorZa shows every time in Indian Standard Time (Asia/Kolkata, UTC+5:30), whatever the
 * server's or browser's own time zone is.
 */
export const APP_TIME_ZONE = 'Asia/Kolkata';
const IST_OFFSET_MS = 330 * 60 * 1000;

type DateInput = Date | string | number | null | undefined;

function toDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === '') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isFinite(d.getTime()) ? d : null;
}

/** "16 Dec 2026, 09:39 AM IST" — or "2026-12-16_0939" with { filename: true }. */
export function formatIST(value: DateInput, opts: { filename?: boolean; seconds?: boolean } = {}): string {
  const d = toDate(value);
  if (!d) return '';
  if (opts.filename) {
    const s = new Date(d.getTime() + IST_OFFSET_MS).toISOString();
    return `${s.slice(0, 10)}_${s.slice(11, 13)}${s.slice(14, 16)}`;
  }
  return `${d.toLocaleString('en-IN', {
    timeZone: APP_TIME_ZONE,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    ...(opts.seconds ? { second: '2-digit' } : {}),
    hour12: true,
  })} IST`;
}

/** Value for <input type="datetime-local"> showing the IST wall-clock time ("2026-12-16T09:39"). */
export function toISTDateTimeLocal(value: DateInput): string {
  const d = toDate(value);
  return d ? new Date(d.getTime() + IST_OFFSET_MS).toISOString().slice(0, 16) : '';
}

/** Value for <input type="date"> in IST ("2026-12-16"). */
export function toISTDateInput(value: DateInput): string {
  return toISTDateTimeLocal(value).slice(0, 10);
}

/** Parse a datetime-local / date input value as IST wall-clock time → epoch ms. */
export function parseISTDateTimeLocal(value: string): number | undefined {
  if (!value) return undefined;
  const [date, time = '00:00'] = value.split('T');
  const ms = Date.parse(`${date}T${time.length === 5 ? `${time}:00` : time}+05:30`);
  return Number.isFinite(ms) ? ms : undefined;
}

/**
 * Make toLocaleString / toLocaleDateString / toLocaleTimeString and Intl.DateTimeFormat
 * default to IST when the caller didn't pick a time zone. Installed once in the browser.
 */
export function installISTDefaults(): void {
  if (typeof window === 'undefined') return;
  const w = window as typeof window & { __dorzaIST?: boolean };
  if (w.__dorzaIST) return;
  w.__dorzaIST = true;

  const withIST = (options?: Intl.DateTimeFormatOptions): Intl.DateTimeFormatOptions =>
    options?.timeZone ? options : { ...(options ?? {}), timeZone: APP_TIME_ZONE };

  const proto = Date.prototype;
  const { toLocaleString, toLocaleDateString, toLocaleTimeString } = proto;
  proto.toLocaleString = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return toLocaleString.call(this, locales, withIST(options));
  };
  proto.toLocaleDateString = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return toLocaleDateString.call(this, locales, withIST(options));
  };
  proto.toLocaleTimeString = function (locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return toLocaleTimeString.call(this, locales, withIST(options));
  };

  const NativeDTF = Intl.DateTimeFormat;
  const PatchedDTF = function (this: unknown, locales?: Intl.LocalesArgument, options?: Intl.DateTimeFormatOptions) {
    return new NativeDTF(locales, withIST(options));
  } as unknown as typeof Intl.DateTimeFormat;
  Object.defineProperty(PatchedDTF, 'prototype', { value: NativeDTF.prototype });
  PatchedDTF.supportedLocalesOf = NativeDTF.supportedLocalesOf.bind(NativeDTF);
  Intl.DateTimeFormat = PatchedDTF;
}
