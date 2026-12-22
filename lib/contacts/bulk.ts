import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { hasNoNumber } from '@/lib/journey-engine/consent';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

export interface BulkContact {
  id: string;
  phone: string;
  email: string | null;
  optInStatus: string;
}

const CHUNK = 1000;

/** Splits out contacts that can't be opted in because they have no usable number. */
export function splitOptInEligible<T extends BulkContact>(contacts: T[]) {
  const eligible = contacts.filter(c => !hasNoNumber(c.phone) && isValidPhone(c.phone));
  return { eligible, skipped: contacts.length - eligible.length };
}

/**
 * Marks contacts opted in or out from the dashboard, with a consent record for each saying who
 * did it. Set-based, so thousands take seconds. Doesn't resume held-back journey messages.
 */
export async function markConsent(storeId: string, contacts: BulkContact[], granted: boolean, userId: string) {
  const status = granted ? 'OPTED_IN' : 'OPTED_OUT';
  const changing = contacts.filter(c => c.optInStatus !== status);
  const at = new Date();
  const consent = JSON.stringify({
    whatsappConsent: { source: 'manual_dashboard', capturedAt: at.toISOString(), status: granted ? 'granted' : 'revoked' },
  });
  const column = granted ? Prisma.sql`"optInAt"` : Prisma.sql`"optOutAt"`;
  for (let i = 0; i < changing.length; i += CHUNK) {
    const chunk = changing.slice(i, i + CHUNK);
    await prisma.$transaction([
      prisma.$executeRaw`
        UPDATE "contacts" SET
          "optInStatus" = ${status}::"OptInStatus",
          ${column} = ${at},
          "updatedAt" = ${at},
          "metadata" = (CASE WHEN jsonb_typeof("metadata") = 'object' THEN "metadata" ELSE '{}'::jsonb END) || ${consent}::jsonb
        WHERE "storeId" = ${storeId} AND "id" = ANY(${chunk.map(c => c.id)}::text[])`,
      prisma.whatsAppConsentEvent.createMany({
        data: chunk.map(c => ({
          storeId,
          contactId: c.id,
          phone: hasNoNumber(c.phone) ? c.phone : normalizePhone(c.phone),
          email: c.email?.trim().toLowerCase() || null,
          status: granted ? 'GRANTED' : 'REVOKED',
          source: 'manual_dashboard',
          occurredAt: at,
          evidence: { markedBy: userId },
        })),
      }),
    ]);
  }
  return changing.length;
}

/** Adds or removes a tag, and returns how many contacts changed. */
export async function changeTag(storeId: string, ids: string[], tag: string, add: boolean) {
  const has = Prisma.sql`"tags" @> jsonb_build_array(${tag}::text)`;
  return add
    ? prisma.$executeRaw`
        UPDATE "contacts" SET
          "tags" = (CASE WHEN jsonb_typeof("tags") = 'array' THEN "tags" ELSE '[]'::jsonb END) || jsonb_build_array(${tag}::text),
          "updatedAt" = ${new Date()}
        WHERE "storeId" = ${storeId} AND "id" = ANY(${ids}::text[]) AND NOT ${has}`
    : prisma.$executeRaw`
        UPDATE "contacts" SET "tags" = "tags" - ${tag}::text, "updatedAt" = ${new Date()}
        WHERE "storeId" = ${storeId} AND "id" = ANY(${ids}::text[]) AND ${has}`;
}
