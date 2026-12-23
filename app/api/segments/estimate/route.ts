import { NextRequest, NextResponse } from 'next/server';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { calculateSegmentStats } from '@/lib/utils/segment-stats';
import type { SegmentGroup } from '@/lib/types/segment';

export const dynamic = 'force-dynamic';

export async function POST(request: NextRequest) {
  try {
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Select a store first.' }, { status: 401 });
    const { conditionGroups } = (await request.json().catch(() => ({}))) as { conditionGroups?: SegmentGroup[] };
    const stats = await calculateSegmentStats({
      client: await getShopifyClientAsync(request),
      storeId,
      conditionGroups: Array.isArray(conditionGroups) ? conditionGroups : [],
      sampleLimit: 0,
    });
    if (stats.error) return NextResponse.json({ error: stats.error }, { status: 502 });
    return NextResponse.json({ estimatedCount: stats.customerCount });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 });
  }
}
