'use client';

import { useState, useEffect, useMemo } from 'react';
import { X, Search, Send, Loader2, ArrowLeft, Sparkles, Info } from 'lucide-react';
import { toast } from 'sonner';

interface RuntimeParameter {
  id: string; // body.1 | header.1 | header.media | button.0
  component: 'BODY' | 'HEADER' | 'BUTTON';
  componentIndex: number;
  parameterType: 'text' | 'image' | 'video' | 'document' | 'url';
  token?: string;
}

interface Template {
  id: string;
  name: string;
  language: string;
  status: string;
  category?: string;
  body?: string;
  header?: { type: string; content: string };
  footer?: string;
  buttons?: Array<{ type: string; text: string; url?: string }>;
  runtimeParameters?: RuntimeParameter[];
}

export type TemplateTarget = { contactId: string; name?: string | null } | { phone: string; name?: string | null };

interface TemplatePickerProps {
  /** Who receives it: an existing contact, or any phone number (new chat). */
  target: TemplateTarget;
  /** Text the agent already typed; dropped into the template's last free-text variable. */
  prefill?: string;
  /** Agent's name, for templates that introduce the sender. */
  agentName?: string | null;
  storeName?: string | null;
  onClose: () => void;
  onSent: (conversationId?: string) => void;
}

const CATEGORY_ORDER: Record<string, number> = { UTILITY: 0, AUTHENTICATION: 1, MARKETING: 2 };

function fill(text: string | undefined, section: string, values: Record<string, string>) {
  return (text ?? '').replace(/\{\{([^{}]+)\}\}/g, (m, key: string) => values[`${section}.${key.trim()}`] || m);
}

