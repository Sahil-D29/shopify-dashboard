import { prisma } from '@/lib/prisma';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

interface Person {
  phone?: string | null;
  default_address?: { phone?: string | null } | null;
}

export const personPhone = (person: Person): string =>
  normalizePhone(person.phone ?? person.default_address?.phone ?? '');

/** Every number in the store that opted out. Matched by number only: an email can be shared. */
export async function loadOptedOutPhones(storeId: string): Promise<Set<string>> {
  const contacts = await prisma.contact.findMany({
    where: { storeId, optInStatus: 'OPTED_OUT' },
    select: { phone: true, optInStatus: true },
  });
  return new Set(
    contacts
      .filter(contact => contact.optInStatus === 'OPTED_OUT' && contact.phone)
      .map(contact => normalizePhone(contact.phone as string))
      .filter(Boolean),
  );
}

/** Split an audience into who can be messaged and who is left out, one message per number. */
export function splitAudience<T extends Person>(people: T[], optedOut: Set<string>) {
  const recipients: T[] = [];
  const invalidPhone: T[] = [];
  const seen = new Set<string>();
  const optedOutPeople: T[] = [];
  const duplicatePeople: T[] = [];
  for (const person of people) {
    const phone = personPhone(person);
    if (!phone || !isValidPhone(phone)) invalidPhone.push(person);
    else if (optedOut.has(phone)) optedOutPeople.push(person);
    else if (seen.has(phone)) duplicatePeople.push(person);
    else {
      seen.add(phone);
      recipients.push(person);
    }
  }
  return { recipients, invalidPhone, optedOutPeople, duplicatePeople, optedOut: optedOutPeople.length, duplicates: duplicatePeople.length };
}
