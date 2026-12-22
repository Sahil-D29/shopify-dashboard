'use client';

import { useEffect, useState } from 'react';
import { MobilePreview } from '@/components/journeys/MobilePreview';
import { defaultUtm, resolveUtm, tagUrl } from '@/lib/links/utm';
import type { Campaign } from '@/lib/types/campaign';
import type { WhatsAppTemplate } from '@/lib/types/whatsapp-config';

/** The message as the customer gets it: header image, text, footer and buttons. */
export function CampaignMessagePreview({ campaign, onTemplate }: { campaign: Campaign; onTemplate?: (template: WhatsAppTemplate | null) => void }) {
  const config = ((campaign as { whatsappConfig?: Record<string, any> }).whatsappConfig ?? {}) as Record<string, any>;
  const { templateId } = campaign;
  const { templateName, templateLanguage } = config;
  const [template, setTemplate] = useState<WhatsAppTemplate | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/whatsapp/templates', { cache: 'no-store' })
      .then(response => (response.ok ? response.json() : null))
      .then(data => {
        const list: WhatsAppTemplate[] = data?.templates ?? [];
        const found = list.find(item => item.id === templateId)
          ?? list.find(item => item.name === templateName && (!templateLanguage || item.language === templateLanguage))
          ?? null;
        if (cancelled) return;
        setTemplate(found);
        onTemplate?.(found);
      })
      .catch(() => {})
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [templateId, templateName, templateLanguage, onTemplate]);

  if (loading) return <p role="status" className="text-sm text-gray-500">Loading message…</p>;
  if (!template) {
    return (
      <div className="max-w-md space-y-3">
        <p className="whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-900">{campaign.messageContent.body || 'No message content'}</p>
        <p className="text-xs text-gray-500">This template could not be found in WhatsApp any more, so only its text is shown.</p>
      </div>
    );
  }

  const values = Object.fromEntries((config.variableMappings ?? []).map((m: any) => [m.variable, m.fallbackValue || m.property || 'Sample']));
  const hasMedia = !!template.header && template.header.type !== 'TEXT';
  const mediaLabel = config.useDynamicMedia ? 'Product image, different for each customer'
    : config.mediaId || config.mediaUrl ? `Changed for this campaign${config.mediaFileName ? ` (${config.mediaFileName})` : ''}`
    : `Approved ${template.header?.type.toLowerCase()} from the template`;

  return (
    <div className="flex flex-col gap-8 md:flex-row md:items-start">
      <div className="shrink-0"><MobilePreview template={template} variableValues={values} mediaUrl={config.mediaPreview ?? config.mediaUrl} /></div>
      <dl className="min-w-0 space-y-5 text-sm">
        <div>
          <dt className="text-gray-500">Template</dt>
          <dd className="font-medium text-gray-900">{template.name} <span className="font-normal text-gray-500">({template.language})</span></dd>
        </div>
        {hasMedia ? (
          <div>
            <dt className="capitalize text-gray-500">{template.header!.type.toLowerCase()}</dt>
            <dd className="font-medium text-gray-900">{mediaLabel}</dd>
          </div>
        ) : null}
        {template.buttons?.length ? (
          <div>
            <dt className="text-gray-500">{template.buttons.length === 1 ? 'Button' : 'Buttons'}</dt>
            {template.buttons.map((button, index) => (
              <dd key={button.id ?? index} className="mt-1">
                <span className="font-medium text-gray-900">{button.text || button.label}</span>
                <span className="block break-all text-gray-500">{button.url?.includes('{{') ? tagUrl(config.buttonActions?.[String(index)] ?? button.url, resolveUtm(config.utm, defaultUtm(campaign.name))) : button.url || button.phoneNumber || 'Quick reply'}</span>
              </dd>
            ))}
          </div>
        ) : null}
      </dl>
    </div>
  );
}
