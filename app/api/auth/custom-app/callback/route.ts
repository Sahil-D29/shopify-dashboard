export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { connectCustomerSync, customerSyncAppForShop, verifyShopifyQuery } from '@/lib/shopify/customer-sync';

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title>` +
      `<body style="font-family:system-ui;max-width:480px;margin:80px auto;padding:0 16px;line-height:1.5"><h1 style="font-size:22px">${title}</h1><p>${body}</p>` +
      `<p><a href="/contacts">Open Contacts</a></p>`,
    { status, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
  );

export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl;
  const app = await customerSyncAppForShop(searchParams.get('shop'));
  if (!app) return page('Not set up yet', 'Ask your DorZa contact to save this app, then open the Shopify install link again.', 400);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  if (
    !code || !state || state !== request.cookies.get('shopify_sync_state')?.value ||
    !verifyShopifyQuery(searchParams, app.clientSecret)
  ) {
    return page('Could not verify this request', 'Please open the Shopify install link again.', 400);
  }
  try {
    const check = await connectCustomerSync(app, code);
    console.log('[customer-sync] connected', { storeId: app.storeId, ...check });
    return page(
      'Shopify customers connected',
      `Checked ${check.checked} customers: ${check.withName} have a name, ${check.withPhone} a phone number and ${check.withEmail} an email. ` +
        'Nothing has been imported yet. Click "Sync Shopify" in Contacts to start.',
    );
  } catch (error) {
    console.error('[customer-sync] connect failed:', error instanceof Error ? error.message : error);
    return page('Could not connect', 'Shopify accepted the install, but reading customers failed. Nothing was imported.', 502);
  }
}
