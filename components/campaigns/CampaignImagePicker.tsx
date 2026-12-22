'use client';

import { useRef, useState } from 'react';
import { ImageIcon, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface HeaderMediaChoice {
  mediaId?: string;
  mediaPreview?: string;
  mediaFileName?: string;
  mediaUrl?: string;
}

/** A small copy for previews: the uploaded file lives at Meta, which gives no public link to it. */
async function thumbnail(file: File): Promise<string | undefined> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 480 / bitmap.width);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext('2d');
    if (!context) return undefined;
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/jpeg', 0.75);
  } catch {
    return undefined;
  }
}

/** Header file of a campaign: the approved one, or another one uploaded for this campaign. */
export function CampaignImagePicker({ kind, approvedUrl, value, onChange }: {
  kind: 'image' | 'video' | 'document';
  approvedUrl?: string;
  value: HeaderMediaChoice;
  onChange: (choice: HeaderMediaChoice) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const changed = Boolean(value.mediaId || value.mediaUrl);
  const shown = [value.mediaPreview, value.mediaUrl, changed ? undefined : approvedUrl].find(url => /^(https:|data:image\/)/i.test(url ?? ''));
  const accept = kind === 'image' ? 'image/jpeg,image/png' : kind === 'video' ? 'video/mp4' : 'application/pdf';

  const upload = async (file: File) => {
    setError('');
    setUploading(true);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('type', kind);
      form.set('purpose', 'send');
      const response = await fetch('/api/whatsapp/templates/media', { method: 'POST', body: form });
      const data = await response.json().catch(() => ({}));
      if (!response.ok || !data.mediaId) throw new Error(data.error || 'Upload failed. Please try again.');
      onChange({ mediaId: data.mediaId, mediaFileName: file.name, mediaPreview: kind === 'image' ? await thumbnail(file) : undefined, mediaUrl: undefined });
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Upload failed. Please try again.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <section className="space-y-2">
      <p className="text-[13px] font-semibold capitalize text-[#4A4139]">{kind}</p>
      <div className="flex items-center gap-4 rounded-xl border border-[#E8E4DE] bg-white p-3">
        <div className="flex h-20 w-32 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
          {kind === 'image' && shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={shown} alt="Header image for this campaign" className="h-full w-full object-cover" />
          ) : <ImageIcon className="h-7 w-7 text-gray-400" />}
        </div>
        <div className="min-w-0 space-y-2">
          <p className="truncate text-xs text-[#4A4139]">
            {changed ? `Using ${value.mediaFileName ?? 'your own file'} for this campaign` : `Using the approved ${kind}`}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={uploading} onClick={() => inputRef.current?.click()}>
              {uploading ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />Uploading…</> : `Change ${kind}`}
            </Button>
            {changed && !uploading ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ mediaId: undefined, mediaPreview: undefined, mediaFileName: undefined, mediaUrl: undefined })}>
                Use approved {kind}
              </Button>
            ) : null}
          </div>
          <p className="text-[11px] text-[#8B7F76]">
            {kind === 'image' ? 'JPG or PNG, up to 5 MB.' : kind === 'video' ? 'MP4, up to 16 MB.' : 'PDF.'} No new approval needed.{changed ? ' Send within 30 days, or upload it again.' : ''}
          </p>
          {error ? <p role="alert" className="text-xs text-red-600">{error}</p> : null}
        </div>
        <input ref={inputRef} type="file" accept={accept} className="hidden" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void upload(file);
        }} />
      </div>
    </section>
  );
}
