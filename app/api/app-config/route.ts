export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import {
  getAppSettings,
  getStoreFeatureFlags,
  getEffectiveDisabledItems,
  getLockedItems,
  getGlobalVisibilityDisabledItems,
} from '@/lib/app-config';

/**
 * Public app config + per-store feature flags for the current session.
 *
 * Returned to the Sidebar / layout components on every page so:
 *  - The product name and support links are dynamic (super admin
 *    controls them in /admin/settings).
 *  - The sidebar hides items disabled for the current store
 *    (super admin controls them in /admin/stores/[id]/features).
 *
 * Auth note: this is intentionally not session-gated. AppSettings are
 * branding constants (not secrets), and feature flags only narrow what
 * a user sees — they cannot widen access.
 */
export async function GET(request: NextRequest) {
  try {
    const [settings, storeId, session] = await Promise.all([
      getAppSettings(),
      getCurrentStoreId(request).catch(() => null),
      auth().catch(() => null),
    ]);
    const userId = session?.user?.id ?? null;
    // Runtime sidebar consumes the EFFECTIVE disabled list (plan gating ∪
    // per-store admin overrides). The admin editor uses the raw per-store flags.
    const flags = storeId
      ? await (async () => {
          const [base, effectiveDisabled, lockedItems] = await Promise.all([
            getStoreFeatureFlags(storeId).catch(() => ({
              storeId,
              disabledItems: [] as string[],
              notes: '',
              fullAccess: false,
            })),
            getEffectiveDisabledItems(storeId, userId).catch(() => [] as string[]),
            getLockedItems(storeId).catch(() => [] as string[]),
          ]);
          return { storeId, disabledItems: effectiveDisabled, lockedItems, notes: base.notes };
        })()
      : {
          // No store yet (e.g. a brand-new signup): the global Sidebar visibility rules still
          // apply, so items hidden for everyone (or only for selected stores/users) stay hidden.
          storeId: null,
          disabledItems: await getGlobalVisibilityDisabledItems(null, userId).catch(() => [] as string[]),
          lockedItems: [] as string[],
          notes: '',
        };

    return NextResponse.json({
      success: true,
      settings,
      featureFlags: flags,
    });
  } catch (error) {
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to load app config',
        // Always return defaults so the UI can render something
        settings: (await getAppSettings().catch(() => null)) ?? {
          appName: 'dorza.io',
          tagline: '',
          logoUrl: '',
          faviconUrl: '',
          supportEmail: '',
          supportPhone: '',
          supportUrl: '',
          helpDocsUrl: '',
          primaryColor: '#1a1a2e',
          accentColor: '#e94560',
        },
        featureFlags: { storeId: null, disabledItems: [], lockedItems: [], notes: '' },
      },
      { status: 200 },
    );
  }
}
