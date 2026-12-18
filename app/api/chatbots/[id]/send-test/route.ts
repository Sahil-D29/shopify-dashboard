export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { storeFromRequest } from '@/lib/chatbot/api';
import { startChatbotForPhone } from '@/lib/chatbot/engine';

/** Start this chatbot for one phone number (e.g. your own) to try it on WhatsApp. */
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const phone = typeof body?.phone === 'string' ? body.phone : '';
  if (!phone.trim()) return NextResponse.json({ error: 'Phone number is required' }, { status: 400 });
  try {
    const result = await startChatbotForPhone(store.storeId, id, phone);
    return NextResponse.json({ success: true, ...result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start chatbot';
    return NextResponse.json({ success: false, error: message }, { status: 400 });
  }
}
