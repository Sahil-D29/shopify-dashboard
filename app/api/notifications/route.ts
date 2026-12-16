export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getUserContext } from '@/lib/user-context';

/** GET: my latest notifications + unread count. POST { ids?: string[] } marks them (or all) read. */
export async function GET(request: NextRequest) {
  const user = await getUserContext(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const [items, unread] = await Promise.all([
    prisma.userNotification.findMany({ where: { userId: user.userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.userNotification.count({ where: { userId: user.userId, readAt: null } }),
  ]);
  return NextResponse.json({ items, unread });
}

export async function POST(request: NextRequest) {
  const user = await getUserContext(request);
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body?.ids) ? body.ids.filter((x: unknown) => typeof x === 'string') : null;
  await prisma.userNotification.updateMany({
    where: { userId: user.userId, readAt: null, ...(ids ? { id: { in: ids } } : {}) },
    data: { readAt: new Date() },
  });
  return NextResponse.json({ success: true });
}
