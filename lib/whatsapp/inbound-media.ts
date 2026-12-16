import { prisma } from '@/lib/prisma';
import { META_GRAPH_API_VERSION, resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { graphUrl } from './graph';
import { isStorageConfigured, toStoredRef } from '@/lib/storage/r2';
import { saveStoreMedia } from '@/lib/media/store-media';
import { baseMime } from './media-rules';

export interface InboundMediaRef {
  id: string;
  mime_type?: string;
  filename?: string;
}

/** Download a customer's media from Meta (media ids expire after ~30 days). */
export async function downloadWhatsAppMedia(storeId: string, mediaId: string): Promise<{ bytes: Buffer; mimeType: string }> {
  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) throw new Error('WhatsApp is not configured for this store');
  const { accessToken } = resolved.config;
  const metaRes = await fetch(graphUrl(`${META_GRAPH_API_VERSION}/${mediaId}`, accessToken), {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const meta = await metaRes.json();
  if (!metaRes.ok || !meta?.url) throw new Error(meta?.error?.message || 'Media not found at Meta');
  const fileRes = await fetch(meta.url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(60000),
  });
  if (!fileRes.ok) throw new Error(`Media download failed (HTTP ${fileRes.status})`);
  return { bytes: Buffer.from(await fileRes.arrayBuffer()), mimeType: baseMime(meta.mime_type || fileRes.headers.get('content-type') || '') };
}

/**
 * Copy a received image/video/voice note/document into our storage and point the Message at it,
 * so it stays viewable after Meta deletes it. Safe to call in the background.
 */
export async function storeInboundMedia(opts: {
  storeId: string;
  messageId: string;
  contactId: string;
  kind: 'image' | 'video' | 'audio' | 'document' | 'sticker';
  media: InboundMediaRef;
}): Promise<void> {
  if (!isStorageConfigured()) return; // viewed live from Meta via /api/media/wa/<messageId> instead
  const { bytes, mimeType } = await downloadWhatsAppMedia(opts.storeId, opts.media.id);
  const saved = await saveStoreMedia({
    storeId: opts.storeId,
    bytes,
    mimeType: mimeType || baseMime(opts.media.mime_type || '') || 'application/octet-stream',
    fileName: opts.media.filename,
    type: opts.kind === 'sticker' ? 'sticker' : opts.kind,
    source: 'inbound',
    contactId: opts.contactId,
  });
  await prisma.message.update({
    where: { id: opts.messageId },
    data: { mediaUrl: toStoredRef(saved.key), mediaType: saved.mimeType },
  });
}
