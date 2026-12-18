export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { FlowError, sendFlowMessage } from '@/lib/whatsapp/flow-handler';

/** Send this flow to one phone number, e.g. your own, to try it on WhatsApp. */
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

    const body = await request.json().catch(() => ({}));
    const phone = typeof body.phone === 'string' ? body.phone : '';
    if (!phone.trim()) return NextResponse.json({ error: 'Phone number is required' }, { status: 400 });

    const result = await sendFlowMessage({
      flowId: id,
      storeId,
      phone,
      headerText: typeof body.headerText === 'string' ? body.headerText : undefined,
      bodyText: typeof body.bodyText === 'string' && body.bodyText.trim() ? body.bodyText.trim() : 'Tap below to open the form.',
      ctaText: typeof body.ctaText === 'string' && body.ctaText.trim() ? body.ctaText.trim() : 'Open form',
    });
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    if (error instanceof FlowError) {
      return NextResponse.json(
        { success: false, error: error.message, errors: error.details },
        { status: error.status },
      );
    }
    console.error('Send test flow error:', error);
    return NextResponse.json({ error: 'Failed to send flow' }, { status: 500 });
  }
}
