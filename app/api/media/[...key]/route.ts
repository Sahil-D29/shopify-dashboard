export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { getCurrentStoreId } from '@/lib/tenant/api-helpers';
import { getUserContext } from '@/lib/user-context';
import { prisma } from '@/lib/prisma';
import { getSignedUrl, keyBelongsToStore, deleteObject, isStorageConfigured } from '@/lib/storage/r2';

/** Show a stored file: check the signed-in user's store owns it, then redirect to a 1-hour signed URL. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join('/');
  if (!storeId || !keyBelongsToStore(key, storeId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isStorageConfigured()) return NextResponse.json({ error: 'Media storage is not configured' }, { status: 503 });
  const url = await getSignedUrl(key, 3600);
  return NextResponse.redirect(url, { headers: { 'Cache-Control': 'private, max-age=1800' } });
}

/** Delete a media-library file. */
export async function DELETE(request: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
  const userContext = await getUserContext(request);
  if (!userContext) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const storeId = await getCurrentStoreId(request);
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join('/');
  if (!storeId || !keyBelongsToStore(key, storeId)) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const asset = await prisma.mediaAsset.findFirst({ where: { key, storeId } });
  if (!asset) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  // Files already sent in chats keep working in the chat history only while the object exists,
  // so the library only deletes its own uploads.
  if (asset.source !== 'library') {
    return NextResponse.json({ error: 'Chat files can’t be deleted from here' }, { status: 409 });
  }
  await deleteObject(key).catch(err => console.error('[media] R2 delete failed:', err));
  await prisma.mediaAsset.delete({ where: { id: asset.id } });
  return NextResponse.json({ success: true });
}
