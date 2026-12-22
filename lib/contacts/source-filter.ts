import { Prisma } from '@prisma/client';

/** Matches contacts that came from this source at all, not only the ones it created. */
export function contactSourceWhere(source: string): Prisma.ContactWhereInput {
  const first: Prisma.ContactWhereInput = { source: source as Prisma.ContactWhereInput['source'] };
  if (source === 'SHOPIFY') return { OR: [first, { shopifyCustomerId: { not: null } }] };
  if (source === 'WEBHOOK') return { OR: [first, { metadata: { path: ['webhookSources'], not: Prisma.DbNull } }] };
  return first;
}

export interface ContactFilters {
  search?: string;
  source?: string;
  optInStatus?: string;
  tag?: string;
}

/** The contacts a set of filters matches. Shared by the list, export and bulk actions so they always agree. */
export function contactsWhere(storeId: string, filters: ContactFilters): Prisma.ContactWhereInput {
  const where: Prisma.ContactWhereInput = { storeId };
  if (filters.search) {
    const contains = { contains: filters.search, mode: 'insensitive' as const };
    where.OR = [{ phone: contains }, { name: contains }, { email: contains }, { firstName: contains }, { lastName: contains }];
  }
  // AND, because search already uses the top-level OR.
  if (filters.source && filters.source !== 'ALL') where.AND = [contactSourceWhere(filters.source)];
  if (filters.optInStatus && filters.optInStatus !== 'ALL') where.optInStatus = filters.optInStatus as Prisma.ContactWhereInput['optInStatus'];
  if (filters.tag) where.tags = { array_contains: [filters.tag] };
  return where;
}
