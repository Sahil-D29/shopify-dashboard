/**
 * One-time: set Store.installSource for stores created before the column existed.
 *   shopify_app  — installed through our App Store OAuth flow (refresh token or our app's granted scopes)
 *   custom_token — real *.myshopify.com store connected with a pasted Admin API token
 *   whatsapp     — placeholder store from WhatsApp signup (default-*, *.placeholder.io)
 * Dry run by default; pass --apply to write.
 *   npx tsx --env-file=.env.local scripts/backfill-install-source.ts [--apply]
 */
import { prisma } from '@/lib/prisma';
import { looksLikeAppStoreInstall } from '@/lib/shopify-billing';

async function main() {
  const apply = process.argv.includes('--apply');
  const stores = await prisma.store.findMany({
    where: { installSource: null },
    select: { id: true, shopifyDomain: true, storeName: true, refreshToken: true, accessToken: true, scope: true },
  });
  const plan = stores.map(s => {
    const d = s.shopifyDomain || '';
    const real = d.endsWith('.myshopify.com') && !d.startsWith('default-');
    const source = real ? (looksLikeAppStoreInstall(s) ? 'shopify_app' : 'custom_token') : 'whatsapp';
    return { ...s, source };
  });
  for (const p of plan) console.log(`${p.source.padEnd(13)} ${p.shopifyDomain} (${p.storeName})`);
  if (!apply) {
    console.log(`\nDry run: ${plan.length} store(s). Re-run with --apply to write.`);
    return;
  }
  for (const p of plan) {
    await prisma.store.update({ where: { id: p.id }, data: { installSource: p.source } });
  }
  console.log(`\nUpdated ${plan.length} store(s).`);
}

main().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
