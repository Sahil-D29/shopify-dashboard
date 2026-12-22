import { prisma } from '@/lib/prisma';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';
import crypto from 'crypto';

interface JourneyRecipient {
  id: string;
  phone?: string | null;
  email?: string | null;
}

/** Contacts saved before a number was known have a key such as "email:…" in place of the phone. */
export const hasNoNumber = (phone: string) => /^(email:|nitro:|shopify_)/.test(phone);

interface RecipientCandidate {
  id: string;
  phone: string;
  optInStatus: string;
  shopifyCustomerId: string | null;
}

/**
 * Who a journey may message for this customer, or null for nobody.
 *
 * The customer's own number decides: if we know it and it isn't opted in, nobody is messaged.
 * Someone else with the same email is never used in its place. Email only counts when there is
 * no phone to go by and it belongs to a single number.
 */
export function pickOptedInRecipient<T extends RecipientCandidate>(candidates: T[], recipient: JourneyRecipient): T | null {
  const reachable = candidates.filter(c => !hasNoNumber(c.phone) && isValidPhone(c.phone));
  const optedIn = (matches: T[]) =>
    matches.some(c => c.optInStatus === 'OPTED_OUT') ? null : matches.find(c => c.optInStatus === 'OPTED_IN') ?? null;

  const phone = normalizePhone(recipient.phone ?? '');
  const sameNumber = phone ? reachable.filter(c => normalizePhone(c.phone) === phone) : [];
  if (sameNumber.length) return optedIn(sameNumber);

  const sameCustomer = reachable.filter(c => c.id === recipient.id || c.shopifyCustomerId === recipient.id);
  if (sameCustomer.length) return optedIn(sameCustomer);

  if (phone || new Set(reachable.map(c => normalizePhone(c.phone))).size !== 1) return null;
  return optedIn(reachable);
}

export async function resolveOptedInWhatsAppRecipient(storeId: string, recipient: JourneyRecipient) {
  const phone = normalizePhone(recipient.phone ?? '');
  const candidates = await prisma.contact.findMany({
    where: {
      storeId,
      OR: [
        { id: recipient.id },
        { shopifyCustomerId: recipient.id },
        ...(phone ? [{ phone: { in: [...new Set([phone, `+${phone}`, recipient.phone!])] } }] : []),
        ...(!phone && recipient.email ? [{ email: recipient.email }] : []),
      ],
    },
    select: { id: true, phone: true, email: true, name: true, optInStatus: true, shopifyCustomerId: true },
  });
  const contact = pickOptedInRecipient(candidates, recipient);
  if (!contact) return null;
  return {
    id: contact.id,
    phone: contact.phone,
    email: contact.email,
    first_name: contact.name,
  };
}

export interface RecordWhatsAppConsentInput {
  storeId: string;
  contactId?: string | null;
  phone: string;
  email?: string | null;
  granted: boolean;
  source: string;
  capturedAt: Date;
  wordingVersion?: string | null;
  evidence?: Record<string, unknown>;
  /** Resume the latest consent-suppressed enrollment (last 24h). Defaults to true. */
  resumeSuppressed?: boolean;
}

const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? {}));

function sameRecipient(data: Record<string, any>, contactId: string, phone: string, email?: string | null) {
  return data.customerId === contactId ||
    normalizePhone(String(data.customerPhone ?? '')) === phone ||
    Boolean(email && String(data.customerEmail ?? '').toLowerCase() === email.toLowerCase());
}

async function resumeLatestConsentSuppressedEnrollment(storeId: string, contactId: string, phone: string, email?: string | null) {
  const journeys = await prisma.journeyDoc.findMany({
    where: { storeId, status: 'ACTIVE' },
    select: { id: true },
  });
  if (!journeys.length) return;
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const candidates = await prisma.journeyEnrollmentDoc.findMany({
    where: {
      journeyId: { in: journeys.map(item => item.id) },
      status: 'suppressed',
      enteredAt: { gte: cutoff },
    },
    orderBy: { enteredAt: 'desc' },
    take: 100,
  });
  const match = candidates.find(item => {
    const data = item.data as Record<string, any>;
    return data.exitReason === 'consent_required' && sameRecipient(data, contactId, phone, email);
  });
  if (!match) return;
  const data = match.data as Record<string, any>;
  const nodeId = typeof data.currentNodeId === 'string' ? data.currentNodeId : '';
  if (!nodeId) return;
  const now = new Date();
  const updated: Record<string, any> = {
    ...data,
    status: 'active',
    completedAt: null,
    lastActivityAt: now.toISOString(),
    metadata: { ...(data.metadata ?? {}), resumedAfterConsentAt: now.toISOString() },
  };
  delete updated.exitReason;
  const scheduleId = `consent:${match.id}:${nodeId}`;
  await prisma.$transaction(async tx => {
    const claimed = await tx.journeyEnrollmentDoc.updateMany({
      where: { id: match.id, status: 'suppressed' },
      data: { status: 'active', data: json(updated) },
    });
    if (!claimed.count) return;
    const schedule = {
      id: scheduleId,
      journeyId: match.journeyId,
      enrollmentId: match.id,
      nodeId,
      resumeAt: now.toISOString(),
      status: 'pending',
      createdAt: now.toISOString(),
      metadata: { kind: 'retry', reason: 'consent_confirmed' },
    };
    await tx.journeyScheduleDoc.upsert({
      where: { id: scheduleId },
      create: {
        id: scheduleId,
        journeyId: match.journeyId,
        enrollmentId: match.id,
        nodeId,
        status: 'pending',
        resumeAt: now,
        data: json(schedule),
      },
      update: { status: 'pending', resumeAt: now, data: json(schedule) },
    });
    await tx.journeyActivityDoc.create({
      data: {
        id: crypto.randomUUID(),
        enrollmentId: match.id,
        data: {
          id: crypto.randomUUID(),
          enrollmentId: match.id,
          timestamp: now.toISOString(),
          eventType: 'consent_confirmed',
          data: { nodeId, source: 'explicit_customer_action' },
        },
      },
    });
  });
}

