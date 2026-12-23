/**
 * Link tracking + purchase attribution for WhatsApp messages.
 *
 * Every link we send (campaign, journey, chatbot) becomes app.dorza.io/l/<code>.
 * Clicking it counts the click and redirects to the destination with
 *   utm_source=dorza&utm_medium=whatsapp&utm_campaign=<name>&dza_ref=<code>
 * Shopify keeps that first landing URL on the order (landing_site), so when the
 * order webhook arrives we read dza_ref and credit the order to the link
 * (and to the campaign / journey / chatbot that sent it).
 *
 * Template URL buttons with a dynamic suffix can't point at our domain (Meta fixes
 * the base URL at approval), so there we only append the UTM tags + dza_ref to the
 * suffix: the purchase is still attributed, but clicks without a purchase aren't counted.
 */
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { getBaseUrl } from '@/lib/utils/getBaseUrl';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';
import { defaultUtm, resolveUtm, slug, tagUrl, type UtmSettings } from './utm';

export type LinkSource = 'campaign' | 'journey' | 'chatbot';

export interface LinkTracking {
  storeId: string;
  source: LinkSource;
  sourceId: string;
  sourceName?: string;
  stepId?: string | null;
  refId?: string | null;
  phone?: string | null;
  contactId?: string | null;
  /** UTM values chosen for this campaign or journey step; blanks use the defaults. */
  utm?: UtmSettings | null;
  /** Default utm_content for a step (its template name). */
  contentName?: string | null;
}

/** Window in which an order without dza_ref can still be credited to a click by the same phone. */
const FALLBACK_WINDOW_MS = 72 * 60 * 60 * 1000;
const URL_RE = /https?:\/\/[^\s<>"'`]+/gi;
const HAS_URL = /https?:\/\//i;

export function trackedLinkBase(): string {
  return `${getBaseUrl()}/l/`;
}

function newCode(): string {
  return crypto.randomBytes(6).toString('base64url'); // 8 chars
}

type UtmSource = Pick<LinkTracking, 'source' | 'sourceName' | 'stepId' | 'utm' | 'contentName'>;

function addUtm(destination: string, tracking: UtmSource): string {
  const content = tracking.stepId ? tracking.contentName || tracking.stepId : null;
  return tagUrl(destination, resolveUtm(tracking.utm, defaultUtm(tracking.sourceName || tracking.source, content)));
}

/** Destination with UTM tags and our reference added (existing UTM values are kept). */
export function withUtm(destination: string, tracking: UtmSource, code: string): string {
  let url: URL;
  try {
    url = new URL(addUtm(destination, tracking));
  } catch {
    return destination;
  }
  url.searchParams.set('dza_ref', code);
  return url.toString();
}

/** Split off trailing punctuation that is part of the sentence, not the URL. */
function splitTrailing(raw: string): [string, string] {
  const match = raw.match(/[.,;:!?)\]}'"]+$/);
  return match ? [raw.slice(0, -match[0].length), match[0]] : [raw, ''];
}

export async function createTrackedLink(
  tracking: LinkTracking,
  destination: string,
  options: { clickTracked?: boolean } = {},
) {
  const code = newCode();
  const link = await prisma.trackedLink.create({
    data: {
      code,
      storeId: tracking.storeId,
      source: tracking.source,
      sourceId: tracking.sourceId,
      sourceName: tracking.sourceName ?? '',
      stepId: tracking.stepId ?? null,
      refId: tracking.refId ?? null,
      phone: tracking.phone ? normalizePhone(tracking.phone) : null,
      contactId: tracking.contactId ?? null,
      // Stored with its tags, so a click weeks later still uses the values chosen at send time.
      destination: addUtm(destination, tracking),
      clickTracked: options.clickTracked ?? true,
    },
  });
  return { id: link.id, code, url: `${trackedLinkBase()}${code}` };
}

