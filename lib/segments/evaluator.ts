import type { SegmentGroup, SegmentCondition } from '@/lib/types/segment';
import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import type { ShopifyOrder } from '@/lib/types/shopify-order';
import { dateConditionWindow, inTimeRange, isTimeWindowSet, resolveTimeRange, type TimeRange } from './time-range';

/**
 * Decides whether one person matches a segment's conditions.
 *
 * Three kinds of condition:
 *  - events ("did / did not", with where, count and when): EVENT_FIELDS and custom_event:*
 *  - lists (tags, sources, places, segments): listValues
 *  - single values (name, totals, dates): getFieldValue
 *
 * "Did not" is always the exact opposite of "did", so it includes people who never did it.
 */

const DAY = 86_400_000;

/** One thing that happened. `items` are its products; a "where" on products must hold for one item. */
export interface EventRecord {
  timestamp: number;
  props: Record<string, unknown>;
  items?: Array<Record<string, unknown>>;
}

export interface CampaignLogRecord {
  campaignId: string;
  templateName: string;
  campaignType: string;
  status: string;
  createdAt: number;
  deliveredAt: number | null;
  readAt: number | null;
  clickedAt: number | null;
  repliedAt: number | null;
  convertedAt: number | null;
}

export interface JourneyRecord {
  journeyId: string;
  status: string;
  currentNode: string;
  enrolledAt: number;
  completedAt: number | null;
}

export interface FlowRecord {
  flowId: string;
  completedAt: number | null;
  responseData: unknown;
  createdAt: number;
}

export interface ConversationRecord {
  status: string;
  assignedTo: string | null;
  lastMessageAt: number | null;
  closedAt: number | null;
  createdAt: number;
  unreadCount: number;
}

export interface MessageRecord {
  direction: string;
  status: string;
  createdAt: number;
}

export type StorefrontKind = 'viewed' | 'addedToCart' | 'removedFromCart' | 'collections' | 'searches' | 'active';

export interface ContactEnrichment {
  /** Every source of the contact: readable names (Nitro, Shopify…) and the stored source code. */
  sources: string[];
  optInStatus: string;
  optInAt: number | null;
  customFields: Record<string, unknown>;
  tags: string[];
  createdAt: number;
  shopifyCustomerId: string | null;
  email: string | null;
  phone: string | null;
}

export interface CustomerEnrichment {
  /** Newest first. */
  orders?: ShopifyOrder[];
  campaignLogs?: CampaignLogRecord[];
  carts?: EventRecord[];
  rfm?: { recency: number; frequency: number; monetary: number };
  storefront?: Partial<Record<StorefrontKind, EventRecord[]>>;
  journeys?: JourneyRecord[];
  flows?: FlowRecord[];
  conversations?: ConversationRecord[];
  messages?: MessageRecord[];
  contact?: ContactEnrichment;
  /** Keyed by event name, without the `custom:` prefix. */
  customEvents?: Record<string, EventRecord[]>;
  /** Ids of the referenced segments this person belongs to. */
  segments?: string[];
  /** Product details an order line does not carry, by product id. */
  products?: Map<string, { type: string; tags: string[]; vendor: string; title?: string; price?: number }>;
  /** Product ids by collection id. */
  collections?: Map<string, Set<string>>;
}

type Value = unknown;

const text = (value: unknown): string | undefined => (typeof value === 'string' ? value.trim().toLowerCase() : undefined);

const toNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value !== 'string' || !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const toTimestamp = (value: unknown): number | undefined => {
  if (value === null || value === undefined || value === '') return undefined;
  const at = typeof value === 'number' ? value : value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(at) && at > 0 ? at : undefined;
};

const splitList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : String(value ?? '').split(',')).map(item => String(item).trim()).filter(Boolean);

export const splitTags = (value: unknown): string[] => splitList(value);

// ─── Comparing ──────────────────────────────────────────────────────────────

/** Each negative operator is evaluated as "not" of its positive one. */
const OPPOSITE: Record<string, string> = {
  not_equals: 'equals',
  not_contains: 'contains',
  not_in: 'in',
  has_none: 'has_any',
  is_false: 'is_true',
  is_empty: 'is_not_empty',
  not_in_range: 'in_range',
};

function compareOne(value: Value, operator: string, target: Value): boolean {
  const a = text(value);
  const b = text(target);
  switch (operator) {
    case 'equals': {
      if (a !== undefined && b !== undefined) return a === b;
      const left = toNumber(value);
      return value === target || (left !== undefined && left === toNumber(target)) || (value !== undefined && value !== null && b !== undefined && String(value).toLowerCase() === b);
    }
    case 'contains': return a !== undefined && b !== undefined && a.includes(b);
    case 'starts_with': return a !== undefined && b !== undefined && a.startsWith(b);
    case 'ends_with': return a !== undefined && b !== undefined && a.endsWith(b);
    case 'in':
    case 'has_any': return splitList(target).some(item => compareOne(value, 'equals', item));
    case 'is_not_empty': return !(value === undefined || value === null || (typeof value === 'string' && !value.trim()));
    case 'is_true': return value === true || value === 'true' || value === 1;
    case 'in_last_days':
    case 'in_last_weeks':
    case 'in_last_months':
    case 'before_date':
    case 'after_date': {
      const range = resolveTimeRange(dateConditionWindow({ operator, value: target }));
      return !!range && inTimeRange(toTimestamp(value), range);
    }
  }
  const left = toNumber(value);
  if (left === undefined) return false;
  if (operator === 'between') {
    const [min, max] = (Array.isArray(target) ? target : String(target ?? '').split(',')).map(toNumber);
    return min !== undefined && max !== undefined && left >= min && left <= max;
  }
  const right = toNumber(target);
  if (right === undefined) return false;
  switch (operator) {
    case 'greater_than': return left > right;
    case 'less_than': return left < right;
    case 'greater_than_or_equal': return left >= right;
    case 'less_than_or_equal': return left <= right;
    default: return false;
  }
}

