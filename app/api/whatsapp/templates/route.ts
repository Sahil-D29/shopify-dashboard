export const dynamic = 'force-dynamic';
import { NextRequest, NextResponse } from 'next/server';
import { META_GRAPH_API_VERSION, resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl, getAppSecretProof } from '@/lib/whatsapp/graph';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';

import type { TemplateButton, WhatsAppTemplate, WhatsAppTemplateStatus } from '@/lib/types/whatsapp-config';
import { getDrafts, addDraft } from '@/lib/whatsapp/template-drafts';
import { META_TEMPLATE_FIELDS } from '@/lib/whatsapp/template-submission';
import { normalizeTemplateRuntimeParameters } from '@/lib/whatsapp/template-runtime';

function matchesStatus(template: WhatsAppTemplate, status: string | null): boolean {
  if (!status || status === 'ALL') return true;
  // Case-insensitive status matching to handle variations like "Approved" vs "APPROVED"
  return template.status.toUpperCase() === status.toUpperCase();
}

function matchesSearch(template: WhatsAppTemplate, query: string | null): boolean {
  if (!query) return true;
  const lower = query.toLowerCase();
  const candidates = [
    template.name,
    template.category,
    template.content,
    template.description ?? '',
  ];
  return candidates.some(value => value.toLowerCase().includes(lower));
}

interface CreateTemplatePayload {
  id?: string;
  name?: string;
  category?: string;
  language?: string;
  description?: string;
  content?: string;
  body?: string;
  footer?: string;
  header?: WhatsAppTemplate['header'];
  hasMediaHeader?: boolean;
  mediaType?: WhatsAppTemplate['mediaType'];
  mediaUrl?: string;
  buttons?: TemplateButton[];
  sampleValues?: Record<string, string>;
  status?: WhatsAppTemplateStatus;
}

function normaliseStatus(status: WhatsAppTemplateStatus | string | undefined): WhatsAppTemplateStatus {
  const upper = typeof status === 'string' ? status.toUpperCase() : '';
  if (upper === 'APPROVED' || upper === 'PENDING' || upper === 'REJECTED' || upper === 'DRAFT') {
    return upper as WhatsAppTemplateStatus;
  }
  // New local templates default to DRAFT (not submitted to Meta yet).
  return 'DRAFT';
}

function parseVariables(content: string): string[] {
  return Array.from(content.matchAll(/\{\{(.*?)\}\}/g))
    .map(match => match[1]?.trim())
    .filter((value): value is string => Boolean(value));
}

function normaliseButtons(buttons: TemplateButton[] | undefined): TemplateButton[] | undefined {
  if (!buttons) return undefined;
  if (buttons.length === 0) return undefined;
  return buttons.map(button => ({
    ...button,
    text: button.text ?? button.label ?? '',
  }));
}

interface MetaComponentType {
  type: 'HEADER' | 'BODY' | 'FOOTER' | 'BUTTONS';
  text?: string;
  format?: string;
  example?: {
    header_handle?: string[];
    header_text?: string[][];
    body_text?: string[][];
  };
  buttons?: Array<{
    type: 'URL' | 'PHONE_NUMBER' | 'QUICK_REPLY';
    text: string;
    url?: string;
    phone_number?: string;
    example?: string[];
  }>;
}

interface MetaTemplate {
  id: string;
  name: string;
  category: string;
  language: string;
  status: string;
  components?: MetaComponentType[];
  rejected_reason?: string;
  parameter_format?: string;
}

interface MetaTemplatesResponse {
  data?: MetaTemplate[];
  paging?: {
    next?: string;
    previous?: string;
  };
  error?: {
    message?: string;
    type?: string;
    code?: number;
  };
}

function extractVariables(text: string): string[] {
  const matches = text.match(/\{\{(\d+)\}\}/g);
  if (!matches) return [];
  return Array.from(new Set(matches.map(match => match.replace(/\{\{|\}\}/g, ''))));
}

