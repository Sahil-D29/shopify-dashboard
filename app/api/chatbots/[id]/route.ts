export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { parseChatbotBody, storeFromRequest } from '@/lib/chatbot/api';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Params) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  const { id } = await params;
  const chatbot = await prisma.chatbot.findFirst({ where: { id, storeId: store.storeId } });
  if (!chatbot) return NextResponse.json({ error: 'Chatbot not found' }, { status: 404 });
  return NextResponse.json({ success: true, chatbot });
}

export async function PUT(request: NextRequest, { params }: Params) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  try {
    const { id } = await params;
    const existing = await prisma.chatbot.findFirst({ where: { id, storeId: store.storeId } });
    if (!existing) return NextResponse.json({ error: 'Chatbot not found' }, { status: 404 });
    const parsed = parseChatbotBody(await request.json().catch(() => ({})));
    if ('errors' in parsed) return NextResponse.json({ success: false, errors: parsed.errors }, { status: 400 });
    const chatbot = await prisma.chatbot.update({ where: { id }, data: parsed.data as any });
    // Steps may have changed: end conversations sitting on a step that no longer exists.
    const stepIds = (parsed.data.steps as { id: string }[]).map(s => s.id);
    await prisma.chatbotSession.updateMany({
      where: { chatbotId: id, status: 'ACTIVE', NOT: { currentStepId: { in: stepIds } } },
      data: { status: 'ENDED' },
    });
    return NextResponse.json({ success: true, chatbot });
  } catch (error) {
    console.error('[chatbots][PUT]', error);
    return NextResponse.json({ error: 'Failed to save chatbot' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest, { params }: Params) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  const { id } = await params;
  const result = await prisma.chatbot.deleteMany({ where: { id, storeId: store.storeId } });
  if (!result.count) return NextResponse.json({ error: 'Chatbot not found' }, { status: 404 });
  return NextResponse.json({ success: true });
}
