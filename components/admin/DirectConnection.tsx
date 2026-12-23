'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CustomerSyncSettings } from '@/components/admin/CustomerSyncSettings';

interface ConnectionInfo {
  shopDomain: string;
  connected: boolean;
  installSource: string | null;
  billingMode: 'shopify' | 'razorpay' | 'none';
}

const BILLING_TEXT: Record<ConnectionInfo['billingMode'], string> = {
  shopify: 'Billed by Shopify, because the merchant installed DorZa from Shopify.',
  razorpay: 'Pays through Razorpay in INR.',
  none: "Can't pay yet. The billing page asks this client to install DorZa from Shopify.",
};

/** Super Admin only: connect a client that doesn't install DorZa from the Shopify App Store. */
export function DirectConnection({ storeId, onSaved }: { storeId: string; onSaved?: () => void }) {
  const [info, setInfo] = useState<ConnectionInfo | null>(null);
  const [failed, setFailed] = useState(false);
  const [shopUrl, setShopUrl] = useState('');
  const [accessToken, setAccessToken] = useState('');
  const [busy, setBusy] = useState<'test' | 'save' | 'approve' | null>(null);
  const [error, setError] = useState('');

  const url = `/api/admin/stores/${storeId}/direct-connection`;

  const load = useCallback(async () => {
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error();
      const data: ConnectionInfo = await res.json();
      setInfo(data);
      if (data.shopDomain.endsWith('.myshopify.com') && !data.shopDomain.startsWith('default-')) setShopUrl(data.shopDomain);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, [url]);

  useEffect(() => { void load(); }, [load]);

  const send = async (action: 'test' | 'save' | 'approve') => {
    setBusy(action);
    setError('');
    try {
      const res = await fetch(url, {
        method: action === 'approve' ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: action === 'approve' ? undefined : JSON.stringify({ shopUrl, accessToken, testOnly: action === 'test' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
      if (action === 'test') {
        toast.success(`Shopify accepted the token for ${data.shopName}`);
        return;
      }
      setInfo(data);
      if (action === 'save') {
        setAccessToken('');
        toast.success(`${data.shopName} is connected`);
        onSaved?.();
      } else {
        toast.success('Client can now pay through Razorpay');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Try again.');
    } finally {
      setBusy(null);
    }
  };

  if (failed) {
    return (
      <p className="text-sm text-red-600">
        Couldn&apos;t load the connection. <button type="button" onClick={load} className="underline">Try again</button>
      </p>
    );
  }
  if (!info) return <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Billing</CardTitle>
          <CardDescription>{BILLING_TEXT[info.billingMode]}</CardDescription>
        </CardHeader>
        {info.billingMode === 'none' && (
          <CardContent>
            <Button onClick={() => send('approve')} disabled={busy !== null}>
              {busy === 'approve' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Allow Razorpay for this client
            </Button>
          </CardContent>
        )}
      </Card>

      {info.billingMode !== 'shopify' && (
        <Card>
          <CardHeader>
            <CardTitle>Shopify access token</CardTitle>
            <CardDescription>
              {info.connected ? `Connected to ${info.shopDomain}. Save a new token to replace the current one.` : 'Not connected to Shopify.'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form
              className="max-w-xl space-y-4"
              autoComplete="off"
              onSubmit={event => { event.preventDefault(); void send('save'); }}
            >
              <div className="space-y-1.5">
                <Label htmlFor="direct-shop">Store address</Label>
                <Input id="direct-shop" value={shopUrl} onChange={event => setShopUrl(event.target.value)} placeholder="your-store.myshopify.com" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="direct-token">Admin API access token</Label>
                <Input id="direct-token" type="password" value={accessToken} onChange={event => setAccessToken(event.target.value)} autoComplete="new-password" />
                <p className="text-xs text-muted-foreground">From the client&apos;s own custom app. Stored encrypted and never shown again.</p>
              </div>
              {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
              <div className="flex flex-wrap gap-2">
                <Button type="submit" disabled={busy !== null || !shopUrl.trim() || !accessToken.trim()}>
                  {busy === 'save' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Save
                </Button>
                <Button type="button" variant="outline" onClick={() => send('test')} disabled={busy !== null || !shopUrl.trim() || !accessToken.trim()}>
                  {busy === 'test' && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  Test only
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}
      {info.billingMode === 'shopify' && error && <p role="alert" className="text-sm text-red-600">{error}</p>}

      <CustomerSyncSettings storeId={storeId} />
    </div>
  );
}
