export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { contactSourceWhere } from '@/lib/contacts/source-filter';
import { contactSources } from '@/lib/contacts/sources';
import { toCsv } from '@/lib/contacts/csv';
import { formatIST } from '@/lib/utils/ist';

/**
 * Export contacts as CSV. Columns match the import sample (phone, email, first_name, …,
 * whatsapp_opt_in, custom_*) so an export can be edited and imported back.
 *
 *   GET  /api/contacts/export?source=&optInStatus=&tag=&search=   → all matching contacts
 *   POST /api/contacts/export { ids: string[] }                    → only the selected contacts
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  return exportContacts(request, {
    optInStatus: searchParams.get('optInStatus') || '',
    source: searchParams.get('source') || '',
    tag: searchParams.get('tag') || '',
    search: searchParams.get('search') || '',
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body?.ids) ? body.ids.filter((id: unknown): id is string => typeof id === 'string') : [];
  if (!ids.length) return NextResponse.json({ error: 'Select at least one contact to export.' }, { status: 400 });
  return exportContacts(request, { ids });
}

async function exportContacts(
  request: NextRequest,
  filters: { ids?: string[]; optInStatus?: string; source?: string; tag?: string; search?: string },
) {
  try {
    const userContext = await getUserContext(request);
    if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });

    const where: Prisma.ContactWhereInput = { storeId };
    if (filters.ids?.length) where.id = { in: filters.ids };
    if (filters.optInStatus && filters.optInStatus !== 'ALL') where.optInStatus = filters.optInStatus as any;
    if (filters.source && filters.source !== 'ALL') where.AND = [contactSourceWhere(filters.source)];
    if (filters.tag) where.tags = { array_contains: [filters.tag] };
    if (filters.search) {
      where.OR = [
        { name: { contains: filters.search, mode: 'insensitive' } },
        { phone: { contains: filters.search } },
        { email: { contains: filters.search, mode: 'insensitive' } },
      ];
    }

    const contacts = await prisma.contact.findMany({ where, orderBy: { createdAt: 'desc' } });

    const customKeys = Array.from(
      new Set(contacts.flatMap(c => Object.keys((c.customFields as Record<string, unknown>) ?? {}))),
    ).sort();
    const header = [
      'phone', 'email', 'first_name', 'last_name', 'name', 'tags', 'whatsapp_opt_in',
      'opt_in_status', 'source', 'created_at_ist', 'opted_in_at_ist', ...customKeys,
    ];
    const rows = contacts.map(c => {
      const custom = (c.customFields as Record<string, unknown>) ?? {};
      const phone = c.phone?.startsWith('email:') || c.phone?.startsWith('nitro:') ? '' : c.phone ?? '';
      return [
        phone && /^\d+$/.test(phone) ? `+${phone}` : phone,
        c.email ?? '',
        c.firstName ?? '',
        c.lastName ?? '',
        c.name ?? '',
        Array.isArray(c.tags) ? (c.tags as string[]).join(';') : '',
        c.optInStatus === 'OPTED_IN' ? 'yes' : c.optInStatus === 'OPTED_OUT' ? 'no' : '',
        c.optInStatus,
        contactSources(c).map(s => s.label).join(' + '),
        formatIST(c.createdAt),
        c.optInAt ? formatIST(c.optInAt) : '',
        ...customKeys.map(k => (custom[k] == null ? '' : typeof custom[k] === 'object' ? JSON.stringify(custom[k]) : String(custom[k]))),
      ];
    });

    const stamp = formatIST(new Date(), { filename: true });
    return new NextResponse('﻿' + toCsv([header, ...rows]), {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="contacts-${filters.ids?.length ? 'selected' : 'all'}-${stamp}.csv"`,
      },
    });
  } catch (error) {
    console.error('[Contacts Export] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to export contacts' },
      { status: 500 },
    );
  }
}
