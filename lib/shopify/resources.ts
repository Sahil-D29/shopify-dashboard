/**
 * Admin GraphQL queries for the lists DorZa reads, and the mapping back to the field names the rest
 * of the app uses (numeric ids, snake_case, comma-separated tags, prices as strings).
 */
export type Resource = 'customers' | 'orders' | 'products' | 'product_ids' | 'collections' | 'checkouts';

export interface ListFilters {
  /** Orders and checkouts. Without it: every order, but only open checkouts. */
  status?: 'any' | 'open' | 'active';
  customerId?: string | number;
  collectionId?: string | number;
}

type Raw = Record<string, any>;

interface ResourceDefinition {
  /** Field on QueryRoot, also the name of the count field (`<root>Count`). */
  root: string;
  sortKeys?: string;
  /** First page size. Later pages grow or shrink with the cost Shopify reports. */
  pageSize: number;
  maxPageSize: number;
  countable: boolean;
  fields: (bulk: boolean) => string;
  map: (node: Raw) => Raw;
}

export const gid = (type: string, id: string | number): string => {
  const value = String(id);
  return value.startsWith('gid://') ? value : `gid://shopify/${type}/${value}`;
};

export const numericId = (id: unknown): number | null => {
  const value = Number(String(id ?? '').split('?')[0].split('/').pop());
  return id && Number.isFinite(value) ? value : null;
};

const money = (value: unknown): string => {
  const amount = value && typeof value === 'object' ? ((value as Raw).shopMoney?.amount ?? (value as Raw).amount) : value;
  return Number(amount ?? 0).toFixed(2);
};
const lower = (value: unknown): string | null => (value ? String(value).toLowerCase() : null);
const nodes = (connection: any): Raw[] => connection?.nodes ?? [];

const MONEY = '{ shopMoney { amount } }';
const PAGE = 'pageInfo { hasNextPage endCursor }';

export const LINE_ITEM_FIELDS = `id title name quantity sku vendor product { id } originalUnitPriceSet ${MONEY}`;

const CUSTOMER_FIELDS = () => `
  id createdAt updatedAt numberOfOrders state verifiedEmail taxExempt note tags amountSpent { amount }
  lastOrder { id name processedAt }
  firstName lastName
  defaultEmailAddress { emailAddress marketingState marketingOptInLevel }
  defaultPhoneNumber { phoneNumber }
  defaultAddress { address1 address2 city province country countryCodeV2 zip phone }`;

const ORDER_FIELDS = (bulk: boolean) => `
  id name number createdAt updatedAt processedAt cancelledAt currencyCode displayFinancialStatus displayFulfillmentStatus
  paymentGatewayNames sourceName test tags discountCodes totalPriceSet ${MONEY}
  customer { id firstName lastName defaultEmailAddress { emailAddress } }
  email
  shippingLine { title }
  fulfillments(first: 5) { status displayStatus createdAt updatedAt }
  refunds(first: 1) { createdAt }
  ${bulk ? `lineItems { edges { node { ${LINE_ITEM_FIELDS} } } }` : `lineItems(first: 10) { ${PAGE} nodes { ${LINE_ITEM_FIELDS} } }`}`;

const CHECKOUT_ITEM_FIELDS = `id title quantity sku product { id vendor } originalUnitPriceSet ${MONEY}`;

const CHECKOUT_FIELDS = (bulk: boolean) => `
  id abandonedCheckoutUrl createdAt updatedAt completedAt
  subtotalPriceSet { shopMoney { amount currencyCode } } totalTaxSet ${MONEY} totalDiscountSet ${MONEY} totalPriceSet ${MONEY}
  customer { id firstName lastName defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber } }
  shippingAddress { phone }
  ${bulk ? `lineItems { edges { node { ${CHECKOUT_ITEM_FIELDS} } } }` : `lineItems(first: 25) { nodes { ${CHECKOUT_ITEM_FIELDS} } }`}`;

export function mapCustomer(node: Raw): Raw {
  const address = node.defaultAddress;
  const email = node.defaultEmailAddress;
  const mapped = address && {
    address1: address.address1, address2: address.address2, city: address.city, province: address.province,
    country: address.country, country_code: address.countryCodeV2, zip: address.zip, phone: address.phone, default: true,
  };
  return {
    id: numericId(node.id),
    email: email?.emailAddress ?? null,
    first_name: node.firstName ?? null,
    last_name: node.lastName ?? null,
    phone: node.defaultPhoneNumber?.phoneNumber ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    orders_count: Number(node.numberOfOrders ?? 0),
    total_spent: money(node.amountSpent),
    state: lower(node.state) ?? 'disabled',
    verified_email: Boolean(node.verifiedEmail),
    accepts_marketing: email?.marketingState === 'SUBSCRIBED',
    marketing_opt_in_level: lower(email?.marketingOptInLevel),
    tax_exempt: Boolean(node.taxExempt),
    note: node.note ?? null,
    tags: (node.tags ?? []).join(', '),
    addresses: mapped ? [mapped] : [],
    default_address: mapped ?? null,
    last_order_id: numericId(node.lastOrder?.id),
    last_order_name: node.lastOrder?.name ?? null,
    last_order_date: node.lastOrder?.processedAt ?? null,
  };
}

