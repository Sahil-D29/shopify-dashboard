export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { changeTag, markConsent, splitOptInEligible } from '@/lib/contacts/bulk';
import { contactsWhere, type ContactFilters } from '@/lib/contacts/source-filter';

type BulkAction = 'tag' | 'untag' | 'delete' | 'opt_out' | 'opt_in';

interface BulkRequestBody {
  action: BulkAction;
  contactIds?: string[];
  /** Instead of contactIds: every contact matching these filters, on all pages. */
  filters?: ContactFilters;
  /** With filters: how many contacts the user saw. Nothing happens if that has changed. */
  expectedCount?: number;
  tag?: string;
}

// POST /api/contacts/bulk - Bulk actions on contacts
export async function POST(request: NextRequest) {
  try {
    const userContext = await getUserContext(request);
    if (!userContext) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const storeId = await getCurrentStoreId(request);
    if (!storeId) {
      return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
    }

    const body: BulkRequestBody = await request.json();
    const { action, contactIds, filters, expectedCount, tag } = body;

    const byIds = Array.isArray(contactIds) && contactIds.length > 0;
    const byFilters = !contactIds && !!filters && typeof filters === 'object' && Number.isInteger(expectedCount);
    if (!action || (!byIds && !byFilters)) {
      return NextResponse.json(
        { error: 'action and either contactIds (non-empty array) or filters with expectedCount are required' },
        { status: 400 }
      );
    }

    if ((action === 'tag' || action === 'untag') && !tag) {
      return NextResponse.json(
        { error: 'tag is required for tag/untag actions' },
        { status: 400 }
      );
    }

    // Verify all contacts belong to this store
    const contacts = await prisma.contact.findMany({
      where: byIds ? { id: { in: contactIds }, storeId } : contactsWhere(storeId, filters!),
      select: { id: true, phone: true, email: true, optInStatus: true },
    });

    if (contacts.length === 0) {
      return NextResponse.json({ error: 'No matching contacts found for this store' }, { status: 404 });
    }

    if (byFilters && contacts.length !== expectedCount) {
      return NextResponse.json(
        { error: `The list changed: ${contacts.length} contacts match now, not ${expectedCount}. Nothing was changed. Please select them again.` },
        { status: 409 }
      );
    }

    const validIds = contacts.map(c => c.id);
    let updatedCount = 0;
    let skippedCount = 0;

    switch (action) {
      case 'delete': {
        const result = await prisma.contact.deleteMany({
          where: { id: { in: validIds }, storeId },
        });
        updatedCount = result.count;
        break;
      }

      case 'opt_out':
        updatedCount = await markConsent(storeId, contacts, false, userContext.userId);
        break;

      case 'opt_in': {
        const { eligible, skipped } = splitOptInEligible(contacts);
        skippedCount = skipped;
        updatedCount = await markConsent(storeId, eligible, true, userContext.userId);
        break;
      }

      case 'tag':
      case 'untag':
        updatedCount = await changeTag(storeId, validIds, tag!, action === 'tag');
        break;

      default:
        return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
    }

    return NextResponse.json({ updated: updatedCount, skipped: skippedCount });
  } catch (error) {
    console.error('[Contacts Bulk] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to perform bulk action' },
      { status: 500 }
    );
  }
}
