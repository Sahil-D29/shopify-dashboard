export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { FlowError, publishFlow } from '@/lib/whatsapp/flow-handler';

/** Publish the flow on WhatsApp (creates/updates it on Meta, then publishes). */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await auth();
    if (!session?.user?.email) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await params;
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'No store selected' }, { status: 400 });

    const flow = await prisma.whatsAppFlow.findFirst({ where: { id, storeId } });
    if (!flow) {
      return NextResponse.json({ error: 'Flow not found' }, { status: 404 });
    }

    const updated = await publishFlow(flow);
    return NextResponse.json({ success: true, flow: updated });
  } catch (error) {
    if (error instanceof FlowError) {
      const { id } = await params;
      if (error.details.length) {
        await prisma.whatsAppFlow
          .update({ where: { id }, data: { validationErrors: error.details } })
          .catch(() => {});
      }
      return NextResponse.json(
        { success: false, error: error.message, errors: error.details },
        { status: error.status },
      );
    }
    console.error('Publish flow error:', error);
    return NextResponse.json({ error: 'Failed to publish flow' }, { status: 500 });
  }
}
