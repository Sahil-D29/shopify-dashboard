export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';

    const client = await getShopifyClientAsync(request);
    
    let types = (await client.getProductValues('productTypes')).map(type => ({ type }));
    
    // Filter by search query
    if (search) {
      const searchLower = search.toLowerCase();
      types = types.filter(t => t.type.toLowerCase().includes(searchLower));
    }
    
    // Sort alphabetically
    types.sort((a, b) => a.type.localeCompare(b.type));

    return NextResponse.json({ items: types });
  } catch (error) {
    console.error('Error fetching product types:', error);
    return NextResponse.json(
      { error: 'Failed to fetch product types', message: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

