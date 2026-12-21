'use client';

import '@xyflow/react/dist/style.css';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { Bot, Loader2, Plus, Save, Send, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { PageContainer, PageHeader } from '@/components/layout/PageLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { ChatbotCanvas, type StepStats } from '@/components/chatbot/ChatbotCanvas';
import { StepEditor, newId, selectClass, type FlowChoice } from '@/components/chatbot/StepEditor';
import type { ChatbotStep } from '@/lib/chatbot/types';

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

interface Report {
  linkClicks?: number;
  orders?: number;
  revenue?: number;
  started: number;
  completed: number;
  handedOver: number;
  steps: Record<string, StepStats>;
}

const NO_STATS: Record<string, StepStats> = {};

function starterBot(): Chatbot {
  const menu = newId('s');
  const hours = newId('s');
  const human = newId('s');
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
          { id: newId('o'), title: 'Store hours', next: hours },
          { id: newId('o'), title: 'Talk to us', next: human },
        ],
        position: { x: 0, y: 0 },
      },
      { id: hours, name: 'Store hours', type: 'message', text: 'We are open Mon–Sat, 10am to 7pm.', next: null, position: { x: 340, y: -60 } },
      { id: human, name: 'Talk to us', type: 'handover', text: 'Thanks! Someone from our team will reply here shortly.', position: { x: 340, y: 180 } },
    ],
  };
}

