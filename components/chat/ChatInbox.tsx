'use client';

import { useState, useEffect, useRef } from 'react';
import { Search, Loader2, SlidersHorizontal, X, SquarePen } from 'lucide-react';
import { useConversations } from '@/lib/hooks/useChat';
import { ConversationItem } from './ConversationItem';
import type { ChatFilters, ConversationStatus } from '@/lib/types/chat';
import { cn } from '@/lib/utils';

const STATUS_TABS: { label: string; value: ChatFilters['status'] }[] = [
  { label: 'All', value: 'ALL' },
  { label: 'Open', value: 'OPEN' },
  { label: 'Pending', value: 'PENDING' },
  { label: 'Resolved', value: 'RESOLVED' },
];

type ExtraFilters = {
  assignedTo: 'ALL' | 'ME' | 'UNASSIGNED';
  unread: boolean;
  optIn: NonNullable<ChatFilters['optIn']>;
  window: NonNullable<ChatFilters['window']>;
  since: NonNullable<ChatFilters['since']>;
  source: NonNullable<ChatFilters['source']>;
  sort: NonNullable<ChatFilters['sort']>;
};

const DEFAULT_FILTERS: ExtraFilters = {
  assignedTo: 'ALL',
  unread: false,
  optIn: 'ALL',
  window: 'ALL',
  since: 'ALL',
  source: 'ALL',
  sort: 'newest',
};

const FILTER_FIELDS: Array<{ key: keyof ExtraFilters; label: string; options: Array<{ value: string | boolean; label: string }> }> = [
  { key: 'assignedTo', label: 'Assigned to', options: [{ value: 'ALL', label: 'Anyone' }, { value: 'ME', label: 'Me' }, { value: 'UNASSIGNED', label: 'Unassigned' }] },
  { key: 'window', label: '24h window', options: [{ value: 'ALL', label: 'Any' }, { value: 'open', label: 'Open (can reply)' }, { value: 'closed', label: 'Closed (template only)' }] },
  { key: 'optIn', label: 'WhatsApp opt-in', options: [{ value: 'ALL', label: 'Any' }, { value: 'OPTED_IN', label: 'Opted in' }, { value: 'PENDING', label: 'Pending' }, { value: 'NOT_SET', label: 'Not set' }, { value: 'OPTED_OUT', label: 'Opted out' }] },
  { key: 'source', label: 'Automation', options: [{ value: 'ALL', label: 'Any' }, { value: 'journey', label: 'From journeys' }, { value: 'campaign', label: 'From campaigns' }] },
  { key: 'since', label: 'Last message', options: [{ value: 'ALL', label: 'Any time' }, { value: 'today', label: 'Last 24 hours' }, { value: '7d', label: 'Last 7 days' }, { value: '30d', label: 'Last 30 days' }] },
  { key: 'sort', label: 'Sort by', options: [{ value: 'newest', label: 'Newest first' }, { value: 'oldest', label: 'Oldest first' }, { value: 'unread', label: 'Most unread' }] },
  { key: 'unread', label: 'Unread', options: [{ value: true, label: 'Only' }] },
];

interface ChatInboxProps {
  storeId: string | null;
  activeConversationId: string | null;
  onSelectConversation: (id: string) => void;
  /** Start a chat with any contact or number (sends a template). */
  onNewMessage?: () => void;
}

