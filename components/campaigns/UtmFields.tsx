'use client';

import { Link2, RotateCcw } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { defaultUtm, resolveUtm, tagUrl, UTM_FIELDS, type UtmSettings } from '@/lib/links/utm';

const LABELS: Record<(typeof UTM_FIELDS)[number], string> = {
  source: 'Source', medium: 'Medium', campaign: 'Campaign', content: 'Content (optional)', term: 'Term (optional)',
};

/** UTM tags for this message: filled in automatically, every value can be changed. */
export function UtmFields({ name, content, value, onChange, link, fixedLink }: {
  /** Campaign or journey name, used as the default campaign tag. */
  name: string;
  content?: string;
  value?: UtmSettings;
  onChange: (value: UtmSettings | undefined) => void;
  /** Button link the tags are added to, for the preview. */
  link?: string;
  /** The template's button link is locked by Meta, so it cannot carry tags. */
  fixedLink?: boolean;
}) {
  const defaults = defaultUtm(name, content);
  const changed = UTM_FIELDS.some(field => value?.[field]?.trim() && value[field] !== defaults[field]);
  const set = (field: (typeof UTM_FIELDS)[number], next: string | undefined) => {
    const updated = { ...value, [field]: next };
    if (next === undefined) delete updated[field];
    onChange(Object.keys(updated).length ? updated : undefined);
  };

  return (
    <section aria-label="Link tracking (UTM)" className="space-y-3 rounded-lg border border-[#E8E4DE] bg-white p-3">
      <div className="flex items-center gap-2">
        <Link2 className="h-3.5 w-3.5 text-[#D4A574]" />
        <p className="text-[13px] font-semibold text-[#4A4139]">Link tracking (UTM)</p>
        {changed ? (
          <button type="button" onClick={() => onChange(undefined)} className="ml-auto flex items-center gap-1 text-[11px] font-medium text-[#7D6248] underline">
            <RotateCcw className="h-3 w-3" /> Reset to default
          </button>
        ) : null}
      </div>
      <p className="text-[11px] text-[#8B7F76]">Added to the links in this message when it is sent. Change any value, or leave it as it is.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {UTM_FIELDS.map(field => (
          <label key={field} className="block text-[11px] font-medium text-[#4A4139]">
            {LABELS[field]}
            <Input
              value={value?.[field] ?? defaults[field] ?? ''}
              maxLength={100}
              onChange={event => set(field, event.target.value)}
              onBlur={event => { if (!event.target.value.trim() || event.target.value === defaults[field]) set(field, undefined); }}
              className="mt-1 h-9 border-[#E8E4DE] text-sm"
            />
          </label>
        ))}
      </div>
      {link ? (
        <div className="rounded-lg bg-[#FAF9F6] px-3 py-2 text-[11px] text-[#4A4139]">
          <span className="font-semibold">Customer opens:</span> <span className="break-all">{tagUrl(link, resolveUtm(value, defaults))}</span>
        </div>
      ) : null}
      {fixedLink ? (
        <p role="note" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900">
          This template&apos;s button link is locked by Meta, so UTM tags can&apos;t be added to it. Create a new template and keep &quot;Add UTM tags to this link&quot; ticked on the button.
        </p>
      ) : null}
    </section>
  );
}
