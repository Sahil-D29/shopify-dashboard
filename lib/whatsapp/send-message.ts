import { replayDeliveryReceipt } from './delivery-receipts';
/**
 * Centralized WhatsApp message sender.
 * Sends messages via Meta Graph API AND creates Message records in Prisma.
 * Used by: chat, campaigns, journeys, auto-replies.
 */

import { fromStoredRef, keyBelongsToStore, getSignedUrl } from '@/lib/storage/r2';
import { prisma } from '@/lib/prisma';
import { resolveWhatsAppConfig, META_GRAPH_API_VERSION } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl } from './graph';
import { normalizePhone } from './normalize-phone';
import { prepareTemplateWithDefinition } from './template-send';
import { renderTemplateText } from './template-render';
import type { TemplateInput } from './template-payload';
import { configurationIssue, errorIssues, providerIssue, SendValidationError, type SendIssue } from './issues';
export type SendMessageType = 'text' | 'template' | 'image' | 'video' | 'document' | 'audio' | 'interactive';

export interface SendMessageOptions {
  storeId: string;
  contactId: string;
  conversationId: string;
  phone: string;
  type: SendMessageType;
  // Text message
  content?: string;
  // Template message
  templateName?: string;
  templateLanguage?: string;
  templateComponents?: unknown[];
  templateInput?: TemplateInput;
  // Media message
  mediaUrl?: string;
  mediaType?: string;
  caption?: string;
  /** Document file name shown to the customer. */
  fileName?: string;
  // Interactive message (reply buttons / list): the Graph API `interactive` object
  interactive?: Record<string, unknown>;
  /** Button labels shown under the message in Live Chat. */
  interactiveButtons?: string[];
  // Who sent it (user ID, null for system/auto)
  sentBy?: string | null;
}

export interface SendMessageResult {
  success: boolean;
  whatsappMessageId?: string;
  dbMessageId?: string;
  error?: string;
  issues?: SendIssue[];
}

/**
 * Send a WhatsApp message and record it in the database.
 */
export async function sendWhatsAppMessage(opts: SendMessageOptions): Promise<SendMessageResult> {
  const validation = await resolveWhatsAppConfig(opts.storeId);
  if (!validation.valid) {
    return { success: false, error: validation.error, issues: [configurationIssue(validation)] };
  }

  const config = validation.config;
  const formattedPhone = normalizePhone(opts.phone);

  if (!formattedPhone) {
    return { success: false, error: 'Invalid phone number' };
  }

  try {
    // Files in our storage ("r2:<key>") are sent to Meta as a short-lived signed link.
    let linkOpts = opts;
    const storedKey = fromStoredRef(opts.mediaUrl);
    if (storedKey) {
      if (!keyBelongsToStore(storedKey, opts.storeId)) return { success: false, error: 'This file does not belong to this store' };
      linkOpts = { ...opts, mediaUrl: await getSignedUrl(storedKey, 3600) };
    }

    // Build the message payload based on type
    const payload = buildMessagePayload(linkOpts, formattedPhone);
    let renderedTemplate: { text: string; buttons: string[] } | null = null;
    if (opts.type === 'template') {
      const prepared = await prepareTemplateWithDefinition(opts.storeId, {
        templateName: opts.templateName, templateLanguage: opts.templateLanguage,
        components: opts.templateComponents, ...opts.templateInput,
      });
      payload.template = prepared.payload;
      renderedTemplate = renderTemplateText(prepared.definition, prepared.payload);
    }

    // Send via Meta Graph API (appsecret_proof appended when app secret is set)
    const response = await fetch(
      graphUrl(`${META_GRAPH_API_VERSION}/${config.phoneNumberId}/messages`, config.accessToken),
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      }
    );

    const result = await response.json();

    if (!response.ok) {
      const sendIssue = providerIssue(result?.error);
      const errorMsg = sendIssue.message;

      // Still create message record with FAILED status
      const dbMessage = await prisma.message.create({
        data: {
          conversationId: opts.conversationId,
          contactId: opts.contactId,
          storeId: opts.storeId,
          direction: 'OUTBOUND',
          type: mapSendTypeToMessageType(opts.type),
          content: opts.content || opts.caption || '',
          mediaUrl: opts.mediaUrl || null,
          mediaType: opts.mediaType || null,
          templateName: opts.templateName || null,
          templateData: { issues: [sendIssue], components: opts.templateComponents ?? [] } as any,
          status: 'FAILED',
          sentBy: opts.sentBy || null,
          errorMessage: errorMsg,
        },
      });

      return { success: false, error: errorMsg, issues: [sendIssue], dbMessageId: dbMessage.id };
    }

    const whatsappMessageId = result?.messages?.[0]?.id || null;
    if (!whatsappMessageId) throw new SendValidationError([providerIssue(undefined)]);
    const messageContent = opts.content || opts.caption || renderedTemplate?.text || opts.templateName || '';
    const preview = messageContent.substring(0, 100);

    // Create message record in DB
    const dbMessage = await prisma.message.create({
      data: {
        conversationId: opts.conversationId,
        contactId: opts.contactId,
        storeId: opts.storeId,
        direction: 'OUTBOUND',
        type: mapSendTypeToMessageType(opts.type),
        content: messageContent,
        mediaUrl: opts.mediaUrl || null,
        mediaType: opts.mediaType || null,
        templateName: opts.templateName || null,
        templateData: opts.type === 'template' ? (payload.template as any) : null,
        whatsappMessageId,
        status: 'SENT',
        sentBy: opts.sentBy || null,
        ...(renderedTemplate?.buttons.length
          ? { metadata: { templateButtons: renderedTemplate.buttons } }
          : opts.interactiveButtons?.length
            ? { metadata: { templateButtons: opts.interactiveButtons, interactive: true } }
          : opts.fileName
            ? { metadata: { fileName: opts.fileName } }
            : {}),
      },
    });

    // Update conversation
    await prisma.conversation.update({
      where: { id: opts.conversationId },
      data: {
        lastMessageAt: new Date(),
        lastMessagePreview: preview,
        status: 'OPEN',
      },
    });

    // Update contact
    await prisma.contact.update({
      where: { id: opts.contactId },
      data: { lastMessageAt: new Date() },
    });

    // Record per-message markup cost
    try {
      const { recordMessageCost } = await import('@/lib/billing/message-cost');
      await recordMessageCost(dbMessage.id, opts.storeId);
    } catch (costError) {
      console.error('[sendWhatsAppMessage] Cost tracking error:', costError);
      // Don't fail the send if cost tracking fails
    }

    // An agent replied by hand: pause any chatbot talking to this contact.
    if (opts.sentBy) {
      try {
        const { pauseChatbotForContact } = await import('@/lib/chatbot/engine');
        await pauseChatbotForContact(opts.storeId, opts.contactId);
      } catch (pauseError) {
        console.error('[sendWhatsAppMessage] Chatbot pause error:', pauseError);
      }
    }

    if (whatsappMessageId) await replayDeliveryReceipt(whatsappMessageId, opts.storeId);
    return {
      success: true,
      whatsappMessageId: whatsappMessageId || undefined,
      dbMessageId: dbMessage.id,
    };
  } catch (error) {
    const issues = errorIssues(error);
    return { success: false, error: issues[0].message, issues };

  }
}

