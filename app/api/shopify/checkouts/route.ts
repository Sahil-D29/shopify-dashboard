export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import type { ShopifyCheckout, ShopifyCheckoutListResponse } from '@/lib/types/shopify-checkout';
import { cache } from '@/lib/utils/cache';
import { requireStoreAccess } from '@/lib/tenant/api-helpers';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';

const getErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const parseLimit = (value: string | null, fallback: number): number => {
  const parsed = Number(value ?? fallback);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
};

const blank = (value: unknown): boolean => value == null || String(value).trim() === '';

/**
 * Without Shopify's protected customer data access, abandoned checkouts come back with
 * the customer's name, email, phone and addresses removed (only the customer id is left).
 * Fill those in from this store's own Contacts, matched on shopifyCustomerId.
 */
async function fillContactDetails(storeId: string, checkouts: ShopifyCheckout[]): Promise<void> {
  try {
    const ids = new Set<string>();
    for (const checkout of checkouts as any[]) {
      const id = checkout?.customer?.id;
      if (id != null) {
        ids.add(String(id));
        ids.add(`gid://shopify/Customer/${id}`);
      }
    }
    if (ids.size === 0) return;

    const contacts = await prisma.contact.findMany({
      where: { storeId, shopifyCustomerId: { in: Array.from(ids) } },
      select: { shopifyCustomerId: true, name: true, firstName: true, lastName: true, email: true, phone: true },
    });
    const byId = new Map<string, (typeof contacts)[number]>();
    for (const contact of contacts) {
      if (!contact.shopifyCustomerId) continue;
      byId.set(contact.shopifyCustomerId.replace('gid://shopify/Customer/', ''), contact);
    }

    for (const checkout of checkouts as any[]) {
      const customer = checkout?.customer;
      const contact = customer?.id != null ? byId.get(String(customer.id)) : undefined;
      if (!contact) continue;

      if (blank(customer.first_name) && blank(customer.last_name)) {
        const [first, ...rest] = (contact.name ?? '').trim().split(/\s+/);
        customer.first_name = contact.firstName || first || null;
        customer.last_name = contact.lastName || (contact.firstName ? null : rest.join(' ') || null);
      }
      if (blank(checkout.email) && contact.email) checkout.email = contact.email;
      if (blank(checkout.phone) && contact.phone) checkout.phone = contact.phone;
    }
  } catch (error) {
    console.warn('[checkouts] contact lookup failed, showing Shopify data only:', getErrorMessage(error));
  }
}

interface CheckoutsCacheEntry {
  checkouts: ShopifyCheckout[];
  lastSynced: number;
}

// Explicitly handle unsupported methods
export async function POST() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ error: 'Method not allowed' }, { status: 405 });
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const forceRefresh = searchParams.get('refresh') === 'true';
    const limit = parseLimit(searchParams.get('limit'), 10);

    const storeId = await requireStoreAccess(request);
    const cacheKey = `shop:${storeId}:checkouts:${limit}`;

    if (!forceRefresh) {
      const cached = cache.get<CheckoutsCacheEntry>(cacheKey);
      if (cached) {
        return NextResponse.json({ checkouts: cached.checkouts, lastSynced: cached.lastSynced, cached: true });
      }
    } else {
      cache.delete(cacheKey);
    }

    const client = await getShopifyClientAsync(request);

    // Fetch abandoned checkouts (open status)
    const checkoutsResponse = await client.getAbandonedCheckouts({ 
      status: 'open',
      limit: Math.min(limit, 250) // Shopify max is 250
    });
    
    // Shopify returns { checkouts: [...] }
    const allCheckouts = checkoutsResponse.checkouts || [];

    // Sort by created_at descending (most recent first) and limit
    const sortedCheckouts = allCheckouts
      .sort((a, b) => {
        const dateA = a.created_at ? new Date(a.created_at).getTime() : 0;
        const dateB = b.created_at ? new Date(b.created_at).getTime() : 0;
        return dateB - dateA;
      })
      .slice(0, limit);

    await fillContactDetails(storeId, sortedCheckouts as ShopifyCheckout[]);

    const lastSynced = Date.now();

    cache.set<CheckoutsCacheEntry>(cacheKey, { checkouts: sortedCheckouts as ShopifyCheckout[], lastSynced });

    const response: ShopifyCheckoutListResponse = {
      checkouts: sortedCheckouts as ShopifyCheckout[],
      lastSynced,
    };

    return NextResponse.json({ ...response, cached: false });
  } catch (error) {
    console.error('Error in GET /api/shopify/checkouts:', getErrorMessage(error));

    const errorMessage = getErrorMessage(error);
    const statusCode = error instanceof Error && 'status' in error 
      ? (error as { status?: number }).status || 500
      : 500;

    return NextResponse.json(
      {
        error: 'Failed to fetch checkouts',
        message: errorMessage,
        checkouts: [],
        lastSynced: Date.now(),
      },
      { status: statusCode },
    );
  }
}

