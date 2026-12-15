import type { MetaTemplateDefinition } from './template-payload';

export interface RenderedTemplate {
  text: string;
  buttons: string[];
}

type PayloadComponent = { type?: string; parameters?: Array<{ type?: string; text?: string; parameter_name?: string }> };

const record = (value: unknown): Record<string, any> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, any>) : {};

/** Components of a sent template payload, from either `{ components }` or a bare array. */
export function payloadComponents(templateData: unknown): PayloadComponent[] {
  if (Array.isArray(templateData)) return templateData as PayloadComponent[];
  const components = record(templateData).components;
  return Array.isArray(components) ? components : [];
}

function fill(text: string, parameters: PayloadComponent['parameters'] = []) {
  let position = 0;
  return text.replace(/\{\{([^{}]+)\}\}/g, (match, rawKey: string) => {
    const key = rawKey.trim();
    const named = parameters.find(p => p.parameter_name === key);
    const value = named?.text ?? (/^\d+$/.test(key) ? parameters[Number(key) - 1]?.text : undefined) ?? parameters[position]?.text;
    position += 1;
    return typeof value === 'string' && value.length ? value : match;
  });
}

/**
 * The text a customer saw: header + body (+ footer) of the template definition with the
 * sent parameters filled in. Unfilled variables stay as {{n}} so nothing is invented.
 */
export function renderTemplateText(definition: MetaTemplateDefinition, templateData?: unknown): RenderedTemplate {
  const sent = payloadComponents(templateData);
  const paramsFor = (type: string) => sent.find(c => String(c.type ?? '').toLowerCase() === type)?.parameters ?? [];
  const parts: string[] = [];
  const buttons: string[] = [];
  for (const component of definition.components ?? []) {
    const type = component.type.toUpperCase();
    if (type === 'HEADER' && component.format === 'TEXT' && component.text) parts.push(`*${fill(component.text, paramsFor('header'))}*`);
    else if (type === 'BODY' && component.text) parts.push(fill(component.text, paramsFor('body')));
    else if (type === 'FOOTER' && component.text) parts.push(`_${component.text}_`);
    else if (type === 'BUTTONS') for (const button of component.buttons ?? []) if (button.text) buttons.push(button.text);
  }
  return { text: parts.join('\n\n').trim(), buttons };
}

/** Pick the definition for a stored message (by name, preferring the sent language). */
export function findDefinition(definitions: MetaTemplateDefinition[], name: string, templateData?: unknown) {
  const language = record(record(templateData).language).code ?? record(templateData).language;
  const byName = definitions.filter(d => d.name === name);
  return byName.find(d => d.language === language) ?? byName[0];
}
