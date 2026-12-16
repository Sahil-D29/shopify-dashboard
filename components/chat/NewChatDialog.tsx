'use client';

import { useEffect, useState } from 'react';
import { X, Search, Loader2, Phone, User } from 'lucide-react';
import { TemplatePicker, type TemplateTarget } from './TemplatePicker';

interface ContactHit {
  id: string;
  phone: string;
  name: string | null;
  firstName: string | null;
  optInStatus: string;
}

interface NewChatDialogProps {
  storeId: string | null;
  agentName?: string | null;
  storeName?: string | null;
  onClose: () => void;
  onStarted: (conversationId?: string) => void;
}

/**
 * Message one customer — an existing contact or any new number — without a campaign.
 * WhatsApp only allows a business to start a conversation with an approved template,
 * so step 2 is the template panel.
 */
export function NewChatDialog({ storeId, agentName, storeName, onClose, onStarted }: NewChatDialogProps) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<ContactHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [target, setTarget] = useState<TemplateTarget | null>(null);
  const [newName, setNewName] = useState('');

  const digits = query.replace(/[^\d]/g, '');
  const looksLikePhone = digits.length >= 10 && /^[+\d\s()-]+$/.test(query.trim());

  useEffect(() => {
    if (!query.trim()) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const headers: Record<string, string> = {};
        if (storeId) headers['x-store-id'] = storeId;
        const res = await fetch(`/api/contacts?limit=8&search=${encodeURIComponent(query.trim())}`, { headers });
        const data = res.ok ? await res.json() : { contacts: [] };
        setResults(data.contacts || []);
      } catch {
        setResults([]);
      } finally {
        setLoading(false);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query, storeId]);

  if (target) {
    return (
      <TemplatePicker
        target={target}
        agentName={agentName}
        storeName={storeName}
        onClose={onClose}
        onSent={conversationId => onStarted(conversationId)}
      />
    );
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[80vh] w-full max-w-md flex-col rounded-lg bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="text-sm font-semibold">New message</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="border-b px-4 py-3">
          <div className="relative">
            <Search className="absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
            <input
              autoFocus
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Search a contact, or type a number with country code"
              className="w-full rounded-md border py-1.5 pl-8 pr-3 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
            />
          </div>
          <p className="mt-2 text-[11px] text-gray-500">
            WhatsApp lets a business start a chat only with an approved template. Once the customer replies, you can chat freely for 24h.
          </p>
        </div>
        <div className="flex-1 overflow-y-auto p-2">
          {loading && (
            <div className="flex justify-center py-4">
              <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
            </div>
          )}
          {results.map(c => (
            <button
              key={c.id}
              disabled={c.optInStatus === 'OPTED_OUT'}
              onClick={() => setTarget({ contactId: c.id, name: c.firstName || c.name })}
              className="flex w-full items-center gap-3 rounded-lg p-2.5 text-left hover:bg-gray-50 disabled:opacity-50"
            >
              <User className="h-4 w-4 text-gray-400" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-gray-800">{c.name || c.firstName || c.phone}</p>
                <p className="text-xs text-gray-500">
                  {c.phone}
                  {c.optInStatus === 'OPTED_OUT' ? ' · opted out' : ''}
                </p>
              </div>
            </button>
          ))}
          {looksLikePhone && (
            <div className="mt-1 rounded-lg border border-dashed p-3">
              <p className="flex items-center gap-1.5 text-sm font-medium text-gray-700">
                <Phone className="h-4 w-4 text-gray-400" />
                Message {query.trim()}
              </p>
              <input
                value={newName}
                onChange={e => setNewName(e.target.value)}
                placeholder="Customer name (optional)"
                className="mt-2 w-full rounded-md border px-2.5 py-1.5 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
              />
              <button
                onClick={() => setTarget({ phone: query.trim(), name: newName.trim() || null })}
                className="mt-2 w-full rounded-md bg-green-600 py-1.5 text-sm font-medium text-white hover:bg-green-700"
              >
                Choose template
              </button>
            </div>
          )}
          {!loading && !results.length && query.trim() && !looksLikePhone && (
            <p className="py-6 text-center text-sm text-gray-500">No contacts found. Type a full number to message someone new.</p>
          )}
        </div>
      </div>
    </div>
  );
}
