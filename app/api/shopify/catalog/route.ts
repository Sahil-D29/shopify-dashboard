export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';

import { getShopifyClientAsync } from '@/lib/shopify/api-helper';

const parseLimit = (value: string | null, fallback: number, max = 100): number => {
  const parsed = Number(value ?? fallback);
  if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
  return Math.max(1, Math.min(max, parsed));
};

const splitTags = (value: string | undefined): string[] =>
  value
    ? value
        .split(',')
        .map(tag => tag.trim())
        .filter(Boolean)
    : [];

const getErrorMessage = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export const runtime = 'nodejs';

type ShopifyProduct = {
  id: number;
  title: string;
  handle?: string;
  status?: string;
  product_type?: string;
  tags?: string;
  vendor?: string;
  images?: Array<{ src?: string }>;
  variants?: Array<{ price?: string }>;
};

type ShopifyCollection = {
  id: number;
  title: string;
  handle?: string;
  body_html?: string;
  updated_at?: string;
};

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const limit = parseLimit(searchParams.get('limit'), 24);
    const client = await getShopifyClientAsync(request);

    const [productsPayload, shopCollections, metafields] = await Promise.all([
      client.getProducts({ limit }),
      client.fetchAll<ShopifyCollection>('collections'),
      client.getShopMetafields(limit),
    ]);

    const products = ((productsPayload?.products as any[]) || []).map((product: any) => ({
      id: product.id,
      title: product.title,
      handle: product.handle,
      status: product.status,
      productType: product.product_type,
      vendor: product.vendor,
      imageSrc: product.images?.[0]?.src,
      tags: splitTags(product.tags),
      price: product.variants?.[0]?.price ? Number(product.variants[0].price) : undefined,
    }));

    const tags = Array.from(
      new Set(
        products
          .flatMap(product => product.tags)
          .filter(Boolean)
      )
    ).slice(0, 40);

    const collections = shopCollections.map(collection => ({
      id: collection.id,
      title: collection.title,
      handle: collection.handle,
      description: collection.body_html,
      updatedAt: collection.updated_at,
    }));

    const metafieldSummaries = metafields.map(field => ({
      id: field.id,
      namespace: field.namespace,
      key: field.key,
      type: field.type,
    }));

    return NextResponse.json({
      products,
      collections,
      tags,
      metafields: metafieldSummaries,
      lastSynced: Date.now(),
    });
  } catch (error) {
    return NextResponse.json(
      { error: 'Failed to fetch Shopify catalog', message: getErrorMessage(error) },
      { status: 500 }
    );
  }
}

