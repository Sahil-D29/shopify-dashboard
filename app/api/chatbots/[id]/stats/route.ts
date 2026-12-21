export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { storeFromRequest } from '@/lib/chatbot/api';
import { linkTotals } from '@/lib/links/tracking';

/** Report: per step, how often it was sent, answered, timed out, and how many chats wait on it now. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const store = await storeFromRequest(request);
  if ('error' in store) return store.error;
  const { id } = await params;
  const bot = await prisma.chatbot.findFirst({
    where: { id, storeId: store.storeId },
    select: { totalStarted: true, totalCompleted: true },
  });
  if (!bot) return NextResponse.json({ error: 'Chatbot not found' }, { status: 404 });

  const [stats, waiting, statuses] = await Promise.all([
    prisma.chatbotStepStat.findMany({ where: { chatbotId: id } }),
    prisma.chatbotSession.groupBy({
      by: ['currentStepId'],
      where: { chatbotId: id, status: 'ACTIVE', lastInteractionAt: { gte: new Date(Date.now() - 24 * 3600_000) } },
      _count: { _all: true },
    }),
    prisma.chatbotSession.groupBy({ by: ['status'], where: { chatbotId: id }, _count: { _all: true } }),
  ]);

  const steps: Record<string, { reached: number; answered: number; timedOut: number; waiting: number }> = {};
  for (const s of stats) steps[s.stepId] = { reached: s.reached, answered: s.answered, timedOut: s.timedOut, waiting: 0 };
  for (const w of waiting) {
    if (!w.currentStepId) continue;
    steps[w.currentStepId] ??= { reached: 0, answered: 0, timedOut: 0, waiting: 0 };
    steps[w.currentStepId].waiting = w._count._all;
  }

  const totals: Record<string, { clicks: number; orders: number; revenue: number }> = await linkTotals(store.storeId, 'chatbot', [id]).catch(() => ({}));
  const links = totals[id];
  return NextResponse.json({
    success: true,
    linkClicks: links?.clicks ?? 0,
    orders: links?.orders ?? 0,
    revenue: links?.revenue ?? 0,
    started: bot.totalStarted,
    completed: bot.totalCompleted,
    handedOver: statuses.find(s => s.status === 'PAUSED')?._count._all ?? 0,
    steps,
  });
}
