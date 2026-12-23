export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { auth } from '@/lib/auth';
import { getBaseUrl } from '@/lib/utils/getBaseUrl';
import { prisma } from '@/lib/prisma';
import { isShopifyBilledStore, SHOPIFY_BILLING_STORE_SELECT } from '@/lib/shopify-billing';
import { validateTenantAccess } from '@/lib/tenant/tenant-middleware';

const SHOPIFY_API_KEY = process.env.SHOPIFY_CLIENT_ID || process.env.SHOPIFY_API_KEY || '';
const SHOPIFY_SCOPES = [
  'read_products',
  'write_products',
  'read_orders',
  'write_orders',
  'read_customers',
  'write_customers',
  'read_checkouts',
  'read_analytics',
  'read_inventory',
  'read_discounts',
  'read_channels',
  'read_markets',
].join(',');

/**
 * GET /api/auth/shopify
 * Reconnect a store the signed-in user already has: returns the Shopify authorization URL.
 * New stores are connected by installing the app from Shopify (/api/auth/install).
 */
export async function GET(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized — please sign in first' }, { status: 401 });
    }

    // Validate API key is configured
    if (!SHOPIFY_API_KEY) {
      console.error('[Shopify OAuth] SHOPIFY_API_KEY is not set');
      return NextResponse.json({ error: 'Shopify app not configured — set SHOPIFY_API_KEY' }, { status: 500 });
    }

    const { searchParams } = request.nextUrl;
    const shop = searchParams.get('shop');
    const returnTo = searchParams.get('return_to'); // 'onboarding' or undefined

    if (!shop) {
      return NextResponse.json({ error: 'Shop parameter is required' }, { status: 400 });
    }

    // Normalize: "mystore" → "mystore.myshopify.com"
    let normalizedShop = shop.trim().toLowerCase();
    if (!normalizedShop.includes('.')) {
      normalizedShop = `${normalizedShop}.myshopify.com`;
    }

    if (!normalizedShop.match(/^[a-zA-Z0-9][a-zA-Z0-9-]*\.myshopify\.com$/)) {
      return NextResponse.json({ error: 'Invalid shop domain format. Example: yourstore.myshopify.com' }, { status: 400 });
    }

    const store = await prisma.store.findUnique({
      where: { shopifyDomain: normalizedShop },
      select: { id: true, ...SHOPIFY_BILLING_STORE_SELECT },
    });
    if (!store || !(await validateTenantAccess(session.user.id, store.id))) {
      return NextResponse.json(
        { error: "You don't have access to this store in DorZa. To connect a new store, open DorZa from its Shopify admin." },
        { status: 403 },
      );
    }
    if (!isShopifyBilledStore(store)) {
      return NextResponse.json(
        { error: 'The DorZa team connected this store for you. Contact support to change the connection.' },
        { status: 409 },
      );
    }

    // Generate nonce for state
    const nonce = crypto.randomBytes(16).toString('hex');
    const state = Buffer.from(
      JSON.stringify({ nonce, userId: session.user.id }),
    ).toString('base64');

    const baseUrl = getBaseUrl();
    const redirectUri = `${baseUrl}/api/auth/shopify/callback`;

    console.log('[Shopify OAuth] Generating install URL:', {
      shop: normalizedShop,
      baseUrl,
      redirectUri,
      returnTo,
    });

    const installUrl = new URL(`https://${normalizedShop}/admin/oauth/authorize`);
    installUrl.searchParams.set('client_id', SHOPIFY_API_KEY);
    installUrl.searchParams.set('scope', SHOPIFY_SCOPES);
    installUrl.searchParams.set('redirect_uri', redirectUri);
    installUrl.searchParams.set('state', state);

    const response = NextResponse.json({
      installUrl: installUrl.toString(),
      shop: normalizedShop,
    });

    // Determine cookie security — use secure only when base URL is https
    const useSecureCookie = baseUrl.startsWith('https');

    // Store state in httpOnly cookie for verification in callback
    response.cookies.set('shopify_oauth_state', state, {
      httpOnly: true,
      secure: useSecureCookie,
      sameSite: 'lax',
      maxAge: 600, // 10 minutes
    });

    // Remember where to redirect after OAuth
    if (returnTo) {
      response.cookies.set('shopify_oauth_return_to', returnTo, {
        httpOnly: true,
        secure: useSecureCookie,
        sameSite: 'lax',
        maxAge: 600,
      });
    }

    return response;
  } catch (error) {
    console.error('[Shopify OAuth] Error generating install URL:', error);
    return NextResponse.json({ error: 'Failed to generate OAuth URL' }, { status: 500 });
  }
}
