'use client';

import { useQuery } from '@tanstack/react-query';
import { formatDistanceToNow, format } from 'date-fns';
import { Activity, ShoppingCart, Zap, Megaphone, ShieldCheck, IndianRupee, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ActivityItem {
  id: string;
  at: string;
  kind: 'event' | 'journey' | 'campaign' | 'consent' | 'order';
  title: string;
  detail?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}

const ICONS = {
  event: ShoppingCart,
  journey: Zap,
  campaign: Megaphone,
  consent: ShieldCheck,
  order: IndianRupee,
} as const;

const TONES = {
  default: 'bg-gray-100 text-gray-500',
  success: 'bg-green-100 text-green-600',
  warning: 'bg-amber-100 text-amber-600',
  danger: 'bg-red-100 text-red-600',
} as const;

export function ContactActivity({ conversationId }: { conversationId: string }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['conversationActivity', conversationId],
    queryFn: async () => {
      const res = await fetch(`/api/chat/conversations/${conversationId}/activity`);
      if (!res.ok) throw new Error('Failed to load activity');
      return (await res.json()) as { activity: ActivityItem[] };
    },
    refetchInterval: 30000,
  });
  const items = data?.activity ?? [];

  return (
    <div className="border-b px-4 py-4">
      <h4 className="mb-3 flex items-center gap-1.5 text-xs font-semibold uppercase text-gray-400">
        <Activity className="h-3.5 w-3.5" />
        Activity
      </h4>
      {isLoading ? (
        <div className="flex justify-center py-3"><Loader2 className="h-4 w-4 animate-spin text-gray-400" /></div>
      ) : isError ? (
        <p className="text-xs text-red-600">Could not load activity.</p>
      ) : items.length === 0 ? (
        <p className="text-xs text-gray-500">No activity yet.</p>
      ) : (
        <ol className="relative space-y-3 before:absolute before:left-[11px] before:top-1 before:bottom-1 before:w-px before:bg-gray-200">
          {items.map(item => {
            const Icon = ICONS[item.kind] ?? Activity;
            const date = new Date(item.at);
            return (
              <li key={item.id} className="relative flex gap-2.5">
                <span className={cn('relative z-10 flex h-6 w-6 shrink-0 items-center justify-center rounded-full', TONES[item.tone ?? 'default'])}>
                  <Icon className="h-3.5 w-3.5" />
                </span>
                <div className="min-w-0 pt-0.5">
                  <p className="text-xs font-medium text-gray-800">{item.title}</p>
                  {item.detail && <p className="truncate text-xs text-gray-500" title={item.detail}>{item.detail}</p>}
                  <p className="text-[10px] text-gray-400" title={format(date, 'MMM d, yyyy HH:mm')}>
                    {formatDistanceToNow(date, { addSuffix: true })}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
