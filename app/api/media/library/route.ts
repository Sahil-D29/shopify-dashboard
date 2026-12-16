export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { prisma } from '@/lib/prisma';
import { mediaViewPath, isStorageConfigured } from '@/lib/storage/r2';
import { publicMediaUrl } from '@/lib/storage/public-link';

/** List the store's media: ?type=image|video|audio|document &source=library|chat &contactId= &cursor= */
export async function GET(request: NextRequest) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });

  const sp = request.nextUrl.searchParams;
  const type = sp.get('type');
  const source = sp.get('source');
  const contactId = sp.get('contactId');
  const cursor = sp.get('cursor');
  const take = Math.min(Number(sp.get('limit')) || 60, 200);

  const items = await prisma.mediaAsset.findMany({
    where: {
      storeId,
      ...(type && type !== 'all' ? { type } : {}),
      ...(source === 'library' ? { source: 'library' } : source === 'chat' ? { source: { not: 'library' } } : {}),
      ...(contactId ? { contactId } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: take + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
  });
  const page = items.slice(0, take);
  return NextResponse.json({
    configured: isStorageConfigured(),
    items: page.map(a => ({
      ...a,
      url: mediaViewPath(a.key),
      // Permanent link for campaign / journey media headers (only for the store's saved files).
      publicUrl: a.source === 'library' ? publicMediaUrl(a.key, process.env.NEXTAUTH_URL || request.nextUrl.origin) : null,
    })),
    nextCursor: items.length > take ? page[page.length - 1].id : null,
  });
}
