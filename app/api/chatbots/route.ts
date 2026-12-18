export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { auth } from '@/lib/auth';
import { parseChatbotBody, storeFromRequest } from '@/lib/chatbot/api';

export async function GET(request: NextRequest) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  const chatbots = await prisma.chatbot.findMany({
    where: { storeId: store.storeId },
    orderBy: { createdAt: 'asc' },
  });
  return NextResponse.json({ success: true, chatbots });
}

export async function POST(request: NextRequest) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  try {
    const parsed = parseChatbotBody(await request.json().catch(() => ({})));
    if ('errors' in parsed) return NextResponse.json({ success: false, errors: parsed.errors }, { status: 400 });
    const session = await auth();
    const chatbot = await prisma.chatbot.create({
      data: { ...(parsed.data as any), storeId: store.storeId, createdBy: session?.user?.id ?? null },
    });
    return NextResponse.json({ success: true, chatbot });
  } catch (error) {
    console.error('[chatbots][POST]', error);
    return NextResponse.json({ error: 'Failed to create chatbot' }, { status: 500 });
  }
}