/** Compares a value, or a list of values where any one may match. */
function compare(value: Value, operator: string, target: Value): boolean {
  const positive = OPPOSITE[operator];
  if (positive) return !compare(value, positive, target);
  return Array.isArray(value) ? value.some(item => compareOne(item, operator, target)) : compareOne(value, operator, target);
}

// ─── Lists ──────────────────────────────────────────────────────────────────

let countryNames: Intl.DisplayNames | undefined;
export const canonicalCountry = (value: string): string => {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z]{2}$/.test(code)) return value.trim().toLowerCase();
  countryNames ??= new Intl.DisplayNames(['en'], { type: 'region' });
  return (countryNames.of(code) ?? code).toLowerCase();
};
/** Sources spell the same place differently: "National Capital Territory of Delhi" is Delhi. */
export const canonicalState = (value: string): string =>
  value.trim().toLowerCase().replace(/^national capital territory of /, '').replace(/&/g, 'and').replace(/\s+/g, ' ');

const CANONICAL: Record<string, (value: string) => string> = { location_country: canonicalCountry, location_state: canonicalState };

function primaryAddress(customer: ShopifyCustomer): Record<string, any> {
  return (customer.addresses?.find(address => address.default) ?? customer.addresses?.[0] ?? customer.default_address ?? {}) as Record<string, any>;
}

/** Shopify's address first, then the details another source (such as Nitro) saved on the contact. */
export function placeOf(customer: ShopifyCustomer, contact: Pick<ContactEnrichment, 'customFields'> | undefined, part: 'city' | 'state' | 'country' | 'postal'): string {
  const address = primaryAddress(customer);
  const fields = contact?.customFields ?? {};
  const fromShopify = { city: address.city, state: address.province, country: address.country ?? address.country_code, postal: address.zip }[part];
  const fromContact = part === 'postal' ? fields.postal ?? fields.pincode ?? fields.zip : fields[part] ?? fields[`custom_${part}`];
  return String(fromShopify || fromContact || '').trim();
}

const ordersCount = (customer: ShopifyCustomer, enrichment?: CustomerEnrichment) =>
  Math.max(Number(customer.orders_count) || 0, enrichment?.orders?.length ?? 0);

function listValues(customer: ShopifyCustomer, field: string, enrichment?: CustomerEnrichment): string[] | undefined {
  const contact = enrichment?.contact;
  const place = (part: Parameters<typeof placeOf>[2]) => { const value = placeOf(customer, contact, part); return value ? [value] : []; };
  switch (field) {
    case 'customer_tags': return [...new Set([...splitTags(customer.tags), ...(contact?.tags ?? [])])];
    case 'contact_tags': return contact?.tags ?? [];
    case 'wa_contact_source': return contact?.sources ?? ['Shopify', 'SHOPIFY'];
    case 'wa_opt_in_status': return [contact?.optInStatus || 'NOT_SET'];
    case 'location_country': return place('country');
    case 'location_city': return place('city');
    case 'location_state': return place('state');
    case 'in_segment': return enrichment?.segments ?? [];
    case 'in_journey': return (enrichment?.journeys ?? []).map(entry => entry.journeyId);
    case 'received_template': return received(enrichment).map(log => log.templateName).filter(Boolean);
    case 'engaged_campaign_id': return (enrichment?.campaignLogs ?? []).filter(isRead).map(log => log.campaignId);
    case 'buyer_type': { const orders = ordersCount(customer, enrichment); return [orders === 0 ? 'never' : orders === 1 ? 'first_time' : 'repeat']; }
    default: return undefined;
  }
}

function compareList(field: string, list: string[], operator: string, target: Value): boolean {
  const positive = OPPOSITE[operator];
  if (positive) return !compareList(field, list, positive, target);
  if (operator === 'is_not_empty') return list.length > 0;
  const canonical = CANONICAL[field] ?? ((value: string) => value.trim().toLowerCase());
  const own = list.map(canonical);
  if (operator === 'has_any' || operator === 'in') return splitList(target).some(item => own.includes(canonical(item)));
  if (operator === 'has_all') { const wanted = splitList(target); return wanted.length > 0 && wanted.every(item => own.includes(canonical(item))); }
  const wanted = canonical(String(target ?? ''));
  // Conditions saved with "contains" keep matching part of a tag, as they always did.
  if (operator === 'contains') return own.join(', ').includes(wanted);
  return own.some(item => compareOne(item, operator, wanted));
}

// ─── Events ─────────────────────────────────────────────────────────────────

const isCod = (order: ShopifyOrder) =>
  [...(order.payment_gateway_names ?? []), order.gateway ?? ''].some(name => /cash on delivery|\bcod\b/i.test(name));

