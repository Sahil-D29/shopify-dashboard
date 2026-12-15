export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { runShopifyTokenCheck } from '@/jobs/shopify-token.worker';
import { verifyCronSecret } from '@/lib/cron-auth';
import { migrateAllNonExpiringTokens } from '@/lib/shopify/expiring-token';

export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const authError = verifyCronSecret(req);
  if (authError) return authError;

  try {
    // Exchange any remaining non-expiring offline tokens (Shopify requirement from 2027-01-01).
    // Runs here because tokens are encrypted with the production key. Already-migrated stores are skipped.
    const migration = await migrateAllNonExpiringTokens({ activeOnly: true }).catch(error => [{ shop: '*', migrated: false, error: error instanceof Error ? error.message : String(error) }]);
    const result = await runShopifyTokenCheck();
    return NextResponse.json({ ok: true, ...result, tokenMigration: migration });
  } catch (error) {
    console.error('Shopify token check error:', error);
    return NextResponse.json(
      { ok: false, error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}