/** Shopify's older names, which conditions and saved segments are written in. */
const FULFILLMENT_STATUS: Record<string, string> = { FULFILLED: 'fulfilled', PARTIALLY_FULFILLED: 'partial', RESTOCKED: 'restocked' };

export const mapLineItem = (item: Raw): Raw => ({
  id: numericId(item.id),
  product_id: numericId(item.product?.id),
  title: item.title,
  name: item.name ?? item.title,
  quantity: item.quantity,
  sku: item.sku ?? '',
  vendor: item.vendor ?? item.product?.vendor ?? '',
  price: money(item.originalUnitPriceSet),
});

export function mapOrder(node: Raw): Raw {
  const customer = node.customer;
  return {
    id: numericId(node.id),
    name: node.name,
    order_number: node.number,
    email: node.email ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    processed_at: node.processedAt ?? null,
    cancelled_at: node.cancelledAt ?? null,
    currency: node.currencyCode,
    total_price: money(node.totalPriceSet),
    financial_status: lower(node.displayFinancialStatus),
    fulfillment_status: FULFILLMENT_STATUS[node.displayFulfillmentStatus] ?? null,
    payment_gateway_names: node.paymentGatewayNames ?? [],
    source_name: node.sourceName ?? null,
    test: Boolean(node.test),
    tags: (node.tags ?? []).join(', '),
    discount_codes: (node.discountCodes ?? []).map((code: string) => ({ code })),
    shipping_lines: node.shippingLine ? [{ title: node.shippingLine.title }] : [],
    fulfillments: (node.fulfillments ?? []).map((item: Raw) => ({
      status: lower(item.status), shipment_status: lower(item.displayStatus), created_at: item.createdAt, updated_at: item.updatedAt,
    })),
    refunds: (node.refunds ?? []).map((refund: Raw) => ({ created_at: refund.createdAt })),
    customer: customer
      ? {
          id: numericId(customer.id),
          first_name: customer.firstName ?? null,
          last_name: customer.lastName ?? null,
          email: customer.defaultEmailAddress?.emailAddress ?? null,
        }
      : null,
    line_items: nodes(node.lineItems).map(mapLineItem),
  };
}

export function mapProduct(node: Raw): Raw {
  const image = node.featuredMedia?.preview?.image;
  return {
    id: numericId(node.id),
    title: node.title,
    handle: node.handle,
    status: lower(node.status),
    vendor: node.vendor,
    product_type: node.productType,
    tags: (node.tags ?? []).join(', '),
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    images: image ? [{ src: image.url, alt: image.altText || null }] : [],
    // Only the first variant is loaded; the figures below cover all of them.
    variants: nodes(node.variants).slice(0, 1).map(variant => ({ id: numericId(variant.id), price: variant.price })),
    variants_count: node.variantsCount?.count ?? 0,
    total_inventory: node.totalInventory ?? 0,
    price_min: money(node.priceRangeV2?.minVariantPrice),
    price_max: money(node.priceRangeV2?.maxVariantPrice),
  };
}

export function mapCheckout(node: Raw): Raw {
  const customer = node.customer;
  const url: string = node.abandonedCheckoutUrl ?? '';
  return {
    id: numericId(node.id),
    token: url.match(/\/checkouts\/(?:ac\/|cn\/)?([^/?]+)/)?.[1],
    abandoned_checkout_url: url,
    email: customer?.defaultEmailAddress?.emailAddress ?? null,
    phone: customer?.defaultPhoneNumber?.phoneNumber ?? node.shippingAddress?.phone ?? null,
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    completed_at: node.completedAt ?? null,
    currency: node.subtotalPriceSet?.shopMoney?.currencyCode ?? null,
    subtotal_price: money(node.subtotalPriceSet),
    total_tax: money(node.totalTaxSet),
    total_discounts: money(node.totalDiscountSet),
    total_price: money(node.totalPriceSet),
    customer: customer
      ? {
          id: numericId(customer.id),
          first_name: customer.firstName ?? null,
          last_name: customer.lastName ?? null,
          email: customer.defaultEmailAddress?.emailAddress ?? null,
          phone: customer.defaultPhoneNumber?.phoneNumber ?? null,
        }
      : null,
    line_items: nodes(node.lineItems).map(mapLineItem),
  };
}

