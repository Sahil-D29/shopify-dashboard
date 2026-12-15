import test from 'node:test';
import assert from 'node:assert/strict';
import { SignJWT } from 'jose';

process.env.NEXTAUTH_SECRET = 'test-secret-for-install-login-tokens';
delete process.env.AUTH_SECRET;

test('a fresh token signs in once', async () => {
  const { createInstallLoginToken, consumeInstallLoginToken } = await import('../install-login');
  const token = await createInstallLoginToken({ userId: 'u1', storeId: 's1' });
  assert.deepEqual(await consumeInstallLoginToken(token), { userId: 'u1', storeId: 's1' });
  assert.equal(await consumeInstallLoginToken(token), null, 'second use is rejected');
});

test('tampered, foreign and expired tokens are rejected', async () => {
  const { createInstallLoginToken, consumeInstallLoginToken } = await import('../install-login');
  const token = await createInstallLoginToken({ userId: 'u1', storeId: 's1' });
  const [h, p, sig] = token.split('.');
  const forgedPayload = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(p, 'base64url').toString()), sub: 'admin' })).toString('base64url');
  assert.equal(await consumeInstallLoginToken(`${h}.${forgedPayload}.${sig}`), null);

  const otherSecret = await new SignJWT({ storeId: 's1' }).setProtectedHeader({ alg: 'HS256' }).setSubject('u1')
    .setAudience('dorza-install-login').setJti('x1').setIssuedAt().setExpirationTime('2m')
    .sign(new TextEncoder().encode('some-other-secret'));
  assert.equal(await consumeInstallLoginToken(otherSecret), null);

  const expired = await new SignJWT({ storeId: 's1' }).setProtectedHeader({ alg: 'HS256' }).setSubject('u1')
    .setAudience('dorza-install-login').setJti('x2').setIssuedAt(Math.floor(Date.now() / 1000) - 600)
    .setExpirationTime(Math.floor(Date.now() / 1000) - 300)
    .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET!));
  assert.equal(await consumeInstallLoginToken(expired), null);

  const wrongAudience = await new SignJWT({ storeId: 's1' }).setProtectedHeader({ alg: 'HS256' }).setSubject('u1')
    .setAudience('admin').setJti('x3').setIssuedAt().setExpirationTime('2m')
    .sign(new TextEncoder().encode(process.env.NEXTAUTH_SECRET!));
  assert.equal(await consumeInstallLoginToken(wrongAudience), null);
  assert.equal(await consumeInstallLoginToken(''), null);
});