export function TemplatePicker({ target, prefill, agentName, storeName, onClose, onSent }: TemplatePickerProps) {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<Template | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [creatingStarters, setCreatingStarters] = useState(false);

  const loadTemplates = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/whatsapp/templates?status=APPROVED&pageSize=500');
      if (res.ok) {
        const data = await res.json();
        setTemplates(data.templates || []);
      }
    } catch {
      // empty list
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    loadTemplates();
  }, []);

  const filtered = useMemo(
    () =>
      templates
        .filter(
          t =>
            t.status === 'APPROVED' &&
            (t.name.toLowerCase().includes(search.toLowerCase()) ||
              (t.body ?? '').toLowerCase().includes(search.toLowerCase()) ||
              t.category?.toLowerCase().includes(search.toLowerCase())),
        )
        .sort((a, b) => (CATEGORY_ORDER[a.category ?? ''] ?? 9) - (CATEGORY_ORDER[b.category ?? ''] ?? 9)),
    [templates, search],
  );

  const choose = (template: Template) => {
    const params = template.runtimeParameters ?? [];
    const textParams = params.filter(p => p.parameterType === 'text' && p.component === 'BODY');
    const firstName = (target.name ?? '').trim().split(/\s+/)[0] || '';
    const initial: Record<string, string> = {};
    // Sensible prefill: first body variable = customer's first name; last = what the agent typed.
    if (textParams.length) {
      if (firstName) initial[textParams[0].id] = firstName;
      if (prefill) initial[textParams[textParams.length - 1].id] = prefill;
      if (textParams.length >= 3) {
        if (agentName && !initial[textParams[1].id]) initial[textParams[1].id] = agentName;
        if (storeName && textParams.length >= 4 && !initial[textParams[2].id]) initial[textParams[2].id] = storeName;
      }
    }
    setValues(initial);
    setSelected(template);
  };

  const params = selected?.runtimeParameters ?? [];
  const missing = params.filter(p => !(values[p.id] ?? '').trim());

  const handleSend = async () => {
    if (!selected) return;
    setSending(true);
    try {
      const variables: Record<string, string> = {};
      const buttonActions: Record<string, string> = {};
      let mediaUrl: string | undefined;
      for (const p of params) {
        const v = (values[p.id] ?? '').trim();
        if (p.component === 'BUTTON') buttonActions[String(p.componentIndex)] = v;
        else if (p.id === 'header.media') mediaUrl = v;
        else variables[p.id] = v;
      }
      const res = await fetch('/api/chat/send-template', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...target,
          templateName: selected.name,
          templateLanguage: selected.language,
          variables,
          mediaUrl,
          buttonActions,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Failed to send template');
      toast.success('Template sent');
      onSent(data.conversationId);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send template');
    } finally {
      setSending(false);
    }
  };

  const createStarters = async () => {
    setCreatingStarters(true);
    try {
      const res = await fetch('/api/chat/starter-templates', { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not submit templates');
      const submitted = (data.results || []).filter((r: { ok: boolean }) => r.ok).length;
      toast.success(
        submitted
          ? `${submitted} follow-up template(s) submitted to Meta. They show here once approved (usually minutes).`
          : 'Follow-up templates already exist in your account.',
      );
      loadTemplates();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not submit templates');
    } finally {
      setCreatingStarters(false);
    }
  };

  const label = (p: RuntimeParameter) => {
    if (p.id === 'header.media') return `Header ${p.parameterType} (HTTPS link)`;
    if (p.component === 'BUTTON') return `Button ${p.componentIndex + 1} link ending`;
    return `${p.component === 'HEADER' ? 'Header' : 'Body'} {{${p.token}}}`;
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div
        className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-lg bg-white shadow-xl"
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <div className="flex items-center gap-2">
            {selected && (
              <button onClick={() => setSelected(null)} className="text-gray-400 hover:text-gray-600" title="Back">
                <ArrowLeft className="h-4 w-4" />
              </button>
            )}
            <h3 className="text-sm font-semibold">{selected ? selected.name : 'Send a template'}</h3>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600">
            <X className="h-4 w-4" />
          </button>
        </div>

        {!selected ? (
          <>
            <div className="border-b px-4 py-2">
              <div className="relative">
                <Search className="absolute left-2.5 top-2 h-4 w-4 text-gray-400" />
                <input
                  type="text"
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search approved templates..."
                  className="w-full rounded-md border py-1.5 pl-8 pr-3 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
                />
              </div>
              {prefill && (
                <p className="mt-2 text-[11px] text-gray-500">
                  Your text will be placed in the template&apos;s last variable — you can edit it on the next step.
                </p>
              )}
            </div>
            <div className="flex-1 overflow-y-auto p-2">
              {loading ? (
                <div className="flex items-center justify-center py-8">
                  <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
                </div>
              ) : filtered.length === 0 ? (
                <p className="py-8 text-center text-sm text-gray-500">No approved templates found</p>
              ) : (
                filtered.map(template => (
                  <button
                    key={template.id ?? `${template.name}-${template.language}`}
                    onClick={() => choose(template)}
                    className="block w-full rounded-lg p-3 text-left hover:bg-gray-50"
                  >
                    <div className="flex items-center gap-2">
                      <p className="truncate text-sm font-medium text-gray-800">{template.name}</p>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                          template.category === 'UTILITY' ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-600'
                        }`}
                      >
                        {template.category} · {template.language}
                      </span>
                    </div>
                    {template.body && <p className="mt-1 line-clamp-2 text-xs text-gray-500">{template.body}</p>}
                  </button>
                ))
              )}
            </div>
            <div className="border-t px-4 py-3">
              <button
                onClick={createStarters}
                disabled={creatingStarters}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-dashed border-green-400 px-3 py-2 text-xs font-medium text-green-700 hover:bg-green-50 disabled:opacity-50"
              >
                {creatingStarters ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
                Add ready-made follow-up templates (submit to Meta)
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="flex-1 space-y-3 overflow-y-auto p-4">
              {params.length === 0 && <p className="text-xs text-gray-500">This template has no variables.</p>}
              {params.map(p => (
                <label key={p.id} className="block">
                  <span className="text-xs font-medium text-gray-600">{label(p)}</span>
                  {p.component === 'BODY' ? (
                    <textarea
                      value={values[p.id] ?? ''}
                      onChange={e => setValues(v => ({ ...v, [p.id]: e.target.value }))}
                      rows={(values[p.id] ?? '').length > 60 ? 3 : 1}
                      className="mt-1 w-full resize-y rounded-md border px-2.5 py-1.5 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
                    />
                  ) : (
                    <input
                      value={values[p.id] ?? ''}
                      onChange={e => setValues(v => ({ ...v, [p.id]: e.target.value }))}
                      placeholder={p.id === 'header.media' ? 'https://…' : ''}
                      className="mt-1 w-full rounded-md border px-2.5 py-1.5 text-sm focus:border-blue-300 focus:outline-none focus:ring-1 focus:ring-blue-300"
                    />
                  )}
                </label>
              ))}

              {/* Preview */}
              <div className="rounded-lg bg-[#e7f7e1] p-3 text-sm text-gray-800">
                {selected.header?.type === 'TEXT' && selected.header.content && (
                  <p className="mb-1 font-semibold">{fill(selected.header.content, 'header', values)}</p>
                )}
                <p className="whitespace-pre-wrap">{fill(selected.body, 'body', values)}</p>
                {selected.footer && <p className="mt-1 text-xs text-gray-500">{selected.footer}</p>}
                {!!selected.buttons?.length && (
                  <div className="mt-2 flex flex-col gap-1 border-t border-black/5 pt-2">
                    {selected.buttons.map((b, i) => (
                      <span key={i} className="rounded bg-white/70 py-1 text-center text-xs font-medium text-blue-600">
                        {b.text}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p className="flex items-start gap-1 text-[11px] text-gray-500">
                <Info className="mt-0.5 h-3 w-3 shrink-0" />
                Sent to this customer only. Meta charges templates per message (Utility is cheaper than Marketing). When
                they reply, the 24h window reopens and you can chat freely.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t px-4 py-3">
              <button onClick={() => setSelected(null)} className="rounded-md px-3 py-1.5 text-sm text-gray-600 hover:bg-gray-100">
                Back
              </button>
              <button
                onClick={handleSend}
                disabled={sending || missing.length > 0}
                title={missing.length ? 'Fill in every field' : undefined}
                className="flex items-center gap-1.5 rounded-md bg-green-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                Send
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
