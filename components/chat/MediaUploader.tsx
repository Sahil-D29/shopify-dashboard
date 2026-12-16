'use client';

import { useEffect, useRef, useState } from 'react';
import { Paperclip, Image as ImageIcon, FileText, Music, FolderOpen, X, Loader2, Send } from 'lucide-react';
import { toast } from 'sonner';
import { MEDIA_RULES, checkMedia, type WhatsAppMediaKind } from '@/lib/whatsapp/media-rules';

/** A file ready to send: either a local file (uploaded on send) or one already in the media library. */
export type PendingMedia =
  | { source: 'file'; file: File; kind: WhatsAppMediaKind; previewUrl: string }
  | { source: 'library'; key: string; kind: WhatsAppMediaKind; fileName: string; mimeType: string; previewUrl: string };

const ACCEPT: Record<'visual' | 'document' | 'audio', string> = {
  visual: [...MEDIA_RULES.image.mimeTypes, ...MEDIA_RULES.video.mimeTypes].join(','),
  document: MEDIA_RULES.document.mimeTypes.join(',') + ',.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv',
  audio: MEDIA_RULES.audio.mimeTypes.join(',') + ',.mp3,.m4a,.aac,.ogg,.amr',
};

/** Validate a picked/pasted/dropped file against WhatsApp limits; toast and return null if it can't be sent. */
export function toPendingMedia(file: File): PendingMedia | null {
  const check = checkMedia(file.type, file.size);
  if (!check.ok) {
    toast.error(check.error);
    return null;
  }
  return { source: 'file', file, kind: check.kind, previewUrl: URL.createObjectURL(file) };
}

