export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getBaseUrl } from '@/lib/utils/getBaseUrl';
import { customerSyncAppForShop, SYNC_SCOPES, verifyShopifyQuery } from '@/lib/shopify/customer-sync';

/** App URL of every store's customer sync app: Shopify opens this from the install link. */
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const app = await customerSyncAppForShop(searchParams.get('shop'));
  if (!app) {
    return NextResponse.json({ error: 'This app is not set up in DorZa yet. Ask your DorZa contact to save it, then open the install link again' }, { status: 400 });
  }
  if (!verifyShopifyQuery(searchParams, app.clientSecret)) {
    return NextResponse.json({ error: 'Open this page from the Shopify install link' }, { status: 400 });
  }
  const baseUrl = getBaseUrl();
  const state = crypto.randomBytes(16).toString('hex');
  const url = new URL(`https://${app.shop}/admin/oauth/authorize`);
  url.searchParams.set('client_id', app.clientId);
  url.searchParams.set('scope', SYNC_SCOPES);
  url.searchParams.set('redirect_uri', `${baseUrl}/api/auth/custom-app/callback`);
  url.searchParams.set('state', state);
  const response = NextResponse.redirect(url);
  response.cookies.set('shopify_sync_state', state, {
    httpOnly: true, secure: baseUrl.startsWith('https'), sameSite: 'lax', maxAge: 600, path: '/api/auth/custom-app',
  });
  return response;
}
