import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateCondition, incompleteCondition, matchesGroups, type CustomerEnrichment } from '../evaluator';

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const customer = { id: 1, orders_count: 2, total_spent: '3000', tags: 'Login with Shop, VIP', created_at: ago(100), updated_at: ago(0) } as any;
const order = (days: number, extra: object = {}) => ({ id: days, created_at: ago(days), total_price: '1000', financial_status: 'paid', payment_gateway_names: ['Razorpay'], line_items: [{ product_id: 5, title: 'Red Saree', price: '500', quantity: 1 }, { product_id: 6, title: 'Blue Saree', price: '500', quantity: 2 }], ...extra }) as any;
const check = (condition: object, enrichment: CustomerEnrichment = {}, who = customer) => evaluateCondition(who, { id: 'c', value: '', ...condition } as any, enrichment);
const last = (amount: number) => ({ mode: 'last', amount, unit: 'days' });

test('"did not" is the exact opposite of "did" for every time range', () => {
  const enrichment = { orders: [order(3), order(40, { financial_status: 'pending' })], carts: [{ timestamp: Date.now() - 2 * DAY, props: {} }] };
  const windows = [undefined, { mode: 'today' }, last(7), { mode: 'exactly', amount: 3, unit: 'days' }, { mode: 'before', from: '2020-01-01' }, { mode: 'after', from: '2020-01-01' }, { mode: 'this_month' }, { mode: 'previous_month' }, { mode: 'on', from: '2020-01-01' }, { mode: 'between', from: '2020-01-01', to: '2030-01-01' }];
  for (const field of ['event_order_created', 'event_order_paid', 'event_checkout_abandoned', 'custom_event:x']) {
    for (const timeWindow of windows) {
      assert.notEqual(check({ field, operator: 'is_true', timeWindow }, enrichment), check({ field, operator: 'is_false', timeWindow }, enrichment), `${field} ${JSON.stringify(timeWindow)}`);
    }
  }
  assert.equal(check({ field: 'event_order_created', operator: 'is_false', timeWindow: last(7) }, enrichment), false);
  assert.equal(check({ field: 'event_order_created', operator: 'is_false', timeWindow: last(1) }, enrichment), true);
});

test('an order must have the right status inside the time range', () => {
  const enrichment = { orders: [order(3, { financial_status: 'pending' }), order(40, { cancelled_at: ago(39) })] };
  assert.equal(check({ field: 'event_order_paid', operator: 'is_true', timeWindow: last(7) }, enrichment), false);
  assert.equal(check({ field: 'event_order_cancelled', operator: 'is_true', timeWindow: last(7) }, enrichment), false);
  assert.equal(check({ field: 'event_order_cancelled', operator: 'is_true', timeWindow: last(60) }, enrichment), true);
});

test('orders are counted once, not once per product', () => {
  const enrichment = { orders: [order(3)] };
  const count = (type: string, n: number, max?: number) => check({ field: 'event_order_created', operator: 'is_true', timeWindow: last(30), frequency: { type, count: n, max } }, enrichment);
  assert.equal(count('at_least', 2), false);
  assert.equal(count('exactly', 1), true);
  assert.equal(count('between', 1, 3), true);
  assert.equal(count('at_most', 0), false);
  assert.equal(check({ field: 'event_order_created', operator: 'is_true', timeWindow: last(1), frequency: { type: 'exactly', count: 0 } }, enrichment), true);
});

test('"where" on products must hold for one and the same product', () => {
  const enrichment = { orders: [order(3)] };
  const where = (...subFilters: object[]) => check({ field: 'event_order_created', operator: 'is_true', subFilters, subFilterOperator: 'AND' }, enrichment);
  assert.equal(where({ property: 'product_name', operator: 'equals', value: 'Blue Saree' }, { property: 'quantity', operator: 'equals', value: 2 }), true);
  assert.equal(where({ property: 'product_name', operator: 'equals', value: 'Red Saree' }, { property: 'quantity', operator: 'equals', value: 2 }), false);
  assert.equal(where({ property: 'payment_type', operator: 'equals', value: 'prepaid' }), true);
  assert.equal(check({ field: 'ordered_specific_product', operator: 'equals', value: 'Red Saree' }, enrichment), true);
  assert.equal(check({ field: 'ordered_specific_product', operator: 'not_equals', value: 'Red Saree' }, enrichment), false);
  assert.equal(check({ field: 'ordered_from_collection', operator: 'equals', value: '9' }, { ...enrichment, collections: new Map([['9', new Set(['6'])]]) }), true);
});

test('totals apply the time range, and last order never falls back to "last updated"', () => {
  const enrichment = { orders: [order(3), order(40), order(41, { cancelled_at: ago(40) })] };
  assert.equal(check({ field: 'total_spent', operator: 'equals', value: 1000, timeWindow: last(7) }, enrichment), true);
  assert.equal(check({ field: 'total_spent', operator: 'equals', value: 2000, timeWindow: last(60) }, enrichment), true);
  assert.equal(check({ field: 'orders_in_last_x_days', operator: 'equals', value: 1, timeWindow: last(7) }, enrichment), true);
  assert.equal(check({ field: 'last_order_date', operator: 'in_range', timeWindow: last(7) }, { orders: [] }), false);
  assert.equal(check({ field: 'last_order_date', operator: 'not_in_range', timeWindow: last(7) }, { orders: [] }), true);
});