function mapButtons(metaButtons: MetaComponentType['buttons']): TemplateButton[] | undefined {
  if (!metaButtons || metaButtons.length === 0) return undefined;
  return metaButtons.map((button, index) => ({
    id: `${button.type.toLowerCase()}_${button.text}`,
    index,
    type:
      button.type === 'URL'
        ? 'URL'
        : button.type === 'PHONE_NUMBER'
        ? 'PHONE_NUMBER'
        : 'QUICK_REPLY',
    text: button.text,
    url: button.url,
    urlExample: button.example?.[0],
    phoneNumber: button.phone_number,
  }));
}

function mapHeader(metaComponent: MetaComponentType | undefined): WhatsAppTemplate['header'] {
  if (!metaComponent) return undefined;
  const format = metaComponent.format ?? 'TEXT';
  if (format === 'TEXT') {
    const headerText = metaComponent.text ?? metaComponent.example?.header_text?.[0]?.[0] ?? '';
    return { type: 'TEXT', content: headerText };
  }
  return {
    type: format === 'IMAGE' || format === 'VIDEO' || format === 'DOCUMENT' ? format : 'TEXT',
    content: metaComponent.text ?? metaComponent.example?.header_handle?.[0] ?? '',
  };
}

function toWhatsAppTemplate(metaTemplate: MetaTemplate): WhatsAppTemplate {
  const components = metaTemplate.components ?? [];
  const bodyComponent = components.find(component => component.type === 'BODY');
  const headerComponent = components.find(component => component.type === 'HEADER');
  const footerComponent = components.find(component => component.type === 'FOOTER');
  const buttonsComponent = components.find(component => component.type === 'BUTTONS');

  const bodyText = bodyComponent?.text ?? '';

  return {
    id: `meta_${metaTemplate.id}`,
    metaTemplateId: metaTemplate.id,
    name: metaTemplate.name,
    category: metaTemplate.category,
    language: metaTemplate.language,
    status: metaTemplate.status.toUpperCase() as WhatsAppTemplate['status'],
    body: bodyText,
    content: bodyText,
    header: mapHeader(headerComponent),
    footer: footerComponent?.text,
    buttons: mapButtons(buttonsComponent?.buttons),
    variables: extractVariables(bodyText),
    sampleValues: {},
    rejectionReason: metaTemplate.rejected_reason,
    messagesSent: 0,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    approvedAt: metaTemplate.status === 'APPROVED' ? Date.now() : undefined,
    hasMediaHeader: Boolean(headerComponent && headerComponent.format && headerComponent.format !== 'TEXT'),
    hasButtons: Boolean(buttonsComponent?.buttons?.length),
    mediaType: headerComponent?.format as WhatsAppTemplate['mediaType'],
    runtimeParameters: normalizeTemplateRuntimeParameters(components, metaTemplate.parameter_format),
  };
}

async function fetchTemplatesFromWhatsApp(wabaId: string, accessToken: string): Promise<WhatsAppTemplate[]> {
  let allMetaTemplates: MetaTemplate[] = [];
  // First page built with appsecret_proof appended.
  let nextPageUrl: string | null = graphUrl(
    `${META_GRAPH_API_VERSION}/${wabaId}/message_templates`,
    accessToken,
    { limit: '100', fields: META_TEMPLATE_FIELDS },
  );
  const proof = getAppSecretProof(accessToken);

  while (nextPageUrl) {
    const response = await fetch(nextPageUrl, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
    });

    const data = (await response.json()) as MetaTemplatesResponse;

    if (!response.ok) {
      const errorMessage = data.error?.message ?? `HTTP ${response.status}`;
      throw new Error(`Failed to fetch templates from WhatsApp API: ${errorMessage}`);
    }

    const metaTemplates = data.data ?? [];
    allMetaTemplates = [...allMetaTemplates, ...metaTemplates];

    // Meta's paging.next carries the cursor + access_token but not the proof.
    let next = data.paging?.next || null;
    if (next && proof && !next.includes('appsecret_proof')) {
      next += (next.includes('?') ? '&' : '?') + `appsecret_proof=${proof}`;
    }
    nextPageUrl = next;
  }

  return allMetaTemplates.map(template => {
    const converted = toWhatsAppTemplate(template);
    return {
      ...converted,
      status: converted.status.toUpperCase() as WhatsAppTemplate['status'],
    };
  });
}