function orderRecord(order: ShopifyOrder, enrichment: CustomerEnrichment, at: unknown = order.created_at): EventRecord {
  const raw = order as ShopifyOrder & Record<string, any>;
  const gateways = order.payment_gateway_names ?? [];
  return {
    timestamp: toTimestamp(at) ?? 0,
    props: {
      order_total: Number(order.total_price || 0),
      discount_code: (raw.discount_codes ?? []).map((discount: any) => discount.code).filter(Boolean),
      payment_method: gateways,
      payment_type: isCod(order) ? 'cod' : gateways.length || order.gateway ? 'prepaid' : '',
      shipping_method: (raw.shipping_lines ?? []).map((line: any) => line.title).filter(Boolean),
      fulfillment_status: order.fulfillment_status || 'unfulfilled',
      financial_status: order.financial_status || '',
      item_count: (order.line_items ?? []).reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
    },
    items: (order.line_items ?? []).map(item => {
      const line = item as typeof item & Record<string, any>;
      const id = String(line.product_id ?? '');
      const product = enrichment.products?.get(id);
      const name = item.title || item.name || '';
      const vendor = line.vendor || product?.vendor || '';
      return {
        product_id: id, product_name: name, product_title: name,
        product_price: Number(item.price || 0),
        product_vendor: vendor, vendor,
        product_type: product?.type ?? '',
        product_tags: product?.tags ?? [],
        quantity: Number(item.quantity) || 0,
        sku: line.sku || '',
      };
    }),
  };
}

const ordersWhere = (enrichment: CustomerEnrichment, keep: (order: any) => boolean, at?: (order: any) => unknown) =>
  (enrichment.orders ?? []).filter(keep).map(order => orderRecord(order, enrichment, at?.(order) ?? order.created_at));

const fulfilments = (order: any): any[] => order.fulfillments ?? [];
const shipmentAt = (...states: string[]) => (order: any) => fulfilments(order).find(item => states.includes(item?.shipment_status))?.updated_at;
const hasShipment = (...states: string[]) => (order: any) => fulfilments(order).some(item => states.includes(item?.shipment_status));
const fulfilledAt = (order: any) => fulfilments(order)[0]?.created_at;

const received = (enrichment?: CustomerEnrichment) =>
  (enrichment?.campaignLogs ?? []).filter(log => log.status !== 'FAILED' && log.status !== 'PENDING');
const isRead = (log: CampaignLogRecord) => log.readAt !== null || ['READ', 'CLICKED', 'REPLIED'].includes(log.status);
const isDelivered = (log: CampaignLogRecord) => log.deliveredAt !== null || log.status === 'DELIVERED' || isRead(log);

const campaignRecord = (log: CampaignLogRecord, at: number | null = log.createdAt): EventRecord => ({
  timestamp: at ?? log.createdAt,
  props: {
    campaign_id: log.campaignId,
    template_name: log.templateName,
    campaign_type: log.campaignType,
    send_date: log.createdAt,
    delivery_status: log.status === 'FAILED' || log.status === 'PENDING' ? log.status : isRead(log) ? 'READ' : isDelivered(log) ? 'DELIVERED' : 'SENT',
  },
});

const journeyRecords = (enrichment: CustomerEnrichment, keep: (entry: JourneyRecord) => boolean, at: (entry: JourneyRecord) => number | null = entry => entry.enrolledAt) =>
  (enrichment.journeys ?? []).filter(keep).map((entry): EventRecord => ({
    timestamp: at(entry) ?? entry.enrolledAt,
    props: { journey_id: entry.journeyId, enrollment_date: entry.enrolledAt, completion_date: entry.completedAt, current_node: entry.currentNode, journey_status: entry.status },
  }));

const flowRecords = (enrichment: CustomerEnrichment, keep: (entry: FlowRecord) => boolean) =>
  (enrichment.flows ?? []).filter(keep).map((entry): EventRecord => ({
    timestamp: entry.completedAt ?? entry.createdAt,
    props: { flow_id: entry.flowId, response_value: JSON.stringify(entry.responseData ?? {}), completion_date: entry.completedAt },
  }));

/** An order that arrived just before the "abandoned" notice belongs to the same checkout. */
const SAME_CHECKOUT = 60 * 60 * 1000;
const orderedSince = (enrichment: CustomerEnrichment, at: number) =>
  (enrichment.orders ?? []).some(order => (toTimestamp(order.created_at) ?? 0) >= at - SAME_CHECKOUT);

const first = (value: unknown): boolean => value !== undefined && value !== null;

interface EventField {
  records: (enrichment: CustomerEnrichment, customer: ShopifyCustomer) => EventRecord[];
  /** What the condition's own value is compared with, e.g. the chosen product. */
  keys?: string[];
}

const all = () => true;
const PRODUCT = ['product_id', 'product_name', 'product_title'];

