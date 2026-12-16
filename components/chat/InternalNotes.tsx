'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { StickyNote, Send, Loader2, AtSign } from 'lucide-react';
import { useNotes, useCreateNote } from '@/lib/hooks/useChat';
import { format } from 'date-fns';

interface InternalNotesProps {
  conversationId: string;
  /** Show expanded (contact page) instead of the collapsible sidebar section. */
  defaultOpen?: boolean;
}

interface Member {
  id: string;
  name: string;
  email: string;
  handle: string;
}

let membersCache: Promise<Member[]> | null = null;
function loadMembers(): Promise<Member[]> {
  membersCache ??= fetch('/api/team/members')
    .then(r => (r.ok ? r.json() : { members: [] }))
    .then(d => d.members || [])
    .catch(() => {
      membersCache = null;
      return [];
    });
  return membersCache;
}

/** Highlight @mentions in a note. */
function renderNote(text: string) {
  return text.split(/(@[\p{L}\p{N}._-]+)/gu).map((part, i) =>
    part.startsWith('@') ? (
      <span key={i} className="font-medium text-blue-700">
        {part}
      </span>
    ) : (
      <span key={i}>{part}</span>
    ),
  );
}

export function InternalNotes({ conversationId, defaultOpen = false }: InternalNotesProps) {
  const [text, setText] = useState('');
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const [members, setMembers] = useState<Member[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const { data, isLoading } = useNotes(conversationId);
  const createNote = useCreateNote(conversationId);

  const notes = data?.notes || [];

  useEffect(() => {
    if (isOpen) loadMembers().then(setMembers);
  }, [isOpen]);

  const suggestions = useMemo(() => {
    if (mentionQuery === null) return [];
    const q = mentionQuery.toLowerCase();
    return members
      .filter(m => m.handle.toLowerCase().startsWith(q) || m.name.toLowerCase().includes(q) || m.email.toLowerCase().startsWith(q))
      .slice(0, 5);
  }, [mentionQuery, members]);

  const onChange = (value: string) => {
    setText(value);
    const caret = textareaRef.current?.selectionStart ?? value.length;
    const match = /(^|\s)@([\p{L}\p{N}._-]*)$/u.exec(value.slice(0, caret));
    setMentionQuery(match ? match[2] : null);
  };

  const insertMention = (member: Member) => {
    const caret = textareaRef.current?.selectionStart ?? text.length;
    const before = text.slice(0, caret).replace(/@([\p{L}\p{N}._-]*)$/u, `@${member.handle} `);
    const next = before + text.slice(caret);
    setText(next);
    setMentionQuery(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(before.length, before.length);
    });
  };

  const handleSubmit = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    createNote.mutate(
      { content: trimmed },
      {
        onSuccess: () => {
          setText('');
          setMentionQuery(null);
        },
      },
    );
  };

  return (
    <div className={defaultOpen ? '' : 'border-t'}>
      {!defaultOpen && (
        <button
          onClick={() => setIsOpen(!isOpen)}
          className="flex w-full items-center gap-2 px-4 py-3 text-sm font-medium text-gray-700 hover:bg-gray-50"
        >
          <StickyNote className="h-4 w-4 text-yellow-500" />
          Internal Notes ({notes.length})
        </button>
      )}

      {isOpen && (
        <div className={defaultOpen ? 'space-y-3' : 'space-y-3 px-4 pb-3'}>
          {/* Add note */}
          <div className="relative flex gap-2">
            <textarea
              ref={textareaRef}
              value={text}
              onChange={e => onChange(e.target.value)}
              onKeyDown={e => {
                if (suggestions.length && (e.key === 'Enter' || e.key === 'Tab')) {
                  e.preventDefault();
                  insertMention(suggestions[0]);
                } else if (e.key === 'Escape') setMentionQuery(null);
              }}
              placeholder="Add a note… type @ to mention a teammate"
              rows={defaultOpen ? 3 : 2}
              className="flex-1 resize-none rounded-md border px-2.5 py-1.5 text-xs focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
            />
            <button
              onClick={handleSubmit}
              disabled={!text.trim() || createNote.isPending}
              className="self-end rounded-md bg-yellow-500 p-1.5 text-white hover:bg-yellow-600 disabled:opacity-50"
            >
              {createNote.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            </button>
            {suggestions.length > 0 && (
              <div className="absolute left-0 top-full z-20 mt-1 w-60 rounded-md border bg-white py-1 shadow-lg">
                {suggestions.map(m => (
                  <button
                    key={m.id}
                    onMouseDown={e => {
                      e.preventDefault();
                      insertMention(m);
                    }}
                    className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left hover:bg-gray-50"
                  >
                    <AtSign className="h-3.5 w-3.5 text-gray-400" />
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium text-gray-800">{m.name}</span>
                      <span className="block truncate text-[10px] text-gray-400">@{m.handle}</span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Notes list */}
          {isLoading ? (
            <div className="flex justify-center py-2">
              <Loader2 className="h-4 w-4 animate-spin text-gray-400" />
            </div>
          ) : (
            <div className={defaultOpen ? 'space-y-2' : 'max-h-48 space-y-2 overflow-y-auto'}>
              {notes.map(note => (
                <div key={note.id} className="rounded-md border border-yellow-200 bg-yellow-50 p-2.5">
                  <p className="whitespace-pre-wrap text-xs text-gray-700">{renderNote(note.content)}</p>
                  <div className="mt-1 flex items-center gap-1 text-[10px] text-gray-400">
                    <span>{note.creator?.name || 'Unknown'}</span>
                    <span>·</span>
                    <span>{format(new Date(note.createdAt), 'MMM d, HH:mm')}</span>
                  </div>
                </div>
              ))}
              {notes.length === 0 && <p className="py-2 text-center text-xs text-gray-400">No notes yet</p>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
