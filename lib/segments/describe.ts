import type { SubFilter } from '@/lib/types/segment';
import { SEGMENT_FIELD_OPTIONS, type OptionKind, type SegmentFieldOption } from '@/lib/constants/segment-fields';
import { SUB_FILTER_PROPERTIES } from '@/lib/constants/sub-filter-properties';
import { groupsJoinWith, isEventField } from './evaluator';
import { dateConditionWindow, describeTimeWindow, isTimeWindowSet } from './time-range';

/** Plain-language wording for conditions, used by the segment pages and campaigns. */
interface Describable {
  field: string;
  operator: string;
  value?: unknown;
  subFilters?: SubFilter[];
  subFilterOperator?: string;
  timeWindow?: Parameters<typeof describeTimeWindow>[0];
  frequency?: { type?: string; count?: number; max?: number };
}
interface DescribableGroup { groupOperator: string; joinOperator?: string; conditions: Describable[] }

export interface Names {
  field?: (field: string) => SegmentFieldOption | undefined;
  value?: (kind: OptionKind | undefined, value: string) => string;
}

export const NEGATIVE = new Set(['is_false', 'not_equals', 'not_in', 'not_contains', 'has_none', 'not_in_range']);

const OPERATORS: Record<string, string> = {
  equals: 'is', not_equals: 'is not', contains: 'contains', not_contains: 'does not contain', starts_with: 'starts with', ends_with: 'ends with',
  greater_than: 'is more than', less_than: 'is less than', greater_than_or_equal: 'is at least', less_than_or_equal: 'is at most', between: 'is between',
  is_empty: 'is empty', is_not_empty: 'is not empty', in: 'is one of', not_in: 'is not one of',
  has_any: 'is any of', has_all: 'has all of', has_none: 'is none of',
};

const list = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter(item => item !== undefined && item !== null && String(item).trim() !== '').map(String);

function describeFilter(filter: SubFilter): string {
  const property = SUB_FILTER_PROPERTIES.find(item => item.name === filter.property);
  const value = property?.staticOptions?.find(option => option.value === String(filter.value))?.label ?? list(filter.value).join(' and ');
  return `${(property?.label ?? filter.property.replace(/_/g, ' ')).toLowerCase()} ${OPERATORS[filter.operator] ?? filter.operator}${value && !/empty/.test(filter.operator) ? ` ${value}` : ''}`;
}

export function describeCondition(condition: Describable, names: Names = {}): string {
  const field = names.field?.(condition.field) ?? SEGMENT_FIELD_OPTIONS.find(option => option.value === condition.field);
  const label = field?.label ?? condition.field.replace(/^(custom_event|contact_field):/, '').replace(/_/g, ' ');
  const values = list(condition.value).map(value => names.value?.(field?.options, value) ?? value);
  const when = isTimeWindowSet(condition.timeWindow) ? ` ${describeTimeWindow(condition.timeWindow)}` : '';

  if (isEventField(condition.field)) {
    const frequency = condition.frequency;
    const times = frequency?.type
      ? `, ${frequency.type.replace('_', ' ')} ${frequency.count}${frequency.type === 'between' ? ` and ${frequency.max ?? frequency.count}` : ''} ${frequency.count === 1 && frequency.type !== 'between' ? 'time' : 'times'}`
      : '';
    const filters = (condition.subFilters ?? []).filter(filter => /empty/.test(filter.operator) || list(filter.value).length).map(describeFilter);
    return `${NEGATIVE.has(condition.operator) ? 'did not' : 'did'}: ${label}${values.length ? ` (${values.join(', ')})` : ''}${when}${times}${filters.length ? `, where ${filters.join(condition.subFilterOperator === 'OR' ? ' or ' : ' and ')}` : ''}`;
  }
  if (field?.type === 'date') {
    const window = dateConditionWindow(condition as never);
    return `${label} is ${NEGATIVE.has(condition.operator) ? 'not ' : ''}${describeTimeWindow(window)}`;
  }
  if (condition.operator === 'is_true' || condition.operator === 'is_false') return `${label}: ${condition.operator === 'is_true' ? 'yes' : 'no'}`;
  if (condition.operator === 'is_empty' || condition.operator === 'is_not_empty') return `${label} ${OPERATORS[condition.operator]}`;
  const joined = condition.operator === 'between' ? values.join(' and ') : values.join(', ');
  return `${label}${when} ${OPERATORS[condition.operator] ?? condition.operator} ${joined || '…'}`;
}

export function describeGroups(groups: DescribableGroup[], names: Names = {}): string {
  const filled = groups.filter(group => group.conditions?.length);
  const parts = filled.map(group => {
    const text = group.conditions.map(condition => describeCondition(condition, names)).join(group.groupOperator === 'OR' ? ' OR ' : ' AND ');
    return filled.length > 1 && group.conditions.length > 1 ? `(${text})` : text;
  });
  return parts.join(` ${groupsJoinWith(filled)} `);
}