export const EVENT_FIELDS: Record<string, EventField> = {
  // Orders
  event_order_created: { records: e => ordersWhere(e, all) },
  event_order_paid: { records: e => ordersWhere(e, o => o.financial_status === 'paid', o => o.processed_at) },
  event_first_order: { records: e => ordersWhere(e, all).slice(-1) },
  event_repeat_order: { records: e => ordersWhere(e, all).slice(0, -1) },
  event_order_updated: { records: e => ordersWhere(e, all, o => o.updated_at) },
  event_order_cancelled: { records: e => ordersWhere(e, o => first(o.cancelled_at), o => o.cancelled_at) },
  event_order_refunded: { records: e => ordersWhere(e, o => /refunded/.test(o.financial_status ?? ''), o => o.refunds?.[0]?.created_at) },
  event_order_fulfilled: { records: e => ordersWhere(e, o => o.fulfillment_status === 'fulfilled', fulfilledAt) },
  event_order_partially_fulfilled: { records: e => ordersWhere(e, o => o.fulfillment_status === 'partial', fulfilledAt) },
  event_order_shipped: { records: e => ordersWhere(e, o => fulfilments(o).some(f => f?.status === 'success') || hasShipment('in_transit', 'out_for_delivery', 'delivered')(o), fulfilledAt) },
  event_out_for_delivery: { records: e => ordersWhere(e, hasShipment('out_for_delivery'), shipmentAt('out_for_delivery')) },
  event_order_delivered: { records: e => ordersWhere(e, hasShipment('delivered'), shipmentAt('delivered')) },
  ordered_specific_product: { records: e => ordersWhere(e, all), keys: PRODUCT },
  ordered_from_collection: { records: e => ordersWhere(e, all), keys: ['collection_id'] },
  ordered_product_vendor: { records: e => ordersWhere(e, all), keys: ['vendor'] },
  ordered_product_type: { records: e => ordersWhere(e, all), keys: ['product_type'] },
  order_discount_code: { records: e => ordersWhere(e, o => o.discount_codes?.length), keys: ['discount_code'] },
  order_shipping_method: { records: e => ordersWhere(e, all), keys: ['shipping_method'] },
  order_payment_method: { records: e => ordersWhere(e, all), keys: ['payment_method', 'payment_type'] },
  // Abandoned checkouts
  event_checkout_abandoned: { records: e => e.carts ?? [] },
  event_abandoned_not_ordered: { records: e => (e.carts ?? []).filter(cart => !orderedSince(e, cart.timestamp)) },
  event_cart_abandoned: {
    records: (e, customer) => [...(e.carts ?? []), ...(ordersCount(customer, e) === 0 ? e.storefront?.addedToCart ?? [] : [])],
  },
  event_checkout_started: { records: e => [...(e.carts ?? []), ...ordersWhere(e, all)] },
  // Website
  event_product_viewed: { records: e => e.storefront?.viewed ?? [] },
  viewed_product: { records: e => e.storefront?.viewed ?? [], keys: PRODUCT },
  event_product_added_to_cart: { records: e => e.storefront?.addedToCart ?? [] },
  added_product_to_cart: { records: e => e.storefront?.addedToCart ?? [], keys: PRODUCT },
  event_product_removed_from_cart: { records: e => e.storefront?.removedFromCart ?? [] },
  event_collection_viewed: { records: e => e.storefront?.collections ?? [] },
  event_product_searched: { records: e => e.storefront?.searches ?? [] },
  event_active_on_site: { records: e => e.storefront?.active ?? [] },
  event_customer_created: { records: (_, customer) => [{ timestamp: toTimestamp(customer.created_at) ?? 0, props: {} }] },
  event_customer_updated: { records: (_, customer) => [{ timestamp: toTimestamp(customer.updated_at) ?? 0, props: {} }] },
  // WhatsApp campaigns
  campaign_received_specific: { records: e => received(e).map(log => campaignRecord(log)), keys: ['campaign_id'] },
  campaign_delivered_specific: { records: e => received(e).filter(isDelivered).map(log => campaignRecord(log, log.deliveredAt)), keys: ['campaign_id'] },
  campaign_opened_specific: { records: e => received(e).filter(isRead).map(log => campaignRecord(log, log.readAt)), keys: ['campaign_id'] },
  campaign_replied_specific: { records: e => received(e).filter(log => log.repliedAt !== null || log.status === 'REPLIED').map(log => campaignRecord(log, log.repliedAt)), keys: ['campaign_id'] },
  campaign_failed_specific: { records: e => (e.campaignLogs ?? []).filter(log => log.status === 'FAILED').map(log => campaignRecord(log)), keys: ['campaign_id'] },
  campaign_clicked_specific: { records: e => (e.campaignLogs ?? []).filter(log => log.clickedAt !== null).map(log => campaignRecord(log, log.clickedAt)), keys: ['campaign_id'] },
  campaign_converted_specific: { records: e => (e.campaignLogs ?? []).filter(log => log.convertedAt !== null).map(log => campaignRecord(log, log.convertedAt)), keys: ['campaign_id'] },
  wa_message_received: { records: e => (e.messages ?? []).filter(message => message.direction === 'INBOUND').map(message => ({ timestamp: message.createdAt, props: {} })) },
  // Journeys and forms
  journey_completed_specific: { records: e => journeyRecords(e, entry => entry.status === 'COMPLETED', entry => entry.completedAt), keys: ['journey_id'] },
  journey_active_in: { records: e => journeyRecords(e, entry => entry.status === 'ACTIVE' || entry.status === 'WAITING'), keys: ['journey_id'] },
  journey_dropped_off: { records: e => journeyRecords(e, entry => /FAILED|DROPPED|EXITED/.test(entry.status)), keys: ['journey_id'] },
  flow_completed_specific: { records: e => flowRecords(e, entry => entry.completedAt !== null), keys: ['flow_id'] },
  flow_started_specific: { records: e => flowRecords(e, all), keys: ['flow_id'] },
  flow_dropout: { records: e => flowRecords(e, entry => entry.completedAt === null), keys: ['flow_id'] },
};

const NO_VALUE = new Set(['is_true', 'is_false', 'is_empty', 'is_not_empty']);

export const isEventField = (field: string): boolean => field in EVENT_FIELDS || field.startsWith('custom_event:');

const hasValue = (value: unknown): boolean =>
  Array.isArray(value) ? value.some(hasValue) : value !== undefined && value !== null && String(value).trim() !== '';

