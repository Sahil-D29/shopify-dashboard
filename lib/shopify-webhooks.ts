import { getBaseUrl } from '@/lib/utils/getBaseUrl';
import { ShopifyClient } from '@/lib/shopify/client';

/**
 * Webhook topics the app needs (WebhookSubscriptionTopic values). The privacy topics
 * (customers/data_request, customers/redact, shop/redact) are not here: Shopify only takes those
 * from `shopify.app.toml`.
 */
export const REQUIRED_WEBHOOKS = [
  // Orders lifecycle
  'ORDERS_CREATE',
  'ORDERS_PAID',
  'ORDERS_FULFILLED',
  'ORDERS_PARTIALLY_FULFILLED',
  'ORDERS_CANCELLED',
  'ORDERS_UPDATED',
  'ORDERS_EDITED',
  // Draft orders (B2B / manual)
  'DRAFT_ORDERS_CREATE',
  // Fulfillment / shipping (tracking updates)
  'FULFILLMENTS_CREATE',
  'FULFILLMENTS_UPDATE',
  // Refunds
  'REFUNDS_CREATE',
  // Checkout / abandoned cart
  'CHECKOUTS_CREATE',
  'CHECKOUTS_UPDATE',
  // Customers
  'CUSTOMERS_CREATE',
  'CUSTOMERS_UPDATE',
  'CUSTOMERS_ENABLE',
  // App lifecycle
  'APP_UNINSTALLED',
  'APP_SUBSCRIPTIONS_UPDATE',
] as const;

const CREATE_WEBHOOK = `mutation DorzaWebhookCreate($topic: WebhookSubscriptionTopic!, $webhookSubscription: WebhookSubscriptionInput!) {
  webhookSubscriptionCreate(topic: $topic, webhookSubscription: $webhookSubscription) { userErrors { field message } }
}`;

/**
 * Register all required webhooks for a Shopify store after OAuth.
 * Skips topics that are already registered.
 */
export async function registerWebhooks(
  shop: string,
  accessToken: string,
): Promise<{ registered: string[]; skipped: string[]; errors: string[] }> {
  const uri = `${getBaseUrl()}/api/webhooks/shopify`;
  const client = new ShopifyClient({ shop, accessToken });
  const registered: string[] = [];
  const skipped: string[] = [];
  const errors: string[] = [];

  let existing = new Set<string>();
  try {
    const data = await client.graphql('query DorzaWebhooks { webhookSubscriptions(first: 250) { nodes { topic } } }');
    existing = new Set(data.webhookSubscriptions.nodes.map((item: { topic: string }) => item.topic));
  } catch (error) {
    console.warn('[Webhooks] Failed to list existing webhooks:', error instanceof Error ? error.message : error);
  }

  for (const topic of REQUIRED_WEBHOOKS) {
    if (existing.has(topic)) {
      skipped.push(topic);
      continue;
    }
    try {
      const data = await client.graphql(CREATE_WEBHOOK, { topic, webhookSubscription: { uri, format: 'JSON' } });
      const problem = data.webhookSubscriptionCreate.userErrors[0]?.message;
      if (problem) throw new Error(problem);
      registered.push(topic);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown';
      console.error(`[Webhooks] Failed to register ${topic}:`, message);
      errors.push(`${topic}: ${message}`);
    }
  }

  console.log(
    `[Webhooks] shop=${shop} registered=${registered.length} skipped=${skipped.length} errors=${errors.length}`,
  );

  return { registered, skipped, errors };
}
