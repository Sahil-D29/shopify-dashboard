import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import { SHOPIFY_API_VERSION } from './api-version';
import {
  bulkQuery, gid, LINE_ITEM_FIELDS, listQuery, mapCustomer, parseBulk, RESOURCES, searchQuery, withoutFields,
  type ListFilters, type Resource,
} from './resources';

interface ShopifyConfig {
  shop: string;
  accessToken: string;
}

export interface ShopifyCheckout {
  id?: number | string;
  updated_at?: string;
  created_at?: string;
  customer?: ShopifyCustomer | null;
  email?: string | null;
  total_price?: string | number | null;
}

export interface ShopifyCheckoutResponse {
  checkouts?: ShopifyCheckout[];
}

export interface ShopifyOrderLineItem {
  product_id?: number | string | null;
  title?: string;
  name?: string;
  quantity?: number | string;
  price?: string | number | null;
}

export interface ShopifyOrder {
  id: number;
  created_at: string;
  processed_at?: string | null;
  total_price?: string | number | null;
  customer?: ShopifyCustomer | null;
  line_items?: ShopifyOrderLineItem[];
}

export interface ShopifyOrderListResponse {
  orders?: ShopifyOrder[];
  lastSynced?: number;
}

export interface ShopifyCustomerResponse {
  customer?: ShopifyCustomer | null;
}

export interface ShopifyCustomerListResponse {
  customers?: ShopifyCustomer[];
}

interface GraphqlError {
  message: string;
  path?: Array<string | number>;
  extensions?: { code?: string };
}

interface GraphqlCost {
  requestedQueryCost?: number;
  throttleStatus?: { currentlyAvailable: number; restoreRate: number };
}

interface GraphqlResult<T> {
  data: T;
  cost?: GraphqlCost;
  /** Fields Shopify left out because this app, or the store's plan, may not read them. */
  denied: string[];
}

export interface FetchAllOptions {
  /** A list that can't be finished is an error instead of a silently shorter list. */
  complete?: boolean;
  /** Stop after this many. */
  max?: number;
  /** Newest first (by creation date). */
  newest?: boolean;
}

/** A query that asks for too much at once; the same query with a smaller page can succeed. */
class TooLargeError extends Error {}

/** Fields were refused and the rest of the answer can't be trusted; ask again without them. */
class DeniedError extends Error {
  constructor(message: string, readonly fields: string[]) { super(message); }
}

/** What Shopify hides on plans without access to customers' personal details. */
const PERSONAL_FIELDS = ['firstName', 'lastName', 'email', 'phone', 'defaultEmailAddress', 'defaultPhoneNumber', 'defaultAddress', 'shippingAddress'];
/** Refusing one of these means the list itself is refused. */
const STRUCTURE = ['nodes', 'node', 'edges', 'pageInfo', 'id'];
const isDenied = (error: GraphqlError) => error.extensions?.code === 'ACCESS_DENIED' || /access denied|not approved to access/i.test(error.message);

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_RETRIES = 5;
/**
 * Longer lists are exported in one go if the app may: paging reads roughly 90 orders or 300 customers a second.
 * Bulk queries are switched on per app in the Dev Dashboard, and off again after 31 days without use.
 */
const BULK_FROM = 5_000;
const BULK_POLL_MS = 1_500;

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const DISCOUNTS_QUERY = `query DorzaDiscountCodes($first: Int!) {
  discountNodes(first: $first, query: "method:code") {
    nodes { discount {
      __typename
      ... on DiscountCodeBasic {
        title codes(first: 10) { nodes { code } }
        customerGets { value { __typename ... on DiscountPercentage { percentage } ... on DiscountAmount { amount { amount } } } }
      }
      ... on DiscountCodeBxgy { title codes(first: 10) { nodes { code } } }
      ... on DiscountCodeFreeShipping { title codes(first: 10) { nodes { code } } }
      ... on DiscountCodeApp { title codes(first: 10) { nodes { code } } }
    } }
  }
}`;

export interface DiscountCodeSummary {
  code: string;
  title: string;
  percentage?: number;
  amount?: number;
}

export interface NewCustomer {
  first_name?: string;
  last_name?: string;
  email?: string;
  phone?: string;
  note?: string;
  accepts_marketing?: boolean;
  tags?: string[] | string;
  addresses?: Array<{ address1?: string; city?: string; province?: string; zip?: string; country?: string }>;
}

