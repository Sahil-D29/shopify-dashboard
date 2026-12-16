export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { prisma } from '@/lib/prisma';
import { downloadWhatsAppMedia } from '@/lib/whatsapp/inbound-media';

/**
 * Fallback viewer for a received file that isn't in our storage yet: streams it from Meta.
 * (Meta keeps customer media for about 30 days.)
 */
export async function GET(request: NextRequest, { params }: { params: Promise<{ messageId: string }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  const { messageId } = await params;
  const message = await prisma.message.findFirst({ where: { id: messageId, storeId }, select: { metadata: true, mediaType: true } });
  const waMediaId = (message?.metadata as Record<string, unknown> | null)?.waMediaId;
  if (!message || typeof waMediaId !== 'string') return NextResponse.json({ error: 'Not found' }, { status: 404 });
  try {
    const { bytes, mimeType } = await downloadWhatsAppMedia(storeId, waMediaId);
    return new NextResponse(new Uint8Array(bytes), {
      headers: { 'Content-Type': mimeType || message.mediaType || 'application/octet-stream', 'Cache-Control': 'private, max-age=3600' },
    });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Media unavailable' }, { status: 410 });
  }
}
