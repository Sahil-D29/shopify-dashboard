import test from 'node:test';
import assert from 'node:assert/strict';

// Test-only values: some modules read these when they load.
process.env.ENCRYPTION_KEY ||= '0'.repeat(64);
process.env.NEXTAUTH_SECRET ||= 'test-secret';
process.env.DATABASE_URL ||= 'postgresql://test:test@localhost:5432/test';

const load = async () => ({
  ...(await import('../media-rules')),
  ...(await import('../../storage/r2')),
  ...(await import('../../storage/public-link')),
  ...(await import('../../notifications/mentions')),
  ...(await import('../../shopify-billing')),
  ...(await import('../service-window')),
});

const MB = 1024 * 1024;

test('media rules: accepted types map to the right WhatsApp kind', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  assert.equal(mediaKindFor('image/png'), 'image');
  assert.equal(mediaKindFor('video/mp4'), 'video');
  assert.equal(mediaKindFor('audio/ogg; codecs=opus'), 'audio');
  assert.equal(mediaKindFor('application/pdf'), 'document');
  assert.equal(mediaKindFor('image/webp'), null);
  // Browser/OS aliases resolve to what Meta accepts.
  assert.equal(baseMime('audio/x-m4a'), 'audio/mp4');
  assert.equal(baseMime('image/jpg'), 'image/jpeg');
  assert.equal(mediaKindFor('audio/mp3'), 'audio');
});

test('media rules: size limits per kind', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  assert.deepEqual(checkMedia('image/jpeg', 4 * MB), { ok: true, kind: 'image' });
  const big = checkMedia('image/jpeg', 6 * MB);
  assert.equal(big.ok, false);
  assert.match((big as { error: string }).error, /5 MB/);
  assert.equal(checkMedia('video/mp4', 17 * MB).ok, false);
  assert.equal(checkMedia('application/pdf', 99 * MB).ok, true);
  assert.equal(checkMedia('application/pdf', 0).ok, false);
  assert.equal(checkMedia('application/zip', 1 * MB).ok, false);
});

test('storage keys: a store can only use its own files', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  assert.equal(keyBelongsToStore('stores/s1/chat/2026-12/a.jpg', 's1'), true);
  assert.equal(keyBelongsToStore('stores/s2/chat/2026-12/a.jpg', 's1'), false);
  assert.equal(keyBelongsToStore('stores/s1/../s2/a.jpg', 's1'), false);
  assert.equal(keyBelongsToStore('stores/s10/a.jpg', 's1'), false);
  assert.equal(fromStoredRef(toStoredRef('stores/s1/x.png')), 'stores/s1/x.png');
  assert.equal(fromStoredRef('https://example.com/x.png'), null);
});

test('public media links: signature covers the key', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  const key = 'stores/s1/library/2026-12/a.png';
  const sig = signMediaKey(key);
  assert.equal(verifyMediaKey(key, sig), true);
  assert.equal(verifyMediaKey('stores/s2/library/2026-12/a.png', sig), false);
  assert.equal(verifyMediaKey(key, 'forged'), false);
  assert.equal(verifyMediaKey(key, null), false);
  assert.match(publicMediaUrl(key, 'https://app.dorza.io/'), /^https:\/\/app\.dorza\.io\/api\/media\/public\/stores\/s1\/library\/2026-12\/a\.png\?sig=/);
});

test('mentions: match by handle, first name or email name', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  const team = [
    { id: 'u1', name: 'Sahil Gupta', email: 'sahil@example.com' },
    { id: 'u2', name: 'Maatram Heirlooms', email: 'ops@maatram.in' },
  ];
  assert.equal(mentionHandle(team[0]), 'SahilGupta');
  assert.deepEqual(findMentions('ping @SahilGupta please', team).map(m => m.id), ['u1']);
  assert.deepEqual(findMentions('@maatram can you check', team).map(m => m.id), ['u2']);
  assert.deepEqual(findMentions('cc @ops', team).map(m => m.id), ['u2']);
  assert.deepEqual(findMentions('email me at a@b.com', team), []);
  assert.deepEqual(findMentions('no mentions', team), []);
});

test('billing: only App Store installs are billed through Shopify', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  const base = { shopifyDomain: 'shop.myshopify.com', accessToken: 'x', refreshToken: null };
  assert.equal(isShopifyBilledStore({ ...base, installSource: 'shopify_app' }), true);
  assert.equal(isShopifyBilledStore({ ...base, installSource: 'custom_token' }), false);
  assert.equal(isShopifyBilledStore({ ...base, installSource: 'whatsapp' }), false);
  // Not yet backfilled: fall back to "has an expiring-token refresh token".
  assert.equal(isShopifyBilledStore({ ...base, installSource: null, refreshToken: 'r' }), true);
  assert.equal(isShopifyBilledStore({ ...base, installSource: null }), false);
  // Our App Store app's granted scopes (Shopify's compressed form) vs a pasted custom-app token.
  const appScope = 'write_products,write_orders,write_customers,read_checkouts,read_analytics';
  assert.equal(isShopifyBilledStore({ ...base, installSource: null, scope: appScope }), true);
  assert.equal(isShopifyBilledStore({ ...base, installSource: null, scope: 'read_products,read_orders,read_customers' }), false);
  assert.equal(isShopifyBilledStore({ ...base, shopifyDomain: 'x.placeholder.io', installSource: null, scope: appScope }), false);
});

test('billing mode: Shopify installs, direct clients and everyone else', async () => {
  const { billingModeForStore } = await load();
  const base = { shopifyDomain: 'shop.myshopify.com', accessToken: 'x', refreshToken: null, scope: 'read_products' };
  assert.equal(billingModeForStore({ ...base, installSource: 'shopify_app' }), 'shopify');
  for (const installSource of ['custom_token', 'manual', 'direct']) {
    assert.equal(billingModeForStore({ ...base, installSource }), 'razorpay');
  }
  // A new WhatsApp-only sign-up has to install from Shopify; one that already pays keeps paying.
  const whatsapp = { shopifyDomain: 'default-1.placeholder.io', accessToken: 'none', installSource: 'whatsapp' };
  assert.equal(billingModeForStore(whatsapp), 'none');
  assert.equal(billingModeForStore(whatsapp, true), 'razorpay');
  // An old Razorpay subscription never takes an App Store install off Shopify billing.
  assert.equal(billingModeForStore({ ...base, installSource: 'shopify_app' }, true), 'shopify');
  // Pasted-token clients from before installSource was recorded keep Razorpay.
  assert.equal(billingModeForStore({ ...base, installSource: null }), 'razorpay');
  assert.equal(billingModeForStore({ ...base, shopifyDomain: 'x.placeholder.io', installSource: null }), 'none');
  assert.equal(billingModeForStore(null), 'none');
});

test('24h window: open only within a day of the last inbound message', async () => {
  const { checkMedia, mediaKindFor, baseMime, keyBelongsToStore, fromStoredRef, toStoredRef, signMediaKey, verifyMediaKey, publicMediaUrl, findMentions, mentionHandle, isShopifyBilledStore, isServiceWindowOpen, SERVICE_WINDOW_MS } = await load();
  const now = Date.now();
  assert.equal(isServiceWindowOpen(new Date(now - 60_000), now), true);
  assert.equal(isServiceWindowOpen(new Date(now - SERVICE_WINDOW_MS - 1000), now), false);
  assert.equal(isServiceWindowOpen(null, now), false);
});
