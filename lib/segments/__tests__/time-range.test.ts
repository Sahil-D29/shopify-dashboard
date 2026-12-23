import test from 'node:test';
import assert from 'node:assert/strict';
import { dateConditionWindow, describeRangeDates, describeTimeWindow, inTimeRange, resolveTimeRange } from '../time-range';

const at = (text: string) => Date.parse(text);
const now = at('2026-12-23T10:00:00+05:30');
const iso = (window: any, when = now) => {
  const range = resolveTimeRange(window, when);
  return range && [range.from, range.to].map(value => (value === undefined ? null : new Date(value + 5.5 * 3600e3).toISOString().slice(0, 16)));
};

test('every choice becomes the right India days', () => {
  assert.deepEqual(iso({ mode: 'today' }), ['2026-12-23T00:00', '2026-12-24T00:00']);
  assert.deepEqual(iso({ mode: 'last', amount: 30, unit: 'days' }), ['2026-11-23T00:00', null]);
  assert.deepEqual(iso({ amount: 2, unit: 'weeks' }), ['2026-12-09T00:00', null]);
  assert.deepEqual(iso({ mode: 'exactly', amount: 3, unit: 'days' }), ['2026-12-20T00:00', '2026-12-21T00:00']);
  assert.deepEqual(iso({ mode: 'between', from: '2026-12-01', to: '2026-12-05' }), ['2026-12-01T00:00', '2026-12-06T00:00']);
  assert.deepEqual(iso({ mode: 'before', from: '2026-12-01' }), [null, '2026-12-01T00:00']);
  assert.deepEqual(iso({ mode: 'after', from: '2026-12-01' }), ['2026-12-02T00:00', null]);
  assert.deepEqual(iso({ mode: 'on', from: '2026-12-01' }), ['2026-12-01T00:00', '2026-12-02T00:00']);
  assert.deepEqual(iso({ mode: 'this_month' }), ['2026-12-01T00:00', '2027-01-01T00:00']);
  assert.deepEqual(iso({ mode: 'previous_month' }), ['2026-11-01T00:00', '2026-12-01T00:00']);
});

test('midnight, month ends and year ends follow India time', () => {
  // 00:10 on 1 January in India is still 31 December in UTC.
  const newYear = at('2027-01-01T00:10:00+05:30');
  assert.deepEqual(iso({ mode: 'today' }, newYear), ['2027-01-01T00:00', '2027-01-02T00:00']);
  assert.deepEqual(iso({ mode: 'previous_month' }, newYear), ['2026-12-01T00:00', '2027-01-01T00:00']);
  assert.deepEqual(iso({ mode: 'last', amount: 1, unit: 'months' }, at('2027-03-31T12:00:00+05:30')), ['2027-02-28T00:00', null]);
  const today = resolveTimeRange({ mode: 'today' }, now)!;
  assert.equal(inTimeRange(at('2026-12-23T00:00:00+05:30'), today), true);
  assert.equal(inTimeRange(at('2026-12-22T23:59:59+05:30'), today), false);
  assert.equal(inTimeRange(at('2026-12-24T00:00:00+05:30'), today), false);
});

test('no choice means any time; an unfinished one is not usable', () => {
  assert.equal(resolveTimeRange(undefined), null);
  assert.equal(resolveTimeRange({ amount: 0, unit: 'days' }), null);
  for (const window of [{ mode: 'on' }, { mode: 'between', from: '2026-12-01' }, { mode: 'between', from: '2026-12-05', to: '2026-12-01' }, { mode: 'before', from: '2026-02-31' }, { mode: 'last' }] as any[]) {
    assert.equal(resolveTimeRange(window), undefined, JSON.stringify(window));
  }
});

test('the wording matches the dates, and old operators still convert', () => {
  assert.equal(describeTimeWindow({ mode: 'last', amount: 1, unit: 'days' }), 'in the last 1 day');
  assert.match(describeRangeDates({ mode: 'last', amount: 30, unit: 'days' }, now), /23 Nov 2026 – 23 Dec 2026/);
  assert.deepEqual(dateConditionWindow({ operator: 'in_last_days', value: '7' }), { mode: 'last', amount: 7, unit: 'days' });
  assert.deepEqual(dateConditionWindow({ operator: 'before_date', value: '2026-12-01' }), { mode: 'before', from: '2026-12-01' });
});
