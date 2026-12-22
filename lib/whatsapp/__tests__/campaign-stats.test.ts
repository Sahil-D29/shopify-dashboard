import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeLogs } from '@/lib/campaigns/stats';

const log = (over: object) => ({ status: 'SUCCESS', stepIndex: 0, whatsappMessageId: 'w', deliveredAt: null, readAt: null, clickedAt: null, ...over });

test('campaign numbers: a click still counts as read and delivered, follow-ups do not add people', () => {
  assert.deepEqual(summarizeLogs([
    log({}),
    log({ status: 'FAILED' }),
    log({ status: 'FAILED', whatsappMessageId: null }),
    log({ status: 'READ', deliveredAt: new Date(), readAt: new Date() }),
    log({ status: 'CLICKED', clickedAt: new Date() }),
    log({ status: 'CLICKED', clickedAt: new Date(), stepIndex: 1 }),
  ]), { sent: 4, delivered: 2, read: 2, clicked: 2, failed: 2 });
});