/** Replace every http(s) URL in a text with a tracked short link. */
export async function trackTextLinks(text: string, tracking: LinkTracking): Promise<{ text: string; linkIds: string[] }> {
  const base = trackedLinkBase();
  const matches = [...new Set(text.match(URL_RE) ?? [])];
  if (!matches.length) return { text, linkIds: [] };
  const linkIds: string[] = [];
  let out = text;
  for (const raw of matches) {
    const [url] = splitTrailing(raw);
    if (url.startsWith(base)) continue;
    try {
      new URL(url);
    } catch {
      continue;
    }
    const link = await createTrackedLink(tracking, url);
    linkIds.push(link.id);
    out = out.split(url).join(link.url);
  }
  return { text: out, linkIds };
}

type TemplateButton = { type?: string; url?: string };
type PayloadComponent = { type?: string; sub_type?: string; index?: string | number; parameters?: Array<{ type?: string; text?: string }> };

/**
 * Track links inside a built Meta template payload (mutates it):
 * - URLs inside text parameters (body/header variables) → tracked short links;
 * - dynamic URL button suffixes → UTM tags + dza_ref appended (purchase attribution).
 */
export async function trackTemplatePayload(
  template: { components?: PayloadComponent[] },
  buttons: TemplateButton[],
  tracking: LinkTracking,
): Promise<string[]> {
  const linkIds: string[] = [];
  for (const component of template.components ?? []) {
    const type = String(component.type ?? '').toLowerCase();
    if (type === 'button' && String(component.sub_type ?? '').toLowerCase() === 'url') {
      const button = buttons[Number(component.index ?? 0)];
      const param = component.parameters?.[0];
      if (!button?.url || !param || typeof param.text !== 'string') continue;
      const prefix = button.url.split('{{')[0];
      const full = `${prefix}${param.text}`;
      try {
        new URL(full);
      } catch {
        continue;
      }
      const link = await createTrackedLink(tracking, full, { clickTracked: false });
      linkIds.push(link.id);
      const tagged = withUtm(full, tracking, link.code);
      if (tagged.startsWith(prefix)) param.text = tagged.slice(prefix.length);
      continue;
    }
    for (const param of component.parameters ?? []) {
      if (param.type === 'text' && typeof param.text === 'string' && HAS_URL.test(param.text)) {
        const result = await trackTextLinks(param.text, tracking);
        param.text = result.text;
        linkIds.push(...result.linkIds);
      }
    }
  }
  return linkIds;
}

/** After the message was accepted, remember which WhatsApp message the links went out in. */
export async function setLinksMessageId(linkIds: string[], messageId: string | undefined | null) {
  if (!linkIds.length || !messageId) return;
  await prisma.trackedLink.updateMany({ where: { id: { in: linkIds } }, data: { messageId } });
}

/** Count a click and return where to send the customer (null if unknown). */
export async function recordLinkClick(code: string): Promise<string | null> {
  const link = await prisma.trackedLink.findUnique({ where: { code } });
  if (!link) return null;
  const now = new Date();
  const first = await prisma.trackedLink.updateMany({
    where: { id: link.id, firstClickedAt: null },
    data: { firstClickedAt: now, lastClickedAt: now, clickCount: { increment: 1 } },
  });
  if (!first.count) {
    await prisma.trackedLink.update({ where: { id: link.id }, data: { lastClickedAt: now, clickCount: { increment: 1 } } });
  } else {
    await onFirstClick(link, now).catch(error => console.error('[links] first-click bookkeeping failed:', error));
  }
  return withUtm(link.destination, link as LinkTracking, link.code);
}

type LinkRow = NonNullable<Awaited<ReturnType<typeof prisma.trackedLink.findUnique>>>;

async function campaignLogFor(link: LinkRow) {
  if (link.source !== 'campaign' || !link.messageId) return null;
  return prisma.campaignLog.findFirst({ where: { campaignId: link.sourceId, whatsappMessageId: link.messageId } });
}

