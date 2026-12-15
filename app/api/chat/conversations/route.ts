export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';

export async function GET(request: NextRequest) {
  const userContext = await getUserContext(request);
  if (!userContext) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const storeId = await getCurrentStoreId(request);
  if (!storeId) {
    return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  }

  const { searchParams } = new URL(request.url);
  const status = searchParams.get('status');
  const assignedTo = searchParams.get('assignedTo');
  const search = searchParams.get('search');
  const page = parseInt(searchParams.get('page') || '1', 10);
  const limit = parseInt(searchParams.get('limit') || '20', 10);
  const skip = (page - 1) * limit;

  try {
    const where: any = { storeId };

    // Default: exclude CLOSED conversations unless explicitly requested
    if (status) {
      where.status = status;
    } else {
      where.status = { not: 'CLOSED' };
    }

    // Assignee: ME = the signed-in user, UNASSIGNED = nobody, otherwise a user id.
    if (assignedTo === 'ME') where.assignedTo = userContext.userId;
    else if (assignedTo === 'UNASSIGNED') where.assignedTo = null;
    else if (assignedTo) where.assignedTo = assignedTo;

    if (searchParams.get('unread') === 'true') where.unreadCount = { gt: 0 };

    const and: any[] = [];
    const contactWhere: any = {};
    const optIn = searchParams.get('optIn');
    if (optIn && ['OPTED_IN', 'OPTED_OUT', 'PENDING', 'NOT_SET'].includes(optIn)) contactWhere.optInStatus = optIn;
    const tag = searchParams.get('tag');
    if (tag) contactWhere.tags = { has: tag };

    if (search) {
      contactWhere.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }
    if (Object.keys(contactWhere).length) where.contact = contactWhere;

    // Last activity window on the conversation.
    const DAY = 24 * 60 * 60 * 1000;
    const since = searchParams.get('since');
    const sinceDays = since === 'today' ? 1 : since === '7d' ? 7 : since === '30d' ? 30 : 0;
    if (sinceDays) where.lastMessageAt = { gte: new Date(Date.now() - sinceDays * DAY) };

    // 24h WhatsApp service window: open = customer wrote in the last 24h (free-form replies allowed).
    const windowFilter = searchParams.get('window');
    if (windowFilter === 'open' || windowFilter === 'closed') {
      const recentInbound = { some: { direction: 'INBOUND', createdAt: { gte: new Date(Date.now() - DAY) } } };
      and.push(windowFilter === 'open' ? { messages: recentInbound } : { NOT: { messages: recentInbound } });
    }

    // Conversations that received automated messages from a journey or campaign.
    const source = searchParams.get('source');
    if (source === 'journey' || source === 'campaign') {
      and.push({ messages: { some: { metadata: { path: ['source'], equals: source } } } });
    }
    if (and.length) where.AND = and;

    const sort = searchParams.get('sort');
    const orderBy: any =
      sort === 'oldest' ? [{ lastMessageAt: 'asc' }]
      : sort === 'unread' ? [{ unreadCount: 'desc' }, { lastMessageAt: 'desc' }]
      : [{ lastMessageAt: 'desc' }];

    const [conversations, total] = await Promise.all([
      prisma.conversation.findMany({
        where,
        include: {
          contact: {
            select: {
              id: true,
              phone: true,
              name: true,
              firstName: true,
              lastName: true,
              avatarUrl: true,
              tags: true,
              email: true,
              optInStatus: true,
            },
          },
          assignedUser: {
            select: {
              id: true,
              name: true,
              email: true,
            },
          },
          _count: {
            select: { messages: true },
          },
        },
        orderBy,
        skip,
        take: limit,
      }),
      prisma.conversation.count({ where }),
    ]);

    return NextResponse.json({
      conversations,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Error fetching conversations:', error);
    return NextResponse.json({ error: 'Failed to fetch conversations' }, { status: 500 });
  }
}