const hasFrequency = (condition: SegmentCondition): boolean =>
  Boolean(condition.frequency?.type) && Number.isFinite(Number(condition.frequency?.count));

/** Every place a "where" can look: each product joined with its order, or the event itself. */
const candidatesOf = (record: EventRecord, collections: CustomerEnrichment['collections']): Array<Record<string, unknown>> =>
  record.items?.length
    ? record.items.map(item => ({
        ...record.props,
        ...item,
        collection_id: collections ? [...collections].filter(([, products]) => products.has(String(item.product_id))).map(([id]) => id) : [],
      }))
    : [record.props];

function matchesEvent(customer: ShopifyCustomer, condition: SegmentCondition, range: TimeRange | null, enrichment: CustomerEnrichment): boolean {
  const { field } = condition;
  const negative = condition.operator in OPPOSITE;
  const operator = OPPOSITE[condition.operator] ?? condition.operator;
  const spec: EventField = EVENT_FIELDS[field] ?? { records: e => e.customEvents?.[field.slice('custom_event:'.length)] ?? [] };
  const keys = spec.keys;
  // Campaign conditions may be "Did" plus a chosen campaign; without one they mean any campaign.
  const ownValue = keys && hasValue(condition.value) && (!NO_VALUE.has(condition.operator) || field.startsWith('campaign_'));
  const valueOperator = NO_VALUE.has(condition.operator) ? 'in' : operator;
  const filters = (condition.subFilters ?? []).filter(filter => NO_VALUE.has(filter.operator) || hasValue(filter.value));

  const matching = spec.records(enrichment, customer).filter(record => {
    if (range && !inTimeRange(record.timestamp, range)) return false;
    return candidatesOf(record, enrichment.collections).some(candidate => {
      if (ownValue) {
        const matched = keys.some(key => candidate[key] !== undefined && candidate[key] !== '' && compare(candidate[key], valueOperator, condition.value));
        if (!matched) return false;
      }
      if (!filters.length) return true;
      const results = filters.map(filter => compare(candidate[filter.property], filter.operator, filter.value));
      return condition.subFilterOperator === 'OR' ? results.some(Boolean) : results.every(Boolean);
    });
  });

  let count = matching.length;
  if (!range && !filters.length && !ownValue) {
    // Shopify's own order total also covers orders too old to be downloaded.
    const known = Number(customer.orders_count) || 0;
    if (field === 'event_order_created') count = Math.max(count, known);
    else if (field === 'event_repeat_order') count = Math.max(count, known - 1);
    else if (field === 'event_first_order') count = ordersCount(customer, enrichment) === 1 ? 1 : 0;
  }

  let matched = count > 0;
  if (hasFrequency(condition)) {
    const wanted = Number(condition.frequency!.count);
    switch (condition.frequency!.type) {
      case 'at_least': matched = count >= wanted; break;
      case 'at_most': matched = count <= wanted; break;
      case 'exactly': matched = count === wanted; break;
      case 'between': matched = count >= wanted && count <= Number(condition.frequency!.max ?? wanted); break;
    }
  }
  return negative ? !matched : matched;
}

// ─── Single values ──────────────────────────────────────────────────────────

const DATE_FIELDS = new Set([
  'customer_since', 'first_order_date', 'last_order_date', 'wa_last_inbound_message', 'wa_last_outbound_message',
  'wa_opt_in_date', 'campaign_last_received_date', 'campaign_last_converted_at', 'journey_enrolled_date',
  'flow_last_interaction', 'chat_last_conversation_date', 'chat_last_closed_date', 'contact_created_date',
  'last_message_sent', 'last_abandoned_cart_date', 'last_seen',
]);
const DATE_OPERATORS = new Set(['in_range', 'not_in_range', 'in_last_days', 'in_last_weeks', 'in_last_months', 'before_date', 'after_date']);

const latest = (times: Array<number | null | undefined>): number | undefined => {
  const known = times.filter((time): time is number => typeof time === 'number' && time > 0);
  return known.length ? Math.max(...known) : undefined;
};
const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

/** Totals over a period: keep only what happened in it. */
function within(enrichment: CustomerEnrichment, range: TimeRange): CustomerEnrichment {
  const keep = (at: number | null | undefined) => inTimeRange(at, range);
  return {
    ...enrichment,
    orders: enrichment.orders?.filter(order => keep(toTimestamp(order.created_at))),
    campaignLogs: enrichment.campaignLogs?.filter(log => keep(log.createdAt)),
    carts: enrichment.carts?.filter(cart => keep(cart.timestamp)),
    journeys: enrichment.journeys?.filter(entry => keep(entry.enrolledAt)),
    flows: enrichment.flows?.filter(entry => keep(entry.completedAt ?? entry.createdAt)),
    messages: enrichment.messages?.filter(message => keep(message.createdAt)),
    conversations: enrichment.conversations?.filter(entry => keep(entry.createdAt)),
  };
}

const consent = (customer: ShopifyCustomer, contact: ContactEnrichment | undefined, channel: 'email' | 'sms'): boolean => {
  const raw = customer as ShopifyCustomer & Record<string, any>;
  if (raw[`${channel}_marketing_consent`]?.state) return raw[`${channel}_marketing_consent`].state === 'subscribed';
  if (channel === 'email' && raw.accepts_marketing) return true;
  return [...splitTags(customer.tags), ...(contact?.tags ?? [])].includes(`shopify-${channel}-subscribed`);
};

