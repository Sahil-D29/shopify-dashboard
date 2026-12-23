import { callShopifyGraphQL } from '@/lib/shopify-api';

const SHOPIFY_BILLING_TEST = process.env.SHOPIFY_BILLING_TEST === 'true';

// ─── Detection ──────────────────────────────────────────────────

/**
 * Determine if a store must be billed through Shopify (Managed Pricing, USD).
 *
 * Only stores installed from the Shopify App Store (OAuth install of our public app,
 * `installSource === 'shopify_app'`) are billed by Shopify. Everyone else — stores
 * connected with a pasted custom-app token, WhatsApp-only / website clients — pays
 * in INR through Razorpay.
 *
 * Stores created before `installSource` existed (null) fall back to
 * `looksLikeAppStoreInstall`.
 */
export function isShopifyBilledStore(store: {
  shopifyDomain?: string | null;
  accessToken?: string | null;
  installSource?: string | null;
  refreshToken?: string | null;
  scope?: string | null;
}): boolean {
  if (store.installSource) return store.installSource === 'shopify_app';
  return looksLikeAppStoreInstall(store);
}

/**
 * Heuristic for stores connected before `installSource` was recorded: a real myshopify.com
 * store that either has an expiring-token refresh token (only our OAuth install gets one) or
 * was granted our public app's scopes. Shopify stores granted scopes in compressed form, so
 * an OAuth install of our app reads "write_products,write_orders,write_customers,…", while
 * pasted custom-app tokens carry the merchant's own list (usually starting with read_…).
 */
export function looksLikeAppStoreInstall(store: {
  shopifyDomain?: string | null;
  accessToken?: string | null;
  refreshToken?: string | null;
  scope?: string | null;
}): boolean {
  const domain = store.shopifyDomain || '';
  if (!domain.endsWith('.myshopify.com') || domain.startsWith('default-') || !store.accessToken) return false;
  if (store.refreshToken) return true;
  const granted = (store.scope || '').split(',').map(s => s.trim());
  return granted[0] === 'write_products' && granted.includes('write_orders') && granted.includes('write_customers');
}

export type BillingMode = 'shopify' | 'razorpay' | 'none';

/** Stores our own team connected or approved from Super Admin. */
const DIRECT_INSTALL_SOURCES = ['custom_token', 'manual', 'direct'];

/**
 * How a store pays for DorZa.
 *
 * - `shopify`: installed from the Shopify App Store. Shopify requires every charge to go through it.
 * - `razorpay`: a direct client set up by our team, or a store that already pays through Razorpay.
 * - `none`: no way to pay yet. The merchant has to install DorZa from Shopify first.
 */
export function billingModeForStore(
  store:
    | {
        shopifyDomain?: string | null;
        accessToken?: string | null;
        installSource?: string | null;
        refreshToken?: string | null;
        scope?: string | null;
      }
    | null
    | undefined,
  hasRazorpaySubscription = false,
): BillingMode {
  if (!store) return 'none';
  if (isShopifyBilledStore(store)) return 'shopify';
  if (hasRazorpaySubscription) return 'razorpay';
  if (store.installSource) return DIRECT_INSTALL_SOURCES.includes(store.installSource) ? 'razorpay' : 'none';
  // Connected before installSource existed, and not an App Store install: a pasted-token client.
  const domain = store.shopifyDomain || '';
  const isRealShop = domain.endsWith('.myshopify.com') && !domain.startsWith('default-');
  return isRealShop && store.accessToken ? 'razorpay' : 'none';
}

/** Prisma `select` with every field isShopifyBilledStore needs. */
export const SHOPIFY_BILLING_STORE_SELECT = {
  shopifyDomain: true,
  accessToken: true,
  installSource: true,
  refreshToken: true,
  scope: true,
} as const;

// ─── Managed Pricing (Shopify App Pricing) ─────────────────────

/**
 * Build the Shopify-hosted plan-selection URL for a Managed Pricing app.
 *
 * The app is enrolled in Shopify App Pricing (Managed Pricing), which is
 * mutually exclusive with the Billing API. Merchants pick a plan and approve
 * the charge on Shopify's hosted page, then Shopify redirects back to the
 * per-plan configured redirect URL with `?plan_handle=<handle>&shop=<domain>`.
 *
 * URL format:
 *   https://admin.shopify.com/store/{store_handle}/charges/{app_handle}/pricing_plans
 *
 * @param shopifyDomain e.g. "tsg-api.myshopify.com"
 * @returns the absolute pricing-plans URL
 */
export function buildManagedPricingUrl(shopifyDomain: string): string {
  const storeHandle = shopifyDomain.replace(/\.myshopify\.com$/, '');
  const appHandle = process.env.SHOPIFY_APP_HANDLE || '';
  return `https://admin.shopify.com/store/${storeHandle}/charges/${appHandle}/pricing_plans`;
}

// ─── GraphQL Mutations / Queries ────────────────────────────────

