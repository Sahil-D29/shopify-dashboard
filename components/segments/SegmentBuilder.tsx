'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ConditionValue } from './ConditionRow';
import { ConditionGroupsEditor, createEmptyGroup, hasConditions as anyConditions, missingIn, type Group } from './ConditionGroupsEditor';
import { SegmentOptionsProvider } from './segment-options-context';
import { useTenant } from '@/lib/tenant/tenant-context';
import { ConditionSummary } from './ConditionSummary';
import { SegmentFieldsProvider } from './segment-fields-context';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Save, Users, TrendingUp, Loader2, User } from 'lucide-react';
import type { CustomerSegment } from '@/lib/types/segment';

type GroupInput = {
  id: string;
  groupOperator: 'AND' | 'OR';
  joinOperator?: 'AND' | 'OR';
  conditions: ConditionValue[];
};

type PreviewData = {
  customerCount?: number;
  count?: number;
  totalValue?: number;
  avgOrderValue?: number;
  averageOrderValue?: number;
  error?: string;
  sampleCustomers?: Array<{ name?: string; email?: string; phone?: string }>;
};

const normalizeGroups = (groups: GroupInput[] | undefined): Group[] =>
  groups && groups.length > 0
    ? groups.map(group => ({
        id: group.id,
        groupOperator: group.groupOperator,
        joinOperator: group.joinOperator,
        conditions: group.conditions.map(condition => ({
          ...condition,
          value: condition.value ?? '',
        })),
      }))
    : [createEmptyGroup()];

