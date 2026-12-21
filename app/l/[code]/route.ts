export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

import { NextRequest, NextResponse } from 'next/server';
import { recordLinkClick } from '@/lib/links/tracking';

/** Tracked WhatsApp link: count the click, then send the customer on (with UTM tags + dza_ref). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Za-z0-9_-]{4,32}$/.test(code)) return new NextResponse('Link not found', { status: 404 });
  let destination: string | null = null;
  try {
    destination = await recordLinkClick(code);
  } catch (error) {
    console.error('[links] click failed:', error);
  }
  if (!destination) return new NextResponse('This link is no longer available.', { status: 404 });
  try {
    const url = new URL(destination);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('bad protocol');
    return NextResponse.redirect(url, 302);
  } catch {
    return new NextResponse('This link is no longer available.', { status: 404 });
  }
}
