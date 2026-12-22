import { Prisma } from '@prisma/client';

/** Matches contacts that came from this source at all, not only the ones it created. */
export function contactSourceWhere(source: string): Prisma.ContactWhereInput {
  const first: Prisma.ContactWhereInput = { source: source as Prisma.ContactWhereInput['source'] };
  if (source === 'SHOPIFY') return { OR: [first, { shopifyCustomerId: { not: null } }] };
  if (source === 'WEBHOOK') return { OR: [first, { metadata: { path: ['webhookSources'], not: Prisma.DbNull } }] };
  return first;
}
