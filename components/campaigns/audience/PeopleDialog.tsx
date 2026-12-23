'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { useTenant } from '@/lib/tenant/tenant-context';
import { parseAudience, type CampaignAudience } from '@/lib/campaigns/audience-definition';

interface PeoplePage { total: number; page: number; pages: number; people: Array<{ id: string; name: string; phone: string; reason?: string }> }

/** Who will get the message and who is left out, with the reason. Read-only. */
export function PeopleDialog({ audience, willSend, open, onOpenChange }: { audience: CampaignAudience; willSend: number; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { currentStore } = useTenant();
  const storeId = currentStore?.id;
  const [show, setShow] = useState<'included' | 'left_out'>('included');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<PeoplePage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/campaigns/audience-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(storeId ? { 'x-store-id': storeId } : {}) },
          body: JSON.stringify({ audience: parseAudience(audience), people: { page, search, show } }),
          signal: controller.signal,
        });
        const body = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(body.error || 'The list could not be loaded.');
        setData(body);
      } catch (cause) {
        if (controller.signal.aborted) return;
        setData(null);
        setError(cause instanceof Error ? cause.message : 'The list could not be loaded.');
      }
      if (!controller.signal.aborted) setLoading(false);
    }, search ? 350 : 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, audience, storeId, show, search, page]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
        <DialogHeader><DialogTitle>People in this campaign</DialogTitle></DialogHeader>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-gray-200 p-0.5" role="group" aria-label="Which people">
            {([['included', `Will get it (${willSend.toLocaleString('en-IN')})`], ['left_out', 'Left out']] as const).map(([value, label]) => (
              <button key={value} type="button" aria-pressed={show === value} onClick={() => { setShow(value); setPage(1); setData(null); }} className={`rounded px-3 py-1.5 text-sm ${show === value ? 'bg-blue-600 text-white' : 'text-gray-600 hover:text-gray-900'}`}>{label}</button>
            ))}
          </div>
          <Input value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} placeholder="Search name or number" className="h-9 min-w-[180px] flex-1" />
        </div>
        <div className="min-h-[240px] flex-1 overflow-y-auto rounded-lg border border-gray-200">
          {error ? <p role="alert" className="p-6 text-center text-sm text-red-600">{error}</p>
            : !data ? <p className="flex items-center justify-center gap-2 p-10 text-sm text-gray-500"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
              : data.people.length === 0 ? <p className="p-10 text-center text-sm text-gray-500">Nobody here.</p>
                : (
                  <table className={`w-full text-sm ${loading ? 'opacity-50' : ''}`}>
                    <thead className="sticky top-0 bg-gray-50 text-left text-xs text-gray-500">
                      <tr><th className="px-4 py-2 font-medium">Name</th><th className="px-4 py-2 font-medium">Number</th>{show === 'left_out' && <th className="px-4 py-2 font-medium">Why</th>}</tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100">
                      {data.people.map((person, i) => (
                        <tr key={`${person.id}-${i}`}>
                          <td className="px-4 py-2 text-gray-900">{person.name || '–'}</td>
                          <td className="px-4 py-2 text-gray-600">{/^\d+$/.test(person.phone) ? `+${person.phone}` : person.phone && !person.phone.includes(':') ? person.phone : '–'}</td>
                          {show === 'left_out' && <td className="px-4 py-2 text-gray-600">{person.reason}</td>}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
        </div>
        {data && data.pages > 1 && (
          <div className="flex items-center justify-between text-sm text-gray-600">
            <span>{data.total.toLocaleString('en-IN')} people · page {data.page} of {data.pages}</span>
            <div className="flex gap-1">
              <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Previous page" disabled={page <= 1 || loading} onClick={() => setPage(page - 1)}><ChevronLeft className="h-4 w-4" /></Button>
              <Button type="button" variant="outline" size="icon" className="h-8 w-8" aria-label="Next page" disabled={page >= data.pages || loading} onClick={() => setPage(page + 1)}><ChevronRight className="h-4 w-4" /></Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
