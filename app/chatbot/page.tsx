'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bot, Loader2, Plus, Save, Trash2, X } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer, PageHeader } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import { LIMITS, type ChatbotOption, type ChatbotStep, type ChatbotStepType } from '@/lib/chatbot/types';

interface Chatbot {
  id?: string;
  name: string;
  isActive: boolean;
  triggerKeywords: string[];
  matchType: 'exact' | 'contains';
  steps: ChatbotStep[];
  startStepId: string | null;
  fallbackText: string | null;
  totalStarted?: number;
  totalCompleted?: number;
}

const uid = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

function starterBot(): Chatbot {
  const menu = uid('s');
  const hours = uid('s');
  const human = uid('s');
  return {
    name: 'Main menu',
    isActive: false,
    triggerKeywords: ['hi', 'hello', 'menu'],
    matchType: 'exact',
    startStepId: menu,
    fallbackText: null,
    steps: [
      {
        id: menu,
        name: 'Welcome',
        type: 'buttons',
        text: 'Hi! 👋 How can we help you today?',
        options: [
          { id: uid('o'), title: 'Store hours', next: hours },
          { id: uid('o'), title: 'Talk to us', next: human },
        ],
      },
      { id: hours, name: 'Store hours', type: 'message', text: 'We are open Mon–Sat, 10am to 7pm.', next: null },
      { id: human, name: 'Talk to us', type: 'message', text: 'Thanks! Someone from our team will reply here shortly.', next: null },
    ],
  };
}

const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';

function NextSelect({
  value,
  steps,
  selfId,
  onChange,
}: {
  value: string | null | undefined;
  steps: ChatbotStep[];
  selfId: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <select className={selectClass} value={value ?? ''} onChange={e => onChange(e.target.value || null)}>
      <option value="">End chat</option>
      {steps
        .filter(s => s.id !== selfId)
        .map(s => (
          <option key={s.id} value={s.id}>
            Go to: {s.name || 'Untitled step'}
          </option>
        ))}
    </select>
  );
}