class ShopifyClient {
  private config: ShopifyConfig;
  private tokenProvider?: () => Promise<string>;

  constructor(config?: ShopifyConfig) {
    if (config) {
      this.config = { ...config };
    } else {
      this.config = {
        shop: process.env.SHOPIFY_STORE_URL || process.env.SHOPIFY_SHOP_URL || '',
        accessToken: '', // Resolved on first use through the Client Credentials Grant
      };
      this.tokenProvider = async () => {
        const { getClientCredentialsToken } = await import('./cc-token-provider');
        return getClientCredentialsToken();
      };
    }

    const shop = this.config.shop.replace(/^https?:\/\//, '').replace(/\/$/, '');
    this.config.shop = shop && !shop.includes('.') ? `${shop}.myshopify.com` : shop;
  }

  /** One request, repeated while Shopify asks us to slow down. A throttled query was not run, so repeating it is safe. */
  private async send<T>(query: string, variables: Record<string, unknown>, allowDenied: boolean): Promise<GraphqlResult<T>> {
    if (this.tokenProvider && !this.config.accessToken) {
      try {
        this.config.accessToken = await this.tokenProvider();
      } catch (error) {
        console.error('[Shopify] Could not get a token:', error instanceof Error ? error.message : error);
      }
    }
    if (!this.config.shop || !this.config.accessToken) {
      throw new Error('Shopify configuration not found. Please configure your store in Settings.');
    }

    for (let attempt = 0; ; attempt++) {
      let response: Response;
      try {
        response = await fetch(`https://${this.config.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
          method: 'POST',
          headers: { 'X-Shopify-Access-Token': this.config.accessToken, 'Content-Type': 'application/json' },
          body: JSON.stringify({ query, variables }),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        if (error instanceof Error && ['TimeoutError', 'AbortError'].includes(error.name)) {
          throw new TooLargeError(`Shopify request timed out after ${REQUEST_TIMEOUT_MS / 1000}s.`);
        }
        throw new Error(`Failed to connect to Shopify API: ${error instanceof Error ? error.message : String(error)}`);
      }

      if (response.status === 401 || response.status === 403) {
        if (this.tokenProvider) {
          const { clearCachedToken } = await import('./cc-token-provider');
          clearCachedToken(this.config.shop);
          this.config.accessToken = '';
        }
        throw new Error('Invalid Shopify credentials. Please reconnect your store in Settings.');
      }

      const body: any = await response.json().catch(() => ({}));
      const errors: GraphqlError[] = Array.isArray(body.errors) ? body.errors : body.errors ? [{ message: String(body.errors) }] : [];
      const codes = errors.map(error => error.extensions?.code);
      const cost: GraphqlCost | undefined = body.extensions?.cost;

      if (response.status === 429 || codes.includes('THROTTLED')) {
        if (attempt >= MAX_RETRIES) throw new Error('Shopify API rate limit exceeded. Please try again in a moment.');
        const status = cost?.throttleStatus;
        const missing = (cost?.requestedQueryCost ?? 0) - (status?.currentlyAvailable ?? 0);
        const seconds = status?.restoreRate && missing > 0 ? missing / status.restoreRate : Number(response.headers.get('Retry-After')) || 2;
        await wait(Math.min(Math.max(seconds, 0.5), 10) * 1000);
        continue;
      }
      if (response.status >= 500 || codes.includes('MAX_COST_EXCEEDED') || codes.includes('INTERNAL_SERVER_ERROR')) {
        throw new TooLargeError(`Shopify API Error: ${errors[0]?.message ?? `HTTP ${response.status}`}`);
      }

      const refused = errors.filter(isDenied);
      const denied = [...new Set(refused.flatMap(({ path }) => path?.findLast((part): part is string => typeof part === 'string') ?? []))];
      const onlyDenied = errors.length > 0 && refused.length === errors.length;
      const usable = body.data && Object.values(body.data).some(value => value !== null);
      if (!response.ok || !body.data || (errors.length && !(allowDenied && onlyDenied && usable))) {
        const message = [...new Set(errors.map(error => error.message))].slice(0, 3).join('; ') || `HTTP ${response.status}`;
        // After many refused fields Shopify adds "Too many execution errors" and stops filling in the answer.
        if (allowDenied && refused.length) throw new DeniedError(`Shopify API Error: ${message}`, denied);
        throw new Error(`Shopify API Error: ${message}`);
      }
      return { data: body.data as T, cost, denied };
    }
  }

  /** A read that leaves out the fields Shopify hides. `hidden` remembers them for the next page. */
  private async read<T = any>(root: string, build: (hidden: Set<string>) => string, variables: Record<string, unknown>, hidden = new Set<string>()): Promise<GraphqlResult<T>> {
    for (;;) {
      try {
        const result = await this.send<T>(build(hidden), variables, true);
        result.denied.forEach(field => hidden.add(field));
        return result;
      } catch (error) {
        if (!(error instanceof DeniedError) || error.fields.some(field => field === root || STRUCTURE.includes(field))) throw error;
        const before = hidden.size;
        error.fields.forEach(field => hidden.add(field));
        if (hidden.size === before) PERSONAL_FIELDS.forEach(field => hidden.add(field));
        if (hidden.size === before) throw error;
      }
    }
  }

  /** Runs any query or mutation. Every error is thrown, including fields the app may not read. */
  async graphql<T = any>(query: string, variables: Record<string, unknown> = {}): Promise<T> {
    return (await this.send<T>(query, variables, false)).data;
  }

  /** A mutation whose `userErrors` are thrown too. */
  private async mutate<T = any>(name: string, query: string, variables: Record<string, unknown>): Promise<T> {
    const result = (await this.graphql<Record<string, any>>(query, variables))[name];
    const problem = result?.userErrors?.[0];
    if (problem) throw new Error(problem.message);
    return result as T;
  }

  /** Pages of a list, so long lists can be saved as they arrive. */
  async *pages<T = unknown>(resource: Resource, filters: ListFilters = {}, options: { max?: number; newest?: boolean } = {}): AsyncGenerator<T[]> {
    const definition = RESOURCES[resource];
    const search = searchQuery(resource, filters);
    const hidden = new Set<string>();
    let size = definition.pageSize;
    let after: string | null = null;
    let left = options.max ?? Infinity;
    let failures = 0;

    while (left > 0) {
      const first = Math.min(size, left);
      let page: GraphqlResult<Record<string, any>>;
      try {
        page = await this.read(definition.root, fields => listQuery(resource, fields), {
          first, after, query: search ?? null,
          ...(definition.sortKeys && options.newest ? { sortKey: 'CREATED_AT', reverse: true } : {}),
        }, hidden);
        failures = 0;
      } catch (error) {
        if (!(error instanceof TooLargeError) || ++failures > 3) throw error;
        size = Math.max(1, Math.floor(first / 4));
        await wait(500);
        continue;
      }
      const list = page.data[definition.root];
      if (!list) throw new Error(`Shopify did not allow access to ${definition.root}.`);

      if (resource === 'orders') await this.completeLineItems(list.nodes);
      yield list.nodes.map(definition.map) as T[];
      left -= list.nodes.length;
      if (!list.pageInfo.hasNextPage || !list.nodes.length) return;
      after = list.pageInfo.endCursor;

      const cost = page.cost?.requestedQueryCost;
      // Cost grows with the page size: aim for 900 of the 1,000 points one query may cost.
      if (cost && failures === 0) size = Math.min(definition.maxPageSize, Math.max(1, Math.floor((first * 900) / cost)));
      const status = page.cost?.throttleStatus;
      if (cost && status && status.currentlyAvailable < cost) await wait(((cost - status.currentlyAvailable) / status.restoreRate) * 1000);
    }
  }

  /** The list query carries 10 line items per order; fetch the rest for longer orders. */
  private async completeLineItems(orders: Array<Record<string, any>>) {
    for (const order of orders) {
      let info = order.lineItems?.pageInfo;
      while (info?.hasNextPage) {
        const { data } = await this.read('order',
          hidden => `query DorzaOrderItems($id: ID!, $after: String) { order(id: $id) { lineItems(first: 100, after: $after) { pageInfo { hasNextPage endCursor } nodes { ${withoutFields(LINE_ITEM_FIELDS, hidden)} } } } }`,
          { id: order.id, after: info.endCursor });
        order.lineItems.nodes.push(...(data.order?.lineItems.nodes ?? []));
        info = data.order?.lineItems.pageInfo;
      }
    }
  }

  /** The whole list (or the first `max`). Long lists use one of Shopify's bulk exports. */
  async fetchAll<T = unknown>(resource: Resource, filters: ListFilters = {}, options: FetchAllOptions = {}): Promise<T[]> {
    if (!options.max && !filters.customerId && (await this.isLong(resource, filters))) {
      const exported = await this.exportAll<T>(resource, filters);
      if (exported) return exported;
    }
    const deadline = Date.now() + (options.complete ? 300_000 : 60_000);
    const items: T[] = [];
    for await (const page of this.pages<T>(resource, filters, options)) {
      items.push(...page);
      if (Date.now() > deadline) {
        if (options.complete) throw new Error(`Shopify took too long to return all ${resource}. Please try again.`);
        console.warn(`[Shopify] ${resource}: stopped after ${items.length} because it took too long`);
        break;
      }
    }
    return items;
  }

  private async isLong(resource: Resource, filters: ListFilters): Promise<boolean> {
    const { root, countable } = RESOURCES[resource];
    if (!countable) return false;
    const { data } = await this.send<any>(
      `query DorzaCount($query: String) { ${root}Count(query: $query, limit: ${BULK_FROM + 1}) { count } }`,
      { query: searchQuery(resource, filters) ?? null }, true,
    );
    return (data[`${root}Count`]?.count ?? 0) > BULK_FROM;
  }

  /** Null when the app may not export, or the export hits a field it may not read: the list is paged instead. */
  private async exportAll<T>(resource: Resource, filters: ListFilters): Promise<T[] | null> {
    const deadline = Date.now() + 240_000;
    const hidden = new Set<string>();
    await this.read(RESOURCES[resource].root, fields => listQuery(resource, fields), { first: 10, after: null, query: searchQuery(resource, filters) ?? null }, hidden);
    const late = () => new Error(`Shopify took too long to return all ${resource}. Please try again.`);
    let id: string | undefined;
    while (!id) {
      let started: any;
      try {
        ({ bulkOperationRunQuery: started } = await this.graphql(
          'mutation DorzaBulk($query: String!) { bulkOperationRunQuery(query: $query, groupObjects: false) { bulkOperation { id } userErrors { message code } } }',
          { query: bulkQuery(resource, filters, hidden) },
        ));
      } catch (error) {
        if (error instanceof Error && /access denied/i.test(error.message)) return null;
        throw error;
      }
      const problem = started.userErrors[0];
      // Shopify runs a few exports per store at a time; wait for a free place.
      if (problem && !['OPERATION_IN_PROGRESS', 'LIMIT_REACHED'].includes(problem.code)) throw new Error(`Shopify API Error: ${problem.message}`);
      id = started.bulkOperation?.id;
      if (!id) {
        if (Date.now() > deadline) throw late();
        await wait(3_000);
      }
    }

    for (;;) {
      await wait(BULK_POLL_MS);
      const { bulkOperation: job } = await this.graphql('query DorzaBulkStatus($id: ID!) { bulkOperation(id: $id) { status errorCode url } }', { id });
      if (job?.status === 'COMPLETED') {
        if (!job.url) return [];
        const file = await fetch(job.url, { signal: AbortSignal.timeout(120_000) });
        if (!file.ok) throw new Error(`Shopify export could not be downloaded (HTTP ${file.status}).`);
        return parseBulk(resource, await file.text()) as T[];
      }
      if (!job || ['FAILED', 'CANCELED', 'CANCELING', 'EXPIRED'].includes(job.status)) {
        if (job?.errorCode === 'ACCESS_DENIED') return null;
        throw new Error(`Shopify could not export ${resource} (${job?.errorCode ?? job?.status ?? 'unknown'}).`);
      }
      if (Date.now() > deadline) {
        await this.graphql('mutation DorzaBulkCancel($id: ID!) { bulkOperationCancel(id: $id) { userErrors { message } } }', { id }).catch(() => {});
        throw late();
      }
    }
  }

  // ─── Convenience reads ────────────────────────────────────────────────────

  async getCustomers({ limit = 250 }: { limit?: number } = {}): Promise<ShopifyCustomerListResponse> {
    return { customers: await this.fetchAll<ShopifyCustomer>('customers', {}, { max: limit, newest: true }) };
  }

  async getProducts<T = any>({ limit = 250, status }: { limit?: number; status?: 'active' } = {}): Promise<{ products: T[] }> {
    return { products: await this.fetchAll<T>('products', { status }, { max: limit, newest: true }) };
  }

  async getAbandonedCheckouts({ limit = 250 }: { limit?: number } = {}): Promise<ShopifyCheckoutResponse> {
    return { checkouts: await this.fetchAll<ShopifyCheckout>('checkouts', {}, { max: limit, newest: true }) };
  }

  async getCustomer(customerId: string | number): Promise<ShopifyCustomerResponse> {
    const { data } = await this.read('customer',
      hidden => `query DorzaCustomer($id: ID!) { customer(id: $id) { ${withoutFields(RESOURCES.customers.fields(false), hidden)} } }`,
      { id: gid('Customer', customerId) });
    return { customer: data.customer ? (mapCustomer(data.customer) as ShopifyCustomer) : null };
  }

  /** The customer's latest open orders (not archived or cancelled), as Shopify's customer orders list always was. */
  async getCustomerOrders(customerId: string | number): Promise<ShopifyOrderListResponse> {
    return { orders: await this.fetchAll<ShopifyOrder>('orders', { customerId, status: 'open' }, { max: 50, newest: true }) };
  }

  async getProductValues(kind: 'productTags' | 'productTypes' | 'productVendors'): Promise<string[]> {
    const data = await this.graphql(`query DorzaProductValues { ${kind}(first: 250) { nodes } }`);
    return data[kind].nodes.filter(Boolean);
  }

  async getShopMetafields(limit: number): Promise<Array<{ id: string; namespace: string; key: string; type: string }>> {
    const data = await this.graphql('query DorzaShopMetafields($first: Int!) { shop { metafields(first: $first) { nodes { id namespace key type } } } }', { first: Math.min(limit, 250) });
    return data.shop.metafields.nodes;
  }

  async getDiscountCodes(): Promise<DiscountCodeSummary[]> {
    const data = await this.graphql(DISCOUNTS_QUERY, { first: 50 });
    return data.discountNodes.nodes.flatMap(({ discount }: any) => {
      const value = discount?.customerGets?.value;
      return (discount?.codes?.nodes ?? []).map(({ code }: { code: string }) => ({
        code, title: discount.title,
        ...(value?.percentage != null ? { percentage: value.percentage * 100 } : {}),
        ...(value?.amount?.amount != null ? { amount: Number(value.amount.amount) } : {}),
      }));
    });
  }

  // ─── Writes ───────────────────────────────────────────────────────────────

  async createCustomer(customer: NewCustomer): Promise<{ id: number; first_name: string | null; last_name: string | null }> {
    const blank = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).filter(([, item]) => item != null && item !== '')) as Partial<T>;
    const tags = Array.isArray(customer.tags) ? customer.tags : (customer.tags ?? '').split(',').map(tag => tag.trim()).filter(Boolean);
    const result = await this.mutate('customerCreate',
      'mutation DorzaCustomerCreate($input: CustomerInput!) { customerCreate(input: $input) { customer { id } userErrors { field message } } }',
      {
        input: {
          ...blank({ firstName: customer.first_name, lastName: customer.last_name, email: customer.email, phone: customer.phone, note: customer.note }),
          ...(tags.length ? { tags } : {}),
          ...(customer.addresses?.length
            ? { addresses: customer.addresses.map(({ address1, city, province, zip, country }) => blank({ address1, city, province, zip, country })) }
            : {}),
          ...(customer.accepts_marketing && customer.email
            ? { emailMarketingConsent: { marketingState: 'SUBSCRIBED', marketingOptInLevel: 'SINGLE_OPT_IN' } }
            : {}),
        },
      });
    // The names come from the request: some plans refuse to read them back.
    return { id: mapCustomer(result.customer).id, first_name: customer.first_name ?? null, last_name: customer.last_name ?? null };
  }

  /** Adds tags and keeps the ones the customer already has. */
  async addCustomerTags(customerId: string | number, tags: string[]): Promise<void> {
    await this.mutate('tagsAdd', 'mutation DorzaTagsAdd($id: ID!, $tags: [String!]!) { tagsAdd(id: $id, tags: $tags) { userErrors { field message } } }',
      { id: gid('Customer', customerId), tags });
  }

  async setCustomerMetafield(customerId: string | number, field: { namespace: string; key: string; type: string; value: string }): Promise<void> {
    await this.mutate('metafieldsSet', 'mutation DorzaMetafieldsSet($metafields: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $metafields) { userErrors { field message } } }',
      { metafields: [{ ...field, ownerId: gid('Customer', customerId) }] });
  }
}

export { ShopifyClient };
export type { ListFilters, Resource };
