'use client';

import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Trash2, Send, Loader2 } from 'lucide-react';
import { toast } from 'sonner';

const MAX_SECONDS = 15 * 60;

function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  // OGG/Opus is what WhatsApp plays as a voice note (Firefox records it directly);
  // Chrome records WebM/Opus, which the server converts.
  return ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find(t => MediaRecorder.isTypeSupported(t));
}

interface VoiceRecorderProps {
  conversationId: string;
  disabled?: boolean;
  onSent: () => void;
}

/** Record a voice note in the browser and send it to the customer. */
export function VoiceRecorder({ conversationId, disabled, onSent }: VoiceRecorderProps) {
  const [state, setState] = useState<'idle' | 'recording' | 'review' | 'sending'>('idle');
  const [seconds, setSeconds] = useState(0);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
  };

  useEffect(
    () => () => {
      stopTracks();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      toast.error('This browser can’t record audio');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = pickMimeType();
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunksRef.current = [];
      recorder.ondataavailable = e => e.data.size && chunksRef.current.push(e.data);
      recorder.onstop = () => {
        const recorded = new Blob(chunksRef.current, { type: recorder.mimeType || mimeType || 'audio/webm' });
        stopTracks();
        setBlob(recorded);
        setPreviewUrl(URL.createObjectURL(recorded));
        setState('review');
      };
      recorderRef.current = recorder;
      recorder.start();
      setSeconds(0);
      setState('recording');
      timerRef.current = setInterval(() => {
        setSeconds(s => {
          if (s + 1 >= MAX_SECONDS) recorderRef.current?.stop();
          return s + 1;
        });
      }, 1000);
    } catch {
      toast.error('Microphone access was blocked. Allow it in the browser to record.');
      stopTracks();
    }
  };

  const discard = () => {
    if (state === 'recording') {
      recorderRef.current!.onstop = null;
      recorderRef.current?.stop();
      stopTracks();
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setBlob(null);
    setState('idle');
  };

  const send = async () => {
    if (!blob) return;
    setState('sending');
    try {
      const ext = blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm';
      const form = new FormData();
      form.append('file', new File([blob], `voice.${ext}`, { type: blob.type }));
      form.append('purpose', 'voice');
      const up = await fetch('/api/media/upload', { method: 'POST', body: form });
      const upData = await up.json().catch(() => ({}));
      if (!up.ok) throw new Error(upData.error || 'Upload failed');
      const res = await fetch('/api/chat/send-media', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId, mediaUrl: `r2:${upData.key}`, mediaType: upData.mimeType, type: 'audio' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to send voice note');
      toast.success('Voice note sent');
      discard();
      onSent();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send voice note');
      setState('review');
    }
  };

  const mmss = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

  if (state === 'idle') {
    return (
      <button
        type="button"
        onClick={start}
        disabled={disabled}
        className="mb-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100 disabled:opacity-40"
        title={disabled ? 'Voice notes can be sent only within 24h of the customer’s last message' : 'Record a voice note'}
      >
        <Mic className="h-5 w-5" />
      </button>
    );
  }

  return (
    <div className="mb-0.5 flex shrink-0 items-center gap-1.5 rounded-full border bg-gray-50 px-2 py-1">
      <button onClick={discard} className="rounded-full p-1 text-gray-500 hover:text-red-600" title="Discard">
        <Trash2 className="h-4 w-4" />
      </button>
      {state === 'recording' ? (
        <>
          <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />
          <span className="w-10 text-xs tabular-nums text-gray-700">{mmss}</span>
          <button
            onClick={() => recorderRef.current?.stop()}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-red-500 text-white"
            title="Stop"
          >
            <Square className="h-3 w-3" />
          </button>
        </>
      ) : (
        <>
          {previewUrl && <audio src={previewUrl} controls className="h-8 w-44" />}
          <button
            onClick={send}
            disabled={state === 'sending'}
            className="flex h-7 w-7 items-center justify-center rounded-full bg-green-600 text-white disabled:opacity-50"
            title="Send voice note"
          >
            {state === 'sending' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
          </button>
        </>
      )}
    </div>
  );
}
