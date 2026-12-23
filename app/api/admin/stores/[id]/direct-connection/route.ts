export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { logAdminAction, requireAdmin } from '@/lib/auth/admin-auth';
import { getStoreBillingMode } from '@/lib/billing-mode';
import { prisma } from '@/lib/prisma';
import { SHOPIFY_BILLING_STORE_SELECT } from '@/lib/shopify-billing';
import { encryptToken } from '@/lib/shopify-token';
import { registerWebhooks } from '@/lib/shopify-webhooks';
import { SHOPIFY_API_VERSION } from '@/lib/shopify/api-version';
import { directConnectionBlock, parseDirectConnection } from '@/lib/shopify/direct-connection';
import { PLACEHOLDER_TOKENS } from '@/lib/shopify/expiring-token';

type Context = { params: Promise<{ id: string }> };

const STORE_SELECT = { id: true, isActive: true, ...SHOPIFY_BILLING_STORE_SELECT } as const;

const ipOf = (request: NextRequest) => request.headers.get('x-forwarded-for')?.split(',')[0].trim() || 'unknown';

function failure(error: unknown, message: string) {
  if (error instanceof Error && error.message === 'Admin authentication required') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  console.error('[admin/direct-connection]', error instanceof Error ? error.message : error);
  return NextResponse.json({ error: message }, { status: 500 });
}

async function describe(storeId: string) {
  const store = await prisma.store.findUnique({ where: { id: storeId }, select: STORE_SELECT });
  if (!store) return null;
  const { mode } = await getStoreBillingMode(storeId);
  return {
    success: true,
    shopDomain: store.shopifyDomain,
    connected: store.isActive && !PLACEHOLDER_TOKENS.includes(store.accessToken) && store.shopifyDomain.endsWith('.myshopify.com'),
    installSource: store.installSource,
    billingMode: mode,
  };
}

/** How this store is connected and billed. The token itself is never returned. */
export async function GET(request: NextRequest, { params }: Context) {
  try {
    await requireAdmin(request);
    const info = await describe((await params).id);
    return info ? NextResponse.json(info) : NextResponse.json({ error: 'Store not found' }, { status: 404 });
  } catch (error) {
    return failure(error, 'Could not load the connection');
  }
}

/** Check a custom app token with Shopify and, unless `testOnly`, save it on this store. */
export async function POST(request: NextRequest, { params }: Context) {
  try {
    const admin = await requireAdmin(request);
    const { id } = await params;
    const body = await request.json().catch(() => ({}));
    const input = parseDirectConnection(body);
    if ('error' in input) return NextResponse.json({ error: input.error }, { status: 400 });

    const store = await prisma.store.findUnique({ where: { id }, select: STORE_SELECT });
    if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });
    const blocked = directConnectionBlock(store, input.shop);
    if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });

    const check = await fetch(`https://${input.shop}/admin/api/${SHOPIFY_API_VERSION}/graphql.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': input.token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: '{ shop { name } }' }),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    if (!check?.ok) {
      const reason = !check
        ? 'Shopify did not respond. Try again.'
        : check.status === 401 || check.status === 403
          ? 'Shopify rejected this token. Check that it belongs to this store.'
          : check.status === 404
            ? 'Shopify has no store at this address.'
            : `Shopify returned an error (HTTP ${check.status}).`;
      return NextResponse.json({ error: reason }, { status: 400 });
    }
    const shopName: string = (await check.json().catch(() => null))?.data?.shop?.name || input.shop.replace('.myshopify.com', '');
    if (body.testOnly) return NextResponse.json({ success: true, shopName });

    const domainChanged = store.shopifyDomain !== input.shop;
    await prisma.store.update({
      where: { id },
      data: {
        ...(domainChanged && {
          shopifyDomain: input.shop,
          shopifyStoreId: `store_${input.shop.replace('.myshopify.com', '').replace(/[^a-z0-9]/g, '_')}`,
        }),
        accessToken: encryptToken(input.token),
        accessTokenExpiresAt: null,
        refreshToken: null,
        refreshTokenExpiresAt: null,
        installSource: 'custom_token',
        scope: 'read_products,read_orders,read_customers',
        isActive: true,
      },
    });
    registerWebhooks(input.shop, input.token).catch(err =>
      console.error('[admin/direct-connection] webhook registration failed:', err),
    );
    await logAdminAction(admin.userId, 'store.direct_connection_saved', { storeId: id, shop: input.shop }, ipOf(request), 'success');
    return NextResponse.json({ ...(await describe(id)), shopName });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ error: 'Another DorZa store already uses this Shopify address' }, { status: 409 });
    }
    return failure(error, 'Could not save the connection');
  }
}

/** Approve a client without an App Store install (e.g. WhatsApp only) for Razorpay billing. */
export async function PATCH(request: NextRequest, { params }: Context) {
  try {
    const admin = await requireAdmin(request);
    const { id } = await params;
    const info = await describe(id);
    if (!info) return NextResponse.json({ error: 'Store not found' }, { status: 404 });
    if (info.billingMode === 'shopify') {
      return NextResponse.json({ error: 'This store installed DorZa from Shopify, so Shopify has to bill it.' }, { status: 409 });
    }
    if (info.billingMode === 'none') {
      await prisma.store.update({ where: { id }, data: { installSource: 'direct' } });
      await logAdminAction(admin.userId, 'store.razorpay_approved', { storeId: id }, ipOf(request), 'success');
    }
    return NextResponse.json(await describe(id));
  } catch (error) {
    return failure(error, 'Could not approve this client');
  }
}
