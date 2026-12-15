'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import { signIn } from 'next-auth/react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { getWindowStorage } from '@/lib/window-storage';

/**
 * Landing page after a Shopify install or "open app" from Shopify admin.
 * Trades the one-time token from the OAuth callback for a session, selects the installed
 * store, then continues to the dashboard.
 */
function ShopifyLogin() {
  const params = useSearchParams();
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const token = params.get('token') || '';
    const storeId = params.get('storeId') || '';
    const nextParam = params.get('next') || '/dashboard';
    const next = nextParam.startsWith('/') && !nextParam.startsWith('//') ? nextParam : '/dashboard';

    (async () => {
      const result = await signIn('shopify-install', { token, redirect: false });
      if (!result || result.error) {
        setFailed(true);
        return;
      }
      if (storeId) {
        const storage = getWindowStorage();
        storage.set('current_store_id', storeId);
        storage.remove?.('stores_cache');
        document.cookie = `current_store_id=${encodeURIComponent(storeId)}; path=/; max-age=31536000; samesite=lax`;
      }
      window.location.replace(next);
    })().catch(() => setFailed(true));
  }, [params]);

  if (failed) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-gray-50 p-6">
        <div className="max-w-md rounded-xl border bg-white p-6 text-center shadow-sm">
          <h1 className="text-lg font-semibold text-gray-900">This sign-in link has expired</h1>
          <p className="mt-2 text-sm text-gray-600">
            Open DorZa again from your Shopify admin (Apps → DorZa) to sign in automatically.
          </p>
          <Link href="/auth/signin" className="mt-4 inline-block text-sm font-medium text-blue-600 hover:underline">
            Or sign in with email
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gray-50">
      <div className="flex items-center gap-3 text-sm text-gray-600">
        <Loader2 className="h-5 w-5 animate-spin" />
        Signing you in to DorZa…
      </div>
    </div>
  );
}

export default function ShopifyLoginPage() {
  return (
    <Suspense fallback={null}>
      <ShopifyLogin />
    </Suspense>
  );
}
