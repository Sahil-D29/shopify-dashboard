import type { SegmentGroup } from '@/lib/types/segment';
import { incompleteCondition } from '@/lib/segments/evaluator';
import { describeGroups, type Names } from '@/lib/segments/describe';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

/** Who a campaign goes to. Saved with the campaign and worked out again each time it is sent. */
export interface CampaignAudience {
  include: {
    segmentIds: string[];
    /** Several segments, conditions and numbers together: people in any of them, or only people in all. */
    match: 'any' | 'all';
    conditionGroups: SegmentGroup[];
    numbers: string[];
  };
  exclude: { segmentIds: string[]; conditionGroups: SegmentGroup[] };
  /** Send to this many people at most. */
  limit?: number;
  /** Decides which people a limit picks, so the preview and the send agree. */
  seed?: string;
  /** "Send to the rest": leave out everyone these campaigns already tried. */
  notInCampaignIds: string[];
}

export const MAX_NUMBERS = 50_000;

export const emptyAudience = (): CampaignAudience => ({
  include: { segmentIds: [], match: 'any', conditionGroups: [], numbers: [] },
  exclude: { segmentIds: [], conditionGroups: [] },
  notInCampaignIds: [],
});

const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
const ids = (value: unknown): string[] => (Array.isArray(value) ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id !== ''))] : []);
const filled = (value: unknown): SegmentGroup[] =>
  (Array.isArray(value) ? value : []).filter(group => Array.isArray(object(group).conditions) && (object(group).conditions as unknown[]).length > 0) as SegmentGroup[];

/** Reads a stored or submitted audience. Throws when it isn't one, so it can never quietly mean "everyone". */
export function parseAudience(value: unknown): CampaignAudience {
  const raw = object(value);
  if (!raw.include || typeof raw.include !== 'object') throw new Error('The campaign audience is not valid. Choose who to send to again.');
  const include = object(raw.include);
  const exclude = object(raw.exclude);
  const numbers = [...new Set(ids(include.numbers).filter(isValidPhone).map(normalizePhone))];
  if (numbers.length > MAX_NUMBERS) throw new Error(`A campaign can hold up to ${MAX_NUMBERS.toLocaleString('en-IN')} pasted numbers.`);
  if (raw.limit !== undefined && raw.limit !== null && !(Number.isInteger(raw.limit) && Number(raw.limit) > 0)) throw new Error('Enter how many people to send to, or turn the limit off.');
  return {
    include: { segmentIds: ids(include.segmentIds), match: include.match === 'all' ? 'all' : 'any', conditionGroups: filled(include.conditionGroups), numbers },
    exclude: { segmentIds: ids(exclude.segmentIds), conditionGroups: filled(exclude.conditionGroups) },
    ...(raw.limit ? { limit: Number(raw.limit) } : {}),
    ...(typeof raw.seed === 'string' ? { seed: raw.seed.slice(0, 64) } : {}),
    notInCampaignIds: ids(raw.notInCampaignIds),
  };
}

/** A campaign's audience. Campaigns made before this existed go to people in all of their segments. */
export function audienceOf(campaign: { audience?: unknown; segmentIds?: string[] | null; segmentId?: string | null }): CampaignAudience {
  if (campaign.audience !== undefined && campaign.audience !== null) return parseAudience(campaign.audience);
  const audience = emptyAudience();
  audience.include.segmentIds = campaign.segmentIds?.length ? campaign.segmentIds : campaign.segmentId ? [campaign.segmentId] : [];
  audience.include.match = 'all';
  return audience;
}

/** How many kinds of people were chosen; the any/all switch matters from two. */
export const includedParts = ({ include }: CampaignAudience): number =>
  include.segmentIds.length + (filled(include.conditionGroups).length ? 1 : 0) + (include.numbers.length ? 1 : 0);

/** What still has to be chosen or finished before this can be counted or sent, or null. */
export function audienceProblem(audience: CampaignAudience): string | null {
  const unfinished = incompleteCondition(filled(audience.include.conditionGroups)) ?? incompleteCondition(filled(audience.exclude.conditionGroups));
  if (unfinished) return unfinished;
  if (!includedParts(audience)) return 'Choose who to send to: a segment, conditions or numbers.';
  if (audience.limit !== undefined && !(audience.limit > 0)) return 'Enter how many people to send to, or turn the limit off.';
  return null;
}

/** One plain sentence, for example "VIP or Diwali buyers, except Abandoned checkout, first 500 people". */
export function describeAudience(audience: CampaignAudience, segmentName: (id: string) => string, names: Names = {}): string {
  const say = (part: { segmentIds: string[]; conditionGroups: SegmentGroup[]; numbers?: string[] }, joint: string) => [
    ...part.segmentIds.map(id => `“${segmentName(id)}”`),
    ...(filled(part.conditionGroups).length ? [`people where ${describeGroups(filled(part.conditionGroups), names)}`] : []),
    ...(part.numbers?.length ? [`${part.numbers.length.toLocaleString('en-IN')} pasted ${part.numbers.length === 1 ? 'number' : 'numbers'}`] : []),
  ].join(joint);
  const include = say(audience.include, audience.include.match === 'all' ? ' and also in ' : ' or ');
  const exclude = say(audience.exclude, ' or ');
  return [
    include || 'Nobody chosen yet',
    ...(exclude ? [`except ${exclude}`] : []),
    ...(audience.notInCampaignIds.length ? ['only people the earlier campaign has not tried'] : []),
    ...(audience.limit ? [`up to ${audience.limit.toLocaleString('en-IN')} ${audience.limit === 1 ? 'person' : 'people'}`] : []),
  ].join(', ');
}
