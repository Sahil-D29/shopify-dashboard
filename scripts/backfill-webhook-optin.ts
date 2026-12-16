/**
 * One-time backfill: contacts that arrived through checkout webhooks (Shiprocket / Nitro)
 * before automatic opt-in existed are still PENDING. Mark those with a real phone number
 * OPTED_IN with a consent record (source "webhook_checkout_backfill"). Opted-out contacts
 * and email/nitro alias "phones" are left alone. Old suppressed enrollments are NOT resumed.
 *
 *   npx tsx --env-file=.env.local scripts/backfill-webhook-optin.ts          # dry run
 *   npx tsx --env-file=.env.local scripts/backfill-webhook-optin.ts --apply
 */
import { prisma } from '@/lib/prisma';
import { recordWhatsAppConsent } from '@/lib/journey-engine/consent';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

const apply = process.argv.includes('--apply');

(async () => {
  const contacts = await prisma.contact.findMany({
    where: { source: 'WEBHOOK', optInStatus: 'PENDING' },
    select: { id: true, storeId: true, phone: true, email: true, createdAt: true },
  });
  const eligible = contacts.filter(c => {
    const p = c.phone ?? '';
    return p && !p.startsWith('email:') && !p.startsWith('nitro:') && isValidPhone(normalizePhone(p));
  });
  console.log(`PENDING webhook contacts: ${contacts.length}; with a real phone: ${eligible.length}`);
  if (!apply) { console.log('Dry run. Re-run with --apply to opt them in.'); process.exit(0); }

  let done = 0, failed = 0;
  const queue = [...eligible];
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      try {
        await recordWhatsAppConsent({
          storeId: c.storeId, contactId: c.id, phone: c.phone!, email: c.email, granted: true,
          source: 'webhook_checkout_backfill', capturedAt: c.createdAt,
          evidence: { reason: 'checkout webhook contacts are opted in automatically' },
          resumeSuppressed: false,
        });
        done++;
      } catch (err) {
        failed++;
        if (failed <= 5) console.warn('failed', c.id, (err as Error).message);
      }
      if ((done + failed) % 250 === 0) console.log(`…${done + failed}/${eligible.length}`);
    }
  }));
  console.log(`Opted in: ${done}; failed: ${failed}`);
  process.exit(0);
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