/**
 * Build Meta Graph API message payload
 */
function buildMessagePayload(opts: SendMessageOptions, formattedPhone: string): Record<string, unknown> {
  const base = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: formattedPhone,
  };

  switch (opts.type) {
    case 'text':
      return {
        ...base,
        type: 'text',
        text: {
          preview_url: true,
          body: opts.content || '',
        },
      };

    case 'template':
      return {
        ...base,
        type: 'template',
        template: {
          name: opts.templateName,
          language: { code: opts.templateLanguage || 'en' },
          components: opts.templateComponents || [],
        },
      };

    case 'image':
      return {
        ...base,
        type: 'image',
        image: {
          link: opts.mediaUrl,
          caption: opts.caption || undefined,
        },
      };

    case 'video':
      return {
        ...base,
        type: 'video',
        video: {
          link: opts.mediaUrl,
          caption: opts.caption || undefined,
        },
      };

    case 'document':
      return {
        ...base,
        type: 'document',
        document: {
          link: opts.mediaUrl,
          caption: opts.caption || undefined,
          filename: opts.fileName || undefined,
        },
      };

    case 'interactive':
      return {
        ...base,
        type: 'interactive',
        interactive: opts.interactive,
      };

    case 'audio':
      return {
        ...base,
        type: 'audio',
        audio: {
          link: opts.mediaUrl,
        },
      };

    default:
      return {
        ...base,
        type: 'text',
        text: { body: opts.content || '' },
      };
  }
}

/**
 * Map send type string to Prisma MessageType enum
 */
function mapSendTypeToMessageType(type: SendMessageType): 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'AUDIO' | 'TEMPLATE' | 'INTERACTIVE' {
  const map: Record<SendMessageType, 'TEXT' | 'IMAGE' | 'VIDEO' | 'DOCUMENT' | 'AUDIO' | 'TEMPLATE' | 'INTERACTIVE'> = {
    interactive: 'INTERACTIVE',
    text: 'TEXT',
    template: 'TEMPLATE',
    image: 'IMAGE',
    video: 'VIDEO',
    document: 'DOCUMENT',
    audio: 'AUDIO',
  };
  return map[type] || 'TEXT';
}
