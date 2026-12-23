'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTenant } from '@/lib/tenant/tenant-context';
import { audienceProblem, parseAudience, type CampaignAudience } from '@/lib/campaigns/audience-definition';

/** Who the campaign would message right now, counted by the server. */
export interface AudienceCheck {
  matched: number;
  excluded: number;
  alreadySent: number;
  optedOut: number;
  noPhone: number;
  duplicates: number;
  overLimit: number;
  willSend: number;
}

export interface AudienceCount {
  result: AudienceCheck | null;
  error: string | null;
  /** What the user still has to choose; nothing is counted until then. */
  problem: string | null;
  counting: boolean;
  retry: () => void;
}

/** Counts shortly after the audience changes. An old count is never shown for a new audience. */
export function useAudienceCheck(audience: CampaignAudience, active: boolean): AudienceCount {
  const { currentStore } = useTenant();
  const storeId = currentStore?.id;
  const problem = audienceProblem(audience);
  const [attempt, setAttempt] = useState(0);
  const key = useMemo(() => (problem ? null : `${storeId ?? ''}|${attempt}|${JSON.stringify(parseAudience(audience))}`), [audience, problem, storeId, attempt]);
  const [answer, setAnswer] = useState<{ key: string; result?: AudienceCheck; error?: string } | null>(null);
  const current = answer && answer.key === key ? answer : null;
  const answered = Boolean(current);

  useEffect(() => {
    if (!active || !key || answered) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch('/api/campaigns/audience-check', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(storeId ? { 'x-store-id': storeId } : {}) },
          body: JSON.stringify({ audience: JSON.parse(key.slice(key.indexOf('{'))) }),
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.issues?.[0] ? `${data.issues[0].message} ${data.issues[0].action ?? ''}`.trim() : data.error || 'The audience could not be counted.');
        setAnswer({ key, result: data });
      } catch (error) {
        if (!controller.signal.aborted) setAnswer({ key, error: error instanceof Error ? error.message : 'The audience could not be counted.' });
      }
    }, 700);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [active, key, answered, storeId]);

  return { result: current?.result ?? null, error: current?.error ?? null, problem, counting: Boolean(active && key && !current), retry: () => setAttempt(value => value + 1) };
}
