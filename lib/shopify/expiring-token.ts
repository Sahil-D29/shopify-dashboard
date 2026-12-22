/**
 * Expiring offline access tokens for Shopify (public apps must use them from 2027-01-01;
 * non-expiring tokens get HTTP 403 from 2027-04-01).
 *
 * - Install / re-auth asks for `expiring=1` and stores the access + refresh token pair.
 * - `getStoreAccessToken()` returns a usable token, refreshing it first when it is close to expiry.
 * - `refreshExpiringTokens()` runs from the 5-minute cron so tokens stay fresh even for
 *   code paths that read `store.accessToken` directly.
 * - `migrateNonExpiringToken()` exchanges an old non-expiring token for an expiring pair
 *   (one-time; Shopify invalidates the old token for Admin API calls).
 *
 * @see https://shopify.dev/docs/apps/build/authentication-authorization/migrate-to-expiring-offline-access-tokens
 */
import { prisma } from '@/lib/prisma';
import { encryptToken, getDecryptedToken } from '@/lib/shopify-token';
import { decrypt, isEncrypted } from '@/lib/encryption';

const CLIENT_ID = () => process.env.SHOPIFY_API_KEY || process.env.SHOPIFY_CLIENT_ID || '';
const CLIENT_SECRET = () => process.env.SHOPIFY_API_SECRET || process.env.SHOPIFY_CLIENT_SECRET || '';

/** Refresh when less than this much life is left. */
const REFRESH_MARGIN_MS = 10 * 60 * 1000;
/** Background refresh picks up tokens expiring within this window (cron runs every 5 min). */
const BACKGROUND_WINDOW_MS = 30 * 60 * 1000;

export const PLACEHOLDER_TOKENS = ['', 'none', 'pending', 'placeholder_token'];

export interface ShopifyTokenResponse {
  access_token: string;
  scope?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
}

type TokenStore = {
  id: string;
  shopifyDomain: string;
  accessToken: string;
  accessTokenExpiresAt?: Date | null;
  refreshToken?: string | null;
  refreshTokenExpiresAt?: Date | null;
};

function plain(value: string): string {
  return isEncrypted(value) ? decrypt(value) : value;
}

