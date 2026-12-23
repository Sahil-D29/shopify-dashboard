import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getEffectiveDisabledItems } from '@/lib/app-config';
import { prisma } from '@/lib/prisma';

const KEY = 'settings_whatsapp_manual';
const at = new Date();
const setup = (rule?: object, enabledFeatures: string[] = []) => Object.assign(prisma as any, {
  sidebarVisibilityRule: { findMany: async () => (rule ? [{ allowedStoreIds: [], allowedUserIds: [], createdAt: at, updatedAt: at, ...rule }] : []) },
  storeFeatureFlags: { findUnique: async () => null },
  subscription: { findUnique: async () => ({ planId: 'growth', status: 'ACTIVE' }) },
  planFeature: { findUnique: async () => ({ enabledFeatures }) },
});
const hidden = async (storeId = 's1') => (await getEffectiveDisabledItems(storeId)).includes(KEY);

test('manual WhatsApp setup is hidden until Super Admin shows it', async () => {
  setup();
  assert.equal(await hidden(), true);
  setup({ itemKey: KEY, mode: 'EVERYONE' });
  assert.equal(await hidden(), false);
});

test('it can be shown to chosen stores only, whatever their plan lists', async () => {
  setup({ itemKey: KEY, mode: 'SELECTED', allowedStoreIds: ['s1'] }, ['campaigns', 'settings_whatsapp']);
  assert.equal(await hidden('s1'), false);
  assert.equal(await hidden('s2'), true);
});

test('hiding WhatsApp settings hides it too', async () => {
  setup({ itemKey: 'settings_whatsapp', mode: 'HIDDEN' });
  assert.equal(await hidden(), true);
});
