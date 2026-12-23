import { prisma } from '@/lib/prisma';
import type { ShopifyClient } from '@/lib/shopify/api-helper';
import type { SegmentGroup } from '@/lib/types/segment';
import { loadPeople, personKeys, type AudiencePerson } from '@/lib/segments/data';
import { hasUnsupportedRules, matchPeople, matchSegment, needsShopifyCustomers } from '@/lib/utils/segment-stats';
import { issue, SendValidationError } from '@/lib/whatsapp/issues';
import { loadOptedOutPhones, personPhone, splitAudience } from './audience';
import { audienceProblem, type CampaignAudience } from './audience-definition';

export interface ResolvedAudience {
  /** People who matched "send to", before anyone was left out. */
  matched: number;
  /** Everyone left after the exclusions, whether or not they can be messaged. */
  people: AudiencePerson[];
  recipients: AudiencePerson[];
  excluded: AudiencePerson[];
  alreadySent: AudiencePerson[];
  optedOut: AudiencePerson[];
  noPhone: AudiencePerson[];
  duplicates: AudiencePerson[];
  overLimit: AudiencePerson[];
}

const stop = (code: string, message: string, action: string, href?: string) =>
  new SendValidationError([{ ...issue(code, message, 'segmentIds'), action, ...(href ? { href } : {}) }]);

const groupsOf = (filters: unknown): SegmentGroup[] => {
  const groups = (filters as { conditionGroups?: unknown } | null)?.conditionGroups;
  return Array.isArray(groups) ? (groups as SegmentGroup[]) : [];
};

/** A fixed shuffle: the same seed and person always give the same place in line. */
function place(seed: string, person: AudiencePerson): number {
  let hash = 0x811c9dc5;
  for (const char of `${seed}:${personPhone(person) || person.id}`) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return (hash ^ (hash >>> 16)) >>> 0;
}
const shuffled = (people: AudiencePerson[], seed: string): AudiencePerson[] =>
  people.map(person => ({ person, at: place(seed, person) })).sort((a, b) => a.at - b.at || String(a.person.id).localeCompare(String(b.person.id))).map(({ person }) => person);

/**
 * Works out who a campaign goes to. The count, the people list and the send all use this. Anything
 * that cannot be worked out throws: a missing exclusion must stop the send, not widen it.
 */
