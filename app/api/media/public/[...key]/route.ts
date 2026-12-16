export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { getSignedUrl, isStorageConfigured } from '@/lib/storage/r2';
import { verifyMediaKey } from '@/lib/storage/public-link';

/** Permanent signed link (used by campaigns/journeys): verifies the signature, redirects to a fresh R2 URL. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ key: string[] }> }) {
  const { key: parts } = await params;
  const key = parts.map(decodeURIComponent).join('/');
  if (!key.startsWith('stores/') || key.includes('..') || !verifyMediaKey(key, request.nextUrl.searchParams.get('sig'))) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }
  if (!isStorageConfigured()) return NextResponse.json({ error: 'Media storage is not configured' }, { status: 503 });
  return NextResponse.redirect(await getSignedUrl(key, 3600), { headers: { 'Cache-Control': 'public, max-age=1800' } });
}
