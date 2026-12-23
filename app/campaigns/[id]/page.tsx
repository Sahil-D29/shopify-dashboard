'use client';

import SendIssuesPanel from '@/components/SendIssuesPanel';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { useToast } from '@/lib/hooks/useToast';
import type { Campaign } from '@/lib/types/campaign';
import type { WhatsAppTemplate } from '@/lib/types/whatsapp-config';
import { AudienceSentence } from '@/components/campaigns/audience/AudienceSentence';
import { SegmentFieldsProvider } from '@/components/segments/segment-fields-context';
import { SegmentOptionsProvider } from '@/components/segments/segment-options-context';
import { audienceOf } from '@/lib/campaigns/audience-definition';
import { CampaignMessagePreview } from '@/components/campaigns/CampaignMessagePreview';
import {
  ArrowLeft,
  Eye,
  MousePointer,
  ShoppingCart,
  Users,
  Download,
  RefreshCw,
  AlertCircle,
  PlayCircle,
  PauseCircle,
  CheckCircle2,
  XCircle,
  Clock,
  FlaskConical,
  Target,
  Zap,
  ArrowDown,
} from 'lucide-react';

interface MessageStats {
  toSend: number;
  sent: number;
  delivered: number;
  read: number;
  failed: number;
  clicked: number;
  orders: number;
  revenue: number;
  sentRate: number;
  deliveryRate: number;
  readRate: number;
  clickRate: number;
  failureRate: number;
}

