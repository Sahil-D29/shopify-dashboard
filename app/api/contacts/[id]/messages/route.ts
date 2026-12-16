export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';

/** GET /api/contacts/[id]/messages — the contact's conversation id and its latest messages. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  const { id } = await params;
  const conversation = await prisma.conversation.findFirst({
    where: { contactId: id, storeId },
    select: { id: true, status: true, lastMessageAt: true },
  });
  if (!conversation) return NextResponse.json({ conversation: null, messages: [] });
  const messages = await prisma.message.findMany({
    where: { conversationId: conversation.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return NextResponse.json({ conversation, messages: messages.reverse() });
}
