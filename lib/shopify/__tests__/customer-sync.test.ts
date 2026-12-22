import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { ShopifyCustomerNode } from '../customer-sync';

process.env.ENCRYPTION_KEY ||= 'a'.repeat(64);
let updates: any[] = [];
(globalThis as any).prisma = { shopifyCustomerSync: { updateMany: async (args: any) => { updates.push(args); return { count: 1 }; } } };
const { encrypt } = require('../../encryption') as typeof import('../../encryption');
const { customerPhone, customerSyncToken, mergeTags, packTokens, verifyShopifyQuery } = require('../customer-sync') as typeof import('../customer-sync');

const node = (over: Partial<ShopifyCustomerNode> = {}): ShopifyCustomerNode => ({
  id: 'gid://shopify/Customer/1', firstName: null, lastName: null, updatedAt: '2026-01-01T00:00:00Z', tags: [],
  defaultEmailAddress: null, defaultPhoneNumber: null, defaultAddress: null, ...over,
});

test('uses the customer phone, then the address phone', () => {
  assert.equal(customerPhone(node({ defaultPhoneNumber: { phoneNumber: '+919000000001', marketingState: 'SUBSCRIBED' } })), '919000000001');
  assert.equal(customerPhone(node({ defaultAddress: { phone: '09000000002', countryCodeV2: 'IN' } })), '919000000002');
  assert.equal(customerPhone(node()), '');
});

test('never turns a foreign bare number into an Indian one', () => {
  assert.equal(customerPhone(node({ defaultAddress: { phone: '4155550100', countryCodeV2: 'US' } })), '');
  assert.equal(customerPhone(node({ defaultAddress: { phone: '+1 415 555 0100', countryCodeV2: 'US' } })), '14155550100');
});

test('keeps DorZa tags and refreshes the consent tags', () => {
  const unsubscribed = node({ tags: ['vip'], defaultPhoneNumber: { phoneNumber: '+919000000001', marketingState: 'UNSUBSCRIBED' } });
  assert.deepEqual(mergeTags(['mine', 'shopify-sms-subscribed'], unsubscribed), ['mine', 'vip']);
});

test('rejects a changed or unsigned Shopify query', () => {
  const params = new URLSearchParams({ shop: 'a.myshopify.com', timestamp: '1' });
  assert.equal(verifyShopifyQuery(params, 's'), false);
  params.set('hmac', crypto.createHmac('sha256', 's').update('shop=a.myshopify.com&timestamp=1').digest('hex'));
  assert.equal(verifyShopifyQuery(params, 's'), true);
  params.set('shop', 'b.myshopify.com');
  assert.equal(verifyShopifyQuery(params, 's'), false);
});

test('renews a token close to expiry with the store\'s own app, and reuses a fresh one', async () => {
  updates = [];
  const calls: URLSearchParams[] = [];
  const realFetch = globalThis.fetch;
  (globalThis as any).fetch = async (_url: string, init: any) => {
    calls.push(new URLSearchParams(init.body));
    return new Response(JSON.stringify({ access_token: 'new', refresh_token: 'r2', expires_in: 3600 }));
  };
  try {
    const sync = { id: 'c1', clientId: 'own-id', clientSecret: encrypt('own-secret'), accessToken: packTokens({ access_token: 'old', refresh_token: 'r1', expires_in: 60 }) };
    assert.equal(await customerSyncToken(sync, 'a.myshopify.com'), 'new');
    assert.deepEqual(
      ['client_id', 'client_secret', 'refresh_token'].map(key => calls[0].get(key)),
      ['own-id', 'own-secret', 'r1'],
    );
    assert.equal(updates[0].where.accessToken, sync.accessToken);
    assert.equal(await customerSyncToken({ ...sync, accessToken: updates[0].data.accessToken }, 'a.myshopify.com'), 'new');
    assert.equal(calls.length, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('refuses a token Shopify will not let us renew', () => {
  assert.throws(() => packTokens({ access_token: 'permanent' }), /renewable/);
});
