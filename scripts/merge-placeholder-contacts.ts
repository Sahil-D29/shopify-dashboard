/**
 * Merges webhook contacts that have no phone number (phone is an "email:" / "nitro:" key) into
 * the one contact in the same store with the same email and a real number. Entries matching
 * several numbers, or opted out, are left alone. An opt-in is moved to the real contact unless
 * that contact opted out. Writes a full backup to data/ (git-ignored) before changing anything.
 *
 *   npx tsx scripts/merge-placeholder-contacts.ts <storeId>          # dry run
 *   npx tsx scripts/merge-placeholder-contacts.ts <storeId> --apply
 */
import fs from 'fs';
import { prisma } from '../lib/prisma';
import { isValidPhone } from '../lib/whatsapp/normalize-phone';

const storeId = process.argv[2];
const apply = process.argv.includes('--apply');
const log = (...args: unknown[]) => console.log('[merge]', ...args);
const isPlaceholder = (phone: string) => /^(email|nitro):/.test(phone);
const obj = (value: unknown): Record<string, any> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as any) : {});
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

// Tables that hold a contact id and can simply point at the real contact instead.
const MOVABLE = [
  ['whatsAppConsentEvent', 'contactId'], ['webhookEvent', 'contactId'], ['internalNote', 'contactId'],
  ['whatsAppFlowResponse', 'contactId'], ['mediaAsset', 'contactId'], ['trackedLink', 'contactId'],
  ['storefrontEvent', 'customerId'],
] as const;
// Anything here needs its own merge rules, so such a contact is skipped instead.
const BLOCKING = [
  ['conversation', 'contactId'], ['message', 'contactId'], ['chatbotSession', 'contactId'],
  ['campaignLog', 'customerId'], ['journeyEnrollment', 'customerId'], ['journeyLog', 'customerId'],
  ['journeyEventEvaluation', 'customerId'], ['journeyEnrollmentDoc', 'customerId'],
] as const;

async function main() {
  if (!storeId) throw new Error('Pass a store id');
  const contacts = await prisma.contact.findMany({ where: { storeId, email: { not: null } } });
  const real = new Map<string, typeof contacts>();
  for (const c of contacts) {
    if (isPlaceholder(c.phone)) continue;
    const key = c.email!.toLowerCase();
    real.set(key, [...(real.get(key) ?? []), c]);
  }
  const skipped: Record<string, number> = {};
  const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
  let pairs = contacts.filter(c => isPlaceholder(c.phone)).flatMap(from => {
    const matches = real.get(from.email!.toLowerCase()) ?? [];
    if (!matches.length) return skip('no matching contact'), [];
    if (matches.length > 1) return skip('matches several numbers'), [];
    if (!isValidPhone(matches[0].phone)) return skip('matching contact has no usable number'), [];
    if (from.optInStatus === 'OPTED_OUT') return skip('opted out'), [];
    return [{ from, to: matches[0] }];
  });

  const ids = pairs.map(p => p.from.id);
  const blocked = new Set<string>();
  for (const [model, field] of BLOCKING) {
    const rows: any[] = await (prisma as any)[model].findMany({ where: { [field]: { in: ids } }, select: { [field]: true } });
    if (rows.length) log('needs its own merge:', model, rows.length);
    rows.forEach(r => blocked.add(r[field]));
  }
  const groups = await prisma.contactGroup.findMany({ where: { storeId }, select: { id: true, contactIds: true } });
  for (const id of groups.flatMap(g => list(g.contactIds) as string[])) if (ids.includes(id)) blocked.add(id);
  if (blocked.size) skipped['has activity'] = blocked.size;
  pairs = pairs.filter(p => !blocked.has(p.from.id));

  const linked: Record<string, Record<string, string>[]> = {};
  for (const [model, field] of MOVABLE) linked[model] = await (prisma as any)[model].findMany({ where: { [field]: { in: pairs.map(p => p.from.id) } }, select: { id: true, [field]: true } });

  const optIns = pairs.filter(p => p.from.optInStatus === 'OPTED_IN' && !['OPTED_IN', 'OPTED_OUT'].includes(p.to.optInStatus));
  const events = await prisma.whatsAppConsentEvent.findMany({ where: { contactId: { in: optIns.map(p => p.from.id) }, status: 'GRANTED' }, select: { contactId: true, phone: true } });
  const forRealNumber = optIns.filter(p => events.some(e => e.contactId === p.from.id && e.phone === p.to.phone)).length;
  log('to merge', pairs.length, '| real contacts involved', new Set(pairs.map(p => p.to.id)).size, '| skipped', JSON.stringify(skipped));
  log('opt-ins to move', optIns.length, '| recorded for the real number', forRealNumber);
  log('linked records to move', JSON.stringify(Object.fromEntries(Object.entries(linked).map(([k, v]) => [k, v.length]))));
  if (!apply) return log('dry run, nothing changed');

  const file = `data/contact-merge-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(file, JSON.stringify({ storeId, pairs, linked }));
  if (JSON.parse(fs.readFileSync(file, 'utf8')).pairs.length !== pairs.length) throw new Error('Backup is incomplete');
  log('backup written', file);

  // One real contact at a time, so two placeholders for the same person don't overwrite each other.
  const byReal = [...Map.groupBy(pairs, p => p.to.id).values()];
  let merged = 0;
  let failed = 0;
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (let group = byReal.shift(); group; group = byReal.shift()) {
      for (const pair of group) {
        try {
          await prisma.$transaction(async tx => {
            const from = await tx.contact.findUnique({ where: { id: pair.from.id } });
            const to = await tx.contact.findUnique({ where: { id: pair.to.id } });
            if (!from || !to || !isPlaceholder(from.phone)) throw new Error('changed since the check');
            const moveOptIn = from.optInStatus === 'OPTED_IN' && !['OPTED_IN', 'OPTED_OUT'].includes(to.optInStatus);
            const [a, b] = [obj(from.metadata), obj(to.metadata)];
            const metadata = {
              ...a, ...b,
              ...(moveOptIn && a.whatsappConsent ? { whatsappConsent: a.whatsappConsent } : {}),
              ...(a.webhookSources || b.webhookSources ? { webhookSources: { ...obj(a.webhookSources), ...obj(b.webhookSources) } } : {}),
            };
            const first = from.createdAt < to.createdAt ? from : to;
            for (const [model, field] of MOVABLE) await (tx as any)[model].updateMany({ where: { [field]: from.id }, data: { [field]: to.id } });
            await tx.contact.update({
              where: { id: to.id },
              data: {
                name: to.name || from.name,
                firstName: to.firstName || from.firstName,
                lastName: to.lastName || from.lastName,
                shopifyCustomerId: to.shopifyCustomerId || from.shopifyCustomerId,
                tags: [...new Set([...list(to.tags), ...list(from.tags)])] as any,
                customFields: { ...obj(from.customFields), ...obj(to.customFields) },
                metadata,
                source: first.source,
                createdAt: first.createdAt,
                ...(moveOptIn ? { optInStatus: 'OPTED_IN' as const, optInAt: from.optInAt } : {}),
              },
            });
            await tx.contact.delete({ where: { id: from.id } });
          }, { timeout: 20_000, maxWait: 20_000 });
          merged++;
        } catch (error) {
          failed++;
          if (failed <= 5) log('failed', pair.from.id, error instanceof Error ? error.message.slice(-200) : error);
        }
      }
    }
  }));
  log('merged', merged, '| failed', failed);
}

main().then(() => prisma.$disconnect()).then(() => process.exit(0)).catch(error => {
  log('ERR', error instanceof Error ? error.message.slice(-400) : error);
  process.exit(1);
});
