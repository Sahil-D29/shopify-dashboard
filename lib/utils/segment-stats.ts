import type { SegmentGroup } from '@/lib/types/segment';
import type { ShopifyClient } from '@/lib/shopify/api-helper';
import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import { dataNeeds, incompleteCondition, matchesGroups, type CustomerEnrichment, type StorefrontKind } from '@/lib/segments/evaluator';
import {
  loadCampaignLogs, loadCarts, loadChats, loadCollections, loadCustomEvents, loadFlows, loadJourneys, loadOrders, loadPeople,
  loadProducts, loadStorefront, personKeys, recordsOf, withContacts, withReplies, type AudiencePerson,
} from '@/lib/segments/data';
import { calculateRFMScores } from '@/lib/segments/rfm';

/** The chosen people of a hand-picked segment; undefined for a segment built from conditions. */
export function handPickedIds(filters: unknown): string[] | undefined {
  const value = (filters ?? {}) as { type?: string; customerIds?: unknown };
  if (String(value.type ?? '').toLowerCase() !== 'custom') return undefined;
  return Array.isArray(value.customerIds) ? value.customerIds.map(String) : [];
}

export interface SegmentStatsOptions {
  /** Hand-picked segment: limit the audience to these contact or Shopify ids. */
  customerIds?: string[];
  client: ShopifyClient;
  segmentId?: string;
  conditionGroups?: SegmentGroup[];
  cacheKey?: string;
  forceRefresh?: boolean;
  sampleLimit?: number;
  customers?: ShopifyCustomer[];
  storeId?: string;
}

export interface SegmentStats {
  customerCount: number;
  totalValue: number;
  totalOrders: number;
  avgOrderValue: number;
  lastUpdated: number;
  customers?: ShopifyCustomer[];
  /** Set when the people could not be worked out. The count is then 0 and must not be used. */
  error?: string;
}

const CACHE_TTL = 2 * 60 * 1000; // 2 minutes
const statsCache = new Map<string, { stats: SegmentStats; timestamp: number }>();

function getCacheKey(options: SegmentStatsOptions): string {
  // The store and the rules are part of the key: a lookup without a store finds nobody, and an
  // edited segment must not show its old people.
  return options.cacheKey ?? JSON.stringify([options.storeId ?? 'no-store', options.segmentId ?? 'preview', options.conditionGroups ?? [], options.customerIds ?? null]);
}

