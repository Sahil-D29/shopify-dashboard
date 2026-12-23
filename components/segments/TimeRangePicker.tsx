'use client';

import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { TimeWindow } from '@/lib/types/segment';
import { describeRangeDates, describeTimeWindow, indiaDay, isTimeWindowSet, resolveTimeRange, TIME_RANGE_MODES, type TimeRangeMode } from '@/lib/segments/time-range';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const pad = (value: number) => String(value).padStart(2, '0');

/** The days of a month, with blanks so the 1st falls under its weekday. */
function monthCells(year: number, month: number): Array<string | null> {
  const blanks = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return [...Array<null>(blanks).fill(null), ...Array.from({ length: days }, (_, i) => `${year}-${pad(month + 1)}-${pad(i + 1)}`)];
}

function Calendar({ window, onPick, pickable }: { window: TimeWindow | undefined; onPick: (day: string) => void; pickable: boolean }) {
  const today = indiaDay(Date.now());
  const range = resolveTimeRange(window);
  const first = range?.from !== undefined ? indiaDay(range.from) : undefined;
  const last = range?.to !== undefined ? indiaDay(range.to - 1) : range ? today : undefined;
  const shown = window?.from ?? last ?? today;
  const [view, setView] = useState(() => shown.slice(0, 7));
  const [year, month] = view.split('-').map(Number);
  const move = (by: number) => { const next = new Date(Date.UTC(year, month - 1 + by, 1)); setView(`${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}`); };
  return (
    <div className="w-[252px]">
      <div className="mb-2 flex items-center justify-between">
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => move(-1)} aria-label="Previous month"><ChevronLeft className="h-4 w-4" /></Button>
        <span className="text-sm font-semibold">{new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</span>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={() => move(1)} aria-label="Next month"><ChevronRight className="h-4 w-4" /></Button>
      </div>
      <div className="grid grid-cols-7 text-center">
        {WEEKDAYS.map(day => <span key={day} className="pb-1 text-[11px] text-muted-foreground">{day}</span>)}
        {monthCells(year, month - 1).map((day, i) => {
          if (!day) return <span key={`blank-${i}`} />;
          const inside = Boolean(range) && (first === undefined || day >= first) && (last === undefined || day <= last);
          const edge = day === first || (day === last && range?.to !== undefined) || day === window?.from && pickable;
          return (
            <button
              key={day}
              type="button"
              disabled={!pickable}
              aria-label={day}
              aria-pressed={inside}
              onClick={() => onPick(day)}
              className={cn('h-8 text-xs', pickable ? 'cursor-pointer hover:bg-muted' : 'cursor-default', inside && 'bg-primary/10', edge && 'rounded bg-primary font-semibold text-primary-foreground hover:bg-primary', day === today && !edge && 'font-bold text-primary')}
            >
              {Number(day.slice(8))}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** "When": any time, or one of the ranges. Nothing changes until Apply. */
export function TimeRangePicker({ value, onChange, allowAny = true, className }: {
  value: TimeWindow | undefined;
  onChange: (value: TimeWindow | undefined) => void;
  allowAny?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TimeWindow | undefined>(value);
  const mode = isTimeWindowSet(draft) ? draft.mode ?? 'last' : undefined;
  const range = resolveTimeRange(draft);
  const ready = range !== undefined && (allowAny || range !== null);

  const choose = (next: TimeRangeMode | undefined) => {
    if (!next) setDraft(undefined);
    else if (next === 'last' || next === 'exactly') setDraft({ mode: next, amount: draft?.amount || (next === 'last' ? 30 : 7), unit: draft?.unit ?? 'days' });
    else if (next === 'before' || next === 'after' || next === 'on' || next === 'between') setDraft({ mode: next, from: draft?.from, ...(next === 'between' ? { to: draft?.to } : {}) });
    else setDraft({ mode: next });
  };
  const pick = (day: string) => {
    if (!draft) return;
    if (mode !== 'between') return setDraft({ ...draft, from: day });
    // First click starts the range, the second ends it.
    if (!draft.from || draft.to) setDraft({ ...draft, from: day, to: undefined });
    else setDraft(day < draft.from ? { ...draft, from: day, to: draft.from } : { ...draft, to: day });
  };

  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setDraft(value); }}>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={cn('h-8 justify-start gap-1.5 text-xs font-normal', !value && allowAny && 'text-muted-foreground', className)}>
          <CalendarDays className="h-3.5 w-3.5 shrink-0 text-primary" />
          <span className="truncate">{value ? describeTimeWindow(value) : allowAny ? 'any time' : 'Choose dates…'}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" collisionPadding={12} className="max-h-[var(--radix-popover-content-available-height)] w-auto max-w-[calc(100vw-1.5rem)] overflow-y-auto p-0">
        <div className="flex flex-col sm:flex-row">
          <div className="grid grid-cols-2 gap-x-2 border-b p-3 sm:w-[170px] sm:grid-cols-1 sm:border-b-0 sm:border-r" role="radiogroup" aria-label="When">
            {[...(allowAny ? [{ value: undefined, label: 'Any time' }] : []), ...TIME_RANGE_MODES].map(option => (
              <button
                key={option.label}
                type="button"
                role="radio"
                aria-checked={mode === option.value}
                onClick={() => choose(option.value)}
                className={cn('flex items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-muted', mode === option.value && 'font-medium text-primary')}
              >
                <span className={cn('flex h-3.5 w-3.5 items-center justify-center rounded-full border', mode === option.value ? 'border-primary' : 'border-input')}>
                  {mode === option.value && <span className="h-1.5 w-1.5 rounded-full bg-primary" />}
                </span>
                {option.label}
              </button>
            ))}
          </div>
          <div className="space-y-3 p-4">
            {(mode === 'last' || mode === 'exactly') && (
              <div className="flex items-center gap-2 text-sm">
                <Input type="number" min={1} max={3650} value={draft?.amount || ''} aria-label="How many" onChange={event => setDraft({ ...draft!, amount: Math.min(3650, Math.max(0, Math.floor(Number(event.target.value)))) })} className="h-8 w-20" />
                <select value={draft?.unit ?? 'days'} aria-label="Unit" onChange={event => setDraft({ ...draft!, unit: event.target.value as TimeWindow['unit'] })} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
                  <option value="days">days</option>
                  <option value="weeks">weeks</option>
                  <option value="months">months</option>
                </select>
                {mode === 'exactly' && <span>ago</span>}
              </div>
            )}
            <Calendar key={mode ?? 'any'} window={draft} onPick={pick} pickable={mode === 'between' || mode === 'before' || mode === 'after' || mode === 'on'} />
            <p className="text-center text-xs text-muted-foreground" aria-live="polite">
              {mode === 'between' && draft?.from && !draft.to ? 'Now choose the last day' : describeRangeDates(draft)}
            </p>
          </div>
        </div>
        <div className="flex justify-end gap-2 border-t p-3">
          <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>Don’t apply</Button>
          <Button type="button" size="sm" disabled={!ready} onClick={() => { onChange(isTimeWindowSet(draft) ? draft : undefined); setOpen(false); }}>Apply</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}
