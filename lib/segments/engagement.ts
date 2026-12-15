import { prisma } from '@/lib/prisma';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';

/** A resolved segment member (ShopifyCustomer-shaped; id may be a Shopify id or a Contact id). */
export interface SegmentMember {
  id?: string | number | null;
  email?: string | null;
  phone?: string | null;
  __eventKeys?: Array<string | number> | null;
}

export interface EngagementCounts {
  sent: number;
  delivered: number;
  read: number;
  clicked: number;
  failed: number;
  attributedOrders: number;
  attributedRevenue: number;
}

export interface SegmentEngagement extends EngagementCounts {
  bySource: { campaigns: EngagementCounts; journeys: EngagementCounts };
  /** Attributed revenue per month (YYYY-MM), oldest first. */
  revenueByMonth: Array<{ month: string; revenue: number }>;
}

const CHUNK = 1000;
const emptyCounts = (): EngagementCounts => ({
  sent: 0, delivered: 0, read: 0, clicked: 0, failed: 0, attributedOrders: 0, attributedRevenue: 0,
});

function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

const record = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};

const phoneKey = (value: unknown): string => {
  if (typeof value !== 'string' || !value.trim() || value.includes(':')) return '';
  return normalizePhone(value);
};

/** Every id / phone / email the members are known by, in the forms the message logs use. */
export function memberIdentities(members: SegmentMember[]) {
  const ids = new Set<string>();
  const phones = new Set<string>();
  const emails = new Set<string>();
  for (const member of members) {
    const keys = [member.id, ...(member.__eventKeys ?? [])];
    for (const key of keys) {
      if (key === null || key === undefined || key === '') continue;
      const id = String(key);
      ids.add(id);
      if (id.startsWith('contact_')) ids.add(id.slice('contact_'.length));
      else ids.add(`contact_${id}`);
    }
    const phone = phoneKey(member.phone);
    if (phone) phones.add(phone);
    const email = member.email?.trim().toLowerCase();
    if (email) emails.add(email);
  }
  return { ids, phones, emails };
}

const monthOf = (date: Date | string | null | undefined): string | null => {
  if (!date) return null;
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? null : `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};

const RANK: Record<string, number> = { SENT: 1, ACCEPTED: 1, DELIVERED: 2, READ: 3 };

/**
 * WhatsApp engagement + attributed revenue for the people currently in a segment,
 * across campaigns (CampaignLog) and journeys (journey enrollment/activity docs).
 */
export async function getSegmentEngagement(storeId: string, members: SegmentMember[]): Promise<SegmentEngagement> {
  const { ids, phones, emails } = memberIdentities(members);
  const campaigns = emptyCounts();
  const journeys = emptyCounts();
  const revenue = new Map<string, number>();
  const addRevenue = (when: Date | string | null | undefined, amount: number) => {
    const month = monthOf(when);
    if (month && amount > 0) revenue.set(month, (revenue.get(month) ?? 0) + amount);
  };

  // Campaigns — CampaignLog.customerId is the audience id (Shopify id, contact id or contact_<id>).
  for (const batch of chunks([...ids])) {
    const logs = await prisma.campaignLog.findMany({
      where: { customerId: { in: batch }, campaign: { storeId } },
      select: {
        status: true, whatsappMessageId: true, deliveredAt: true, readAt: true,
        clickedAt: true, convertedAt: true, convertedAmount: true,
      },
    });
    for (const log of logs) {
      if (log.status === 'FAILED') { campaigns.failed += 1; continue; }
      if (!log.whatsappMessageId) continue;
      campaigns.sent += 1;
      if (log.deliveredAt || log.readAt) campaigns.delivered += 1;
      if (log.readAt) campaigns.read += 1;
      if (log.clickedAt) campaigns.clicked += 1;
      if (log.convertedAt) {
        campaigns.attributedOrders += 1;
        const amount = Number(log.convertedAmount ?? 0) || 0;
        campaigns.attributedRevenue += amount;
        addRevenue(log.convertedAt, amount);
      }
    }
  }

  // Journeys — match the store's enrollments to members by customer id, phone or email.
  const storeJourneys = await prisma.journeyDoc.findMany({ where: { storeId }, select: { id: true } });
  if (storeJourneys.length && (ids.size || phones.size || emails.size)) {
    const enrollments = await prisma.journeyEnrollmentDoc.findMany({
      where: { journeyId: { in: storeJourneys.map(j => j.id) } },
      select: { id: true, customerId: true, data: true },
    });
    const matched = enrollments.filter(enrollment => {
      const data = record(enrollment.data);
      if (ids.has(String(enrollment.customerId))) return true;
      const phone = phoneKey(data.customerPhone);
      if (phone && phones.has(phone)) return true;
      const email = typeof data.customerEmail === 'string' ? data.customerEmail.trim().toLowerCase() : '';
      return Boolean(email && emails.has(email));
    });

    for (const enrollment of matched) {
      const data = record(enrollment.data);
      const value = Number(data.conversionValue ?? 0) || 0;
      if (value > 0) {
        journeys.attributedOrders += 1;
        journeys.attributedRevenue += value;
        addRevenue(data.completedAt ?? data.lastActivityAt, value);
      }
    }

    const matchedIds = matched.map(e => e.id);
    for (const batch of chunks(matchedIds)) {
      const [activities, links] = await Promise.all([
        prisma.journeyActivityDoc.findMany({
          where: { enrollmentId: { in: batch } },
          select: { data: true },
          orderBy: { createdAt: 'asc' },
        }),
        prisma.journeyTrackedLink.findMany({
          where: { storeId, enrollmentId: { in: batch }, firstClickedAt: { not: null } },
          select: { enrollmentId: true, nodeId: true },
        }),
      ]);
      // Latest delivery state per provider message id.
      const messages = new Map<string, string>();
      for (const activity of activities) {
        const outer = record(activity.data);
        const inner = record(outer.data);
        if (outer.eventType === 'whatsapp_sent') {
          const messageId = String(record(inner.result).messageId ?? inner.messageId ?? `sent:${messages.size}`);
          if (!messages.has(messageId)) messages.set(messageId, 'SENT');
        } else if (outer.eventType === 'whatsapp_status' || outer.eventType === 'delivery_failed') {
          const messageId = String(inner.messageId ?? '');
          if (!messageId) continue;
          const status = String(inner.status ?? (outer.eventType === 'delivery_failed' ? 'FAILED' : '')).toUpperCase();
          const current = messages.get(messageId) ?? 'SENT';
          if (status === 'FAILED' || (RANK[status] ?? 0) > (RANK[current] ?? 0)) messages.set(messageId, status);
        }
      }
      for (const status of messages.values()) {
        if (status === 'FAILED') { journeys.failed += 1; continue; }
        journeys.sent += 1;
        if ((RANK[status] ?? 0) >= 2) journeys.delivered += 1;
        if (status === 'READ') journeys.read += 1;
      }
      journeys.clicked += new Set(links.map(link => `${link.enrollmentId}:${link.nodeId}`)).size;
    }
  }

  const total = emptyCounts();
  for (const key of Object.keys(total) as Array<keyof EngagementCounts>) {
    total[key] = campaigns[key] + journeys[key];
  }
  total.attributedRevenue = Math.round(total.attributedRevenue * 100) / 100;

  return {
    ...total,
    bySource: { campaigns, journeys },
    revenueByMonth: [...revenue.entries()]
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([month, value]) => ({ month, revenue: Math.round(value * 100) / 100 })),
  };
}
