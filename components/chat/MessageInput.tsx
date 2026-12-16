'use client';

import { useState, useRef, useCallback, useEffect } from 'react';
import { Send, Smile, FileText, Clock, Hourglass, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { useSendMessage } from '@/lib/hooks/useChat';
import { QuickReplyPicker } from './QuickReplyPicker';
import { AttachmentButton, MediaSendDialog, toPendingMedia, type PendingMedia } from './MediaUploader';
import { VoiceRecorder } from './VoiceRecorder';
import { useQueryClient } from '@tanstack/react-query';
import dynamic from 'next/dynamic';
import { cn } from '@/lib/utils';

const EmojiPicker = dynamic(() => import('emoji-picker-react').then(m => m.default), {
  ssr: false,
  loading: () => <div className="h-[min(350px,70dvh)] w-full max-w-[350px] animate-pulse rounded-lg border bg-white" />,
});

interface MessageInputProps {
  conversationId: string | null;
  storeId: string | null;
  disabled?: boolean;
  /** Opens the template picker; `prefill` is the agent's typed text, to drop into a template variable. */
  onTemplatePick?: (prefill?: string) => void;
  /** When the customer last wrote. WhatsApp allows free-form replies for 24h after that. */
  lastInboundAt?: string | null;
}

const WINDOW_MS = 24 * 60 * 60 * 1000;

function useServiceWindow(lastInboundAt: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);
  const endsAt = lastInboundAt ? new Date(lastInboundAt).getTime() + WINDOW_MS : 0;
  const msLeft = endsAt - now;
  const open = msLeft > 0;
  const h = Math.floor(msLeft / 3_600_000);
  const m = Math.floor((msLeft % 3_600_000) / 60_000);
  return { open, label: open ? `${h}h ${m}m left` : '', urgent: open && msLeft < 2 * 3_600_000 };
}

