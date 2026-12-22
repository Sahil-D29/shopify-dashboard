/**
 * Copies a store's Shopify customers into Contacts and keeps them up to date.
 *
 * Uses its own Partner custom app (SHOPIFY_SYNC_*), because an app created inside a store's
 * admin can't read customer names, phones or emails on the Basic plan.
 *
 * Each automation tick reads customers ordered by updated_at from where the last one stopped,
 * so the same code does the first import and the ongoing updates.
 */
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { decrypt, encrypt } from '@/lib/encryption';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

const API_VERSION = '2026-07';
const PAGE_SIZE = 250;
/** Keeps one tick short, so campaigns and journeys on the same scheduler aren't held up. */
const PAGES_PER_TICK = 3;
const SMS_TAG = 'shopify-sms-subscribed';
const EMAIL_TAG = 'shopify-email-subscribed';

export const SYNC_SCOPES = 'read_customers,read_orders';

export function customerSyncApp() {
  const clientId = process.env.SHOPIFY_SYNC_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_SYNC_CLIENT_SECRET;
  const shop = process.env.SHOPIFY_SYNC_SHOP;
  return clientId && clientSecret && shop ? { clientId, clientSecret, shop } : null;
}

/** Checks the hmac Shopify adds to install and callback URLs. */
export function verifyShopifyQuery(searchParams: URLSearchParams, secret: string): boolean {
  const hmac = searchParams.get('hmac');
  if (!hmac) return false;
  const message = Array.from(searchParams.entries())
    .filter(([key]) => key !== 'hmac' && key !== 'signature')
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, value]) => `${key}=${value}`)
    .join('&');
  const digest = crypto.createHmac('sha256', secret).update(message, 'utf8').digest('hex');
  const a = Buffer.from(hmac, 'utf8');
  const b = Buffer.from(digest, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export interface ShopifyCustomerNode {
  id: string;
  firstName: string | null;
  lastName: string | null;
  updatedAt: string;
  tags: string[];
  defaultEmailAddress: { emailAddress: string; marketingState: string } | null;
  defaultPhoneNumber: { phoneNumber: string; marketingState: string } | null;
  defaultAddress: { phone: string | null; countryCodeV2: string | null } | null;
}

export const CUSTOMERS_QUERY = `query CustomerSync($first: Int!, $after: String, $query: String) {
  customers(first: $first, after: $after, sortKey: UPDATED_AT, query: $query) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id firstName lastName updatedAt tags
      defaultEmailAddress { emailAddress marketingState }
      defaultPhoneNumber { phoneNumber marketingState }
      defaultAddress { phone countryCodeV2 }
    }
  }
}`;

async function fetchCustomers(shop: string, token: string, variables: Record<string, unknown>) {
  const response = await fetch(`https://${shop}/admin/api/${API_VERSION}/graphql.json`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Shopify-Access-Token': token },
    body: JSON.stringify({ query: CUSTOMERS_QUERY, variables }),
    signal: AbortSignal.timeout(30_000),
  });
  const json: any = await response.json().catch(() => ({}));
  const problem = Array.isArray(json.errors) ? json.errors[0]?.message : json.errors;
  if (!response.ok || problem || !json.data?.customers) {
    const error = new Error(String(problem ?? `Shopify returned HTTP ${response.status}`)) as Error & { throttled?: boolean };
    error.throttled = response.status === 429 || json.errors?.[0]?.extensions?.code === 'THROTTLED';
    throw error;
  }
  return json.data.customers as { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: ShopifyCustomerNode[] };
}

/** Digits-only WhatsApp number, or '' when the customer has none we can trust. */
export function customerPhone(node: ShopifyCustomerNode): string {
  const own = node.defaultPhoneNumber?.phoneNumber;
  if (own && isValidPhone(own)) return normalizePhone(own);
  const address = node.defaultAddress?.phone?.trim();
  if (!address || !isValidPhone(address)) return '';
  // normalizePhone assumes India for bare numbers, so only use those from Indian addresses.
  const country = node.defaultAddress?.countryCodeV2;
  if (!address.startsWith('+') && country && country !== 'IN') return '';
  return normalizePhone(address);
}

export function mergeTags(current: unknown, node: ShopifyCustomerNode): string[] {
  const kept = (Array.isArray(current) ? current : []).filter(
    (tag): tag is string => typeof tag === 'string' && tag !== SMS_TAG && tag !== EMAIL_TAG,
  );
  const tags = [...kept, ...node.tags];
  if (node.defaultPhoneNumber?.marketingState === 'SUBSCRIBED') tags.push(SMS_TAG);
  if (node.defaultEmailAddress?.marketingState === 'SUBSCRIBED') tags.push(EMAIL_TAG);
  return [...new Set(tags)];
}

/**
 * Saves one page. Existing contacts only get their gaps filled: a name typed in DorZa, the source
 * and the WhatsApp opt-in status are never overwritten. Shopify's SMS and email consent isn't
 * WhatsApp consent, so it is kept as tags and new contacts start as NOT_SET.
 */