/** Upload (if needed) and send one file into a conversation. */
export async function sendMediaToConversation(conversationId: string, media: PendingMedia, caption: string) {
  let key: string;
  let mimeType: string;
  let fileName: string;
  if (media.source === 'file') {
    const form = new FormData();
    form.append('file', media.file);
    form.append('purpose', 'chat');
    const up = await fetch('/api/media/upload', { method: 'POST', body: form });
    const upData = await up.json().catch(() => ({}));
    if (!up.ok) throw new Error(upData.error || 'Upload failed');
    key = upData.key;
    mimeType = upData.mimeType;
    fileName = upData.fileName;
  } else {
    key = media.key;
    mimeType = media.mimeType;
    fileName = media.fileName;
  }
  const res = await fetch('/api/chat/send-media', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId,
      mediaUrl: `r2:${key}`,
      mediaType: mimeType,
      type: media.kind,
      caption: media.kind === 'audio' ? undefined : caption || undefined,
      fileName: media.kind === 'document' ? fileName : undefined,
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Failed to send file');
}

interface AttachmentButtonProps {
  disabled?: boolean;
  onPick: (media: PendingMedia) => void;
}

/** Paperclip menu: Photo & video · Document · Audio · From library. */
export function AttachmentButton({ disabled, onPick }: AttachmentButtonProps) {
  const [open, setOpen] = useState(false);
  const [showLibrary, setShowLibrary] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [open]);

  const pick = (accept: string) => {
    setOpen(false);
    if (!inputRef.current) return;
    inputRef.current.accept = accept;
    inputRef.current.value = '';
    inputRef.current.click();
  };

  return (
    <div className="relative" ref={menuRef}>
      <input
        ref={inputRef}
        type="file"
        className="hidden"
        onChange={e => {
          const file = e.target.files?.[0];
          if (!file) return;
          const media = toPendingMedia(file);
          if (media) onPick(media);
        }}
      />
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen(o => !o)}
        className="rounded-full p-1.5 text-gray-400 transition-colors hover:bg-gray-100 hover:text-gray-600 disabled:opacity-40"
        title={disabled ? 'Files can be sent only within 24h of the customer’s last message' : 'Attach'}
      >
        <Paperclip className="h-5 w-5" />
      </button>
      {open && (
        <div className="absolute bottom-full left-0 z-50 mb-2 w-52 rounded-lg border bg-white py-1 shadow-lg">
          {[
            { label: 'Photo or video', hint: 'JPG, PNG, MP4', icon: ImageIcon, onClick: () => pick(ACCEPT.visual) },
            { label: 'Document', hint: 'PDF, Word, Excel…', icon: FileText, onClick: () => pick(ACCEPT.document) },
            { label: 'Audio file', hint: 'MP3, M4A, OGG', icon: Music, onClick: () => pick(ACCEPT.audio) },
            { label: 'From media library', hint: 'Saved files', icon: FolderOpen, onClick: () => { setOpen(false); setShowLibrary(true); } },
          ].map(item => (
            <button
              key={item.label}
              onClick={item.onClick}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-gray-50"
            >
              <item.icon className="h-4 w-4 text-gray-500" />
              <span>
                <span className="block text-sm text-gray-800">{item.label}</span>
                <span className="block text-[10px] text-gray-400">{item.hint}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {showLibrary && (
        <LibraryPicker
          onClose={() => setShowLibrary(false)}
          onPick={item => {
            setShowLibrary(false);
            onPick(item);
          }}
        />
      )}
    </div>
  );
}

interface LibraryItem {
  id: string;
  key: string;
  fileName: string;
  mimeType: string;
  type: string;
  url: string;
}

/** Choose a file saved in the media library. */
export function LibraryPicker({ onClose, onPick }: { onClose: () => void; onPick: (m: PendingMedia) => void }) {
  const [items, setItems] = useState<LibraryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [type, setType] = useState('all');

  useEffect(() => {
    fetch(`/api/media/library?source=library&type=${type}`)
      .then(r => (r.ok ? r.json() : { items: [] }))
      .then(d => setItems(d.items || []))
      .catch(() => setItems([]))
      .finally(() => setLoading(false));
  }, [type]);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[80vh] w-full max-w-2xl flex-col rounded-lg bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="text-sm font-semibold">Media library</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex gap-1 border-b px-4 py-2">
          {['all', 'image', 'video', 'audio', 'document'].map(t => (
            <button
              key={t}
              onClick={() => {
                if (t === type) return;
                setLoading(true);
                setType(t);
              }}
              className={`rounded-full px-3 py-1 text-xs capitalize ${type === t ? 'bg-green-600 text-white' : 'bg-gray-100 text-gray-600'}`}
            >
              {t}
            </button>
          ))}
        </div>
        <div className="grid flex-1 grid-cols-3 gap-3 overflow-y-auto p-4 sm:grid-cols-4">
          {loading ? (
            <div className="col-span-full flex justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
            </div>
          ) : items.length === 0 ? (
            <p className="col-span-full py-8 text-center text-sm text-gray-500">
              No files yet. Upload files on the Media page to reuse them here.
            </p>
          ) : (
            items.map(item => (
              <button
                key={item.id}
                onClick={() =>
                  onPick({
                    source: 'library',
                    key: item.key,
                    kind: item.type as WhatsAppMediaKind,
                    fileName: item.fileName,
                    mimeType: item.mimeType,
                    previewUrl: item.url,
                  })
                }
                className="group overflow-hidden rounded-lg border text-left hover:border-green-500"
              >
                <MediaThumb type={item.type} url={item.url} />
                <p className="truncate px-2 py-1 text-[11px] text-gray-600">{item.fileName}</p>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}

export function MediaThumb({ type, url }: { type: string; url: string }) {
  if (type === 'image' || type === 'sticker') {
    return <img src={url} alt="" loading="lazy" className="h-24 w-full bg-gray-50 object-cover" />;
  }
  const Icon = type === 'video' ? ImageIcon : type === 'audio' ? Music : FileText;
  return (
    <div className="flex h-24 w-full items-center justify-center bg-gray-50">
      <Icon className="h-8 w-8 text-gray-400" />
      <span className="ml-1 text-[10px] uppercase text-gray-400">{type}</span>
    </div>
  );
}

/** Preview + caption before sending a file. */
export function MediaSendDialog({
  conversationId,
  media,
  onClose,
  onSent,
}: {
  conversationId: string;
  media: PendingMedia;
  onClose: () => void;
  onSent: () => void;
}) {
  const [caption, setCaption] = useState('');
  const [sending, setSending] = useState(false);
  const name = media.source === 'file' ? media.file.name : media.fileName;

  useEffect(
    () => () => {
      if (media.source === 'file') URL.revokeObjectURL(media.previewUrl);
    },
    [media],
  );

  const send = async () => {
    setSending(true);
    try {
      await sendMediaToConversation(conversationId, media, caption.trim());
      toast.success('Sent');
      onSent();
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-md rounded-lg bg-white shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b px-4 py-3">
          <h3 className="truncate text-sm font-semibold">Send {media.kind}</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex max-h-[55vh] justify-center overflow-auto bg-gray-50 p-4">
          {media.kind === 'image' ? (
            <img src={media.previewUrl} alt={name} className="max-h-[50vh] rounded" />
          ) : media.kind === 'video' ? (
            <video src={media.previewUrl} controls className="max-h-[50vh] rounded" />
          ) : media.kind === 'audio' ? (
            <audio src={media.previewUrl} controls className="w-full" />
          ) : (
            <div className="flex items-center gap-2 py-6 text-sm text-gray-700">
              <FileText className="h-8 w-8 text-blue-500" />
              <span className="break-all">{name}</span>
            </div>
          )}
        </div>
        <div className="flex items-center gap-2 border-t px-4 py-3">
          {media.kind !== 'audio' ? (
            <input
              autoFocus
              value={caption}
              onChange={e => setCaption(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && !sending && send()}
              placeholder="Add a caption (optional)"
              className="flex-1 rounded-md border px-3 py-1.5 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
            />
          ) : (
            <span className="flex-1 truncate text-xs text-gray-500">{name}</span>
          )}
          <button
            onClick={send}
            disabled={sending}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
            title="Send"
          >
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </button>
        </div>
      </div>
    </div>
  );
}
