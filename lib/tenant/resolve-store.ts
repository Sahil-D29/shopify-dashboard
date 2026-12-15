import { NextRequest } from 'next/server';
import { getStoreIdFromRequest } from './tenant-utils';
import { validateTenantAccess } from './tenant-middleware';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getDecryptedToken } from '@/lib/shopify-token';
import { getClientCredentialsToken } from '@/lib/shopify/cc-token-provider';
import { getStoreAccessToken } from '@/lib/shopify/expiring-token';

const API_VERSION = process.env.SHOPIFY_API_VERSION || '2026-07';

export interface ResolvedStore {
  shop: string;
  token: string;
  apiVersion: string;
  storeId: string;
}

/**
 * Resolve the current tenant's Shopify store from the request context.
 *
 * Priority:
 * 1. Store ID from cookie/header/query → look up in Prisma → use stored OAuth token
 * 2. Fallback to SHOPIFY_STORE_DOMAIN env var + Client Credentials token (own store)
 *
 * Returns null if no store could be resolved.
 */
export async function resolveStore(request: NextRequest): Promise<ResolvedStore | null> {
  // 1. Try tenant context (merchant's store from cookie/header)
  const storeId = getStoreIdFromRequest(request);

  if (storeId) {
    try {
      const session = await auth();
      if (!session?.user?.id || !(await validateTenantAccess(session.user.id, storeId))) {
        console.warn('[resolveStore] Store access denied for selected store');
        return null;
      }

      const store = await prisma.store.findUnique({
        where: { id: storeId },
        select: { id: true, shopifyDomain: true, accessToken: true, isActive: true, accessTokenExpiresAt: true, refreshToken: true },
      });

      if (store && store.isActive && store.shopifyDomain && store.accessToken) {
        const token = await getStoreAccessToken(store);
        if (token) {
          return {
            shop: store.shopifyDomain,
            token,
            apiVersion: API_VERSION,
            storeId: store.id,
          };
        }
      }
    } catch (err) {
      console.error('[resolveStore] DB lookup failed for storeId:', storeId, err);
    }

    // A specific tenant store is selected but it isn't connected to Shopify.
    // Do NOT fall back to the env/own store — that would leak another store's
    // data into this store's views. Signal "not connected" instead.
    return null;
  }

  // 2. No tenant context at all — own store via env + Client Credentials.
  const envShop = process.env.SHOPIFY_STORE_DOMAIN;
  if (envShop) {
    try {
      const token = await getClientCredentialsToken(envShop);
      return {
        shop: envShop,
        token,
        apiVersion: API_VERSION,
        storeId: 'env-default',
      };
    } catch (err) {
      console.error('[resolveStore] Client Credentials fallback failed:', err);
    }
  }

  return null;
}
