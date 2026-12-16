'use client';

import { cn } from '@/lib/utils';
import { Check, CheckCheck, Clock, AlertCircle, FileText, Volume2, Hourglass, Mic } from 'lucide-react';
import { mediaViewPath } from '@/lib/storage/media-path';
import { format } from 'date-fns';
import type { Message } from '@/lib/types/chat';

interface MessageBubbleProps {
  message: Message;
}

export function MessageBubble({ message }: MessageBubbleProps) {
  const isOutbound = message.direction === 'OUTBOUND';
  const time = format(new Date(message.createdAt), 'HH:mm');
  const meta = (message.metadata && typeof message.metadata === 'object' ? message.metadata : {}) as Record<string, unknown>;
  const templateButtons = Array.isArray(meta.templateButtons) ? (meta.templateButtons as unknown[]).map(String) : [];
  const automationSource = meta.source === 'journey' ? 'Journey' : meta.source === 'campaign' ? 'Campaign' : null;
  // Stored files ("r2:<key>") open through /api/media; received files not yet copied stream from Meta.
  const storedKey = message.mediaUrl?.startsWith('r2:') ? message.mediaUrl.slice(3) : null;
  const mediaSrc = storedKey
    ? mediaViewPath(storedKey)
    : message.mediaUrl
      ? message.mediaUrl
      : typeof meta.waMediaId === 'string'
        ? `/api/media/wa/${message.id}`
        : null;
  const fileName = typeof meta.fileName === 'string' ? meta.fileName : null;

  return (
    <div className={cn('flex', isOutbound ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'relative max-w-[70%] rounded-lg px-3 py-2 text-sm shadow-sm',
          isOutbound
            ? 'bg-green-100 text-gray-900'
            : 'bg-white text-gray-900 border border-gray-200'
        )}
      >
        {/* Media: image / video / voice note / document / sticker */}
        {mediaSrc && (
          <div className="mb-2">
            {message.type === 'IMAGE' || message.type === 'STICKER' ? (
              <a href={mediaSrc} target="_blank" rel="noopener noreferrer">
                <img
                  src={mediaSrc}
                  alt={message.type === 'STICKER' ? 'Sticker' : 'Image'}
                  loading="lazy"
                  className={cn('rounded-md object-cover', message.type === 'STICKER' ? 'h-32 w-32' : 'max-h-72 max-w-full')}
                />
              </a>
            ) : message.type === 'VIDEO' ? (
              <video src={mediaSrc} controls preload="metadata" className="max-h-72 max-w-full rounded-md bg-black" />
            ) : message.type === 'AUDIO' ? (
              <div className="flex items-center gap-2">
                {meta.voice || (message.mediaType ?? '').includes('ogg') ? (
                  <Mic className="h-4 w-4 shrink-0 text-green-600" />
                ) : (
                  <Volume2 className="h-4 w-4 shrink-0 text-gray-500" />
                )}
                <audio src={mediaSrc} controls preload="metadata" className="h-9 w-56 max-w-full" />
              </div>
            ) : message.type === 'DOCUMENT' ? (
              <a
                href={mediaSrc}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-md bg-white/70 p-3 hover:bg-white"
              >
                <FileText className="h-6 w-6 shrink-0 text-blue-500" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-medium text-gray-800">{fileName || 'Document'}</span>
                  <span className="text-[10px] text-blue-600 underline">Open</span>
                </span>
              </a>
            ) : null}
          </div>
        )}

        {/* Template / automation indicator */}
        {(message.templateName || automationSource) && (
          <div className="mb-1 text-[10px] font-medium text-gray-400 uppercase">
            {automationSource ? `${automationSource} · ` : ''}
            {message.templateName ? `Template: ${message.templateName}` : 'Automated'}
          </div>
        )}

        {/* Message content (WhatsApp *bold* / _italic_ formatting) */}
        {message.content && (
          <p className="whitespace-pre-wrap break-words">{formatWhatsAppText(message.content)}</p>
        )}

        {/* Template buttons */}
        {templateButtons.length > 0 && (
          <div className="mt-2 flex flex-col gap-1 border-t border-black/5 pt-2">
            {templateButtons.map((label, index) => (
              <span key={index} className="rounded-md bg-white/70 px-2 py-1 text-center text-xs font-medium text-blue-600">
                {label}
              </span>
            ))}
          </div>
        )}

        {/* Time & status */}
        <div className={cn('mt-1 flex items-center gap-1', isOutbound ? 'justify-end' : 'justify-start')}>
          {message.status === 'QUEUED' && (
            <span className="text-[10px] font-medium text-amber-600">Sends when they reply ·</span>
          )}
          <span className="text-[10px] text-gray-400">{time}</span>
          {isOutbound && <StatusIcon status={message.status} />}
        </div>
      </div>
    </div>
  );
}

function StatusIcon({ status }: { status: string }) {
  switch (status) {
    case 'PENDING':
      return <Clock className="h-3 w-3 text-gray-400" />;
    case 'SENT':
      return <Check className="h-3 w-3 text-gray-400" />;
    case 'DELIVERED':
      return <CheckCheck className="h-3 w-3 text-gray-400" />;
    case 'READ':
      return <CheckCheck className="h-3 w-3 text-blue-500" />;
    case 'FAILED':
      return <AlertCircle className="h-3 w-3 text-red-500" />;
    case 'QUEUED':
      return <Hourglass className="h-3 w-3 text-amber-500" />;
    default:
      return null;
  }
}

/** Render WhatsApp-style *bold* and _italic_ markers as text styling. */
function formatWhatsAppText(text: string) {
  return text.split(/(\*[^*\n]+\*|_[^_\n]+_)/g).map((part, index) => {
    if (/^\*[^*\n]+\*$/.test(part)) return <strong key={index}>{part.slice(1, -1)}</strong>;
    if (/^_[^_\n]+_$/.test(part)) return <em key={index}>{part.slice(1, -1)}</em>;
    return part;
  });
}
