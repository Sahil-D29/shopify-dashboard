import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ENCRYPTION_KEY ||= 'a'.repeat(64);
process.env.SHOPIFY_API_KEY = 'client-id';
process.env.SHOPIFY_API_SECRET = 'client-secret';

let current: any = null;
(globalThis as any).prisma = new Proxy({}, { get: (_t, key) => current?.[key] });

type Row = { id: string; shopifyDomain: string; accessToken: string; accessTokenExpiresAt: Date | null; refreshToken: string | null; refreshTokenExpiresAt: Date | null; isActive?: boolean };

function fakeDb(row: Row) {
  const db: any = {
    row,
    store: {
      findUnique: async () => ({ ...db.row }),
      findMany: async () => [{ id: db.row.id, shopifyDomain: db.row.shopifyDomain }],
      update: async ({ data }: any) => { db.row = { ...db.row, ...data }; return db.row; },
      updateMany: async ({ where, data }: any) => {
        if (where.refreshToken !== db.row.refreshToken) return { count: 0 };
        db.row = { ...db.row, ...data };
        return { count: 1 };
      },
    },
  };
  return db;
}

function mockFetch(response: any, status = 200) {
  const calls: Array<{ url: string; body: URLSearchParams }> = [];
  (globalThis as any).fetch = async (url: string, init: any) => {
    calls.push({ url, body: new URLSearchParams(init.body) });
    return new Response(JSON.stringify(response), { status });
  };
  return calls;
}

test('tokenFields stores expiries and encrypts tokens; non-expiring clears refresh fields', async () => {
  const { tokenFields } = await import('../expiring-token');
  const { getDecryptedToken } = await import('../../shopify-token');
  const now = Date.UTC(2026, 11, 15);
  const fields = tokenFields({ access_token: 'shpat_new', expires_in: 3600, refresh_token: 'shprt_r', refresh_token_expires_in: 7776000 }, now);
  assert.equal(getDecryptedToken({ accessToken: fields.accessToken }), 'shpat_new');
  assert.notEqual(fields.refreshToken, 'shprt_r');
  assert.equal(fields.accessTokenExpiresAt!.getTime(), now + 3600_000);
  assert.equal(fields.refreshTokenExpiresAt!.getTime(), now + 7776000_000);
  const legacy = tokenFields({ access_token: 'shpat_old' }, now);
  assert.equal(legacy.refreshToken, null);
  assert.equal(legacy.accessTokenExpiresAt, null);
});

test('getStoreAccessToken refreshes a token close to expiry and rotates the refresh token', async () => {
  const { tokenFields, getStoreAccessToken } = await import('../expiring-token');
  const { getDecryptedToken } = await import('../../shopify-token');
  const initial = tokenFields({ access_token: 'shpat_old', expires_in: 60, refresh_token: 'shprt_old', refresh_token_expires_in: 7776000 });
  current = fakeDb({ id: 's1', shopifyDomain: 'demo.myshopify.com', ...initial });
  const calls = mockFetch({ access_token: 'shpat_fresh', expires_in: 3600, refresh_token: 'shprt_new', refresh_token_expires_in: 7000000 });

  const token = await getStoreAccessToken({ ...current.row });
  assert.equal(token, 'shpat_fresh');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://demo.myshopify.com/admin/oauth/access_token');
  assert.equal(calls[0].body.get('grant_type'), 'refresh_token');
  assert.equal(calls[0].body.get('refresh_token'), 'shprt_old');
  assert.equal(getDecryptedToken({ accessToken: current.row.accessToken }), 'shpat_fresh');
  assert.equal(getDecryptedToken({ accessToken: current.row.refreshToken }), 'shprt_new');
});

test('getStoreAccessToken leaves a fresh token and legacy tokens alone', async () => {
  const { tokenFields, getStoreAccessToken } = await import('../expiring-token');
  const fresh = tokenFields({ access_token: 'shpat_ok', expires_in: 3600, refresh_token: 'shprt', refresh_token_expires_in: 7776000 });
  current = fakeDb({ id: 's2', shopifyDomain: 'demo.myshopify.com', ...fresh });
  const calls = mockFetch({});
  assert.equal(await getStoreAccessToken({ ...current.row }), 'shpat_ok');
  current = fakeDb({ id: 's3', shopifyDomain: 'demo.myshopify.com', accessToken: 'shpat_legacy', accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null });
  assert.equal(await getStoreAccessToken({ ...current.row }), 'shpat_legacy');
  assert.equal(calls.length, 0);
});

test('migrateNonExpiringToken sends the token-exchange request and stores the new pair', async () => {
  const { migrateNonExpiringToken } = await import('../expiring-token');
  current = fakeDb({ id: 's4', shopifyDomain: 'demo.myshopify.com', accessToken: 'shpat_legacy', accessTokenExpiresAt: null, refreshToken: null, refreshTokenExpiresAt: null });
  const calls = mockFetch({ access_token: 'shpat_exp', expires_in: 3600, refresh_token: 'shprt_1', refresh_token_expires_in: 7776000 });
  assert.deepEqual(await migrateNonExpiringToken('s4'), { migrated: true });
  const body = calls[0].body;
  assert.equal(body.get('grant_type'), 'urn:ietf:params:oauth:grant-type:token-exchange');
  assert.equal(body.get('subject_token'), 'shpat_legacy');
  assert.equal(body.get('subject_token_type'), 'urn:shopify:params:oauth:token-type:offline-access-token');
  assert.equal(body.get('requested_token_type'), 'urn:shopify:params:oauth:token-type:offline-access-token');
  assert.equal(body.get('expiring'), '1');
  assert.ok(current.row.refreshToken);
  assert.deepEqual(await migrateNonExpiringToken('s4'), { migrated: false, reason: 'already_expiring' });
});
