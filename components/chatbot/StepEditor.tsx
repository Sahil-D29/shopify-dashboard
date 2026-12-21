'use client';

import { Plus, Star, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  LIMITS,
  STEP_TYPE_LABELS,
  WAITING_TYPES,
  type ChatbotOption,
  type ChatbotStep,
  type ChatbotStepType,
} from '@/lib/chatbot/types';

export interface FlowChoice {
  id: string;
  name: string;
  status: string;
}

export const selectClass =
  'h-9 w-full rounded-md border border-input bg-background px-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-500';

export const newId = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2, 8)}`;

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

/** Convert a step to another type, keeping what still makes sense. */
function changeType(step: ChatbotStep, type: ChatbotStepType): ChatbotStep {
  const options = step.options?.length ? step.options : [{ id: newId('o'), title: 'Option 1', next: null }];
  const base: ChatbotStep = { id: step.id, name: step.name, type, text: step.text, position: step.position };
  const next = step.next ?? step.options?.[0]?.next ?? null;
  const timeout = WAITING_TYPES.includes(type)
    ? { timeoutMinutes: step.timeoutMinutes ?? null, timeoutNext: step.timeoutNext ?? null }
    : {};
  switch (type) {
    case 'message':
      return { ...base, next };
    case 'link':
      return { ...base, next, linkUrl: step.linkUrl || 'https://', linkLabel: step.linkLabel || 'Shop now' };
    case 'question':
      return { ...base, next, saveAs: step.saveAs || '', ...timeout };
    case 'flow':
      return { ...base, next, flowId: step.flowId || '', flowCta: step.flowCta || 'Open form', saveAnswers: step.saveAnswers ?? true, ...timeout };
    case 'handover':
      return base;
    case 'buttons':
      return { ...base, options: options.slice(0, LIMITS.buttons), saveAs: step.saveAs, ...timeout };
    case 'list':
      return { ...base, options: options.slice(0, LIMITS.listRows), listButton: step.listButton || 'View options', saveAs: step.saveAs, ...timeout };
  }
}

export function StepEditor({
  step,
  steps,
  flows,
  isStart,
  onChange,
  onDelete,
  onMakeStart,
  onClose,
}: {
  step: ChatbotStep;
  steps: ChatbotStep[];
  flows: FlowChoice[];
  isStart: boolean;
  onChange: (step: ChatbotStep) => void;
  onDelete: () => void;
  onMakeStart: () => void;
  onClose: () => void;
}) {
  const options = step.options ?? [];
  const isChoice = step.type === 'buttons' || step.type === 'list';
  const maxOptions = step.type === 'buttons' ? LIMITS.buttons : LIMITS.listRows;
  const titleMax = step.type === 'buttons' ? LIMITS.buttonTitle : LIMITS.listTitle;
  const waits = WAITING_TYPES.includes(step.type);
  const setOption = (index: number, patch: Partial<ChatbotOption>) =>
    onChange({ ...step, options: options.map((o, i) => (i === index ? { ...o, ...patch } : o)) });

  const nextLabel =
    step.type === 'question' ? 'After they answer' : step.type === 'flow' ? 'After the form is submitted' : 'After sending';

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b px-4 py-3">
        <Input
          value={step.name}
          onChange={e => onChange({ ...step, name: e.target.value })}
          placeholder="Step name"
          className="h-8 font-medium"
        />
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close editor">
          <X className="h-4 w-4" />
        </Button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        <div className="grid gap-1">
          <Label className="text-xs text-gray-600">Step type</Label>
          <select className={selectClass} value={step.type} onChange={e => onChange(changeType(step, e.target.value as ChatbotStepType))}>
            {(Object.keys(STEP_TYPE_LABELS) as ChatbotStepType[]).map(type => (
              <option key={type} value={type}>
                {STEP_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>

        <div className="grid gap-1">
          <Label className="text-xs text-gray-600">
            {step.type === 'flow' ? 'Message above the form button' : step.type === 'question' ? 'Question' : 'Message'}
          </Label>
          <Textarea
            value={step.text}
            onChange={e => onChange({ ...step, text: e.target.value })}
            rows={4}
            maxLength={LIMITS.text}
            placeholder="What the customer sees"
          />
        </div>

        {step.type === 'handover' && (
          <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">
            Sends this message, stops the bot for this customer and leaves the chat open in Live Chat for your team.
            The bot starts again if they send a trigger keyword.
          </p>
        )}

        {step.type === 'flow' && (
          <>
            <div className="grid gap-1">
              <Label className="text-xs text-gray-600">WhatsApp Flow</Label>
              <select className={selectClass} value={step.flowId ?? ''} onChange={e => onChange({ ...step, flowId: e.target.value })}>
                <option value="">Choose a form…</option>
                {flows.map(f => (
                  <option key={f.id} value={f.id}>
                    {f.name} {f.status === 'PUBLISHED' ? '' : '(draft)'}
                  </option>
                ))}
              </select>
              {flows.length === 0 && <p className="text-xs text-gray-500">Create a form under Flows first.</p>}
            </div>
            <div className="grid gap-1">
              <Label className="text-xs text-gray-600">Button label (max {LIMITS.flowCta})</Label>
              <Input
                value={step.flowCta ?? ''}
                maxLength={LIMITS.flowCta}
                onChange={e => onChange({ ...step, flowCta: e.target.value })}
                placeholder="Open form"
              />
            </div>
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={Boolean(step.saveAnswers)} onCheckedChange={checked => onChange({ ...step, saveAnswers: checked })} />
              Save the answers to the contact
            </label>
          </>
        )}

        {step.type === 'link' && (
          <>
            <div className="grid gap-1">
              <Label className="text-xs text-gray-600">Link (opens when the button is tapped)</Label>
              <Input
                value={step.linkUrl ?? ''}
                onChange={e => onChange({ ...step, linkUrl: e.target.value })}
                placeholder="https://yourstore.com/products/..."
              />
            </div>
            <div className="grid gap-1">
              <Label className="text-xs text-gray-600">Button label (max {LIMITS.linkLabel})</Label>
              <Input
                value={step.linkLabel ?? ''}
                maxLength={LIMITS.linkLabel}
                onChange={e => onChange({ ...step, linkLabel: e.target.value })}
                placeholder="Shop now"
              />
            </div>
            <p className="rounded-md bg-indigo-50 p-2 text-xs text-indigo-800">
              Taps are counted, and the link gets UTM tags so orders placed after tapping it show as Chatbot revenue.
              Links typed into any message text are tracked the same way.
            </p>
          </>
        )}

        {step.type === 'list' && (
          <div className="grid gap-1">
            <Label className="text-xs text-gray-600">List button label</Label>
            <Input
              value={step.listButton ?? ''}
              maxLength={LIMITS.listButton}
              onChange={e => onChange({ ...step, listButton: e.target.value })}
            />
          </div>
        )}

        {isChoice && (
          <div className="space-y-2">
            <Label className="text-xs text-gray-600">{step.type === 'buttons' ? 'Buttons' : 'Options'} and where each leads</Label>
            {options.map((option, index) => (
              <div key={option.id} className="space-y-2 rounded-lg border bg-gray-50 p-2">
                <div className="flex items-center gap-2">
                  <Input
                    value={option.title}
                    maxLength={titleMax}
                    onChange={e => setOption(index, { title: e.target.value })}
                    placeholder={`Title (max ${titleMax})`}
                    className="h-8"
                  />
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
                {step.type === 'list' && (
                  <Input
                    value={option.description ?? ''}
                    maxLength={LIMITS.listDescription}
                    onChange={e => setOption(index, { description: e.target.value })}
                    placeholder="Description (optional)"
                    className="h-8"
                  />
                )}
                <NextSelect value={option.next} steps={steps} selfId={step.id} onChange={next => setOption(index, { next })} />
              </div>
            ))}
            {options.length < maxOptions && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => onChange({ ...step, options: [...options, { id: newId('o'), title: `Option ${options.length + 1}`, next: null }] })}
              >
                <Plus className="h-4 w-4" /> Add {step.type === 'buttons' ? 'button' : 'option'}
              </Button>
            )}
          </div>
        )}

        {(step.type === 'message' || step.type === 'link' || step.type === 'question' || step.type === 'flow') && (
          <div className="grid gap-1">
            <Label className="text-xs text-gray-600">{nextLabel}</Label>
            <NextSelect value={step.next} steps={steps} selfId={step.id} onChange={next => onChange({ ...step, next })} />
          </div>
        )}

        {(step.type === 'question' || isChoice) && (
          <div className="grid gap-1">
            <Label className="text-xs text-gray-600">
              Save the {step.type === 'question' ? 'answer' : 'choice'} to contact field {step.type === 'question' ? '' : '(optional)'}
            </Label>
            <Input
              value={step.saveAs ?? ''}
              maxLength={40}
              onChange={e => onChange({ ...step, saveAs: e.target.value })}
              placeholder="e.g. city, budget, interest"
            />
          </div>
        )}

        {waits && (
          <div className="space-y-2 rounded-lg border p-3">
            <label className="flex items-center gap-2 text-sm">
              <Switch
                checked={step.timeoutMinutes != null}
                onCheckedChange={checked =>
                  onChange({ ...step, timeoutMinutes: checked ? 60 : null, timeoutNext: checked ? step.timeoutNext ?? null : null })
                }
              />
              If they don&apos;t reply
            </label>
            {step.timeoutMinutes != null && (
              <div className="grid grid-cols-[110px_1fr] items-center gap-2">
                <div className="flex items-center gap-1">
                  <Input
                    type="number"
                    min={1}
                    max={LIMITS.timeoutMaxMinutes}
                    value={step.timeoutMinutes ?? ''}
                    onChange={e => onChange({ ...step, timeoutMinutes: e.target.value ? Number(e.target.value) : null })}
                    className="h-9"
                  />
                  <span className="text-xs text-gray-500">min</span>
                </div>
                <NextSelect value={step.timeoutNext} steps={steps} selfId={step.id} onChange={timeoutNext => onChange({ ...step, timeoutNext })} />
              </div>
            )}
          </div>
        )}
      </div>

      <div className="flex items-center justify-between border-t px-4 py-3">
        <Button variant="ghost" size="sm" onClick={onDelete} className="text-red-600 hover:text-red-700">
          <Trash2 className="h-4 w-4" /> Delete step
        </Button>
        <Button variant="outline" size="sm" onClick={onMakeStart} disabled={isStart}>
          <Star className="h-4 w-4" /> {isStart ? 'First step' : 'Make first step'}
        </Button>
      </div>
    </div>
  );
}
