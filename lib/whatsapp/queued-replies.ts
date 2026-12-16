import { prisma } from '@/lib/prisma';
import { sendWhatsAppMessage } from './send-message';

/**
 * Send replies an agent queued while the 24h window was closed. Called when the customer writes
 * again (which reopens the window). Each queued placeholder is replaced by the real sent message.
 */
export async function flushQueuedReplies(storeId: string, conversationId: string): Promise<number> {
  const queued = await prisma.message.findMany({
    where: { storeId, conversationId, status: 'QUEUED', direction: 'OUTBOUND' },
    orderBy: { createdAt: 'asc' },
    include: { contact: { select: { phone: true } } },
  });
  let sent = 0;
  for (const q of queued) {
    // Claim it first so a parallel webhook delivery can't send it twice.
    const claimed = await prisma.message.updateMany({ where: { id: q.id, status: 'QUEUED' }, data: { status: 'PENDING' } });
    if (!claimed.count) continue;
    const isMedia = q.type !== 'TEXT' && !!q.mediaUrl;
    const result = await sendWhatsAppMessage({
      storeId,
      contactId: q.contactId,
      conversationId,
      phone: q.contact.phone,
      type: isMedia ? (q.type.toLowerCase() as 'image' | 'video' | 'document' | 'audio') : 'text',
      content: isMedia ? undefined : q.content,
      caption: isMedia ? q.content || undefined : undefined,
      mediaUrl: q.mediaUrl ?? undefined,
      mediaType: q.mediaType ?? undefined,
      sentBy: q.sentBy,
    });
    if (result.success) {
      await prisma.message.delete({ where: { id: q.id } }).catch(() => {});
      sent++;
    } else {
      await prisma.message.update({
        where: { id: q.id },
        data: { status: 'FAILED', errorMessage: result.error ?? 'Failed to send queued reply' },
      }).catch(() => {});
    }
  }
  return sent;
}
