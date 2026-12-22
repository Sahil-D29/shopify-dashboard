"use client";

import type { ReactNode } from 'react';
import { ExternalLink, FileText, ImageIcon, Phone, Reply, Video } from 'lucide-react';

import type { WhatsAppTemplate } from '@/lib/types/whatsapp-config';

interface MobilePreviewProps {
  template: WhatsAppTemplate | null;
  variableValues?: Record<string, string>;
  /** Header image chosen for this send; otherwise the approved one is shown. */
  mediaUrl?: string;
  /** Shrink to the height of the container, for dialogs. */
  fit?: boolean;
}

// Authentic WhatsApp light-mode chat wallpaper: warm beige with a faint doodle tile.
const chatBg = '#efeae2';
const chatWallpaper =
  "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='90' height='90' viewBox='0 0 90 90'%3E%3Cg fill='none' stroke='%23d6ccc0' stroke-width='1.3' stroke-linecap='round' opacity='0.55'%3E%3Cpath d='M14 20c3-4 9-4 12 0'/%3E%3Ccircle cx='66' cy='18' r='4.5'/%3E%3Cpath d='M22 58h12M28 52v12'/%3E%3Cpath d='M58 64c2.5-3.5 7-3.5 9.5 0'/%3E%3Cpath d='M70 44c-3 0-5 2-5 5'/%3E%3Cpath d='M12 78c2-3 6-3 8 0'/%3E%3C/g%3E%3C/svg%3E\")";
const chatAreaStyle = {
  backgroundColor: chatBg,
  backgroundImage: chatWallpaper,
  backgroundSize: '90px 90px',
} as const;

// Helper function to get the best matching value for a template variable
const getVariableValue = (
  token: string,
  variableValues: Record<string, string> | undefined,
  template: WhatsAppTemplate | null
): string | null => {
  if (!variableValues || Object.keys(variableValues).length === 0) return null;
  
  // Remove {{ and }} from token to get the key
  const key = token.replace(/^\{\{|\}\}$/g, '').trim();
  
  // Build a list of possible keys to try
  const keysToTry = [
    key,                          // e.g., '1', 'customer.firstname'
    token,                        // e.g., '{{1}}', '{{customer.firstname}}'
    `{{${key}}}`,                // e.g., '{{1}}'
    key.replace(/[{}]/g, ''),    // strip any remaining braces
  ];
  
  // For numeric variables like {{1}}, also try by index in template.variables array
  if (/^\d+$/.test(key) && template?.variables) {
    const index = parseInt(key, 10) - 1; // {{1}} is index 0
    if (index >= 0 && index < template.variables.length) {
      const templateVar = template.variables[index];
      keysToTry.push(templateVar, `{{${templateVar}}}`);
    }
  }

  // Try each key
  for (const tryKey of keysToTry) {
    const value = variableValues[tryKey];
    if (value !== undefined && value !== '' && value !== tryKey && value !== token) {
      return value;
    }
  }
  
  // Try case-insensitive match
  const lowerKey = key.toLowerCase();
  for (const [k, v] of Object.entries(variableValues)) {
    const lowerK = k.replace(/^\{\{|\}\}$/g, '').toLowerCase();
    if (lowerK === lowerKey && v !== '' && v !== k && v !== token) {
      return v;
    }
  }
  
  // Try by index if numeric (fallback for mapped arrays)
  if (/^\d+$/.test(key)) {
    const idx = parseInt(key, 10) - 1;
    const entries = Object.entries(variableValues);
    if (idx >= 0 && idx < entries.length) {
      const [, value] = entries[idx];
      if (value !== '' && !value.includes('{{')) {
        return value;
      }
    }
  }
  
  return null;
};

