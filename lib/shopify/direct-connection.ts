import { isShopifyBilledStore } from '@/lib/shopify-billing';

const SHOP_DOMAIN = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;

/** Clean the shop address and token an admin pasted for a direct client. */
export function parseDirectConnection(body: unknown): { shop: string; token: string } | { error: string } {
  const input = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const shop = (typeof input.shopUrl === 'string' ? input.shopUrl : '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '');
  const token = (typeof input.accessToken === 'string' ? input.accessToken : '').trim().replace(/^(token|bearer)\s+/i, '');
  if (!SHOP_DOMAIN.test(shop)) return { error: 'Enter the store address, for example your-store.myshopify.com' };
  if (!token || /\s/.test(token)) return { error: 'Enter the Admin API access token' };
  return { shop, token };
}

/** Why a token can't be saved on this store, or null when it can. */
export function directConnectionBlock(
  store: {
    shopifyDomain: string;
    isActive: boolean;
    accessToken?: string | null;
    installSource?: string | null;
    refreshToken?: string | null;
    scope?: string | null;
  },
  shop: string,
): string | null {
  // Shopify must bill App Store installs, and a pasted token would replace the app's own.
  if (store.isActive && isShopifyBilledStore(store)) {
    return 'This store installed DorZa from Shopify. The merchant reconnects it by opening DorZa in their Shopify admin.';
  }
  const current = store.shopifyDomain;
  if (SHOP_DOMAIN.test(current) && !current.startsWith('default-') && current !== shop) {
    return `This store is ${current}. Create a separate store for ${shop} so their data stays apart.`;
  }
  return null;
}
