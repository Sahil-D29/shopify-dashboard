import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';

import { registerWebhooks, REQUIRED_WEBHOOKS } from '@/lib/shopify-webhooks';
import { ShopifyClient } from '@/lib/shopify/client';
import { bulkQuery, listQuery, mapCheckout, mapCustomer, mapOrder, mapProduct, parseBulk, searchQuery, withoutFields, type Resource } from '@/lib/shopify/resources';

const realFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = realFetch; });

type Call = { query: string; variables: any };
/** Answers each request in turn; a function answers from the request. */
function shopify(answer: (call: Call, index: number) => { status?: number; body?: unknown; text?: string }) {
  const calls: Call[] = [];
  globalThis.fetch = (async (_url: string, init?: RequestInit) => {
    const call = init?.body ? JSON.parse(String(init.body)) : { query: 'download', variables: {} };
    calls.push(call);
    const { status = 200, body, text } = answer(call, calls.length - 1);
    return new Response(text ?? JSON.stringify(body), { status });
  }) as typeof fetch;
  return { calls, client: new ShopifyClient({ shop: 'demo', accessToken: 'token' }) };
}
const page = (root: string, nodes: unknown[], endCursor: string | null = null) =>
  ({ data: { [root]: { pageInfo: { hasNextPage: Boolean(endCursor), endCursor }, nodes } } });
const count = (root: string, value: number) => ({ data: { [`${root}Count`]: { count: value } } });
const person = (id: number, extra: object = {}) => ({ id: `gid://shopify/Customer/${id}`, tags: [], numberOfOrders: '0', state: 'ENABLED', ...extra });

test('customers keep the field names and types the app uses', () => {
  const customer = mapCustomer(person(7, {
    firstName: 'Asha', numberOfOrders: '3', amountSpent: { amount: '1200.5' }, tags: ['vip', 'mumbai'], verifiedEmail: true,
    defaultEmailAddress: { emailAddress: 'a@example.com', marketingState: 'SUBSCRIBED', marketingOptInLevel: 'SINGLE_OPT_IN' },
    defaultPhoneNumber: { phoneNumber: '+919000000001' }, defaultAddress: { city: 'Pune', countryCodeV2: 'IN' },
    lastOrder: { id: 'gid://shopify/Order/55', name: '#1001', processedAt: '2026-12-01T00:00:00Z' },
  }));
  assert.deepEqual(
    [customer.id, customer.orders_count, customer.total_spent, customer.tags, customer.state, customer.accepts_marketing, customer.phone],
    [7, 3, '1200.50', 'vip, mumbai', 'enabled', true, '+919000000001'],
  );
  assert.deepEqual([customer.addresses[0].city, customer.addresses[0].country_code, customer.last_order_id, customer.last_order_date], ['Pune', 'IN', 55, '2026-12-01T00:00:00Z']);
  assert.equal(mapCustomer(person(8)).email, null);
});

test('orders keep the older status names saved segments and journeys compare with', () => {
  const order = (displayFulfillmentStatus: string) => mapOrder({
    id: 'gid://shopify/Order/9', number: 1001, name: '#1001', displayFinancialStatus: 'PARTIALLY_REFUNDED', displayFulfillmentStatus,
    totalPriceSet: { shopMoney: { amount: '99.0' } }, discountCodes: ['SAVE10'], shippingLine: { title: 'Express' }, customer: { id: 'gid://shopify/Customer/7' },
    fulfillments: [{ status: 'SUCCESS', displayStatus: 'OUT_FOR_DELIVERY' }],
    lineItems: { nodes: [{ id: 'gid://shopify/LineItem/1', title: 'Shirt', quantity: 2, product: { id: 'gid://shopify/Product/3' }, originalUnitPriceSet: { shopMoney: { amount: '49.5' } } }] },
  });
  const mapped = order('PARTIALLY_FULFILLED');
  assert.deepEqual([mapped.id, mapped.order_number, mapped.financial_status, mapped.fulfillment_status, mapped.total_price], [9, 1001, 'partially_refunded', 'partial', '99.00']);
  assert.deepEqual([mapped.line_items[0].product_id, mapped.line_items[0].price, mapped.fulfillments[0].shipment_status], [3, '49.50', 'out_for_delivery']);
  assert.deepEqual([mapped.discount_codes, mapped.shipping_lines, mapped.customer.id], [[{ code: 'SAVE10' }], [{ title: 'Express' }], 7]);
  assert.deepEqual([order('FULFILLED').fulfillment_status, order('UNFULFILLED').fulfillment_status], ['fulfilled', null]);
});

