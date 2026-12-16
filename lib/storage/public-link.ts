import { createHmac, timingSafeEqual } from 'crypto';

/**
 * Permanent, unguessable links to a stored file — for places where Meta fetches the file later
 * (campaign and journey media headers). The signature covers the key, so links can't be forged.
 */
function secret(): string {
  const s = process.env.MEDIA_LINK_SECRET || process.env.NEXTAUTH_SECRET;
  if (!s) throw new Error('NEXTAUTH_SECRET is not set');
  return s;
}

export function signMediaKey(key: string): string {
  return createHmac('sha256', secret()).update(`media:${key}`).digest('base64url').slice(0, 32);
}

export function verifyMediaKey(key: string, sig: string | null | undefined): boolean {
  if (!sig) return false;
  const expected = Buffer.from(signMediaKey(key));
  const given = Buffer.from(sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function publicMediaUrl(key: string, origin: string): string {
  const path = key.split('/').map(encodeURIComponent).join('/');
  return `${origin.replace(/\/$/, '')}/api/media/public/${path}?sig=${signMediaKey(key)}`;
}
