import test from 'node:test';
import assert from 'node:assert/strict';
import type { ShopifySub } from '../../billing-sync';

process.env.ENCRYPTION_KEY ||= 'a'.repeat(64);
process.env.NEXTAUTH_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/test';

const { NextRequest } = require('next/server') as typeof import('next/server');
const { directConnectionBlock, parseDirectConnection } = require('../direct-connection') as typeof import('../direct-connection');
const { confirmManagedPlan } = require('../../billing-sync') as typeof import('../../billing-sync');

test('direct connection: cleans the pasted address and token', () => {
  assert.deepEqual(parseDirectConnection({ shopUrl: ' https://My-Shop.myshopify.com/admin ', accessToken: 'token abc' }), {
    shop: 'my-shop.myshopify.com',
    token: 'abc',
  });
  assert.ok('error' in parseDirectConnection({ shopUrl: 'evil.com/.myshopify.com', accessToken: 'abc' }));
  assert.ok('error' in parseDirectConnection({ shopUrl: 'a.myshopify.com', accessToken: '' }));
  assert.ok('error' in parseDirectConnection(null));
});

test('direct connection: never replaces an App Store install or another shop', () => {
  const store = { shopifyDomain: 'a.myshopify.com', isActive: true, accessToken: 'x', installSource: 'custom_token' };
  assert.equal(directConnectionBlock(store, 'a.myshopify.com'), null);
  assert.match(directConnectionBlock({ ...store, installSource: 'shopify_app' }, 'a.myshopify.com')!, /installed DorZa from Shopify/);
  assert.match(directConnectionBlock(store, 'b.myshopify.com')!, /separate store/);
  assert.equal(directConnectionBlock({ ...store, shopifyDomain: 'default-1.myshopify.com', installSource: 'whatsapp' }, 'b.myshopify.com'), null);
});

test('admin connection routes reject requests without an admin session', async () => {
  const context = { params: Promise.resolve({ id: 's1' }) };
  const request = (method: string) => new NextRequest('http://localhost/api/admin/stores/s1/x', { method, body: method === 'GET' ? undefined : '{}' });
  const direct = require('../../../app/api/admin/stores/[id]/direct-connection/route');
  const sync = require('../../../app/api/admin/stores/[id]/customer-sync/route');
  for (const response of [
    await direct.GET(request('GET'), context),
    await direct.POST(request('POST'), context),
    await direct.PATCH(request('PATCH'), context),
    await sync.GET(request('GET'), context),
    await sync.PUT(request('PUT'), context),
  ]) {
    assert.equal(response.status, 401);
  }
});

const run = (replies: (ShopifySub | null)[], wanted: string, wantsFree = false) => {
  let calls = 0;
  return confirmManagedPlan({
    readActive: async () => replies[Math.min(calls++, replies.length - 1)],
    matches: async sub => sub.name === wanted,
    wantsFree,
    attempts: 3,
    delayMs: 0,
  });
};
const starter: ShopifySub = { id: '1', name: 'Starter', status: 'ACTIVE' };
const growth: ShopifySub = { id: '2', name: 'Growth', status: 'ACTIVE' };

test('plan confirmation waits for Shopify to report the approved plan', async () => {
  assert.deepEqual(await run([null, null, starter], 'Starter'), { outcome: 'active', sub: starter });
  assert.deepEqual(await run([starter, growth], 'Growth'), { outcome: 'active', sub: growth });
});

test('plan confirmation never activates a plan Shopify does not report', async () => {
  assert.deepEqual(await run([null], 'Growth'), { outcome: 'none' });
  assert.deepEqual(await run([{ ...growth, status: 'PENDING' }], 'Growth'), { outcome: 'none' });
  assert.deepEqual(await run([starter], 'Growth'), { outcome: 'scheduled', sub: starter });
});

test('moving to Free only applies once the paid plan has ended', async () => {
  assert.deepEqual(await run([growth, null], 'Free', true), { outcome: 'free' });
  assert.deepEqual(await run([growth], 'Free', true), { outcome: 'scheduled', sub: growth });
});
