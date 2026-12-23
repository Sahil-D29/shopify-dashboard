export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';

    const client = await getShopifyClientAsync(request);
    
    let vendors = (await client.getProductValues('productVendors')).map(name => ({ name }));
    
    // Filter by search query
    if (search) {
      const searchLower = search.toLowerCase();
      vendors = vendors.filter(v => v.name.toLowerCase().includes(searchLower));
    }
    
    // Sort alphabetically
    vendors.sort((a, b) => a.name.localeCompare(b.name));

    return NextResponse.json({ items: vendors });
  } catch (error) {
    console.error('Error fetching vendors:', error);
    return NextResponse.json(
      { error: 'Failed to fetch vendors', message: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

