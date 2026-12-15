import test from 'node:test';
import assert from 'node:assert/strict';

// lib/prisma binds the client at first import, so delegate through one proxy.
let current: any = null;
(globalThis as any).prisma = new Proxy({}, { get: (_t, key) => current?.[key] });

const members = [
  { id: 'c1', phone: '+91 98765 43210', email: 'A@Example.com', __eventKeys: ['c1', '111'] },
  { id: 'c2', phone: null, email: 'b@example.com' },
];

function fakeDb() {
  const campaignLogs = [
    // contact_<id> form, delivered + read + clicked + converted
    { customerId: 'contact_c1', status: 'CONVERTED', whatsappMessageId: 'w1', deliveredAt: new Date(), readAt: new Date(), clickedAt: new Date(), convertedAt: new Date('2026-12-02T00:00:00Z'), convertedAmount: 1500 },
    // Shopify id form, delivered only
    { customerId: '111', status: 'DELIVERED', whatsappMessageId: 'w2', deliveredAt: new Date(), readAt: null, clickedAt: null, convertedAt: null, convertedAmount: null },
    { customerId: 'c2', status: 'FAILED', whatsappMessageId: null, deliveredAt: null, readAt: null, clickedAt: null, convertedAt: null, convertedAmount: null },
    // someone else
    { customerId: 'zzz', status: 'READ', whatsappMessageId: 'w9', deliveredAt: new Date(), readAt: new Date(), clickedAt: null, convertedAt: null, convertedAmount: null },
  ];
  const enrollments = [
    // matched by phone
    { id: 'e1', journeyId: 'j1', customerId: 'shiprocket-x', data: { customerPhone: '919876543210', conversionValue: 999, completedAt: '2026-11-10T00:00:00Z' } },
    // matched by email
    { id: 'e2', journeyId: 'j1', customerId: 'other', data: { customerEmail: 'B@example.com' } },
    // not a member
    { id: 'e3', journeyId: 'j1', customerId: 'nobody', data: { customerPhone: '910000000000' } },
  ];
  const activities = [
    { enrollmentId: 'e1', data: { eventType: 'whatsapp_sent', data: { result: { messageId: 'm1' } } } },
    { enrollmentId: 'e1', data: { eventType: 'whatsapp_status', data: { status: 'DELIVERED', messageId: 'm1' } } },
    { enrollmentId: 'e1', data: { eventType: 'whatsapp_status', data: { status: 'READ', messageId: 'm1' } } },
    { enrollmentId: 'e2', data: { eventType: 'whatsapp_sent', data: { result: { messageId: 'm2' } } } },
    { enrollmentId: 'e2', data: { eventType: 'delivery_failed', data: { messageId: 'm2' } } },
    { enrollmentId: 'e3', data: { eventType: 'whatsapp_sent', data: { result: { messageId: 'm3' } } } },
  ];
  const links = [{ enrollmentId: 'e1', nodeId: 'n1', firstClickedAt: new Date() }];
  return {
    campaignLog: { findMany: async ({ where }: any) => campaignLogs.filter(l => where.customerId.in.includes(l.customerId)) },
    journeyDoc: { findMany: async () => [{ id: 'j1' }] },
    journeyEnrollmentDoc: { findMany: async () => enrollments },
    journeyActivityDoc: { findMany: async ({ where }: any) => activities.filter(a => where.enrollmentId.in.includes(a.enrollmentId)) },
    journeyTrackedLink: { findMany: async ({ where }: any) => links.filter(l => where.enrollmentId.in.includes(l.enrollmentId)) },
  };
}

test('counts campaign and journey WhatsApp engagement for segment members only', async () => {
  current = fakeDb();
  const { getSegmentEngagement } = await import('../engagement');
  const result = await getSegmentEngagement('store-1', members);

  assert.deepEqual(
    { sent: result.bySource.campaigns.sent, delivered: result.bySource.campaigns.delivered, read: result.bySource.campaigns.read, clicked: result.bySource.campaigns.clicked, failed: result.bySource.campaigns.failed },
    { sent: 2, delivered: 2, read: 1, clicked: 1, failed: 1 },
  );
  assert.deepEqual(
    { sent: result.bySource.journeys.sent, delivered: result.bySource.journeys.delivered, read: result.bySource.journeys.read, clicked: result.bySource.journeys.clicked, failed: result.bySource.journeys.failed },
    { sent: 1, delivered: 1, read: 1, clicked: 1, failed: 1 },
  );
  assert.equal(result.sent, 3);
  assert.equal(result.failed, 2);
});

test('sums attributed revenue from campaign conversions and journey conversion values', async () => {
  current = fakeDb();
  const { getSegmentEngagement } = await import('../engagement');
  const result = await getSegmentEngagement('store-1', members);
  assert.equal(result.attributedRevenue, 2499);
  assert.equal(result.attributedOrders, 2);
  assert.deepEqual(result.revenueByMonth, [
    { month: '2026-11', revenue: 999 },
    { month: '2026-12', revenue: 1500 },
  ]);
});

test('identity matching covers contact_<id>, raw ids, phones and lowercased emails', async () => {
  const { memberIdentities } = await import('../engagement');
  const { ids, phones, emails } = memberIdentities(members);
  for (const id of ['c1', 'contact_c1', '111', 'contact_111', 'c2', 'contact_c2']) assert.ok(ids.has(id), id);
  assert.ok(phones.has('919876543210'));
  assert.ok(emails.has('a@example.com'));
});
