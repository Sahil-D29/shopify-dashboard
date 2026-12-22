'use client';

import { toISTDateTimeLocal, toISTDateInput, parseISTDateTimeLocal } from '@/lib/utils/ist';
import TemplateRuntimeFields from '@/components/templates/TemplateRuntimeFields';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  FlaskConical,
  MessageSquare,
  Plus,
  Repeat,
  Sparkles,
  Target,
  Trash2,
  Users,
  Zap,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/lib/hooks/useToast';
import { useAppConfig } from '@/components/providers/AppConfigProvider';
import type {
  Campaign,
  CampaignMessageContent,
  CampaignType,
  TriggerEvent,
} from '@/lib/types/campaign';
import type { CustomerSegment } from '@/lib/types/segment';
import type { WhatsAppTemplate } from '@/lib/types/whatsapp-config';
import { UnifiedWhatsAppConfig } from '@/components/journeys/nodes/whatsapp/UnifiedWhatsAppConfig';
import { dynamicUrlParameters } from '@/lib/whatsapp/template-runtime';
import { defaultUtm, resolveUtm, tagUrl } from '@/lib/links/utm';
import { AdvancedWhatsAppSettings } from '@/components/campaigns/AdvancedWhatsAppSettings';
import { MobilePreview } from '@/components/journeys/MobilePreview';
import TemplatePickerModal from '@/components/campaigns/TemplatePickerModal';
import SegmentBuilder from '@/components/segments/SegmentBuilder';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { CAMPAIGN_PRESETS, PRESET_CATEGORIES, type CampaignPreset } from '@/lib/data/campaign-presets';
import FollowUpBuilder, { type FollowUpStep } from '@/components/campaigns/FollowUpBuilder';

interface CampaignWizardProps {
  campaignId?: string;
  onComplete: (campaignId?: string) => void;
}

/** Who the campaign would message right now, counted by the server. */
interface AudienceCheck {
  matched: number;
  willSend: number;
  optedOut: number;
  noPhone: number;
  duplicates: number;
}

type ScheduleType = 'IMMEDIATE' | 'SCHEDULED' | 'RECURRING';
type SendingSpeed = 'FAST' | 'MEDIUM' | 'SLOW';

interface RecurringConfig {
  frequency: 'DAILY' | 'WEEKLY' | 'MONTHLY';
  interval: number;
  daysOfWeek: number[];
  time: string;
  endDate?: number;
}

interface GoalTracking {
  enabled: boolean;
  goalType: 'REVENUE' | 'CONVERSION' | 'ENGAGEMENT';
  targetValue: number;
}

interface ABTestVariant {
  id: string;
  name: string;
  percentage: number;
  messageContent: CampaignMessageContent;
  templateId?: string;
  templateName?: string;
}

interface ABTestConfig {
  enabled: boolean;
  variants: ABTestVariant[];
  winnerCriteria: 'OPEN_RATE' | 'CLICK_RATE' | 'CONVERSION_RATE';
  testDuration: number;
}

interface CampaignFormData {
  name: string;
  description: string;
  channel: 'WHATSAPP';
  type: CampaignType;
  segmentIds: string[];
  messageContent: CampaignMessageContent;
  scheduleType: ScheduleType;
  scheduledAt?: number;
  timezone: string;
  sendingSpeed: SendingSpeed;
  labels: string[];
  useSmartTiming: boolean;
  templateId?: string;
  goalTracking?: GoalTracking;
  abTest?: ABTestConfig;
  recurringConfig?: RecurringConfig;
  triggerEvent?: TriggerEvent;
  triggerDelay?: number;
  triggerConditions?: Array<{ field: string; operator: string; value: string }>;
  whatsappConfig?: {
    variableMappings?: any[];
    bodyFields?: any[];
    variables?: Record<string, string>;
    buttonActions?: Record<string, string>;
    sendWindow?: any;
    rateLimiting?: any;
    failureHandling?: any;
    exitPaths?: any;
    mediaUrl?: string;
    mediaId?: string;
    mediaPreview?: string;
    mediaFileName?: string;
    useDynamicMedia?: boolean;
    templateName?: string;
    templateLanguage?: string;
  };
  followUpSteps?: FollowUpStep[];
}

interface CampaignResponse {
  campaign?: Partial<Campaign>;
  error?: string;
}

interface SegmentListResponse {
  segments?: CustomerSegment[];
  error?: string;
}

interface ApiErrorPayload {
  error?: string;
  message?: string;
}

const stepFlow = [
  { number: 1, title: 'Campaign Details', icon: Sparkles },
  { number: 2, title: 'Select Audience', icon: Users },
  { number: 3, title: 'Create Message', icon: MessageSquare },
  { number: 4, title: 'Schedule', icon: Calendar },
  { number: 5, title: 'Review & Launch', icon: Target },
] as const;

const speedOptions: Array<{ value: SendingSpeed; label: string; desc: string }> = [
  { value: 'FAST', label: 'Fast', desc: '1000/min' },
  { value: 'MEDIUM', label: 'Medium', desc: '500/min' },
  { value: 'SLOW', label: 'Slow', desc: '100/min' },
];

const TRIGGER_EVENTS: Array<{ value: TriggerEvent; label: string; desc: string }> = [
  { value: 'order_placed', label: 'Order Placed', desc: 'When a customer completes an order' },
  { value: 'cart_abandoned', label: 'Cart Abandoned', desc: 'When a cart is left inactive' },
  { value: 'customer_signup', label: 'Customer Sign-Up', desc: 'When a new customer registers' },
  { value: 'product_viewed', label: 'Product Viewed', desc: 'When a product page is viewed' },
  { value: 'wishlist_added', label: 'Added to Wishlist', desc: 'When a product is wishlisted' },
  { value: 'customer_birthday', label: 'Customer Birthday', desc: "On customer's birthday" },
  { value: 'segment_entered', label: 'Segment Entered', desc: 'When customer enters a segment' },
  { value: 'segment_exited', label: 'Segment Exited', desc: 'When customer exits a segment' },
];

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const getErrorMessage = (error: unknown, fallback: string): string =>
  error instanceof Error ? error.message : fallback;

const defaultCampaignData: CampaignFormData = {
  name: '',
  description: '',
  channel: 'WHATSAPP',
  type: 'ONE_TIME',
  segmentIds: [],
  messageContent: { body: '' },
  scheduleType: 'IMMEDIATE',
  scheduledAt: undefined,
  timezone: 'Asia/Kolkata',
  sendingSpeed: 'MEDIUM',
  labels: [],
  useSmartTiming: false,
};

