/**
 * WhatsApp Cloud API media rules (types + size limits). Used to validate uploads before
 * they reach Meta, so agents see a clear error instead of a failed message.
 */
export type WhatsAppMediaKind = 'image' | 'video' | 'audio' | 'document';

const MB = 1024 * 1024;

export const MEDIA_RULES: Record<WhatsAppMediaKind, { maxBytes: number; mimeTypes: string[]; label: string }> = {
  image: { maxBytes: 5 * MB, mimeTypes: ['image/jpeg', 'image/png'], label: 'JPG or PNG up to 5 MB' },
  video: { maxBytes: 16 * MB, mimeTypes: ['video/mp4', 'video/3gpp'], label: 'MP4 or 3GP up to 16 MB' },
  audio: {
    maxBytes: 16 * MB,
    mimeTypes: ['audio/aac', 'audio/mp4', 'audio/mpeg', 'audio/amr', 'audio/ogg'],
    label: 'AAC, MP3, M4A, AMR or OGG up to 16 MB',
  },
  document: {
    maxBytes: 100 * MB,
    mimeTypes: [
      'application/pdf',
      'text/plain',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/csv',
    ],
    label: 'PDF, Word, Excel, PowerPoint, TXT or CSV up to 100 MB',
  },
};

// Names some browsers/OSes use for types WhatsApp accepts under another name.
const MIME_ALIASES: Record<string, string> = {
  'audio/x-m4a': 'audio/mp4',
  'audio/m4a': 'audio/mp4',
  'audio/mp3': 'audio/mpeg',
  'audio/x-aac': 'audio/aac',
  'audio/opus': 'audio/ogg',
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'video/x-m4v': 'video/mp4',
  'application/x-pdf': 'application/pdf',
};

/** Base MIME type without parameters ("audio/ogg; codecs=opus" → "audio/ogg"), aliases resolved. */
export const baseMime = (mime: string) => {
  const m = (mime || '').split(';')[0].trim().toLowerCase();
  return MIME_ALIASES[m] ?? m;
};

/** Which WhatsApp media kind a MIME type is sent as (null = not sendable). */
export function mediaKindFor(mime: string): WhatsAppMediaKind | null {
  const m = baseMime(mime);
  for (const kind of ['image', 'video', 'audio', 'document'] as WhatsAppMediaKind[]) {
    if (MEDIA_RULES[kind].mimeTypes.includes(m)) return kind;
  }
  return null;
}

export type MediaCheck = { ok: true; kind: WhatsAppMediaKind } | { ok: false; error: string };

export function checkMedia(mime: string, size: number, wanted?: WhatsAppMediaKind): MediaCheck {
  const kind = wanted && MEDIA_RULES[wanted].mimeTypes.includes(baseMime(mime)) ? wanted : mediaKindFor(mime);
  if (!kind) return { ok: false, error: `WhatsApp can't send this file type (${baseMime(mime) || 'unknown'}).` };
  const rule = MEDIA_RULES[kind];
  if (size > rule.maxBytes) {
    return { ok: false, error: `This ${kind} is ${(size / MB).toFixed(1)} MB. WhatsApp accepts ${rule.label}.` };
  }
  if (size <= 0) return { ok: false, error: 'The file is empty.' };
  return { ok: true, kind };
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'video/mp4': 'mp4', 'video/3gpp': '3gp', 'audio/aac': 'aac',
  'audio/mp4': 'm4a', 'audio/mpeg': 'mp3', 'audio/amr': 'amr', 'audio/ogg': 'ogg', 'application/pdf': 'pdf',
  'text/plain': 'txt', 'text/csv': 'csv', 'image/webp': 'webp',
};
export const extensionFor = (mime: string, fileName?: string) =>
  EXT[baseMime(mime)] ?? fileName?.split('.').pop()?.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8) ?? 'bin';
