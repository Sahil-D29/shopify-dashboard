import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '@/lib/prisma';
import { audienceOf, audienceProblem, describeAudience, emptyAudience, parseAudience, type CampaignAudience } from '@/lib/campaigns/audience-definition';
import { resolveCampaignAudience } from '@/lib/campaigns/resolve-audience';

const client = { fetchAll: async () => [] } as any;
const contact = (n: number, extra: object = {}) => ({ id: `c${n}`, phone: `9190000000${String(n).padStart(2, '0')}`, tags: [] as string[], optInStatus: 'OPTED_IN', ...extra });
let contacts: any[] = [];
let logs: any[] = [];
const picked = (id: string, customerIds: string[]) => ({ id, name: id, filters: { type: 'custom', customerIds, conditionGroups: [] } });
let segments: any[] = [];
Object.assign(prisma as any, {
  contact: { findMany: async ({ where }: any) => contacts.filter(c => !where.optInStatus || c.optInStatus === where.optInStatus) },
  segment: { findMany: async ({ where }: any) => segments.filter(s => where.id.in.includes(s.id)) },
  campaign: { count: async ({ where }: any) => where.id.in.filter((id: string) => id !== 'deleted').length },
  campaignLog: { findMany: async ({ where }: any) => logs.filter(log => where.campaignId.in.includes(log.campaignId)) },
});
const tagged = (tag: string) => [{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'x', field: 'customer_tags', operator: 'has_any', value: [tag] }] }] as any;
const make = (change: (audience: CampaignAudience) => void) => { const audience = emptyAudience(); change(audience); return audience; };
const resolve = (audience: CampaignAudience, extra: object = {}) => resolveCampaignAudience({ client, storeId: 's1', audience, fresh: true, ...extra });
const names = (people: Array<{ id: unknown }>) => people.map(person => String(person.id)).sort();

test('segments: people in any of them, or only people in all; old campaigns keep "all"', async () => {
  contacts = [contact(1), contact(2), contact(3)];
  segments = [picked('a', ['c1', 'c2']), picked('b', ['c2', 'c3'])];
  assert.deepEqual(names((await resolve(make(a => { a.include.segmentIds = ['a', 'b']; }))).recipients), ['c1', 'c2', 'c3']);
  assert.deepEqual(names((await resolve(make(a => { a.include.segmentIds = ['a', 'b']; a.include.match = 'all'; }))).recipients), ['c2']);
  assert.deepEqual(names((await resolve(audienceOf({ segmentIds: ['a', 'b'] }))).recipients), ['c2']);
});

test('conditions work without a saved segment, and are joined the same way', async () => {
  contacts = [contact(1, { tags: ['VIP'] }), contact(2, { tags: ['VIP'] }), contact(3)];
  segments = [picked('a', ['c2', 'c3'])];
  const both = make(a => { a.include.conditionGroups = tagged('VIP'); a.include.segmentIds = ['a']; });
  assert.deepEqual(names((await resolve(both)).recipients), ['c1', 'c2', 'c3']);
  both.include.match = 'all';
  assert.deepEqual(names((await resolve(both)).recipients), ['c2']);
});

test('an excluded person stays out under another record with the same number', async () => {
  contacts = [contact(1), contact(2), { ...contact(2), id: 'copy', phone: '+91 90000 00002' }];
  segments = [picked('all', ['c1', 'c2', 'copy']), picked('out', ['c2'])];
  const result = await resolve(make(a => { a.include.segmentIds = ['all']; a.include.numbers = ['919000000002']; a.exclude.segmentIds = ['out']; }));
  assert.deepEqual(names(result.recipients), ['c1']);
  assert.ok(result.excluded.length >= 1);
});

