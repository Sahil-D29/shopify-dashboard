export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';

    const client = await getShopifyClientAsync(request);
    
    let tags = (await client.getProductValues('productTags')).map(tag => ({ tag }));
    
    // Filter by search query
    if (search) {
      const searchLower = search.toLowerCase();
      tags = tags.filter(t => t.tag.toLowerCase().includes(searchLower));
    }
    
    // Sort alphabetically
    tags.sort((a, b) => a.tag.localeCompare(b.tag));

    return NextResponse.json({ items: tags });
  } catch (error) {
    console.error('Error fetching tags:', error);
    return NextResponse.json(
      { error: 'Failed to fetch tags', message: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

