import { prisma } from '@/lib/prisma';

/** WhatsApp's customer-service window: free-form messages are allowed for 24h after the customer's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

export function serviceWindowEndsAt(lastInboundAt: Date | string | null | undefined): Date | null {
  if (!lastInboundAt) return null;
  const t = new Date(lastInboundAt).getTime();
  return Number.isFinite(t) ? new Date(t + SERVICE_WINDOW_MS) : null;
}

export function isServiceWindowOpen(lastInboundAt: Date | string | null | undefined, now = Date.now()): boolean {
  const end = serviceWindowEndsAt(lastInboundAt);
  return !!end && end.getTime() > now;
}

export async function getLastInboundAt(conversationId: string): Promise<Date | null> {
  const last = await prisma.message.findFirst({
    where: { conversationId, direction: 'INBOUND' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  return last?.createdAt ?? null;
}
