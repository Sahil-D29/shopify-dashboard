export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import { personPhone } from '@/lib/campaigns/audience';
import { audienceOf, type CampaignAudience } from '@/lib/campaigns/audience-definition';
import { resolveCampaignAudience, type ResolvedAudience } from '@/lib/campaigns/resolve-audience';
import type { AudiencePerson } from '@/lib/segments/data';
import { errorIssues } from '@/lib/whatsapp/issues';

const PAGE = 50;
const KEEP_FOR = 60_000;
/** The last few results, so paging and searching the people list doesn't count everyone again. */
const recent = new Map<string, { at: number; result: Promise<ResolvedAudience> }>();

function resolve(request: NextRequest, storeId: string, audience: CampaignAudience, reuse: boolean): Promise<ResolvedAudience> {
  const now = Date.now();
  for (const [key, entry] of recent) if (now - entry.at > KEEP_FOR) recent.delete(key);
  const key = `${storeId}:${JSON.stringify(audience)}`;
  const known = recent.get(key);
  if (reuse && known) return known.result;
  const result = getShopifyClientAsync(request).then(client => resolveCampaignAudience({ client, storeId, audience }));
  while (recent.size >= 10) recent.delete(recent.keys().next().value!);
  recent.set(key, { at: now, result });
  result.catch(() => { if (recent.get(key)?.result === result) recent.delete(key); });
  return result;
}

/** Who a campaign would message right now, as counts or as a list. Read-only: nothing is saved or sent. */
export async function POST(request: NextRequest) {
  try {
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Authorized store required' }, { status: 401 });
    const body = (await request.json().catch(() => ({}))) as {
      audience?: unknown; segmentIds?: string[]; people?: { page?: number; search?: string; show?: 'included' | 'left_out' };
    };
    const result = await resolve(request, storeId, audienceOf(body), Boolean(body.people));

    if (body.people) {
      const row = (reason?: string) => (person: AudiencePerson) => ({
        id: String(person.id), name: [person.first_name, person.last_name].filter(Boolean).join(' '), phone: personPhone(person) || person.phone || '', reason,
      });
      const rows = body.people.show === 'left_out'
        ? [
            ...result.excluded.map(row('Excluded')),
            ...result.alreadySent.map(row('Tried in the earlier campaign')),
            ...result.optedOut.map(row('Opted out')),
            ...result.noPhone.map(row('No valid number')),
            ...result.duplicates.map(row('Repeated number')),
            ...result.overLimit.map(row('Over the limit')),
          ]
        : result.recipients.map(row());
      const search = String(body.people.search ?? '').trim().toLowerCase();
      const digits = search.replace(/[\s+()-]/g, '');
      const found = search ? rows.filter(item => item.name.toLowerCase().includes(search) || (/^\d+$/.test(digits) && item.phone.includes(digits))) : rows;
      const page = Math.max(1, Math.floor(Number(body.people.page) || 1));
      return NextResponse.json({ total: found.length, page, pages: Math.max(1, Math.ceil(found.length / PAGE)), people: found.slice((page - 1) * PAGE, page * PAGE) });
    }

    return NextResponse.json({
      matched: result.matched,
      excluded: result.excluded.length,
      alreadySent: result.alreadySent.length,
      optedOut: result.optedOut.length,
      noPhone: result.noPhone.length,
      duplicates: result.duplicates.length,
      overLimit: result.overLimit.length,
      willSend: result.recipients.length,
    });
  } catch (error) {
    const issues = errorIssues(error);
    return NextResponse.json({ error: issues[0].message, issues }, { status: 422 });
  }
}
