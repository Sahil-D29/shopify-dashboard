import test from 'node:test';
import assert from 'node:assert/strict';
import { buildMetaPayload } from '../template-submission';
import { buildTemplatePayload } from '../template-payload';
import { withApprovedMedia } from '../template-media';
import { prisma } from '@/lib/prisma';

const draft = (header: any) => ({ id: 'd', name: 'Christmas_v2', category: 'MARKETING', language: 'en', status: 'DRAFT', content: 'Hi', body: 'Hi', variables: [], sampleValues: {}, header }) as any;
const definition = (id: string) => ({ id, name: 'christmas_v2', language: 'en_US', status: 'APPROVED', components: [
  { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['https://cdn.example.com/hero.jpg'] } }, { type: 'BODY', text: 'Hi' },
] });

test('an uploaded image reaches Meta with the template', () => {
  assert.deepEqual(buildMetaPayload(draft({ type: 'IMAGE', content: 'hero.jpg', handle: '4::abc' })).components[0],
    { type: 'HEADER', format: 'IMAGE', example: { header_handle: ['4::abc'] } });
});

test('a template whose image was not uploaded cannot be submitted', () => {
  assert.throws(() => buildMetaPayload(draft({ type: 'IMAGE', content: 'blob:local' })), /Upload the image again/);
});

test('sending reuses one upload of the approved image; a chosen image wins', async () => {
  const originalFetch = globalThis.fetch;
  let uploads = 0;
  Object.assign(prisma as any, { whatsAppConfig: { findUnique: async () => ({ isConfigured: true, phoneNumberId: 'p1', businessAccountId: 'w1', accessToken: 'fake-token' }) } });
  globalThis.fetch = (async (url: any) => {
    if (String(url).startsWith('https://cdn.example.com')) return new Response('img', { headers: { 'content-type': 'image/jpeg' } });
    assert.match(String(url), /\/p1\/media/);
    uploads++;
    return new Response(JSON.stringify({ id: 'media-1' }));
  }) as any;
  try {
    const def = definition('t1');
    buildTemplatePayload(def, {}, {}, true); // preflight accepts it
    for (let i = 0; i < 3; i++) {
      const payload = buildTemplatePayload(def, await withApprovedMedia('s1', {}, def));
      assert.deepEqual(payload.components![0], { type: 'header', parameters: [{ type: 'image', image: { id: 'media-1' } }] });
    }
    assert.equal(uploads, 1);
    const chosen = buildTemplatePayload(def, await withApprovedMedia('s1', { mediaUrl: 'https://x.example/y.jpg' }, def));
    assert.deepEqual(chosen.components![0].parameters[0].image, { link: 'https://x.example/y.jpg' });
    assert.equal(uploads, 1);
  } finally { globalThis.fetch = originalFetch; }
});

test('an image uploaded for the campaign replaces the approved one', async () => {
  const def = definition('t2');
  const input = { mediaId: 'mine' };
  buildTemplatePayload(def, input, {}, true);
  const payload = buildTemplatePayload(def, await withApprovedMedia('s1', input, def));
  assert.deepEqual(payload.components![0].parameters[0].image, { id: 'mine' });
});
