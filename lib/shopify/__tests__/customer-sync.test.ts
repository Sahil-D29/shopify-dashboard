import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { ShopifyCustomerNode } from '../customer-sync';

process.env.ENCRYPTION_KEY ||= 'a'.repeat(64);
const { customerPhone, mergeTags, verifyShopifyQuery } = require('../customer-sync') as typeof import('../customer-sync');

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