export default function ChatbotPage() {
  const [bots, setBots] = useState<Chatbot[]>([]);
  const [draft, setDraft] = useState<Chatbot | null>(null);
  const [savedJson, setSavedJson] = useState('');
  const [keywordsText, setKeywordsText] = useState('');
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [flows, setFlows] = useState<FlowChoice[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [testOpen, setTestOpen] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [testing, setTesting] = useState(false);

  const body = useCallback(
    (bot: Chatbot) => ({ ...bot, triggerKeywords: keywordsText.split(',').map(k => k.trim()).filter(Boolean) }),
    [keywordsText],
  );
  const dirty = draft ? !draft.id || JSON.stringify(body(draft)) !== savedJson : false;

  const loadReport = useCallback(async (id?: string) => {
    if (!id) return setReport(null);
    const res = await fetch(`/api/chatbots/${id}/stats`, { cache: 'no-store' }).catch(() => null);
    const data = await res?.json().catch(() => null);
    setReport(data?.success ? data : null);
  }, []);

  const open = useCallback(
    (bot: Chatbot | null) => {
      const copy = bot ? structuredClone(bot) : null;
      setDraft(copy);
      const keywords = copy?.triggerKeywords.join(', ') ?? '';
      setKeywordsText(keywords);
      setSavedJson(copy?.id ? JSON.stringify({ ...copy, triggerKeywords: keywords.split(',').map(k => k.trim()).filter(Boolean) }) : '');
      setSelectedStepId(null);
      setErrors([]);
      void loadReport(copy?.id);
    },
    [loadReport],
  );

  const load = useCallback(
    async (selectId?: string) => {
      try {
        const res = await fetch('/api/chatbots', { cache: 'no-store' });
        const data = await res.json();
        const list: Chatbot[] = data.chatbots ?? [];
        setBots(list);
        open(list.find(b => b.id === selectId) ?? list[0] ?? null);
      } catch {
        toast.error('Failed to load chatbots');
      } finally {
        setLoading(false);
      }
    },
    [open],
  );

  useEffect(() => {
    void load();
    fetch('/api/flows', { cache: 'no-store' })
      .then(r => r.json())
      .then(d => setFlows((d.flows ?? d.data ?? []).map((f: FlowChoice) => ({ id: f.id, name: f.name, status: f.status }))))
      .catch(() => {});
  }, [load]);

  const steps = useMemo(() => draft?.steps ?? [], [draft]);
  const selectedStep = steps.find(s => s.id === selectedStepId) ?? null;
  const flowNames = useMemo(() => Object.fromEntries(flows.map(f => [f.id, f.name])), [flows]);

  const updateSteps = useCallback(
    (update: (steps: ChatbotStep[]) => ChatbotStep[]) => setDraft(d => (d ? { ...d, steps: update(d.steps) } : d)),
    [],
  );

  const deleteStep = useCallback((id: string) => {
    setDraft(d => {
      if (!d) return d;
      const clear = (v: string | null | undefined) => (v === id ? null : v);
      const remaining = d.steps
        .filter(s => s.id !== id)
        .map(s => ({
          ...s,
          ...(s.next !== undefined ? { next: clear(s.next) } : {}),
          ...(s.timeoutNext !== undefined ? { timeoutNext: clear(s.timeoutNext) } : {}),
          ...(s.options ? { options: s.options.map(o => ({ ...o, next: clear(o.next) })) } : {}),
        }));
      return { ...d, steps: remaining, startStepId: d.startStepId === id ? remaining[0]?.id ?? null : d.startStepId };
    });
    setSelectedStepId(current => (current === id ? null : current));
  }, []);

  const addStep = () => {
    if (!draft) return;
    const id = newId('s');
    const maxX = Math.max(0, ...steps.map(s => s.position?.x ?? 0));
    const step: ChatbotStep = { id, name: `Step ${steps.length + 1}`, type: 'message', text: '', next: null, position: { x: maxX + 330, y: 0 } };
    setDraft({ ...draft, steps: [...steps, step], startStepId: draft.startStepId ?? id });
    setSelectedStepId(id);
  };

  const save = async (): Promise<string | null> => {
    if (!draft) return null;
    setSaving(true);
    setErrors([]);
    try {
      const res = await fetch(draft.id ? `/api/chatbots/${draft.id}` : '/api/chatbots', {
        method: draft.id ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body(draft)),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        toast.success('Chatbot saved');
        const keepStep = selectedStepId;
        await load(data.chatbot.id);
        setSelectedStepId(keepStep);
        return data.chatbot.id as string;
      }
      setErrors(Array.isArray(data.errors) ? data.errors : [data.error || 'Failed to save']);
      toast.error('Chatbot not saved — see the problems listed');
      return null;
    } catch {
      toast.error('Error saving chatbot');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!draft?.id) return open(bots[0] ?? null);
    if (!window.confirm(`Delete "${draft.name}"? Customers mid-chat with it will stop getting replies.`)) return;
    const res = await fetch(`/api/chatbots/${draft.id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Chatbot deleted');
      await load();
    } else toast.error('Failed to delete chatbot');
  };

  const sendTest = async () => {
    setTesting(true);
    try {
      // Test what's on screen: save first if there are changes.
      const id = dirty ? await save() : draft?.id;
      if (!id) return;
      const res = await fetch(`/api/chatbots/${id}/send-test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: testPhone }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.success) {
        toast.success(`Chatbot started on +${data.phone}. Reply on WhatsApp to go through it.`);
        setTestOpen(false);
        void loadReport(id);
      } else toast.error(data.error || 'Failed to start test');
    } catch {
      toast.error('Error starting test');
    } finally {
      setTesting(false);
    }
  };

  return (
    <PageContainer className="space-y-5">
      <PageHeader
        title="Chatbot"
        description="Automatic WhatsApp conversations: a keyword starts the chat, and each button, option or answer leads to the next step."
        actions={
          <Button onClick={() => open(starterBot())} className="bg-indigo-600 hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> New chatbot
          </Button>
        }
      />

      {loading ? (
        <div className="flex justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
        </div>
      ) : !draft ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed bg-white py-16 text-center">
          <Bot className="h-10 w-10 text-indigo-500" />
          <p className="mt-3 font-medium">Create your first chatbot</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Starts with a ready-made menu you can edit: a welcome message with buttons that each lead somewhere.
          </p>
          <Button onClick={() => open(starterBot())} className="mt-4 bg-indigo-600 hover:bg-indigo-700">
            <Plus className="h-4 w-4" /> New chatbot
          </Button>
        </div>
      ) : (
        <>
          {/* Bots */}
          <div className="flex flex-wrap gap-2">
            {bots.map(bot => (
              <button
                key={bot.id}
                onClick={() => {
                  if (dirty && !window.confirm('Discard unsaved changes?')) return;
                  open(bot);
                }}
                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm ${
                  bot.id === draft.id ? 'border-indigo-500 bg-indigo-50' : 'bg-white hover:bg-gray-50'
                }`}
              >
                <Bot className="h-4 w-4 text-indigo-600" />
                <span className="max-w-[180px] truncate font-medium">{bot.name}</span>
                <Badge className={bot.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-gray-100 text-gray-600'}>
                  {bot.isActive ? 'On' : 'Off'}
                </Badge>
              </button>
            ))}
            {!draft.id && (
              <span className="rounded-lg border border-dashed border-indigo-400 bg-indigo-50 px-3 py-2 text-sm text-indigo-700">
                New chatbot (not saved yet)
              </span>
            )}
          </div>

          {/* Settings */}
          <div className="grid gap-4 rounded-xl border bg-white p-4 shadow-sm lg:grid-cols-[1fr_1.4fr_200px_auto]">
            <div className="grid gap-1">
              <Label className="text-xs text-gray-600">Name</Label>
              <Input value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} />
            </div>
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
            <label className="flex items-end gap-2 pb-2 text-sm">
              <Switch checked={draft.isActive} onCheckedChange={checked => setDraft({ ...draft, isActive: checked })} />
              {draft.isActive ? 'On' : 'Off'}
            </label>
            <div className="grid gap-1 lg:col-span-4">
              <Label className="text-xs text-gray-600">If a reply isn&apos;t one of the options (optional)</Label>
              <Input
                value={draft.fallbackText ?? ''}
                onChange={e => setDraft({ ...draft, fallbackText: e.target.value })}
                placeholder="Sorry, I didn't get that. Please pick one of the options below."
              />
            </div>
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

          {/* Toolbar + report */}
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={addStep}>
              <Plus className="h-4 w-4" /> Add step
            </Button>
            <Button variant="outline" size="sm" onClick={() => setTestOpen(true)}>
              <Smartphone className="h-4 w-4" /> Send test
            </Button>
            {report && (
              <div className="ml-2 flex gap-4 text-sm text-gray-600">
                <span>
                  Started <b className="text-gray-900">{report.started}</b>
                </span>
                <span>
                  Finished <b className="text-gray-900">{report.completed}</b>
                </span>
                <span>
                  With your team <b className="text-gray-900">{report.handedOver}</b>
                </span>
                <span>
                  Link clicks <b className="text-gray-900">{report.linkClicks ?? 0}</b>
                </span>
                <span>
                  Orders <b className="text-gray-900">{report.orders ?? 0}</b>
                </span>
                <span>
                  Revenue{' '}
                  <b className="text-gray-900">
                    {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(report.revenue ?? 0)}
                  </b>
                </span>
              </div>
            )}
            <div className="ml-auto flex gap-2">
              <Button variant="ghost" size="sm" onClick={remove} className="text-red-600 hover:text-red-700">
                <Trash2 className="h-4 w-4" /> {draft.id ? 'Delete' : 'Discard'}
              </Button>
              <Button size="sm" onClick={() => void save()} disabled={saving || !dirty} className="bg-indigo-600 hover:bg-indigo-700">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
                {dirty ? 'Save' : 'Saved'}
              </Button>
            </div>
          </div>

          {/* Canvas + editor */}
          <div className="flex h-[calc(100vh-220px)] min-h-[560px] overflow-hidden rounded-xl border bg-gray-50">
            <div className="relative flex-1">
              <ReactFlowProvider key={draft.id ?? 'new'}>
                <ChatbotCanvas
                  steps={steps}
                  startStepId={draft.startStepId}
                  selectedId={selectedStepId}
                  stats={report?.steps ?? NO_STATS}
                  flowNames={flowNames}
                  onSelect={setSelectedStepId}
                  onStepsChange={updateSteps}
                  onDeleteStep={deleteStep}
                />
              </ReactFlowProvider>
            </div>
            {selectedStep && (
              <div className="w-[360px] shrink-0 border-l bg-white">
                <StepEditor
                  key={selectedStep.id}
                  step={selectedStep}
                  steps={steps}
                  flows={flows}
                  isStart={draft.startStepId === selectedStep.id}
                  onChange={updated => updateSteps(all => all.map(s => (s.id === updated.id ? updated : s)))}
                  onDelete={() => deleteStep(selectedStep.id)}
                  onMakeStart={() => setDraft({ ...draft, startStepId: selectedStep.id })}
                  onClose={() => setSelectedStepId(null)}
                />
              </div>
            )}
          </div>
          <p className="text-xs text-gray-500">
            Click a step to edit · drag from a dot to another step to connect · select a line and press Delete to remove it ·
            Ctrl + scroll to zoom.
          </p>
          <p className="text-xs text-gray-500">
            Replies only reach customers who messaged you in the last 24 hours. If an agent replies from Live Chat, the bot
            stops for that customer until they send a keyword again.
          </p>
        </>
      )}

      <Dialog open={testOpen} onOpenChange={setTestOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send a test on WhatsApp</DialogTitle>
            <DialogDescription>
              Starts this chatbot on one number from its first step, even while it&apos;s switched off. Unsaved changes are
              saved first. WhatsApp only delivers it if the number messaged your business number in the last 24 hours.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-1">
            <Label htmlFor="bot-test-phone">Phone number</Label>
            <Input
              id="bot-test-phone"
              value={testPhone}
              onChange={e => setTestPhone(e.target.value)}
              placeholder="e.g. 9876543210 or +919876543210"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTestOpen(false)} disabled={testing}>
              Cancel
            </Button>
            <Button onClick={sendTest} disabled={testing || !testPhone.trim()} className="bg-indigo-600 hover:bg-indigo-700">
              {testing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send test
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
