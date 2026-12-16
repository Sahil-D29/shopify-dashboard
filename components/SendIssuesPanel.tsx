'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, ChevronRight, Loader2, RefreshCw } from 'lucide-react';
import { useTenant } from '@/lib/tenant/tenant-context';
import { useSidebarItemEnabled } from '@/components/providers/AppConfigProvider';
import { issueHref, type IssueRecord } from '@/lib/whatsapp/issue-records';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';

type IssuesData = {
  records: IssueRecord[];
  blockers: IssueRecord[];
  total: number;
  configurationChecksLimited?: boolean;
  automation?: {
    enabled: boolean;
    stale: boolean;
    lastFinishedAt?: string;
    error?: string;
    schedules: { id: string; nodeId: string; resumeAt: string; status: string; error?: string; overdue: boolean }[];
    enrollments: { id: string; status: string; reason: string }[];
  };
};

/**
 * Sending issues as a compact status box; clicking it opens the full list in a dialog.
 * `failuresOnly` (campaign "Failed messages" tab) keeps the inline list.
 */
type SendIssuesPanelProps = { kind?: 'campaign' | 'journey'; resourceId?: string; failuresOnly?: boolean };

/**
 * The "Sending issues" box can be shown or hidden per store from Super Admin → Sidebar
 * visibility ("Dashboard - Sending issues"). The campaign "Failed messages" list
 * (failuresOnly) always shows, since it is that page's content rather than a status box.
 */
export default function SendIssuesPanel(props: SendIssuesPanelProps) {
  const enabled = useSidebarItemEnabled('sending_issues');
  if (!enabled && !props.failuresOnly) return null;
  return <SendIssuesPanelContent {...props} />;
}

