'use client';

import { Copy, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { groupsJoinWith, incompleteCondition } from '@/lib/segments/evaluator';
import type { SegmentGroup } from '@/lib/types/segment';
import ConditionRow, { type ConditionValue } from './ConditionRow';

export type Group = {
  id: string;
  groupOperator: 'AND' | 'OR';
  joinOperator?: 'AND' | 'OR';
  conditions: ConditionValue[];
};

export const createEmptyGroup = (): Group => ({ id: crypto.randomUUID(), groupOperator: 'AND', conditions: [] });
const newCondition = (): ConditionValue => ({ id: crypto.randomUUID(), field: 'customer_tags', operator: 'has_any', value: [] });

export const hasConditions = (groups: Group[]) => groups.some(group => group.conditions.length > 0);
/** What the user still has to fill in, or null. */
export const missingIn = (groups: Group[]) => incompleteCondition(groups as unknown as SegmentGroup[]);

function AndOr({ value, onChange, label }: { value: 'AND' | 'OR'; onChange: (value: 'AND' | 'OR') => void; label: string }) {
  return (
    <div className="inline-flex rounded-md border border-border bg-card p-0.5" role="group" aria-label={label}>
      {(['AND', 'OR'] as const).map(option => (
        <button key={option} type="button" aria-pressed={value === option} onClick={() => onChange(option)} className={`rounded px-2.5 py-0.5 text-xs font-semibold ${value === option ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground'}`}>{option}</button>
      ))}
    </div>
  );
}

/** Groups of conditions. Used by the segment pages and by campaigns. */
export function ConditionGroupsEditor({ groups, onChange, segmentId }: { groups: Group[]; onChange: (groups: Group[]) => void; segmentId?: string }) {
  const join = groupsJoinWith(groups);
  const update = (id: string, change: (group: Group) => Group) => onChange(groups.map(group => (group.id === id ? change(group) : group)));
  const copy = (group: Group): Group => ({
    ...group,
    id: crypto.randomUUID(),
    conditions: group.conditions.map(condition => ({ ...condition, id: crypto.randomUUID(), subFilters: condition.subFilters?.map(filter => ({ ...filter, id: crypto.randomUUID() })) })),
  });
  const addGroup = (group: Group) => onChange([...groups, { ...group, joinOperator: join }]);

  return (
    <div className="space-y-3">
      {groups.map((group, index) => (
        <div key={group.id}>
          {index > 0 && (
            <div className="flex items-center gap-3 pb-3">
              <div className="h-px flex-1 bg-border" />
              <AndOr label="Join groups with" value={join} onChange={joinOperator => onChange(groups.map(item => ({ ...item, joinOperator })))} />
              <div className="h-px flex-1 bg-border" />
            </div>
          )}
          <div className="space-y-2 rounded-xl border border-border bg-muted/30 p-3">
            {(groups.length > 1 || group.conditions.length > 0) && (
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">Group {index + 1}</span>
                <div className="flex items-center gap-1">
                  {group.conditions.length > 0 && <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground" aria-label="Copy group" title="Copy group" onClick={() => addGroup(copy(group))}><Copy className="h-3.5 w-3.5" /></Button>}
                  {groups.length > 1 && <Button type="button" variant="ghost" size="icon" className="h-7 w-7 text-muted-foreground hover:text-destructive" aria-label="Remove group" title="Remove group" onClick={() => onChange(groups.filter(item => item.id !== group.id))}><Trash2 className="h-3.5 w-3.5" /></Button>}
                </div>
              </div>
            )}
            {group.conditions.map((condition, i) => (
              <div key={condition.id} className="space-y-2">
                {i > 0 && <AndOr label="Join conditions with" value={group.groupOperator} onChange={groupOperator => update(group.id, item => ({ ...item, groupOperator }))} />}
                <ConditionRow
                  condition={condition}
                  segmentId={segmentId}
                  onChange={next => update(group.id, item => ({ ...item, conditions: item.conditions.map(old => (old.id === condition.id ? next : old)) }))}
                  onRemove={() => update(group.id, item => ({ ...item, conditions: item.conditions.filter(old => old.id !== condition.id) }))}
                />
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="h-9 text-xs" onClick={() => update(group.id, item => ({ ...item, conditions: [...item.conditions, newCondition()] }))}>
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add condition
            </Button>
          </div>
        </div>
      ))}
      {hasConditions(groups) && (
        <Button type="button" variant="ghost" size="sm" className="text-xs" onClick={() => addGroup(createEmptyGroup())}><Plus className="mr-1.5 h-3.5 w-3.5" /> Add group</Button>
      )}
    </div>
  );
}
