import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { META_GRAPH_API_VERSION, resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl } from '@/lib/whatsapp/graph';
import { normalizePhone } from '@/lib/whatsapp/normalize-phone';
import {
  FLOW_TOKEN_PREFIX,
  buildMetaFlowJson,
  firstMetaScreenId,
  mapFlowReply,
  validateFlowDefinition,
  type BuilderFlowDefinition,
} from '@/lib/whatsapp/flow-json';

export class FlowError extends Error {
  constructor(message: string, public details: string[] = [], public status = 400) {
    super(message);
  }
}

type WhatsAppFlowRow = Awaited<ReturnType<typeof prisma.whatsAppFlow.findUniqueOrThrow>>;

async function getConfig(storeId: string) {
  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) throw new FlowError(resolved.error);
  return resolved.config;
}

/** Call the Graph API and turn Meta errors into readable messages. */
async function graph(
  token: string,
  path: string,
  init: { method?: string; json?: unknown; form?: FormData; search?: Record<string, string> } = {},
): Promise<any> {
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  let body: BodyInit | undefined;
  if (init.form) body = init.form;
  else if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(init.json);
  }

  const res = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${path}`, token, init.search), {
    method: init.method ?? (body ? 'POST' : 'GET'),
    headers,
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const err = data?.error ?? {};
    const message = err.error_user_msg || err.message || `WhatsApp API error (${res.status})`;
    const code = err.code ? ` [code ${err.code}]` : '';
    throw new FlowError(`${message}${code}`, [], res.status >= 500 ? 502 : 400);
  }
  return data;
}

function validationMessages(errors: unknown): string[] {
  if (!Array.isArray(errors)) return [];
  return errors.map((e: any) =>
    [e?.error_type, e?.message, e?.pointers?.length ? `(${JSON.stringify(e.pointers)})` : '']
      .filter(Boolean)
      .join(': '),
  );
}

/**
 * Make sure Meta has an up-to-date copy of this flow. Returns the Meta flow id.
 * With publish=true the Meta flow is published (it can no longer be edited after that;
 * a later change creates a new Meta flow).
 */
export async function syncFlowToMeta(flow: WhatsAppFlowRow, opts: { publish: boolean }): Promise<string> {
  const definition = flow.definition as unknown as BuilderFlowDefinition;
  const errors = validateFlowDefinition(definition);
  if (errors.length) throw new FlowError('Fix these before sending or publishing', errors);

  const config = await getConfig(flow.storeId);
  const flowJson = buildMetaFlowJson(definition);

  let metaFlowId = flow.metaFlowId;
  let metaStatus: string | null = null;
  if (metaFlowId) {
    try {
      const existing = await graph(config.accessToken, metaFlowId, { search: { fields: 'status' } });
      metaStatus = existing?.status ?? null;
    } catch {
      metaFlowId = null; // deleted on Meta or not reachable with this account: create a new one
    }
  }

  if (metaFlowId && metaStatus === 'DRAFT') {
    const form = new FormData();
    form.append('file', new Blob([JSON.stringify(flowJson)], { type: 'application/json' }), 'flow.json');
    form.append('name', 'flow.json');
    form.append('asset_type', 'FLOW_JSON');
    const upload = await graph(config.accessToken, `${metaFlowId}/assets`, { form });
    const problems = validationMessages(upload?.validation_errors);
    if (problems.length) throw new FlowError('WhatsApp rejected the flow', problems);
    if (opts.publish) await graph(config.accessToken, `${metaFlowId}/publish`, { method: 'POST' });
  } else if (!metaFlowId || metaStatus !== 'PUBLISHED' || flow.status !== 'PUBLISHED') {
    // No Meta flow yet, or the Meta copy is published/deprecated and can't be changed.
    const created = await graph(config.accessToken, `${config.wabaId}/flows`, {
      json: {
        name: `${flow.name} · ${flow.id.slice(0, 6)}${metaFlowId ? ` · ${Date.now().toString(36)}` : ''}`,
        categories: ['OTHER'],
        flow_json: JSON.stringify(flowJson),
        publish: opts.publish,
      },
    });
    const problems = validationMessages(created?.validation_errors);
    if (!created?.id) throw new FlowError('WhatsApp did not create the flow', problems);
    metaFlowId = String(created.id);
    await prisma.whatsAppFlow.update({ where: { id: flow.id }, data: { metaFlowId } });
    if (problems.length) throw new FlowError('WhatsApp rejected the flow', problems);
  }

  return metaFlowId!;
}

export async function publishFlow(flow: WhatsAppFlowRow) {
  await syncFlowToMeta(flow, { publish: true });
  return prisma.whatsAppFlow.update({
    where: { id: flow.id },
    data: { status: 'PUBLISHED', validationErrors: Prisma.JsonNull },
  });
}

/**
 * Send a flow to a phone number. Published flows go out as published; drafts are
 * synced to Meta as a draft and sent in draft mode (fine for testing on your own number).
 * WhatsApp only delivers this kind of message inside the 24-hour window that opens
 * when the person last messaged your WhatsApp number.
 */
export async function sendFlowMessage(params: {
  flowId: string;
  storeId: string;
  phone: string;
  headerText?: string;
  bodyText: string;
  ctaText: string;
}) {
  const flow = await prisma.whatsAppFlow.findFirst({ where: { id: params.flowId, storeId: params.storeId } });
  if (!flow) throw new FlowError('Flow not found', [], 404);

  const published = flow.status === 'PUBLISHED' && Boolean(flow.metaFlowId);
  const metaFlowId = published ? flow.metaFlowId! : await syncFlowToMeta(flow, { publish: false });
  const config = await getConfig(flow.storeId);
  const to = normalizePhone(params.phone);
  if (to.length < 10) throw new FlowError('Enter a valid phone number with country code');

  const result = await graph(config.accessToken, `${config.phoneNumberId}/messages`, {
    json: {
      messaging_product: 'whatsapp',
      to,
      type: 'interactive',
      interactive: {
        type: 'flow',
        ...(params.headerText?.trim() ? { header: { type: 'text', text: params.headerText.trim().slice(0, 60) } } : {}),
        body: { text: params.bodyText.slice(0, 1024) },
        action: {
          name: 'flow',
          parameters: {
            flow_message_version: '3',
            flow_id: metaFlowId,
            flow_token: `${FLOW_TOKEN_PREFIX}${flow.id}`,
            flow_cta: params.ctaText.slice(0, 20),
            mode: published ? 'published' : 'draft',
            flow_action: 'navigate',
            flow_action_payload: { screen: firstMetaScreenId() },
          },
        },
      },
    },
  }).catch((error: unknown) => {
    if (error instanceof FlowError && /131047|re-engagement|24 hours/i.test(error.message)) {
      throw new FlowError(
        `WhatsApp only delivers flow messages within 24 hours of the customer's last message. Send any message from ${to} to your WhatsApp business number, then try again.`,
      );
    }
    throw error;
  });

  await prisma.whatsAppFlow.update({ where: { id: flow.id }, data: { totalSent: { increment: 1 } } });
  return { messageId: result?.messages?.[0]?.id ?? null, to, mode: published ? 'published' : 'draft' };
}