function getFieldValue(customer: ShopifyCustomer, field: string, enrichment: CustomerEnrichment, inPeriod: boolean): Value {
  const contact = enrichment.contact;
  const orders = enrichment.orders ?? [];
  const logs = enrichment.campaignLogs ?? [];
  const messages = enrichment.messages ?? [];
  const conversations = enrichment.conversations ?? [];
  const journeys = enrichment.journeys ?? [];
  const flows = enrichment.flows ?? [];
  const orderTotal = inPeriod ? orders.length : Number(customer.orders_count) || orders.length;
  const kept = orders.filter(order => !order.cancelled_at);
  const spent = inPeriod ? kept.reduce((sum, order) => sum + Number(order.total_price || 0), 0) : Number(customer.total_spent || 0);
  const lastOrder = toTimestamp(orders[0]?.created_at);

  if (field.startsWith('contact_field:')) {
    const raw = (contact?.customFields ?? {})[field.slice('contact_field:'.length)];
    if (raw === undefined || raw === null || raw === '') return undefined;
    const value = String(raw).trim();
    if (/^-?\d+(\.\d+)?$/.test(value)) return Number(value);
    if (/^\d{4}-\d{1,2}-\d{1,2}/.test(value) && Number.isFinite(Date.parse(value))) return Date.parse(value);
    return value;
  }

  switch (field) {
    // Customer
    case 'customer_name': return `${customer.first_name || ''} ${customer.last_name || ''}`.trim();
    case 'customer_email': return customer.email || '';
    case 'customer_phone': return customer.phone || customer.default_address?.phone || '';
    case 'location_postal_code': return placeOf(customer, contact, 'postal');
    case 'location_address': { const address = primaryAddress(customer); return `${address.address1 || ''} ${address.address2 || ''}`.trim(); }
    case 'customer_since': return toTimestamp(customer.created_at);
    case 'marketing_opt_in':
    case 'accepts_marketing':
    case 'email_opt_in': return consent(customer, contact, 'email');
    case 'sms_opt_in': return consent(customer, contact, 'sms');

    // Orders
    case 'total_orders': return orderTotal;
    case 'total_spent': return spent;
    case 'average_order_value': { const count = inPeriod ? kept.length : orderTotal; return count > 0 ? spent / count : 0; }
    case 'first_order_date': return toTimestamp(orders[orders.length - 1]?.created_at);
    case 'last_order_date': return lastOrder;
    case 'days_since_last_order': return lastOrder ? Math.floor((Date.now() - lastOrder) / DAY) : 999;
    // Saved without a period, this has always meant the last 365 days.
    case 'orders_in_last_x_days': return inPeriod ? orders.length : orders.filter(order => Date.now() - (toTimestamp(order.created_at) ?? 0) < 365 * DAY).length;
    case 'total_items_purchased': return orders.reduce((sum, order) => sum + (order.line_items ?? []).reduce((n, item) => n + (Number(item.quantity) || 0), 0), 0);
    case 'never_ordered': return inPeriod ? orders.length === 0 : ordersCount(customer, enrichment) === 0;
    case 'order_fulfillment_status': return orders[0] ? orders[0].fulfillment_status || 'unfulfilled' : '';
    case 'order_financial_status': return orders[0]?.financial_status || '';
    case 'order_currency': return orders[0]?.currency || '';
    case 'clv_tier': return spent >= 10000 ? 'premium' : spent >= 5000 ? 'high' : spent >= 1000 ? 'medium' : 'low';
    case 'repeat_product_buyer': {
      const seen = new Map<string, number>();
      for (const order of orders) for (const name of new Set((order.line_items ?? []).map(item => item.title || item.name || ''))) if (name) seen.set(name, (seen.get(name) ?? 0) + 1);
      return [...seen.values()].some(count => count >= 2);
    }

    // WhatsApp
    case 'wa_opted_in': return contact?.optInStatus === 'OPTED_IN';
    case 'wa_opt_in_date': return contact?.optInAt ?? undefined;
    case 'wa_last_message_status': return [...messages].sort((a, b) => b.createdAt - a.createdAt)[0]?.status ?? '';
    case 'wa_conversation_state': return (conversations.find(entry => entry.status === 'OPEN') ?? conversations[0])?.status ?? '';
    case 'wa_reply_rate': return percent(messages.filter(m => m.direction === 'INBOUND').length, messages.filter(m => m.direction === 'OUTBOUND').length);
    case 'wa_avg_response_time':
    case 'chat_avg_resolution_time': return 0;
    case 'wa_has_active_conversation':
    case 'chat_has_open_conversation': return conversations.some(entry => entry.status === 'OPEN');
    case 'wa_message_frequency': return messages.length;
    case 'wa_last_inbound_message': return latest(messages.filter(m => m.direction === 'INBOUND').map(m => m.createdAt));
    case 'wa_last_outbound_message': return latest(messages.filter(m => m.direction === 'OUTBOUND').map(m => m.createdAt));
    case 'wa_total_conversations':
    case 'chat_conversation_count': return conversations.length;
    case 'chat_assigned_to_agent': return conversations.find(entry => entry.assignedTo)?.assignedTo ?? '';
    case 'chat_last_conversation_date': return latest(conversations.map(entry => entry.lastMessageAt));
    case 'chat_unread_count': return conversations.reduce((sum, entry) => sum + entry.unreadCount, 0);
    case 'chat_last_closed_date': return latest(conversations.map(entry => entry.closedAt));

    // Campaigns
    case 'campaign_total_received':
    case 'whatsapp_messages_received': return received(enrichment).length;
    case 'whatsapp_messages_opened':
    case 'campaign_opens': return logs.filter(isRead).length;
    case 'whatsapp_messages_clicked':
    case 'campaign_clicks': return logs.filter(log => log.clickedAt !== null).length;
    case 'campaign_never_received': return received(enrichment).length === 0;
    case 'campaign_last_received_date':
    case 'last_message_sent': return latest(received(enrichment).map(log => log.createdAt));
    case 'campaign_delivery_rate': return percent(logs.filter(isDelivered).length, logs.length);
    case 'campaign_read_rate': return percent(logs.filter(isRead).length, logs.length);
    case 'campaign_last_converted_at': return latest(logs.map(log => log.convertedAt));

    // Journeys and forms
    case 'journey_enrollment_count': return journeys.length;
    case 'journey_completion_rate': return percent(journeys.filter(entry => entry.status === 'COMPLETED').length, journeys.length);
    case 'journey_enrolled_date': return latest(journeys.map(entry => entry.enrolledAt));
    case 'journey_never_enrolled': return journeys.length === 0;
    case 'journey_current_node': return journeys.find(entry => entry.status === 'ACTIVE' || entry.status === 'WAITING')?.currentNode ?? '';
    case 'flow_response_value': return flows.map(entry => JSON.stringify(entry.responseData ?? {}));
    case 'flow_total_completed': return flows.filter(entry => entry.completedAt !== null).length;
    case 'flow_last_interaction': return latest(flows.map(entry => entry.completedAt ?? entry.createdAt));

    // Contact
    case 'contact_created_date': return contact?.createdAt;
    case 'contact_custom_field': return Object.values(contact?.customFields ?? {}).join(',');
    case 'contact_has_email': return Boolean(contact?.email || customer.email);
    case 'contact_has_shopify_link': return Boolean(contact ? contact.shopifyCustomerId : /^\d+$/.test(String(customer.id)));
    case 'contact_has_phone': return Boolean(contact?.phone || customer.phone);

    // Behaviour
    case 'cart_abandonment_count': return enrichment.carts?.length ?? 0;
    case 'last_abandoned_cart_date': return latest((enrichment.carts ?? []).map(cart => cart.timestamp));
    case 'last_seen': return latest([lastOrder, ...logs.map(log => log.readAt ?? log.createdAt), ...messages.filter(m => m.direction === 'INBOUND').map(m => m.createdAt)]);
    case 'website_visits':
    case 'average_session_duration': return 0;

    // Scores
    case 'rfm_recency_score': return enrichment.rfm?.recency ?? 0;
    case 'rfm_frequency_score': return enrichment.rfm?.frequency ?? 0;
    case 'rfm_monetary_score': return enrichment.rfm?.monetary ?? 0;
    case 'churn_risk': {
      const count = ordersCount(customer, enrichment);
      if (count === 0 || !lastOrder) return 100;
      const age = Math.max((Date.now() - (toTimestamp(customer.created_at) ?? Date.now() - 365 * DAY)) / DAY, 1);
      const pace = (Date.now() - lastOrder) / DAY / (age / count);
      return pace > 3 ? 90 : pace > 2 ? 70 : pace > 1.5 ? 50 : 20;
    }
    case 'lifetime_value_prediction': {
      if (!orderTotal) return 0;
      const age = Math.max((Date.now() - (toTimestamp(customer.created_at) ?? Date.now() - 365 * DAY)) / DAY, 1);
      return Math.round((spent / orderTotal) * ((orderTotal / age) * 365) * 3);
    }
    case 'next_purchase_probability': return 0;

    // Not collected yet: never a match.
    default: return false;
  }
}