export async function GET(request: NextRequest) {
  try {
    const authorizedStoreId = await getCurrentStoreId(request);
    if (!authorizedStoreId) return NextResponse.json({ error: 'Authorized store required' }, { status: 401 });
    let wabaId: string | undefined;
    let accessToken: string | undefined;

    // Resolve the store + its saved WhatsApp connection (Embedded Signup).
    let storeId: string | null = authorizedStoreId;
    try {
      storeId = await getCurrentStoreId(request);
      if (!wabaId || !accessToken) {
        const resolved = await resolveWhatsAppConfig(storeId);
        if (resolved.valid) {
          wabaId = wabaId ?? resolved.config.wabaId;
          accessToken = accessToken ?? resolved.config.accessToken;
        }
      }
    } catch {
      // fall through to env
    }

    // Local drafts (persisted per-store in the DB).
    const drafts = await getDrafts(storeId);

    // Live templates from Meta (approved/pending/rejected).
    let metaTemplates: WhatsAppTemplate[] = [];
    if (wabaId && accessToken) {
      try {
        metaTemplates = await fetchTemplatesFromWhatsApp(wabaId, accessToken);
      } catch (apiError) {
        console.error('❌ Error fetching from WhatsApp API:', apiError);
      }
    }

    // Merge: drafts that haven't been submitted to Meta yet + Meta templates.
    const metaNames = new Set(metaTemplates.map(t => t.name.toLowerCase()));
    const localOnly = drafts.filter(d => !metaNames.has(d.name.toLowerCase()));
    const all = [...localOnly, ...metaTemplates];

    const searchParams = request.nextUrl.searchParams;
    const status = searchParams.get('status');
    const search = searchParams.get('search');
    const pageParam = Number.parseInt(searchParams.get('page') ?? '1', 10);
    const pageSizeParam = Number.parseInt(searchParams.get('pageSize') ?? '500', 10);

    const page = Number.isFinite(pageParam) && pageParam > 0 ? pageParam : 1;
    const pageSize = Number.isFinite(pageSizeParam) && pageSizeParam > 0 ? pageSizeParam : 500;

    const filtered = all.filter(t => matchesStatus(t, status) && matchesSearch(t, search));
    const total = filtered.length;
    const start = (page - 1) * pageSize;
    const paginated = filtered.slice(start, start + pageSize);

    return NextResponse.json({ templates: paginated, total, page, pageSize });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to fetch templates';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const payload = (await request.json()) as CreateTemplatePayload;
    const now = new Date().toISOString();

    const content = payload.content ?? payload.body ?? '';

    if (!payload.name || !payload.category || !payload.language || !content) {
      return NextResponse.json(
        { error: 'Template name, content, category, and language are required.' },
        { status: 400 },
      );
    }

    const variables = parseVariables(content);
    const status = normaliseStatus(payload.status);
    const buttons = normaliseButtons(payload.buttons);

    const newTemplate: WhatsAppTemplate = {
      id: payload.id ?? `tmpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      name: payload.name,
      category: payload.category,
      language: payload.language,
      status,
      description: payload.description,
      content,
      body: content,
      footer: payload.footer,
      header: payload.header,
      variables,
      hasMediaHeader: payload.header ? payload.header.type !== 'TEXT' : Boolean(payload.hasMediaHeader),
      mediaType: payload.header && payload.header.type !== 'TEXT' ? payload.header.type as WhatsAppTemplate['mediaType'] : payload.mediaType,
      mediaUrl: payload.mediaUrl,
      hasButtons: Boolean(buttons?.length),
      buttons,
      sampleValues: payload.sampleValues,
      createdAt: now,
      updatedAt: now,
      lastUsed: undefined,
    };

    // Persist the draft in the DB, scoped to the current store.
    const storeId = await getCurrentStoreId(request);
    if (!storeId) {
      return NextResponse.json(
        { error: 'No store selected. Connect a store before saving templates.' },
        { status: 400 },
      );
    }
    try {
      await addDraft(storeId, newTemplate);
    } catch (persistError) {
      const msg = persistError instanceof Error ? persistError.message : String(persistError);
      console.error('[templates][POST] Failed to persist draft:', msg);
      return NextResponse.json({ error: `Failed to save draft: ${msg}` }, { status: 500 });
    }

    return NextResponse.json({ template: newTemplate, persisted: true, storeId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to create template';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}


