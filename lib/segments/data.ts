import { prisma } from '@/lib/prisma';
import type { ShopifyClient } from '@/lib/shopify/api-helper';
import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import type { ShopifyOrder } from '@/lib/types/shopify-order';
import { contactSources } from '@/lib/contacts/sources';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';
import {
  splitTags,
  type CampaignLogRecord,
  type ContactEnrichment,
  type ConversationRecord,
  type EventRecord,
  type FlowRecord,
  type JourneyRecord,
  type MessageRecord,
  type StorefrontKind,
} from './evaluator';

/**
 * Loads what segment conditions are checked against. A load that fails throws: a wrong count is
 * worse than an error, because campaigns are sent to these lists.
 */

/** Records by any id a person is known by: Shopify id, contact id, contact_<id>, phone_<number>, email_<email>. */
export type RecordIndex<T> = Map<string, T[]>;

export type AudiencePerson = ShopifyCustomer & {
  /** Every id this person is known by. */
  __eventKeys: string[];
  __contact?: ContactEnrichment;
};

const object = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};
const time = (value: unknown): number | null => {
  if (!value) return null;
  const at = value instanceof Date ? value.getTime() : Date.parse(String(value));
  return Number.isFinite(at) ? at : null;
};

/** A real number in one format, or '' for placeholders such as "nitro:…". */
export function phoneKey(value: unknown): string {
  if (typeof value !== 'string' || !value.trim() || value.includes(':')) return '';
  return isValidPhone(value) ? normalizePhone(value) : '';
}
export const emailKey = (value: unknown): string => (value ? String(value).trim().toLowerCase() : '');

export function personKeys(person: AudiencePerson): string[] {
  const phone = phoneKey(person.phone ?? person.default_address?.phone);
  const email = emailKey(person.email);
  return [
    ...new Set([
      ...[String(person.id), ...person.__eventKeys].flatMap(id => [id, `contact_${id}`]),
      ...(phone ? [`phone_${phone}`] : []),
      ...(email ? [`email_${email}`] : []),
    ]),
  ];
}

/** Everything recorded for a person, each record once even when it is stored under several ids. */
export function recordsOf<T>(index: RecordIndex<T>, keys: string[]): T[] {
  const found = new Set<T>();
  for (const key of keys) for (const record of index.get(key) ?? []) found.add(record);
  return [...found];
}

function add<T>(index: RecordIndex<T>, key: string | null | undefined, record: T) {
  if (!key) return;
  const list = index.get(key);
  if (list) list.push(record);
  else index.set(key, [record]);
}

// ─── Shopify downloads ──────────────────────────────────────────────────────

const SHARE_FOR = 2 * 60 * 1000;
/** "Fresh" still shares a download that has just started, so several segments don't each repeat it. */
const FRESH_FOR = 15 * 1000;
const downloads = new Map<string, { at: number; list: Promise<any[]> }>();

function download<T>(storeId: string | undefined, client: ShopifyClient, resource: string, params: Record<string, unknown>, fresh: boolean): Promise<T[]> {
  const run = () => client.fetchAll<T>(resource, { limit: 250, ...params }, { complete: true });
  if (!storeId) return run();
  const now = Date.now();
  for (const [key, entry] of downloads) if (now - entry.at > SHARE_FOR) downloads.delete(key);
  const key = `${storeId}:${resource}:${JSON.stringify(params)}`;
  const shared = downloads.get(key);
  if (shared && now - shared.at < (fresh ? FRESH_FOR : SHARE_FOR)) return shared.list;
  const entry = { at: now, list: run() };
  downloads.set(key, entry);
  entry.list.catch(() => { if (downloads.get(key) === entry) downloads.delete(key); });
  return entry.list;
}

const isNotConnected = (error: unknown) => /configuration not found/i.test(error instanceof Error ? error.message : String(error));

// ─── People ─────────────────────────────────────────────────────────────────

const CONTACT_FIELDS = {
  id: true, phone: true, name: true, email: true, firstName: true, lastName: true, tags: true, optInStatus: true,
  optInAt: true, source: true, shopifyCustomerId: true, customFields: true, metadata: true, createdAt: true, updatedAt: true,
} as const;

