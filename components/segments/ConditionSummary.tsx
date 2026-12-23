'use client';

import { FileText } from 'lucide-react';
import { describeGroups } from '@/lib/segments/describe';
import type { Group } from './ConditionGroupsEditor';
import { useSegmentFields } from './segment-fields-context';
import { useSegmentOptions } from './segment-options-context';

export function ConditionSummary({ groups }: { groups: Group[] }) {
  const { getOption } = useSegmentFields();
  const { nameOf } = useSegmentOptions();
  const summary = describeGroups(groups, { field: getOption, value: nameOf });
  if (!summary) return null;
  return (
    <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 px-4 py-3">
      <FileText className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
      <p className="min-w-0 break-words text-sm text-foreground/80">People where <span className="font-medium">{summary}</span></p>
    </div>
  );
}
