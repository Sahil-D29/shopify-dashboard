'use client';

import { useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { CampaignAudience } from '@/lib/campaigns/audience-definition';
import { AudienceSentence } from './AudienceSentence';
import { PeopleDialog } from './PeopleDialog';
import type { AudienceCount } from './useAudienceCheck';

const number = (value: number) => value.toLocaleString('en-IN');

/** How the final number comes about: matched, minus everyone left out. */
export function AudienceCounts({ audience, count, segmentNames }: { audience: CampaignAudience; count: AudienceCount; segmentNames: Record<string, string> }) {
  const [open, setOpen] = useState(false);
  const { result, error, problem, retry } = count;
  const lines: Array<[string, number]> = result ? ([
    ['Excluded', result.excluded],
    ['Tried in the earlier campaign', result.alreadySent],
    ['Opted out', result.optedOut],
    ['No valid number', result.noPhone],
    ['Repeated number', result.duplicates],
    ['Over the limit', result.overLimit],
  ] as Array<[string, number]>).filter(([, value]) => value > 0) : [];
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5" aria-live="polite">
      <h4 className="mb-3 flex items-center gap-2 font-semibold text-gray-900"><Users className="h-5 w-5 text-blue-600" /> Audience</h4>
      <p className="mb-4 break-words text-sm text-gray-600"><AudienceSentence audience={audience} segmentNames={segmentNames} /></p>
      {problem ? <p className="rounded-lg bg-gray-50 p-3 text-sm text-gray-600">{problem}</p>
        : error ? (
          <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{error} <button type="button" onClick={retry} className="font-medium underline">Count again</button></div>
        ) : !result ? (
          <p className="flex items-center gap-2 text-sm text-gray-600"><Loader2 className="h-4 w-4 animate-spin" /> Counting… this can take half a minute.</p>
        ) : (
          <>
            <dl className="space-y-1.5 text-sm">
              <div className="flex justify-between"><dt className="text-gray-600">Matched</dt><dd className="font-medium">{number(result.matched)}</dd></div>
              {lines.map(([label, value]) => <div key={label} className="flex justify-between text-gray-500"><dt>{label}</dt><dd>− {number(value)}</dd></div>)}
              <div className="flex items-baseline justify-between border-t border-gray-200 pt-2"><dt className="font-semibold text-gray-900">Will be messaged</dt><dd className="text-2xl font-bold text-blue-600">{number(result.willSend)}</dd></div>
            </dl>
            <Button type="button" variant="outline" size="sm" className="mt-4 w-full" onClick={() => setOpen(true)}>See the people</Button>
            {open && <PeopleDialog audience={audience} willSend={result.willSend} open={open} onOpenChange={setOpen} />}
          </>
        )}
    </div>
  );
}