export default function CampaignWizard({ campaignId, onComplete }: CampaignWizardProps) {
  useEffect(() => { if (campaignId && new URLSearchParams(window.location.search).get('step') === '3') setCurrentStep(3); }, [campaignId]);
  const router = useRouter();
  const toast = useToast();
  const { featureFlags } = useAppConfig();

  const [currentStep, setCurrentStep] = useState(1);
  const [segments, setSegments] = useState<CustomerSegment[]>([]);
  const [loadingSegments, setLoadingSegments] = useState(true);
  const [loadingCampaign, setLoadingCampaign] = useState(Boolean(campaignId));
  const [campaignData, setCampaignData] = useState<CampaignFormData>(defaultCampaignData);

  const isEditMode = Boolean(campaignId);
  const [showPresets, setShowPresets] = useState(false);
  const [selectedPresetId, setSelectedPresetId] = useState<string | null>(null);
  const abandonedCartsHidden = featureFlags.disabledItems.includes('abandoned_carts');
  const availablePresets = useMemo(
    () => CAMPAIGN_PRESETS.filter(preset => !abandonedCartsHidden || preset.triggerEvent !== 'cart_abandoned'),
    [abandonedCartsHidden],
  );
  const availableTriggerEvents = useMemo(
    () => TRIGGER_EVENTS.filter(event => !abandonedCartsHidden || event.value !== 'cart_abandoned'),
    [abandonedCartsHidden],
  );

  const applyPreset = useCallback((preset: CampaignPreset) => {
    setSelectedPresetId(preset.id);
    setCampaignData(prev => ({
      ...prev,
      name: preset.name,
      description: preset.description,
      type: preset.type,
      labels: preset.labels,
      scheduleType: preset.scheduleType,
      sendingSpeed: preset.sendingSpeed,
      useSmartTiming: preset.useSmartTiming,
      messageContent: { body: preset.messageBody },
      triggerEvent: preset.triggerEvent,
      triggerDelay: preset.triggerDelay,
      recurringConfig: preset.recurringConfig
        ? { ...preset.recurringConfig, endDate: undefined }
        : undefined,
      goalTracking: preset.goalTracking,
    }));
    setShowPresets(false);
  }, []);

  const loadCampaign = useCallback(async () => {
    if (!campaignId) return;
    setLoadingCampaign(true);
    try {
      const response = await fetch(`/api/campaigns/${campaignId}`, { cache: 'no-store' });
      const payload = (await response.json().catch(() => ({}))) as CampaignResponse;
      if (!response.ok || !payload.campaign) {
        throw new Error(payload.error ?? 'Unable to load campaign');
      }
      const campaign = payload.campaign;
      setCampaignData({
        name: campaign.name ?? '',
        description: campaign.description ?? '',
        channel: 'WHATSAPP',
        type: (campaign.type as CampaignType | undefined) ?? 'ONE_TIME',
        segmentIds: campaign.segmentIds ?? [],
        messageContent: campaign.messageContent ?? { body: '' },
        scheduleType: (campaign.scheduleType as ScheduleType | undefined) ?? 'IMMEDIATE',
        scheduledAt: campaign.scheduledAt,
        timezone: campaign.timezone ?? 'Asia/Kolkata',
        sendingSpeed: (campaign.sendingSpeed as SendingSpeed | undefined) ?? 'MEDIUM',
        labels: campaign.labels ?? [],
        useSmartTiming: campaign.useSmartTiming ?? false,
        templateId: campaign.templateId,
        whatsappConfig: campaign.whatsappConfig,
        goalTracking: campaign.goalTracking as GoalTracking | undefined,
        abTest: campaign.abTest as ABTestConfig | undefined,
        recurringConfig: campaign.recurringConfig as RecurringConfig | undefined,
        triggerEvent: campaign.triggerEvent as TriggerEvent | undefined,
        triggerDelay: campaign.triggerDelay,
        triggerConditions: campaign.triggerConditions as any,
      });
    } catch (error) {
      console.error('Failed to load campaign', error);
      toast.error(getErrorMessage(error, 'Failed to load campaign data'));
    } finally {
      setLoadingCampaign(false);
    }
  }, [campaignId, toast]);

  const loadSegments = useCallback(async () => {
    setLoadingSegments(true);
    try {
      // Fetch segments from API
      let response: Response;
      try {
        response = await fetch('/api/segments', { cache: 'no-store' });
      } catch {
        response = await fetch('/api/segments', { cache: 'no-store' });
      }
      const payload = (await response.json().catch(() => ({}))) as SegmentListResponse;
      if (!response.ok) throw new Error(payload.error ?? 'Unable to load segments');
      setSegments(payload.segments ?? []);
    } catch (error) {
      console.error('Failed to load segments', error);
      toast.error(getErrorMessage(error, 'Failed to load segments'));
    } finally {
      setLoadingSegments(false);
    }
  }, [toast]);

  useEffect(() => { void loadSegments(); }, [loadSegments]);
  useEffect(() => {
    if (campaignId) void loadCampaign();
    else setCampaignData(defaultCampaignData);
  }, [campaignId, loadCampaign]);

  const steps = useMemo(() => stepFlow, []);
  const selectedSegments = useMemo(
    () => segments.filter(s => campaignData.segmentIds.includes(s.id)),
    [segments, campaignData.segmentIds],
  );
  const estimatedReach = useMemo(
    () => selectedSegments.reduce((sum, s) => sum + (s.customerCount ?? 0), 0),
    [selectedSegments],
  );

  const handleNext = () => setCurrentStep(prev => (prev < steps.length ? prev + 1 : prev));
  const handleBack = (event?: React.MouseEvent) => {
    if (event) { event.preventDefault(); event.stopPropagation(); }
    setCurrentStep(prev => { if (prev > 1) return prev - 1; router.push('/campaigns'); return prev; });
  };

  const [savingDraft, setSavingDraft] = useState(false);
  const [launching, setLaunching] = useState(false);
  const launchingRef = useRef(false);
  // One id per launch, so a second click or a retry can never create a second campaign.
  const launchIdRef = useRef(`camp_${crypto.randomUUID()}`);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [audience, setAudience] = useState<AudienceCheck | null>(null);
  const [audienceError, setAudienceError] = useState<string | null>(null);
  const segmentKey = campaignData.segmentIds.join(',');

  // Counting a big store can take half a minute, so start once the audience step is done.
  const audienceChosen = currentStep > 2;
  useEffect(() => {
    if (!audienceChosen || !segmentKey) return;
    let cancelled = false;
    setAudience(null);
    setAudienceError(null);
    fetch('/api/campaigns/audience-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segmentIds: segmentKey.split(',') }),
    })
      .then(async response => {
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data.error || 'Could not count the audience');
        if (!cancelled) setAudience(data);
      })
      .catch(error => { if (!cancelled) setAudienceError(getErrorMessage(error, 'Could not count the audience')); });
    return () => { cancelled = true; };
  }, [audienceChosen, segmentKey]);

  const handleLaunch = async () => {
    if (launchingRef.current) return;
    launchingRef.current = true;
    setLaunching(true);
    try {
      const url = isEditMode ? `/api/campaigns/${campaignId}` : '/api/campaigns';
      const method = isEditMode ? 'PUT' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...campaignData, launchId: launchIdRef.current, estimatedReach: audience?.willSend || estimatedReach || undefined, ...(isEditMode ? { status: campaignData.scheduleType === 'IMMEDIATE' ? 'DRAFT' : 'SCHEDULED' } : {}) }),
      });
      const payload = (await response.json().catch(() => ({}))) as ApiErrorPayload & { sendError?: string };
      if (!response.ok) throw new Error((payload as any).issues?.map((item: any) => item.message + ' ' + item.action).join(' ') || payload.error || payload.message || 'Unable to save campaign');
      if (isEditMode && campaignData.scheduleType === 'IMMEDIATE') {
        const launched = await fetch('/api/campaigns/' + campaignId + '/send', { method: 'POST' });
        const result = await launched.json();
        if (!launched.ok || result.success === false) throw new Error(result.issues?.map((item: any) => item.message + ' ' + item.action).join(' ') || result.error || result.message || 'Campaign failed. Open Issues for details.');
      }
      const startsNow = campaignData.scheduleType === 'IMMEDIATE';
      if ((payload as any).success === false && !payload.sendError) {
        toast.error('Campaign failed. Open its Sending issues panel for details.');
      } else if (payload.sendError) {
        toast.error(`Campaign saved, but sending failed: ${payload.sendError}`);
      } else {
        toast.success(startsNow ? 'Campaign started. Follow the progress on this page.' : isEditMode ? 'Campaign updated' : 'Campaign scheduled');
      }
      onComplete((payload as { campaign?: { id?: string } }).campaign?.id ?? campaignId);
    } catch (error) {
      console.error('Failed to launch campaign', error);
      toast.error(getErrorMessage(error, `Failed to ${isEditMode ? 'update' : 'create'} campaign`));
      setConfirmOpen(false);
    } finally {
      launchingRef.current = false;
      setLaunching(false);
    }
  };

  const handleSaveDraft = async () => {
    if (!campaignData.name.trim()) {
      toast.error('Add a campaign name before saving a draft');
      setCurrentStep(1);
      return;
    }
    setSavingDraft(true);
    try {
      const url = isEditMode ? `/api/campaigns/${campaignId}` : '/api/campaigns';
      const method = isEditMode ? 'PUT' : 'POST';
      const response = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...campaignData, status: 'DRAFT' }),
      });
      const payload = (await response.json().catch(() => ({}))) as ApiErrorPayload;
      if (!response.ok) throw new Error(payload.error ?? payload.message ?? 'Unable to save draft');
      toast.success('Saved as draft');
      onComplete();
    } catch (error) {
      console.error('Failed to save draft', error);
      toast.error(getErrorMessage(error, 'Failed to save draft'));
    } finally {
      setSavingDraft(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-xl">
      {/* Header with steps */}
      <div className="border-b border-gray-200 bg-gradient-to-r from-blue-50 to-purple-50 p-4 sm:p-6 lg:p-8">
        <h2 className="mb-6 text-2xl font-bold text-gray-900">
          {isEditMode ? 'Edit WhatsApp Campaign' : 'Create New WhatsApp Campaign'}
        </h2>
        <div className="flex items-center justify-between">
          {steps.map((step, index) => (
            <div key={step.number} className="flex flex-1 items-center">
              <div className="flex flex-col items-center">
                <div
                  className={`flex h-12 w-12 items-center justify-center rounded-full border-2 transition-all ${
                    currentStep > step.number
                      ? 'border-green-500 bg-green-500 text-white'
                      : currentStep === step.number
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-gray-300 bg-white text-gray-400'
                  }`}
                >
                  {currentStep > step.number ? <Check className="h-6 w-6" /> : <step.icon className="h-6 w-6" />}
                </div>
                <span className={`mt-2 text-xs font-medium ${currentStep >= step.number ? 'text-gray-900' : 'text-gray-400'}`}>
                  {step.title}
                </span>
              </div>
              {index < steps.length - 1 && (
                <div className={`mx-4 h-1 flex-1 rounded-full transition-all ${currentStep > step.number ? 'bg-green-500' : 'bg-gray-200'}`} />
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Presets: closed until asked for, and nothing is filled in until one is chosen */}
      {!isEditMode && currentStep === 1 && (
        <div className="px-4 pt-6 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setShowPresets(open => !open)}
            aria-expanded={showPresets}
            className="mx-auto flex w-full max-w-2xl items-center justify-between rounded-lg border border-gray-300 bg-white px-4 py-3 text-sm text-gray-700 hover:border-blue-400"
          >
            <span className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-amber-500" />
              {selectedPresetId ? <>Preset: <strong>{availablePresets.find(p => p.id === selectedPresetId)?.name}</strong></> : 'Start from a preset (optional)'}
            </span>
            {showPresets ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
          </button>
        </div>
      )}
      {!isEditMode && currentStep === 1 && showPresets && (
        <div className="mx-4 mt-3 max-h-[420px] overflow-y-auto rounded-lg border border-gray-200 bg-gray-50 p-4 sm:mx-6 lg:mx-8">
          <div className="space-y-4">
            {PRESET_CATEGORIES.map(cat => {
              const presets = availablePresets.filter(p => p.category === cat.key);
              if (presets.length === 0) return null;
              return (
                <div key={cat.key}>
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                    {cat.emoji} {cat.label}
                  </p>
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                    {presets.map(preset => (
                      <button
                        key={preset.id}
                        onClick={() => applyPreset(preset)}
                        className={`text-left p-4 rounded-xl border-2 transition-all hover:shadow-md ${
                          selectedPresetId === preset.id
                            ? 'border-blue-500 bg-blue-50 shadow-sm'
                            : 'border-gray-200 bg-white hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-center gap-2 mb-1">
                          <span className="text-xl">{preset.emoji}</span>
                          <span className="font-semibold text-sm text-gray-900">{preset.name}</span>
                        </div>
                        <p className="text-xs text-gray-500 line-clamp-2">{preset.description}</p>
                        <div className="flex flex-wrap gap-1 mt-2">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-purple-100 text-purple-700">
                            {preset.type.replace('_', ' ')}
                          </span>
                          {preset.labels.map(l => (
                            <span key={l} className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600">
                              {l}
                            </span>
                          ))}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Body */}
      <div className="min-h-[500px] p-4 sm:p-6 lg:p-8">
        {currentStep === 1 && <StepDetails campaignData={campaignData} setCampaignData={setCampaignData} availableTriggerEvents={availableTriggerEvents} />}
        {currentStep === 2 && (
          <StepAudience campaignData={campaignData} setCampaignData={setCampaignData} segments={segments} loadingSegments={loadingSegments} estimatedReach={estimatedReach} onCreateSegment={loadSegments} />
        )}
        {currentStep === 3 && <StepMessage campaignData={campaignData} setCampaignData={setCampaignData} />}
        {currentStep === 4 && <StepSchedule campaignData={campaignData} setCampaignData={setCampaignData} />}
        {currentStep === 5 && <StepReview audience={audience} audienceError={audienceError} campaignData={campaignData} estimatedReach={estimatedReach} selectedSegments={selectedSegments} availableTriggerEvents={availableTriggerEvents} />}
      </div>

      {/* Footer */}
      <div className="flex items-center justify-between border-t border-gray-200 bg-gray-50 px-8 py-6">
        <Button onClick={handleBack} type="button" variant="outline" size="lg">
          <ChevronLeft className="mr-2 h-4 w-4" /> Back
        </Button>
        <div className="flex items-center gap-2">
          {steps.map(step => (
            <span key={step.number} className={`h-2 rounded-full transition-all ${currentStep === step.number ? 'w-8 bg-blue-600' : currentStep > step.number ? 'w-4 bg-green-500' : 'w-2 bg-gray-300'}`} />
          ))}
        </div>
        <div className="flex items-center gap-3">
          <Button
            onClick={handleSaveDraft}
            type="button"
            variant="outline"
            size="lg"
            disabled={savingDraft || launching || loadingCampaign || !campaignData.name.trim()}
            title={!campaignData.name.trim() ? 'Add a campaign name first' : 'Save this campaign as a draft'}
          >
            {savingDraft ? 'Saving…' : 'Save as Draft'}
          </Button>
          <Button
            onClick={currentStep === steps.length ? () => setConfirmOpen(true) : handleNext}
            size="lg"
            className="bg-blue-600 hover:bg-blue-700"
            disabled={loadingCampaign || launching || (currentStep === steps.length && !audienceError && (!audience || audience.willSend === 0)) || (currentStep === 1 && !campaignData.name.trim()) || (currentStep === 2 && campaignData.segmentIds.length === 0) || (currentStep === 3 && !campaignData.messageContent.body.trim())}
          >
            {loadingCampaign ? 'Loading...' : launching ? 'Launching…' : currentStep === steps.length && !audience && !audienceError ? 'Counting audience…' : currentStep === steps.length ? (isEditMode ? 'Update Campaign' : 'Launch Campaign') : (<>Continue <ChevronRight className="ml-2 h-4 w-4" /></>)}
          </Button>
        </div>
      </div>

      <Dialog open={confirmOpen} onOpenChange={open => { if (!launching) setConfirmOpen(open); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{campaignData.scheduleType === 'IMMEDIATE' ? 'Send this campaign now?' : 'Schedule this campaign?'}</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-gray-700">
            <strong>{campaignData.name}</strong> will go to{' '}
            <strong>{audience ? `${audience.willSend.toLocaleString()} ${audience.willSend === 1 ? 'person' : 'people'}` : `about ${estimatedReach.toLocaleString()} people`}</strong>
            {campaignData.scheduleType === 'IMMEDIATE' ? '. Messages can’t be taken back once sent.' : '.'}
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" disabled={launching} onClick={() => setConfirmOpen(false)}>Cancel</Button>
            <Button type="button" className="bg-blue-600 hover:bg-blue-700" disabled={launching} onClick={handleLaunch}>
              {launching ? 'Launching…' : campaignData.scheduleType === 'IMMEDIATE' ? 'Send now' : 'Schedule'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Step 1 — Campaign Details + Goal Tracking + Trigger Config
   ═══════════════════════════════════════════ */
function StepDetails({
  campaignData,
  setCampaignData,
  availableTriggerEvents,
}: {
  campaignData: CampaignFormData;
  setCampaignData: React.Dispatch<React.SetStateAction<CampaignFormData>>;
  availableTriggerEvents: typeof TRIGGER_EVENTS;
}) {
  const [showGoalTracking, setShowGoalTracking] = useState(campaignData.goalTracking?.enabled ?? false);
  const showTriggerConfig = campaignData.type === 'TRIGGER_BASED';

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <h3 className="text-xl font-bold text-gray-900">Campaign Details</h3>

      <div>
        <Label htmlFor="name" className="mb-2 block text-base font-semibold">Campaign Name *</Label>
        <Input id="name" value={campaignData.name} onChange={e => setCampaignData(p => ({ ...p, name: e.target.value }))} placeholder="e.g., Diwali Flash Sale 2024" className="text-base" />
      </div>

      <div>
        <Label htmlFor="description" className="mb-2 block text-base font-semibold">Description (Optional)</Label>
        <Textarea id="description" value={campaignData.description} onChange={e => setCampaignData(p => ({ ...p, description: e.target.value }))} placeholder="Describe the purpose of this campaign..." rows={3} className="text-base" />
      </div>

      <Label className="text-base font-semibold">Labels (Optional)</Label>
      <div className="space-y-2">
        {['Promotional', 'Transactional', 'Follow-up', 'Seasonal', 'Retention'].map(lbl => (
          <label key={lbl} className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" checked={campaignData.labels.includes(lbl)} onChange={e => setCampaignData(p => ({ ...p, labels: e.target.checked ? [...p.labels, lbl] : p.labels.filter(l => l !== lbl) }))} className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500" />
            <span className="rounded-full bg-gray-100 px-3 py-1 text-sm font-medium text-gray-700">{lbl}</span>
          </label>
        ))}
      </div>

      <div>
        <Label className="mb-2 block text-base font-semibold">Campaign Type *</Label>
        <select value={campaignData.type} onChange={e => setCampaignData(p => ({ ...p, type: e.target.value as CampaignType }))} className="w-full rounded-lg border border-gray-300 px-4 py-3 text-base focus:border-transparent focus:ring-2 focus:ring-blue-500">
          <option value="ONE_TIME">One-Time Campaign</option>
          <option value="RECURRING">Recurring Campaign</option>
          <option value="DRIP">Drip Campaign</option>
          <option value="TRIGGER_BASED">Trigger-Based Campaign</option>
        </select>
        <p className="mt-2 text-sm text-gray-600">
          {campaignData.type === 'ONE_TIME' && 'Send a single message to your audience.'}
          {campaignData.type === 'RECURRING' && 'Send messages on a regular schedule.'}
          {campaignData.type === 'DRIP' && 'Send a series of messages over time.'}
          {campaignData.type === 'TRIGGER_BASED' && 'Send messages based on customer actions.'}
        </p>
      </div>

      {/* ─── Trigger-Based Configuration ─── */}
      {showTriggerConfig && (
        <div className="rounded-xl border-2 border-amber-200 bg-amber-50 p-5 space-y-4">
          <div className="flex items-center gap-2 text-amber-800">
            <Zap className="h-5 w-5" />
            <h4 className="font-semibold">Trigger Configuration</h4>
          </div>
          <div>
            <Label className="mb-2 block text-sm font-medium">Trigger Event *</Label>
            <select value={campaignData.triggerEvent ?? ''} onChange={e => setCampaignData(p => ({ ...p, triggerEvent: e.target.value as TriggerEvent }))} className="w-full rounded-lg border border-amber-300 bg-white px-4 py-2.5 text-sm focus:ring-2 focus:ring-amber-400">
              <option value="">Select a trigger event...</option>
              {availableTriggerEvents.map(ev => <option key={ev.value} value={ev.value}>{ev.label}</option>)}
            </select>
            {campaignData.triggerEvent && (
              <p className="mt-1 text-xs text-amber-700">{availableTriggerEvents.find(e => e.value === campaignData.triggerEvent)?.desc}</p>
            )}
          </div>
          <div>
            <Label className="mb-2 block text-sm font-medium">Delay After Trigger (minutes)</Label>
            <Input type="number" min={0} value={campaignData.triggerDelay ?? 0} onChange={e => setCampaignData(p => ({ ...p, triggerDelay: parseInt(e.target.value) || 0 }))} placeholder="0" className="w-32 border-amber-300" />
            <p className="mt-1 text-xs text-amber-700">Wait this many minutes after the trigger before sending.</p>
          </div>
        </div>
      )}

      {/* ─── Goal Tracking ─── */}
      <div className="rounded-xl border border-gray-200 bg-gray-50">
        <button type="button" onClick={() => {
          const next = !showGoalTracking;
          setShowGoalTracking(next);
          if (next && !campaignData.goalTracking) {
            setCampaignData(p => ({ ...p, goalTracking: { enabled: true, goalType: 'REVENUE', targetValue: 50000 } }));
          }
        }} className="flex w-full items-center justify-between p-4 text-left">
          <div className="flex items-center gap-2">
            <Target className="h-5 w-5 text-green-600" />
            <span className="font-semibold text-gray-900">Campaign Goal Tracking</span>
            {campaignData.goalTracking?.enabled && <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">Active</span>}
          </div>
          {showGoalTracking ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
        </button>
        {showGoalTracking && (
          <div className="border-t border-gray-200 p-4 space-y-4">
            <label className="flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={campaignData.goalTracking?.enabled ?? false} onChange={e => setCampaignData(p => ({ ...p, goalTracking: { enabled: e.target.checked, goalType: p.goalTracking?.goalType ?? 'REVENUE', targetValue: p.goalTracking?.targetValue ?? 50000 } }))} className="h-4 w-4 rounded border-gray-300 text-green-600 focus:ring-green-500" />
              <span className="text-sm font-medium text-gray-700">Enable goal tracking</span>
            </label>
            {campaignData.goalTracking?.enabled && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label className="mb-1 block text-sm">Goal Type</Label>
                  <select value={campaignData.goalTracking.goalType} onChange={e => setCampaignData(p => ({ ...p, goalTracking: { ...p.goalTracking!, goalType: e.target.value as GoalTracking['goalType'] } }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-green-500">
                    <option value="REVENUE">Revenue (₹)</option>
                    <option value="CONVERSION">Conversions (Count)</option>
                    <option value="ENGAGEMENT">Engagement (Messages Read)</option>
                  </select>
                </div>
                <div>
                  <Label className="mb-1 block text-sm">Target Value</Label>
                  <Input type="number" min={1} value={campaignData.goalTracking.targetValue} onChange={e => setCampaignData(p => ({ ...p, goalTracking: { ...p.goalTracking!, targetValue: parseInt(e.target.value) || 0 } }))} className="text-sm" placeholder={campaignData.goalTracking.goalType === 'REVENUE' ? '₹50,000' : '100'} />
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Step 2 — Audience
   ═══════════════════════════════════════════ */
function StepAudience({ campaignData, setCampaignData, segments, loadingSegments, estimatedReach, onCreateSegment }: { campaignData: CampaignFormData; setCampaignData: React.Dispatch<React.SetStateAction<CampaignFormData>>; segments: CustomerSegment[]; loadingSegments: boolean; estimatedReach: number; onCreateSegment: () => void }) {
  const [createSegmentDialogOpen, setCreateSegmentDialogOpen] = useState(false);
  const handleSegmentCreated = (newSegment: CustomerSegment) => {
    setCampaignData(p => ({ ...p, segmentIds: [...p.segmentIds, newSegment.id] }));
    onCreateSegment();
    setCreateSegmentDialogOpen(false);
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <h3 className="text-xl font-bold text-gray-900">Select Your Audience</h3>
        <Button type="button" variant="outline" onClick={() => setCreateSegmentDialogOpen(true)} className="flex items-center gap-2">
          <Plus className="h-4 w-4" /> Create New Segment
        </Button>
      </div>
      <div className="rounded-r-lg border-l-4 border-blue-500 bg-blue-50 p-4">
        <p className="text-sm text-blue-800">Choose one or more customer segments for this campaign.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <AudienceStat label="Total Segments" value={segments.length.toLocaleString()} />
        <AudienceStat label="Selected" value={campaignData.segmentIds.length.toString()} accent />
        <AudienceStat label="Est. Reach" value={estimatedReach.toLocaleString()} accent />
      </div>
      {loadingSegments ? (
        <div className="flex flex-col items-center justify-center gap-4 py-12">
          <div className="h-12 w-12 animate-spin rounded-full border-b-2 border-blue-600" />
          <p className="text-gray-600">Loading segments...</p>
        </div>
      ) : segments.length === 0 ? (
        <div className="rounded-xl bg-gray-50 py-12 text-center">
          <p className="mb-4 text-gray-600">No segments found. Create segments before launching a campaign.</p>
          <Button variant="outline" onClick={() => setCreateSegmentDialogOpen(true)}><Users className="mr-2 h-4 w-4" /> Create New Segment</Button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {segments.map(segment => {
            const isSelected = campaignData.segmentIds.includes(segment.id);
            return (
              <button key={segment.id} onClick={() => setCampaignData(p => ({ ...p, segmentIds: isSelected ? p.segmentIds.filter(id => id !== segment.id) : [...p.segmentIds, segment.id] }))} className={`rounded-xl border-2 p-4 text-left transition-all ${isSelected ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-blue-300'}`}>
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="mb-1 font-semibold text-gray-900">{segment.name}</h4>
                    <div className="flex items-center gap-4 text-sm text-gray-600">
                      <span>{(segment.customerCount ?? 0).toLocaleString()} customers</span>
                      <span>₹{Math.round((segment.totalRevenue ?? 0) / 1000)}k revenue</span>
                    </div>
                  </div>
                  {isSelected && <div className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600"><Check className="h-4 w-4 text-white" /></div>}
                </div>
              </button>
            );
          })}
        </div>
      )}
      <Dialog open={createSegmentDialogOpen} onOpenChange={setCreateSegmentDialogOpen}>
        <DialogContent className="max-w-3xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Create New Segment</DialogTitle>
          </DialogHeader>
          <SegmentBuilder onSaved={handleSegmentCreated} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Step 3 — Message + A/B Testing
   ═══════════════════════════════════════════ */
function StepMessage({ campaignData, setCampaignData }: { campaignData: CampaignFormData; setCampaignData: React.Dispatch<React.SetStateAction<CampaignFormData>> }) {
  const [templates, setTemplates] = useState<WhatsAppTemplate[]>([]);
  const [templatesLoading, setTemplatesLoading] = useState(true);
  const [selectedTemplate, setSelectedTemplate] = useState<WhatsAppTemplate | null>(null);
  const [bodyFields, setBodyFields] = useState<any[]>(campaignData.whatsappConfig?.bodyFields || []);
  const [variableMappings, setVariableMappings] = useState<any[]>(campaignData.whatsappConfig?.variableMappings || []);
  const [variablePreview, setVariablePreview] = useState<Record<string, string>>({});
  const [showABTest, setShowABTest] = useState(campaignData.abTest?.enabled ?? false);
  const [abPickerVariantId, setAbPickerVariantId] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      setTemplatesLoading(true);
      try {
        const res = await fetch('/api/whatsapp/templates?pageSize=1000', { cache: 'no-store' });
        const data = await res.json();
        if (res.ok && data.templates) {
          setTemplates(data.templates);
          if (campaignData.templateId) {
            const t = data.templates.find((x: WhatsAppTemplate) => x.id === campaignData.templateId);
            if (t) setSelectedTemplate(t);
          }
        }
      } catch { /* silent */ } finally { setTemplatesLoading(false); }
    })();
  }, [campaignData.templateId]);

  useEffect(() => {
    const preview: Record<string, string> = {};
    variableMappings.forEach((m: any) => { preview[m.variable] = m.fallbackValue || m.dataSource || 'Sample'; });
    setVariablePreview(preview);
  }, [variableMappings]);

  const handleTemplateSelect = (template: WhatsAppTemplate) => {
    setSelectedTemplate(template);
    setCampaignData(p => ({
      ...p,
      templateId: template.id,
      messageContent: { ...p.messageContent, body: template.body || template.content || '' },
      // Persist the template identity so the send worker can deliver the approved
      // template (free text is rejected by WhatsApp outside the 24h window).
      whatsappConfig: {
        ...p.whatsappConfig,
        templateName: template.name,
        templateLanguage: template.language,
        // These belong to the previous template.
        mediaUrl: undefined,
        mediaId: undefined,
        mediaPreview: undefined,
        mediaFileName: undefined,
        // Start from the link approved with the template; it can be changed for this campaign.
        buttonActions: Object.fromEntries(dynamicUrlParameters(template).filter(link => link.example).map(link => [String(link.componentIndex), link.example!])),
      },
    }));
  };
  const handleConfigChange = (updates: any) => setCampaignData(p => ({ ...p, whatsappConfig: { ...p.whatsappConfig, ...updates } }));
  const handleSendTest = async (phone: string) => {
    if (!selectedTemplate) throw new Error('Select a template first');
    const res = await fetch('/api/whatsapp/send-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        template_id: selectedTemplate.id,
        template_name: selectedTemplate.name,
        template_language: selectedTemplate.language,
        template_category: selectedTemplate.category,
        phone,
        variables: { ...variablePreview, ...(campaignData.whatsappConfig as any)?.variables },
        body_fields: bodyFields,
        mediaUrl: campaignData.whatsappConfig?.mediaUrl,
        mediaId: campaignData.whatsappConfig?.mediaId,
        buttonActions: (campaignData.whatsappConfig as any)?.buttonActions,
        utm: resolveUtm((campaignData.whatsappConfig as any)?.utm, defaultUtm(campaignData.name || 'whatsapp')),
      }),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { userMessage?: string; error?: string };
      throw new Error((payload as any).issues?.map((item: any) => item.message + ' ' + item.action).join(' ') || payload.userMessage || payload.error || 'Failed to send test');
    }
  };

  const whatsappConfig: any = {
    templateId: selectedTemplate?.id || '', templateName: selectedTemplate?.name || '', templateStatus: selectedTemplate?.status || 'APPROVED', templateLanguage: selectedTemplate?.language || '', templateCategory: selectedTemplate?.category || '',
    ...(campaignData.whatsappConfig ?? {}),
    variableMappings, bodyFields,
    sendWindow: campaignData.whatsappConfig?.sendWindow || { daysOfWeek: [1, 2, 3, 4, 5], startTime: '09:00', endTime: '21:00', timezone: 'customer' },
    rateLimiting: campaignData.whatsappConfig?.rateLimiting || { maxPerDay: 3, maxPerWeek: 10 },
    failureHandling: campaignData.whatsappConfig?.failureHandling || { retryCount: 1, retryDelay: 15, fallbackAction: 'continue' },
    skipIfOptedOut: true, exitPaths: campaignData.whatsappConfig?.exitPaths || {},
    mediaUrl: campaignData.whatsappConfig?.mediaUrl, useDynamicMedia: campaignData.whatsappConfig?.useDynamicMedia || false,
  };

  const addVariant = () => {
    const variants = campaignData.abTest?.variants ?? [];
    if (variants.length >= 3) return;
    const count = variants.length + 1;
    const perEach = Math.floor(100 / count);
    const updated = variants.map(v => ({ ...v, percentage: perEach }));
    updated.push({ id: `variant_${Date.now()}`, name: `Variant ${String.fromCharCode(65 + variants.length)}`, percentage: 100 - perEach * variants.length, messageContent: { body: '' } });
    setCampaignData(p => ({ ...p, abTest: { enabled: true, variants: updated, winnerCriteria: p.abTest?.winnerCriteria ?? 'OPEN_RATE', testDuration: p.abTest?.testDuration ?? 24 } }));
  };
  const removeVariant = (id: string) => {
    const variants = (campaignData.abTest?.variants ?? []).filter(v => v.id !== id);
    if (variants.length === 0) { setCampaignData(p => ({ ...p, abTest: undefined })); setShowABTest(false); return; }
    const perEach = Math.floor(100 / variants.length);
    const updated = variants.map((v, i) => ({ ...v, percentage: i === variants.length - 1 ? 100 - perEach * (variants.length - 1) : perEach }));
    setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, variants: updated } }));
  };
  const setVariantPercentage = (variantId: string, value: number) => {
    const pct = Math.max(0, Math.min(100, Math.round(value)));
    const variants = (campaignData.abTest?.variants ?? []).map(v =>
      v.id === variantId ? { ...v, percentage: pct } : v,
    );
    setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, variants } }));
  };
  const setVariantTemplate = (variantId: string, template: WhatsAppTemplate) => {
    const variants = (campaignData.abTest?.variants ?? []).map(v =>
      v.id === variantId
        ? { ...v, templateId: template.id, templateName: template.name, messageContent: { ...v.messageContent, body: template.body || template.content || '' } }
        : v,
    );
    setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, variants } }));
  };
  const toggleABTest = () => {
    const next = !showABTest;
    setShowABTest(next);
    if (next && !campaignData.abTest) {
      setCampaignData(p => ({ ...p, abTest: { enabled: true, variants: [{ id: 'variant_a', name: 'Variant A', percentage: 50, messageContent: { body: '' } }, { id: 'variant_b', name: 'Variant B', percentage: 50, messageContent: { body: '' } }], winnerCriteria: 'OPEN_RATE', testDuration: 24 } }));
    } else if (!next && campaignData.abTest) {
      setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, enabled: false } }));
    }
  };
  const abVariantForPicker = campaignData.abTest?.variants.find(v => v.id === abPickerVariantId) ?? null;

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      <h3 className="text-xl font-bold text-gray-900">Create Your WhatsApp Message</h3>

      {/* ─── Primary Message card ─── */}
      <div className="rounded-xl border border-gray-200 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <MessageSquare className="h-5 w-5 text-blue-600" />
          <h4 className="font-semibold text-gray-900">Message</h4>
        </div>
        <UnifiedWhatsAppConfig allowMediaUpload sourceName={campaignData.name} onConfigChange={handleConfigChange} templates={templates} templatesLoading={templatesLoading} selectedTemplate={selectedTemplate} config={whatsappConfig} bodyFields={bodyFields} variableMappings={variableMappings} variablePreview={variablePreview} onTemplateSelect={handleTemplateSelect} onBodyFieldChange={(f) => { setBodyFields(f); handleConfigChange({ bodyFields: f }); }} onVariableMappingsChange={(m) => { setVariableMappings(m); handleConfigChange({ variableMappings: m }); }} onSendTest={handleSendTest} dataSources={[]} triggerContext="generic" validationErrors={[]} />
      </div>

      {/* ─── Advanced (Delivery + Validate) ─── */}
      <TemplateRuntimeFields hideButtons template={selectedTemplate} config={campaignData.whatsappConfig ?? {}} onChange={handleConfigChange} />
      <AdvancedWhatsAppSettings config={whatsappConfig} selectedTemplate={selectedTemplate} bodyFields={bodyFields} variableMappings={variableMappings} variablePreview={variablePreview} onConfigChange={handleConfigChange} onBodyFieldChange={(f) => { setBodyFields(f); handleConfigChange({ bodyFields: f }); }} onVariableMappingsChange={(m) => { setVariableMappings(m); handleConfigChange({ variableMappings: m }); }} onSendTest={handleSendTest} dataSources={[]} triggerContext="generic" />

      {/* ─── A/B Variants ─── */}
      <div className="rounded-xl border border-gray-200 bg-gray-50">
        <button type="button" onClick={toggleABTest} className="flex w-full items-center justify-between p-4 text-left">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-5 w-5 text-purple-600" />
            <span className="font-semibold text-gray-900">Create A/B Variants?</span>
            {campaignData.abTest?.enabled && <span className="rounded-full bg-purple-100 px-2 py-0.5 text-xs font-medium text-purple-700">{campaignData.abTest.variants.length} variants</span>}
          </div>
          {showABTest ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
        </button>

        {showABTest && campaignData.abTest && (
          <div className="border-t border-gray-200 p-4 space-y-4">
            <p className="text-xs text-gray-500">Test different templates against each other. Traffic is split among variants; the winning variant is sent to the remaining recipients.</p>

            <div className="grid gap-3 sm:grid-cols-2">
              {campaignData.abTest.variants.map(variant => {
                const variantTemplate = variant.templateId ? templates.find(t => t.id === variant.templateId) ?? null : null;
                return (
                  <div key={variant.id} className="flex flex-col rounded-lg border border-gray-200 bg-white p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-sm font-semibold text-gray-900">{variant.name}</span>
                      <div className="flex items-center gap-2">
                        <div className="flex items-center gap-1 rounded-md border border-purple-200 bg-purple-50 px-2 py-0.5">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            value={variant.percentage}
                            onChange={e => setVariantPercentage(variant.id, parseInt(e.target.value, 10) || 0)}
                            className="w-10 bg-transparent text-right text-xs font-semibold text-purple-700 focus:outline-none"
                            aria-label={`${variant.name} traffic percentage`}
                          />
                          <span className="text-xs font-medium text-purple-700">%</span>
                        </div>
                        {campaignData.abTest!.variants.length > 2 && <button type="button" onClick={() => removeVariant(variant.id)} className="text-red-400 hover:text-red-600"><Trash2 className="h-3.5 w-3.5" /></button>}
                      </div>
                    </div>
                    {variantTemplate ? (
                      <div className="flex items-start gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-[13px] font-medium text-gray-900">{variantTemplate.name}</p>
                          <p className="line-clamp-2 text-[11px] leading-relaxed text-gray-500">{variantTemplate.body || variantTemplate.content || 'No preview'}</p>
                        </div>
                        <button type="button" onClick={() => setAbPickerVariantId(variant.id)} className="shrink-0 text-xs font-medium text-blue-600 hover:text-blue-800">Change</button>
                      </div>
                    ) : (
                      <button type="button" onClick={() => setAbPickerVariantId(variant.id)} className="flex w-full items-center justify-center gap-2 rounded-lg border-2 border-dashed border-gray-300 px-3 py-3 text-sm font-medium text-gray-600 transition-colors hover:border-purple-400 hover:bg-purple-50">
                        <MessageSquare className="h-4 w-4 text-purple-500" /> Choose template
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {(() => {
              const total = campaignData.abTest.variants.reduce((s, v) => s + (v.percentage || 0), 0);
              return (
                <div className={`flex items-center gap-2 text-xs ${total === 100 ? 'text-gray-500' : 'text-amber-600'}`}>
                  <span className="font-medium">Total split: {total}%</span>
                  {total !== 100 && <span>— traffic should add up to 100%</span>}
                </div>
              );
            })()}

            {campaignData.abTest.variants.length < 3 && <Button type="button" variant="outline" size="sm" onClick={addVariant}><Plus className="mr-1 h-3.5 w-3.5" /> Add Variant</Button>}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-1 block text-sm">Winner Criteria</Label>
                <select value={campaignData.abTest.winnerCriteria} onChange={e => setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, winnerCriteria: e.target.value as ABTestConfig['winnerCriteria'] } }))} className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-purple-500">
                  <option value="OPEN_RATE">Open Rate</option>
                  <option value="CLICK_RATE">Click Rate</option>
                  <option value="CONVERSION_RATE">Conversion Rate</option>
                </select>
              </div>
              <div>
                <Label className="mb-1 block text-sm">Test Duration (hours)</Label>
                <Input type="number" min={1} max={168} value={campaignData.abTest.testDuration} onChange={e => setCampaignData(p => ({ ...p, abTest: { ...p.abTest!, testDuration: parseInt(e.target.value) || 24 } }))} className="text-sm" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ─── Follow-Up Messages ─── */}
      <FollowUpSection campaignData={campaignData} setCampaignData={setCampaignData} />

      {/* A/B per-variant template picker */}
      <TemplatePickerModal
        key={abPickerVariantId ?? 'ab-closed'}
        open={abPickerVariantId !== null}
        onClose={() => setAbPickerVariantId(null)}
        templates={templates}
        templatesLoading={templatesLoading}
        selectedTemplateId={abVariantForPicker?.templateId ?? null}
        onSelect={(template) => { if (abPickerVariantId) setVariantTemplate(abPickerVariantId, template); }}
      />
    </div>
  );
}

/* ═══════════════════════════════════════════
   Step 4 — Schedule + Recurring + Smart Timing
   ═══════════════════════════════════════════ */
function StepSchedule({ campaignData, setCampaignData }: { campaignData: CampaignFormData; setCampaignData: React.Dispatch<React.SetStateAction<CampaignFormData>> }) {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h3 className="text-xl font-bold text-gray-900">Schedule Your Campaign</h3>

      <div className="grid gap-4 text-sm">
        <div>
          <Label className="mb-2 block font-semibold">Schedule Type</Label>
          <select value={campaignData.scheduleType} onChange={e => setCampaignData(p => ({ ...p, scheduleType: e.target.value as ScheduleType }))} className="w-full rounded-lg border border-gray-300 px-4 py-3 text-base focus:border-transparent focus:ring-2 focus:ring-blue-500">
            <option value="IMMEDIATE">Send immediately</option>
            <option value="SCHEDULED">Schedule for later</option>
            <option value="RECURRING">Recurring schedule</option>
          </select>
        </div>

        {campaignData.scheduleType === 'SCHEDULED' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="scheduledAt" className="mb-2 block font-semibold">Scheduled Date &amp; Time</Label>
              <Input id="scheduledAt" type="datetime-local" value={toISTDateTimeLocal(campaignData.scheduledAt)} onChange={e => setCampaignData(p => ({ ...p, scheduledAt: parseISTDateTimeLocal(e.target.value) }))} />
            </div>
            <div>
              <Label htmlFor="timezone" className="mb-2 block font-semibold">Timezone</Label>
              <select id="timezone" value={campaignData.timezone} onChange={e => setCampaignData(p => ({ ...p, timezone: e.target.value }))} className="w-full rounded-lg border border-gray-300 px-4 py-2 focus:ring-2 focus:ring-blue-500">
                <option value="Asia/Kolkata">Asia/Kolkata (IST)</option>
                <option value="America/New_York">America/New_York (EST)</option>
                <option value="Europe/London">Europe/London (GMT)</option>
                <option value="Asia/Dubai">Asia/Dubai (GST)</option>
                <option value="Asia/Singapore">Asia/Singapore (SGT)</option>
              </select>
            </div>
          </div>
        )}

        {/* ─── Recurring Schedule ─── */}
        {campaignData.scheduleType === 'RECURRING' && (
          <div className="rounded-xl border-2 border-indigo-200 bg-indigo-50 p-5 space-y-4">
            <div className="flex items-center gap-2 text-indigo-800">
              <Repeat className="h-5 w-5" />
              <h4 className="font-semibold">Recurring Schedule</h4>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-1 block text-sm font-medium">Frequency</Label>
                <select value={campaignData.recurringConfig?.frequency ?? 'WEEKLY'} onChange={e => setCampaignData(p => ({ ...p, recurringConfig: { frequency: e.target.value as RecurringConfig['frequency'], interval: p.recurringConfig?.interval ?? 1, daysOfWeek: p.recurringConfig?.daysOfWeek ?? [1, 3, 5], time: p.recurringConfig?.time ?? '10:00', endDate: p.recurringConfig?.endDate } }))} className="w-full rounded-lg border border-indigo-300 bg-white px-3 py-2 text-sm focus:ring-2 focus:ring-indigo-400">
                  <option value="DAILY">Daily</option>
                  <option value="WEEKLY">Weekly</option>
                  <option value="MONTHLY">Monthly</option>
                </select>
              </div>
              <div>
                <Label className="mb-1 block text-sm font-medium">
                  Every X {(campaignData.recurringConfig?.frequency ?? 'WEEKLY') === 'DAILY' ? 'days' : (campaignData.recurringConfig?.frequency ?? 'WEEKLY') === 'WEEKLY' ? 'weeks' : 'months'}
                </Label>
                <Input type="number" min={1} max={12} value={campaignData.recurringConfig?.interval ?? 1} onChange={e => setCampaignData(p => ({ ...p, recurringConfig: { ...p.recurringConfig!, interval: parseInt(e.target.value) || 1 } }))} className="border-indigo-300 text-sm" />
              </div>
            </div>

            {(campaignData.recurringConfig?.frequency ?? 'WEEKLY') === 'WEEKLY' && (
              <div>
                <Label className="mb-2 block text-sm font-medium">Send on Days</Label>
                <div className="flex flex-wrap gap-2">
                  {DAY_NAMES.map((day, idx) => {
                    const isActive = (campaignData.recurringConfig?.daysOfWeek ?? []).includes(idx);
                    return (
                      <button key={day} type="button" onClick={() => setCampaignData(p => {
                        const current = p.recurringConfig?.daysOfWeek ?? [];
                        return { ...p, recurringConfig: { ...p.recurringConfig!, daysOfWeek: isActive ? current.filter(d => d !== idx) : [...current, idx] } };
                      })} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-all ${isActive ? 'bg-indigo-600 text-white' : 'bg-white text-gray-600 border border-indigo-200 hover:border-indigo-400'}`}>
                        {day}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label className="mb-1 block text-sm font-medium">Send Time</Label>
                <Input type="time" value={campaignData.recurringConfig?.time ?? '10:00'} onChange={e => setCampaignData(p => ({ ...p, recurringConfig: { ...p.recurringConfig!, time: e.target.value } }))} className="border-indigo-300 text-sm" />
              </div>
              <div>
                <Label className="mb-1 block text-sm font-medium">End Date (Optional)</Label>
                <Input type="date" value={toISTDateInput(campaignData.recurringConfig?.endDate)} onChange={e => setCampaignData(p => ({ ...p, recurringConfig: { ...p.recurringConfig!, endDate: parseISTDateTimeLocal(e.target.value) } }))} className="border-indigo-300 text-sm" />
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ─── Sending Speed ─── */}
      <div>
        <Label className="mb-3 block text-base font-semibold">Sending Speed</Label>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {speedOptions.map(opt => (
            <button key={opt.value} onClick={() => setCampaignData(p => ({ ...p, sendingSpeed: opt.value }))} className={`rounded-xl border-2 p-4 transition-all ${campaignData.sendingSpeed === opt.value ? 'border-blue-500 bg-blue-50' : 'border-gray-200 hover:border-blue-300'}`}>
              <div className="text-sm font-semibold text-gray-900">{opt.label}</div>
              <div className="text-xs text-gray-600">{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* ─── Smart Timing Toggle ─── */}
      {campaignData.scheduleType !== 'IMMEDIATE' && (
        <div className="rounded-xl border border-gray-200 bg-gradient-to-r from-purple-50 to-blue-50 p-5">
          <label className="flex items-start gap-3 cursor-pointer">
            <input type="checkbox" checked={campaignData.useSmartTiming} onChange={e => setCampaignData(p => ({ ...p, useSmartTiming: e.target.checked }))} className="mt-1 h-4 w-4 rounded border-gray-300 text-purple-600 focus:ring-purple-500" />
            <div>
              <div className="flex items-center gap-2">
                <Clock className="h-4 w-4 text-purple-600" />
                <span className="text-sm font-semibold text-gray-900">Smart Send Timing</span>
              </div>
              <p className="mt-1 text-xs text-gray-600">Automatically send at each customer&apos;s optimal engagement time based on past open times and order history.</p>
            </div>
          </label>
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════
   Step 5 — Review
   ═══════════════════════════════════════════ */
function StepReview({
  audience,
  audienceError,
  campaignData,
  selectedSegments,
  estimatedReach,
  availableTriggerEvents,
}: {
  audience: AudienceCheck | null;
  audienceError: string | null;
  campaignData: CampaignFormData;
  selectedSegments: CustomerSegment[];
  estimatedReach: number;
  availableTriggerEvents: typeof TRIGGER_EVENTS;
}) {
  const [template, setTemplate] = useState<WhatsAppTemplate | null>(null);
  useEffect(() => {
    if (!campaignData.templateId) return;
    let cancelled = false;
    fetch('/api/whatsapp/templates?pageSize=1000', { cache: 'no-store' })
      .then(response => response.json())
      .then(data => { if (!cancelled) setTemplate(data.templates?.find((item: WhatsAppTemplate) => item.id === campaignData.templateId) ?? null); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [campaignData.templateId]);
  const previewValues = Object.fromEntries((campaignData.whatsappConfig?.variableMappings ?? []).map((m: any) => [m.variable, m.fallbackValue || m.dataSource || 'Sample']));
  const typeLabel = (type: CampaignType) => ({ ONE_TIME: 'One-Time', RECURRING: 'Recurring', DRIP: 'Drip', TRIGGER_BASED: 'Trigger-Based' }[type] ?? type);

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h3 className="text-xl font-bold text-gray-900">Review &amp; Launch Campaign</h3>

      <div className="rounded-xl border-2 border-green-200 bg-gradient-to-r from-green-50 to-emerald-50 p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-600 text-xl text-white">✓</div>
          <div>
            <h4 className="mb-2 text-lg font-bold text-gray-900">Campaign ready to launch</h4>
            <p className="text-gray-700">Review all details below and click &quot;Launch Campaign&quot;.</p>
          </div>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <ReviewCard title="Campaign Details" icon={<Sparkles className="h-5 w-5 text-blue-600" />} items={[
          { label: 'Name', value: campaignData.name || 'Untitled' },
          { label: 'Channel', value: 'WhatsApp' },
          { label: 'Type', value: typeLabel(campaignData.type) },
          ...(campaignData.labels.length > 0 ? [{ label: 'Labels', value: campaignData.labels.join(', ') }] : []),
        ]} />
        <ReviewCard title="Audience" icon={<Users className="h-5 w-5 text-purple-600" />} items={[
          { label: 'Segments', value: `${campaignData.segmentIds.length} selected` },
          ...(audience ? [
            { label: 'Will be messaged', value: audience.willSend.toLocaleString() },
            { label: 'Skipped: opted out', value: audience.optedOut.toLocaleString() },
            { label: 'Skipped: no valid number', value: audience.noPhone.toLocaleString() },
            ...(audience.duplicates ? [{ label: 'Skipped: repeated number', value: audience.duplicates.toLocaleString() }] : []),
          ] : [{ label: 'Will be messaged', value: audienceError ? `About ${estimatedReach.toLocaleString()} (${audienceError})` : 'Counting…' }]),
        ]} />
        {template ? (
          <div className="rounded-xl border-2 border-gray-200 bg-white p-6 md:row-span-2">
            <h5 className="mb-4 flex items-center gap-2 font-semibold text-gray-900"><MessageSquare className="h-5 w-5 text-green-600" />Message</h5>
            <MobilePreview template={template} variableValues={previewValues} mediaUrl={campaignData.whatsappConfig?.mediaPreview ?? campaignData.whatsappConfig?.mediaUrl} />
            {template.buttons?.map((button, index) => (
              <p key={button.id ?? index} className="mt-3 break-all text-xs text-gray-600"><strong>{button.text || button.label}</strong>: {button.url?.includes('{{') ? tagUrl((campaignData.whatsappConfig as any)?.buttonActions?.[String(index)] ?? button.url, resolveUtm((campaignData.whatsappConfig as any)?.utm, defaultUtm(campaignData.name || 'whatsapp'))) : button.url || button.phoneNumber || 'Quick reply'}</p>
            ))}
          </div>
        ) : (
          <ReviewCard title="Message" icon={<MessageSquare className="h-5 w-5 text-green-600" />} content={campaignData.messageContent.body || 'No message content'} />
        )}
        <ReviewCard title="Schedule" icon={<Calendar className="h-5 w-5 text-orange-600" />} items={[
          { label: 'Type', value: campaignData.scheduleType === 'IMMEDIATE' ? 'Send Now' : campaignData.scheduleType === 'SCHEDULED' ? 'Scheduled' : 'Recurring' },
          ...(campaignData.scheduledAt ? [{ label: 'Date & Time', value: new Date(campaignData.scheduledAt).toLocaleString() }] : []),
          { label: 'Speed', value: campaignData.sendingSpeed },
          ...(campaignData.useSmartTiming ? [{ label: 'Smart Timing', value: 'Enabled' }] : []),
        ]} />
      </div>

      {/* Trigger config review */}
      {campaignData.type === 'TRIGGER_BASED' && campaignData.triggerEvent && (
        <ReviewCard title="Trigger Configuration" icon={<Zap className="h-5 w-5 text-amber-600" />} items={[
          { label: 'Trigger Event', value: availableTriggerEvents.find(e => e.value === campaignData.triggerEvent)?.label ?? campaignData.triggerEvent },
          { label: 'Delay', value: `${campaignData.triggerDelay ?? 0} minutes` },
        ]} />
      )}

      {/* Recurring config review */}
      {campaignData.scheduleType === 'RECURRING' && campaignData.recurringConfig && (
        <ReviewCard title="Recurring Schedule" icon={<Repeat className="h-5 w-5 text-indigo-600" />} items={[
          { label: 'Frequency', value: campaignData.recurringConfig.frequency },
          { label: 'Interval', value: `Every ${campaignData.recurringConfig.interval}` },
          { label: 'Time', value: campaignData.recurringConfig.time },
          ...(campaignData.recurringConfig.daysOfWeek?.length ? [{ label: 'Days', value: campaignData.recurringConfig.daysOfWeek.map(d => DAY_NAMES[d]).join(', ') }] : []),
          ...(campaignData.recurringConfig.endDate ? [{ label: 'End Date', value: new Date(campaignData.recurringConfig.endDate).toLocaleDateString() }] : []),
        ]} />
      )}

      {/* A/B Test review */}
      {campaignData.abTest?.enabled && (
        <ReviewCard title="A/B Testing" icon={<FlaskConical className="h-5 w-5 text-purple-600" />} items={[
          { label: 'Variants', value: `${campaignData.abTest.variants.length} variants` },
          { label: 'Winner Criteria', value: campaignData.abTest.winnerCriteria.replace(/_/g, ' ') },
          { label: 'Test Duration', value: `${campaignData.abTest.testDuration} hours` },
          ...campaignData.abTest.variants.map(v => ({ label: v.name, value: `${v.percentage}% — ${v.templateName || (v.messageContent.body ? `${v.messageContent.body.slice(0, 40)}${v.messageContent.body.length > 40 ? '...' : ''}` : 'No template')}` })),
        ]} />
      )}

      {/* Follow-up steps review */}
      {(campaignData.followUpSteps?.length ?? 0) > 0 && (
        <ReviewCard title="Follow-Up Messages" icon={<Zap className="h-5 w-5 text-amber-600" />} items={
          campaignData.followUpSteps!.map(step => ({
            label: `Step ${step.stepIndex}: ${step.name}`,
            value: `${step.condition.replace(/_/g, ' ')} → after ${step.delayMinutes < 60 ? `${step.delayMinutes}m` : `${Math.floor(step.delayMinutes / 60)}h`}${step.useSmartWindow ? ' · 🟢 Smart window' : ''}`,
          }))
        } />
      )}

      {/* Goal tracking review */}
      {campaignData.goalTracking?.enabled && (
        <ReviewCard title="Goal Tracking" icon={<Target className="h-5 w-5 text-green-600" />} items={[
          { label: 'Goal Type', value: campaignData.goalTracking.goalType },
          { label: 'Target', value: campaignData.goalTracking.goalType === 'REVENUE' ? `₹${campaignData.goalTracking.targetValue.toLocaleString()}` : campaignData.goalTracking.targetValue.toLocaleString() },
        ]} />
      )}

      {/* Segment list */}
      <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-600">
        <h4 className="mb-2 font-semibold text-gray-900">Selected Segments</h4>
        <ul className="list-disc space-y-1 pl-5">
          {selectedSegments.map(seg => <li key={seg.id}>{seg.name} — {(seg.customerCount ?? 0).toLocaleString()} customers</li>)}
        </ul>
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Follow-Up Section (collapsible in Step 3)
   ═══════════════════════════════════════════ */
function FollowUpSection({ campaignData, setCampaignData }: { campaignData: CampaignFormData; setCampaignData: React.Dispatch<React.SetStateAction<CampaignFormData>> }) {
  const [showFollowUps, setShowFollowUps] = useState((campaignData.followUpSteps?.length ?? 0) > 0);

  return (
    <div className="rounded-xl border border-gray-200 bg-gray-50">
      <button
        type="button"
        onClick={() => {
          setShowFollowUps(!showFollowUps);
          if (!showFollowUps && (!campaignData.followUpSteps || campaignData.followUpSteps.length === 0)) {
            // Initialize with empty array — user clicks "Add Step" to begin
          }
        }}
        className="flex w-full items-center justify-between p-4 text-left"
      >
        <div className="flex items-center gap-2">
          <Zap className="h-5 w-5 text-amber-600" />
          <span className="font-semibold text-gray-900">Follow-Up Messages</span>
          {(campaignData.followUpSteps?.length ?? 0) > 0 && (
            <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">
              {campaignData.followUpSteps!.length} step{campaignData.followUpSteps!.length !== 1 ? 's' : ''}
            </span>
          )}
        </div>
        {showFollowUps ? <ChevronUp className="h-4 w-4 text-gray-400" /> : <ChevronDown className="h-4 w-4 text-gray-400" />}
      </button>

      {showFollowUps && (
        <div className="border-t border-gray-200 p-4 space-y-3">
          <p className="text-xs text-gray-500 mb-2">
            Add conditional follow-up messages based on customer engagement. Messages within the 24-hour window are sent as free text — outside the window, templates are used.
          </p>
          <FollowUpBuilder
            steps={campaignData.followUpSteps ?? []}
            onChange={(steps) => setCampaignData(p => ({ ...p, followUpSteps: steps }))}
          />
        </div>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════
   Shared UI Components
   ═══════════════════════════════════════════ */
function AudienceStat({ label, value, accent }: { label: string; value: string; accent?: boolean }) {
  return (
    <div className={`rounded-xl border-2 p-4 ${accent ? 'border-blue-200 bg-blue-50' : 'border-gray-200 bg-white'}`}>
      <div className="text-sm text-gray-600">{label}</div>
      <div className={`text-2xl font-bold ${accent ? 'text-blue-600' : 'text-gray-900'}`}>{value}</div>
    </div>
  );
}

function ReviewCard({ title, icon, items, content }: { title: string; icon: React.ReactNode; items?: Array<{ label: string; value: string }>; content?: string }) {
  return (
    <div className="rounded-xl border-2 border-gray-200 bg-white p-6">
      <h5 className="mb-4 flex items-center gap-2 font-semibold text-gray-900">{icon}{title}</h5>
      {items ? (
        <dl className="space-y-2 text-sm">
          {items.map(item => (
            <div key={`${item.label}-${item.value}`} className="flex justify-between">
              <dt className="text-gray-600">{item.label}</dt>
              <dd className="font-medium text-gray-900 text-right max-w-[60%] truncate">{item.value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <div className="rounded-lg bg-gray-50 p-3 text-sm text-gray-700 whitespace-pre-wrap break-words">{content ?? 'No details available.'}</div>
      )}
    </div>
  );
}
