import { META_GRAPH_API_VERSION, resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl } from './graph';
import { configurationIssue, issue, SendValidationError } from './issues';
import type { MetaTemplateDefinition, TemplateInput } from './template-payload';

const MEDIA_FORMATS = ['IMAGE', 'VIDEO', 'DOCUMENT'];
const MAX_BYTES = 100 * 1024 * 1024;

const mediaError = (message: string, action: string) =>
  new SendValidationError([{ ...issue('MISSING_MEDIA', message, 'mediaUrl'), action }]);

/**
 * Upload a header file for template review (Meta Resumable Upload API).
 * Returns the handle Meta needs in `example.header_handle`.
 */
export async function uploadTemplateSample(accessToken: string, file: { bytes: Buffer; mimeType: string; fileName: string }): Promise<string> {
  const appId = process.env.META_APP_ID;
  if (!appId) throw new Error('Meta app is not configured');
  const session = await fetch(
    graphUrl(`${META_GRAPH_API_VERSION}/${appId}/uploads`, accessToken, {
      file_name: file.fileName, file_length: String(file.bytes.length), file_type: file.mimeType,
    }),
    { method: 'POST', headers: { Authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(20000) },
  );
  const started = await session.json().catch(() => ({}));
  if (!session.ok || !started.id) throw new Error(started.error?.message ?? 'Meta did not accept the upload');
  const upload = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${started.id}`, accessToken), {
    method: 'POST',
    headers: { Authorization: `OAuth ${accessToken}`, file_offset: '0', 'Content-Type': 'application/octet-stream' },
    body: new Uint8Array(file.bytes),
    signal: AbortSignal.timeout(60000),
  });
  const done = await upload.json().catch(() => ({}));
  if (!upload.ok || !done.h) throw new Error(done.error?.message ?? 'Meta did not store the file');
  return done.h as string;
}

export function mediaHeader(definition: MetaTemplateDefinition) {
  return definition.components?.find(c => c.type.toUpperCase() === 'HEADER' && MEDIA_FORMATS.includes((c.format ?? '').toUpperCase()));
}

/** Uploaded once per store and template, then reused (Meta keeps message media for 30 days). */
const approvedMedia = new Map<string, { at: number; id: Promise<string> }>();
const REUSE_MS = 24 * 60 * 60 * 1000;

async function uploadApproved(storeId: string, definition: MetaTemplateDefinition, sampleUrl: string): Promise<string> {
  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) throw new SendValidationError([configurationIssue(resolved)]);
  const failed = () => mediaError(`Could not load the approved header file of ${definition.name}.`, 'Try again, or add an HTTPS link to the file in the message step.');
  const file = await fetch(sampleUrl, { signal: AbortSignal.timeout(20000) }).catch(() => null);
  if (!file?.ok) throw failed();
  const bytes = await file.arrayBuffer();
  if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw failed();
  const mimeType = (file.headers.get('content-type') ?? 'image/jpeg').split(';')[0];
  return uploadMessageMedia(resolved.config, { bytes, mimeType }).catch(() => { throw failed(); });
}

/** Upload a file for sending. Meta returns a media id, valid for 30 days. */
export async function uploadMessageMedia(config: { phoneNumberId: string; accessToken: string }, file: { bytes: ArrayBuffer; mimeType: string }): Promise<string> {
  const form = new FormData();
  form.set('messaging_product', 'whatsapp');
  form.set('type', file.mimeType);
  form.set('file', new Blob([file.bytes], { type: file.mimeType }), `header.${file.mimeType.split('/')[1] ?? 'jpg'}`);
  const response = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${config.phoneNumberId}/media`, config.accessToken), {
    method: 'POST', headers: { Authorization: `Bearer ${config.accessToken}` }, body: form, signal: AbortSignal.timeout(60000),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.id) throw new Error(result.error?.message ?? 'Meta did not store the file');
  return result.id as string;
}

/**
 * A template approved with an image, video or document needs that file on every send.
 * When none was chosen, use the one Meta approved.
 */
export async function withApprovedMedia(storeId: string, input: TemplateInput, definition: MetaTemplateDefinition): Promise<TemplateInput> {
  const header = mediaHeader(definition);
  const sampleUrl = header?.example?.header_handle?.[0];
  if (!header || !sampleUrl || input.mediaId || input.mediaUrl || input.useDynamicMedia) return input;
  if (input.components?.some(c => c.type?.toUpperCase() === 'HEADER' && c.parameters?.length)) return input;
  if (!/^https:\/\//i.test(sampleUrl)) return input;

  const key = `${storeId}:${definition.id}`;
  let cached = approvedMedia.get(key);
  if (!cached || Date.now() - cached.at > REUSE_MS) {
    cached = { at: Date.now(), id: uploadApproved(storeId, definition, sampleUrl) };
    approvedMedia.set(key, cached);
    cached.id.catch(() => approvedMedia.delete(key));
  }
  const id = await cached.id;
  const type = header.format!.toLowerCase();
  return { ...input, components: [...(input.components ?? []), { type: 'HEADER', parameters: [{ type, [type]: { id } }] }] };
}
