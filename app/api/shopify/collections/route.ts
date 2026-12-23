export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const search = searchParams.get('search') || '';

    const client = await getShopifyClientAsync(request);
    
    const allCollections = await client.fetchAll('collections');
    
    let collections = allCollections.map((collection: any) => ({
      id: String(collection.id),
      title: collection.title || 'Untitled Collection',
    }));
    
    // Filter by search query
    if (search) {
      const searchLower = search.toLowerCase();
      collections = collections.filter(c => c.title.toLowerCase().includes(searchLower));
    }
    
    // Sort alphabetically
    collections.sort((a, b) => a.title.localeCompare(b.title));

    return NextResponse.json({ items: collections });
  } catch (error) {
    console.error('Error fetching collections:', error);
    return NextResponse.json(
      { error: 'Failed to fetch collections', message: error instanceof Error ? error.message : String(error) },
      { status: 500 }
    );
  }
}

