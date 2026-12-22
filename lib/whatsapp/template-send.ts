import { resolveWhatsAppConfig, META_GRAPH_API_VERSION } from '@/lib/config/whatsapp-config-resolver';
import { setLinksMessageId, trackTemplatePayload, type LinkTracking } from '@/lib/links/tracking';
import { graphUrl } from './graph';
import { normalizePhone, isValidPhone } from './normalize-phone';
import { issue, providerIssue, SendValidationError, configurationIssue } from './issues';
import { buildTemplatePayload, type MetaTemplateDefinition, type TemplateInput } from './template-payload';
import { withApprovedMedia } from './template-media';
import { resolveEventMapping } from '@/lib/journeys/event-mapping';

function withRuntimeComponentMappings(
  definition: MetaTemplateDefinition,
  input: TemplateInput,
  context: Record<string, any>,
): TemplateInput {
  if (!input.componentMappings?.length) return input;
  const event = context.triggerEvent ?? context.event;
  if (!event || typeof event !== 'object') return input;
  const buttons = definition.components.find(component => component.type.toUpperCase() === 'BUTTONS')?.buttons ?? [];
  const buttonActions = { ...(input.buttonActions ?? {}) };
  for (const mapping of input.componentMappings) {
    if (mapping.component !== 'BUTTON') continue;
    const button = buttons[mapping.componentIndex];
    const approvedPrefix = button?.url?.split('{{')[0] ?? mapping.approvedPrefix ?? '';
    const resolved = resolveEventMapping(mapping, event as Record<string, unknown>);
    if (!resolved) throw new SendValidationError([issue('MISSING_BUTTON_PARAMETER', 'The event did not provide the configured dynamic button value.', `componentMappings.${mapping.componentIndex}`)]);
    if (/^https?:\/\//i.test(resolved) && !resolved.startsWith(approvedPrefix)) {
      throw new SendValidationError([issue('INVALID_RECOVERY_LINK', 'The dynamic button URL does not match Meta’s approved URL prefix.', `componentMappings.${mapping.componentIndex}`)]);
    }
    const finalUrl = resolved.startsWith(approvedPrefix) ? resolved : `${approvedPrefix}${resolved}`;
    if (!approvedPrefix.startsWith('https://') || !finalUrl.startsWith(approvedPrefix)) {
      throw new SendValidationError([issue('INVALID_RECOVERY_LINK', 'The dynamic button URL does not match Meta’s approved HTTPS prefix.', `componentMappings.${mapping.componentIndex}`)]);
    }
    try {
      const parsed = new URL(finalUrl);
      const approved = new URL(approvedPrefix);
      if (parsed.protocol !== 'https:' || parsed.origin !== approved.origin) throw new Error('invalid origin');
    } catch {
      throw new SendValidationError([issue('INVALID_RECOVERY_LINK', 'The dynamic button URL is invalid or unsafe.', `componentMappings.${mapping.componentIndex}`)]);
    }
    buttonActions[String(mapping.componentIndex)] = finalUrl;
  }
  return { ...input, buttonActions };
}

async function fetchDefinitions(storeId: string, name?: string): Promise<MetaTemplateDefinition[]> {
  if (!storeId) throw new SendValidationError([issue('STORE_REQUIRED', 'Select a store before sending.', 'storeId')]);
  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) throw new SendValidationError([configurationIssue(resolved)]);
  const config = resolved.config;
  let url: string | undefined = graphUrl(META_GRAPH_API_VERSION + '/' + config.wabaId + '/message_templates', config.accessToken, {
    fields: 'id,name,category,language,status,parameter_format,components', limit: '100', ...(name ? { name } : {}),
  });
  const definitions: MetaTemplateDefinition[] = [];
  while (url) {
    const response: Response = await fetch(url, { headers: { Authorization: 'Bearer ' + config.accessToken }, cache: 'no-store', signal: AbortSignal.timeout(15000) });
    const result: any = await response.json();
    if (!response.ok || result.error) throw new SendValidationError([providerIssue(result.error)]);
    definitions.push(...(result.data ?? []));
    url = result.paging?.next;
    if (url) {
      const next: URL = new URL(url);
      if (next.hostname !== 'graph.facebook.com' || next.protocol !== 'https:') throw new SendValidationError([providerIssue(undefined)]);
      if (config.appSecretProof) next.searchParams.set('appsecret_proof', config.appSecretProof);
      url = next.toString();
    }
  }
  return definitions;
}
function selectDefinition(definitions: MetaTemplateDefinition[], input: TemplateInput) {
  if (!input.templateName && !input.templateId) throw new SendValidationError([issue('TEMPLATE_REQUIRED', 'Select an approved WhatsApp template.', 'templateId')]);
  const metaId = input.templateId?.replace(/^meta_/, '');
  const strictId = !!input.templateId && (/^meta_/.test(input.templateId) || /^\d+$/.test(input.templateId));
  const matches = definitions.filter(t => (strictId ? t.id === metaId : t.name === input.templateName || t.id === metaId)
    && (!input.templateName || t.name === input.templateName) && (!input.templateLanguage || t.language === input.templateLanguage));
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) throw new SendValidationError([issue('LANGUAGE_REQUIRED', 'Select the template language.', 'templateLanguage')]);
  throw new SendValidationError([issue('TEMPLATE_NOT_FOUND', 'This template or language is unavailable in this store. Refresh templates and select again.', 'templateId')]);
}
export async function resolveTemplate(storeId: string, input: TemplateInput): Promise<MetaTemplateDefinition> {
  if (!input.templateName && !input.templateId) throw new SendValidationError([issue('TEMPLATE_REQUIRED', 'Select an approved WhatsApp template.', 'templateId')]);
  return selectDefinition(await fetchDefinitions(storeId, input.templateName), input);
}
/** One fresh Meta snapshot per issue-list request; never a cross-store global cache. */
export function createTemplateChecker(storeId: string) {
  let definitions: Promise<MetaTemplateDefinition[]> | undefined;
  return async (input: TemplateInput) => {
    if (!input.templateName && !input.templateId) throw new SendValidationError([issue('TEMPLATE_REQUIRED', 'Select an approved WhatsApp template.', 'templateId')]);
    definitions ??= fetchDefinitions(storeId);
    return buildTemplatePayload(selectDefinition(await definitions, input), input, {}, true);
  };
}

