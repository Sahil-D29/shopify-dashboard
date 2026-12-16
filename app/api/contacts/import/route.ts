export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';
import { recordWhatsAppConsent } from '@/lib/journey-engine/consent';
import { customFieldKey, guessCustomFieldType, isNo, isYes, parseCsv } from '@/lib/contacts/csv';

const MAX_ROWS = 20000;

/**
 * POST /api/contacts/import
 * Body: { headers: string[], rows: string[][], columnMapping: { [columnIndex]: field } }
 *   field = phone | email | firstName | lastName | name | tags | optIn | custom | '' (skip)
 * (Legacy { csvData } is also accepted: the CSV text is parsed and every column auto-mapped.)
 * "custom" columns are saved as contact.customFields["custom_<header>"].
 */
export async function POST(request: NextRequest) {
  try {
    const userContext = await getUserContext(request);
    if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });

    const body = await request.json().catch(() => null);
    let headers: string[] = Array.isArray(body?.headers) ? body.headers.map(String) : [];
    let rows: string[][] = Array.isArray(body?.rows) ? body.rows : [];
    if (!rows.length && typeof body?.csvData === 'string') {
      const parsed = parseCsv(body.csvData);
      headers = parsed[0] ?? [];
      rows = parsed.slice(1);
    }
    const mapping: Record<number, string> = {};
    for (const [key, value] of Object.entries((body?.columnMapping ?? {}) as Record<string, unknown>)) {
      const index = Number(key);
      if (Number.isInteger(index) && typeof value === 'string') mapping[index] = value;
    }

    const phoneCol = Object.entries(mapping).find(([, f]) => f === 'phone')?.[0];
    if (phoneCol === undefined) {
      return NextResponse.json({ error: 'Map one column to Phone before importing.' }, { status: 400 });
    }
    if (!rows.length) return NextResponse.json({ error: 'The CSV has no data rows.' }, { status: 400 });
    if (rows.length > MAX_ROWS) {
      return NextResponse.json({ error: `Import up to ${MAX_ROWS.toLocaleString()} rows at a time.` }, { status: 400 });
    }

    const col = (field: string) => {
      const entry = Object.entries(mapping).find(([, f]) => f === field);
      return entry ? Number(entry[0]) : undefined;
    };
    const idx = {
      phone: Number(phoneCol),
      email: col('email'),
      firstName: col('firstName'),
      lastName: col('lastName'),
      name: col('name'),
      tags: col('tags'),
      optIn: col('optIn'),
    };
    const customCols = Object.entries(mapping)
      .filter(([, f]) => f === 'custom')
      .map(([i]) => ({ index: Number(i), key: customFieldKey(headers[Number(i)] ?? `column_${i}`), label: (headers[Number(i)] ?? '').trim() }))
      .filter((c, i, all) => all.findIndex(o => o.key === c.key) === i);

    // Register custom fields so they appear in Contacts → Custom fields and segment filters.
    for (const c of customCols) {
      const type = guessCustomFieldType(rows.map(r => String(r[c.index] ?? '').trim()));
      await prisma.customFieldDefinition.upsert({
        where: { storeId_fieldName: { storeId, fieldName: c.key } },
        create: { storeId, fieldName: c.key, fieldLabel: c.label || c.key.replace(/^custom_/, '').replace(/_/g, ' '), fieldType: type },
        update: {},
      });
    }

    const cell = (row: string[], i?: number) => (i === undefined ? '' : String(row[i] ?? '').trim());
    let created = 0, updated = 0, skipped = 0, optedIn = 0;
    const errors: string[] = [];

    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      const rowNum = r + 2;
      try {
        const rawPhone = cell(row, idx.phone);
        const phone = normalizePhone(rawPhone);
        if (!rawPhone || !isValidPhone(phone)) {
          skipped++;
          if (errors.length < 200) errors.push(`Row ${rowNum}: ${rawPhone ? `"${rawPhone}" is not a valid phone number` : 'missing phone number'}`);
          continue;
        }
        const email = cell(row, idx.email).toLowerCase() || null;
        const firstName = cell(row, idx.firstName) || null;
        const lastName = cell(row, idx.lastName) || null;
        const fullName = cell(row, idx.name) || null;
        const name = fullName || ([firstName, lastName].filter(Boolean).join(' ') || null);
        const tags = cell(row, idx.tags).split(/[;|]/).map(t => t.trim()).filter(Boolean);
        const custom: Record<string, string> = {};
        for (const c of customCols) {
          const value = cell(row, c.index);
          if (value) custom[c.key] = value;
        }

        // Webhook contacts are stored digits-only; older imports used "+…". Match either.
        const existing = await prisma.contact.findFirst({
          where: { storeId, OR: [{ phone }, { phone: `+${phone}` }] },
          select: { id: true, tags: true, customFields: true },
        });

        let contactId: string;
        if (existing) {
          const oldTags = Array.isArray(existing.tags) ? (existing.tags as string[]) : [];
          await prisma.contact.update({
            where: { id: existing.id },
            data: {
              ...(name ? { name } : {}),
              ...(email ? { email } : {}),
              ...(firstName ? { firstName } : {}),
              ...(lastName ? { lastName } : {}),
              ...(tags.length ? { tags: Array.from(new Set([...oldTags, ...tags])) } : {}),
              ...(Object.keys(custom).length
                ? { customFields: { ...((existing.customFields as Record<string, unknown>) ?? {}), ...custom } as Prisma.InputJsonValue }
                : {}),
            },
          });
          contactId = existing.id;
          updated++;
        } else {
          const contact = await prisma.contact.create({
            data: {
              storeId, phone, name, email, firstName, lastName, tags,
              source: 'CSV_IMPORT',
              optInStatus: 'NOT_SET',
              customFields: custom as Prisma.InputJsonValue,
            },
            select: { id: true },
          });
          contactId = contact.id;
          created++;
        }

        const optValue = cell(row, idx.optIn);
        if (idx.optIn !== undefined && (isYes(optValue) || isNo(optValue))) {
          await recordWhatsAppConsent({
            storeId, contactId, phone, email,
            granted: isYes(optValue),
            source: 'csv_import',
            capturedAt: new Date(),
            evidence: { importedBy: userContext.userId, row: rowNum },
            resumeSuppressed: false,
          });
          if (isYes(optValue)) optedIn++;
        }
      } catch (rowError) {
        skipped++;
        if (errors.length < 200) errors.push(`Row ${rowNum}: ${rowError instanceof Error ? rowError.message : 'Unknown error'}`);
      }
    }

    return NextResponse.json({
      total: rows.length,
      created,
      updated,
      skipped,
      optedIn,
      customFields: customCols.map(c => c.key),
      errors,
    });
  } catch (error) {
    console.error('[Contacts Import] Error:', error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to import contacts' },
      { status: 500 },
    );
  }
}
