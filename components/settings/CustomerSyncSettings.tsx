'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

interface SyncInfo {
  appUrl: string;
  redirectUrl: string;
  sync: {
    clientId: string;
    status: 'SAVED' | 'CONNECTED' | 'ACTIVE' | 'ERROR';
    created: number;
    updated: number;
    skipped: number;
    initialDoneAt: string | null;
    lastRunAt: string | null;
    lastError: string | null;
  } | null;
}

function statusText(sync: SyncInfo['sync']) {
  if (!sync) return 'Not set up';
  if (sync.status === 'SAVED') return 'App saved. Open its Shopify install link to connect';
  if (sync.status === 'CONNECTED') return 'Connected. Click Sync Shopify in Contacts to start';
  if (sync.status === 'ERROR') return 'Disconnected. Open the Shopify install link again';
  return sync.initialDoneAt ? 'Syncing automatically' : 'Importing customers';
}

/** Each store's own Shopify custom app for copying customers into Contacts. */
export function CustomerSyncSettings({ storeId }: { storeId: string }) {
  const [info, setInfo] = useState<SyncInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/settings/customer-sync', { headers: { 'x-store-id': storeId } });
      if (!res.ok) throw new Error();
      const data: SyncInfo = await res.json();
      setInfo(data);
      setClientId(data.sync?.clientId ?? '');
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [storeId]);

  useEffect(() => { void load(); }, [load]);

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      const res = await fetch('/api/settings/customer-sync', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-store-id': storeId },
        body: JSON.stringify({ clientId, clientSecret }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the app details');
      setInfo(data);
      setClientSecret('');
      toast.success('App details saved');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the app details');
    } finally {
      setSaving(false);
    }
  };

  const sync = info?.sync ?? null;

  return (
    <div className="mt-6 bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
      <div className="bg-gradient-to-r from-gray-50 to-gray-100 px-6 md:px-8 py-5 border-b border-gray-200 flex items-center gap-3">
        <div className="w-10 h-10 shrink-0 bg-green-100 rounded-lg flex items-center justify-center">
          <Users className="h-6 w-6 text-green-700" />
        </div>
        <div>
          <h2 className="text-xl font-bold text-gray-900">Customer sync</h2>
          <p className="text-sm text-gray-600 mt-1">Copy this store&apos;s Shopify customers into Contacts and keep them up to date.</p>
        </div>
      </div>

      <div className="px-6 md:px-8 py-6 space-y-6">
        {failed ? (
          <p className="text-sm text-red-600">
            Couldn&apos;t load customer sync. <button type="button" onClick={load} className="underline">Try again</button>
          </p>
        ) : !info ? (
          <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
        ) : (
          <>
            <div className="text-sm">
              <p className="font-semibold text-gray-900">{statusText(sync)}</p>
              {sync?.lastRunAt && (
                <p className="text-gray-600 mt-1">
                  {sync.created.toLocaleString()} added, {sync.updated.toLocaleString()} updated, {sync.skipped.toLocaleString()} skipped without a usable phone number.
                  Last checked {new Date(sync.lastRunAt).toLocaleString()}.
                </p>
              )}
              {sync?.lastError && <p className="text-red-600 mt-1">Last error: {sync.lastError}</p>}
            </div>

            <form onSubmit={save} className="space-y-4 max-w-xl" autoComplete="off">
              <div className="space-y-1.5">
                <Label htmlFor="sync-client-id">Client ID</Label>
                <Input id="sync-client-id" value={clientId} onChange={event => setClientId(event.target.value)} autoComplete="off" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sync-client-secret">Client secret</Label>
                <Input
                  id="sync-client-secret"
                  type="password"
                  value={clientSecret}
                  onChange={event => setClientSecret(event.target.value)}
                  placeholder={sync ? 'Saved. Leave empty to keep it' : ''}
                  autoComplete="new-password"
                />
                <p className="text-xs text-gray-500">Stored encrypted for this store only, and never shown again.</p>
              </div>
              <Button type="submit" disabled={saving || !clientId.trim() || (!sync && !clientSecret.trim())}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Save
              </Button>
            </form>

            <details className="text-sm text-gray-600">
              <summary className="cursor-pointer font-medium text-gray-800">How to create the app for this store</summary>
              <ol className="list-decimal pl-5 mt-3 space-y-2 break-words">
                <li>In the Shopify Dev Dashboard, create an app with the scopes <code>read_customers,read_orders</code> and the legacy install flow.</li>
                <li>Set the app URL to <code className="break-all">{info.appUrl}</code> and the redirect URL to <code className="break-all">{info.redirectUrl}</code>.</li>
                <li>Request access to customer data, including name, email, phone and address.</li>
                <li>Choose custom distribution for this store and generate the install link.</li>
                <li>Save the client ID and secret here, then open the install link.</li>
              </ol>
            </details>
          </>
        )}
      </div>
    </div>
  );
}
