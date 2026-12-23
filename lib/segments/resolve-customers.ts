import type { ShopifyClient } from '@/lib/shopify/api-helper';
import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import type { SegmentGroup } from '@/lib/types/segment';
import { calculateSegmentStats, handPickedIds, hasUnsupportedRules } from '@/lib/utils/segment-stats';

function extractConditionGroups(filters: unknown): SegmentGroup[] {
  if (filters && typeof filters === 'object') {
    const groups = (filters as { conditionGroups?: unknown }).conditionGroups;
    if (Array.isArray(groups)) return groups as SegmentGroup[];
  }
  return [];
}

/**
 * Single-customer membership check for a segment (used by journey entry gating).
 * Reuses the same enrichment-correct matching by passing a one-element pool.
 */
export async function customerInSegment(
  customer: ShopifyCustomer,
  segmentId: string,
  ctx: { client: ShopifyClient; storeId?: string },
): Promise<boolean> {
  const { prisma } = await import('@/lib/prisma');
  const segment = await prisma.segment.findUnique({ where: { id: segmentId } });
  if (!segment) return false;
  const conditionGroups = extractConditionGroups(segment.filters);
  if (hasUnsupportedRules(conditionGroups)) return false;
  const customerIds = handPickedIds(segment.filters);
  if (conditionGroups.length === 0 && !customerIds) return true; // no conditions → everyone matches

  const stats = await calculateSegmentStats({
    client: ctx.client,
    storeId: ctx.storeId,
    conditionGroups,
    customerIds,
    customers: [customer],
    segmentId,
    forceRefresh: false,
  });
  return (stats.customerCount ?? 0) > 0;
}