const rupees = (value: number): string => `₹${value.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

export default function CampaignDetailPage() {
  const params = useParams();
  const router = useRouter();
  const campaignId = params?.id as string;
  const toast = useToast();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [preparingRest, setPreparingRest] = useState(false);
  const [messageStats, setMessageStats] = useState<MessageStats | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number>(Date.now());
  const [showFailedModal, setShowFailedModal] = useState(false);
  const [template, setTemplate] = useState<WhatsAppTemplate | null>(null);
  const [segmentNames, setSegmentNames] = useState<Record<string, string>>({});

  const isMountedRef = useRef(true);
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadMessageStats = useCallback(
    async (options?: { silent?: boolean }) => {
      if (!campaignId) return;
      const silent = options?.silent ?? false;
      try {
        const response = await fetch(`/api/campaigns/${campaignId}/message-stats`);
        if (!response.ok) {
          if (!silent) {
            toast.error('Failed to load message stats');
          }
          return;
        }
        const data = (await response.json()) as MessageStats;
        if (!isMountedRef.current) return;
        setMessageStats(data);
        setLastUpdated(Date.now());
      } catch (error) {
        console.error('Failed to load message stats:', error);
        if (!silent && isMountedRef.current) {
          toast.error('Failed to load message stats');
        }
      }
    },
    [campaignId, toast],
  );

  const loadCampaign = useCallback(async () => {
    if (!campaignId) {
      setError('Campaign ID is missing');
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}`);

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(
          typeof errorData?.error === 'string' ? errorData.error : 'Failed to load campaign',
        );
      }

      const data = (await response.json()) as { campaign?: Campaign };
      if (!isMountedRef.current) return;
      setCampaign(data.campaign ?? null);
    } catch (error) {
      console.error('[Page] Failed to load campaign:', error);
      if (isMountedRef.current) {
        setError(getErrorMessage(error, 'Failed to load campaign'));
      }
    } finally {
      if (isMountedRef.current) {
        setLoading(false);
      }
    }
  }, [campaignId]);

  // Load segment names for display
  const loadSegmentNames = useCallback(async () => {
    try {
      const response = await fetch('/api/segments', { cache: 'no-store' });
      if (response.ok) {
        const data = await response.json();
        const map: Record<string, string> = {};
        (data.segments ?? []).forEach((s: { id: string; name: string }) => { map[s.id] = s.name; });
        if (isMountedRef.current) setSegmentNames(map);
      }
    } catch { /* silent */ }
  }, []);

  useEffect(() => {
    if (!campaignId) return;
    void loadCampaign();
    void loadMessageStats();
    void loadSegmentNames();
  }, [campaignId, loadCampaign, loadMessageStats, loadSegmentNames]);

  // Poll message stats every 10 seconds when campaign is running
  const campaignStatus = campaign?.status;

  useEffect(() => {
    if (!campaignId || campaignStatus !== 'RUNNING') return;

    const interval = setInterval(() => {
      void loadMessageStats({ silent: true });
      // Quietly pick up the final status, without the full-page loader.
      fetch(`/api/campaigns/${campaignId}`)
        .then(response => (response.ok ? response.json() : null))
        .then(data => { if (data?.campaign && isMountedRef.current) setCampaign(data.campaign); })
        .catch(() => {});
    }, 5000);

    return () => {
      clearInterval(interval);
    };
  }, [campaignId, campaignStatus, loadMessageStats]);

  if (loading) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center">
          <RefreshCw className="w-12 h-12 animate-spin text-blue-600 mx-auto mb-4" />
          <p className="text-gray-600">Loading campaign details...</p>
        </div>
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="flex items-center justify-center h-96">
        <div className="text-center max-w-md">
          <AlertCircle className="w-12 h-12 text-red-500 mx-auto mb-4" />
          <h3 className="text-xl font-semibold text-gray-900 mb-2">
            {error || 'Campaign not found'}
          </h3>
          <p className="text-gray-600 mb-6">
            {error || 'The campaign you are looking for does not exist.'}
          </p>
          <div className="flex gap-3 justify-center">
            <Button
              onClick={(e) => {
                e.preventDefault();
                router.push('/campaigns');
              }}
              variant="outline"
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back to Campaigns
            </Button>
            <Button onClick={loadCampaign}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Retry
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Before the live numbers arrive, use the totals stored on the campaign.
  const stats: MessageStats = messageStats ?? {
    toSend: campaign.estimatedReach, sent: campaign.metrics.sent, delivered: campaign.metrics.delivered,
    read: campaign.metrics.opened, failed: campaign.metrics.failed, clicked: campaign.metrics.clicked,
    orders: campaign.metrics.converted, revenue: campaign.metrics.revenue,
    sentRate: 0, deliveryRate: 0, readRate: 0, clickRate: 0, failureRate: 0,
  };
  const urlButtons = (template?.buttons ?? []).filter(button => button.url);
  // Meta doesn't report taps on link buttons; orders are found through the tags in the link.
  const clicksUntracked = stats.clicked === 0 && urlButtons.length > 0;
  const ordersUntracked = stats.orders === 0 && urlButtons.length > 0 && urlButtons.every(button => !button.url!.includes('{{'));
  const tiles = [
    { label: 'Audience', value: stats.toSend.toLocaleString(), note: `${stats.sent.toLocaleString()} accepted by WhatsApp`, icon: Users, tone: 'text-gray-500' },
    { label: 'Delivered', value: stats.delivered.toLocaleString(), note: `${stats.deliveryRate}% of accepted`, icon: CheckCircle2, tone: 'text-green-600' },
    { label: 'Read', value: stats.read.toLocaleString(), note: `${stats.readRate}% of delivered`, icon: Eye, tone: 'text-blue-600' },
    { label: 'Clicked', value: clicksUntracked ? '–' : stats.clicked.toLocaleString(), note: clicksUntracked ? 'Not reported by WhatsApp' : `${stats.clickRate}% of delivered`, icon: MousePointer, tone: 'text-purple-600' },
    { label: 'Orders', value: ordersUntracked ? '–' : stats.orders.toLocaleString(), note: ordersUntracked ? 'Not tracked: fixed link' : `${rupees(stats.revenue)} revenue`, icon: ShoppingCart, tone: 'text-orange-600' },
    { label: 'Failed', value: stats.failed.toLocaleString(), note: `${stats.failureRate}% of audience`, icon: XCircle, tone: stats.failed ? 'text-red-600' : 'text-gray-500' },
  ];

  const escapeCSV = (value: string | number): string => {
    const str = String(value);
    // If value contains comma, quote, or newline, wrap in quotes and escape quotes
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const generateCSV = (): string => {
    const rows = [
      ['Metric', 'Value'],
      ['Campaign Name', campaign.name],
      ['Description', campaign.description || 'N/A'],
      ['Status', campaign.status],
      ['Type', campaign.type.replace('_', ' ')],
      ['Channel', campaign.channel],
      ['Campaign ID', campaign.id],
      [''],
      ['Start Date', campaign.startedAt ? new Date(campaign.startedAt).toLocaleString() : 'N/A'],
      ['Created Date', new Date(campaign.createdAt).toLocaleString()],
      ['Updated Date', new Date(campaign.updatedAt).toLocaleString()],
      ['Completed Date', campaign.completedAt ? new Date(campaign.completedAt).toLocaleString() : 'N/A'],
      [''],
      ['Audience', stats.toSend],
      ['Accepted by WhatsApp', stats.sent],
      ['Delivered', stats.delivered],
      ['Delivery Rate', `${stats.deliveryRate}%`],
      ['Read', stats.read],
      ['Read Rate', `${stats.readRate}%`],
      ['Clicked', clicksUntracked ? 'Not tracked' : stats.clicked],
      ['Orders', stats.orders],
      ['Revenue', stats.revenue],
      ['Failed', stats.failed],
      ['Failure Rate', `${stats.failureRate}%`],
      [''],
      ['Segments Targeted', campaign.segmentIds.length],
      ['Schedule Type', campaign.scheduleType],
      ['Sending Speed', campaign.sendingSpeed],
      ['Timezone', campaign.timezone || 'N/A'],
      [''],
      ['Message Content', campaign.messageContent.body],
      ['Tags', campaign.tags.join(', ') || 'N/A'],
    ];

    return rows.map(row =>
      row.map(cell => escapeCSV(cell ?? '')).join(',')
    ).join('\n');
  };

  const exportToCSV = () => {
    if (!campaign) return;

    setExporting(true);

    // Small delay to show "Generating..." text
    setTimeout(() => {
      try {
        const csvContent = generateCSV();
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);

        // Generate filename: campaign-name-report-YYYY-MM-DD.csv
        const campaignName = campaign.name
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, ''); // Remove leading/trailing dashes
        const date = new Date().toISOString().split('T')[0]; // YYYY-MM-DD
        const filename = `${campaignName}-report-${date}.csv`;

        // Create download link
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.style.display = 'none';

        // Trigger download
        document.body.appendChild(link);
        link.click();

        // Cleanup
        document.body.removeChild(link);
        URL.revokeObjectURL(url);

        setExporting(false);
      } catch (error) {
        console.error('Error exporting CSV:', error);
        setExporting(false);
        alert('Failed to export report. Please try again.');
      }
    }, 100); // Small delay to show "Generating..." text
  };

  const limit = campaign.audience?.limit;
  // With fewer people than the limit, everyone was already tried.
  const canSendRest = Boolean(limit) && ['COMPLETED', 'FAILED'].includes(campaign.status) && campaign.estimatedReach >= limit!;
  const sendRest = async () => {
    setPreparingRest(true);
    try {
      const response = await fetch(`/api/campaigns/${campaign.id}/duplicate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rest: true }) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error);
      toast.success('Draft ready. Nothing is sent until you launch it.');
      router.push(`/campaigns/${data.campaign.id}/edit`);
    } catch (error) {
      toast.error(getErrorMessage(error, '') || 'The draft could not be created.');
      setPreparingRest(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-white rounded-xl p-6 shadow-sm border border-gray-200">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-4">
            <Button
              onClick={(e) => {
                e.preventDefault();
                router.push('/campaigns');
              }}
              variant="outline"
              size="sm"
            >
              <ArrowLeft className="w-4 h-4 mr-2" />
              Back
            </Button>
            <div>
              <h1 className="text-3xl font-bold text-gray-900">{campaign.name}</h1>
              <p className="text-gray-600 mt-1">{campaign.description}</p>
              <div className="flex items-center gap-3 mt-2">
                <span className={`px-3 py-1 rounded-full text-xs font-semibold ${
                  campaign.status === 'RUNNING' ? 'bg-green-100 text-green-800' :
                  campaign.status === 'COMPLETED' ? 'bg-gray-100 text-gray-800' :
                  campaign.status === 'SCHEDULED' ? 'bg-blue-100 text-blue-800' : (campaign.status as string) === 'FAILED' ? 'bg-red-100 text-red-800' :
                  'bg-yellow-100 text-yellow-800'
                }`}>
                  {campaign.status}
                </span>
                <span className="text-sm text-gray-500">
                  📱 WhatsApp • {campaign.type.replace('_', ' ')}
                </span>
              </div>
            </div>
          </div>
          <div className="flex gap-3">
            {campaign.status === 'PAUSED' && (
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const response = await fetch(`/api/campaigns/${campaign.id}/resume`, {
                      method: 'POST',
                    });
                    if (response.ok) {
                      toast.success('Campaign resumed successfully');
                      void loadCampaign();
                    } else {
                      const errorResponse = await response.json().catch(() => ({}));
                      toast.error(
                        typeof errorResponse?.error === 'string'
                          ? errorResponse.error
                          : 'Failed to resume campaign',
                      );
                    }
                  } catch (error) {
                    console.error('Failed to resume campaign:', error);
                    toast.error('Failed to resume campaign');
                  }
                }}
              >
                <PlayCircle className="w-4 h-4 mr-2" />
                Resume
              </Button>
            )}
            {campaign.status === 'RUNNING' && (
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  try {
                    const response = await fetch(`/api/campaigns/${campaign.id}`, {
                      method: 'PUT',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ status: 'PAUSED' }),
                    });
                    if (response.ok) {
                      await loadCampaign();
                    }
                  } catch (error) {
                    console.error('Failed to pause campaign:', error);
                  }
                }}
              >
                <PauseCircle className="w-4 h-4 mr-2" />
                Pause
              </Button>
            )}
            {canSendRest && (
              <Button size="sm" onClick={sendRest} disabled={preparingRest}>
                <Users className="w-4 h-4 mr-2" />
                {preparingRest ? 'Preparing…' : 'Send to the rest'}
              </Button>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={exportToCSV}
              disabled={exporting}
            >
              <Download className="w-4 h-4 mr-2" />
              {exporting ? 'Generating...' : 'Export Report'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => { void loadCampaign(); void loadMessageStats(); }}>
              <RefreshCw className="w-4 h-4 mr-2" />
              Refresh
            </Button>
          </div>
        </div>
      </div>

      {campaign.status === 'RUNNING' && (
        <div role="status" className="flex items-center gap-3 rounded-xl border border-blue-200 bg-blue-50 px-5 py-4 text-sm text-blue-900">
          <RefreshCw className="h-4 w-4 animate-spin" />
          <span>
            <strong>Sending…</strong> {(messageStats?.sent ?? 0).toLocaleString()} sent, {(messageStats?.failed ?? 0).toLocaleString()} failed of {(messageStats?.toSend ?? 0).toLocaleString()}. You can leave this page; sending continues.
          </span>
        </div>
      )}

      {/* Results: each number once */}
      <section aria-label="Results" className="rounded-xl border border-gray-200 bg-white p-6">
        <div className="mb-5 flex items-center justify-between gap-4">
          <h3 className="text-lg font-bold text-gray-900">Results</h3>
          <span className="flex items-center gap-2 text-sm text-gray-500"><Clock className="h-4 w-4" />Updated {new Date(lastUpdated).toLocaleTimeString()}</span>
        </div>
        <dl className="grid grid-cols-2 gap-x-6 gap-y-6 md:grid-cols-3 xl:grid-cols-6">
          {tiles.map(({ label, value, note, icon: Icon, tone }) => (
            <div key={label} className="min-w-0">
              <dt className="flex items-center gap-2 text-sm text-gray-600"><Icon className={`h-4 w-4 shrink-0 ${tone}`} />{label}</dt>
              <dd className="mt-1 text-3xl font-bold tabular-nums text-gray-900">{value}</dd>
              <dd className="mt-1 text-xs text-gray-500">{note}</dd>
              {label === 'Failed' && stats.failed > 0 ? (
                <dd><button type="button" className="mt-1 text-xs font-medium text-red-700 underline" onClick={() => setShowFailedModal(true)}>See why</button></dd>
              ) : null}
            </div>
          ))}
        </dl>
        {clicksUntracked ? (
          <p className="mt-5 text-xs text-gray-500">{ordersUntracked ? 'The button link is fixed inside the approved template, so it can’t carry UTM tags and orders can’t be credited. Create a template with “Add UTM tags to this link” ticked.' : 'WhatsApp doesn’t report taps on link buttons. Visits show in your store’s analytics under the UTM campaign, and orders are counted here.'}</p>
        ) : null}
      </section>

      {/* Goal Tracking Progress */}
      {campaign.goalTracking && (campaign.goalTracking as any).enabled && (
        <div className="bg-white rounded-xl p-6 border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <Target className="w-6 h-6 text-green-600" />
            <h3 className="text-lg font-bold text-gray-900">Goal Tracking</h3>
          </div>
          {(() => {
            const goal = campaign.goalTracking as { enabled: boolean; goalType: string; targetValue: number };
            const currentValue = goal.goalType === 'REVENUE'
              ? campaign.metrics.revenue
              : goal.goalType === 'CONVERSION'
              ? campaign.metrics.converted
              : stats.read;
            const progress = goal.targetValue > 0 ? Math.min((currentValue / goal.targetValue) * 100, 100) : 0;
            const label = goal.goalType === 'REVENUE' ? `₹${currentValue.toLocaleString()} / ₹${goal.targetValue.toLocaleString()}` : `${currentValue.toLocaleString()} / ${goal.targetValue.toLocaleString()}`;
            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-gray-600">{goal.goalType} Goal</span>
                  <span className="font-semibold text-gray-900">{label}</span>
                </div>
                <div className="h-4 bg-gray-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all ${progress >= 100 ? 'bg-green-500' : progress >= 50 ? 'bg-blue-500' : 'bg-amber-500'}`}
                    style={{ width: `${progress}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>{progress.toFixed(1)}% complete</span>
                  {progress >= 100 && <span className="text-green-600 font-semibold flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> Goal Achieved!</span>}
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* A/B Test Results */}
      {campaign.abTest && (campaign.abTest as any).enabled && (
        <div className="bg-white rounded-xl p-6 border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <FlaskConical className="w-6 h-6 text-purple-600" />
            <h3 className="text-lg font-bold text-gray-900">A/B Test Results</h3>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {((campaign.abTest as any).variants ?? []).map((variant: { id: string; name: string; percentage: number; messageContent: { body: string } }, idx: number) => (
              <div key={variant.id} className={`rounded-xl border-2 p-4 ${idx === 0 ? 'border-purple-300 bg-purple-50' : 'border-gray-200 bg-gray-50'}`}>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-sm font-bold text-gray-900">{variant.name}</span>
                  <span className="text-xs bg-gray-200 px-2 py-0.5 rounded-full">{variant.percentage}%</span>
                </div>
                <p className="text-xs text-gray-600 line-clamp-2 mb-3">{variant.messageContent.body || 'No content'}</p>
                <div className="text-xs text-gray-500">
                  Winner Criteria: {(campaign.abTest as any).winnerCriteria?.replace(/_/g, ' ')}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-gray-500">
            Test Duration: {(campaign.abTest as any).testDuration ?? 24} hours
          </p>
        </div>
      )}

      {/* Follow-Up Funnel Analytics */}
      <FollowUpFunnel campaignId={campaignId} />

      {/* Trigger Info */}
      {campaign.type === 'TRIGGER_BASED' && campaign.triggerEvent && (
        <div className="bg-white rounded-xl p-6 border border-gray-200">
          <div className="flex items-center gap-3 mb-4">
            <Zap className="w-6 h-6 text-amber-600" />
            <h3 className="text-lg font-bold text-gray-900">Trigger Configuration</h3>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-sm">
            <div>
              <span className="text-gray-500">Trigger Event</span>
              <div className="font-semibold text-gray-900 mt-1">{campaign.triggerEvent.replace(/_/g, ' ')}</div>
            </div>
            {campaign.triggerDelay != null && (
              <div>
                <span className="text-gray-500">Delay</span>
                <div className="font-semibold text-gray-900 mt-1">{campaign.triggerDelay} minutes</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Message Preview */}
      <div className="bg-white rounded-xl p-6 border border-gray-200">
        <h3 className="text-lg font-bold text-gray-900 mb-4">Message Content</h3>
        <CampaignMessagePreview campaign={campaign} onTemplate={setTemplate} />
      </div>

      {/* Audience Details */}
      <div className="bg-white rounded-xl p-6 border border-gray-200">
        <h3 className="text-lg font-bold text-gray-900 mb-2">Audience</h3>
        <p className="break-words text-sm text-gray-700">
          <SegmentFieldsProvider><SegmentOptionsProvider>
            <AudienceSentence audience={audienceOf(campaign)} segmentNames={segmentNames} />
          </SegmentOptionsProvider></SegmentFieldsProvider>
        </p>
        {canSendRest && <p className="mt-3 text-sm text-gray-500">This went to a limited number of people. Use “Send to the rest” to prepare a campaign for everyone it hasn’t tried.</p>}
      </div>

      {/* Campaign Timeline */}
      <div className="bg-white rounded-xl p-6 border border-gray-200">
        <h3 className="text-lg font-bold text-gray-900 mb-4">Campaign Timeline</h3>
        <div className="space-y-4">
          <div className="flex items-center gap-4">
            <div className="w-3 h-3 bg-blue-600 rounded-full"></div>
            <div className="flex-1">
              <div className="font-semibold text-gray-900">Campaign Created</div>
              <div className="text-sm text-gray-600">
                {new Date(campaign.createdAt).toLocaleString()}
              </div>
            </div>
          </div>
          {campaign.startedAt && (
            <div className="flex items-center gap-4">
              <div className="w-3 h-3 bg-green-600 rounded-full"></div>
              <div className="flex-1">
                <div className="font-semibold text-gray-900">Campaign Started</div>
                <div className="text-sm text-gray-600">
                  {new Date(campaign.startedAt).toLocaleString()}
                </div>
              </div>
            </div>
          )}
          {campaign.completedAt && (
            <div className="flex items-center gap-4">
              <div className="w-3 h-3 bg-gray-600 rounded-full"></div>
              <div className="flex-1">
                <div className="font-semibold text-gray-900">Campaign Completed</div>
                <div className="text-sm text-gray-600">
                  {new Date(campaign.completedAt).toLocaleString()}
                </div>
              </div>
            </div>
          )}
          <div className="flex items-center gap-4">
            <div className="w-3 h-3 bg-purple-600 rounded-full"></div>
            <div className="flex-1">
              <div className="font-semibold text-gray-900">Last Updated</div>
              <div className="text-sm text-gray-600">
                {new Date(campaign.updatedAt).toLocaleString()}
              </div>
            </div>
          </div>
        </div>
      </div>

      <SendIssuesPanel kind="campaign" resourceId={campaignId} />
      {/* Failed Messages Modal */}
      {showFailedModal && messageStats && messageStats.failed > 0 && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-lg p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto relative shadow-2xl">
            <div className="flex items-center justify-between mb-6 pb-4 border-b">
              <h2 className="text-2xl font-bold text-gray-900">Failed Messages</h2>
              <button
                onClick={() => setShowFailedModal(false)}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors z-10"
                aria-label="Close"
              >
                <XCircle className="w-6 h-6" />
              </button>
            </div>
            <div className="space-y-3">
              <p className="text-sm text-gray-600 mb-4">
                {messageStats.failed} message(s) failed to send. Check error details below.
              </p>
              <SendIssuesPanel kind="campaign" resourceId={campaignId} failuresOnly />
              <div className="flex justify-end mt-6">
                <Button variant="outline" onClick={() => setShowFailedModal(false)}>
                  Close
                </Button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════
   Follow-Up Funnel Analytics Component
   ═══════════════════════════════════════════ */
interface FollowUpStepData {
  id: string;
  stepIndex: number;
  name: string;
  condition: string;
  delayMinutes: number;
  totalSent: number;
  totalDelivered: number;
  totalRead: number;
  totalFreeForm: number;
}

function FollowUpFunnel({ campaignId }: { campaignId: string }) {
  const [steps, setSteps] = useState<FollowUpStepData[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`/api/campaigns/${campaignId}`);
        if (!res.ok) return;
        const data = await res.json();
        if (data.followUpSteps && data.followUpSteps.length > 0) {
          setSteps(data.followUpSteps);
        }
      } catch {
        // silent
      } finally {
        setLoading(false);
      }
    })();
  }, [campaignId]);

  if (loading || steps.length === 0) return null;

  const CONDITION_LABELS: Record<string, { emoji: string; label: string; color: string }> = {
    NOT_READ: { emoji: '🔕', label: 'Not Opened', color: '#E8685A' },
    READ: { emoji: '👁️', label: 'Opened', color: '#4CAF50' },
    NOT_CLICKED: { emoji: '🔗', label: 'Opened, No Click', color: '#FF9800' },
    CLICKED: { emoji: '🖱️', label: 'Clicked', color: '#2196F3' },
    NOT_CONVERTED: { emoji: '🛒', label: 'No Purchase', color: '#FF5722' },
    CONVERTED: { emoji: '✅', label: 'Purchased', color: '#4CAF50' },
    REPLIED: { emoji: '💬', label: 'Replied', color: '#9C27B0' },
    NOT_REPLIED: { emoji: '🤫', label: 'No Reply', color: '#795548' },
  };

  const formatDelay = (mins: number) => {
    if (mins < 60) return `${mins}m`;
    const h = Math.floor(mins / 60);
    return h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : `${h}h`;
  };

  const totalFreeForm = steps.reduce((s, st) => s + st.totalFreeForm, 0);
  const totalTemplates = steps.reduce((s, st) => s + st.totalSent - st.totalFreeForm, 0);
  const estimatedSavings = totalFreeForm * 0.5; // ₹0.50 per template saved

  return (
    <div className="bg-white rounded-xl p-6 border border-gray-200">
      <div className="flex items-center gap-3 mb-4">
        <Zap className="w-6 h-6 text-amber-600" />
        <h3 className="text-lg font-bold text-gray-900">Follow-Up Funnel</h3>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
          {steps.length} step{steps.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Funnel visualization */}
      <div className="space-y-1">
        {steps.map((step, idx) => {
          const condInfo = CONDITION_LABELS[step.condition] ?? { emoji: '📬', label: step.condition, color: '#8B7F76' };
          const deliveryRate = step.totalSent > 0 ? Math.round((step.totalDelivered / step.totalSent) * 100) : 0;
          const readRate = step.totalSent > 0 ? Math.round((step.totalRead / step.totalSent) * 100) : 0;

          return (
            <div key={step.id}>
              {/* Connector */}
              <div className="flex flex-col items-center py-1">
                <div className="w-0.5 h-3 bg-amber-300" />
                <div className="flex items-center gap-1 px-2 py-0.5 bg-amber-50 rounded-full border border-amber-200 text-[10px] text-amber-700">
                  <Clock className="w-3 h-3" />
                  {formatDelay(step.delayMinutes)}
                </div>
                <ArrowDown className="w-3 h-3 text-amber-400" />
              </div>

              {/* Step card */}
              <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-6 h-6 rounded-full flex items-center justify-center text-xs font-bold text-white"
                      style={{ background: condInfo.color }}
                    >
                      {step.stepIndex}
                    </span>
                    <span className="text-sm font-semibold text-gray-900">{step.name}</span>
                  </div>
                  <span className="text-xs bg-gray-200 px-2 py-0.5 rounded-full">
                    {condInfo.emoji} {condInfo.label}
                  </span>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <div className="text-center">
                    <div className="text-lg font-bold text-gray-900">{step.totalSent.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-500">Sent</div>
                  </div>
                  <div className="text-center">
                    <div className="text-lg font-bold text-blue-600">{step.totalDelivered.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-500">Delivered ({deliveryRate}%)</div>
                  </div>
                  <div className="text-center">
                    <div className="text-lg font-bold text-green-600">{step.totalRead.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-500">Read ({readRate}%)</div>
                  </div>
                  <div className="text-center">
                    <div className="text-lg font-bold text-emerald-600">{step.totalFreeForm.toLocaleString()}</div>
                    <div className="text-[10px] text-gray-500">Free-form 🟢</div>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Cost savings summary */}
      {totalFreeForm > 0 && (
        <div className="mt-4 rounded-lg bg-green-50 border border-green-200 p-3 flex items-center gap-3">
          <div className="text-lg">💰</div>
          <div>
            <div className="text-sm font-semibold text-green-800">
              {totalFreeForm} follow-ups sent as free-form text
            </div>
            <div className="text-xs text-green-600">
              Estimated savings: ₹{estimatedSavings.toLocaleString('en-IN')} (vs template sends)
              {totalTemplates > 0 && ` · ${totalTemplates} template sends`}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

