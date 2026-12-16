export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { sendWhatsAppMessage } from '@/lib/whatsapp/send-message';
import { normalizePhone, isValidPhone } from '@/lib/whatsapp/normalize-phone';
import type { TemplateInput } from '@/lib/whatsapp/template-payload';

/**
 * Send an approved template to ONE customer from Live Chat — used when the 24h window is
 * closed, and to start a new chat. Target either an existing contact (`contactId`) or any
 * number (`phone`, creates the contact if needed).
 *
 * Body: { contactId? | phone?, name?, templateName, templateLanguage,
 *         variables?: { "body.1": "...", "header.1": "..." }, mediaUrl?, buttonActions?: { "0": "suffix" } }
 */
export async function POST(request: NextRequest) {
  try {
    const userContext = await getUserContext(request);
    if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });

    const body = await request.json();
    const { contactId, phone, name, templateName, templateLanguage, variables, mediaUrl, buttonActions } = body ?? {};

    if (!templateName) return NextResponse.json({ error: 'Choose a template' }, { status: 400 });
    if (!contactId && !phone) return NextResponse.json({ error: 'Choose a contact or enter a phone number' }, { status: 400 });

    // Resolve the contact (existing, or by phone — creating it for a brand-new customer).
    let contact = contactId ? await prisma.contact.findFirst({ where: { id: contactId, storeId } }) : null;
    if (!contact && phone) {
      const normalized = normalizePhone(String(phone));
      if (!normalized || !isValidPhone(normalized)) {
        return NextResponse.json({ error: 'Enter a valid WhatsApp number with country code' }, { status: 400 });
      }
      contact =
        (await prisma.contact.findFirst({ where: { storeId, phone: { in: [normalized, `+${normalized}`] } } })) ??
        (await prisma.contact.create({
          data: {
            storeId,
            phone: normalized,
            name: typeof name === 'string' && name.trim() ? name.trim() : null,
            source: 'MANUAL',
            optInStatus: 'NOT_SET',
            tags: [],
            customFields: {},
          },
        }));
    }
    if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
    if (contact.optInStatus === 'OPTED_OUT') {
      return NextResponse.json({ error: 'This customer opted out of WhatsApp messages' }, { status: 409 });
    }

    const conversation =
      (await prisma.conversation.findFirst({ where: { contactId: contact.id, storeId } })) ??
      (await prisma.conversation.create({ data: { storeId, contactId: contact.id, status: 'OPEN' } }));

    const templateInput: TemplateInput = {
      templateName,
      templateLanguage: templateLanguage || undefined,
      variables: variables && typeof variables === 'object' ? variables : undefined,
      mediaUrl: typeof mediaUrl === 'string' && mediaUrl ? mediaUrl : undefined,
      buttonActions: buttonActions && typeof buttonActions === 'object' ? buttonActions : undefined,
    };

    const result = await sendWhatsAppMessage({
      storeId,
      contactId: contact.id,
      conversationId: conversation.id,
      phone: contact.phone,
      type: 'template',
      templateName,
      templateLanguage: templateLanguage || 'en',
      templateInput,
      sentBy: userContext.userId,
    });

    if (!result.success) {
      return NextResponse.json(
        { error: result.error || 'Failed to send template', issues: result.issues, conversationId: conversation.id },
        { status: 422 },
      );
    }

    await prisma.conversation.update({
      where: { id: conversation.id },
      data: { lastMessageAt: new Date(), status: 'OPEN' },
    });

    return NextResponse.json({ ...result, conversationId: conversation.id, contactId: contact.id }, { status: 201 });
  } catch (error) {
    console.error('[SendTemplate POST] Error:', error);
    return NextResponse.json({ error: 'Failed to send template message' }, { status: 500 });
  }
}
