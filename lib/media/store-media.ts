import { randomUUID } from 'crypto';
import { prisma } from '@/lib/prisma';
import { putObject } from '@/lib/storage/r2';
import { extensionFor, type WhatsAppMediaKind } from '@/lib/whatsapp/media-rules';

export interface SavedMedia {
  id: string;
  key: string;
  fileName: string;
  mimeType: string;
  type: WhatsAppMediaKind | 'sticker';
  size: number;
}

/** Upload bytes to R2 under the store's folder and record them in the media library. */
export async function saveStoreMedia(opts: {
  storeId: string;
  bytes: Buffer;
  mimeType: string;
  fileName?: string;
  type: WhatsAppMediaKind | 'sticker';
  source: 'library' | 'chat_upload' | 'inbound' | 'voice_note';
  contactId?: string | null;
  uploadedBy?: string | null;
}): Promise<SavedMedia> {
  const month = new Date().toISOString().slice(0, 7);
  const ext = extensionFor(opts.mimeType, opts.fileName);
  const key = `stores/${opts.storeId}/${opts.source === 'library' ? 'library' : 'chat'}/${month}/${randomUUID()}.${ext}`;
  const fileName = (opts.fileName || `${opts.type}-${Date.now()}.${ext}`).slice(0, 200);
  await putObject(key, opts.bytes, opts.mimeType, fileName);
  const asset = await prisma.mediaAsset.create({
    data: {
      storeId: opts.storeId,
      key,
      fileName,
      mimeType: opts.mimeType,
      type: opts.type,
      size: opts.bytes.length,
      source: opts.source,
      contactId: opts.contactId ?? null,
      uploadedBy: opts.uploadedBy ?? null,
    },
  });
  return { id: asset.id, key, fileName, mimeType: opts.mimeType, type: opts.type, size: opts.bytes.length };
}
