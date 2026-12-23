export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';

    let client;
    try {
      client = await getShopifyClientAsync(request);
    } catch {
      // No store connected — return empty list
      return NextResponse.json({ items: [] });
    }

    let allCodes: Array<{ code: string; label: string }>;
    try {
      allCodes = (await client.getDiscountCodes()).map(({ code, title, percentage, amount }) => ({
        code,
        label: `${code} — ${percentage != null ? `${+percentage.toFixed(2)}% off` : amount != null ? `$${amount} off` : title}`,
      }));
    } catch (err) {
      console.error('Failed to fetch discount codes:', err);
      return NextResponse.json({ items: [] });
    }

    // Apply search filter
    const filtered = search
      ? allCodes.filter(c => c.code.toLowerCase().includes(search.toLowerCase()))
      : allCodes;

    return NextResponse.json({ items: filtered });
  } catch (error) {
    console.error('Error fetching discount codes:', error);
    return NextResponse.json(
      { error: 'Failed to fetch discount codes', message: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}
