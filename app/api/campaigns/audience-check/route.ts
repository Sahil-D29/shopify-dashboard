export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import { resolveSegmentCustomers } from '@/lib/segments/resolve-customers';
import { loadOptedOutPhones, splitAudience } from '@/lib/campaigns/audience';
import { errorIssues } from '@/lib/whatsapp/issues';

/** Who a campaign would message right now. Read-only: nothing is saved or sent. */
export async function POST(request: NextRequest) {
  try {
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Authorized store required' }, { status: 401 });
    const body = (await request.json().catch(() => ({}))) as { segmentIds?: unknown };
    const segmentIds = Array.isArray(body.segmentIds) ? body.segmentIds.filter((id): id is string => typeof id === 'string') : [];
    if (!segmentIds.length) return NextResponse.json({ error: 'Select at least one segment' }, { status: 400 });
    const client = await getShopifyClientAsync(request);
    const people = await resolveSegmentCustomers({ client, storeId, segmentIds });
    const split = splitAudience(people, await loadOptedOutPhones(storeId));
    return NextResponse.json({
      matched: people.length,
      willSend: split.recipients.length,
      optedOut: split.optedOut,
      noPhone: split.invalidPhone.length,
      duplicates: split.duplicates,
    });
  } catch (error) {
    const issues = errorIssues(error);
    return NextResponse.json({ error: issues[0].message, issues }, { status: 422 });
  }
}