test('tags match whole tags; conditions saved with "contains" still match part of one', () => {
  const contact = { tags: ['nitro'], sources: ['Nitro', 'WEBHOOK', 'Shopify', 'SHOPIFY'], optInStatus: 'PENDING', customFields: { city: 'Pune', state: 'Maharashtra' } } as any;
  assert.equal(check({ field: 'customer_tags', operator: 'has_any', value: ['Shop'] }), false);
  assert.equal(check({ field: 'customer_tags', operator: 'contains', value: 'Shop' }), true);
  assert.equal(check({ field: 'customer_tags', operator: 'has_all', value: ['vip', 'Nitro'] }, { contact }), true);
  assert.equal(check({ field: 'customer_tags', operator: 'has_none', value: ['nitro'] }, { contact }), false);
  // A merged contact matches each of its sources.
  for (const value of ['Nitro', 'Shopify', 'WEBHOOK']) assert.equal(check({ field: 'wa_contact_source', operator: 'has_any', value: [value] }, { contact }), true, value);
  assert.equal(check({ field: 'wa_opt_in_status', operator: 'has_any', value: ['PENDING'] }, { contact }), true);
  assert.equal(check({ field: 'location_city', operator: 'has_any', value: ['pune'] }, { contact }), true);
  const delhi = { ...customer, addresses: [{ default: true, province: 'National Capital Territory of Delhi', country_code: 'IN' }] };
  assert.equal(check({ field: 'location_state', operator: 'equals', value: 'Delhi' }, {}, delhi), true);
  assert.equal(check({ field: 'location_country', operator: 'has_any', value: ['India'] }, {}, delhi), true);
});

test('SMS and email consent use the real consent, not a verified email', () => {
  const who = { ...customer, verified_email: true, sms_marketing_consent: { state: 'subscribed' }, email_marketing_consent: { state: 'not_subscribed' } };
  assert.equal(check({ field: 'email_opt_in', operator: 'is_true' }, {}, who), false);
  assert.equal(check({ field: 'sms_opt_in', operator: 'is_true' }, {}, who), true);
});

test('abandoned and not ordered since', () => {
  const cart = { timestamp: Date.now() - 5 * DAY, props: { cart_value: 900 } };
  const run = (orders: any[]) => check({ field: 'event_abandoned_not_ordered', operator: 'is_true' }, { carts: [cart], orders });
  assert.equal(run([]), true);
  assert.equal(run([order(10)]), true);
  assert.equal(run([order(1)]), false);
});

test('campaign conditions: any campaign or a chosen one', () => {
  const log = { campaignId: 'a', templateName: 't', campaignType: 'ONE_TIME', status: 'DELIVERED', createdAt: Date.now() - DAY, deliveredAt: Date.now() - DAY, readAt: null, clickedAt: null, repliedAt: null, convertedAt: null };
  const enrichment = { campaignLogs: [log, { ...log, campaignId: 'b', status: 'FAILED', deliveredAt: null }] };
  assert.equal(check({ field: 'campaign_received_specific', operator: 'is_true' }, enrichment), true);
  assert.equal(check({ field: 'campaign_received_specific', operator: 'is_true', value: 'b' }, enrichment), false);
  assert.equal(check({ field: 'campaign_failed_specific', operator: 'is_true', value: 'b' }, enrichment), true);
  assert.equal(check({ field: 'campaign_opened_specific', operator: 'is_false', value: 'a' }, enrichment), true);
});

test('groups can be joined with AND or OR, and an empty group never means everyone', () => {
  const yes = { id: 'y', groupOperator: 'AND', conditions: [{ id: '1', field: 'customer_tags', operator: 'has_any', value: ['VIP'] }] } as any;
  const no = { id: 'n', groupOperator: 'AND', conditions: [{ id: '2', field: 'customer_tags', operator: 'has_any', value: ['x'] }] } as any;
  assert.equal(matchesGroups(customer, [yes, no]), false);
  assert.equal(matchesGroups(customer, [yes, { ...no, joinOperator: 'OR' }]), true);
  assert.equal(matchesGroups(customer, [no, { id: 'e', groupOperator: 'AND', joinOperator: 'OR', conditions: [] } as any]), false);
});

test('unfinished conditions are reported', () => {
  const group = (condition: object) => [{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'c', value: '', ...condition }] }] as any;
  assert.match(incompleteCondition(group({ field: 'event_order_created', operator: 'is_true', timeWindow: { mode: 'on' } }))!, /dates/);
  assert.match(incompleteCondition(group({ field: 'customer_since', operator: 'in_range' }))!, /dates/);
  assert.match(incompleteCondition(group({ field: 'customer_tags', operator: 'has_any', value: [] }))!, /value/);
  assert.equal(incompleteCondition(group({ field: 'event_order_created', operator: 'is_true' })), null);
});

test('blank values, half-filled ranges and blank "where" filters are unfinished, not ignored', () => {
  const missing = (part: object) => incompleteCondition([{ id: 'g', groupOperator: 'AND', conditions: [{ id: 'x', field: 'customer_tags', operator: 'has_any', value: ['VIP'], ...part }] }] as any);
  assert.equal(missing({}), null);
  assert.ok(missing({ value: [''] }));
  assert.ok(missing({ field: 'total_spent', operator: 'between', value: [5, ''] }));
  assert.equal(missing({ field: 'total_spent', operator: 'between', value: [0, 5] }), null);
  assert.ok(missing({ field: 'event_order_created', operator: 'is_true', value: '', subFilters: [{ id: 'f', property: 'order_total', operator: 'greater_than', value: '' }] }));
});
