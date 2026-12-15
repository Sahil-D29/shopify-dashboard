export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import type { CustomerSegment } from '@/lib/types/segment';
import type { ShopifyCustomer } from '@/lib/types/shopify-customer';
import { requireStoreAccess, filterByStoreId } from '@/lib/tenant/api-helpers';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import { calculateSegmentStats } from '@/lib/utils/segment-stats';
import { prisma } from '@/lib/prisma';
import { getSegmentEngagement } from '@/lib/segments/engagement';

export const runtime = 'nodejs';

const resolveParams = async (params: { id: string } | Promise<{ id: string }>): Promise<{ id: string }> =>
  (params instanceof Promise ? params : Promise.resolve(params));

/**
 * GET /api/segments/[id]/analytics
 * Get analytics for a specific segment
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const storeId = await requireStoreAccess(request);
    const { id: segmentId } = await params;

    const row = await prisma.segment.findFirst({
      where: { id: segmentId, storeId },
    });
    const filters = (row?.filters ?? {}) as any;
    const segment: CustomerSegment | null = row
      ? {
          id: row.id,
          name: row.name,
          description: row.description ?? undefined,
          type: filters.type ?? 'DYNAMIC',
          conditionGroups: filters.conditionGroups ?? [],
          customerIds: filters.customerIds,
          source: filters.source,
          importMetadata: filters.importMetadata,
          customerCount: row.customerCount ?? 0,
          totalRevenue: filters.totalRevenue ?? 0,
          averageOrderValue: filters.averageOrderValue ?? 0,
          createdAt: row.createdAt instanceof Date ? row.createdAt.getTime() : Date.now(),
          updatedAt: row.updatedAt instanceof Date ? row.updatedAt.getTime() : Date.now(),
          lastCalculated: filters.lastCalculated,
          folderId: filters.folderId,
          isArchived: Boolean(filters.isArchived),
          storeId: row.storeId,
        }
      : null;

    if (!segment) {
      return NextResponse.json(
        { error: 'Segment not found' },
        { status: 404 }
      );
    }

    // Resolve the matching audience via the shared, Contact-aware engine (Contacts ⋃ Shopify
    // customers, deduped) — no direct Shopify customer fetch here, so it works for
    // webhook/custom-event contacts and never hangs on Shopify.
    const client = await getShopifyClientAsync(request);
    const stats = await calculateSegmentStats({
      client,
      segmentId: segment.id,
      conditionGroups: segment.conditionGroups || [],
      storeId,
      forceRefresh: false,
    });
    let matchingCustomers = (stats.customers || []) as ShopifyCustomer[];
    // Static/custom audiences are an explicit id list — filter the resolved audience to it.
    if (segment.type === 'custom' && Array.isArray(segment.customerIds)) {
      const ids = new Set(segment.customerIds.map(String));
      matchingCustomers = matchingCustomers.filter(c => ids.has(String(c.id)));
    }

    // Calculate analytics
    const totalRevenue = matchingCustomers.reduce(
      (sum, c) => sum + (Number(c.total_spent) || 0),
      0
    );
    const totalOrders = matchingCustomers.reduce(
      (sum, c) => sum + (Number(c.orders_count) || 0),
      0
    );
    const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

    // Top locations
    const locationMap = new Map<string, number>();
    matchingCustomers.forEach(customer => {
      const address = customer.addresses?.[0];
      if (address) {
        const location = `${address.city || 'Unknown'}, ${address.country || 'Unknown'}`;
        locationMap.set(location, (locationMap.get(location) || 0) + 1);
      }
    });
    const topLocations = Array.from(locationMap.entries())
      .map(([location, count]) => ({ location, count }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 5);

    // Customer distribution (by order count)
    const distributionMap = new Map<string, number>();
    matchingCustomers.forEach(customer => {
      const orders = Number(customer.orders_count || 0);
      let label = 'No orders';
      if (orders >= 10) label = '10+ orders';
      else if (orders >= 5) label = '5-9 orders';
      else if (orders >= 2) label = '2-4 orders';
      else if (orders === 1) label = '1 order';
      distributionMap.set(label, (distributionMap.get(label) || 0) + 1);
    });
    const customerDistribution = Array.from(distributionMap.entries())
      .map(([label, value]) => ({ label, value }));

    // WhatsApp engagement + attributed revenue for the current members (campaigns + journeys).
    const engagement = await getSegmentEngagement(storeId, matchingCustomers as any).catch(err => {
      console.warn('[segment analytics] engagement failed (non-fatal):', err);
      return null;
    });

    // Attributed revenue per month for the last 6 months (real data, zero-filled).
    const byMonth = new Map((engagement?.revenueByMonth ?? []).map(m => [m.month, m.revenue]));
    const revenueTrend = [];
    const now = new Date();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
      const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
      revenueTrend.push({
        date: d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
        revenue: byMonth.get(key) ?? 0,
      });
    }

    // Share of members who have placed at least one order.
    const engagedCustomers = matchingCustomers.filter(c =>
      Number(c.orders_count || 0) > 0
    ).length;
    const engagementRate = matchingCustomers.length > 0
      ? (engagedCustomers / matchingCustomers.length) * 100
      : 0;

    // No membership history is stored yet, so growth is unknown rather than invented.
    const growthTrend = null;

    const analytics = {
      customerCount: matchingCustomers.length,
      totalRevenue,
      averageOrderValue,
      topLocations,
      customerDistribution,
      revenueTrend,
      engagementRate,
      growthTrend,
      totalOrders,
      engagement,
    };

    // Persist the freshly computed count/stats (best-effort) so the list + detail tiles
    // reflect the real audience without requiring a manual Force Sync.
    void prisma.segment.update({
      where: { id: segmentId },
      data: {
        customerCount: analytics.customerCount,
        filters: {
          ...((row?.filters ?? {}) as Record<string, unknown>),
          totalRevenue: analytics.totalRevenue,
          averageOrderValue: analytics.averageOrderValue,
          lastCalculated: Date.now(),
        },
      },
    }).catch(() => {});

    return NextResponse.json({ analytics });
  } catch (error) {
    console.error('Error calculating segment analytics:', error);
    return NextResponse.json(
      { error: 'Failed to calculate analytics' },
      { status: 500 }
    );
  }
}
