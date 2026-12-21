export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { auth } from '@/lib/auth';

const ZERO_ANALYTICS = {
  totalCampaigns: 0,
  totalMessagesSent: 0,
  totalDelivered: 0,
  totalOpened: 0,
  totalClicked: 0,
  totalConverted: 0,
  campaignRevenue: 0,
  deliveryRate: 0,
  readRate: 0,
  conversionRate: 0,
};

/** Orders credited to journeys and chatbots through tracked links (campaign ones are in campaign logs). */
async function otherLinkConversions(storeId: string) {
  const rows = await prisma.trackedLink.groupBy({
    by: ['source'],
    where: { storeId, source: { in: ['journey', 'chatbot'] }, convertedOrderId: { not: null } },
    _sum: { convertedAmount: true },
    _count: { _all: true },
  }).catch(() => []);
  const bySource: Record<string, { orders: number; revenue: number }> = {};
  for (const r of rows) bySource[r.source] = { orders: r._count._all, revenue: r._sum.convertedAmount ?? 0 };
  return bySource;
}

export async function GET(request: NextRequest) {
  try {
    let storeId = await getCurrentStoreId(request);

    // Fallback: if no store context from request, look up user's own store
    if (!storeId) {
      try {
        const session = await auth();
        if (session?.user?.id) {
          const userStore = await prisma.store.findFirst({
            where: { ownerId: session.user.id },
            select: { id: true },
          });
          if (userStore) storeId = userStore.id;
        }
      } catch { /* ignore auth fallback errors */ }
    }

    if (!storeId) {
      return NextResponse.json(ZERO_ANALYTICS);
    }

    const [campaigns, verifiedConversions] = await Promise.all([
      prisma.campaign.findMany({
      where: { storeId },
      select: {
        totalSent: true,
        totalDelivered: true,
        totalOpened: true,
        totalClicked: true,
      },
      }),
      prisma.campaignLog.findMany({
        where: {
          campaign: { storeId },
          status: 'CONVERTED',
          metadata: { path: ['attribution', 'verified'], equals: true },
        },
        select: { convertedAmount: true },
      }),
    ]);

    const totalCampaigns = campaigns.length;
    const totalMessagesSent = campaigns.reduce((sum, c) => sum + (c.totalSent ?? 0), 0);
    const totalDelivered = campaigns.reduce((sum, c) => sum + (c.totalDelivered ?? 0), 0);
    const totalOpened = campaigns.reduce((sum, c) => sum + (c.totalOpened ?? 0), 0);
    const totalClicked = campaigns.reduce((sum, c) => sum + (c.totalClicked ?? 0), 0);
    const totalConverted = verifiedConversions.length;
    const campaignRevenue = verifiedConversions.reduce((sum, log) => sum + (log.convertedAmount ?? 0), 0);

    const deliveryRate = totalMessagesSent > 0 ? (totalDelivered / totalMessagesSent) * 100 : 0;
    const readRate = totalDelivered > 0 ? (totalOpened / totalDelivered) * 100 : 0;
    const conversionRate = totalMessagesSent > 0 ? (totalConverted / totalMessagesSent) * 100 : 0;

    const other = await otherLinkConversions(storeId);
    const journeyRevenue = other.journey?.revenue ?? 0;
    const chatbotRevenue = other.chatbot?.revenue ?? 0;
    return NextResponse.json({
      // All WhatsApp revenue credited through tracked links / verified UTMs: campaigns + journeys + chatbots.
      attributedRevenue: campaignRevenue + journeyRevenue + chatbotRevenue,
      attributedOrders: totalConverted + (other.journey?.orders ?? 0) + (other.chatbot?.orders ?? 0),
      journeyRevenue,
      chatbotRevenue,
      totalCampaigns,
      totalMessagesSent,
      totalDelivered,
      totalOpened,
      totalClicked,
      totalConverted,
      campaignRevenue,
      deliveryRate: Math.round(deliveryRate * 10) / 10,
      readRate: Math.round(readRate * 10) / 10,
      conversionRate: Math.round(conversionRate * 10) / 10,
    });
  } catch (error) {
    console.error('[Campaign Analytics] Error:', error);
    return NextResponse.json(ZERO_ANALYTICS);
  }
}