// ─── Conditions ─────────────────────────────────────────────────────────────

export function evaluateCondition(customer: ShopifyCustomer, condition: SegmentCondition, enrichment: CustomerEnrichment = {}): boolean {
  const { field, operator } = condition;

  // Dates: the period IS the condition.
  if (DATE_OPERATORS.has(operator) || (operator === 'equals' && DATE_FIELDS.has(field))) {
    const range = resolveTimeRange(dateConditionWindow(condition));
    if (range === undefined) return false;
    const at = toTimestamp(getFieldValue(customer, field, enrichment, false));
    const matched = at !== undefined && (range === null || inTimeRange(at, range));
    return operator === 'not_in_range' ? !matched : matched;
  }

  const range = resolveTimeRange(condition.timeWindow);
  if (range === undefined) return false;
  if (isEventField(field)) return matchesEvent(customer, condition, range, enrichment);

  const list = listValues(customer, field, enrichment);
  if (list) return compareList(field, list, operator, condition.value);
  return compare(getFieldValue(customer, field, range ? within(enrichment, range) : enrichment, range !== null), operator, condition.value);
}

export function matchesGroups(customer: ShopifyCustomer, groups: SegmentGroup[], enrichment?: CustomerEnrichment): boolean {
  const filled = (groups ?? []).filter(group => group.conditions?.length);
  if (!filled.length) return true;
  const matchesGroup = (group: SegmentGroup) =>
    group.groupOperator === 'OR'
      ? group.conditions.some(condition => evaluateCondition(customer, condition, enrichment))
      : group.conditions.every(condition => evaluateCondition(customer, condition, enrichment));
  return groupsJoinWith(filled) === 'OR' ? filled.some(matchesGroup) : filled.every(matchesGroup);
}

