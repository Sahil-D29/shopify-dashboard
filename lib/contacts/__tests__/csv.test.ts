import test from 'node:test';
import assert from 'node:assert/strict';
import { customFieldKey, guessContactCsvField, parseCsv, toCsv, isYes, isNo, guessCustomFieldType } from '../csv';
import { formatIST, toISTDateTimeLocal, parseISTDateTimeLocal } from '../../utils/ist';

test('parses quoted CSV with commas, quotes, CRLF and a BOM', () => {
  const rows = parseCsv('\uFEFFphone,name,note\r\n9876543210,"Sharma, Priya","said ""hi"""\r\n\r\n');
  assert.deepEqual(rows, [['phone', 'name', 'note'], ['9876543210', 'Sharma, Priya', 'said "hi"']]);
  assert.deepEqual(parseCsv(toCsv(rows)), rows);
});

test('maps known headers and turns the rest into custom_ fields', () => {
  assert.equal(guessContactCsvField('Phone Number'), 'phone');
  assert.equal(guessContactCsvField('first_name'), 'firstName');
  assert.equal(guessContactCsvField('WhatsApp Opt-in'), 'optIn');
  assert.equal(guessContactCsvField('Birthday'), 'custom');
  assert.equal(customFieldKey('Date of Birth'), 'custom_date_of_birth');
  assert.equal(customFieldKey('custom_city'), 'custom_city');
  assert.ok(isYes('Yes') && isYes('1') && isNo('no') && !isYes(''));
  assert.equal(guessCustomFieldType(['1995-08-21', '2001-1-5']), 'DATE');
  assert.equal(guessCustomFieldType(['12', '3.5']), 'NUMBER');
});

test('IST helpers use UTC+5:30 regardless of machine time zone', () => {
  const t = Date.parse('2026-12-16T04:09:00Z'); // 09:39 IST
  assert.equal(toISTDateTimeLocal(t), '2026-12-16T09:39');
  assert.equal(parseISTDateTimeLocal('2026-12-16T09:39'), t);
  assert.match(formatIST(t), /16 Dec 2026, 09:39 am IST/i);
  assert.equal(formatIST(t, { filename: true }), '2026-12-16_0939');
});