function parseCurrency(value: string | number | undefined): number {
  if (typeof value === 'number') return value;
  const parsed = parseFloat(String(value ?? '').replace(/[^0-9.\-]/g, ''));
  return Number.isNaN(parsed) ? 0 : parsed;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Conditions that only need contacts and our own records, so Shopify's customer list can be skipped. */
const LOCAL_FIELD = /^(custom_event:|contact_|wa_|chat_|campaign_|journey_|flow_|whatsapp_|in_journey$|received_template$|engaged_campaign_id$)/;
const LOCAL_FIELDS = new Set([
  'event_product_viewed', 'viewed_product', 'event_product_added_to_cart', 'added_product_to_cart',
  'event_product_removed_from_cart', 'event_collection_viewed', 'event_active_on_site', 'event_product_searched',
]);
export function needsShopifyCustomers(groups: SegmentGroup[]): boolean {
  const fields = (groups ?? []).flatMap(group => group.conditions ?? []).map(condition => String(condition.field));
  return fields.length === 0 || fields.some(field => !LOCAL_FIELD.test(field) && !LOCAL_FIELDS.has(field));
}

export interface MatchOptions {
  storeId?: string;
  client: ShopifyClient;
  fresh?: boolean;
  /** Segments being worked out right now, so one that refers to itself is refused. */
  path?: string[];
  /** Set when `people` is not the whole store: orders are then looked up per person. */
  partial?: boolean;
}

/** The people who match the conditions. Throws when the data for a condition cannot be loaded. */
export async function matchPeople(people: AudiencePerson[], groups: SegmentGroup[], options: MatchOptions): Promise<AudiencePerson[]> {
  if (!(groups ?? []).some(group => group.conditions?.length)) return people;
  const incomplete = incompleteCondition(groups);
  if (incomplete) throw new Error(incomplete);

  const { storeId, client, fresh = false } = options;
  const needs = dataNeeds(groups);
  const single = options.partial && people.length === 1 && /^\d+$/.test(String(people[0].id)) ? String(people[0].id) : undefined;
  // A person handed in by a journey may come without Shopify's order total.
  if (options.partial && people.some(person => person.orders_count === undefined)) {
    needs.orders ||= groups.some(group => group.conditions?.some(condition => /order|spent|buyer_type|clv|churn|rfm/.test(String(condition.field))));
  }

  const [orders, carts, products, collections, campaigns, journeys, flows, chats, customEvents, segments] = await Promise.all([
    needs.orders ? loadOrders(storeId, client, fresh, single) : undefined,
    needs.carts ? loadCarts(storeId, client, fresh) : undefined,
    needs.products ? loadProducts(storeId, client) : undefined,
    needs.collections.length ? loadCollections(storeId, client, needs.collections) : undefined,
    needs.campaigns && storeId ? loadCampaignLogs(storeId) : undefined,
    needs.journeys && storeId ? loadJourneys(storeId) : undefined,
    needs.flows && storeId ? loadFlows(storeId) : undefined,
    needs.chat && storeId ? loadChats(storeId) : undefined,
    needs.customEvents.length && storeId ? loadCustomEvents(storeId, needs.customEvents) : undefined,
    needs.segments.length ? segmentMembers(people, needs.segments, options) : undefined,
  ]);
  const storefront = needs.storefront && storeId ? await loadStorefront(storeId, products) : undefined;

  const keysOf = new Map(people.map(person => [person, personKeys(person)]));
  const rfm = needs.rfm
    ? calculateRFMScores(people, orders && new Map(people.map(person => [person.id, Date.parse(String(recordsOf(orders, keysOf.get(person)!)[0]?.created_at ?? ''))])))
    : undefined;

  return people.filter(person => {
    const keys = keysOf.get(person)!;
    const enrichment: CustomerEnrichment = { contact: person.__contact, products, collections, rfm: rfm?.get(person.id) };
    if (orders) enrichment.orders = recordsOf(orders, keys);
    if (carts) enrichment.carts = recordsOf(carts, keys);
    if (journeys) enrichment.journeys = recordsOf(journeys, keys);
    if (flows) enrichment.flows = recordsOf(flows, keys);
    if (chats) {
      enrichment.conversations = recordsOf(chats.conversations, keys);
      enrichment.messages = recordsOf(chats.messages, keys);
    }
    if (campaigns) enrichment.campaignLogs = withReplies(recordsOf(campaigns, keys), enrichment.messages ?? []);
    if (storefront) {
      const seen: Partial<Record<StorefrontKind, NonNullable<CustomerEnrichment['carts']>>> = {};
      for (const { kind, record } of recordsOf(storefront, keys)) (seen[kind] ??= []).push(record);
      enrichment.storefront = seen;
    }
    if (customEvents) {
      const byName: NonNullable<CustomerEnrichment['customEvents']> = {};
      for (const { name, record } of recordsOf(customEvents, keys)) (byName[name] ??= []).push(record);
      enrichment.customEvents = byName;
    }
    if (segments) enrichment.segments = [...segments].filter(([, members]) => members.has(person)).map(([id]) => id);
    return matchesGroups(person, groups, enrichment);
  });
}

/** The hand-picked people of a segment, or everyone its conditions match. */
export async function matchSegment(people: AudiencePerson[], segment: { id: string; name?: string; filters: unknown }, options: MatchOptions): Promise<AudiencePerson[]> {
  const path = options.path ?? [];
  if (path.includes(segment.id)) throw new Error(`The segment "${segment.name ?? segment.id}" refers to itself.`);
  const groups = ((segment.filters ?? {}) as { conditionGroups?: SegmentGroup[] }).conditionGroups ?? [];
  if (hasUnsupportedRules(groups)) throw new Error(`The segment "${segment.name ?? segment.id}" uses an old event rule that no longer works.`);
  return matchPeople(pick(people, handPickedIds(segment.filters)), groups, { ...options, path: [...path, segment.id] });
}

/**
 * Old segments can hold `eventRules`, which nothing evaluates any more. Ignoring them would widen
 * the segment (with no other condition, to the whole store), so such a segment is never used.
 */
export const hasUnsupportedRules = (groups: SegmentGroup[]): boolean =>
  groups.some(group => ((group as { eventRules?: unknown[] }).eventRules?.length ?? 0) > 0);

function pick(people: AudiencePerson[], ids: string[] | undefined): AudiencePerson[] {
  if (!ids) return people;
  const picked = new Set(ids.map(String));
  return people.filter(person => picked.has(String(person.id)) || person.__eventKeys.some(key => picked.has(key)));
}

async function segmentMembers(people: AudiencePerson[], ids: string[], options: MatchOptions): Promise<Map<string, Set<AudiencePerson>>> {
  const { prisma } = await import('@/lib/prisma');
  const segments = options.storeId ? await prisma.segment.findMany({ where: { id: { in: ids }, storeId: options.storeId } }) : [];
  if (segments.length !== ids.length) throw new Error('A segment used in these conditions no longer exists.');
  const members = await Promise.all(segments.map(segment => matchSegment(people, segment, options)));
  return new Map(segments.map((segment, i) => [segment.id, new Set(members[i])]));
}

export async function calculateSegmentStats(options: SegmentStatsOptions): Promise<SegmentStats> {
  const now = Date.now();
  const cacheKey = getCacheKey(options);
  const cached = options.forceRefresh || options.customers ? undefined : statsCache.get(cacheKey);
  const limited = (stats: SegmentStats): SegmentStats =>
    typeof options.sampleLimit === 'number' ? { ...stats, customers: stats.customers?.slice(0, options.sampleLimit) } : { ...stats };
  if (cached && now - cached.timestamp < CACHE_TTL) return limited(cached.stats);

  const groups = options.conditionGroups ?? [];
  let matched: AudiencePerson[] = [];
  let error: string | undefined;
  try {
    let people: AudiencePerson[];
    if (options.customers) people = await withContacts(options.storeId, options.customers);
    else {
      const loaded = await loadPeople(options.storeId, options.client, { needShopify: needsShopifyCustomers(groups), fresh: options.forceRefresh });
      if (loaded.shopifyError) throw new Error(loaded.shopifyError);
      people = loaded.people;
    }
    matched = await matchPeople(pick(people, options.customerIds), groups, {
      storeId: options.storeId, client: options.client, fresh: options.forceRefresh, partial: Boolean(options.customers),
      path: options.segmentId ? [options.segmentId] : [],
    });
  } catch (cause) {
    error = message(cause);
    console.warn('[SegmentStats] Could not work out the segment:', error);
  }

  const totalValue = matched.reduce((sum, person) => sum + parseCurrency(person.total_spent), 0);
  const totalOrders = matched.reduce((sum, person) => sum + Number(person.orders_count || 0), 0);
  const stats: SegmentStats = {
    customerCount: matched.length,
    totalValue,
    totalOrders,
    avgOrderValue: totalOrders > 0 ? totalValue / totalOrders : 0,
    lastUpdated: now,
    customers: matched,
    ...(error ? { error } : {}),
  };
  if (!error && !options.customers) {
    for (const [key, entry] of statsCache) if (now - entry.timestamp > CACHE_TTL) statsCache.delete(key);
    statsCache.set(cacheKey, { stats, timestamp: now });
  }
  return limited(stats);
}
