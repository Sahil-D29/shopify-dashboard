export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { isStorageConfigured, mediaViewPath } from '@/lib/storage/r2';
import { checkMedia, baseMime, type WhatsAppMediaKind } from '@/lib/whatsapp/media-rules';
import { saveStoreMedia } from '@/lib/media/store-media';
import { toWhatsAppVoiceNote } from '@/lib/media/voice';

/**
 * Upload a file for WhatsApp (chat attachment, voice note or media library).
 * multipart/form-data: file, purpose = chat | voice | library, contactId?
 * Returns the stored file's key and a viewing path.
 */
export async function POST(request: NextRequest) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Store ID required' }, { status: 400 });
  if (!isStorageConfigured()) {
    return NextResponse.json({ error: 'Media storage is not set up yet. Ask your admin to add the R2 settings.' }, { status: 503 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: 'Send the file as multipart form data' }, { status: 400 });
  }
  const file = form.get('file');
  if (!(file instanceof File)) return NextResponse.json({ error: 'No file received' }, { status: 400 });
  const purpose = String(form.get('purpose') || 'chat');
  const contactId = typeof form.get('contactId') === 'string' ? String(form.get('contactId')) : null;

  let bytes: Buffer = Buffer.from(await file.arrayBuffer());
  let mimeType = baseMime(file.type) || 'application/octet-stream';
  let fileName = file.name || undefined;
  let wanted: WhatsAppMediaKind | undefined;

  if (purpose === 'voice') {
    // Browser recordings (webm/opus, mp4/aac…) → OGG/Opus so WhatsApp shows a voice note.
    if (bytes.length > 16 * 1024 * 1024) return NextResponse.json({ error: 'Voice note is too long (16 MB max)' }, { status: 413 });
    if (mimeType !== 'audio/ogg') {
      try {
        bytes = await toWhatsAppVoiceNote(bytes);
      } catch (error) {
        console.error('[media/upload] voice conversion failed:', error);
        return NextResponse.json({ error: 'Could not process the recording. Try again.' }, { status: 422 });
      }
      mimeType = 'audio/ogg';
    }
    fileName = `voice-note-${Date.now()}.ogg`;
    wanted = 'audio';
  }

  const check = checkMedia(mimeType, bytes.length, wanted);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: 415 });

  try {
    const saved = await saveStoreMedia({
      storeId,
      bytes,
      mimeType,
      fileName,
      type: check.kind,
      source: purpose === 'library' ? 'library' : purpose === 'voice' ? 'voice_note' : 'chat_upload',
      contactId,
      uploadedBy: userContext.userId,
    });
    return NextResponse.json({ ...saved, url: mediaViewPath(saved.key) }, { status: 201 });
  } catch (error) {
    console.error('[media/upload] failed:', error);
    return NextResponse.json({ error: 'Upload failed. Please try again.' }, { status: 500 });
  }
}