/**
 * The contact a consent belongs to. Consent is for one number, so a contact with a different
 * number never matches, even with the same email: people who share an email would otherwise get
 * each other's opt-ins and opt-outs. Without a match on the number, a contact that has no number
 * yet is used.
 */
export function pickConsentContact<T extends { id: string; phone: string }>(candidates: T[], phone: string, contactId?: string | null): T | null {
  const preferred = [...candidates].sort((a, b) => Number(b.id === contactId) - Number(a.id === contactId));
  return preferred.find(c => !hasNoNumber(c.phone) && normalizePhone(c.phone) === phone)
    ?? preferred.find(c => hasNoNumber(c.phone))
    ?? null;
}

export async function recordWhatsAppConsent(input: RecordWhatsAppConsentInput) {
  const phone = normalizePhone(input.phone);
  if (!isValidPhone(phone)) throw new Error('A valid WhatsApp phone number is required');
  if (!input.source.trim()) throw new Error('A consent source is required');
  if (!Number.isFinite(input.capturedAt.getTime())) throw new Error('A valid consent timestamp is required');
  const email = input.email?.trim().toLowerCase() || null;

  const result = await prisma.$transaction(async tx => {
    const candidates = await tx.contact.findMany({
      where: {
        storeId: input.storeId,
        OR: [
          ...(input.contactId ? [{ id: input.contactId }] : []),
          { phone: { in: [...new Set([phone, `+${phone}`, input.phone])] } },
          ...(email ? [{ email }] : []),
        ],
      },
    });
    const contact = pickConsentContact(candidates, phone, input.contactId);
    const currentAt = input.granted ? contact?.optOutAt : contact?.optInAt;
    const isCurrent = !currentAt || input.capturedAt >= currentAt;
    const consent = {
      source: input.source,
      capturedAt: input.capturedAt.toISOString(),
      wordingVersion: input.wordingVersion ?? undefined,
      status: input.granted ? 'granted' : 'revoked',
    };
    const metadata = { ...((contact?.metadata as Record<string, unknown> | null) ?? {}), whatsappConsent: consent };
    const saved = contact
      ? await tx.contact.update({
          where: { id: contact.id },
          data: {
            ...(email && !contact.email ? { email } : {}),
            ...(hasNoNumber(contact.phone) ? { phone } : {}),
            ...(isCurrent ? {
              optInStatus: input.granted ? 'OPTED_IN' : 'OPTED_OUT',
              ...(input.granted ? { optInAt: input.capturedAt } : { optOutAt: input.capturedAt }),
              metadata: json(metadata),
            } : {}),
          },
        })
      : await tx.contact.create({
          data: {
            storeId: input.storeId,
            phone,
            email,
            source: 'WEBHOOK',
            optInStatus: input.granted ? 'OPTED_IN' : 'OPTED_OUT',
            ...(input.granted ? { optInAt: input.capturedAt } : { optOutAt: input.capturedAt }),
            metadata: json(metadata),
          },
        });
    await tx.whatsAppConsentEvent.create({
      data: {
        storeId: input.storeId,
        contactId: saved.id,
        phone,
        email,
        status: input.granted ? 'GRANTED' : 'REVOKED',
        source: input.source,
        wordingVersion: input.wordingVersion ?? null,
        occurredAt: input.capturedAt,
        evidence: json(input.evidence),
      },
    });
    return { contact: saved, applied: isCurrent };
  });

  if (input.granted && result.applied && input.resumeSuppressed !== false) {
    await resumeLatestConsentSuppressedEnrollment(input.storeId, result.contact.id, phone, email);
  }
  return result;
}