function StepCard({
  step,
  steps,
  isStart,
  onChange,
  onDelete,
}: {
  step: ChatbotStep;
  steps: ChatbotStep[];
  isStart: boolean;
  onChange: (step: ChatbotStep) => void;
  onDelete: () => void;
}) {
  const options = step.options ?? [];
  const maxOptions = step.type === 'buttons' ? LIMITS.buttons : LIMITS.listRows;
  const titleMax = step.type === 'buttons' ? LIMITS.buttonTitle : LIMITS.listTitle;

  const setType = (type: ChatbotStepType) => {
    if (type === 'message') onChange({ ...step, type, options: undefined, listButton: undefined, next: step.next ?? null });
    else
      onChange({
        ...step,
        type,
        next: undefined,
        options: (options.length ? options : [{ id: uid('o'), title: 'Option 1', next: null }]).slice(
          0,
          type === 'buttons' ? LIMITS.buttons : LIMITS.listRows,
        ),
        listButton: type === 'list' ? step.listButton || 'View options' : undefined,
      });
  };
  const setOption = (index: number, patch: Partial<ChatbotOption>) =>
    onChange({ ...step, options: options.map((o, i) => (i === index ? { ...o, ...patch } : o)) });

  return (
    <div className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center gap-2">
        <Input
          value={step.name}
          onChange={e => onChange({ ...step, name: e.target.value })}
          placeholder="Step name"
          className="h-8 max-w-xs font-medium"
        />
        {isStart && <Badge className="bg-indigo-100 text-indigo-700">First step</Badge>}
        <select
          className={`${selectClass} ml-auto h-8 w-40`}
          value={step.type}
          onChange={e => setType(e.target.value as ChatbotStepType)}
        >
          <option value="message">Text message</option>
          <option value="buttons">Reply buttons (max 3)</option>
          <option value="list">List (max 10)</option>
        </select>
        <Button variant="ghost" size="icon-sm" onClick={onDelete} aria-label="Delete step">
          <Trash2 className="h-4 w-4 text-gray-500" />
        </Button>
      </div>

      <Textarea
        value={step.text}
        onChange={e => onChange({ ...step, text: e.target.value })}
        placeholder="Message the customer sees"
        rows={3}
        maxLength={LIMITS.text}
      />

      {step.type === 'message' ? (
        <div className="mt-3 grid gap-1 sm:max-w-sm">
          <Label className="text-xs text-gray-600">After sending</Label>
          <NextSelect value={step.next} steps={steps} selfId={step.id} onChange={next => onChange({ ...step, next })} />
        </div>
      ) : (
        <div className="mt-3 space-y-2">
          {step.type === 'list' && (
            <div className="grid gap-1 sm:max-w-xs">
              <Label className="text-xs text-gray-600">List button label</Label>
              <Input
                value={step.listButton ?? ''}
                maxLength={LIMITS.listButton}
                onChange={e => onChange({ ...step, listButton: e.target.value })}
                className="h-8"
              />
            </div>
          )}
          <Label className="text-xs text-gray-600">
            {step.type === 'buttons' ? 'Buttons' : 'Options'} — what happens when the customer picks each one
          </Label>
          {options.map((option, index) => (
            <div key={option.id} className="flex flex-wrap items-center gap-2 rounded-lg bg-gray-50 p-2">
              <Input
                value={option.title}
                maxLength={titleMax}
                onChange={e => setOption(index, { title: e.target.value })}
                placeholder={`Title (max ${titleMax})`}
                className="h-8 w-48"
              />
              {step.type === 'list' && (
                <Input
                  value={option.description ?? ''}
                  maxLength={LIMITS.listDescription}
                  onChange={e => setOption(index, { description: e.target.value })}
                  placeholder="Description (optional)"
                  className="h-8 min-w-40 flex-1"
                />
              )}
              <div className="w-56">
                <NextSelect
                  value={option.next}
                  steps={steps}
                  selfId={step.id}
                  onChange={next => setOption(index, { next })}
                />
              </div>
              <Button
                variant="ghost"
                size="icon-sm"
                disabled={options.length <= 1}
                onClick={() => onChange({ ...step, options: options.filter((_, i) => i !== index) })}
                aria-label="Remove option"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {options.length < maxOptions && (
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                onChange({
                  ...step,
                  options: [...options, { id: uid('o'), title: `Option ${options.length + 1}`, next: null }],
                })
              }
            >
              <Plus className="h-4 w-4" /> Add {step.type === 'buttons' ? 'button' : 'option'}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

export default function ChatbotPage() {
  const [bots, setBots] = useState<Chatbot[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Chatbot | null>(null);
  const [keywordsText, setKeywordsText] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);

  const load = useCallback(async (selectId?: string) => {
    try {
      const res = await fetch('/api/chatbots', { cache: 'no-store' });
      const data = await res.json();
      const list: Chatbot[] = data.chatbots ?? [];
      setBots(list);
      const pick = list.find(b => b.id === selectId) ?? list[0] ?? null;
      setSelectedId(pick?.id ?? null);
      setDraft(pick ? structuredClone(pick) : null);
      setKeywordsText(pick?.triggerKeywords.join(', ') ?? '');
    } catch {
      toast.error('Failed to load chatbots');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const select = (bot: Chatbot | null) => {
    setSelectedId(bot?.id ?? null);
    setDraft(bot ? structuredClone(bot) : null);
    setKeywordsText(bot?.triggerKeywords.join(', ') ?? '');
    setErrors([]);
  };

  const newBot = () => {
    const bot = starterBot();
    setSelectedId(null);
    setDraft(bot);
    setKeywordsText(bot.triggerKeywords.join(', '));
    setErrors([]);
  };

  const steps = useMemo(() => draft?.steps ?? [], [draft]);

  const updateStep = (updated: ChatbotStep) =>
    setDraft(d => (d ? { ...d, steps: d.steps.map(s => (s.id === updated.id ? updated : s)) } : d));

  const deleteStep = (id: string) =>
    setDraft(d => {
      if (!d) return d;
      const remaining = d.steps
        .filter(s => s.id !== id)
        .map(s => ({
          ...s,
          ...(s.next === id ? { next: null } : {}),
          ...(s.options ? { options: s.options.map(o => (o.next === id ? { ...o, next: null } : o)) } : {}),
        }));
      return { ...d, steps: remaining, startStepId: d.startStepId === id ? remaining[0]?.id ?? null : d.startStepId };
    });

  const addStep = () =>
    setDraft(d => {
      if (!d) return d;
      const step: ChatbotStep = { id: uid('s'), name: `Step ${d.steps.length + 1}`, type: 'message', text: '', next: null };
      return { ...d, steps: [...d.steps, step], startStepId: d.startStepId ?? step.id };
    });

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setErrors([]);
    const body = {
      ...draft,
      triggerKeywords: keywordsText.split(',').map(k => k.trim()).filter(Boolean),
    };
    try {
      const res = await fetch(draft.id ? `/api/chatbots/${draft.id}` : '/api/chatbots', {
        method: draft.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        toast.success('Chatbot saved');
        await load(data.chatbot.id);
      } else {
        setErrors(Array.isArray(data.errors) ? data.errors : [data.error || 'Failed to save']);
        toast.error('Chatbot not saved — see the problems listed');
      }
    } catch {
      toast.error('Error saving chatbot');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!draft?.id) {
      select(bots[0] ?? null);
      return;
    }
    if (!window.confirm(`Delete "${draft.name}"? Customers mid-chat with it will stop getting replies.`)) return;
    const res = await fetch(`/api/chatbots/${draft.id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Chatbot deleted');
      await load();
    } else toast.error('Failed to delete chatbot');
  };

  return (
    <PageContainer className="space-y-6">
      <PageHeader
        title="Chatbot"
        description="Automatic WhatsApp replies: a keyword starts the chat, and each button or option leads to the next message."
        actions={
          <Button onClick={newBot} className="bg-indigo-600 hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> New chatbot
          </Button>
        }
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[260px_1fr]">
          <div className="space-y-2">
            {bots.length === 0 && !draft && (
              <p className="text-sm text-muted-foreground">No chatbots yet. Create one to get started.</p>
            )}
            {bots.map(bot => (
              <button
                key={bot.id}
                onClick={() => select(bot)}
                className={`w-full rounded-lg border p-3 text-left transition-colors ${
                  bot.id === selectedId ? 'border-indigo-500 bg-indigo-50' : 'bg-white hover:bg-gray-50'
                }`}
              >
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-indigo-600" />
                  <span className="truncate font-medium">{bot.name}</span>
                  <Badge className={`ml-auto ${bot.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'}`}>
                    {bot.isActive ? 'On' : 'Off'}
                  </Badge>
                </div>
                <p className="mt-1 truncate text-xs text-gray-500">
                  {bot.triggerKeywords.join(', ') || 'No keywords'} · {bot.totalStarted ?? 0} started · {bot.totalCompleted ?? 0} finished
                </p>
              </button>
            ))}
            {draft && !draft.id && (
              <div className="rounded-lg border border-dashed border-indigo-400 bg-indigo-50 p-3 text-sm text-indigo-700">
                New chatbot (not saved yet)
              </div>
            )}
          </div>

          {draft ? (
            <div className="space-y-5">
              <div className="space-y-4 rounded-xl border bg-white p-4 shadow-sm">
                <div className="flex flex-wrap items-center gap-3">
                  <Input
                    value={draft.name}
                    onChange={e => setDraft({ ...draft, name: e.target.value })}
                    placeholder="Chatbot name"
                    className="h-9 max-w-sm text-base font-semibold"
                  />
                  <label className="ml-auto flex items-center gap-2 text-sm">
                    <Switch checked={draft.isActive} onCheckedChange={checked => setDraft({ ...draft, isActive: checked })} />
                    {draft.isActive ? 'On' : 'Off'}
                  </label>
                </div>
                <div className="grid gap-4 md:grid-cols-[1fr_200px]">
                  <div className="grid gap-1">
                    <Label className="text-xs text-gray-600">Starts when the customer sends (comma separated)</Label>
                    <Input value={keywordsText} onChange={e => setKeywordsText(e.target.value)} placeholder="hi, hello, menu" />
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs text-gray-600">Match</Label>
                    <select
                      className={selectClass}
                      value={draft.matchType}
                      onChange={e => setDraft({ ...draft, matchType: e.target.value as Chatbot['matchType'] })}
                    >
                      <option value="exact">Whole message equals keyword</option>
                      <option value="contains">Message contains keyword</option>
                    </select>
                  </div>
                </div>
                <div className="grid gap-4 md:grid-cols-[200px_1fr]">
                  <div className="grid gap-1">
                    <Label className="text-xs text-gray-600">First step</Label>
                    <select
                      className={selectClass}
                      value={draft.startStepId ?? ''}
                      onChange={e => setDraft({ ...draft, startStepId: e.target.value || null })}
                    >
                      {steps.map(s => (
                        <option key={s.id} value={s.id}>
                          {s.name || 'Untitled step'}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid gap-1">
                    <Label className="text-xs text-gray-600">If the reply isn&apos;t one of the options (optional)</Label>
                    <Input
                      value={draft.fallbackText ?? ''}
                      onChange={e => setDraft({ ...draft, fallbackText: e.target.value })}
                      placeholder="Sorry, I didn't get that. Please pick one of the options below."
                    />
                  </div>
                </div>
                <p className="text-xs text-gray-500">
                  Replies only reach customers who messaged you in the last 24 hours. If an agent replies from Live Chat,
                  the chatbot stops for that customer until they send a keyword again.
                </p>
              </div>

              {errors.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
                  <p className="font-medium">Fix these to save:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {errors.map(err => (
                      <li key={err}>{err}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="space-y-3">
                {steps.map(step => (
                  <StepCard
                    key={step.id}
                    step={step}
                    steps={steps}
                    isStart={draft.startStepId === step.id}
                    onChange={updateStep}
                    onDelete={() => deleteStep(step.id)}
                  />
                ))}
                <Button variant="outline" onClick={addStep}>
                  <Plus className="h-4 w-4" /> Add step
                </Button>
              </div>

              <div className="flex justify-between border-t pt-4">
                <Button variant="ghost" onClick={remove} className="text-red-600 hover:text-red-700">
                  <Trash2 className="h-4 w-4" /> {draft.id ? 'Delete chatbot' : 'Discard'}
                </Button>
                <Button onClick={save} disabled={saving} className="bg-indigo-600 hover:bg-indigo-700">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-white py-16 text-center">
              <Bot className="h-10 w-10 text-indigo-500" />
              <p className="mt-3 font-medium">Create your first chatbot</p>
              <p className="mt-1 max-w-sm text-sm text-muted-foreground">
                Starts with a ready-made menu you can edit: a welcome message with buttons that each lead to a reply.
              </p>
              <Button onClick={newBot} className="mt-4 bg-indigo-600 hover:bg-indigo-700">
                <Plus className="h-4 w-4" /> New chatbot
              </Button>
            </div>
          )}
        </div>
      )}
    </PageContainer>
  );
}
