import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '@/lib/prisma';
import { calculateSegmentStats } from '@/lib/utils/segment-stats';
import { audienceOf } from '@/lib/campaigns/audience-definition';
import { resolveCampaignAudience } from '@/lib/campaigns/resolve-audience';
import { loadOptedOutPhones, splitAudience } from '@/lib/campaigns/audience';

const client = { fetchAll: async () => [] } as any;
const contacts = [
  { id: 'a', phone: '919000000001', email: 'shared@example.com', tags: [], optInStatus: 'OPTED_IN' },
  { id: 'b', phone: '919000000002', email: 'b@example.com', shopifyCustomerId: '77', tags: [], optInStatus: 'NOT_SET' },
  { id: 'c', phone: '919000000003', email: 'c@example.com', tags: [], optInStatus: 'OPTED_OUT' },
];
let filters: any;
Object.assign(prisma as any, {
  contact: { findMany: async () => contacts },
  segment: { findMany: async () => [{ id: 'seg', filters }] },
});
const resolve = async () => (await resolveCampaignAudience({ client, storeId: 's1', audience: audienceOf({ segmentIds: ['seg'] }), fresh: true })).people;

test('a hand-picked segment reaches only the chosen people, by contact or Shopify id', async () => {
  filters = { type: 'custom', customerIds: ['a', '77'], conditionGroups: [] };
  assert.deepEqual((await resolve()).map(c => c.phone), ['919000000001', '919000000002']);
  filters = { type: 'custom', customerIds: ['gone'], conditionGroups: [] };
  assert.equal((await resolve()).length, 0);
  filters = { type: 'custom', conditionGroups: [] };
  assert.equal((await resolve()).length, 0);
});

test('a lookup without a store does not leave a wrong 0 behind for the store', async () => {
  const groups = [{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'x', field: 'customer_phone', operator: 'contains', value: '9000000001' }] }] as any;
  const count = async (storeId?: string) => (await calculateSegmentStats({ client, segmentId: 'cache', conditionGroups: groups, storeId })).customerCount;
  assert.equal(await count(undefined), 0);
  assert.equal(await count('s1'), 1);
});

test('opted-out numbers are skipped in any format; sharing an email with them is fine', async () => {
  const optedOut = await loadOptedOutPhones('s1');
  const split = splitAudience([
    { phone: '+91 90000 00003' }, { phone: '9000000001' }, { phone: '919000000001' }, { phone: null }, { phone: '123' },
  ], optedOut);
  assert.equal(split.recipients.length, 1);
  assert.equal(split.optedOut, 1);
  assert.equal(split.duplicates, 1);
  assert.equal(split.invalidPhone.length, 2);
});

test('a segment with an old event rule is refused instead of reaching everyone', async () => {
  filters = { type: 'DYNAMIC', conditionGroups: [{ id: 'g', groupOperator: 'AND', conditions: [], eventRules: [{ id: 'r', action: 'did', eventName: 'custom:x' }] }] };
  await assert.rejects(resolve(), /old event rule/);
});
