'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Loader2, MessageSquare, StickyNote, Images, History, ExternalLink } from 'lucide-react';
import { InternalNotes } from '@/components/chat/InternalNotes';
import { MediaThumb } from '@/components/chat/MediaUploader';
import { mediaViewPath } from '@/lib/storage/media-path';
import { formatIST } from '@/lib/utils/ist';
import { cn } from '@/lib/utils';

interface ActivityItem {
  id: string;
  at: string;
  kind: string;
  title: string;
  detail?: string;
  tone?: 'default' | 'success' | 'warning' | 'danger';
}

interface Msg {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  type: string;
  content: string | null;
  mediaUrl: string | null;
  status: string;
  createdAt: string;
}

const TONES: Record<string, string> = {
  success: 'bg-green-500',
  warning: 'bg-amber-500',
  danger: 'bg-red-500',
  default: 'bg-blue-500',
};

type Tab = 'timeline' | 'messages' | 'notes' | 'media';

/** Timeline / Messages / Notes / Media for one contact. */
export function ContactProfileTabs({ contactId }: { contactId: string }) {
  const [tab, setTab] = useState<Tab>('timeline');
  const [activity, setActivity] = useState<ActivityItem[] | null>(null);
  const [thread, setThread] = useState<{ conversation: { id: string } | null; messages: Msg[] } | null>(null);
  const [media, setMedia] = useState<{ id: string; type: string; url: string; fileName: string; createdAt: string; source: string }[] | null>(null);

  useEffect(() => {
    fetch(`/api/contacts/${contactId}/activity`)
      .then(r => (r.ok ? r.json() : { activity: [] }))
      .then(d => setActivity(d.activity || []))
      .catch(() => setActivity([]));
    fetch(`/api/contacts/${contactId}/messages`)
      .then(r => (r.ok ? r.json() : { conversation: null, messages: [] }))
      .then(setThread)
      .catch(() => setThread({ conversation: null, messages: [] }));
  }, [contactId]);

  useEffect(() => {
    if (tab !== 'media' || media) return;
    fetch(`/api/media/library?contactId=${contactId}&source=all`)
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then(d => setMedia(d.items || []))
      .catch(() => setMedia([]));
  }, [tab, media, contactId]);

  const conversationId = thread?.conversation?.id ?? null;
  const tabs: { key: Tab; label: string; icon: React.ElementType }[] = [
    { key: 'timeline', label: 'Timeline', icon: History },
    { key: 'messages', label: 'Messages', icon: MessageSquare },
    { key: 'notes', label: 'Notes', icon: StickyNote },
    { key: 'media', label: 'Media', icon: Images },
  ];

  return (
    <div className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-1 overflow-x-auto border-b px-3 pt-2">
        {tabs.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={cn(
              'flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm',
              tab === t.key ? 'border-green-600 font-medium text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-800',
            )}
          >
            <t.icon className="h-4 w-4" />
            {t.label}
          </button>
        ))}
        {conversationId && (
          <Link href={`/chat?c=${conversationId}`} className="ml-auto flex items-center gap-1 px-2 py-2 text-xs text-blue-600 hover:underline">
            Open in Live Chat <ExternalLink className="h-3 w-3" />
          </Link>
        )}
      </div>

      <div className="p-4 sm:p-6">
        {tab === 'timeline' &&
          (activity === null ? (
            <Spinner />
          ) : activity.length === 0 ? (
            <Empty text="No activity yet. Carts, orders, journeys, campaigns and opt-ins will show here." />
          ) : (
            <ol className="relative space-y-4 border-l border-gray-200 pl-5">
              {activity.map(item => (
                <li key={item.id} className="relative">
                  <span className={cn('absolute -left-[25px] top-1.5 h-2.5 w-2.5 rounded-full ring-4 ring-white', TONES[item.tone ?? 'default'])} />
                  <p className="text-sm font-medium text-gray-900">{item.title}</p>
                  {item.detail && <p className="text-xs text-gray-500">{item.detail}</p>}
                  <p className="text-[11px] text-gray-400">{formatIST(item.at)}</p>
                </li>
              ))}
            </ol>
          ))}

        {tab === 'messages' &&
          (thread === null ? (
            <Spinner />
          ) : thread.messages.length === 0 ? (
            <Empty text="No WhatsApp messages with this contact yet." />
          ) : (
            <div className="max-h-[520px] space-y-2 overflow-y-auto rounded-lg bg-[#efeae2] p-3">
              {thread.messages.map(m => (
                <div key={m.id} className={cn('flex', m.direction === 'OUTBOUND' ? 'justify-end' : 'justify-start')}>
                  <div className={cn('max-w-[75%] rounded-lg px-3 py-1.5 text-sm shadow-sm', m.direction === 'OUTBOUND' ? 'bg-[#d9fdd3]' : 'bg-white')}>
                    {m.mediaUrl?.startsWith('r2:') && m.type === 'IMAGE' ? (
                      <img src={mediaViewPath(m.mediaUrl.slice(3))} alt="" className="mb-1 max-h-48 rounded" />
                    ) : m.type !== 'TEXT' && m.type !== 'TEMPLATE' ? (
                      <p className="text-xs italic text-gray-500">[{m.type.toLowerCase()}]</p>
                    ) : null}
                    {m.content && <p className="whitespace-pre-wrap text-gray-800">{m.content}</p>}
                    <p className="mt-0.5 text-right text-[10px] text-gray-500">
                      {formatIST(m.createdAt)} · {m.status.toLowerCase()}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          ))}

        {tab === 'notes' &&
          (thread === null ? (
            <Spinner />
          ) : conversationId ? (
            <NotesHost conversationId={conversationId} />
          ) : (
            <Empty text="Notes are attached to the WhatsApp conversation. Start a chat with this contact to add notes." />
          ))}

        {tab === 'media' &&
          (media === null ? (
            <Spinner />
          ) : media.length === 0 ? (
            <Empty text="No files sent or received with this contact yet." />
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {media.map(item => (
                <a key={item.id} href={item.url} target="_blank" rel="noopener noreferrer" className="overflow-hidden rounded-lg border hover:border-green-500">
                  <MediaThumb type={item.type} url={item.url} />
                  <p className="truncate px-2 pt-1 text-[11px] text-gray-600">{item.fileName}</p>
                  <p className="px-2 pb-1 text-[10px] text-gray-400">
                    {item.source === 'inbound' ? 'From customer' : 'Sent'} · {formatIST(item.createdAt)}
                  </p>
                </a>
              ))}
            </div>
          ))}
      </div>
    </div>
  );
}

/** InternalNotes uses react-query; this page has no app-wide client, so give it one. */
function NotesHost({ conversationId }: { conversationId: string }) {
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <InternalNotes conversationId={conversationId} defaultOpen />
    </QueryClientProvider>
  );
}

const Spinner = () => (
  <div className="flex justify-center py-10">
    <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
  </div>
);
const Empty = ({ text }: { text: string }) => <p className="py-10 text-center text-sm text-gray-500">{text}</p>;
