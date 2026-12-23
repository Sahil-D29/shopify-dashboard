'use client';

import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';

import { useTenant } from '@/lib/tenant/tenant-context';

/** Tells the merchant that nothing can be sent until this store has a WhatsApp number. */
export function ConnectWhatsAppBanner() {
  const { currentStore } = useTenant();
  const [notConnected, setNotConnected] = useState(false);

  useEffect(() => {
    const url = currentStore?.id
      ? `/api/settings/whatsapp?storeId=${encodeURIComponent(currentStore.id)}`
      : '/api/settings/whatsapp';
    const headers: HeadersInit | undefined = currentStore?.id
      ? { 'x-store-id': currentStore.id }
      : undefined;
    fetch(url, { headers, cache: 'no-store' })
      .then(r => r.json())
      .then(d => setNotConnected(!(d?.isConfigured || d?.config?.isConfigured)))
      .catch(() => {});
  }, [currentStore?.id]);

  if (!notConnected) return null;

  return (
    <div className="mb-4 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3">
      <MessageCircle className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
      <div className="text-sm text-amber-800">
        <p className="font-semibold">Connect WhatsApp to send messages</p>
        <p className="mt-0.5 leading-relaxed">
          You can build campaigns, templates and journeys now. Messages are sent once this store has a WhatsApp number.{' '}
          <a href="/settings?tab=whatsapp" className="font-medium underline">
            Connect WhatsApp
          </a>
        </p>
      </div>
    </div>
  );
}