function SendIssuesPanelContent({ kind, resourceId, failuresOnly = false }: SendIssuesPanelProps) {
  const { currentStore } = useTenant();
  const [page, setPage] = useState(1);
  const [revision, setRevision] = useState(0);
  const [open, setOpen] = useState(false);
  const [data, setData] = useState<IssuesData>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true); setError('');
    const params = new URLSearchParams({ page: String(page) });
    if (kind) params.set('kind', kind);
    if (resourceId) params.set('id', resourceId);
    fetch(`/api/sending-issues?${params}`, { signal: controller.signal, headers: currentStore?.id ? { 'x-store-id': currentStore.id } : {} })
      .then(async response => { const result = await response.json(); if (!response.ok) throw new Error(result.error); return result; })
      .then(setData).catch(err => { if (err.name !== 'AbortError') setError(err.message); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [kind, resourceId, currentStore?.id, page, revision]);

  const records = [...(failuresOnly ? [] : data?.blockers ?? []), ...(data?.records ?? [])];
  const blockers = failuresOnly ? 0 : data?.blockers?.length ?? 0;
  const pastFailures = data?.total ?? 0;
  const automation = data?.automation;
  const automationProblem = !failuresOnly && automation && (!automation.enabled || automation.stale || automation.error);
  const issueCount = blockers + pastFailures;
  const attention = blockers > 0 || Boolean(automationProblem);

  const details = (
    <div className="space-y-4">
      <div className="flex items-center justify-end">
        <button type="button" className="flex items-center gap-1 text-sm text-gray-600 hover:text-gray-900 disabled:opacity-50" disabled={loading} onClick={() => setRevision(n => n + 1)}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Recheck issues
        </button>
      </div>
      {loading && <p role="status" className="text-sm text-gray-600">Checking message configuration and delivery errors…</p>}
      {!failuresOnly && automation && <div className="rounded border p-3 text-sm space-y-2">
        <p className="font-medium">Automation: {!automation.enabled ? 'Disabled — contact support (SCHEDULER_DISABLED)' : automation.stale ? 'Scheduler needs attention (SCHEDULER_STALE)' : 'Running'}</p>
        {automation.lastFinishedAt && <p>Last completed check: {new Date(automation.lastFinishedAt).toLocaleString()}</p>}
        {automation.error && <p role="alert">Some automation checks failed. Reference: AUTOMATION_TICK_FAILED</p>}
        {automation.schedules.map(s => <p key={s.id}>Node {s.nodeId}: {s.status} — {new Date(s.resumeAt).toLocaleString()}{s.overdue ? ' — overdue' : ''}{s.status === 'processing' ? ' — do not resend while delivery is uncertain' : ''}{s.error ? ` — ${s.error}` : ''}</p>)}
        {kind === 'journey' && automation.enrollments.map(e => <p key={e.id}>Enrollment {e.id}: {e.status} — {e.reason.replaceAll('_', ' ')}</p>)}
      </div>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {!loading && !error && !records.length && <p className="text-sm text-gray-600">No sending issues found.</p>}
      {records.map(record => <article key={record.id} className="rounded-lg border p-4 space-y-2 text-sm">
        <div className="font-medium">{record.resourceName} · {record.historical ? 'Past failure' : 'Configuration needs attention'}</div>
        <div className="text-gray-500">{new Date(record.at).toLocaleString()}{record.recipient ? ` · Recipient: ${record.recipient}` : ''}{record.templateName ? ` · ${record.templateName}` : ''}{record.nodeId ? ` · Node: ${record.nodeId}` : ''}</div>
        {record.issues.map((item, i) => <div key={i} className="space-y-1"><p className="text-red-700">{item.message} <span className="text-gray-500">({item.code})</span></p>
          <p>{item.action}</p>{item.field && <p className="text-gray-600">Field: {item.field}</p>}
          {item.customerFixable && <Link className="inline-block underline font-medium" href={issueHref(record, item)}>Open settings to fix</Link>}
          {item.customerFixable && item.details && <details className="text-xs text-gray-600"><summary>Provider details</summary><p className="mt-1 break-words">{item.details}</p></details>}
          {item.referenceId && <p className="text-xs text-gray-500">Reference: {item.referenceId}</p>}
        </div>)}
      </article>)}
      {!!data?.total && <div className="flex gap-4 items-center text-sm"><button className="disabled:opacity-40" disabled={page === 1 || loading} onClick={() => setPage(p => p - 1)}>Previous</button><span>Page {page} · {data.total} recorded failures</span><button className="disabled:opacity-40" disabled={page * 20 >= data.total || loading} onClick={() => setPage(p => p + 1)}>Next</button></div>}
      {data?.configurationChecksLimited && <p className="text-xs text-gray-500">Configuration checks cover the 20 most recently updated campaigns and journeys. Open an individual campaign or journey to check its settings.</p>}
      {!failuresOnly && !!data?.total && <p className="text-xs text-gray-500">Fixing settings does not resend past messages. Duplicate a completed campaign for a new send.</p>}
    </div>
  );

  // The campaign "Failed messages" tab is itself a details view — keep it inline.
  if (failuresOnly) {
    return <section className="rounded-xl border border-amber-200 bg-white p-5 space-y-4" aria-label="Failed messages">
      <h2 className="text-lg font-semibold">Failed messages</h2>
      {details}
    </section>;
  }

  const title = loading && !data ? 'Checking sending issues…'
    : error ? 'Could not check sending issues'
    : issueCount === 0 && !automationProblem ? 'No sending issues'
    : [blockers ? `${blockers} need${blockers === 1 ? 's' : ''} attention` : null, pastFailures ? `${pastFailures} past failure${pastFailures === 1 ? '' : 's'}` : null, automationProblem ? 'automation needs attention' : null].filter(Boolean).join(' · ');
  const tone = error || attention ? 'border-red-200 bg-red-50 text-red-800'
    : issueCount ? 'border-amber-200 bg-amber-50 text-amber-900'
    : 'border-green-200 bg-green-50 text-green-800';
  const Icon = loading && !data ? Loader2 : issueCount || error || automationProblem ? AlertTriangle : CheckCircle2;

  return <>
    <button
      type="button"
      onClick={() => setOpen(true)}
      className={`flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left transition-colors hover:brightness-[0.98] ${tone}`}
      aria-label={`Sending issues: ${title}. Open details`}
    >
      <Icon className={`h-5 w-5 shrink-0 ${loading && !data ? 'animate-spin' : ''}`} />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">Sending issues</span>
        <span className="block truncate text-xs opacity-80">{title}{automation && !automationProblem ? ' · Automation running' : ''}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1 text-xs font-medium">View details <ChevronRight className="h-4 w-4" /></span>
    </button>

    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[85vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Sending issues</DialogTitle>
          <DialogDescription>{title}</DialogDescription>
        </DialogHeader>
        {details}
      </DialogContent>
    </Dialog>
  </>;
}
