import { NextResponse } from 'next/server';
import { requireStoreAccess } from '@/lib/tenant/api-helpers';
import { validateChatbot, type ChatbotStep } from './types';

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
  const steps: ChatbotStep[] = Array.isArray(body?.steps)
    ? body.steps.map((s: any) => ({
        id: String(s?.id ?? ''),
        name: String(s?.name ?? '').trim(),
        type: s?.type,
        text: String(s?.text ?? ''),
        ...(s?.type === 'message' ? { next: s?.next || null } : {}),
        ...(s?.type === 'buttons' || s?.type === 'list'
          ? {
              options: (Array.isArray(s?.options) ? s.options : []).map((o: any) => ({
                id: String(o?.id ?? ''),
                title: String(o?.title ?? '').trim(),
                ...(o?.description ? { description: String(o.description).trim() } : {}),
                next: o?.next || null,
              })),
            }
          : {}),
        ...(s?.type === 'list' ? { listButton: String(s?.listButton ?? '').trim() } : {}),
      }))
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