async function onFirstClick(link: LinkRow, now: Date) {
  if (link.source === 'campaign') {
    const log = await campaignLogFor(link);
    if (log && !log.clickedAt) {
      const claimed = await prisma.campaignLog.updateMany({
        where: { id: log.id, clickedAt: null },
        data: { clickedAt: now, ...(log.status === 'CONVERTED' ? {} : { status: 'CLICKED' }) },
      });
      if (claimed.count) await prisma.campaign.update({ where: { id: link.sourceId }, data: { totalClicked: { increment: 1 } } });
    }
  } else if (link.source === 'journey' && link.refId) {
    await prisma.journeyActivityDoc.upsert({
      where: { id: `link:${link.id}` },
      update: {},
      create: {
        id: `link:${link.id}`,
        enrollmentId: link.refId,
        data: {
          id: `link:${link.id}`,
          enrollmentId: link.refId,
          timestamp: now.toISOString(),
          eventType: 'link_clicked',
          data: { nodeId: link.stepId, messageId: link.messageId, url: link.destination },
        },
      },
    });
  }
}

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function refFromOrder(order: Json, shopDomain: string): string | null {
  const noteAttrs = Array.isArray(order.note_attributes) ? (order.note_attributes as Json[]) : [];
  const candidates = [
    order.landing_site,
    order.landing_site_ref,
    order.referring_site,
    ...noteAttrs.filter(a => /landing|dza_ref/i.test(String(a.name ?? ''))).map(a => a.value),
  ].filter((v): v is string => typeof v === 'string' && v.length > 0);
  for (const candidate of candidates) {
    try {
      const ref = new URL(candidate, `https://${shopDomain}`).searchParams.get('dza_ref');
      if (ref) return ref;
    } catch {
      const match = candidate.match(/dza_ref=([A-Za-z0-9_-]+)/);
      if (match) return match[1];
    }
  }
  return null;
}

function orderPhones(order: Json): string[] {
  const customer = isRecord(order.customer) ? order.customer : {};
  const billing = isRecord(order.billing_address) ? order.billing_address : {};
  const shipping = isRecord(order.shipping_address) ? order.shipping_address : {};
  const raw = [order.phone, customer.phone, billing.phone, shipping.phone].filter((v): v is string => typeof v === 'string' && v.trim().length > 0);
  const phones = new Set<string>();
  for (const value of raw) {
    const digits = normalizePhone(value);
    if (digits.length >= 10) {
      phones.add(digits);
      if (digits.length === 10) phones.add(`91${digits}`); // Indian numbers saved without country code
    }
  }
  return [...phones];
}

/**
 * Credit a new Shopify order to the WhatsApp link that brought the customer:
 * 1. the dza_ref in the order's landing URL (exact), else
 * 2. the latest clicked link sent to the same phone in the last 72 hours.
 * Returns the link it was credited to, or null.
 */