function contactDetails(contact: Record<string, any>): ContactEnrichment {
  const source = contact.source ?? 'MANUAL';
  return {
    sources: [...new Set([...contactSources({ ...contact, source }).flatMap(item => [item.label, item.kind]), source])],
    optInStatus: contact.optInStatus || 'NOT_SET',
    optInAt: time(contact.optInAt),
    customFields: object(contact.customFields),
    tags: splitTags(contact.tags ?? []),
    createdAt: time(contact.createdAt) ?? 0,
    shopifyCustomerId: contact.shopifyCustomerId ?? null,
    email: contact.email ?? null,
    phone: contact.phone ?? null,
  };
}

function contactPerson(contact: Record<string, any>): AudiencePerson {
  const meta = object(contact.metadata);
  const name = typeof contact.name === 'string' ? contact.name.trim().split(/\s+/) : [];
  return {
    id: (contact.shopifyCustomerId || contact.id) as unknown as number,
    email: contact.email ?? null,
    first_name: contact.firstName ?? (name[0] || null),
    last_name: contact.lastName ?? (name.length > 1 ? name.slice(1).join(' ') : null),
    phone: contact.phone ?? null,
    created_at: new Date(time(contact.createdAt) ?? Date.now()).toISOString(),
    updated_at: new Date(time(contact.updatedAt) ?? Date.now()).toISOString(),
    orders_count: Number(meta.orders_count ?? 0),
    total_spent: String(meta.total_spent ?? 0),
    state: 'enabled',
    verified_email: false,
    tags: splitTags(contact.tags ?? []).join(', '),
    __eventKeys: [contact.shopifyCustomerId, contact.id].filter(Boolean).map(String),
    __contact: contactDetails(contact),
  };
}

function attachContact(person: AudiencePerson, contact: Record<string, any>) {
  for (const id of [contact.shopifyCustomerId, contact.id].filter(Boolean).map(String)) {
    if (!person.__eventKeys.includes(id)) person.__eventKeys.push(id);
  }
  person.__contact = contactDetails(contact);
  // The contact's number is the one that opted in or out, so it is the one to message.
  if (phoneKey(contact.phone) || !person.phone) person.phone = contact.phone ?? person.phone;
  person.email ||= contact.email ?? null;
  person.first_name ||= contact.firstName ?? null;
  person.last_name ||= contact.lastName ?? null;
  person.tags ||= splitTags(contact.tags ?? []).join(', ');
}

/**
 * Contacts and Shopify customers as one list of people: matched by Shopify id, then phone, then
 * email. Two different numbers stay two people, even when a family shares an email.
 */
export function mergePeople(shopify: ShopifyCustomer[], contacts: Array<Record<string, any>>): AudiencePerson[] {
  const people: AudiencePerson[] = [];
  const byId = new Map<string, AudiencePerson>();
  const byPhone = new Map<string, AudiencePerson>();
  const byEmail = new Map<string, AudiencePerson[]>();
  const phoneOf = (person: AudiencePerson) => phoneKey(person.phone ?? person.default_address?.phone);
  const remember = (person: AudiencePerson) => {
    for (const id of person.__eventKeys) if (!byId.has(id)) byId.set(id, person);
    const phone = phoneOf(person);
    if (phone && !byPhone.has(phone)) byPhone.set(phone, person);
    const email = emailKey(person.email);
    if (email && !byEmail.get(email)?.includes(person)) byEmail.set(email, [...(byEmail.get(email) ?? []), person]);
  };
  for (const customer of shopify) {
    const person: AudiencePerson = { ...customer, __eventKeys: [String(customer.id)] };
    people.push(person);
    remember(person);
  }
  // Contacts linked to a Shopify customer claim that person before anyone matches by phone or email.
  const ordered = [...contacts.filter(contact => contact.shopifyCustomerId), ...contacts.filter(contact => !contact.shopifyCustomerId)];
  const added = new Map<AudiencePerson, number>();
  const position = new Map(contacts.map((contact, i) => [contact, i]));
  for (const contact of ordered) {
    const phone = phoneKey(contact.phone);
    const sameNumber = (person: AudiencePerson) => { const own = phoneOf(person); return !own || !phone || own === phone; };
    const match = [
      contact.shopifyCustomerId ? byId.get(String(contact.shopifyCustomerId)) : undefined,
      phone ? byPhone.get(phone) : undefined,
      ...(byEmail.get(emailKey(contact.email)) ?? []).filter(sameNumber),
    ].find(person => person && (!person.__contact || sameNumber(person)));
    if (match && !match.__contact) attachContact(match, contact);
    else if (match) {
      // A second record of the same person: keep the first one's details, add its history.
      for (const id of [contact.shopifyCustomerId, contact.id].filter(Boolean).map(String)) if (!match.__eventKeys.includes(id)) match.__eventKeys.push(id);
      if (!phoneOf(match) && phone) match.phone = contact.phone;
    } else {
      const person = contactPerson(contact);
      people.push(person);
      added.set(person, position.get(contact) ?? 0);
    }
    remember(match ?? people[people.length - 1]);
  }
  // Keep the order the contacts came in.
  return people.sort((a, b) => (added.get(a) ?? -1) - (added.get(b) ?? -1));
}

