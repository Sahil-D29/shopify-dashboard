/**
 * Where a contact came from. `source` is only the first place that created the contact, so a
 * customer who arrived by webhook and is also in Shopify has both, in the order they were found.
 */
export interface ContactSourceInput {
  source: string;
  shopifyCustomerId?: string | null;
  customFields?: unknown;
  metadata?: unknown;
}

export interface ContactSourceLabel {
  kind: string;
  label: string;
}

/** Stored source codes and their names. */
export const LABELS: Record<string, string> = {
  SHOPIFY: 'Shopify',
  CSV_IMPORT: 'CSV Import',
  MANUAL: 'Manual',
  WHATSAPP_INBOUND: 'WhatsApp',
  FORM: 'Form',
  WEBHOOK: 'Webhook',
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

function webhookNames(contact: ContactSourceInput): string[] {
  const names = Object.values(record(record(contact.metadata).webhookSources))
    .map(source => record(source).name)
    .filter((name): name is string => typeof name === 'string' && Boolean(name));
  // Contacts from before integration names were recorded: those all came from Nitro and carry its ID.
  if (!names.length && contact.source === 'WEBHOOK' && record(contact.customFields).nitro_id) return ['Nitro'];
  return [...new Set(names)];
}

export function contactSources(contact: ContactSourceInput): ContactSourceLabel[] {
  const webhooks = webhookNames(contact).map(label => ({ kind: 'WEBHOOK', label }));
  const first = contact.source === 'WEBHOOK' && webhooks.length
    ? webhooks
    : [{ kind: contact.source, label: LABELS[contact.source] ?? contact.source }];
  return [
    ...first,
    ...(contact.source === 'WEBHOOK' ? [] : webhooks),
    ...(contact.shopifyCustomerId && contact.source !== 'SHOPIFY' ? [{ kind: 'SHOPIFY', label: LABELS.SHOPIFY }] : []),
  ];
}