const APP_SUBSCRIPTION_CREATE = `
  mutation appSubscriptionCreate(
    $name: String!
    $lineItems: [AppSubscriptionLineItemInput!]!
    $returnUrl: URL!
    $test: Boolean
  ) {
    appSubscriptionCreate(
      name: $name
      lineItems: $lineItems
      returnUrl: $returnUrl
      test: $test
    ) {
      appSubscription {
        id
        status
      }
      confirmationUrl
      userErrors {
        field
        message
      }
    }
  }
`;

const APP_SUBSCRIPTION_CANCEL = `
  mutation appSubscriptionCancel($id: ID!) {
    appSubscriptionCancel(id: $id) {
      appSubscription {
        id
        status
      }
      userErrors {
        field
        message
      }
    }
  }
`;

const ACTIVE_SUBSCRIPTIONS_QUERY = `
  query {
    currentAppInstallation {
      activeSubscriptions {
        id
        name
        status
        currentPeriodEnd
        lineItems {
          plan {
            pricingDetails {
              ... on AppRecurringPricing {
                price { amount currencyCode }
                interval
              }
            }
          }
        }
      }
    }
  }
`;

const SUBSCRIPTION_STATUS_QUERY = `
  query subscriptionStatus($id: ID!) {
    node(id: $id) {
      ... on AppSubscription {
        id
        name
        status
        createdAt
        currentPeriodEnd
      }
    }
  }
`;

// ─── Functions ──────────────────────────────────────────────────

/**
 * @deprecated The app is enrolled in Shopify Managed Pricing, which forbids the
 * Billing API ("Managed Pricing Apps cannot use the Billing API"). Use
 * {@link buildManagedPricingUrl} to redirect merchants to Shopify's hosted
 * pricing page instead. Kept for reference / potential future Billing-API mode.
 *
 * Create a Shopify app subscription (recurring charge).
 * Returns the confirmation URL that the merchant must visit to approve.
 */
export async function createShopifySubscription(params: {
  shop: string;
  accessToken: string;
  planName: string;
  priceUSD: number;
  returnUrl: string;
  test?: boolean;
}): Promise<{ confirmationUrl: string; subscriptionId: string }> {
  const { shop, accessToken, planName, priceUSD, returnUrl, test } = params;
  const isTest = test ?? SHOPIFY_BILLING_TEST;

  const variables = {
    name: planName,
    returnUrl,
    test: isTest,
    lineItems: [
      {
        plan: {
          appRecurringPricingDetails: {
            price: {
              amount: priceUSD,
              currencyCode: 'USD',
            },
            interval: 'EVERY_30_DAYS',
          },
        },
      },
    ],
  };

  const data = await callShopifyGraphQL(shop, APP_SUBSCRIPTION_CREATE, variables, accessToken);
  const result = data.appSubscriptionCreate;

  if (result.userErrors?.length > 0) {
    const errors = result.userErrors.map((e: any) => e.message).join(', ');
    throw new Error(`Shopify billing error: ${errors}`);
  }

  if (!result.confirmationUrl) {
    throw new Error('Shopify did not return a confirmation URL');
  }

  return {
    confirmationUrl: result.confirmationUrl,
    subscriptionId: result.appSubscription.id,
  };
}

/**
 * Check the status of a Shopify app subscription by its GID.
 */
export async function getShopifySubscriptionStatus(
  shop: string,
  accessToken: string,
  subscriptionId: string,
): Promise<{
  id: string;
  name: string;
  status: string;
  currentPeriodEnd?: string;
}> {
  const data = await callShopifyGraphQL(shop, SUBSCRIPTION_STATUS_QUERY, {
    id: subscriptionId,
  }, accessToken);

  if (!data.node) {
    throw new Error(`Subscription ${subscriptionId} not found`);
  }

  return data.node;
}

/**
 * Cancel a Shopify app subscription.
 */
export async function cancelShopifySubscription(
  shop: string,
  accessToken: string,
  subscriptionId: string,
): Promise<void> {
  const data = await callShopifyGraphQL(shop, APP_SUBSCRIPTION_CANCEL, {
    id: subscriptionId,
  }, accessToken);

  const result = data.appSubscriptionCancel;
  if (result.userErrors?.length > 0) {
    const errors = result.userErrors.map((e: any) => e.message).join(', ');
    throw new Error(`Shopify cancellation error: ${errors}`);
  }
}

/**
 * Get the currently active Shopify subscription for this app installation.
 */
export async function getActiveShopifySubscription(
  shop: string,
  accessToken: string,
): Promise<any | null> {
  const data = await callShopifyGraphQL(shop, ACTIVE_SUBSCRIPTIONS_QUERY, undefined, accessToken);

  const subs = data.currentAppInstallation?.activeSubscriptions || [];
  return subs.length > 0 ? subs[0] : null;
}

/**
 * Map Shopify subscription status to our internal SubscriptionStatus enum.
 */
export function mapShopifyStatus(
  shopifyStatus: string,
): 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'UNPAID' {
  switch (shopifyStatus.toUpperCase()) {
    case 'ACTIVE':
      return 'ACTIVE';
    case 'FROZEN':
      return 'PAST_DUE';
    case 'CANCELLED':
    case 'DECLINED':
    case 'EXPIRED':
      return 'CANCELLED';
    case 'PENDING':
      return 'UNPAID';
    default:
      return 'CANCELLED';
  }
}