export function ChatInbox({ storeId, activeConversationId, onSelectConversation, onNewMessage }: ChatInboxProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<ChatFilters['status']>('ALL');
  const [extra, setExtra] = useState<ExtraFilters>(DEFAULT_FILTERS);
  const [showFilters, setShowFilters] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);

  // Remember filters between visits.
  useEffect(() => {
    try {
      const saved = JSON.parse(window.localStorage.getItem('chat:filters') || 'null');
      if (saved && typeof saved === 'object') setExtra({ ...DEFAULT_FILTERS, ...saved });
    } catch { /* ignore */ }
  }, []);
  const updateExtra = (patch: Partial<ExtraFilters>) => {
    setExtra(prev => {
      const next = { ...prev, ...patch };
      window.localStorage.setItem('chat:filters', JSON.stringify(next));
      return next;
    });
  };

  // Close the panel on outside click.
  useEffect(() => {
    if (!showFilters) return;
    const onClick = (event: MouseEvent) => {
      if (panelRef.current && !panelRef.current.contains(event.target as Node)) setShowFilters(false);
    };
    document.addEventListener('mousedown', onClick);
    return () => document.removeEventListener('mousedown', onClick);
  }, [showFilters]);

  const filters: ChatFilters = {
    status: statusFilter,
    search: search || undefined,
    ...extra,
  };
  const activeChips = FILTER_FIELDS.flatMap(field => {
    const value = extra[field.key];
    if (field.key === 'sort' ? value === 'newest' : field.key === 'unread' ? !value : value === 'ALL') return [];
    const label = field.options.find(o => o.value === value)?.label ?? String(value);
    return [{ key: field.key, label: `${field.label}: ${label}` }];
  });

  const { data, isLoading } = useConversations(storeId, filters);
  const conversations = data?.conversations || [];

  return (
    <div className="flex h-full w-80 flex-col border-r bg-white">
      {/* Header */}
      <div className="border-b px-4 py-3">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-gray-900">Inbox</h2>
          {onNewMessage && (
            <button
              onClick={onNewMessage}
              className="flex items-center gap-1 rounded-md bg-green-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-green-700"
              title="Message any customer"
            >
              <SquarePen className="h-3.5 w-3.5" />
              New message
            </button>
          )}
        </div>
        {/* Search + filters */}
        <div className="relative mt-2 flex gap-2" ref={panelRef}>
          <div className="relative flex-1">
            <Search className="absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search name, phone, email..."
              className="w-full rounded-md border bg-gray-50 pl-8 pr-3 py-1.5 text-sm placeholder:text-gray-400 focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
            />
          </div>
          <button
            type="button"
            onClick={() => setShowFilters(open => !open)}
            aria-expanded={showFilters}
            title="Filters"
            className={cn(
              'relative flex items-center gap-1 rounded-md border px-2 text-xs font-medium',
              activeChips.length ? 'border-blue-300 bg-blue-50 text-blue-700' : 'bg-white text-gray-600 hover:bg-gray-50'
            )}
          >
            <SlidersHorizontal className="h-4 w-4" />
            {activeChips.length > 0 && (
              <span className="rounded-full bg-blue-600 px-1.5 text-[10px] leading-4 text-white">{activeChips.length}</span>
            )}
          </button>

          {showFilters && (
            <div className="absolute right-0 top-full z-30 mt-2 w-72 rounded-lg border bg-white p-3 shadow-lg">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-sm font-semibold text-gray-900">Filters</span>
                <button
                  type="button"
                  onClick={() => updateExtra(DEFAULT_FILTERS)}
                  className="text-xs text-blue-600 hover:underline"
                >
                  Reset
                </button>
              </div>
              <div className="space-y-2.5">
                {FILTER_FIELDS.filter(f => f.key !== 'unread').map(field => (
                  <label key={field.key} className="flex items-center justify-between gap-3 text-xs text-gray-600">
                    {field.label}
                    <select
                      value={String(extra[field.key])}
                      onChange={(e) => updateExtra({ [field.key]: e.target.value } as Partial<ExtraFilters>)}
                      className="w-40 rounded-md border bg-white px-2 py-1 text-xs text-gray-800"
                    >
                      {field.options.map(option => (
                        <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
                      ))}
                    </select>
                  </label>
                ))}
                <label className="flex items-center justify-between gap-3 text-xs text-gray-600">
                  Unread only
                  <input
                    type="checkbox"
                    checked={extra.unread}
                    onChange={(e) => updateExtra({ unread: e.target.checked })}
                    className="h-4 w-4 rounded border-gray-300"
                  />
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Active filter chips */}
        {activeChips.length > 0 && (
          <div className="mt-2 flex flex-wrap gap-1">
            {activeChips.map(chip => (
              <span key={chip.key} className="flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] text-blue-700">
                {chip.label}
                <button
                  type="button"
                  aria-label={`Remove ${chip.label}`}
                  onClick={() => updateExtra({ [chip.key]: DEFAULT_FILTERS[chip.key] } as Partial<ExtraFilters>)}
                >
                  <X className="h-3 w-3" />
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Status tabs */}
      <div className="flex border-b px-2">
        {STATUS_TABS.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setStatusFilter(tab.value)}
            className={cn(
              'flex-1 py-2 text-xs font-medium transition-colors border-b-2',
              statusFilter === tab.value
                ? 'border-blue-500 text-blue-600'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Conversation list */}
      <div className="flex-1 overflow-y-auto">
        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
          </div>
        ) : conversations.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-gray-500">No conversations found</p>
            {activeChips.length > 0 && (
              <button type="button" onClick={() => updateExtra(DEFAULT_FILTERS)} className="mt-2 text-xs text-blue-600 hover:underline">
                Clear filters
              </button>
            )}
          </div>
        ) : (
          <div className="divide-y">
            {conversations.map((conv) => (
              <ConversationItem
                key={conv.id}
                conversation={conv}
                isActive={conv.id === activeConversationId}
                onClick={() => onSelectConversation(conv.id)}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
