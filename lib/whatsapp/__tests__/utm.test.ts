import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultUtm, isTaggableButton, resolveUtm, taggableButton, tagUrl } from '@/lib/links/utm';
import { buildTemplatePayload } from '@/lib/whatsapp/template-payload';
import { resolveEventMapping, validateEventUrlMapping } from '@/lib/journeys/event-mapping';

test('utm: defaults use Dorza and the campaign name; own values win; blanks fall back', () => {
  const defaults = defaultUtm('Christmas Sale 2');
  assert.deepEqual(defaults, { source: 'dorza', medium: 'whatsapp', campaign: 'christmas-sale-2' });
  assert.equal(tagUrl('https://shop.com/collections/x', resolveUtm(undefined, defaults)),
    'https://shop.com/collections/x?utm_source=dorza&utm_medium=whatsapp&utm_campaign=christmas-sale-2');
  assert.deepEqual(resolveUtm({ campaign: 'xmas', source: '  ', term: 'saree' }, defaults),
    { source: 'dorza', medium: 'whatsapp', campaign: 'xmas', term: 'saree' });
});

test('utm: tags already in the link and its other parameters are kept', () => {
  assert.equal(tagUrl('https://shop.com/p?variant=1&utm_source=meta#top', { source: 'dorza', campaign: 'a' }),
    'https://shop.com/p?variant=1&utm_source=meta&utm_campaign=a#top');
  assert.equal(tagUrl('not a link', { source: 'dorza' }), 'not a link');
});

test('utm: a full link becomes a button that can be tagged', () => {
  assert.deepEqual(taggableButton('https://shop.com/collections/sale'), { url: 'https://shop.com/{{1}}', urlExample: 'https://shop.com/collections/sale' });
  assert.ok(isTaggableButton('https://shop.com/{{1}}'));
  assert.ok(!isTaggableButton('https://shop.com/orders/{{1}}'));
  assert.ok(!isTaggableButton('https://shop.com/sale'));
});

const definition = { id: '1', name: 't', language: 'en', status: 'APPROVED', components: [{ type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Shop', url: 'https://shop.com/{{1}}' }] }] };

test('button link on another website is refused instead of being glued to the approved one', () => {
  const ok = buildTemplatePayload(definition, { buttonActions: { 0: 'https://shop.com/sale' } }) as any;
  assert.equal(ok.components[0].parameters[0].text, 'sale');
  assert.throws(() => buildTemplatePayload(definition, { buttonActions: { 0: 'https://other.com/sale' } }));
});

test('journey button can use the same link for everyone', () => {
  const mapping = { parameterId: 'button.0', component: 'BUTTON' as const, componentIndex: 0, dataSource: 'event' as const, property: '', mode: 'static' as const, expression: 'https://shop.com/sale' };
  assert.deepEqual(validateEventUrlMapping(mapping, 'https://shop.com/'), []);
  assert.equal(resolveEventMapping(mapping, {}), 'https://shop.com/sale');
  assert.ok(validateEventUrlMapping({ ...mapping, expression: 'https://other.com/x' }, 'https://shop.com/').length);
  assert.ok(validateEventUrlMapping({ ...mapping, expression: 'https://shop.com/' }, 'https://shop.com/').length);
});
