export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { getTeamMembers, mentionHandle } from '@/lib/notifications/mentions';
import { requireStoreAccess } from '@/lib/tenant/api-helpers';

/**
 * GET /api/team/members
 * People a conversation can be assigned to: the store owner plus active members.
 */
export async function GET(request: NextRequest) {
  try {
    const storeId = await requireStoreAccess(request);
    const members = (await getTeamMembers(storeId)).map(m => ({ ...m, handle: mentionHandle(m) }));
    return NextResponse.json({ members });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load team members';
    const status = /unauthori|access/i.test(message) ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
