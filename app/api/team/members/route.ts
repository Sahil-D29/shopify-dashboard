export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { requireStoreAccess } from '@/lib/tenant/api-helpers';

/**
 * GET /api/team/members
 * People a conversation can be assigned to: the store owner plus active members.
 */
export async function GET(request: NextRequest) {
  try {
    const storeId = await requireStoreAccess(request);
    const store = await prisma.store.findUnique({
      where: { id: storeId },
      select: {
        owner: { select: { id: true, name: true, email: true } },
        members: {
          where: { status: 'ACTIVE' },
          select: { user: { select: { id: true, name: true, email: true } } },
        },
      },
    });
    if (!store) return NextResponse.json({ members: [] });

    const seen = new Set<string>();
    const members = [store.owner, ...store.members.map(m => m.user)]
      .filter(user => user && !seen.has(user.id) && seen.add(user.id))
      .map(user => ({ id: user.id, name: user.name || user.email, email: user.email }));
    return NextResponse.json({ members });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to load team members';
    const status = /unauthori|access/i.test(message) ? 403 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
