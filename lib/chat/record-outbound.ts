import { prisma } from '@/lib/prisma';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';
import { renderTemplateText } from '@/lib/whatsapp/template-render';
import type { MetaTemplateDefinition } from '@/lib/whatsapp/template-payload';

/**
 * Mirror an automated template send (journey / campaign) into Live Chat, so the
 * conversation shows what the customer actually received. Delivery receipts then
 * update it by whatsappMessageId like any other message. Never throws.
 */
export async function recordOutboundTemplate(input: {
  storeId: string;
  phone: string;
  messageId: string;
  templateName?: string;
  template?: unknown;
  /** Free-form text (inside the 24h window) instead of a template. */
  text?: string;
  definition?: MetaTemplateDefinition;
  source: 'journey' | 'campaign';
  sourceId?: string;
}): Promise<void> {
  try {
    const phone = normalizePhone(input.phone);
    const contact = await prisma.contact.findFirst({
      where: { storeId: input.storeId, phone: { in: [phone, `+${phone}`, input.phone] } },
      select: { id: true },
    });
    if (!contact) return;

    const already = await prisma.message.findFirst({
      where: { storeId: input.storeId, whatsappMessageId: input.messageId },
      select: { id: true },
    });
    if (already) return;

    const rendered = input.definition ? renderTemplateText(input.definition, input.template) : null;
    const content = input.text ?? (rendered?.text || input.templateName || '');
    const now = new Date();
    const conversation = await prisma.conversation.upsert({
      where: { storeId_contactId: { storeId: input.storeId, contactId: contact.id } },
      create: {
        storeId: input.storeId,
        contactId: contact.id,
        lastMessageAt: now,
        lastMessagePreview: content.substring(0, 100),
      },
      update: { lastMessageAt: now, lastMessagePreview: content.substring(0, 100) },
      select: { id: true },
    });
    await prisma.message.create({
      data: {
        conversationId: conversation.id,
        contactId: contact.id,
        storeId: input.storeId,
        direction: 'OUTBOUND',
        type: input.text !== undefined ? 'TEXT' : 'TEMPLATE',
        content,
        templateName: input.text !== undefined ? null : input.templateName ?? null,
        templateData: input.template ? JSON.parse(JSON.stringify(input.template)) : undefined,
        whatsappMessageId: input.messageId,
        status: 'SENT',
        metadata: {
          source: input.source,
          ...(input.sourceId ? { sourceId: input.sourceId } : {}),
          ...(rendered?.buttons.length ? { templateButtons: rendered.buttons } : {}),
        },
      },
    });
  } catch (error) {
    console.warn('[chat] could not record automated message (non-fatal):', error);
  }
}