export function MessageInput({ conversationId, storeId, disabled, onTemplatePick, lastInboundAt }: MessageInputProps) {
  const window24 = useServiceWindow(lastInboundAt);
  const [text, setText] = useState('');
  const [showEmoji, setShowEmoji] = useState(false);
  const [showQuickReplies, setShowQuickReplies] = useState(false);
  const [quickReplyQuery, setQuickReplyQuery] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const sendMutation = useSendMessage(conversationId);
  const [pendingMedia, setPendingMedia] = useState<PendingMedia | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const qc = useQueryClient();
  const refreshThread = () => {
    if (!conversationId) return;
    qc.invalidateQueries({ queryKey: ['messages', conversationId] });
    qc.invalidateQueries({ queryKey: ['conversations'] });
  };
  const canSendMedia = !!conversationId && window24.open;
  const takeFile = (file: File | undefined | null) => {
    if (!file) return;
    if (!canSendMedia) {
      toast.error('Files can be sent only within 24h of the customer’s last message. Send a template first.');
      return;
    }
    const media = toPendingMedia(file);
    if (media) setPendingMedia(media);
  };

  const resetText = () => {
    setText('');
    setShowQuickReplies(false);
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
  };

  const handleSend = useCallback((queue = false) => {
    const trimmed = text.trim();
    if (!trimmed || !conversationId || sendMutation.isPending) return;
    if (!window24.open && !queue) {
      // Window closed: free text would be rejected by WhatsApp. Offer the template route instead.
      onTemplatePick?.(trimmed);
      return;
    }

    sendMutation.mutate({ content: trimmed, type: 'TEXT', ...(queue ? { queue: true } : {}) }, {
      onSuccess: () => {
        resetText();
        if (queue) toast.success('Queued — it will be sent as soon as the customer replies');
      },
      onError: (err) => toast.error(err instanceof Error ? err.message : 'Failed to send message'),
    });
  }, [text, conversationId, sendMutation, window24.open, onTemplatePick]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend(false);
    }
    if (e.key === 'Escape') {
      setShowEmoji(false);
      setShowQuickReplies(false);
    }
  };

  const handleChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setText(val);

    // Auto-resize
    const ta = e.target;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 120) + 'px';

    // Quick reply detection: "/" at start
    if (val.startsWith('/') && val.length > 0) {
      setShowQuickReplies(true);
      setQuickReplyQuery(val.substring(1));
    } else {
      setShowQuickReplies(false);
    }
  };

  const handleEmojiSelect = (emojiData: { emoji: string }) => {
    setText((prev) => prev + emojiData.emoji);
    setShowEmoji(false);
    textareaRef.current?.focus();
  };

  // Close emoji picker when clicking outside
  useEffect(() => {
    if (!showEmoji) return;
    const handler = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.emoji-picker-container')) {
        setShowEmoji(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [showEmoji]);

  return (
    <div
      className={cn('relative border-t bg-white px-4 py-3', dragOver && 'ring-2 ring-inset ring-green-400')}
      onDragOver={e => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault();
          setDragOver(true);
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={e => {
        if (!e.dataTransfer.files?.length) return;
        e.preventDefault();
        setDragOver(false);
        takeFile(e.dataTransfer.files[0]);
      }}
    >
      {pendingMedia && conversationId && (
        <MediaSendDialog
          conversationId={conversationId}
          media={pendingMedia}
          onClose={() => setPendingMedia(null)}
          onSent={refreshThread}
        />
      )}
      {/* 24h customer-service window */}
      {conversationId && (
        window24.open ? (
          <div className={cn('mb-2 flex items-center gap-1.5 text-[11px]', window24.urgent ? 'text-amber-600' : 'text-green-700')}>
            <Clock className="h-3 w-3" />
            Window open · {window24.label} to reply freely
          </div>
        ) : (
          <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
            <Lock className="h-3 w-3 shrink-0" />
            <span>
              Window closed — the customer last wrote over 24h ago{lastInboundAt ? '' : ' (or never)'}. Send an approved template,
              or queue your reply to go out when they write again.
            </span>
          </div>
        )
      )}
      {/* Quick Reply Picker */}
      {showQuickReplies && (
        <QuickReplyPicker
          storeId={storeId}
          query={quickReplyQuery}
          onSelect={(content) => {
            setText(content);
            setShowQuickReplies(false);
          }}
          onClose={() => setShowQuickReplies(false)}
        />
      )}

      {/* Emoji Picker */}
      {showEmoji && (
        <div className="emoji-picker-container absolute bottom-full left-4 mb-2 z-50">
          <EmojiPicker onEmojiClick={handleEmojiSelect} width={350} height={350} />
        </div>
      )}

      <div className="flex items-end gap-2">
        {/* Action buttons */}
        <div className="flex items-center gap-1 pb-1">
          <button
            onClick={() => setShowEmoji(!showEmoji)}
            className="rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
            title="Emoji"
          >
            <Smile className="h-5 w-5" />
          </button>
          <AttachmentButton disabled={!canSendMedia} onPick={setPendingMedia} />
          <button
            onClick={() => onTemplatePick?.(text.trim() || undefined)}
            className="rounded-full p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-600 transition-colors"
            title="Send Template"
          >
            <FileText className="h-5 w-5" />
          </button>
        </div>

        {/* Text input */}
        <textarea
          ref={textareaRef}
          value={text}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={e => {
            const file = Array.from(e.clipboardData.files ?? [])[0];
            if (file) {
              e.preventDefault();
              takeFile(file);
            }
          }}
          placeholder={
            disabled
              ? 'Select a conversation...'
              : window24.open
                ? 'Type a message or / for quick replies...'
                : 'Type your reply, then send it as a template or queue it...'
          }
          disabled={disabled || !conversationId}
          rows={1}
          className={cn(
            'flex-1 resize-none rounded-lg border border-gray-200 px-3 py-2 text-sm',
            'placeholder:text-gray-400 focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300',
            'disabled:bg-gray-50 disabled:cursor-not-allowed'
          )}
        />

        {/* Voice note (only while the window is open and nothing is typed) */}
        {conversationId && window24.open && !text.trim() && (
          <VoiceRecorder conversationId={conversationId} onSent={refreshThread} />
        )}

        {/* Window closed: queue the reply */}
        {!window24.open && (
          <button
            onClick={() => handleSend(true)}
            disabled={!text.trim() || !conversationId || sendMutation.isPending}
            title="Send automatically when the customer writes again"
            className="mb-0.5 flex h-9 shrink-0 items-center gap-1 rounded-full border border-amber-300 px-3 text-xs font-medium text-amber-700 hover:bg-amber-50 disabled:opacity-40"
          >
            <Hourglass className="h-3.5 w-3.5" />
            Send when they reply
          </button>
        )}

        {/* Send button (window closed → opens the template panel with this text) */}
        <button
          onClick={() => handleSend(false)}
          title={window24.open ? 'Send' : 'Send as a template'}
          disabled={!text.trim() || !conversationId || sendMutation.isPending}
          className={cn(
            'mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition-colors',
            text.trim()
              ? 'bg-green-600 text-white hover:bg-green-700'
              : 'bg-gray-100 text-gray-400'
          )}
        >
          <Send className="h-4 w-4" />
        </button>
      </div>

      {/* Tip */}
      <p className="mt-1 text-[10px] text-gray-400">
        {window24.open
          ? 'Press Enter to send, Shift+Enter for new line, type / for quick replies'
          : 'Enter opens the template panel with your text · templates are charged per message by Meta'}
      </p>
    </div>
  );
}
