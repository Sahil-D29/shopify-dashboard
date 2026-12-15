import test from 'node:test';
import assert from 'node:assert/strict';
import { renderTemplateText, findDefinition } from '../template-render';

const positional = {
  id: '1', name: 'abondoned_ch2', language: 'en', status: 'APPROVED',
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Hi {{1}}' },
    { type: 'BODY', text: 'You left {{1}} in your cart worth {{2}}.' },
    { type: 'FOOTER', text: 'Reply STOP to opt out' },
    { type: 'BUTTONS', buttons: [{ type: 'URL', text: 'Complete order', url: 'https://x.test/{{1}}' }] },
  ],
};

test('fills positional header and body parameters and lists buttons', () => {
  const rendered = renderTemplateText(positional, {
    name: 'abondoned_ch2',
    components: [
      { type: 'header', parameters: [{ type: 'text', text: 'Sahil' }] },
      { type: 'body', parameters: [{ type: 'text', text: 'Silk saree' }, { type: 'text', text: '₹2,499' }] },
    ],
  });
  assert.equal(rendered.text, '*Hi Sahil*\n\nYou left Silk saree in your cart worth ₹2,499.\n\n_Reply STOP to opt out_');
  assert.deepEqual(rendered.buttons, ['Complete order']);
});

test('fills named parameters', () => {
  const named = { ...positional, parameter_format: 'NAMED', components: [{ type: 'BODY', text: 'Hello {{first_name}}, code {{code}}' }] };
  const rendered = renderTemplateText(named, [{ type: 'body', parameters: [{ type: 'text', parameter_name: 'code', text: 'SAVE10' }, { type: 'text', parameter_name: 'first_name', text: 'Asha' }] }]);
  assert.equal(rendered.text, 'Hello Asha, code SAVE10');
});

test('keeps placeholders when the stored message has no parameters', () => {
  const rendered = renderTemplateText(positional, []);
  assert.equal(rendered.text.includes('You left {{1}} in your cart worth {{2}}.'), true);
});

test('picks the definition in the sent language', () => {
  const hi = { ...positional, id: '2', language: 'hi' };
  assert.equal(findDefinition([positional, hi], 'abondoned_ch2', { language: { code: 'hi' } })?.id, '2');
  assert.equal(findDefinition([positional, hi], 'abondoned_ch2', [])?.id, '1');
});
