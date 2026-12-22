/** UTM tags for links in WhatsApp messages. Shared by the editor (preview) and the sender. */
export interface UtmSettings {
  source?: string;
  medium?: string;
  campaign?: string;
  content?: string;
  term?: string;
}

export const UTM_FIELDS = ['source', 'medium', 'campaign', 'content', 'term'] as const;

export function slug(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'whatsapp';
}

/** What is used when nothing was changed: Dorza / whatsapp / the campaign or journey name. */
export function defaultUtm(name: string, content?: string | null): UtmSettings {
  return { source: 'dorza', medium: 'whatsapp', campaign: slug(name), ...(content ? { content: slug(content) } : {}) };
}

/** The user's own values win; an empty field falls back to the default. */
export function resolveUtm(custom: UtmSettings | null | undefined, defaults: UtmSettings): UtmSettings {
  const result: UtmSettings = {};
  for (const field of UTM_FIELDS) {
    const own = custom?.[field];
    const value = (typeof own === 'string' ? own.trim().slice(0, 100) : '') || defaults[field];
    if (value) result[field] = value;
  }
  return result;
}

/** Add the tags to a link. Tags already written in the link are kept. */
export function tagUrl(link: string, utm: UtmSettings): string {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link;
  }
  for (const field of UTM_FIELDS) {
    const value = utm[field];
    if (value && !url.searchParams.has(`utm_${field}`)) url.searchParams.set(`utm_${field}`, value);
  }
  return url.toString();
}

const SITE_ONLY = /^https:\/\/[^/{}]+\/\{\{1\}\}$/;

/** A template button that can carry UTM tags: only the website is fixed at approval. */
export function isTaggableButton(url?: string): boolean {
  return url === '{{1}}' || SITE_ONLY.test(url ?? '');
}

/** Turn a full link into a button Meta can approve once and we can still tag per message. */
export function taggableButton(link: string): { url: string; urlExample: string } {
  try {
    const url = new URL(link.trim());
    if (url.protocol === 'https:') return { url: `${url.origin}/{{1}}`, urlExample: link.trim() };
  } catch {
    // Still being typed.
  }
  return { url: '{{1}}', urlExample: link };
}