function shopHost(domain: string): string {
  return domain.replace(/^https?:\/\//, '').replace(/\/$/, '');
}

/** DB fields for a token response. Non-expiring responses clear the refresh fields. */
export function tokenFields(response: ShopifyTokenResponse, now = Date.now()) {
  const expiring = Boolean(response.refresh_token && response.expires_in);
  return {
    accessToken: encryptToken(response.access_token),
    accessTokenExpiresAt: expiring ? new Date(now + response.expires_in! * 1000) : null,
    refreshToken: expiring ? encryptToken(response.refresh_token!) : null,
    refreshTokenExpiresAt: expiring && response.refresh_token_expires_in
      ? new Date(now + response.refresh_token_expires_in * 1000)
      : null,
  };
}

export async function postTokenEndpoint(shop: string, params: Record<string, string>): Promise<ShopifyTokenResponse> {
  const response = await fetch(`https://${shopHost(shop)}/admin/oauth/access_token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams(params).toString(),
  });
  const text = await response.text();
  let body: any = {};
  try { body = JSON.parse(text); } catch { /* non-JSON error page */ }
  if (!response.ok || !body?.access_token) {
    const reason = body?.error_description || body?.error || text.slice(0, 200) || response.statusText;
    const error = new Error(`Shopify token request failed (${response.status}): ${reason}`) as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = body?.error;
    throw error;
  }
  return body as ShopifyTokenResponse;
}

/** Authorization-code exchange that asks for an expiring offline token. */
export async function exchangeAuthorizationCode(shop: string, code: string): Promise<ShopifyTokenResponse> {
  return postTokenEndpoint(shop, {
    client_id: CLIENT_ID(),
    client_secret: CLIENT_SECRET(),
    code,
    expiring: '1',
  });
}

// One refresh per store at a time within this process.
const inFlight = new Map<string, Promise<string>>();

/**
 * Refresh one store's token pair. Refresh tokens rotate, so the DB write is conditional on
 * the refresh token we used still being current; if another process won the race we use its result.
 */
export async function refreshStoreToken(storeId: string, options: { force?: boolean } = {}): Promise<string> {
  const existing = inFlight.get(storeId);
  if (existing) return existing;
  const task = (async () => {
    const store = await prisma.store.findUnique({
      where: { id: storeId },
      select: { id: true, shopifyDomain: true, accessToken: true, accessTokenExpiresAt: true, refreshToken: true, refreshTokenExpiresAt: true },
    });
    if (!store) throw new Error('Store not found');
    if (!store.refreshToken) return getDecryptedToken(store);
    // Another process may have just refreshed it.
    if (!options.force && store.accessTokenExpiresAt && store.accessTokenExpiresAt.getTime() - Date.now() > REFRESH_MARGIN_MS) {
      return getDecryptedToken(store);
    }
    const response = await postTokenEndpoint(store.shopifyDomain, {
      client_id: CLIENT_ID(),
      client_secret: CLIENT_SECRET(),
      grant_type: 'refresh_token',
      refresh_token: plain(store.refreshToken),
    });
    const fields = tokenFields(response);
    const updated = await prisma.store.updateMany({
      where: { id: store.id, refreshToken: store.refreshToken },
      data: fields,
    });
    if (!updated.count) {
      const latest = await prisma.store.findUnique({ where: { id: store.id }, select: { accessToken: true } });
      if (latest) return getDecryptedToken(latest);
    }
    return response.access_token;
  })().finally(() => inFlight.delete(storeId));
  inFlight.set(storeId, task);
  return task;
}

/**
 * A usable Admin API token for this store. Refreshes first when an expiring token is close to
 * expiry. Legacy non-expiring tokens are returned as they are.
 */
export async function getStoreAccessToken(store: TokenStore): Promise<string> {
  let expiresAt = store.accessTokenExpiresAt;
  let hasRefresh = Boolean(store.refreshToken);
  if (expiresAt === undefined && store.id) {
    const row = await prisma.store.findUnique({
      where: { id: store.id },
      select: { accessToken: true, accessTokenExpiresAt: true, refreshToken: true },
    });
    if (row) {
      store = { ...store, accessToken: row.accessToken };
      expiresAt = row.accessTokenExpiresAt;
      hasRefresh = Boolean(row.refreshToken);
    }
  }
  if (expiresAt && hasRefresh && expiresAt.getTime() - Date.now() < REFRESH_MARGIN_MS) {
    try {
      return await refreshStoreToken(store.id);
    } catch (error) {
      console.error('[shopify-token] refresh failed', { storeId: store.id, error: error instanceof Error ? error.message : error });
      // Still-valid token is better than nothing; an expired one will fail visibly.
    }
  }
  return getDecryptedToken(store);
}

/** Convenience: load the store by id and return a fresh token (or null when not connected). */
export async function getStoreAccessTokenById(storeId: string): Promise<{ shop: string; token: string } | null> {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { id: true, shopifyDomain: true, accessToken: true, accessTokenExpiresAt: true, refreshToken: true },
  });
  if (!store?.shopifyDomain || !store.accessToken || PLACEHOLDER_TOKENS.includes(store.accessToken)) return null;
  const token = await getStoreAccessToken(store);
  return token ? { shop: store.shopifyDomain, token } : null;
}

/** Cron: refresh every expiring token that runs out within the next 30 minutes. */
export async function refreshExpiringTokens(): Promise<{ refreshed: number; failed: number }> {
  const due = await prisma.store.findMany({
    where: {
      refreshToken: { not: null },
      accessTokenExpiresAt: { lt: new Date(Date.now() + BACKGROUND_WINDOW_MS) },
      OR: [{ refreshTokenExpiresAt: null }, { refreshTokenExpiresAt: { gt: new Date() } }],
    },
    select: { id: true, shopifyDomain: true },
    take: 200,
  });
  let refreshed = 0;
  let failed = 0;
  for (const store of due) {
    try {
      await refreshStoreToken(store.id, { force: true });
      refreshed++;
    } catch (error) {
      failed++;
      console.error('[shopify-token] background refresh failed', { shop: store.shopifyDomain, error: error instanceof Error ? error.message : error });
    }
  }
  return { refreshed, failed };
}

/**
 * One-time: exchange a store's non-expiring offline token for an expiring pair.
 * Shopify invalidates the old token for Admin API calls once this succeeds. A retry with the
 * same old token within 7 days returns the same pair, so a lost response is recoverable.
 */
export async function migrateNonExpiringToken(storeId: string): Promise<{ migrated: boolean; reason?: string }> {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { id: true, shopifyDomain: true, accessToken: true, refreshToken: true, isActive: true },
  });
  if (!store) return { migrated: false, reason: 'not_found' };
  if (store.refreshToken) return { migrated: false, reason: 'already_expiring' };
  if (!store.accessToken || PLACEHOLDER_TOKENS.includes(store.accessToken)) return { migrated: false, reason: 'no_token' };
  const oldToken = getDecryptedToken(store);
  const response = await postTokenEndpoint(store.shopifyDomain, {
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    client_id: CLIENT_ID(),
    client_secret: CLIENT_SECRET(),
    subject_token: oldToken,
    subject_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
    requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
    expiring: '1',
  });
  if (!response.refresh_token) return { migrated: false, reason: 'no_refresh_token_returned' };
  await prisma.store.update({ where: { id: store.id }, data: tokenFields(response) });
  return { migrated: true };
}

/** Migrate every store that still holds a non-expiring token. */
export async function migrateAllNonExpiringTokens(options: { activeOnly?: boolean } = {}) {
  const stores = await prisma.store.findMany({
    where: { refreshToken: null, accessToken: { notIn: PLACEHOLDER_TOKENS }, ...(options.activeOnly ? { isActive: true } : {}) },
    select: { id: true, shopifyDomain: true },
  });
  const results: Array<{ shop: string; migrated: boolean; reason?: string; error?: string }> = [];
  for (const store of stores) {
    try {
      results.push({ shop: store.shopifyDomain, ...(await migrateNonExpiringToken(store.id)) });
    } catch (error) {
      results.push({ shop: store.shopifyDomain, migrated: false, error: error instanceof Error ? error.message : String(error) });
    }
  }
  return results;
}