export async function attributeOrderToLink(storeId: string, shopDomain: string, order: Json) {
  const orderId = String(order.id ?? '');
  const amount = Number(order.total_price ?? 0);
  if (!orderId || !Number.isFinite(amount)) return null;

  const already = await prisma.trackedLink.findFirst({ where: { storeId, convertedOrderId: orderId } });
  if (already) return already;

  let link: LinkRow | null = null;
  let method = 'dza_ref';
  const ref = refFromOrder(order, shopDomain);
  if (ref) link = await prisma.trackedLink.findFirst({ where: { code: ref, storeId } });
  if (!link) {
    const phones = orderPhones(order);
    if (phones.length) {
      method = 'phone_click_72h';
      link = await prisma.trackedLink.findFirst({
        where: {
          storeId,
          phone: { in: phones },
          convertedAt: null,
          lastClickedAt: { gte: new Date(Date.now() - FALLBACK_WINDOW_MS) },
        },
        orderBy: { lastClickedAt: 'desc' },
      });
    }
  }
  if (!link) return null;

  const now = new Date();
  // A link can be credited with one order: claim it.
  const claimed = await prisma.trackedLink.updateMany({
    where: { id: link.id, convertedOrderId: null },
    data: {
      convertedAt: now,
      convertedOrderId: orderId,
      convertedAmount: amount,
      currency: typeof order.currency === 'string' ? order.currency : null,
      // Reaching the store through the link is a click, even when we couldn't count it (template buttons).
      ...(link.firstClickedAt ? {} : { firstClickedAt: now, lastClickedAt: now, clickCount: { increment: 1 } }),
    },
  });
  if (!claimed.count) return null;
  if (!link.firstClickedAt) await onFirstClick(link, now).catch(() => {});

  if (link.source === 'campaign') {
    const log = await campaignLogFor(link);
    if (log && !log.convertedOrderId) {
      await prisma.campaignLog.update({
        where: { id: log.id },
        data: {
          status: 'CONVERTED',
          convertedAt: now,
          convertedOrderId: orderId,
          convertedAmount: amount,
          clickedAt: log.clickedAt ?? now,
          metadata: {
            ...(isRecord(log.metadata) ? log.metadata : {}),
            attribution: { verified: true, source: 'dorza_link', method, shopDomain, campaignId: link.sourceId, linkId: link.id },
          },
        },
      });
      await prisma.campaign.update({
        where: { id: link.sourceId },
        data: { totalConverted: { increment: 1 }, totalRevenue: { increment: amount } },
      });
    }
  } else if (link.source === 'journey' && link.refId) {
    await prisma.journeyActivityDoc.upsert({
      where: { id: `order:${orderId}` },
      update: {},
      create: {
        id: `order:${orderId}`,
        enrollmentId: link.refId,
        data: {
          id: `order:${orderId}`,
          enrollmentId: link.refId,
          timestamp: now.toISOString(),
          eventType: 'order_attributed',
          data: { nodeId: link.stepId, orderId, amount, linkId: link.id, method },
        },
      },
    });
  }
  console.log(`[links] Order ${orderId} attributed to ${link.source} ${link.sourceId} via ${method}`);
  await tagShopifyOrder(storeId, orderId, link).catch((error) =>
    console.warn(`[links] Could not tag order ${orderId} in Shopify:`, error instanceof Error ? error.message : error),
  );
  return link;
}

/** Shopify order tags for an order credited to a WhatsApp link, e.g. dorza, dorza-chatbot, dorza-diwali-sale. */
export function orderTagsFor(link: { source: string; sourceName?: string | null }): string[] {
  const tags = ['dorza', `dorza-${link.source}`];
  const name = slug(link.sourceName ?? '');
  if (name) tags.push(`dorza-${name}`.slice(0, 40).replace(/-+$/, ''));
  return tags;
}

/** Adds the Dorza tags to the order in Shopify admin (tagsAdd keeps the order's existing tags). */
async function tagShopifyOrder(storeId: string, orderId: string, link: { source: string; sourceName?: string | null }) {
  // Loaded here so sending messages doesn't pull in Shopify token handling.
  const { getStoreAccessTokenById } = await import('@/lib/shopify/expiring-token');
  const auth = await getStoreAccessTokenById(storeId);
  if (!auth) return;
  const { SHOPIFY_API_VERSION } = await import('@/lib/shopify/api-version');
  const response = await fetch(`https://${auth.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': auth.token },
    body: JSON.stringify({
      query: 'mutation($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }',
      variables: { id: `gid://shopify/Order/${orderId}`, tags: orderTagsFor(link) },
    }),
  });
  const json: any = await response.json().catch(() => ({}));
  const problem = json.errors?.[0]?.message ?? json.data?.tagsAdd?.userErrors?.[0]?.message;
  if (!response.ok || problem) throw new Error(problem ?? `HTTP ${response.status}`);
}

/** Clicks / orders / revenue from tracked links, per source id (for reports). */
export async function linkTotals(storeId: string, source: LinkSource, sourceIds?: string[]) {
  const rows = await prisma.trackedLink.groupBy({
    by: ['sourceId'],
    where: { storeId, source, ...(sourceIds ? { sourceId: { in: sourceIds } } : {}) },
    _sum: { clickCount: true, convertedAmount: true },
    _count: { convertedOrderId: true, firstClickedAt: true },
  });
  return Object.fromEntries(
    rows.map(r => [r.sourceId, { clicks: r._sum.clickCount ?? 0, clickedLinks: r._count.firstClickedAt, orders: r._count.convertedOrderId, revenue: r._sum.convertedAmount ?? 0 }]),
  );
}
