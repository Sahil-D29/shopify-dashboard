/**
 * One-time: exchange every store's non-expiring Shopify offline token for an expiring
 * access + refresh token pair (Shopify requirement for public apps, deadline 2027-01-01).
 *
 *   npx tsx scripts/migrate-expiring-tokens.ts           # dry run: lists stores that would migrate
 *   npx tsx scripts/migrate-expiring-tokens.ts --apply   # performs the exchange
 *
 * After --apply the old tokens stop working for Admin API calls. The app must already be
 * deployed with expiring-token refresh (lib/shopify/expiring-token.ts) before running this.
 * A lost response can be recovered by re-running within 7 days (Shopify returns the same pair).
 */
import { config } from 'dotenv';

// Load env before importing prisma (it reads DATABASE_URL at import time).
config({ path: '.env.local' });
config();

async function main() {
  const { prisma } = await import('@/lib/prisma');
  const { PLACEHOLDER_TOKENS, migrateAllNonExpiringTokens } = await import('@/lib/shopify/expiring-token');
  try {
    const apply = process.argv.includes('--apply');
    const stores = await prisma.store.findMany({
      where: { refreshToken: null, accessToken: { notIn: PLACEHOLDER_TOKENS } },
      select: { shopifyDomain: true, storeName: true, isActive: true },
    });
    console.log(`${stores.length} store(s) still on non-expiring tokens:`);
    for (const s of stores) console.log(`  - ${s.shopifyDomain} (${s.storeName})${s.isActive ? '' : ' [inactive]'}`);
    if (!apply) {
      console.log('\nDry run. Re-run with --apply to migrate.');
      return;
    }
    const results = await migrateAllNonExpiringTokens();
    for (const r of results) console.log(`  ${r.migrated ? 'MIGRATED' : 'SKIPPED '} ${r.shop}${r.reason ? ` (${r.reason})` : ''}${r.error ? ` ERROR: ${r.error}` : ''}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
