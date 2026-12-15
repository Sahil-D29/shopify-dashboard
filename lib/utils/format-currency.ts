/** Store currency is INR for every DorZa store; keep all money formatting in one place. */
export function formatINR(amount: number | string | null | undefined, opts: { decimals?: number } = {}): string {
  const value = typeof amount === 'string' ? Number.parseFloat(amount) : Number(amount ?? 0);
  const decimals = opts.decimals ?? 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Number.isFinite(value) ? Math.max(0, value) : 0);
}
