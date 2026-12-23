import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getShopifyClientAsync } from '@/lib/shopify/api-helper';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { LABELS } from '@/lib/contacts/sources';
import { canonicalCountry, canonicalState, placeOf, splitTags } from '@/lib/segments/evaluator';
import { loadPeople, type AudiencePerson } from '@/lib/segments/data';

export const dynamic = 'force-dynamic';

const SHOPIFY_WAIT = 3000;

/** Values with how many people have each, most common first. Spellings of one value are combined. */
function count(people: AudiencePerson[], valuesOf: (person: AudiencePerson) => string[], keyOf = (value: string) => value.trim().toLowerCase()) {
  const found = new Map<string, { value: string; count: number }>();
  for (const person of people) {
    for (const [key, value] of new Map(valuesOf(person).filter(Boolean).map(value => [keyOf(value), value]))) {
      const entry = found.get(key);
      if (entry) entry.count++;
      else found.set(key, { value, count: 1 });
    }
  }
  return [...found.values()]
    .sort((a, b) => b.count - a.count || a.value.localeCompare(b.value))
    .slice(0, 1000)
    .map(entry => ({ value: entry.value, label: entry.value, count: entry.count }));
}

const option = (item: { id: string; name: string }) => ({ value: item.id, label: item.name });

/** The store's own tags, sources, places, segments and so on, for the pickers in the condition editor. */
export async function GET(request: NextRequest) {
  try {
    const storeId = await getCurrentStoreId(request);
    if (!storeId) return NextResponse.json({ error: 'Select a store first.' }, { status: 401 });
    const client = await getShopifyClientAsync(request);

    // Shopify's customer list can take half a minute. Answer with contacts first; the download carries on.
    const everyone = loadPeople(storeId, client, { needShopify: true }).then(loaded => ({ people: loaded.people, partial: false }));
    everyone.catch(() => undefined);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const contactsOnly = new Promise<void>(resolve => { timer = setTimeout(resolve, SHOPIFY_WAIT); })
      .then(() => loadPeople(storeId, client, { needShopify: false }))
      .then(loaded => ({ people: loaded.people, partial: true }));

    const [{ people, partial }, segments, journeys, campaigns, flows] = await Promise.all([
      Promise.race([everyone, contactsOnly]).finally(() => clearTimeout(timer)),
      prisma.segment.findMany({ where: { storeId }, select: { id: true, name: true, customerCount: true }, orderBy: { name: 'asc' } }),
      prisma.journeyDoc.findMany({ where: { storeId }, select: { id: true, data: true } }),
      prisma.campaign.findMany({ where: { storeId }, select: { id: true, name: true, whatsappConfig: true, messageTemplate: true }, orderBy: { createdAt: 'desc' } }),
      prisma.whatsAppFlow.findMany({ where: { storeId }, select: { id: true, name: true } }),
    ]);
    const templateOf = (value: unknown) => (value as { templateName?: string } | null)?.templateName;
    const templates = [...new Set(campaigns.map(campaign => templateOf(campaign.whatsappConfig) ?? templateOf(campaign.messageTemplate)))].filter((name): name is string => Boolean(name));

    return NextResponse.json({
      partial,
      tags: count(people, person => [...splitTags(person.tags), ...(person.__contact?.tags ?? [])]),
      sources: count(people, person => (person.__contact ? person.__contact.sources.filter(source => !(source in LABELS)) : [LABELS.SHOPIFY])),
      cities: count(people, person => [placeOf(person, person.__contact, 'city')]),
      states: count(people, person => [placeOf(person, person.__contact, 'state')], canonicalState),
      countries: count(people, person => [placeOf(person, person.__contact, 'country')], canonicalCountry),
      segments: segments.map(segment => ({ ...option(segment), count: segment.customerCount })),
      journeys: journeys.map(journey => option({ id: journey.id, name: String((journey.data as { name?: string } | null)?.name ?? 'Untitled journey') })),
      campaigns: campaigns.map(option),
      templates: templates.map(name => ({ value: name, label: name })),
      flows: flows.map(option),
    });
  } catch (error) {
    console.error('[Segments][Options]', error);
    return NextResponse.json({ error: 'The lists could not be loaded. Please try again.' }, { status: 500 });
  }
}