export async function prepareTemplateWithDefinition(storeId: string, input: TemplateInput, context = {}, preflight = false) {
  const definition = await resolveTemplate(storeId, input);
  const preparedInput = preflight ? input : await withApprovedMedia(storeId, withRuntimeComponentMappings(definition, input, context), definition);
  return { payload: buildTemplatePayload(definition, preparedInput, context, preflight), definition };
}

export async function prepareTemplate(storeId: string, input: TemplateInput, context = {}, preflight = false) {
  return (await prepareTemplateWithDefinition(storeId, input, context, preflight)).payload;
}

/** Per-store template definitions for display only (rendering chat bubbles), cached briefly. */
const displayCache = new Map<string, { at: number; definitions: Promise<MetaTemplateDefinition[]> }>();
export function getDisplayTemplateDefinitions(storeId: string): Promise<MetaTemplateDefinition[]> {
  const cached = displayCache.get(storeId);
  if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.definitions;
  const definitions = fetchDefinitions(storeId).catch(error => {
    displayCache.delete(storeId);
    throw error;
  });
  displayCache.set(storeId, { at: Date.now(), definitions });
  return definitions;
}

export async function sendTemplate(
  storeId: string,
  phone: string,
  input: TemplateInput,
  context = {},
  definition?: MetaTemplateDefinition,
  /** Track links in this message (clicks + purchase attribution). */
  tracking?: Omit<LinkTracking, 'storeId' | 'phone'>,
) {
  const formattedPhone = normalizePhone(phone);
  if (!/^[1-9]\d{7,14}$/.test(formattedPhone) || !isValidPhone(formattedPhone)) throw new SendValidationError([issue('INVALID_PHONE', 'Provide a valid recipient WhatsApp number with country code.', 'phone')]);
  const resolvedDefinition = definition ?? await resolveTemplate(storeId, input);
  const template = buildTemplatePayload(resolvedDefinition, await withApprovedMedia(storeId, withRuntimeComponentMappings(resolvedDefinition, input, context), resolvedDefinition), context);
  let linkIds: string[] = [];
  if (tracking) {
    try {
      const buttons = (resolvedDefinition.components ?? []).find((c: { type?: string }) => String(c.type).toUpperCase() === 'BUTTONS') as { buttons?: Array<{ type?: string; url?: string }> } | undefined;
      linkIds = await trackTemplatePayload(template as never, buttons?.buttons ?? [], { utm: input.utm, contentName: resolvedDefinition.name, ...tracking, storeId, phone: formattedPhone });
    } catch (error) {
      console.warn('[template-send] link tracking failed, sending untracked:', error);
    }
  }
  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) throw new SendValidationError([configurationIssue(resolved)]);
  const { config } = resolved;
  let response: Response;
  try { response = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${config.phoneNumberId}/messages`, config.accessToken), {
    method: 'POST', signal: AbortSignal.timeout(20000), headers: { Authorization: `Bearer ${config.accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: formattedPhone, type: 'template', template }),
  });
  } catch { throw new SendValidationError([{ ...issue('SEND_OUTCOME_UNKNOWN', 'The provider request timed out or lost its connection. Delivery is uncertain.'), customerFixable: false, action: 'Contact support with this reference before resending.', referenceId: crypto.randomUUID() }]); }
  const result = await response.json();
  if (!response.ok || result.error) throw new SendValidationError([providerIssue(result.error)]);
  if (!result.messages?.[0]?.id) throw new SendValidationError([providerIssue(undefined)]);
  await setLinksMessageId(linkIds, result.messages[0].id as string).catch(() => {});
  return { success: true, messageId: result.messages[0].id as string, phoneNumber: formattedPhone, template, definition: resolvedDefinition };
}