const formatSegments = (
  text: string,
  variableValues?: Record<string, string>,
  template?: WhatsAppTemplate | null
): ReactNode[] => {
  const segments: ReactNode[] = [];
  // Match all variable patterns and formatting
  const regex = /(\{\{[^}]+\}\}|\*\*[^*]+\*\*|\*[^*]+\*|_[^_]+_|\n)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  const pushPlain = (content: string) => {
    if (!content) return;
    segments.push(content);
  };

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      pushPlain(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token === '\n') {
      segments.push(<br key={`br-${segments.length}`} />);
    } else if (/^\{\{[^}]+\}\}$/.test(token)) {
      // Match any variable pattern: {{1}}, {{customer.firstname}}, {{order.number}}, etc.
      const value = getVariableValue(token, variableValues, template ?? null);
      
      if (value) {
        // Show the actual value - styled to indicate it's a replaced variable
        segments.push(
          <span 
            key={`var-${segments.length}`}
            className="text-[#25D366] font-medium"
          >
            {value}
          </span>
        );
      } else {
        // Show placeholder with styling when no value
        segments.push(
          <span
            key={`var-${segments.length}`}
            className="rounded bg-blue-100 px-1.5 py-0.5 text-xs font-semibold text-blue-700"
          >
            {token}
          </span>
        );
      }
    } else if (token.startsWith('**')) {
      segments.push(
        <strong key={`strong-${segments.length}`} className="font-semibold">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('*')) {
      segments.push(
        <strong key={`bold-${segments.length}`} className="font-semibold">
          {token.slice(1, -1)}
        </strong>
      );
    } else if (token.startsWith('_')) {
      segments.push(
        <em key={`italic-${segments.length}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    }

    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    pushPlain(text.slice(lastIndex));
  }

  return segments;
};

/** Phone of a fixed size; a long message scrolls inside it. `fit` shrinks it to the height of its container. */
function PhoneFrame({ children, fit }: { children: ReactNode; fit?: boolean }) {
  return (
    <div className={`mx-auto box-border w-[290px] max-w-full rounded-[40px] bg-[#111] p-[10px] shadow-[0_18px_40px_-18px_rgba(0,0,0,0.45)] ${fit ? 'h-full max-h-[560px]' : 'h-[560px]'}`}>
      <div className="relative h-full overflow-hidden rounded-[30px]" style={chatAreaStyle}>
        {children}
      </div>
    </div>
  );
}

const buttonIcon = (type?: string) => {
  const kind = String(type ?? '').toUpperCase();
  if (kind === 'URL') return ExternalLink;
  if (kind.startsWith('PHONE')) return Phone;
  return Reply;
};

/** One WhatsApp message card: header, text, footer and buttons together, as the customer sees it. */
export function MobilePreview({ template, variableValues, mediaUrl, fit }: MobilePreviewProps) {
  if (!template) {
    return (
      <PhoneFrame fit={fit}>
        <p className="flex h-full items-center justify-center px-10 text-center text-sm text-gray-500">
          Select a template to preview how it looks in WhatsApp.
        </p>
      </PhoneFrame>
    );
  }

  const header = template.header;
  const headerImage = [mediaUrl, header?.content].find(url => /^(https:|data:image\/)/i.test(url ?? ''));
  const body = template.body ?? template.content ?? '';
  const MediaIcon = header?.type === 'VIDEO' ? Video : header?.type === 'DOCUMENT' ? FileText : ImageIcon;

  return (
    <PhoneFrame fit={fit}>
      <div
        tabIndex={0}
        role="region"
        aria-label="Message preview"
        className="h-full overflow-y-auto overscroll-contain px-3 py-6 [scrollbar-color:#b9b0a4_transparent] [scrollbar-width:thin]"
      >
        <div className="overflow-hidden rounded-lg bg-white shadow-[0_1px_1px_rgba(0,0,0,0.15)]">
          {header && header.type !== 'TEXT' ? (
            <div className="p-1">
              {header.type === 'IMAGE' && headerImage ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={headerImage} alt="Header" className="block h-auto w-full rounded-md" />
              ) : (
                <div className="flex h-32 items-center justify-center rounded-md bg-gray-200">
                  <MediaIcon className="h-9 w-9 text-gray-400" />
                </div>
              )}
            </div>
          ) : null}

          <div className="px-2.5 pb-1.5 pt-1.5 text-[14px] leading-[1.4] text-[#111b21]">
            {header?.type === 'TEXT' && header.content ? (
              <div className="mb-1 break-words font-semibold">{formatSegments(header.content, variableValues, template)}</div>
            ) : null}
            <div className="break-words">{formatSegments(body, variableValues, template)}</div>
            <div className="mt-1 flex items-end justify-between gap-3">
              <span className="min-w-0 break-words text-[12.5px] text-[#667781]">{template.footer}</span>
              <span className="shrink-0 text-[11px] text-[#667781]">12:45</span>
            </div>
          </div>

          {template.buttons?.map((button, index) => {
            const Icon = buttonIcon(button.type);
            return (
              <div key={button.id ?? index} className="flex items-center justify-center gap-2 border-t border-[#e9edef] px-3 py-2.5 text-[14px] font-medium text-[#027eb5]">
                <Icon className="h-4 w-4 shrink-0" />
                <span className="min-w-0 break-words">{button.text || button.label}</span>
              </div>
            );
          })}
        </div>
      </div>
    </PhoneFrame>
  );
}
