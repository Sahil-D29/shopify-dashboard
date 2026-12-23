'use client';

import { useEffect, useMemo, useState } from 'react';
import { Check, ChevronsUpDown, Loader2, Plus, Search, X } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { cn } from '@/lib/utils';
import type { OptionKind } from '@/lib/constants/segment-fields';
import { useSegmentOptions } from './segment-options-context';

const SHOWN = 200;

/** Pick one or more of the store's own values, or type a new one where that makes sense. */
export function OptionPicker({ kind, values, onChange, allowNew = false, placeholder = 'Select…', exclude, className }: {
  kind: OptionKind;
  values: string[];
  onChange: (values: string[]) => void;
  allowNew?: boolean;
  placeholder?: string;
  exclude?: string;
  className?: string;
}) {
  const { options, loading, error, load, nameOf } = useSegmentOptions();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  // Ids need their list to show a name; plain values such as tags can wait until it is opened.
  const needsNames = values.length > 0 && !allowNew;
  useEffect(() => { if (open || needsNames) load(); }, [open, needsNames, load]);

  const term = search.trim().toLowerCase();
  const all = options(kind).filter(option => option.value !== exclude);
  const shown = useMemo(() => (term ? all.filter(option => option.label.toLowerCase().includes(term)) : all).slice(0, SHOWN), [all, term]);
  const isNew = allowNew && term && !all.some(option => option.value.toLowerCase() === term) && !values.some(value => value.toLowerCase() === term);
  const toggle = (value: string) => onChange(values.includes(value) ? values.filter(item => item !== value) : [...values, value]);

  return (
    <Popover open={open} onOpenChange={next => { setOpen(next); if (!next) setSearch(''); }}>
      <PopoverTrigger asChild>
        <div
          role="combobox"
          aria-expanded={open}
          aria-label={placeholder}
          tabIndex={0}
          onKeyDown={event => { if (event.target === event.currentTarget && (event.key === 'Enter' || event.key === ' ')) { event.preventDefault(); setOpen(true); } }}
          className={cn('flex min-h-9 cursor-pointer flex-wrap items-center gap-1 rounded-md border border-input bg-background px-2 py-1 text-sm hover:bg-muted/40', className)}
        >
          {values.length === 0 && <span className="px-1 text-muted-foreground">{placeholder}</span>}
          {values.map(value => (
            <span key={value} className="flex max-w-[220px] items-center gap-1 rounded bg-primary/10 px-2 py-0.5 text-xs font-medium text-foreground">
              <span className="truncate">{nameOf(kind, value)}</span>
              <button type="button" aria-label={`Remove ${nameOf(kind, value)}`} onClick={event => { event.stopPropagation(); toggle(value); }} className="text-muted-foreground hover:text-destructive">
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          <ChevronsUpDown className="ml-auto h-4 w-4 shrink-0 opacity-50" />
        </div>
      </PopoverTrigger>
      <PopoverContent className="w-[calc(100vw-2rem)] max-w-[320px] overflow-hidden p-0" align="start">
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input
            autoFocus
            value={search}
            onChange={event => setSearch(event.target.value)}
            onKeyDown={event => {
              if (event.key !== 'Enter' || !term) return;
              event.preventDefault();
              const exact = shown.find(option => option.label.toLowerCase() === term) ?? (allowNew ? undefined : shown[0]);
              if (exact || isNew) { toggle(exact?.value ?? search.trim()); setSearch(''); }
            }}
            placeholder={allowNew ? 'Search or type a new one…' : 'Search…'}
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
        </div>
        <div className="max-h-64 overflow-y-auto py-1">
          {isNew && (
            <button type="button" onClick={() => { toggle(search.trim()); setSearch(''); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium text-primary hover:bg-muted/50">
              <Plus className="h-4 w-4" /> Use “{search.trim()}”
            </button>
          )}
          {shown.map(option => (
            <button key={option.value} type="button" onClick={() => toggle(option.value)} className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-sm hover:bg-muted/50">
              <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', values.includes(option.value) ? 'border-primary bg-primary text-primary-foreground' : 'border-input')}>
                {values.includes(option.value) && <Check className="h-3 w-3" />}
              </span>
              <span className="min-w-0 flex-1 truncate">{option.label}</span>
              {option.count !== undefined && <span className="text-xs text-muted-foreground">{option.count.toLocaleString('en-IN')}</span>}
            </button>
          ))}
          {loading && !shown.length && (
            <p className="flex items-center justify-center gap-2 py-6 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
          )}
          {error && !shown.length && (
            <p className="px-3 py-4 text-center text-sm text-destructive">{error} <button type="button" onClick={load} className="font-medium underline">Try again</button></p>
          )}
          {!loading && !error && !shown.length && !isNew && <p className="py-6 text-center text-sm text-muted-foreground">Nothing found.</p>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