export const RESOURCES: Record<Resource, ResourceDefinition> = {
  customers: { root: 'customers', sortKeys: 'CustomerSortKeys', pageSize: 100, maxPageSize: 250, countable: true, fields: CUSTOMER_FIELDS, map: mapCustomer },
  orders: { root: 'orders', sortKeys: 'OrderSortKeys', pageSize: 25, maxPageSize: 100, countable: true, fields: ORDER_FIELDS, map: mapOrder },
  products: {
    root: 'products', sortKeys: 'ProductSortKeys', pageSize: 50, maxPageSize: 250, countable: true, map: mapProduct,
    fields: bulk => `
      id title handle status vendor productType tags createdAt updatedAt totalInventory variantsCount { count }
      priceRangeV2 { minVariantPrice { amount } maxVariantPrice { amount } }
      featuredMedia { preview { image { url altText } } }
      ${bulk ? 'variants { edges { node { id price } } }' : 'variants(first: 1) { nodes { id price } }'}`,
  },
  // One point per product, so paging is always fast enough.
  product_ids: { root: 'products', pageSize: 250, maxPageSize: 250, countable: false, fields: () => 'id', map: node => ({ id: numericId(node.id) }) },
  collections: {
    root: 'collections', pageSize: 250, maxPageSize: 250, countable: false, fields: () => 'id title handle descriptionHtml updatedAt',
    map: node => ({ id: numericId(node.id), title: node.title, handle: node.handle, body_html: node.descriptionHtml, updated_at: node.updatedAt }),
  },
  checkouts: { root: 'abandonedCheckouts', sortKeys: 'AbandonedCheckoutSortKeys', pageSize: 20, maxPageSize: 100, countable: true, fields: CHECKOUT_FIELDS, map: mapCheckout },
};

/** Shopify search syntax for the filters, or undefined for the whole list. */
export function searchQuery(resource: Resource, filters: ListFilters): string | undefined {
  const status = filters.status ?? (resource === 'checkouts' ? 'open' : undefined);
  const id = (value: string | number) => {
    const number = numericId(value);
    if (number === null) throw new Error(`"${value}" is not a Shopify id`);
    return number;
  };
  return [
    status && status !== 'any' ? `status:${status}` : '',
    filters.customerId ? `customer_id:${id(filters.customerId)}` : '',
    filters.collectionId ? `collection_id:${id(filters.collectionId)}` : '',
  ].filter(Boolean).join(' ') || undefined;
}

/** Takes fields out of a query, with their arguments and selection, and any selection left empty. */
export function withoutFields(query: string, names: Iterable<string>): string {
  let result = query;
  for (const name of names) {
    const field = new RegExp(`(?<![\\w$:.])${name}\\b(?!:)`, 'g');
    for (let match = field.exec(result); match; match = field.exec(result)) {
      let end = field.lastIndex;
      for (const [open, close] of ['()', '{}']) {
        const start = result.slice(end).search(/\S/) + end;
        if (result[start] !== open) continue;
        let depth = 0;
        end = start;
        do {
          if (result[end] === open) depth++;
          if (result[end] === close) depth--;
          end++;
        } while (depth > 0);
      }
      result = result.slice(0, match.index) + result.slice(end);
      field.lastIndex = match.index;
    }
  }
  for (let before = ''; before !== result; ) {
    before = result;
    result = result.replace(/\w+(\([^()]*\))?\s*\{\s*\}/g, '');
  }
  return result;
}

export function listQuery(resource: Resource, hidden: Iterable<string> = []): string {
  const { root, sortKeys, fields } = RESOURCES[resource];
  const name = `Dorza${resource[0].toUpperCase()}${resource.slice(1).replace('_', '')}`;
  return `query ${name}($first: Int!, $after: String, $query: String${sortKeys ? `, $sortKey: ${sortKeys}, $reverse: Boolean` : ''}) {
  ${root}(first: $first, after: $after, query: $query${sortKeys ? ', sortKey: $sortKey, reverse: $reverse' : ''}) {
    ${PAGE}
    nodes { ${withoutFields(fields(false), hidden)} }
  }
}`;
}

export function bulkQuery(resource: Resource, filters: ListFilters, hidden: Iterable<string> = []): string {
  const { root, fields } = RESOURCES[resource];
  const search = searchQuery(resource, filters);
  return `{ ${root}${search ? `(query: ${JSON.stringify(search)})` : ''} { edges { node { ${withoutFields(fields(true), hidden)} } } } }`;
}

/** Bulk results are one JSON object per line; line items and variants follow as lines naming their parent. */
export function parseBulk(resource: Resource, jsonl: string): Raw[] {
  const parents = new Map<string, Raw>();
  const children: Raw[] = [];
  for (const line of jsonl.split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line) as Raw;
    if (row.__parentId) children.push(row);
    else parents.set(row.id, row);
  }
  const childField = resource === 'products' ? 'variants' : 'lineItems';
  for (const child of children) {
    const parent = parents.get(child.__parentId);
    if (parent) (parent[childField] ??= { nodes: [] }).nodes.push(child);
  }
  return [...parents.values()].map(RESOURCES[resource].map);
}