async function saveCustomers(storeId: string, nodes: ShopifyCustomerNode[]) {
  const byPhone = new Map<string, ShopifyCustomerNode>();
  for (const node of nodes) {
    const phone = customerPhone(node);
    if (phone) byPhone.set(phone, node);
  }
  const phones = [...byPhone.keys()];
  const existing = await prisma.contact.findMany({
    where: { storeId, phone: { in: phones.flatMap(phone => [phone, `+${phone}`]) } },
    select: { id: true, phone: true, name: true, firstName: true, lastName: true, email: true, tags: true, shopifyCustomerId: true },
  });
  const seen = new Set<string>();
  let updated = 0;
  for (const contact of existing) {
    const phone = normalizePhone(contact.phone);
    const node = byPhone.get(phone);
    if (!node) continue;
    seen.add(phone);
    const next = {
      name: contact.name || [node.firstName, node.lastName].filter(Boolean).join(' ') || null,
      firstName: contact.firstName || node.firstName,
      lastName: contact.lastName || node.lastName,
      email: contact.email || node.defaultEmailAddress?.emailAddress.toLowerCase() || null,
      tags: mergeTags(contact.tags, node),
      shopifyCustomerId: node.id.split('/').pop()!,
    };
    const changed = (Object.keys(next) as (keyof typeof next)[]).some(
      key => JSON.stringify(next[key]) !== JSON.stringify(contact[key]),
    );
    if (!changed) continue;
    await prisma.contact.update({ where: { id: contact.id }, data: next });
    updated++;
  }
  const { count: created } = await prisma.contact.createMany({
    data: phones.filter(phone => !seen.has(phone)).map(phone => {
      const node = byPhone.get(phone)!;
      return {
        storeId,
        phone,
        name: [node.firstName, node.lastName].filter(Boolean).join(' ') || null,
        firstName: node.firstName,
        lastName: node.lastName,
        email: node.defaultEmailAddress?.emailAddress.toLowerCase() || null,
        tags: mergeTags([], node),
        source: 'SHOPIFY' as const,
        shopifyCustomerId: node.id.split('/').pop()!,
      };
    }),
    skipDuplicates: true,
  });
  return { created, updated, skipped: nodes.length - phones.length };
}

/** Exchanges the install code, checks customer details are readable, and saves the connection. */
export async function connectCustomerSync(storeId: string, code: string) {
  const app = customerSyncApp();
  if (!app) throw new Error('Customer sync app is not configured');
  const response = await fetch(`https://${app.shop}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ client_id: app.clientId, client_secret: app.clientSecret, code }),
  });
  const json: any = await response.json().catch(() => ({}));
  if (!response.ok || !json.access_token) throw new Error(`Shopify did not issue a token (HTTP ${response.status})`);

  // Read-only check on a few customers. The import itself waits for "Sync Shopify".
  const sample = (await fetchCustomers(app.shop, json.access_token, { first: 50 })).nodes;
  const accessToken = encrypt(json.access_token);
  await prisma.shopifyCustomerSync.upsert({
    where: { storeId },
    create: { storeId, shop: app.shop, accessToken },
    // Reconnecting an import that was already running picks up where it stopped.
    update: { shop: app.shop, accessToken, lastError: null },
  });
  await prisma.shopifyCustomerSync.updateMany({ where: { storeId, status: 'ERROR' }, data: { status: 'ACTIVE' } });
  return {
    checked: sample.length,
    withName: sample.filter(node => node.firstName || node.lastName).length,
    withPhone: sample.filter(node => customerPhone(node)).length,
    withEmail: sample.filter(node => node.defaultEmailAddress).length,
  };
}

/** Starts (or resumes) the import. Returns null when this store has no customer sync connection. */
export async function startCustomerSync(storeId: string) {
  const sync = await prisma.shopifyCustomerSync.findUnique({ where: { storeId } });
  if (!sync) return null;
  return prisma.shopifyCustomerSync.update({ where: { storeId }, data: { status: 'ACTIVE', lastError: null } });
}

/** Scheduler step: reads the next pages for every active connection. */
export async function runCustomerSyncTick() {
  if (!customerSyncApp()) return;
  const syncs = await prisma.shopifyCustomerSync.findMany({ where: { status: 'ACTIVE' } });
  for (const sync of syncs) {
    let { since, cursor, maxUpdatedAt, initialDoneAt } = sync;
    try {
      const token = decrypt(sync.accessToken);
      for (let page = 0; page < PAGES_PER_TICK; page++) {
        const { nodes, pageInfo } = await fetchCustomers(sync.shop, token, {
          first: PAGE_SIZE,
          after: cursor,
          query: since ? `updated_at:>='${since.toISOString()}'` : null,
        });
        const result = await saveCustomers(sync.storeId, nodes);
        const last = nodes.at(-1);
        if (last) maxUpdatedAt = new Date(last.updatedAt);
        if (pageInfo.hasNextPage) {
          cursor = pageInfo.endCursor;
        } else {
          cursor = null;
          since = maxUpdatedAt;
          initialDoneAt ??= new Date();
        }
        await prisma.shopifyCustomerSync.update({
          where: { id: sync.id },
          data: {
            since, cursor, maxUpdatedAt, initialDoneAt, lastRunAt: new Date(), lastError: null,
            created: { increment: result.created },
            updated: { increment: result.updated },
            // Later runs re-read the newest customer, so only the first import counts these.
            ...(sync.initialDoneAt ? {} : { skipped: { increment: result.skipped } }),
          },
        });
        if (!pageInfo.hasNextPage) break;
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      console.error('[customer-sync] failed', { storeId: sync.storeId, message });
      // Only a rejected token needs a reconnect; anything else is retried on the next tick.
      const rejected = /invalid api key or access token|not approved to access/i.test(message);
      await prisma.shopifyCustomerSync.update({
        where: { id: sync.id },
        data: { lastRunAt: new Date(), lastError: message.slice(0, 500), ...(rejected ? { status: 'ERROR' } : {}) },
      });
    }
  }
}