/** Groups are joined with AND unless the builder was switched to OR. */
export const groupsJoinWith = (groups: Array<{ joinOperator?: string }>): 'AND' | 'OR' =>
  groups.length > 1 && groups[1].joinOperator === 'OR' ? 'OR' : 'AND';

const isFilled = ({ operator, value }: { operator: string; value?: unknown }): boolean =>
  operator === 'between' ? Array.isArray(value) && value.length === 2 && value.every(hasValue) : hasValue(value);

/** What is still missing before these conditions can be used, or null when they are complete. */
export function incompleteCondition(groups: SegmentGroup[]): string | null {
  for (const condition of (groups ?? []).flatMap(group => group.conditions ?? [])) {
    if (!condition.field || !condition.operator) return 'Choose a condition.';
    const dates = DATE_OPERATORS.has(condition.operator) ? dateConditionWindow(condition) : condition.timeWindow;
    if (resolveTimeRange(dates) === undefined) return 'Choose the dates for every condition.';
    if ((condition.operator === 'in_range' || condition.operator === 'not_in_range') && !isTimeWindowSet(dates)) return 'Choose the dates for every condition.';
    const optional = NO_VALUE.has(condition.operator) || DATE_OPERATORS.has(condition.operator);
    if (!optional && !isFilled(condition)) return 'Fill in the value of every condition.';
    if ((condition.subFilters ?? []).some(filter => !NO_VALUE.has(filter.operator) && !isFilled(filter))) return 'Fill in or remove every “where” filter.';
  }
  return null;
}

// ─── Which data the conditions need ─────────────────────────────────────────

export interface DataNeeds {
  orders: boolean;
  carts: boolean;
  products: boolean;
  collections: string[];
  campaigns: boolean;
  rfm: boolean;
  storefront: boolean;
  customEvents: string[];
  journeys: boolean;
  flows: boolean;
  chat: boolean;
  segments: string[];
}

const ORDER_FIELDS = new Set([
  'first_order_date', 'last_order_date', 'days_since_last_order', 'orders_in_last_x_days', 'total_items_purchased',
  'ordered_specific_product', 'ordered_from_collection', 'ordered_product_vendor', 'ordered_product_type',
  'order_discount_code', 'order_shipping_method', 'order_payment_method', 'order_fulfillment_status',
  'order_financial_status', 'order_currency', 'repeat_product_buyer', 'last_seen', 'churn_risk',
  'rfm_recency_score', 'event_checkout_started', 'event_cart_abandoned', 'event_abandoned_not_ordered',
  'event_first_order', 'event_repeat_order', 'event_out_for_delivery',
]);
const PERIOD_TOTALS = new Set(['total_orders', 'total_spent', 'average_order_value', 'never_ordered', 'clv_tier']);
const CART_FIELDS = new Set([
  'cart_abandonment_count', 'last_abandoned_cart_date', 'event_checkout_abandoned', 'event_checkout_started',
  'event_cart_abandoned', 'event_abandoned_not_ordered',
]);
const STOREFRONT_FIELDS = new Set([
  'event_product_viewed', 'viewed_product', 'event_product_added_to_cart', 'added_product_to_cart',
  'event_product_removed_from_cart', 'event_collection_viewed', 'event_product_searched', 'event_active_on_site', 'event_cart_abandoned',
]);

export function dataNeeds(groups: SegmentGroup[]): DataNeeds {
  const conditions = (groups ?? []).flatMap(group => group.conditions ?? []);
  const some = (test: (field: string, condition: SegmentCondition) => boolean) => conditions.some(condition => test(String(condition.field), condition));
  const orders = some((field, condition) =>
    ORDER_FIELDS.has(field) || field.startsWith('event_order_') || (PERIOD_TOTALS.has(field) && isTimeWindowSet(condition.timeWindow)));
  return {
    orders,
    carts: some(field => CART_FIELDS.has(field)),
    products: some((field, condition) => field === 'ordered_product_type'
      || (condition.subFilters ?? []).some(filter => filter.property === 'product_type' || filter.property === 'product_tags'
        || (STOREFRONT_FIELDS.has(field) && ['vendor', 'product_vendor', 'product_price', 'product_title', 'product_name'].includes(filter.property)))
      || field === 'viewed_product' || field === 'added_product_to_cart'),
    collections: [...new Set(conditions.flatMap(condition => [
      ...(condition.field === 'ordered_from_collection' ? splitList(condition.value) : []),
      ...(condition.subFilters ?? []).filter(filter => filter.property === 'collection_id').flatMap(filter => splitList(filter.value)),
    ]))],
    campaigns: some(field => field.startsWith('campaign_') || field.startsWith('whatsapp_messages_') || ['last_message_sent', 'engaged_campaign_id', 'received_template', 'last_seen'].includes(field)),
    rfm: some(field => field.startsWith('rfm_')),
    storefront: some(field => STOREFRONT_FIELDS.has(field)),
    customEvents: [...new Set(conditions.filter(condition => String(condition.field).startsWith('custom_event:')).map(condition => String(condition.field).slice('custom_event:'.length)))],
    journeys: some(field => field.startsWith('journey_') || field === 'in_journey'),
    flows: some(field => field.startsWith('flow_')),
    chat: some(field => field.startsWith('chat_') || field === 'campaign_replied_specific' || field === 'last_seen'
      || (field.startsWith('wa_') && !['wa_opted_in', 'wa_opt_in_status', 'wa_opt_in_date', 'wa_contact_source'].includes(field))),
    segments: [...new Set(conditions.filter(condition => condition.field === 'in_segment').flatMap(condition => splitList(condition.value)))],
  };
}