export default function SegmentBuilder({
  initialName = '',
  initialDescription = '',
  initialGroups,
  onSaved,
  segmentId,
}: {
  initialName?: string;
  initialDescription?: string;
  initialGroups?: GroupInput[];
  onSaved?: (segment: CustomerSegment) => void;
  segmentId?: string;
}) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [groups, setGroups] = useState<Group[]>(() => normalizeGroups(initialGroups));
  const [previewData, setPreviewData] = useState<PreviewData | null>(null);
  const [isPreviewing, setIsPreviewing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const { currentStore } = useTenant();
  const storeId = currentStore?.id;

  useEffect(() => {
    setName(initialName);
    setDescription(initialDescription);
    setGroups(normalizeGroups(initialGroups));
  }, [initialName, initialDescription, initialGroups]);

  // An unfinished condition is never counted: leaving it out would show a wrong number.
  const missing = useMemo(() => missingIn(groups), [groups]);
  const hasConditions = anyConditions(groups) && !missing;

  // Live preview with debounce
  useEffect(() => {
    if (!hasConditions) {
      setPreviewData(null);
      setIsPreviewing(false);
      return;
    }

    setIsPreviewing(true);
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/segments/preview', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(storeId ? { 'x-store-id': storeId } : {}) },
          body: JSON.stringify({ conditionGroups: groups }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error('Failed to preview segment');
        const data = (await res.json()) as PreviewData;
        setPreviewData(data);
      } catch (error) {
        if (controller.signal.aborted) return;
        console.error('[SegmentBuilder] Preview error:', error);
        setPreviewData({ error: 'The count could not be loaded. Change a condition to try again.' });
      } finally {
        if (!controller.signal.aborted) {
          setIsPreviewing(false);
        }
      }
    }, 500);

    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [groups, hasConditions, storeId]);

  // Save
  const doSave = async () => {
    setIsSaving(true);
    setSaveError(null);
    try {
      const body = {
        name,
        description,
        conditionGroups: groups,
      };
      const res = await fetch(segmentId ? `/api/segments/${segmentId}` : '/api/segments', {
        method: segmentId ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', ...(storeId ? { 'x-store-id': storeId } : {}) },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const errorData = (await res.json().catch(() => ({}))) as { message?: string };
        throw new Error(errorData.message || 'Failed to save segment');
      }
      const savedPayload = (await res.json()) as unknown;
      if (savedPayload && typeof savedPayload === 'object' && 'segment' in savedPayload) {
        const segment = (savedPayload as { segment?: CustomerSegment }).segment;
        if (segment) onSaved?.(segment);
      } else if (savedPayload) {
        onSaved?.(savedPayload as CustomerSegment);
      }
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Failed to save segment');
    } finally {
      setIsSaving(false);
    }
  };

  const previewCount = previewData?.customerCount ?? previewData?.count ?? null;

  return (
    <SegmentFieldsProvider>
    <SegmentOptionsProvider>
    <div className="flex flex-col lg:flex-row gap-6 lg:items-start">
      {/* ─── Left Column: Builder ─── */}
      <div className="w-full lg:flex-1 min-w-0 space-y-5">
        {/* Segment Details */}
        <Card className="border-border">
          <CardContent className="p-4 space-y-3">
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">
                Segment Name
              </label>
              <Input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., High-value customers in Mumbai"
                className="text-base font-medium h-11"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5 block">
                Description
              </label>
              <Input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe who this segment targets (optional)"
              />
            </div>
          </CardContent>
        </Card>

        {/* Condition Summary */}
        {hasConditions && <ConditionSummary groups={groups} />}

        <ConditionGroupsEditor groups={groups} onChange={setGroups} segmentId={segmentId} />
      </div>

      {/* ─── Right Column: Live Preview Panel ─── */}
      <div className="w-80 shrink-0 hidden lg:block">
        <div className="sticky top-6 space-y-4">
          <Card className="border-primary/10 overflow-hidden">
            {/* Preview header */}
            <div className="px-4 py-3 bg-primary/5 border-b border-primary/10">
              <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                <Users className="w-4 h-4 text-primary" />
                Live Preview
              </h3>
            </div>

            <CardContent className="p-4 space-y-4">
              {/* Customer count */}
              <div className="text-center py-3">
                {isPreviewing ? (
                  <div className="flex flex-col items-center gap-2">
                    <Loader2 className="w-6 h-6 text-primary animate-spin" />
                    <span className="text-sm text-muted-foreground">Calculating...</span>
                  </div>
                ) : hasConditions && previewData?.error ? (
                  <div className="py-2">
                    <Users className="w-8 h-8 text-amber-500/40 mx-auto mb-2" />
                    <p className="text-sm font-medium text-foreground">
                      {/rate limit/i.test(previewData.error) ? 'Shopify is busy' : 'Preview unavailable'}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {/rate limit/i.test(previewData.error)
                        ? 'Shopify is rate-limiting requests. Try again in a moment.'
                        : /credential|reconfigure|invalid/i.test(previewData.error)
                          ? 'Reconnect your store in Settings to preview matching customers.'
                          : previewData.error}
                    </p>
                  </div>
                ) : hasConditions && previewCount != null ? (
                  <>
                    <p className="text-4xl font-bold text-foreground">
                      {previewCount.toLocaleString()}
                    </p>
                    <p className="text-sm text-muted-foreground mt-1">customers match</p>
                  </>
                ) : (
                  <div className="py-2">
                    <Users className="w-8 h-8 text-muted-foreground/30 mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">
                      {missing ?? 'Add conditions to see who matches'}
                    </p>
                  </div>
                )}
              </div>

              {/* Quick stats */}
              {hasConditions && previewData && !previewData.error && !isPreviewing && (
                <>
                  <div className="h-px bg-border" />
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {previewData.totalValue != null && (
                      <div className="rounded-lg bg-muted/30 p-3">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                          <TrendingUp className="w-3 h-3" />
                          Revenue
                        </div>
                        <p className="text-sm font-semibold text-foreground">
                          {new Intl.NumberFormat('en-IN', {
                            style: 'currency',
                            currency: 'INR',
                            maximumFractionDigits: 0,
                          }).format(previewData.totalValue)}
                        </p>
                      </div>
                    )}
                    {(previewData.avgOrderValue ?? previewData.averageOrderValue) != null && (
                      <div className="rounded-lg bg-muted/30 p-3">
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground mb-1">
                          <TrendingUp className="w-3 h-3" />
                          Avg Order
                        </div>
                        <p className="text-sm font-semibold text-foreground">
                          {new Intl.NumberFormat('en-IN', {
                            style: 'currency',
                            currency: 'INR',
                            maximumFractionDigits: 0,
                          }).format((previewData.avgOrderValue ?? previewData.averageOrderValue) as number)}
                        </p>
                      </div>
                    )}
                  </div>
                </>
              )}

              {/* Sample customers */}
              {hasConditions &&
                previewData?.sampleCustomers &&
                previewData.sampleCustomers.length > 0 &&
                !isPreviewing && (
                  <>
                    <div className="h-px bg-border" />
                    <div>
                      <p className="text-xs text-muted-foreground uppercase tracking-wider mb-2">
                        Sample Customers
                      </p>
                      <div className="space-y-2">
                        {previewData.sampleCustomers.slice(0, 5).map((customer, i) => (
                          <div
                            key={i}
                            className="flex items-center gap-2 text-sm"
                          >
                            <div className="w-6 h-6 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                              <User className="w-3 h-3 text-primary" />
                            </div>
                            <div className="min-w-0">
                              <p className="text-foreground truncate text-xs font-medium">
                                {customer.name || 'Unknown'}
                              </p>
                              <p className="text-muted-foreground truncate text-[10px]">
                                {customer.email || customer.phone || ''}
                              </p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  </>
                )}
            </CardContent>

            {/* Save button */}
            <div className="px-4 pb-4">
              <Button
                onClick={doSave}
                disabled={!name.trim() || isSaving || Boolean(missing)}
                className="w-full bg-primary hover:bg-primary/90 text-primary-foreground"
                size="lg"
              >
                <Save className="w-4 h-4 mr-2" />
                {isSaving ? 'Saving...' : segmentId ? 'Update Segment' : 'Save Segment'}
              </Button>
              {saveError && <p role="alert" className="mt-2 text-xs text-destructive">{saveError}</p>}
            </div>
          </Card>
        </div>
      </div>

      {/* ─── Mobile: Sticky bottom bar ─── */}
      <div className="fixed bottom-0 left-0 right-0 lg:hidden bg-card/95 backdrop-blur-sm border-t border-border px-4 py-3 z-50">
        <div className="flex items-center gap-3">
          <div className="flex-1 flex items-center gap-2">
            <Users className={`w-4 h-4 ${isPreviewing ? 'text-primary animate-pulse' : 'text-muted-foreground'}`} />
            {isPreviewing && hasConditions && (
              <span className="text-sm text-muted-foreground">Calculating...</span>
            )}
            {!isPreviewing && hasConditions && previewCount != null && (
              <span className="text-sm">
                <span className="font-semibold text-foreground">{previewCount.toLocaleString()}</span>
                <span className="text-muted-foreground"> customers</span>
              </span>
            )}
            {!isPreviewing && !hasConditions && (
              <span className="text-sm text-muted-foreground">Add filters to preview</span>
            )}
          </div>
          <Button
            onClick={doSave}
            disabled={!name.trim() || isSaving || Boolean(missing)}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Save className="w-4 h-4 mr-1" />
            {isSaving ? 'Saving...' : 'Save'}
          </Button>
        </div>
      </div>
    </div>
    </SegmentOptionsProvider>
    </SegmentFieldsProvider>
  );
}
