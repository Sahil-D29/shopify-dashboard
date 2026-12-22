export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { summarizeLogs } from '@/lib/campaigns/stats';

export const runtime = 'nodejs';

const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const toTwoDecimal = (value: number): number =>
  Math.round(value * 100) / 100;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const { id: campaignId } = await params;
    const storeId = await getCurrentStoreId(request);

    if (!storeId) return NextResponse.json({ error: 'Authorized store required' }, { status: 401 });
    // Load campaign from Prisma
    const campaign = await prisma.campaign.findFirst({
      where: { id: campaignId, storeId },
    });

    if (!campaign) {
      return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });
    }

    const logs = await prisma.campaignLog.findMany({
      where: { campaignId },
      select: { status: true, stepIndex: true, whatsappMessageId: true, deliveredAt: true, readAt: true, clickedAt: true },
    });
    const counts = logs.length ? summarizeLogs(logs) : {
      sent: campaign.totalSent ?? 0,
      delivered: campaign.totalDelivered ?? 0,
      read: campaign.totalOpened ?? 0,
      clicked: campaign.totalClicked ?? 0,
      failed: campaign.totalFailed ?? 0,
    };
    const rate = (part: number, whole: number) => (whole > 0 ? toTwoDecimal((part / whole) * 100) : 0);
    const toSend = campaign.estimatedReach ?? 0;

    return NextResponse.json({
      toSend,
      ...counts,
      orders: campaign.totalConverted ?? 0,
      revenue: campaign.totalRevenue ?? 0,
      sentRate: rate(counts.sent, toSend),
      deliveryRate: rate(counts.delivered, counts.sent),
      readRate: rate(counts.read, counts.delivered),
      clickRate: rate(counts.clicked, counts.delivered),
      failureRate: rate(counts.failed, toSend),
    });
  } catch (error) {
    console.error('[API] Error fetching message stats:', error);
    return NextResponse.json(
      { error: 'Failed to fetch message stats', details: getErrorMessage(error) },
      { status: 500 },
    );
  }
}
