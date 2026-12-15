export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';

export interface ActivityItem {
  id: string;
  at: string;
  kind: 'event' | 'journey' | 'campaign' | 'consent' | 'order';
  title: string;
  detail?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}

const record = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};

const humanize = (value: string) =>
  value.replace(/^custom:/, '').replace(/[_-]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());

const REASONS: Record<string, string> = {
  consent_required: 'no WhatsApp opt-in',
  purchase_completed: 'customer purchased',
  goal_achieved: 'goal reached',
};

/**
 * GET /api/chat/conversations/[id]/activity
 * Timeline for the conversation's contact: storefront/webhook events, journeys,
 * campaign messages and WhatsApp consent changes, newest first.
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  const { id } = await params;

  const conversation = await prisma.conversation.findFirst({
    where: { id, storeId },
    select: { contact: { select: { id: true, phone: true, email: true, shopifyCustomerId: true } } },
  });
  const contact = conversation?.contact;
  if (!contact) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });

  const phone = normalizePhone(contact.phone ?? '');
  const email = contact.email?.toLowerCase() ?? null;
  const ids = [contact.id, `contact_${contact.id}`, ...(contact.shopifyCustomerId ? [contact.shopifyCustomerId] : [])];
  const items: ActivityItem[] = [];

  try {
    const [events, consents, logs, journeys] = await Promise.all([
      prisma.storefrontEvent.findMany({
        where: { storeId, customerId: { in: ids } },
        orderBy: { createdAt: 'desc' },
        take: 30,
        select: { id: true, eventType: true, resourceTitle: true, metadata: true, createdAt: true },
      }),
      prisma.whatsAppConsentEvent.findMany({
        where: { storeId, OR: [{ contactId: contact.id }, ...(phone ? [{ phone }] : [])] },
        orderBy: { occurredAt: 'desc' },
        take: 10,
        select: { id: true, status: true, source: true, occurredAt: true },
      }),
      prisma.campaignLog.findMany({
        where: { customerId: { in: ids }, campaign: { storeId } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true, status: true, createdAt: true, deliveredAt: true, readAt: true, clickedAt: true,
          convertedAt: true, convertedAmount: true, error: true, campaign: { select: { name: true } },
        },
      }),
      prisma.journeyDoc.findMany({ where: { storeId }, select: { id: true, data: true } }),
    ]);

    for (const event of events) {
      const meta = record(event.metadata);
      const value = Number(meta.total_price ?? meta.value ?? 0);
      items.push({
        id: `event:${event.id}`,
        at: event.createdAt.toISOString(),
        kind: 'event',
        title: humanize(event.eventType),
        detail: [event.resourceTitle, value > 0 ? `₹${value.toLocaleString('en-IN')}` : null, meta.source === 'webhook' && meta.webhookIntegrationName ? `via ${meta.webhookIntegrationName}` : null]
          .filter(Boolean).join(' · ') || undefined,
      });
    }

    for (const consent of consents) {
      const granted = consent.status === 'GRANTED';
      items.push({
        id: `consent:${consent.id}`,
        at: consent.occurredAt.toISOString(),
        kind: 'consent',
        title: granted ? 'Opted in to WhatsApp' : 'Opted out of WhatsApp',
        detail: `Source: ${humanize(consent.source)}`,
        tone: granted ? 'success' : 'danger',
      });
    }

    for (const log of logs) {
      const name = log.campaign?.name ?? 'Campaign';
      const failed = log.status === 'FAILED';
      const state = log.convertedAt ? 'converted' : log.clickedAt ? 'clicked' : log.readAt ? 'read' : log.deliveredAt ? 'delivered' : failed ? 'failed' : 'sent';
      items.push({
        id: `campaign:${log.id}`,
        at: (log.convertedAt ?? log.clickedAt ?? log.readAt ?? log.deliveredAt ?? log.createdAt).toISOString(),
        kind: log.convertedAt ? 'order' : 'campaign',
        title: `Campaign "${name}" ${state}`,
        detail: log.convertedAt && log.convertedAmount ? `Order ₹${Number(log.convertedAmount).toLocaleString('en-IN')}` : failed ? log.error ?? undefined : undefined,
        tone: log.convertedAt ? 'success' : failed ? 'danger' : 'default',
      });
    }

    // Journey enrollments for this contact (matched by id, phone or email).
    const journeyNames = new Map(journeys.map(j => [j.id, String(record(j.data).name ?? 'Journey')]));
    if (journeys.length) {
      const enrollments = await prisma.journeyEnrollmentDoc.findMany({
        where: { journeyId: { in: journeys.map(j => j.id) } },
        orderBy: { enteredAt: 'desc' },
        select: { id: true, journeyId: true, customerId: true, data: true, enteredAt: true },
      });
      const mine = enrollments.filter(e => {
        const data = record(e.data);
        return ids.includes(String(e.customerId)) ||
          (phone && normalizePhone(String(data.customerPhone ?? '')) === phone) ||
          (email && String(data.customerEmail ?? '').toLowerCase() === email);
      }).slice(0, 10);
      const activities = mine.length
        ? await prisma.journeyActivityDoc.findMany({
            where: { enrollmentId: { in: mine.map(e => e.id) } },
            orderBy: { createdAt: 'asc' },
            select: { id: true, enrollmentId: true, data: true, createdAt: true },
          })
        : [];
      for (const enrollment of mine) {
        const name = journeyNames.get(enrollment.journeyId) ?? 'Journey';
        items.push({ id: `journey:${enrollment.id}:entered`, at: enrollment.enteredAt.toISOString(), kind: 'journey', title: `Entered journey "${name}"` });
        const states = new Map<string, string>();
        for (const activity of activities.filter(a => a.enrollmentId === enrollment.id)) {
          const outer = record(activity.data);
          const inner = record(outer.data);
          const at = activity.createdAt.toISOString();
          if (outer.eventType === 'whatsapp_sent') {
            items.push({ id: `journey:${activity.id}`, at, kind: 'journey', title: `WhatsApp sent · ${name}`, detail: inner.template ? `Template: ${inner.template}` : undefined });
          } else if (outer.eventType === 'whatsapp_status') {
            const status = String(inner.status ?? '').toUpperCase();
            if ((status === 'DELIVERED' || status === 'READ') && !states.has(status)) {
              states.set(status, at);
              items.push({ id: `journey:${activity.id}`, at, kind: 'journey', title: `WhatsApp ${status.toLowerCase()} · ${name}`, tone: 'success' });
            }
          } else if (outer.eventType === 'delivery_failed') {
            items.push({ id: `journey:${activity.id}`, at, kind: 'journey', title: `WhatsApp failed · ${name}`, detail: inner.error, tone: 'danger' });
          } else if (outer.eventType === 'journey_suppressed') {
            items.push({ id: `journey:${activity.id}`, at, kind: 'journey', title: `Suppressed in "${name}"`, detail: REASONS[inner.reason] ?? inner.reason, tone: 'warning' });
          } else if (outer.eventType === 'journey_exited' || outer.eventType === 'goal_achieved') {
            const reason = String(inner.reason ?? inner.exitReason ?? outer.eventType);
            items.push({ id: `journey:${activity.id}`, at, kind: 'journey', title: `Exited "${name}"`, detail: REASONS[reason] ?? humanize(reason), tone: reason === 'purchase_completed' || reason === 'goal_achieved' ? 'success' : 'default' });
          }
        }
      }
    }
  } catch (error) {
    console.error('[chat activity] failed:', error);
    return NextResponse.json({ error: 'Failed to load activity' }, { status: 500 });
  }

  items.sort((a, b) => b.at.localeCompare(a.at));
  return NextResponse.json({ activity: items.slice(0, 50) });
}
