export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { buildContactActivity } from '@/lib/contacts/activity';

export type { ActivityItem } from '@/lib/contacts/activity';

/** GET /api/chat/conversations/[id]/activity — timeline for the conversation's contact. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  const { id } = await params;

  const conversation = await prisma.conversation.findFirst({
    where: { id, storeId },
    select: { contact: { select: { id: true, phone: true, email: true, shopifyCustomerId: true } } },
  });
  if (!conversation?.contact) return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
  try {
    return NextResponse.json({ activity: await buildContactActivity(storeId, conversation.contact) });
  } catch {
    return NextResponse.json({ error: 'Failed to load activity' }, { status: 500 });
  }
}
