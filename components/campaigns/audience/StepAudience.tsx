'use client';

import { useState } from 'react';
import { Check, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import SegmentBuilder from '@/components/segments/SegmentBuilder';
import { ConditionGroupsEditor, createEmptyGroup, hasConditions, missingIn, type Group } from '@/components/segments/ConditionGroupsEditor';
import { includedParts, type CampaignAudience } from '@/lib/campaigns/audience-definition';
import type { CustomerSegment, SegmentGroup } from '@/lib/types/segment';
import { AudienceCounts } from './AudienceCounts';
import { NumbersInput } from './NumbersInput';
import type { AudienceCount } from './useAudienceCheck';

const Card = ({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) => (
  <section className="rounded-xl border border-gray-200 bg-white p-5">
    <h4 className="font-semibold text-gray-900">{title}</h4>
    {hint && <p className="mt-0.5 text-sm text-gray-500">{hint}</p>}
    <div className="mt-4 space-y-4">{children}</div>
  </section>
);

function SegmentList({ segments, loading, chosen, onChange, label }: { segments: CustomerSegment[]; loading: boolean; chosen: string[]; onChange: (ids: string[]) => void; label: string }) {
  const [search, setSearch] = useState('');
  const shown = segments.filter(segment => segment.name.toLowerCase().includes(search.trim().toLowerCase()));
  if (loading) return <p className="py-6 text-center text-sm text-gray-500">Loading segments…</p>;
  if (!segments.length) return <p className="py-6 text-center text-sm text-gray-500">No saved segments yet. Use conditions instead.</p>;
  return (
    <div className="overflow-hidden rounded-lg border border-gray-200">
      {segments.length > 6 && (
        <div className="flex items-center gap-2 border-b border-gray-200 px-3">
          <Search className="h-4 w-4 text-gray-400" />
          <input value={search} onChange={event => setSearch(event.target.value)} aria-label={`Search: ${label}`} placeholder="Search segments" className="h-10 flex-1 bg-transparent text-sm outline-none" />
        </div>
      )}
      <ul className="max-h-60 divide-y divide-gray-100 overflow-y-auto" aria-label={label}>
        {shown.map(segment => {
          const on = chosen.includes(segment.id);
          return (
            <li key={segment.id}>
              <button type="button" role="checkbox" aria-checked={on} onClick={() => onChange(on ? chosen.filter(id => id !== segment.id) : [...chosen, segment.id])} className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-gray-50 ${on ? 'bg-blue-50 hover:bg-blue-50' : ''}`}>
                <span className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${on ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300'}`}>{on && <Check className="h-3 w-3" />}</span>
                <span className="min-w-0 flex-1 truncate text-gray-900">{segment.name}</span>
                <span className="text-xs text-gray-500">{(segment.customerCount ?? 0).toLocaleString('en-IN')}</span>
              </button>
            </li>
          );
        })}
        {!shown.length && <li className="py-6 text-center text-sm text-gray-500">Nothing found.</li>}
      </ul>
    </div>
  );
}

function Conditions({ groups, onChange }: { groups: SegmentGroup[]; onChange: (groups: SegmentGroup[]) => void }) {
  const [empty] = useState(createEmptyGroup);
  return <ConditionGroupsEditor groups={groups.length ? (groups as unknown as Group[]) : [empty]} onChange={next => onChange(next as unknown as SegmentGroup[])} />;
}

export function StepAudience({ audience, onChange, count, segments, loadingSegments, onSegmentsChanged }: {
  audience: CampaignAudience;
  onChange: (audience: CampaignAudience) => void;
  count: AudienceCount;
  segments: CustomerSegment[];
  loadingSegments: boolean;
  onSegmentsChanged: () => void;
}) {
  const { include, exclude } = audience;
  const included = hasConditions(include.conditionGroups as unknown as Group[]);
  const excluded = hasConditions(exclude.conditionGroups as unknown as Group[]);
  const [tab, setTab] = useState<'segments' | 'conditions' | 'numbers'>(include.segmentIds.length ? 'segments' : included ? 'conditions' : include.numbers.length ? 'numbers' : 'segments');
  const [excludeConditions, setExcludeConditions] = useState(excluded);
  const [saving, setSaving] = useState(false);
  const setInclude = (part: Partial<CampaignAudience['include']>) => onChange({ ...audience, include: { ...include, ...part } });
  const setExclude = (part: Partial<CampaignAudience['exclude']>) => onChange({ ...audience, exclude: { ...exclude, ...part } });
  const names = Object.fromEntries(segments.map(segment => [segment.id, segment.name]));
  const conditionCount = include.conditionGroups.reduce((sum, group) => sum + (group.conditions?.length ?? 0), 0);
  const tabs = [
    { id: 'segments', label: 'Segments', used: include.segmentIds.length },
    { id: 'conditions', label: 'Conditions', used: conditionCount },
    { id: 'numbers', label: 'Numbers', used: include.numbers.length },
  ] as const;

  return (
    <div className="mx-auto max-w-6xl">
      <h3 className="mb-5 text-xl font-bold text-gray-900">Select Your Audience</h3>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          <Card title="Send to" hint="Use one, or combine them.">
            <div className="flex flex-wrap gap-1 border-b border-gray-200" role="tablist" aria-label="Send to">
              {tabs.map(item => (
                <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${tab === item.id ? 'border-blue-600 text-blue-600' : 'border-transparent text-gray-500 hover:text-gray-800'}`}>
                  {item.label}{item.used > 0 && <span className="ml-1.5 rounded-full bg-blue-100 px-1.5 text-xs text-blue-700">{item.used.toLocaleString('en-IN')}</span>}
                </button>
              ))}
            </div>
            <div className={tab === 'segments' ? '' : 'hidden'}>
              <SegmentList label="Segments to send to" segments={segments} loading={loadingSegments} chosen={include.segmentIds} onChange={segmentIds => setInclude({ segmentIds })} />
            </div>
            <div className={tab === 'conditions' ? 'space-y-3' : 'hidden'}>
              <p className="text-sm text-gray-500">Used for this campaign only. Nothing is saved to Segments.</p>
              <Conditions groups={include.conditionGroups} onChange={conditionGroups => setInclude({ conditionGroups })} />
              {included && !missingIn(include.conditionGroups as unknown as Group[]) && <button type="button" onClick={() => setSaving(true)} className="text-sm font-medium text-blue-600 hover:underline">Save as a segment to use again</button>}
            </div>
            <div className={tab === 'numbers' ? '' : 'hidden'}>
              <NumbersInput numbers={include.numbers} onChange={numbers => setInclude({ numbers })} />
            </div>
            {includedParts(audience) > 1 && (
              <fieldset className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-lg bg-blue-50 p-3 text-sm text-gray-800">
                <legend className="sr-only">Combine</legend>
                <label className="flex items-center gap-2"><input type="radio" name="audience-match" checked={include.match === 'any'} onChange={() => setInclude({ match: 'any' })} /> Anyone in <strong>any</strong> of these</label>
                <label className="flex items-center gap-2"><input type="radio" name="audience-match" checked={include.match === 'all'} onChange={() => setInclude({ match: 'all' })} /> Only people in <strong>all</strong> of these</label>
              </fieldset>
            )}
          </Card>

          <Card title="Don’t send to" hint="These people are left out, even if they match above.">
            <SegmentList label="Segments to leave out" segments={segments} loading={loadingSegments} chosen={exclude.segmentIds} onChange={segmentIds => setExclude({ segmentIds })} />
            {excludeConditions
              ? <Conditions groups={exclude.conditionGroups} onChange={conditionGroups => setExclude({ conditionGroups })} />
              : <Button type="button" variant="outline" size="sm" onClick={() => setExcludeConditions(true)}>Leave out by conditions</Button>}
          </Card>

          <Card title="Limit" hint="Try a smaller group first. You can send to the rest afterwards.">
            <div className="flex flex-wrap items-center gap-2 text-sm text-gray-800">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={audience.limit !== undefined} onChange={event => onChange({ ...audience, limit: event.target.checked ? 500 : undefined, seed: event.target.checked ? audience.seed ?? crypto.randomUUID() : undefined })} />
                Send to only
              </label>
              <Input type="number" min={1} aria-label="How many people" disabled={audience.limit === undefined} value={audience.limit || ''} placeholder="500" onChange={event => onChange({ ...audience, limit: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} className="h-9 w-28" />
              people, picked at random
            </div>
          </Card>
        </div>
        <div className="lg:sticky lg:top-4"><AudienceCounts audience={audience} count={count} segmentNames={names} /></div>
      </div>

      <Dialog open={saving} onOpenChange={setSaving}>
        <DialogContent className="max-h-[85vh] max-w-4xl overflow-y-auto">
          <DialogHeader><DialogTitle>Save as a segment</DialogTitle></DialogHeader>
          {saving && (
            <SegmentBuilder
              initialGroups={include.conditionGroups as never}
              onSaved={segment => {
                setInclude({ segmentIds: [...new Set([...include.segmentIds, segment.id])], conditionGroups: [] });
                onSegmentsChanged();
                setTab('segments');
                setSaving(false);
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
