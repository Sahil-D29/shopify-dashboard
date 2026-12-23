'use client';

import { Hash, Plus, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SEGMENT_OPERATORS } from '@/lib/constants/segment-fields';
import { getSubFilterProperties } from '@/lib/constants/sub-filter-properties';
import { isEventField } from '@/lib/segments/evaluator';
import { NEGATIVE } from '@/lib/segments/describe';
import { dateConditionWindow } from '@/lib/segments/time-range';
import type { FrequencyQualifier, SubFilter, TimeWindow } from '@/lib/types/segment';
import { ProductSelect } from '@/components/selectors/ProductSelect';
import { AgentSelect } from '@/components/selectors/AgentSelect';
import { CollectionSelect } from '@/components/selectors/CollectionSelect';
import { FieldSelect } from './FieldSelect';
import { OptionPicker } from './OptionPicker';
import { SubFilterRow } from './SubFilterRow';
import { TimeRangePicker } from './TimeRangePicker';
import { useSegmentFields } from './segment-fields-context';

export interface ConditionValue {
  id: string;
  field: string;
  operator: string;
  value: string | number | string[] | [number, number];
  subFilters?: SubFilter[];
  subFilterOperator?: 'AND' | 'OR';
  timeWindow?: TimeWindow;
  frequency?: FrequencyQualifier;
}

/** Operators of older saved conditions that are no longer offered, so they still show what they do. */
const OLD_OPERATORS: Record<string, string> = {
  contains: 'contains the text', not_contains: 'does not contain the text', equals: 'is', not_equals: 'is not',
  starts_with: 'starts with', ends_with: 'ends with', in: 'is any of', not_in: 'is none of', is_empty: 'is empty', is_not_empty: 'is not empty',
};
const NO_VALUE = new Set(['is_empty', 'is_not_empty', 'is_true', 'is_false']);
const OPPOSITE: Record<string, string> = { equals: 'not_equals', in: 'not_in', contains: 'not_contains', is_true: 'is_false' };

const listOf = (value: ConditionValue['value']): string[] => (Array.isArray(value) ? value.map(String) : String(value ?? '').split(',').map(item => item.trim())).filter(Boolean);
const numberOf = (text: string): number | string => (text === '' ? '' : Number(text));

function CountPicker({ value, onChange }: { value: FrequencyQualifier | undefined; onChange: (value: FrequencyQualifier | undefined) => void }) {
  const text = !value ? 'any number of times'
    : value.type === 'between' ? `between ${value.count} and ${value.max ?? value.count} times`
      : `${value.type.replace('_', ' ')} ${value.count} ${value.count === 1 ? 'time' : 'times'}`;
  const number = (raw: string) => Math.max(0, Math.floor(Number(raw) || 0));
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" size="sm" className={`h-8 gap-1.5 text-xs font-normal ${value ? '' : 'text-muted-foreground'}`}>
          <Hash className="h-3.5 w-3.5 text-primary" /> {text}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto max-w-[calc(100vw-2rem)] p-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select
            aria-label="Count"
            value={value?.type ?? ''}
            onChange={event => onChange(event.target.value ? { type: event.target.value as FrequencyQualifier['type'], count: value?.count ?? 1, ...(event.target.value === 'between' ? { max: value?.max ?? (value?.count ?? 1) + 1 } : {}) } : undefined)}
            className="h-8 rounded-md border border-input bg-background px-2 text-sm"
          >
            <option value="">any number of times</option>
            <option value="at_least">at least</option>
            <option value="at_most">at most</option>
            <option value="exactly">exactly</option>
            <option value="between">between</option>
          </select>
          {value && <Input type="number" min={0} aria-label="Times" value={value.count} onChange={event => onChange({ ...value, count: number(event.target.value) })} className="h-8 w-20" />}
          {value?.type === 'between' && <>and <Input type="number" min={0} aria-label="Most times" value={value.max ?? value.count} onChange={event => onChange({ ...value, max: number(event.target.value) })} className="h-8 w-20" /></>}
          {value && 'times'}
        </div>
      </PopoverContent>
    </Popover>
  );
}

const Label = ({ children }: { children: React.ReactNode }) => <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{children}</span>;