test('nothing chosen, a deleted segment, an unfinished exclusion or a Shopify failure stops the send', async () => {
  contacts = [contact(1)];
  segments = [picked('a', ['c1'])];
  await assert.rejects(resolve(emptyAudience()), /Choose who to send to/);
  await assert.rejects(resolve(make(a => { a.exclude.segmentIds = ['a']; })), /Choose who to send to/);
  await assert.rejects(resolve(make(a => { a.include.segmentIds = ['a']; a.exclude.segmentIds = ['gone']; })), /unavailable/);
  await assert.rejects(resolve(make(a => { a.include.segmentIds = ['a']; a.exclude.conditionGroups = tagged(''); })));
  const failing = { fetchAll: async () => { throw new Error('429'); } } as any;
  await assert.rejects(resolveCampaignAudience({ client: failing, storeId: 's-failing', audience: make(a => { a.include.segmentIds = ['a']; }), fresh: true }), /Shopify/);
  assert.throws(() => audienceOf({ audience: {}, segmentIds: ['a'] }), /not valid/);
  assert.throws(() => parseAudience({ include: { segmentIds: ['a'] }, limit: 0 }), /how many people/);
});

test('a limit picks a mixed but fixed group, and a paused campaign continues within it', async () => {
  contacts = Array.from({ length: 40 }, (_, i) => contact(i + 1));
  contacts[4].optInStatus = 'OPTED_OUT';
  segments = [picked('all', contacts.map(c => c.id))];
  const audience = make(a => { a.include.segmentIds = ['all']; a.limit = 10; a.seed = 'one'; });
  const first = await resolve(audience);
  assert.equal(first.recipients.length, 10);
  assert.equal(first.overLimit.length, 29);
  assert.deepEqual(first.optedOut.map(person => String(person.id)), ['c5']);
  contacts = [...contacts].reverse();
  assert.deepEqual((await resolve(audience)).recipients.map(p => p.id), first.recipients.map(p => p.id));
  assert.notDeepEqual(names(first.recipients), names(contacts.filter(c => c.id !== 'c5').slice(0, 10)));
  assert.notDeepEqual(names((await resolve({ ...audience, seed: 'two' })).recipients), names(first.recipients));

  const done = new Set(first.recipients.slice(0, 4).map(person => String(person.id)));
  const rest = await resolve(audience, { done });
  assert.deepEqual(rest.recipients.map(p => p.id), first.recipients.slice(4).map(p => p.id));
});

test('"the rest" has no overlap with the first campaign, failed people included', async () => {
  contacts = [contact(1), contact(2), contact(3), contact(4)];
  segments = [picked('all', ['c1', 'c2', 'c3', 'c4'])];
  logs = [{ campaignId: 'first', customerId: 'c1' }, { campaignId: 'first', customerId: 'phone_919000000002' }, { campaignId: 'other', customerId: 'c3' }];
  const audience = make(a => { a.include.segmentIds = ['all']; a.notInCampaignIds = ['first']; });
  const result = await resolve(audience);
  assert.deepEqual(names(result.recipients), ['c3', 'c4']);
  assert.equal(result.alreadySent.length, 2);
  await assert.rejects(resolve({ ...audience, notInCampaignIds: ['deleted'] }), /earlier campaign was deleted/);
});

test('pasted numbers find the known contact, add new people, and still respect opt-outs', async () => {
  contacts = [contact(1), contact(2, { optInStatus: 'OPTED_OUT' })];
  segments = [];
  const audience = parseAudience({ include: { numbers: ['+91 90000 00001', '9000000001', '9000000002', '9000000099', 'abc'] } });
  assert.equal(audience.include.numbers.length, 3);
  const result = await resolve(audience);
  assert.deepEqual(names(result.recipients), ['c1', 'phone_919000000099']);
  assert.equal(result.optedOut.length, 1);
  assert.equal(result.matched, 3);
});

test('the summary says who is in and who is out', () => {
  const audience = make(a => { a.include.segmentIds = ['1', '2']; a.exclude.segmentIds = ['3']; a.limit = 500; });
  assert.equal(describeAudience(audience, id => ({ 1: 'VIP', 2: 'All numbers', 3: 'Abandoned' })[id]!), '“VIP” or “All numbers”, except “Abandoned”, up to 500 people');
  assert.equal(audienceProblem(audience), null);
});