test('products carry totals over every variant, checkouts keep their token', () => {
  const product = mapProduct({ id: 'gid://shopify/Product/3', status: 'ACTIVE', tags: ['a'], totalInventory: 12, variantsCount: { count: 4 },
    priceRangeV2: { minVariantPrice: { amount: '10.0' }, maxVariantPrice: { amount: '25.0' } }, variants: { nodes: [{ id: 'gid://shopify/ProductVariant/1', price: '10.00' }] } });
  assert.deepEqual([product.id, product.status, product.total_inventory, product.variants_count, product.price_min, product.price_max], [3, 'active', 12, 4, '10.00', '25.00']);
  assert.equal(mapCheckout({ id: 'gid://shopify/AbandonedCheckout/5', abandonedCheckoutUrl: 'https://x.myshopify.com/1/checkouts/ac/abc123/recover?key=1' }).token, 'abc123');
});

test('list filters become Shopify search text', () => {
  assert.equal(searchQuery('orders', {}), undefined);
  assert.equal(searchQuery('checkouts', {}), 'status:open');
  assert.equal(searchQuery('orders', { customerId: '7', status: 'open' }), 'status:open customer_id:7');
  assert.equal(searchQuery('product_ids', { collectionId: 'gid://shopify/Collection/4' }), 'collection_id:4');
  assert.throws(() => searchQuery('orders', { customerId: '7 OR status:any' }), /not a Shopify id/);
});

test('pages follow the cursor and stop at the limit asked for', async () => {
  const { client, calls } = shopify(({ variables }) => ({ body: variables.after ? page('customers', [person(3)]) : page('customers', [person(1), person(2)], 'next') }));
  const all = await client.fetchAll<any>('customers', {}, { max: 3, newest: true });
  assert.deepEqual(all.map(item => item.id), [1, 2, 3]);
  assert.deepEqual(calls.map(call => [call.variables.first, call.variables.after]), [[3, null], [1, 'next']]);
  assert.deepEqual([calls[0].variables.sortKey, calls[0].variables.reverse], ['CREATED_AT', true]);
});

test('a throttled query is repeated, a too expensive one is asked for in smaller pages', async () => {
  const { client, calls } = shopify((_call, index) => {
    if (index === 0) return { body: { errors: [{ message: 'Throttled', extensions: { code: 'THROTTLED' } }], extensions: { cost: { requestedQueryCost: 100, throttleStatus: { currentlyAvailable: 99, restoreRate: 100 } } } } };
    if (index === 1) return { body: { errors: [{ message: 'Too much', extensions: { code: 'MAX_COST_EXCEEDED' } }] } };
    return { body: page('orders', []) };
  });
  await client.fetchAll('orders', {}, { max: 20 });
  assert.deepEqual(calls.map(call => call.variables.first), [20, 20, 5]);
});

test('one hidden field does not cost the other fields, on this page or the next', async () => {
  const denied = { message: 'Access denied for lastOrder field.', path: ['customers', 'nodes', 0, 'lastOrder'], extensions: { code: 'ACCESS_DENIED' } };
  const named = (id: number) => person(id, { firstName: `N${id}` });
  const { client, calls } = shopify(({ variables }) =>
    ({ body: variables.after ? page('customers', [named(2)]) : { ...page('customers', [named(1)], 'next'), errors: [denied] } }));
  const all = await client.fetchAll<any>('customers', {}, { max: 10 });
  assert.deepEqual(all.map(item => item.first_name), ['N1', 'N2']);
  assert.ok(!calls[1].query.includes('lastOrder') && calls[1].query.includes('firstName'));
});