export default function ConditionRow({ condition, onChange, onRemove, segmentId }: {
  condition: ConditionValue;
  onChange: (next: ConditionValue) => void;
  onRemove: () => void;
  /** The segment being edited: it can't refer to itself. */
  segmentId?: string;
}) {
  const { getOption, getCustomSubFilters } = useSegmentFields();
  const field = getOption(condition.field);
  const type = field?.type ?? 'text';
  const isEvent = isEventField(condition.field);
  const isList = type === 'tags' || type === 'list';
  const set = (part: Partial<ConditionValue>) => onChange({ ...condition, ...part });

  const properties = isEvent ? getCustomSubFilters(condition.field) ?? getSubFilterProperties(condition.field) : [];
  const filters = condition.subFilters ?? [];
  const addFilter = () => set({
    subFilters: [...filters, { id: crypto.randomUUID(), property: properties[0].name, operator: properties[0].type === 'number' ? 'greater_than_or_equal' : 'equals', value: '' }],
    subFilterOperator: condition.subFilterOperator ?? 'AND',
  });

  const chooseField = (next: string) => {
    const option = getOption(next);
    const nextType = option?.type ?? 'text';
    onChange({
      id: condition.id,
      field: next,
      operator: isEventField(next) ? (nextType === 'boolean' ? 'is_true' : 'equals') : SEGMENT_OPERATORS[nextType][0].value,
      value: option?.options ? [] : '',
      timeWindow: nextType === 'date' || next === 'orders_in_last_x_days' ? { mode: 'last', amount: 30, unit: 'days' } : undefined,
    });
  };

  const offered = SEGMENT_OPERATORS[type] ?? SEGMENT_OPERATORS.text;
  const operators = isEvent || type === 'date' || offered.some(item => item.value === condition.operator)
    ? offered
    : [{ value: condition.operator, label: OLD_OPERATORS[condition.operator] ?? condition.operator }, ...offered];
  const negative = NEGATIVE.has(condition.operator);

  const value = (() => {
    if (type === 'date') return null;
    if (field?.options && (isEvent || isList)) {
      if (isList && (NO_VALUE.has(condition.operator) || condition.operator.includes('contains') || condition.operator.endsWith('_with'))) {
        return NO_VALUE.has(condition.operator) ? null
          : <Input value={String(condition.value ?? '')} onChange={event => set({ value: event.target.value })} className="h-9 min-w-[180px] flex-1" />;
      }
      return (
        <OptionPicker
          kind={field.options}
          values={listOf(condition.value)}
          allowNew={field.allowNew}
          exclude={field.options === 'segments' ? segmentId : undefined}
          placeholder={isEvent ? `Any ${field.options === 'flows' ? 'form' : field.options.replace(/s$/, '')}` : 'Choose…'}
          onChange={values => set({ value: values, ...(isEvent ? { operator: negative ? 'is_false' : 'is_true' } : ['equals', 'in'].includes(condition.operator) ? { operator: 'has_any' } : ['not_equals', 'not_in'].includes(condition.operator) ? { operator: 'has_none' } : {}) })}
          className="min-w-[200px] flex-1"
        />
      );
    }
    if (NO_VALUE.has(condition.operator)) return null;
    if (type === 'number') {
      if (condition.operator === 'between') {
        const [min = '', max = ''] = Array.isArray(condition.value) ? condition.value : [];
        return (
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Input type="number" aria-label="From" value={min} onChange={event => set({ value: [numberOf(event.target.value), max] as never })} className="h-9 w-28" />
            and
            <Input type="number" aria-label="To" value={max} onChange={event => set({ value: [min, numberOf(event.target.value)] as never })} className="h-9 w-28" />
          </div>
        );
      }
      return <Input type="number" aria-label="Value" value={Array.isArray(condition.value) ? '' : condition.value} onChange={event => set({ value: numberOf(event.target.value) })} className="h-9 w-32" />;
    }
    const single = typeof condition.value === 'string' ? condition.value : listOf(condition.value).join(', ');
    const picker = { value: single, onValueChange: (next: string) => set({ value: next }), className: 'min-w-[200px] flex-1' };
    if (field?.entityType === 'product') return <ProductSelect {...picker} />;
    if (field?.entityType === 'collection') return <CollectionSelect {...picker} />;
    if (field?.entityType === 'agent') return <AgentSelect {...picker} />;
    if (condition.field === 'order_payment_method') {
      return (
        <select aria-label="Payment" value={['cod', 'prepaid'].includes(single) ? single : ''} onChange={event => set({ value: event.target.value })} className="h-9 rounded-md border border-input bg-background px-2 text-sm">
          <option value="" disabled>{single || 'Choose…'}</option>
          <option value="cod">Cash on delivery</option>
          <option value="prepaid">Prepaid</option>
        </select>
      );
    }
    return <Input value={single} onChange={event => set({ value: event.target.value })} placeholder="Enter a value…" className="h-9 min-w-[180px] flex-1" />;
  })();

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
      <div className="flex items-start gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          {isEvent && (
            <Select
              value={negative ? 'not' : 'did'}
              onValueChange={next => {
                const positive = Object.keys(OPPOSITE).find(key => OPPOSITE[key] === condition.operator) ?? condition.operator;
                set({ operator: next === 'not' ? OPPOSITE[positive] ?? 'not_equals' : positive });
              }}
            >
              <SelectTrigger className="h-9 w-[105px] font-medium" aria-label="Did or did not"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="did">Did</SelectItem>
                <SelectItem value="not">Did not</SelectItem>
              </SelectContent>
            </Select>
          )}
          <FieldSelect value={condition.field} onValueChange={chooseField} className="h-9 min-w-[200px] flex-1 sm:max-w-[320px]" />
          {!isEvent && type !== 'date' && (
            <Select
              value={condition.operator}
              onValueChange={operator => {
                const wasList = Array.isArray(condition.value);
                const wantsList = operator === 'between' || operator.startsWith('has_');
                set({ operator, ...(wasList !== wantsList && !NO_VALUE.has(operator) ? { value: wantsList ? (operator === 'between' ? ([] as never) : listOf(condition.value)) : '' } : {}) });
              }}
            >
              <SelectTrigger className="h-9 w-auto min-w-[110px]" aria-label="Condition"><SelectValue /></SelectTrigger>
              <SelectContent>{operators.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
            </Select>
          )}
          {type === 'date' && (
            <>
              <Select value={negative ? 'not_in_range' : 'in_range'} onValueChange={operator => set({ operator, value: '', timeWindow: dateConditionWindow(condition) })}>
                <SelectTrigger className="h-9 w-[90px]" aria-label="Condition"><SelectValue /></SelectTrigger>
                <SelectContent>{SEGMENT_OPERATORS.date.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
              </Select>
              <TimeRangePicker allowAny={false} value={dateConditionWindow(condition)} onChange={timeWindow => set({ operator: negative ? 'not_in_range' : 'in_range', value: '', timeWindow })} className="h-9" />
            </>
          )}
          {value}
        </div>
        <Button type="button" variant="ghost" size="icon" onClick={onRemove} className="h-9 w-9 shrink-0 text-muted-foreground hover:text-destructive" aria-label="Remove condition"><Trash2 className="h-4 w-4" /></Button>
      </div>

      {(isEvent || (type !== 'date' && field?.supportsTimeWindow)) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {isEvent && <div className="flex items-center gap-2"><Label>Count</Label><CountPicker value={condition.frequency} onChange={frequency => set({ frequency })} /></div>}
          <div className="flex items-center gap-2">
            <Label>When</Label>
            <TimeRangePicker value={condition.timeWindow} onChange={timeWindow => set({ timeWindow })} />
            {condition.field === 'orders_in_last_x_days' && !condition.timeWindow && <span className="text-xs text-muted-foreground">Counts the last 365 days until you choose.</span>}
          </div>
          {properties.length > 0 && (
            <div className="flex items-center gap-2">
              <Label>Where</Label>
              <Button type="button" variant="outline" size="sm" onClick={addFilter} className="h-8 gap-1 text-xs font-normal"><Plus className="h-3.5 w-3.5 text-primary" /> {filters.length ? 'Add another' : 'Add a filter'}</Button>
              {filters.length > 1 && (
                <select aria-label="Match filters" value={condition.subFilterOperator ?? 'AND'} onChange={event => set({ subFilterOperator: event.target.value as 'AND' | 'OR' })} className="h-8 rounded-md border border-input bg-background px-2 text-xs">
                  <option value="AND">all match</option>
                  <option value="OR">any matches</option>
                </select>
              )}
            </div>
          )}
        </div>
      )}

      {filters.length > 0 && (
        <div className="space-y-1 border-t border-border pt-2">
          {filters.map(filter => (
            <SubFilterRow
              key={filter.id}
              subFilter={filter}
              availableProperties={properties}
              onChange={next => set({ subFilters: filters.map(item => (item.id === filter.id ? next : item)) })}
              onRemove={() => set({ subFilters: filters.filter(item => item.id !== filter.id) })}
            />
          ))}
        </div>
      )}
    </div>
  );
}
