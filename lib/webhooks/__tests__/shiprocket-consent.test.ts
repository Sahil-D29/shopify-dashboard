import test from 'node:test';
import assert from 'node:assert/strict';

function fakePrisma(optInStatus: string, phone = '919876543210') {
  const audits: any[] = [];
  const updates: any[] = [];
  let journeyLookups = 0;
  const contact = {
    id: 'contact-1',
    storeId: 'store-1',
    phone,
    email: 'buyer@example.com',
    optInStatus,
    optInAt: null,
    optOutAt: optInStatus === 'OPTED_OUT' ? new Date('2026-11-01T00:00:00.000Z') : null,
    metadata: {},
  };
  const fake: any = {
    contact: {
      findFirst: async () => contact,
      findMany: async () => [contact],
      update: async ({ data }: any) => { updates.push(data); return { ...contact, ...data }; },
      create: async ({ data }: any) => ({ id: 'created', ...data }),
    },
    whatsAppConsentEvent: { create: async ({ data }: any) => { audits.push(data); return data; } },
    journeyDoc: { findMany: async () => { journeyLookups += 1; return []; } },
    $transaction: async (callback: any) => callback(fake),
  };
  return { fake, audits, updates, journeyLookups: () => journeyLookups };
}

// lib/prisma binds the client once at first import, so install one proxy that
// delegates to whichever fake the current test sets.
let current: any = null;
(globalThis as any).prisma = new Proxy({}, { get: (_t, key) => current?.[key] });

async function run(optInStatus: string, phone?: string) {
  const state = fakePrisma(optInStatus, phone);
  current = state.fake;
  try {
    const { applyShiprocketCheckoutConsent } = await import('../shiprocket-consent');
    const result = await applyShiprocketCheckoutConsent({
      storeId: 'store-1',
      contactId: 'contact-1',
      capturedAt: new Date('2026-12-15T10:00:00.000Z'),
      evidence: { cartId: 'cart_1' },
    });
    return { result, ...state };
  } finally {
    current = null;
  }
}

test('a pending Shiprocket checkout contact is opted in with shiprocket_checkout evidence', async () => {
  const { result, audits, updates, journeyLookups } = await run('PENDING');
  assert.equal(result, 'granted');
  assert.equal(updates[0].optInStatus, 'OPTED_IN');
  assert.equal(audits[0].source, 'shiprocket_checkout');
  assert.equal(audits[0].status, 'GRANTED');
  assert.equal(journeyLookups(), 0, 'must not resume older suppressed enrollments');
});

test('an opted-out contact is never opted back in by a checkout', async () => {
  const { result, audits, updates } = await run('OPTED_OUT');
  assert.equal(result, 'skipped');
  assert.equal(updates.length, 0);
  assert.equal(audits.length, 0);
});

test('an already opted-in contact gets no duplicate consent event', async () => {
  const { result, audits } = await run('OPTED_IN');
  assert.equal(result, 'skipped');
  assert.equal(audits.length, 0);
});

test('email-only alias contacts are skipped', async () => {
  const { result, audits } = await run('PENDING', 'email:buyer@example.com');
  assert.equal(result, 'skipped');
  assert.equal(audits.length, 0);
});
