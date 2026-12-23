export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from "next/server";
import { resolveStore } from '@/lib/tenant/resolve-store';
import { ShopifyClient } from '@/lib/shopify/client';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const store = await resolveStore(request);
    if (!store) {
      return NextResponse.json(
        { error: "No Shopify store connected. Please connect a store first.", products: [] },
        { status: 400 }
      );
    }

    const limit = Number(new URL(request.url).searchParams.get('limit')) || 50;
    const client = new ShopifyClient({ shop: store.shop, accessToken: store.token });
    return NextResponse.json(await client.getProducts({ limit: Math.min(limit, 250) }));
  } catch (err: any) {
    console.error('Products API error:', err);
    return NextResponse.json(
      { error: err.message || 'Failed to fetch products', products: [] },
      { status: 500 }
    );
  }
}