/** Everyone in the store. `shopifyError` is set when Shopify is connected but could not be read. */
export async function loadPeople(storeId: string | undefined, client: ShopifyClient, options: { needShopify: boolean; fresh?: boolean }) {
  let shopifyError: string | undefined;
  const [shopify, contacts] = await Promise.all([
    options.needShopify
      ? download<ShopifyCustomer>(storeId, client, 'customers', {}, options.fresh ?? false).catch((error: unknown) => {
          if (!isNotConnected(error)) shopifyError = error instanceof Error ? error.message : String(error);
          return [] as ShopifyCustomer[];
        })
      : [],
    storeId ? prisma.contact.findMany({ where: { storeId }, select: CONTACT_FIELDS }) : [],
  ]);
  return { people: mergePeople(shopify, contacts), shopifyError };
}

/** The given customers with their contact attached (a journey checks one person at a time). */
export async function withContacts(storeId: string | undefined, customers: ShopifyCustomer[]): Promise<AudiencePerson[]> {
  const people = customers.map((customer): AudiencePerson => ({ ...customer, __eventKeys: [...((customer as AudiencePerson).__eventKeys ?? [String(customer.id)])] }));
  if (!storeId) return people;
  const missing = people.filter(person => !person.__contact);
  if (!missing.length) return people;
  const ids = missing.flatMap(person => person.__eventKeys);
  const phones = missing.map(person => phoneKey(person.phone ?? person.default_address?.phone)).filter(Boolean);
  const contacts = await prisma.contact.findMany({
    where: { storeId, OR: [{ id: { in: ids } }, { shopifyCustomerId: { in: ids } }, { phone: { in: phones.flatMap(phone => [phone, `+${phone}`]) } }] },
    select: CONTACT_FIELDS,
  });
  for (const person of missing) {
    const phone = phoneKey(person.phone ?? person.default_address?.phone);
    const contact = contacts.find(item => person.__eventKeys.includes(item.id) || (item.shopifyCustomerId && person.__eventKeys.includes(item.shopifyCustomerId)))
      ?? contacts.find(item => phone && phoneKey(item.phone) === phone);
    if (contact) attachContact(person, contact);
  }
  return people;
}

// ─── What people did ────────────────────────────────────────────────────────

const ORDER_COLUMNS = [
  'id', 'created_at', 'updated_at', 'processed_at', 'cancelled_at', 'currency', 'total_price', 'financial_status', 'fulfillment_status',
  'payment_gateway_names', 'gateway', 'customer', 'email', 'line_items', 'discount_codes', 'shipping_lines', 'fulfillments', 'refunds', 'test',
].join(',');

/** Orders by Shopify customer id; by email only when an order has no customer. Newest first. */
export async function loadOrders(storeId: string | undefined, client: ShopifyClient, fresh: boolean, customerId?: string): Promise<RecordIndex<ShopifyOrder>> {
  const orders = await download<ShopifyOrder>(storeId, client, 'orders', { status: 'any', fields: ORDER_COLUMNS, ...(customerId ? { customer_id: customerId } : {}) }, fresh);
  const index: RecordIndex<ShopifyOrder> = new Map();
  const newestFirst = [...orders].sort((a, b) => (time(b.created_at) ?? 0) - (time(a.created_at) ?? 0));
  for (const order of newestFirst) {
    const customer = order.customer as { id?: number | string; email?: string | null } | null | undefined;
    const email = emailKey(customer?.email || order.email);
    add(index, customer?.id ? String(customer.id) : email ? `email_${email}` : null, order);
  }
  return index;
}

