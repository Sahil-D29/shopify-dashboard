export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { META_GRAPH_API_VERSION, resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl } from '@/lib/whatsapp/graph';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { STARTER_FOLLOW_UP_TEMPLATES } from '@/lib/whatsapp/starter-templates';

/**
 * Submit DorZa's ready-made follow-up (Utility) templates to the store's WhatsApp account, so
 * agents can reply to a customer after the 24h window closed. Templates that already exist are skipped.
 */
export async function POST(request: NextRequest) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });

  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) {
    return NextResponse.json({ error: 'Connect WhatsApp in Settings → WhatsApp first.' }, { status: 400 });
  }
  const { wabaId, accessToken } = resolved.config;
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  // Existing name+language pairs, so we never submit duplicates.
  const existing = new Set<string>();
  try {
    const listRes = await fetch(
      graphUrl(`${META_GRAPH_API_VERSION}/${wabaId}/message_templates`, accessToken, { fields: 'name,language', limit: '250' }),
      { headers, cache: 'no-store' },
    );
    const list = await listRes.json();
    for (const t of list?.data ?? []) existing.add(`${t.name}:${t.language}`);
  } catch {
    // If listing fails we still try to create; Meta rejects true duplicates itself.
  }

  const results: Array<{ name: string; language: string; ok: boolean; skipped?: boolean; error?: string }> = [];
  for (const template of STARTER_FOLLOW_UP_TEMPLATES) {
    if (existing.has(`${template.name}:${template.language}`)) {
      results.push({ name: template.name, language: template.language, ok: false, skipped: true });
      continue;
    }
    try {
      const res = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${wabaId}/message_templates`, accessToken), {
        method: 'POST',
        headers,
        body: JSON.stringify(template),
      });
      const data = await res.json();
      results.push(
        res.ok
          ? { name: template.name, language: template.language, ok: true }
          : { name: template.name, language: template.language, ok: false, error: data?.error?.error_user_msg || data?.error?.message },
      );
    } catch (error) {
      results.push({
        name: template.name,
        language: template.language,
        ok: false,
        error: error instanceof Error ? error.message : 'Request failed',
      });
    }
  }

  const failed = results.filter(r => !r.ok && !r.skipped);
  if (failed.length && failed.length === results.filter(r => !r.skipped).length) {
    return NextResponse.json({ error: `Meta rejected the templates: ${failed[0].error ?? 'unknown error'}`, results }, { status: 422 });
  }
  return NextResponse.json({ results });
}
