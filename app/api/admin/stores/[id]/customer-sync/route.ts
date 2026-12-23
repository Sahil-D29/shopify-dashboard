export const dynamic = 'force-dynamic';

import { NextRequest, NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/auth/admin-auth';
import { prisma } from '@/lib/prisma';
import { getBaseUrl } from '@/lib/utils/getBaseUrl';
import { saveCustomerSyncApp } from '@/lib/shopify/customer-sync';

type Context = { params: Promise<{ id: string }> };

const isUnauthorized = (error: unknown) => error instanceof Error && error.message === 'Admin authentication required';

/** This store's customer sync app and import progress. The secret is never sent back. */
async function describe(storeId: string) {
  const sync = await prisma.shopifyCustomerSync.findUnique({
    where: { storeId },
    select: {
      clientId: true, status: true, created: true, updated: true, skipped: true,
      initialDoneAt: true, lastRunAt: true, lastError: true,
    },
  });
  const base = `${getBaseUrl()}/api/auth/custom-app`;
  return { success: true, sync, appUrl: `${base}/install`, redirectUrl: `${base}/callback` };
}

export async function GET(request: NextRequest, { params }: Context) {
  try {
    await requireAdmin(request);
    const { id: storeId } = await params;
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { id: true } });
    if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });
    return NextResponse.json(await describe(storeId));
  } catch (error) {
    if (isUnauthorized(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('[customer-sync] settings load failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not load customer sync settings' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest, { params }: Context) {
  try {
    await requireAdmin(request);
    const { id: storeId } = await params;
    const store = await prisma.store.findUnique({ where: { id: storeId }, select: { id: true } });
    if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });
    const body = await request.json().catch(() => ({}));
    const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : '';
    const clientSecret = typeof body.clientSecret === 'string' ? body.clientSecret.trim() : '';
    if (!/^[a-f0-9]{32}$/i.test(clientId)) {
      return NextResponse.json({ error: 'Enter the 32-character client ID from the app’s Settings page' }, { status: 400 });
    }
    if (clientSecret && !/^[\w-]{20,200}$/.test(clientSecret)) {
      return NextResponse.json({ error: 'That doesn’t look like a client secret. Copy it again from the app’s Settings page' }, { status: 400 });
    }
    if (!clientSecret) {
      const current = await prisma.shopifyCustomerSync.findUnique({ where: { storeId }, select: { clientId: true } });
      if (current?.clientId !== clientId) return NextResponse.json({ error: 'Client secret is required' }, { status: 400 });
    }
    await saveCustomerSyncApp(storeId, clientId, clientSecret);
    return NextResponse.json(await describe(storeId));
  } catch (error) {
    if (isUnauthorized(error)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    console.error('[customer-sync] settings save failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: 'Could not save the app details' }, { status: 500 });
  }
}
