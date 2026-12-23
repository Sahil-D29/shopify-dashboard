'use client';

import { useEffect } from 'react';
import { describeAudience, type CampaignAudience } from '@/lib/campaigns/audience-definition';
import { useSegmentFields } from '@/components/segments/segment-fields-context';
import { useSegmentOptions } from '@/components/segments/segment-options-context';

/** The audience in one sentence. Needs the segment field and option providers around it. */
export function AudienceSentence({ audience, segmentNames }: { audience: CampaignAudience; segmentNames: Record<string, string> }) {
  const { getOption } = useSegmentFields();
  const { nameOf, load } = useSegmentOptions();
  const hasConditions = [...audience.include.conditionGroups, ...audience.exclude.conditionGroups].some(group => group.conditions?.length);
  useEffect(() => { if (hasConditions) load(); }, [hasConditions, load]);
  const loaded = Object.keys(segmentNames).length > 0;
  return <>{describeAudience(audience, id => segmentNames[id] ?? (loaded ? 'a deleted segment' : '…'), { field: getOption, value: nameOf })}</>;
}
