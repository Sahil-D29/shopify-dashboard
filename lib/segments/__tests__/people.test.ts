import test from 'node:test';
import assert from 'node:assert/strict';
import { prisma } from '@/lib/prisma';
import { loadOrders, mergePeople, recordsOf, personKeys } from '../data';
import { calculateSegmentStats } from '@/lib/utils/segment-stats';

const shopify = (id: number, phone: string | null, email: string | null = null) => ({ id, phone, email, tags: 'shop', orders_count: 0, total_spent: '0' }) as any;
const contact = (id: string, phone: string, extra: object = {}) => ({ id, phone, email: null, tags: [], optInStatus: 'NOT_SET', source: 'WEBHOOK', ...extra });

test('one email with two numbers stays two people', () => {
  const people = mergePeople([shopify(1, '+919000000001', 'home@x.in')], [contact('a', '919000000002', { email: 'home@x.in' })]);
  assert.equal(people.length, 2);
  assert.equal(mergePeople([shopify(1, null, 'home@x.in')], [contact('a', '919000000002', { email: 'home@x.in' })]).length, 1);
});

test('contacts match by Shopify id first, then phone in any format', () => {
  const people = mergePeople([shopify(1, '+91 90000 00001'), shopify(2, '9000000002')], [contact('b', '919000000001'), contact('a', '919000000009', { shopifyCustomerId: '2' })]);
  assert.equal(people.length, 2);
  assert.deepEqual(people[0].__eventKeys, ['1', 'b']);
  assert.deepEqual([people[1].__eventKeys, people[1].phone], [['2', 'a'], '919000000009']);
});

test('placeholder numbers such as nitro:123 never join two people', () => {
  assert.equal(mergePeople([], [contact('a', 'nitro:9000000001'), contact('b', '919000000001')]).length, 2);
});

test('orders are matched by customer id even when Shopify hides the email', async () => {
  const client = { fetchAll: async () => [{ id: 9, created_at: '2026-12-01T00:00:00Z', customer: { id: 1 } }] } as any;
  const index = await loadOrders('s-orders', client, true);
  const [person] = mergePeople([shopify(1, null)], []);
  assert.equal(recordsOf(index, personKeys(person)).length, 1);
});

const stats = (field: string, client: object, extra: object = {}) => calculateSegmentStats({
  client: client as any, storeId: 's-' + field, forceRefresh: true,
  conditionGroups: [{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'c', field, operator: 'is_false', value: '', ...extra }] }] as any,
});

test('when orders cannot be loaded the result is an error, not a wrong number', async () => {
  Object.assign(prisma as any, { contact: { findMany: async () => [contact('a', '919000000001')] } });
  const result = await stats('event_order_created', { fetchAll: async (resource: string) => { if (resource === 'orders') throw new Error('Shopify is down'); return []; } });
  assert.match(result.error!, /Shopify is down/);
  assert.equal(result.customers!.length, 0);
});

test('a segment that refers to itself is refused', async () => {
  const filters = { conditionGroups: [{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'c', field: 'in_segment', operator: 'has_any', value: ['loop'] }] }] };
  Object.assign(prisma as any, { segment: { findMany: async () => [{ id: 'loop', name: 'Loop', filters }] } });
  const result = await calculateSegmentStats({ client: { fetchAll: async () => [] } as any, storeId: 's-loop', segmentId: 'loop', conditionGroups: filters.conditionGroups as any, forceRefresh: true });
  assert.match(result.error!, /refers to itself/);
});
