'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Upload, Loader2, Trash2, Copy, ExternalLink, AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { PageActions, PageContainer, PageHeader } from '@/components/layout/PageLayout';
import { MediaThumb } from '@/components/chat/MediaUploader';
import { MEDIA_RULES, checkMedia } from '@/lib/whatsapp/media-rules';
import { formatIST } from '@/lib/utils/ist';
import { useTenant } from '@/lib/tenant/tenant-context';

interface Item {
  id: string;
  key: string;
  fileName: string;
  mimeType: string;
  type: string;
  size: number;
  source: string;
  createdAt: string;
  url: string;
  publicUrl?: string | null;
}

const TYPES = ['all', 'image', 'video', 'audio', 'document'] as const;
const ACCEPT = Object.values(MEDIA_RULES).flatMap(r => r.mimeTypes).join(',') + ',.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.mp3,.m4a,.ogg';

const prettySize = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function MediaLibraryPage() {
  const { currentStore } = useTenant();
  const [type, setType] = useState<(typeof TYPES)[number]>('all');
  const [source, setSource] = useState<'library' | 'chat'>('library');
  const [items, setItems] = useState<Item[]>([]);
  const [configured, setConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(0);
  const [cursor, setCursor] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(
    async (append = false, from: string | null = null) => {
      setLoading(true);
      try {
        const qs = new URLSearchParams({ type, source, ...(from ? { cursor: from } : {}) });
        const res = await fetch(`/api/media/library?${qs}`, { headers: currentStore?.id ? { 'x-store-id': currentStore.id } : {} });
        const data = res.ok ? await res.json() : { items: [] };
        setConfigured(data.configured !== false);
        setItems(prev => (append ? [...prev, ...(data.items || [])] : data.items || []));
        setCursor(data.nextCursor ?? null);
      } finally {
        setLoading(false);
      }
    },
    [type, source, currentStore?.id],
  );

  useEffect(() => {
    load();
  }, [load]);

  const upload = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      const check = checkMedia(file.type, file.size);
      if (!check.ok) {
        toast.error(`${file.name}: ${check.error}`);
        continue;
      }
      setUploading(n => n + 1);
      try {
        const form = new FormData();
        form.append('file', file);
        form.append('purpose', 'library');
        const res = await fetch('/api/media/upload', { method: 'POST', body: form });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Upload failed');
        toast.success(`Uploaded ${file.name}`);
      } catch (err) {
        toast.error(`${file.name}: ${err instanceof Error ? err.message : 'Upload failed'}`);
      } finally {
        setUploading(n => n - 1);
      }
    }
    setSource('library');
    load();
  };

  const remove = async (item: Item) => {
    if (!confirm(`Delete ${item.fileName}? Campaigns or chats that already used it may stop showing it.`)) return;
    const res = await fetch(item.url, { method: 'DELETE' });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return toast.error(data.error || 'Delete failed');
    setItems(prev => prev.filter(i => i.id !== item.id));
    toast.success('Deleted');
  };

  const copyLink = async (item: Item) => {
    // Permanent link: paste it into a campaign or journey media header.
    if (!item.publicUrl) return toast.error('Only saved files have a shareable link');
    await navigator.clipboard.writeText(item.publicUrl);
    toast.success('Link copied — paste it into a campaign or journey media field');
  };

  return (
    <PageContainer className="space-y-4 sm:space-y-6">
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
        <PageHeader
          title="Media Library"
          description="Images, videos, audio and documents to reuse in Live Chat. Files your customers send are kept here too."
          actions={
            <PageActions>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="hidden"
                onChange={e => e.target.files && upload(e.target.files)}
              />
              <Button onClick={() => inputRef.current?.click()} disabled={!configured || uploading > 0} className="bg-blue-600 hover:bg-blue-700">
                {uploading ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Upload className="mr-2 h-4 w-4" />}
                {uploading ? `Uploading ${uploading}…` : 'Upload files'}
              </Button>
            </PageActions>
          }
        />
      </div>

      {!configured && (
        <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          File storage isn’t set up on this server yet, so uploads and media in Live Chat are unavailable. (Admin: add the R2 settings.)
        </div>
      )}

      <div
        className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6"
        onDragOver={e => e.preventDefault()}
        onDrop={e => {
          e.preventDefault();
          if (e.dataTransfer.files?.length) upload(e.dataTransfer.files);
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex gap-1 rounded-lg border p-1">
            {(['library', 'chat'] as const).map(s => (
              <button
                key={s}
                onClick={() => setSource(s)}
                className={`rounded px-3 py-1 text-sm ${source === s ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100'}`}
              >
                {s === 'library' ? 'Saved files' : 'Chat files'}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            {TYPES.map(t => (
              <button
                key={t}
                onClick={() => setType(t)}
                className={`rounded-full px-3 py-1 text-xs capitalize ${type === t ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600'}`}
              >
                {t}
              </button>
            ))}
          </div>
        </div>

        {loading && !items.length ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-6 w-6 animate-spin text-gray-400" />
          </div>
        ) : items.length === 0 ? (
          <p className="py-12 text-center text-sm text-gray-500">
            {source === 'library' ? 'No saved files yet. Upload or drag files here.' : 'No files sent or received in chats yet.'}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
            {items.map(item => (
              <div key={item.id} className="group overflow-hidden rounded-lg border">
                <a href={item.url} target="_blank" rel="noopener noreferrer">
                  <MediaThumb type={item.type} url={item.url} />
                </a>
                <div className="space-y-0.5 px-2 py-1.5">
                  <p className="truncate text-xs font-medium text-gray-700" title={item.fileName}>
                    {item.fileName}
                  </p>
                  <p className="text-[10px] text-gray-400">
                    {prettySize(item.size)} · {formatIST(item.createdAt)}
                    {item.source === 'inbound' ? ' · from customer' : ''}
                  </p>
                  <div className="flex gap-1 pt-1">
                    <a href={item.url} target="_blank" rel="noopener noreferrer" className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700" title="Open">
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                    {item.publicUrl && (
                      <button onClick={() => copyLink(item)} className="rounded p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-700" title="Copy link for campaigns">
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {item.source === 'library' && (
                      <button onClick={() => remove(item)} className="rounded p-1 text-gray-400 hover:bg-red-50 hover:text-red-600" title="Delete">
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        {cursor && (
          <div className="flex justify-center">
            <Button variant="outline" onClick={() => load(true, cursor)} disabled={loading}>
              Load more
            </Button>
          </div>
        )}
      </div>
    </PageContainer>
  );
}
