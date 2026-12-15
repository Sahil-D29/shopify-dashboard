/**
 * One-time sign-in after a Shopify install / app open.
 *
 * The OAuth callback has just verified Shopify's HMAC and exchanged the code, which proves the
 * visitor is a staff member of that shop. It mints a short-lived, single-use token; the
 * /auth/shopify-login page trades it for a NextAuth session via the `shopify-install` provider.
 * No password is involved, so merchants never hit "email already exists" or "no password".
 */
import { SignJWT, jwtVerify } from 'jose';
import crypto from 'crypto';

const TTL_SECONDS = 120;
const AUDIENCE = 'dorza-install-login';

// Used token ids, kept until they would have expired anyway.
const used = new Map<string, number>();

function secret(): Uint8Array {
  const value = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!value) throw new Error('AUTH_SECRET or NEXTAUTH_SECRET is not configured');
  return new TextEncoder().encode(value);
}

function sweep(now: number) {
  for (const [jti, expiresAt] of used) if (expiresAt <= now) used.delete(jti);
}

export async function createInstallLoginToken(input: { userId: string; storeId: string }): Promise<string> {
  return new SignJWT({ storeId: input.storeId })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(input.userId)
    .setAudience(AUDIENCE)
    .setJti(crypto.randomBytes(16).toString('hex'))
    .setIssuedAt()
    .setExpirationTime(`${TTL_SECONDS}s`)
    .sign(secret());
}

/** Verify and burn the token. Returns null when invalid, expired or already used. */
export async function consumeInstallLoginToken(token: string): Promise<{ userId: string; storeId: string } | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, secret(), { audience: AUDIENCE, algorithms: ['HS256'] });
    const now = Date.now();
    sweep(now);
    if (!payload.jti || !payload.sub || typeof payload.storeId !== 'string') return null;
    if (used.has(payload.jti)) return null;
    used.set(payload.jti, (payload.exp ?? now / 1000 + TTL_SECONDS) * 1000);
    return { userId: payload.sub, storeId: payload.storeId };
  } catch {
    return null;
  }
}
