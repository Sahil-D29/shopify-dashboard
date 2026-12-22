import test from 'node:test';
import assert from 'node:assert/strict';
import { ShopifyClient } from '../client';

test('fetchAll follows the next link through every page, without repeating filters', async () => {
  const originalFetch = globalThis.fetch;
  const urls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = new URL(String(input));
    urls.push(url.search);
    const page = Number((url.searchParams.get('page_info') ?? 'p1').slice(1));
    const link = (n: number, rel: string) => `<https://s.myshopify.com/x.json?limit=250&page_info=p${n}>; rel="${rel}"`;
    const header = [page > 1 && link(page - 1, 'previous'), page < 4 && link(page + 1, 'next')].filter(Boolean).join(', ');
    return new Response(JSON.stringify({ orders: [{ id: page }] }), { headers: { link: header } });
  }) as any;
  try {
    const client = new ShopifyClient({ shop: 's.myshopify.com', accessToken: 'fake' } as any);
    const orders = await client.fetchAll<{ id: number }>('orders', { limit: 250, status: 'any' });
    assert.deepEqual(orders.map(order => order.id), [1, 2, 3, 4]);
    assert.match(urls[0], /status=any/);
    assert.ok(urls.slice(1).every(search => !search.includes('status')));
  } finally { globalThis.fetch = originalFetch; }
});
