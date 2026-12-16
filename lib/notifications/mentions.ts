import { prisma } from '@/lib/prisma';

export interface TeamMember {
  id: string;
  name: string;
  email: string;
}

/** Store owner + active members (who can be @mentioned or assigned). */
export async function getTeamMembers(storeId: string): Promise<TeamMember[]> {
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: {
      owner: { select: { id: true, name: true, email: true } },
      members: { where: { status: 'ACTIVE' }, select: { user: { select: { id: true, name: true, email: true } } } },
    },
  });
  if (!store) return [];
  const seen = new Set<string>();
  return [store.owner, ...store.members.map(m => m.user)]
    .filter(u => u && !seen.has(u.id) && seen.add(u.id))
    .map(u => ({ id: u.id, name: u.name || u.email, email: u.email }));
}

/** Handle used after "@": the member's name without spaces, e.g. "Sahil Gupta" → "SahilGupta". */
export const mentionHandle = (m: { name: string; email: string }) =>
  (m.name || m.email.split('@')[0]).replace(/\s+/g, '');

/** Members mentioned in a note, matched by "@SahilGupta", "@Sahil" (first name) or "@sahil.g" (email name). */
export function findMentions(content: string, members: TeamMember[]): TeamMember[] {
  const tokens = Array.from(content.matchAll(/@([\p{L}\p{N}._-]+)/gu), m => m[1].toLowerCase());
  if (!tokens.length) return [];
  return members.filter(m => {
    const handle = mentionHandle(m).toLowerCase();
    const first = (m.name || '').split(/\s+/)[0]?.toLowerCase();
    const emailName = m.email.split('@')[0].toLowerCase();
    return tokens.some(t => t === handle || t === first || t === emailName);
  });
}

/** Notify everyone @mentioned in a note (except its author). */
export async function notifyMentions(opts: {
  storeId: string;
  authorId: string;
  authorName: string;
  content: string;
  contactName: string;
  link: string;
}): Promise<number> {
  const members = await getTeamMembers(opts.storeId);
  const mentioned = findMentions(opts.content, members).filter(m => m.id !== opts.authorId);
  if (!mentioned.length) return 0;
  await prisma.userNotification.createMany({
    data: mentioned.map(m => ({
      userId: m.id,
      storeId: opts.storeId,
      type: 'mention',
      title: `${opts.authorName} mentioned you`,
      body: `On ${opts.contactName}: ${opts.content.slice(0, 200)}`,
      link: opts.link,
    })),
  });
  return mentioned.length;
}