test('a list the app may not read at all, and any strict query, is an error', async () => {
  const errors = [{ message: 'Access denied for customers field.', path: ['customers'], extensions: { code: 'ACCESS_DENIED' } }];
  await assert.rejects(shopify(() => ({ body: { data: { customers: null }, errors } })).client.fetchAll('customers', {}, { max: 5 }), /Access denied/);
  await assert.rejects(shopify(() => ({ body: { data: { shop: { name: 'x', email: null } }, errors } })).client.graphql('{ shop { name email } }'), /Access denied/);
  await assert.rejects(shopify(() => ({ status: 401, body: {} })).client.graphql('{ shop { name } }'), /Invalid Shopify credentials/);
  await assert.rejects(new ShopifyClient({ shop: 'demo', accessToken: '' }).graphql('{ shop { name } }'), /configuration not found/i);
});

test('long lists are exported, leaving out hidden fields, with line items put back on their order', async () => {
  const lines = [
    { id: 'gid://shopify/Order/1', name: '#1' }, { id: 'gid://shopify/LineItem/8', title: 'Shirt', __parentId: 'gid://shopify/Order/1' },
    { id: 'gid://shopify/Order/2', name: '#2' },
  ];
  const { client, calls } = shopify(({ query }) => {
    if (query === 'download') return { text: lines.map(line => JSON.stringify(line)).join('\n') + '\n' };
    if (query.includes('DorzaCount')) return { body: count('orders', 5001) };
    if (query.includes('DorzaBulkStatus')) return { body: { data: { bulkOperation: { status: 'COMPLETED', url: 'https://storage.example/file' } } } };
    if (query.includes('bulkOperationRunQuery')) return { body: { data: { bulkOperationRunQuery: { bulkOperation: { id: 'gid://shopify/BulkOperation/1' }, userErrors: [] } } } };
    return { body: { ...page('orders', [{ id: 'gid://shopify/Order/1' }]), errors: [{ message: 'no', path: ['orders', 'nodes', 0, 'email'], extensions: { code: 'ACCESS_DENIED' } }] } };
  });
  const orders = await client.fetchAll<any>('orders', {}, { complete: true });
  assert.deepEqual(orders.map(order => [order.id, order.line_items.length]), [[1, 1], [2, 0]]);
  const exported = calls.find(call => call.query.includes('bulkOperationRunQuery'))!.variables.query;
  assert.ok(!/\bemail\b/.test(exported) && exported.includes('defaultEmailAddress'));
});

test('a failed export is an error, never a short list', async () => {
  const { client } = shopify(({ query }) => {
    if (query.includes('DorzaCount')) return { body: count('customers', 5001) };
    if (query.includes('DorzaBulkStatus')) return { body: { data: { bulkOperation: { status: 'FAILED', errorCode: 'TIMEOUT' } } } };
    if (query.includes('bulkOperationRunQuery')) return { body: { data: { bulkOperationRunQuery: { bulkOperation: { id: 'x' }, userErrors: [] } } } };
    return { body: page('customers', [person(1)]) };
  });
  await assert.rejects(client.fetchAll('customers', {}, { complete: true }), /could not export customers \(TIMEOUT\)/);
});

test('orders with more than ten items are completed', async () => {
  const item = (id: number) => ({ id: `gid://shopify/LineItem/${id}` });
  const { client } = shopify(({ query }) => query.includes('DorzaOrderItems')
    ? { body: { data: { order: { lineItems: { pageInfo: { hasNextPage: false }, nodes: [item(2)] } } } } }
    : { body: page('orders', [{ id: 'gid://shopify/Order/1', lineItems: { pageInfo: { hasNextPage: true, endCursor: 'c' }, nodes: [item(1)] } }]) });
  const { orders } = await client.getCustomerOrders(7);
  assert.equal(orders![0].line_items!.length, 2);
});

test('taking fields out leaves a balanced query', () => {
  assert.equal(withoutFields('id lastOrder { id name } tags', ['lastOrder']).replace(/\s+/g, ' '), 'id tags');
  assert.equal(withoutFields('id customer { email { address } } refunds(first: 1) { createdAt } name', ['address', 'refunds']).replace(/\s+/g, ' '), 'id name');
  for (const resource of ['customers', 'orders', 'products', 'checkouts'] as Resource[]) {
    for (const query of [listQuery(resource, ['firstName', 'emailAddress', 'product', 'phone']), bulkQuery(resource, {}, ['customer', 'lineItems'])]) {
      assert.equal(query.split('{').length, query.split('}').length);
      assert.doesNotMatch(query, /\{\s*\}/);
    }
  }
  assert.deepEqual(parseBulk('customers', ''), []);
});

