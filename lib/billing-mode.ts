import { prisma } from '@/lib/prisma';
import { billingModeForStore, SHOPIFY_BILLING_STORE_SELECT, type BillingMode } from '@/lib/shopify-billing';

/** Load a store and decide how it pays. See {@link billingModeForStore}. */
export async function getStoreBillingMode(
  storeId: string,
): Promise<{ mode: BillingMode; shopifyDomain: string | null }> {
  const [store, subscription] = await Promise.all([
    prisma.store.findUnique({ where: { id: storeId }, select: SHOPIFY_BILLING_STORE_SELECT }),
    prisma.subscription.findUnique({
      where: { storeId },
      select: {
        billingProvider: true,
        // Oldest Razorpay clients have no billingProvider recorded, only INR payments.
        payments: { where: { currency: 'INR', status: 'SUCCEEDED' }, take: 1, select: { id: true } },
      },
    }),
  ]);
  const paysByRazorpay = subscription?.billingProvider === 'razorpay' || (subscription?.payments.length ?? 0) > 0;
  return { mode: billingModeForStore(store, paysByRazorpay), shopifyDomain: store?.shopifyDomain ?? null };
}