export async function handleFlowResponse(params: {
  flowId: string;
  phone: string;
  screenId: string;
  responseData: Record<string, unknown>;
  contactId?: string;
  completed?: boolean;
}) {
  const response = await prisma.whatsAppFlowResponse.create({
    data: {
      flowId: params.flowId,
      phone: params.phone,
      screenId: params.screenId,
      responseData: params.responseData as Prisma.InputJsonValue,
      contactId: params.contactId || null,
      completedAt: params.completed ? new Date() : null,
    },
  });

  if (params.completed) {
    await prisma.whatsAppFlow.update({
      where: { id: params.flowId },
      data: { totalCompleted: { increment: 1 } },
    });
  }

  return response;
}

/**
 * Handle an inbound `nfm_reply` (a submitted flow). Returns a short text summary
 * for the chat message plus the answers, or null when the reply isn't one of our flows.
 */
export async function recordFlowReply(params: {
  storeId: string;
  phone: string;
  contactId?: string;
  responseJson: string | undefined;
}): Promise<{ summary: string; flowId: string; answers: Record<string, unknown> } | null> {
  let reply: Record<string, unknown>;
  try {
    reply = JSON.parse(params.responseJson || '{}');
  } catch {
    return null;
  }
  const token = typeof reply.flow_token === 'string' ? reply.flow_token : '';
  if (!token.startsWith(FLOW_TOKEN_PREFIX)) return null;

  const flow = await prisma.whatsAppFlow.findFirst({
    where: { id: token.slice(FLOW_TOKEN_PREFIX.length), storeId: params.storeId },
  });
  if (!flow) return null;

  const answers = mapFlowReply(flow.definition as unknown as BuilderFlowDefinition, reply);
  const screens = (flow.definition as unknown as BuilderFlowDefinition)?.screens ?? [];
  await handleFlowResponse({
    flowId: flow.id,
    phone: params.phone,
    screenId: screens[screens.length - 1]?.title || 'completed',
    responseData: answers,
    contactId: params.contactId,
    completed: true,
  });

  const summary = Object.entries(answers)
    .map(([k, v]) => `${k.trim()}: ${Array.isArray(v) ? v.join(', ') : String(v ?? '')}`)
    .join('\n');
  return { summary: `Flow "${flow.name}" submitted\n${summary}`.slice(0, 1000), flowId: flow.id, answers };
}
