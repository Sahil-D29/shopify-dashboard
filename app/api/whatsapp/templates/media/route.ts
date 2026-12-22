export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { resolveWhatsAppConfig } from '@/lib/config/whatsapp-config-resolver';
import { baseMime, checkMedia, extensionFor } from '@/lib/whatsapp/media-rules';
import { uploadMessageMedia, uploadTemplateSample } from '@/lib/whatsapp/template-media';

/**
 * Upload a template header file to Meta. Returns the handle to submit with a template, or,
 * with purpose=send, the media id to send with an approved one.
 */
export async function POST(request: NextRequest) {
  const storeId = await getCurrentStoreId(request);
  if (!storeId) return NextResponse.json({ error: 'Select a store first' }, { status: 401 });
  const form = await request.formData().catch(() => null);
  const file = form?.get('file');
  const kind = String(form?.get('type') ?? 'IMAGE').toLowerCase();
  if (!(file instanceof File)) return NextResponse.json({ error: 'No file received' }, { status: 400 });

  const mimeType = baseMime(file.type);
  const check = checkMedia(mimeType, file.size);
  if (!check.ok) return NextResponse.json({ error: check.error }, { status: 415 });
  if (check.kind !== kind) return NextResponse.json({ error: `Choose ${kind === 'image' ? 'an image' : `a ${kind}`} file.` }, { status: 415 });
  // Meta's review upload takes fewer types than WhatsApp messages do.
  if (!['image/jpeg', 'image/png', 'video/mp4', 'application/pdf'].includes(mimeType)) {
    return NextResponse.json({ error: 'Template headers accept JPG, PNG, MP4 or PDF files.' }, { status: 415 });
  }

  const resolved = await resolveWhatsAppConfig(storeId);
  if (!resolved.valid) return NextResponse.json({ error: 'Connect WhatsApp in Settings first.' }, { status: 400 });
  try {
    if (form?.get('purpose') === 'send') {
      return NextResponse.json({ mediaId: await uploadMessageMedia(resolved.config, { bytes: await file.arrayBuffer(), mimeType }) });
    }
    const handle = await uploadTemplateSample(resolved.config.accessToken, {
      bytes: Buffer.from(await file.arrayBuffer()), mimeType, fileName: `header.${extensionFor(mimeType)}`,
    });
    return NextResponse.json({ handle, fileName: file.name });
  } catch (error) {
    console.error('[templates/media] upload failed:', error instanceof Error ? error.message : error);
    return NextResponse.json({ error: `Meta could not take the file: ${error instanceof Error ? error.message : 'unknown error'}` }, { status: 502 });
  }
}
