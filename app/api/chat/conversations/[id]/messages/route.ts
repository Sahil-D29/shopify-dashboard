export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { getLastInboundAt, isServiceWindowOpen } from '@/lib/whatsapp/service-window';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { sendWhatsAppMessage } from '@/lib/whatsapp/send-message';
import { getDisplayTemplateDefinitions } from '@/lib/whatsapp/template-send';
import { findDefinition, renderTemplateText } from '@/lib/whatsapp/template-render';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userContext = await getUserContext(request);
  if (!userContext) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const storeId = await getCurrentStoreId(request);
  if (!storeId) {
    return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  }

  const { id: conversationId } = await params;
  const { searchParams } = new URL(request.url);
  const limit = parseInt(searchParams.get('limit') || '50', 10);
  const before = searchParams.get('before'); // cursor: message ID

  try {
    // Verify conversation belongs to this store
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, storeId },
    });

    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }

    const where: any = { conversationId, storeId };

    if (before) {
      where.createdAt = {
        lt: (
          await prisma.message.findUnique({
            where: { id: before },
            select: { createdAt: true },
          })
        )?.createdAt,
      };
    }

    const messages = await prisma.message.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    const hasMore = messages.length === limit;
    const nextCursor = hasMore ? messages[messages.length - 1].id : null;

    return NextResponse.json({
      messages: await withTemplateText(storeId, messages),
      pagination: {
        hasMore,
        nextCursor,
      },
    });
  } catch (error) {
    console.error('Error fetching messages:', error);
    return NextResponse.json({ error: 'Failed to fetch messages' }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const userContext = await getUserContext(request);
  if (!userContext) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const storeId = await getCurrentStoreId(request);
  if (!storeId) {
    return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  }

  const { id: conversationId } = await params;

  try {
    const body = await request.json();
    const {
      content,
      type = 'TEXT',
      mediaUrl,
      mediaType,
      templateName,
      templateLanguage,
      templateComponents,
      queue,
    } = body;

    // Verify conversation belongs to this store and get contact info
    const conversation = await prisma.conversation.findFirst({
      where: { id: conversationId, storeId },
      include: {
        contact: {
          select: { id: true, phone: true },
        },
      },
    });

    if (!conversation) {
      return NextResponse.json({ error: 'Conversation not found' }, { status: 404 });
    }

    // WhatsApp only accepts free-form (non-template) messages within 24h of the customer's last message.
    const isTemplate = String(type).toUpperCase() === 'TEMPLATE';
    if (!isTemplate) {
      const lastInboundAt = await getLastInboundAt(conversationId);
      if (!isServiceWindowOpen(lastInboundAt)) {
        if (queue) {
          // "Send when they reply": keep it, send it the moment the customer writes again.
          const queued = await prisma.message.create({
            data: {
              conversationId,
              contactId: conversation.contactId,
              storeId,
              direction: 'OUTBOUND',
              type: String(type).toUpperCase() as any,
              content: content ?? '',
              mediaUrl: mediaUrl ?? null,
              mediaType: mediaType ?? null,
              status: 'QUEUED',
              sentBy: userContext.userId,
            },
          });
          return NextResponse.json({ success: true, queued: true, dbMessageId: queued.id });
        }
        return NextResponse.json(
          {
            error: 'The 24-hour window is closed. Send an approved template, or queue this reply to go out when the customer writes again.',
            code: 'WINDOW_CLOSED',
          },
          { status: 409 },
        );
      }
    }

    const result = await sendWhatsAppMessage({
      storeId,
      contactId: conversation.contactId,
      conversationId,
      phone: conversation.contact.phone,
      type,
      content,
      templateName,
      templateLanguage,
      templateComponents,
      mediaUrl,
      mediaType,
      sentBy: userContext.userId,
    });

    if (!result.success) {
      return NextResponse.json({ error: result.error || 'Failed to send message' }, { status: 500 });
    }

    // Reset unread count on the conversation
    await prisma.conversation.update({
      where: { id: conversationId },
      data: { unreadCount: 0 },
    });

    return NextResponse.json({
      success: true,
      whatsappMessageId: result.whatsappMessageId,
      dbMessageId: result.dbMessageId,
    });
  } catch (error) {
    console.error('Error sending message:', error);
    return NextResponse.json({ error: 'Failed to send message' }, { status: 500 });
  }
}

/**
 * Older template messages were stored with only the template name. Fill in the
 * template's real text (and button labels) from the store's Meta definitions.
 */
async function withTemplateText<T extends { templateName: string | null; content: string; templateData: unknown; metadata: unknown }>(
  storeId: string,
  messages: T[],
): Promise<T[]> {
  const needsText = messages.some(m => m.templateName && (!m.content || m.content === m.templateName));
  if (!needsText) return messages;
  let definitions: Awaited<ReturnType<typeof getDisplayTemplateDefinitions>> = [];
  try {
    definitions = await getDisplayTemplateDefinitions(storeId);
  } catch {
    return messages;
  }
  return messages.map(message => {
    if (!message.templateName || (message.content && message.content !== message.templateName)) return message;
    const definition = findDefinition(definitions, message.templateName, message.templateData);
    if (!definition) return message;
    const rendered = renderTemplateText(definition, message.templateData);
    if (!rendered.text) return message;
    const metadata = (message.metadata && typeof message.metadata === 'object' ? message.metadata : {}) as Record<string, unknown>;
    return {
      ...message,
      content: rendered.text,
      metadata: rendered.buttons.length && !metadata.templateButtons ? { ...metadata, templateButtons: rendered.buttons } : message.metadata,
    };
  });
}
