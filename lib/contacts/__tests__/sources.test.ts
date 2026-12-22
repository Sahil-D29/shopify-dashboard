import test from 'node:test';
import assert from 'node:assert/strict';
import { contactSources } from '../sources';
import { contactSourceWhere } from '../source-filter';

const labels = (contact: Parameters<typeof contactSources>[0]) => contactSources(contact).map(s => s.label).join(' + ');
const shiprocket = { webhookSources: { i1: { name: 'Shiprocket checkout' } } };

test('shows every place a merged contact came from, first source first', () => {
  assert.equal(labels({ source: 'WEBHOOK', metadata: shiprocket, shopifyCustomerId: '1' }), 'Shiprocket checkout + Shopify');
  assert.equal(labels({ source: 'SHOPIFY', metadata: shiprocket, shopifyCustomerId: '1' }), 'Shopify + Shiprocket checkout');
  assert.equal(labels({ source: 'CSV_IMPORT', shopifyCustomerId: '1' }), 'CSV Import + Shopify');
  assert.equal(labels({ source: 'SHOPIFY', shopifyCustomerId: '1' }), 'Shopify');
});

test('names older Nitro contacts and leaves unknown webhooks generic', () => {
  assert.equal(labels({ source: 'WEBHOOK', customFields: { nitro_id: 'x' }, shopifyCustomerId: '1' }), 'Nitro + Shopify');
  assert.equal(labels({ source: 'WEBHOOK', customFields: null, metadata: null }), 'Webhook');
});

test('the Shopify and webhook filters include merged contacts', () => {
  assert.deepEqual(contactSourceWhere('SHOPIFY').OR, [{ source: 'SHOPIFY' }, { shopifyCustomerId: { not: null } }]);
  assert.equal(contactSourceWhere('WEBHOOK').OR?.length, 2);
  assert.deepEqual(contactSourceWhere('MANUAL'), { source: 'MANUAL' });
});
