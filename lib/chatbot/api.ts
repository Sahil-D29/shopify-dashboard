import { NextResponse } from 'next/server';
import { requireStoreAccess } from '@/lib/tenant/api-helpers';
import { WAITING_TYPES, validateChatbot, type ChatbotStep } from './types';

export async function storeFromRequest(request: Request): Promise<{ storeId: string } | { error: NextResponse }> {
  try {
    return { storeId: await requireStoreAccess(request) };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unauthorized';
    const status = message === 'Unauthorized' ? 401 : message.startsWith('Access denied') ? 403 : 400;
    return { error: NextResponse.json({ error: message }, { status }) };
  }
}

/** Clean an incoming chatbot body. Returns data for Prisma, or validation errors. */
export function parseChatbotBody(body: any): { data: Record<string, unknown> } | { errors: string[] } {
  const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
  const steps: ChatbotStep[] = Array.isArray(body?.steps)
    ? body.steps.map((s: any) => {
        const type = s?.type;
        const waiting = WAITING_TYPES.includes(type);
        const hasNext = type === 'message' || type === 'link' || type === 'question' || type === 'flow';
        const hasOptions = type === 'buttons' || type === 'list';
        const step: ChatbotStep = {
          id: String(s?.id ?? ''),
          name: str(s?.name),
          type,
          text: String(s?.text ?? ''),
          ...(hasNext ? { next: s?.next || null } : {}),
          ...(hasOptions
            ? {
                options: (Array.isArray(s?.options) ? s.options : []).map((o: any) => ({
                  id: String(o?.id ?? ''),
                  title: str(o?.title),
                  ...(str(o?.description) ? { description: str(o.description) } : {}),
                  next: o?.next || null,
                })),
              }
            : {}),
          ...(type === 'list' ? { listButton: str(s?.listButton) } : {}),
          ...(type === 'link' ? { linkUrl: str(s?.linkUrl), linkLabel: str(s?.linkLabel) } : {}),
          ...((type === 'question' || hasOptions) && str(s?.saveAs) ? { saveAs: str(s.saveAs) } : {}),
          ...(type === 'flow'
            ? { flowId: str(s?.flowId), flowCta: str(s?.flowCta), saveAnswers: Boolean(s?.saveAnswers) }
            : {}),
          ...(waiting && s?.timeoutMinutes != null && s?.timeoutMinutes !== ''
            ? { timeoutMinutes: Number(s.timeoutMinutes), timeoutNext: s?.timeoutNext || null }
            : {}),
          ...(s?.position && Number.isFinite(s.position.x) && Number.isFinite(s.position.y)
            ? { position: { x: Math.round(s.position.x), y: Math.round(s.position.y) } }
            : {}),
        };
        return step;
      })
    : [];
  const triggerKeywords: string[] = Array.isArray(body?.triggerKeywords)
    ? body.triggerKeywords.map((k: unknown) => String(k).trim()).filter(Boolean)
    : [];
  const data = {
    name: typeof body?.name === 'string' ? body.name.trim() : '',
    isActive: Boolean(body?.isActive),
    triggerKeywords,
    matchType: body?.matchType === 'contains' ? 'contains' : 'exact',
    steps,
    startStepId: typeof body?.startStepId === 'string' && body.startStepId ? body.startStepId : steps[0]?.id ?? null,
    fallbackText: typeof body?.fallbackText === 'string' && body.fallbackText.trim() ? body.fallbackText.trim() : null,
  };
  const errors = validateChatbot(data);
  return errors.length ? { errors } : { data };
}
