import { prisma } from '@/lib/prisma';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';
import { recordWhatsAppConsent } from '@/lib/journey-engine/consent';

export const SHIPROCKET_CHECKOUT_CONSENT_SOURCE = 'shiprocket_checkout';

const isAliasPhone = (p?: string | null): boolean =>
  !!p && (p.startsWith('email:') || p.startsWith('nitro:'));

/**
 * A customer who entered their phone in the Shiprocket checkout is treated as
 * opted in to WhatsApp. Never overrides an explicit opt-out (STOP), and skips
 * contacts that are already opted in so each cart doesn't add an audit row.
 * Does not resume older suppressed enrollments — only new checkouts are messaged.
 */
export async function applyShiprocketCheckoutConsent(input: {
  storeId: string;
  contactId: string;
  capturedAt: Date;
  evidence?: Record<string, unknown>;
}): Promise<'granted' | 'skipped'> {
  const contact = await prisma.contact.findFirst({
    where: { id: input.contactId, storeId: input.storeId },
    select: { phone: true, email: true, optInStatus: true },
  });
  if (!contact?.phone || isAliasPhone(contact.phone)) return 'skipped';
  if (!isValidPhone(normalizePhone(contact.phone))) return 'skipped';
  if (contact.optInStatus === 'OPTED_IN' || contact.optInStatus === 'OPTED_OUT') return 'skipped';

  await recordWhatsAppConsent({
    storeId: input.storeId,
    contactId: input.contactId,
    phone: contact.phone,
    email: contact.email,
    granted: true,
    source: SHIPROCKET_CHECKOUT_CONSENT_SOURCE,
    capturedAt: input.capturedAt,
    evidence: input.evidence,
    resumeSuppressed: false,
  });
  return 'granted';
}