const itemsOf = (list: unknown): Array<Record<string, unknown>> =>
  (Array.isArray(list) ? list : []).map(raw => {
    const item = object(raw);
    const name = String(item.title ?? item.name ?? '');
    return {
      product_id: String(item.product_id ?? item.id ?? ''),
      product_name: name, product_title: name,
      product_price: Number(item.price ?? item.line_price ?? 0) || 0,
      vendor: String(item.vendor ?? ''), product_vendor: String(item.vendor ?? ''),
      quantity: Number(item.quantity ?? 1) || 0,
      sku: String(item.sku ?? ''),
    };
  });

/** Unfinished checkouts: what Shiprocket reported, plus Shopify's own. One record per cart. */
export async function loadCarts(storeId: string | undefined, client: ShopifyClient, fresh: boolean): Promise<RecordIndex<EventRecord>> {
  const [events, checkouts] = await Promise.all([
    storeId
      ? prisma.storefrontEvent.findMany({
          where: { storeId, customerId: { not: null }, eventType: { in: ['abandoned_cart', 'custom:abandoned_cart'] } },
          select: { customerId: true, metadata: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
        })
      : [],
    download<Record<string, any>>(storeId, client, 'checkouts', {}, fresh).catch((error: unknown) => {
      if (isNotConnected(error)) return [];
      throw error;
    }),
  ]);
  const index: RecordIndex<EventRecord> = new Map();
  const seen = new Set<string>();
  const once = (key: string, token: unknown) => {
    if (!token) return true;
    const id = `${key}:${token}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  for (const event of events) {
    const data = object(event.metadata);
    if (!once(String(event.customerId), data.cart_token ?? data.cart_id)) continue;
    const items = itemsOf(data.items ?? data.line_items);
    add(index, event.customerId, {
      timestamp: event.createdAt.getTime(),
      props: { cart_value: Number(data.total_price ?? data.cart_value ?? 0) || 0, item_count: Number(data.item_count ?? items.length) || 0 },
      items,
    });
  }
  for (const checkout of checkouts) {
    if (checkout.completed_at) continue;
    const items = itemsOf(checkout.line_items);
    const email = emailKey(checkout.email ?? checkout.customer?.email);
    add(index, checkout.customer?.id ? String(checkout.customer.id) : email ? `email_${email}` : null, {
      timestamp: time(checkout.created_at) ?? 0,
      props: { cart_value: Number(checkout.total_price ?? 0) || 0, item_count: items.length },
      items,
    });
  }
  return index;
}

export type ProductDetails = { type: string; tags: string[]; vendor: string; title: string; price: number };

export async function loadProducts(storeId: string | undefined, client: ShopifyClient): Promise<Map<string, ProductDetails>> {
  const products = await download<Record<string, any>>(storeId, client, 'products', { fields: 'id,title,product_type,vendor,tags,variants' }, false);
  return new Map(products.map(product => [String(product.id), {
    type: String(product.product_type ?? ''),
    tags: splitTags(product.tags),
    vendor: String(product.vendor ?? ''),
    title: String(product.title ?? ''),
    price: Number(product.variants?.[0]?.price ?? 0) || 0,
  }]));
}

export async function loadCollections(storeId: string | undefined, client: ShopifyClient, ids: string[]): Promise<Map<string, Set<string>>> {
  const lists = await Promise.all(ids.map(id => download<{ id: number }>(storeId, client, 'products', { collection_id: id, fields: 'id' }, false)));
  return new Map(ids.map((id, i) => [id, new Set(lists[i].map(product => String(product.id)))]));
}

/** Our own storefront tracking and Nitro name the same action differently. */
const STOREFRONT_TYPES: Record<string, StorefrontKind> = {
  product_viewed: 'viewed', product_view: 'viewed',
  product_added_to_cart: 'addedToCart', addtocart: 'addedToCart',
  product_removed_from_cart: 'removedFromCart', removefromcart: 'removedFromCart',
  collection_viewed: 'collections', category_view: 'collections',
  search_submitted: 'searches',
  active_on_site: 'active', view: 'active',
};

export async function loadStorefront(storeId: string, products: Map<string, ProductDetails> | undefined): Promise<RecordIndex<{ kind: StorefrontKind; record: EventRecord }>> {
  const events = await prisma.storefrontEvent.findMany({
    where: { storeId, customerId: { not: null }, eventType: { in: Object.keys(STOREFRONT_TYPES) } },
    select: { customerId: true, eventType: true, resourceId: true, resourceTitle: true, metadata: true, createdAt: true },
  });
  const index: RecordIndex<{ kind: StorefrontKind; record: EventRecord }> = new Map();
  for (const event of events) {
    const data = object(event.metadata);
    const kind = STOREFRONT_TYPES[event.eventType];
    const timestamp = event.createdAt.getTime();
    const title = String(data.title ?? data.productTitle ?? data.collectionTitle ?? event.resourceTitle ?? '');
    const id = String(data.product_id ?? data.resource_id ?? event.resourceId ?? '');
    const listed = kind === 'addedToCart' ? itemsOf(data.items_added ?? data.line_items) : kind === 'removedFromCart' ? itemsOf(data.items_removed) : [];
    const single = { product_id: id, product_name: title, product_title: title, product_price: Number(data.price ?? 0) || 0, vendor: String(data.vendor ?? ''), product_type: String(data.productType ?? data.product_type ?? ''), product_tags: splitTags(data.tags) };
    const isProduct = kind === 'viewed' || kind === 'addedToCart' || kind === 'removedFromCart';
    const items = !isProduct ? undefined : (listed.length ? listed : [single]).map(item => {
      const details = products?.get(String(item.product_id));
      const name = item.product_title || details?.title || '';
      return {
        ...item,
        product_name: name, product_title: name,
        product_price: item.product_price || details?.price || 0,
        vendor: item.vendor || details?.vendor || '',
        product_type: (item as Record<string, unknown>).product_type || details?.type || '',
        product_tags: ((item as Record<string, unknown>).product_tags as string[] | undefined)?.length ? (item as Record<string, unknown>).product_tags : details?.tags ?? [],
      };
    });
    const record: EventRecord = {
      timestamp,
      props: { collection_title: title, search_term: String(data.query ?? data.term ?? data.searchTerm ?? event.resourceTitle ?? ''), cart_value: Number(data.cart_value ?? 0) || 0 },
      items,
    };
    add(index, event.customerId, { kind, record });
    // Doing anything on the site counts as being active on it.
    if (kind !== 'active') add(index, event.customerId, { kind: 'active', record: { timestamp, props: {} } });
  }
  return index;
}

/** Custom events are stored under their name, or with a `custom:` prefix by our own events API. */
export async function loadCustomEvents(storeId: string, names: string[]): Promise<RecordIndex<{ name: string; record: EventRecord }>> {
  const events = await prisma.storefrontEvent.findMany({
    where: { storeId, customerId: { not: null }, eventType: { in: names.flatMap(name => [name, `custom:${name}`]) } },
    select: { customerId: true, eventType: true, metadata: true, createdAt: true },
  });
  const index: RecordIndex<{ name: string; record: EventRecord }> = new Map();
  for (const event of events) {
    add(index, event.customerId, { name: event.eventType.replace(/^custom:/, ''), record: { timestamp: event.createdAt.getTime(), props: object(event.metadata) } });
  }
  return index;
}

export async function loadCampaignLogs(storeId: string): Promise<RecordIndex<CampaignLogRecord>> {
  const logs = await prisma.campaignLog.findMany({
    where: { campaign: { storeId } },
    select: {
      campaignId: true, customerId: true, status: true, createdAt: true, deliveredAt: true, readAt: true, clickedAt: true, convertedAt: true,
      campaign: { select: { type: true, templateId: true, messageTemplate: true, whatsappConfig: true } },
    },
  });
  const index: RecordIndex<CampaignLogRecord> = new Map();
  for (const log of logs) {
    const config = object(log.campaign?.whatsappConfig);
    const message = object(log.campaign?.messageTemplate);
    add(index, log.customerId, {
      campaignId: log.campaignId,
      templateName: String(config.templateName ?? message.templateName ?? log.campaign?.templateId ?? ''),
      campaignType: String(log.campaign?.type ?? ''),
      status: log.status,
      createdAt: log.createdAt.getTime(),
      deliveredAt: time(log.deliveredAt), readAt: time(log.readAt), clickedAt: time(log.clickedAt), convertedAt: time(log.convertedAt),
      repliedAt: null,
    });
  }
  return index;
}

export async function loadJourneys(storeId: string): Promise<RecordIndex<JourneyRecord>> {
  const journeys = await prisma.journeyDoc.findMany({ where: { storeId }, select: { id: true } });
  const entries = await prisma.journeyEnrollmentDoc.findMany({
    where: { journeyId: { in: journeys.map(journey => journey.id) } },
    select: { journeyId: true, customerId: true, status: true, data: true, enteredAt: true },
  });
  const index: RecordIndex<JourneyRecord> = new Map();
  for (const entry of entries) {
    const data = object(entry.data);
    const record: JourneyRecord = {
      journeyId: entry.journeyId,
      status: String(entry.status).toUpperCase(),
      currentNode: String(data.currentNodeId ?? data.currentNode ?? ''),
      enrolledAt: entry.enteredAt.getTime(),
      completedAt: time(data.completedAt),
    };
    const phone = phoneKey(data.customerPhone);
    const email = emailKey(data.customerEmail);
    add(index, entry.customerId, record);
    // An email can be shared, so it only identifies someone when there is no number.
    add(index, phone ? `phone_${phone}` : email ? `email_${email}` : null, record);
  }
  return index;
}

export async function loadFlows(storeId: string): Promise<RecordIndex<FlowRecord>> {
  const responses = await prisma.whatsAppFlowResponse.findMany({
    where: { flow: { storeId } },
    select: { flowId: true, contactId: true, phone: true, completedAt: true, responseData: true, createdAt: true },
  });
  const index: RecordIndex<FlowRecord> = new Map();
  for (const response of responses) {
    const phone = phoneKey(response.phone);
    add(index, response.contactId ?? (phone ? `phone_${phone}` : null), {
      flowId: response.flowId, completedAt: time(response.completedAt), responseData: response.responseData, createdAt: response.createdAt.getTime(),
    });
  }
  return index;
}

export async function loadChats(storeId: string) {
  const [conversations, messages] = await Promise.all([
    prisma.conversation.findMany({
      where: { storeId },
      select: { contactId: true, status: true, assignedTo: true, lastMessageAt: true, closedAt: true, createdAt: true, unreadCount: true },
      orderBy: { lastMessageAt: 'desc' },
    }),
    prisma.message.findMany({ where: { storeId }, select: { contactId: true, direction: true, status: true, createdAt: true } }),
  ]);
  const byPerson: RecordIndex<ConversationRecord> = new Map();
  for (const chat of conversations) {
    add(byPerson, chat.contactId, {
      status: chat.status, assignedTo: chat.assignedTo, lastMessageAt: time(chat.lastMessageAt), closedAt: time(chat.closedAt),
      createdAt: chat.createdAt.getTime(), unreadCount: chat.unreadCount ?? 0,
    });
  }
  const messagesByPerson: RecordIndex<MessageRecord> = new Map();
  for (const message of messages) {
    add(messagesByPerson, message.contactId, { direction: message.direction, status: message.status, createdAt: message.createdAt.getTime() });
  }
  return { conversations: byPerson, messages: messagesByPerson };
}

const REPLY_WINDOW = 72 * 60 * 60 * 1000;
/** A reply is the first message a customer sends within three days of a campaign message. */
export function withReplies(logs: CampaignLogRecord[], messages: MessageRecord[]): CampaignLogRecord[] {
  const inbound = messages.filter(message => message.direction === 'INBOUND').map(message => message.createdAt).sort((a, b) => a - b);
  return logs.map(log => ({ ...log, repliedAt: inbound.find(at => at > log.createdAt && at - log.createdAt <= REPLY_WINDOW) ?? null }));
}