export async function resolveCampaignAudience({ client, storeId, audience, fresh = false, done }: {
  client: ShopifyClient;
  storeId: string;
  audience: CampaignAudience;
  fresh?: boolean;
  /** Ids this campaign has already tried, when it continues after a pause. They count towards the limit. */
  done?: Set<string>;
}): Promise<ResolvedAudience> {
  const problem = audienceProblem(audience);
  if (problem) throw stop('SEGMENT_REQUIRED', problem, 'Review the campaign audience.');
  const { include, exclude } = audience;

  const segmentIds = [...new Set([...include.segmentIds, ...exclude.segmentIds])];
  const segments = segmentIds.length ? await prisma.segment.findMany({ where: { id: { in: segmentIds }, storeId } }) : [];
  if (segments.length !== segmentIds.length) throw stop('SEGMENT_NOT_FOUND', 'A selected segment is unavailable in this store.', 'Select your audience again.');
  for (const segment of segments) {
    if (hasUnsupportedRules(groupsOf(segment.filters))) {
      throw stop('SEGMENT_OUTDATED', `The segment "${segment.name}" uses an old event rule that no longer works, so it would reach the wrong people.`, 'Open the segment, set its conditions again and save it.', '/segments');
    }
  }

  const rules = [...segments.map(segment => groupsOf(segment.filters)), ...[include.conditionGroups, exclude.conditionGroups].filter(groups => groups.length)];
  const { people, shopifyError } = await loadPeople(storeId, client, { needShopify: rules.some(needsShopifyCustomers), fresh });
  if (shopifyError) throw stop('AUDIENCE_UNAVAILABLE', 'The selected audience could not be verified against Shopify.', 'Check your Shopify connection in Settings, then recheck the audience.', '/settings');

  // A pasted number is the person we already know, or a new one with only a number.
  const pasted = new Set<AudiencePerson>();
  if (include.numbers.length) {
    const byPhone = new Map<string, AudiencePerson>();
    for (const person of people) if (personPhone(person) && !byPhone.has(personPhone(person))) byPhone.set(personPhone(person), person);
    for (const number of include.numbers) {
      let person = byPhone.get(number);
      if (!person) {
        const at = new Date().toISOString();
        person = {
          id: `phone_${number}` as unknown as number, email: null, first_name: null, last_name: null, phone: number, created_at: at, updated_at: at,
          orders_count: 0, total_spent: '0', state: 'enabled', verified_email: false, tags: '', __eventKeys: [`phone_${number}`],
        };
        people.push(person);
      }
      pasted.add(person);
    }
  }

  const options = { storeId, client, fresh };
  const inSegment = (id: string) => matchSegment(people, segments.find(segment => segment.id === id)!, options);
  let parts: AudiencePerson[][];
  let excludedBy: AudiencePerson[][];
  try {
    [parts, excludedBy] = await Promise.all([
      Promise.all([...include.segmentIds.map(inSegment), ...(include.conditionGroups.length ? [matchPeople(people, include.conditionGroups, options)] : [])]),
      Promise.all([...exclude.segmentIds.map(inSegment), ...(exclude.conditionGroups.length ? [matchPeople(people, exclude.conditionGroups, options)] : [])]),
    ]);
  } catch (error) {
    throw stop('AUDIENCE_UNAVAILABLE', `The audience could not be worked out. ${error instanceof Error ? error.message : String(error)}`, 'Review the audience, then try again.');
  }
  const sets: Array<Set<AudiencePerson>> = [...parts.map(part => new Set(part)), ...(pasted.size ? [pasted] : [])];
  const included = people.filter(person => (include.match === 'all' ? sets.every(set => set.has(person)) : sets.some(set => set.has(person))));

  // Someone left out stays out under every record that has their number.
  const without = (list: AudiencePerson[], out: Set<AudiencePerson>) => {
    const phones = new Set([...out].map(personPhone).filter(Boolean));
    const isOut = (person: AudiencePerson) => out.has(person) || phones.has(personPhone(person));
    return [list.filter(person => !isOut(person)), list.filter(isOut)] as const;
  };
  const [allowed, excluded] = without(included, new Set(excludedBy.flat()));
  const [left, alreadySent] = without(allowed, await triedBy(storeId, audience.notInCampaignIds, people));

  const isDone = (person: AudiencePerson) => Boolean(done?.size) && personKeys(person).some(key => !key.startsWith('email_') && done!.has(key));
  const split = splitAudience(left, await loadOptedOutPhones(storeId));
  const remaining = split.recipients.filter(person => !isDone(person));
  const ordered = audience.limit ? shuffled(remaining, audience.seed ?? '') : remaining;
  const room = audience.limit ? Math.max(0, audience.limit - (done?.size ?? 0)) : ordered.length;
  return {
    matched: included.length,
    people: left,
    recipients: ordered.slice(0, room),
    excluded,
    alreadySent,
    optedOut: split.optedOutPeople,
    noPhone: split.invalidPhone.filter(person => !isDone(person)),
    duplicates: split.duplicatePeople,
    overLimit: ordered.slice(room),
  };
}

/** Everyone the given campaigns tried to message, including the ones that failed. */
async function triedBy(storeId: string, campaignIds: string[], people: AudiencePerson[]): Promise<Set<AudiencePerson>> {
  if (!campaignIds.length) return new Set();
  const [found, logs] = await Promise.all([
    prisma.campaign.count({ where: { id: { in: campaignIds }, storeId } }),
    prisma.campaignLog.findMany({ where: { campaignId: { in: campaignIds }, campaign: { storeId } }, select: { customerId: true } }),
  ]);
  if (found !== campaignIds.length) throw stop('AUDIENCE_UNAVAILABLE', 'The earlier campaign was deleted, so we can’t tell who already got the message.', 'Choose the audience again.');
  const tried = new Set(logs.map(log => log.customerId));
  return new Set(people.filter(person => personKeys(person).some(key => !key.startsWith('email_') && tried.has(key))));
}
