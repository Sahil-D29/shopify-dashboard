'use client';

import { cn } from '@/lib/utils';
import { Check, CheckCheck, Clock, AlertCircle, FileText, Image as ImageIcon, Film, Volume2 } from 'lucide-react';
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
        {/* Media preview */}
        {message.mediaUrl && (
          <div className="mb-2">
            {message.type === 'IMAGE' ? (
              <img
                src={message.mediaUrl}
                alt="Image"
                className="max-h-60 rounded-md object-cover"
              />
            ) : message.type === 'VIDEO' ? (
              <div className="flex items-center gap-2 rounded-md bg-gray-50 p-3">
                <Film className="h-5 w-5 text-gray-500" />
                <span className="text-xs text-gray-600">Video</span>
              </div>
            ) : message.type === 'AUDIO' ? (
              <div className="flex items-center gap-2 rounded-md bg-gray-50 p-3">
                <Volume2 className="h-5 w-5 text-gray-500" />
                <span className="text-xs text-gray-600">Audio</span>
              </div>
            ) : message.type === 'DOCUMENT' ? (
              <a
                href={message.mediaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center gap-2 rounded-md bg-gray-50 p-3 hover:bg-gray-100"
              >
                <FileText className="h-5 w-5 text-blue-500" />
                <span className="text-xs text-blue-600 underline">Open document</span>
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