test('writes report what Shopify refused', async () => {
  const answer = (userErrors: unknown[]) => shopify(() => ({ body: { data: { customerCreate: { customer: { id: 'gid://shopify/Customer/7', firstName: 'Asha' }, userErrors } } } }));
  const ok = answer([]);
  assert.equal((await ok.client.createCustomer({ first_name: 'Asha', last_name: '', email: 'a@example.com', accepts_marketing: true })).id, 7);
  assert.deepEqual(ok.calls[0].variables.input, { firstName: 'Asha', email: 'a@example.com', emailMarketingConsent: { marketingState: 'SUBSCRIBED', marketingOptInLevel: 'SINGLE_OPT_IN' } });
  await assert.rejects(answer([{ message: 'Email has already been taken' }]).client.createCustomer({ email: 'a@example.com' }), /already been taken/);
});

test('webhooks: only missing topics are added, and refusals are reported', async () => {
  shopify(({ query, variables }) => query.includes('webhookSubscriptions(')
    ? { body: { data: { webhookSubscriptions: { nodes: [{ topic: 'ORDERS_CREATE' }] } } } }
    : { body: { data: { webhookSubscriptionCreate: { userErrors: variables.topic === 'ORDERS_PAID' ? [{ message: 'nope' }] : [] } } } });
  const result = await registerWebhooks('demo.myshopify.com', 'token');
  assert.deepEqual([result.skipped, result.errors], [['ORDERS_CREATE'], ['ORDERS_PAID: nope']]);
  assert.equal(result.registered.length, REQUIRED_WEBHOOKS.length - 2);
});

test('plans that hide personal details still list customers, orders and one customer', async () => {
  // As Shopify answers a Basic store: an error per hidden field, then a notice that cuts the answer short.
  const basic = (withPath: boolean) => shopify(({ query, variables }) => {
    const root = query.includes('DorzaCustomer(') ? 'customer' : query.includes('orders(') ? 'orders' : 'customers';
    const field = ['firstName', 'lastName', 'emailAddress', 'phoneNumber'].find(name => new RegExp(`\\b${name}\\b`).test(query));
    if (field) {
      return { body: { data: { [root]: null }, errors: [
        { message: 'This app is not approved to access the Customer object.', ...(withPath ? { path: [root, 'nodes', 0, field] } : {}), extensions: { code: 'ACCESS_DENIED' } },
        { message: 'Too many execution errors, max error limit reached. Results truncated' },
      ] } };
    }
    if (root === 'customer') return { body: { data: { customer: person(5) } } };
    return { body: page(root, [{ ...person(variables.after ? 2 : 1), totalPriceSet: { shopMoney: { amount: '5' } } }], variables.after ? null : 'next') };
  });
  for (const withPath of [true, false]) {
    const { client, calls } = basic(withPath);
    const people = await client.fetchAll<any>('customers', {}, { max: 10 });
    assert.deepEqual(people.map(item => [item.id, item.first_name, item.orders_count]), [[1, null, 0], [2, null, 0]]);
    assert.ok(!calls.at(-1)!.query.includes('firstName'));
    assert.equal((await client.fetchAll<any>('orders', {}, { max: 10 }))[0].total_price, '5.00');
    assert.equal((await client.getCustomer(5)).customer!.id, 5);
  }
});

test('an app without bulk export access pages through a long list instead', async () => {
  const { client } = shopify(({ query, variables }) => {
    if (query.includes('DorzaCount')) return { body: count('customers', 5001) };
    if (query.includes('bulkOperationRunQuery')) {
      return { body: { data: { bulkOperationRunQuery: null }, errors: [{ message: 'Access denied for bulkOperationRunQuery field.', path: ['bulkOperationRunQuery'], extensions: { code: 'ACCESS_DENIED' } }] } };
    }
    return { body: variables.after ? page('customers', [person(2)]) : page('customers', [person(1)], 'next') };
  });
  assert.deepEqual((await client.fetchAll<any>('customers', {}, { complete: true })).map(item => item.id), [1, 2]);
});
