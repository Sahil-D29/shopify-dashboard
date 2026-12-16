export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { buildContactActivity } from '@/lib/contacts/activity';

/** GET /api/contacts/[id]/activity — the contact's timeline (events, journeys, campaigns, opt-ins). */
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  const { id } = await params;
  const contact = await prisma.contact.findFirst({
    where: { id, storeId },
    select: { id: true, phone: true, email: true, shopifyCustomerId: true },
  });
  if (!contact) return NextResponse.json({ error: 'Contact not found' }, { status: 404 });
  try {
    return NextResponse.json({ activity: await buildContactActivity(storeId, contact, 100) });
  } catch {
    return NextResponse.json({ error: 'Failed to load activity' }, { status: 500 });
  }
}
