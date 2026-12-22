import test from 'node:test';
import assert from 'node:assert/strict';

test('explicit storefront consent records evidence and opts the contact in', async () => {
  const original = (globalThis as any).prisma;
  const audits: any[] = [];
  const updates: any[] = [];
  const contact = {
    id: 'contact-1',
    storeId: 'store-1',
    phone: '919876543210',
    email: 'buyer@example.com',
    optInStatus: 'PENDING',
    optInAt: null,
    optOutAt: null,
    metadata: {},
  };
  const fake: any = {
    contact: {
      findFirst: async () => contact,
      findMany: async () => [contact],
      update: async ({ data }: any) => {
        updates.push(data);
        return { ...contact, ...data };
      },
      create: async ({ data }: any) => ({ id: 'created', ...data }),
    },
    whatsAppConsentEvent: {
      create: async ({ data }: any) => { audits.push(data); return data; },
    },
    journeyDoc: { findMany: async () => [] },
    $transaction: async (callback: any) => callback(fake),
  };
  (globalThis as any).prisma = fake;
  try {
    const { recordWhatsAppConsent } = await import('../../journey-engine/consent');
    const capturedAt = new Date('2026-11-13T10:00:00.000Z');
    const result = await recordWhatsAppConsent({
      storeId: 'store-1',
      contactId: contact.id,
      phone: '+91 98765 43210',
      email: contact.email,
      granted: true,
      source: 'shopify_cart_app_block',
      capturedAt,
      wordingVersion: 'cart-consent-v1',
      evidence: { cartToken: 'cart-1' },
    });
    assert.equal(result.applied, true);
    assert.equal(updates[0].optInStatus, 'OPTED_IN');
    assert.equal(updates[0].optInAt.toISOString(), capturedAt.toISOString());
    assert.equal((updates[0].metadata as any).whatsappConsent.source, 'shopify_cart_app_block');
    assert.equal(audits[0].status, 'GRANTED');
    assert.equal(audits[0].wordingVersion, 'cart-consent-v1');
  } finally {
    (globalThis as any).prisma = original;
  }
});

test('an opt-out for one number never lands on someone else with the same email', async () => {
  // lib/prisma keeps the client it first loaded, so swap that client's methods.
  const prisma = (await import('../../prisma')).prisma as any;
  const original = { ...prisma };
  const updates: any[] = [];
  const created: any[] = [];
  let rows: any[] = [];
  const base = { storeId: 'store-1', email: 'family@example.com', optInStatus: 'OPTED_IN', optInAt: null, optOutAt: null, metadata: {} };
  const fake: any = {
    contact: {
      findMany: async () => rows,
      update: async ({ where, data }: any) => { updates.push({ id: where.id, ...data }); return { ...base, ...data }; },
      create: async ({ data }: any) => { created.push(data); return { id: 'new', ...data }; },
    },
    whatsAppConsentEvent: { create: async ({ data }: any) => data },
    $transaction: async (callback: any) => callback(fake),
  };
  Object.assign(prisma, fake);
  const stop = { storeId: 'store-1', phone: '919876543210', email: 'family@example.com', granted: false, source: 'whatsapp_inbound_keyword', capturedAt: new Date() };
  try {
    const { recordWhatsAppConsent } = await import('../../journey-engine/consent');

    rows = [{ ...base, id: 'other', phone: '919811111111' }, { ...base, id: 'sender', phone: '+919876543210' }];
    await recordWhatsAppConsent(stop);
    assert.deepEqual(updates.map(u => [u.id, u.optInStatus, u.phone]), [['sender', 'OPTED_OUT', undefined]]);

    // Only the other person exists, even if a caller passes their id: the sender gets a contact of their own.
    updates.length = 0;
    rows = [{ ...base, id: 'other', phone: '919811111111' }];
    await recordWhatsAppConsent({ ...stop, contactId: 'other' });
    assert.equal(updates.length, 0);
    assert.deepEqual([created[0].phone, created[0].optInStatus], ['919876543210', 'OPTED_OUT']);

    // A contact without a number yet is the same customer, and gets the number.
    rows = [{ ...base, id: 'other', phone: '919811111111' }, { ...base, id: 'no-number', phone: 'email:family@example.com' }];
    await recordWhatsAppConsent(stop);
    assert.deepEqual(updates.map(u => [u.id, u.phone]), [['no-number', '919876543210']]);
  } finally {
    Object.assign(prisma, original);
  }
});

test('a journey never messages someone else who shares the email', async () => {
  const { pickOptedInRecipient } = await import('../../journey-engine/consent');
  const contact = (id: string, phone: string, optInStatus: string, shopifyCustomerId: string | null = null) => ({ id, phone, optInStatus, shopifyCustomerId });
  const pick = (candidates: ReturnType<typeof contact>[], recipient: { id: string; phone?: string }) => pickOptedInRecipient(candidates, recipient)?.id ?? null;
  const family = contact('family', '919811111111', 'OPTED_IN');
  const shopper = { id: 'x', phone: '+91 98765 43210' };

  assert.equal(pick([family, contact('own', '919876543210', 'OPTED_OUT')], shopper), null);
  assert.equal(pick([family, contact('own', '+919876543210', 'OPTED_IN')], shopper), 'own');
  assert.equal(pick([family], shopper), null);
  // The same customer's own record still works when the event has a number we don't know.
  assert.equal(pick([contact('own', '919822222222', 'OPTED_IN', 'shopify-1')], { id: 'shopify-1', phone: '919876543210' }), 'own');
  // Email only: fine for one number, never a guess between two, never a contact without a number.
  assert.equal(pick([family], { id: 'x' }), 'family');
  assert.equal(pick([family, contact('own', '919876543210', 'OPTED_OUT')], { id: 'x' }), null);
  assert.equal(pick([contact('none', 'email:family@example.com', 'OPTED_IN')], { id: 'x' }), null);
});
