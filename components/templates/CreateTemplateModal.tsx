'use client';

import { useEffect, useMemo, useState, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import TemplatePreview from './TemplatePreview';
import { CreateTemplateRequest, TemplateCategory, HeaderType, ButtonType, WhatsAppTemplate } from '@/lib/types/template';
import { TemplateValidator } from '@/lib/utils/template-validator';
import { validateDynamicUrlButton } from '@/lib/whatsapp/template-submission';
import { isTaggableButton, taggableButton } from '@/lib/links/utm';
import { useTenant } from '@/lib/tenant/tenant-context';
import { X, Plus, Trash2, Eye, Bold, Italic, Code, Smile, Image as ImageIcon, Video, FileText } from 'lucide-react';
import EmojiPicker from 'emoji-picker-react';

export interface TemplatePrefill {
  name?: string;
  category?: TemplateCategory;
  language?: string;
  body?: string;
  header?: { type: HeaderType; content: string; handle?: string };
  footer?: string;
  buttons?: WhatsAppTemplate['buttons'];
  sampleValues?: Record<string, string>;
}

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
  editTemplate?: WhatsAppTemplate | null;
  /** Pre-fill the builder for a NEW template (e.g. from the Meta Library). */
  prefill?: TemplatePrefill | null;
}

type TestDeliveryStatus = 'ACCEPTED' | 'SENT' | 'DELIVERED' | 'READ' | 'FAILED';

interface TestResult {
  success: boolean;
  message: string;
  status?: TestDeliveryStatus;
  dbMessageId?: string;
  normalizedPhone?: string;
}

function normalizeTestPhone(raw: string): string {
  let phone = raw.replace(/[^\d]/g, '');
  if (!phone) return '';
  if (phone.startsWith('0') && phone.length === 11) phone = `91${phone.slice(1)}`;
  if (phone.length === 10) phone = `91${phone}`;
  return phone;
}

function getStatusMessage(status: TestDeliveryStatus, normalizedPhone?: string, errorMessage?: string): string {
  const phoneText = normalizedPhone ? ` to +${normalizedPhone}` : '';
  if (status === 'READ') return `Read on WhatsApp${phoneText}.`;
  if (status === 'DELIVERED') return `Delivered on WhatsApp${phoneText}.`;
  if (status === 'FAILED') return errorMessage || `WhatsApp accepted the request, but delivery failed${phoneText}.`;
  return `Accepted by WhatsApp${phoneText}. Waiting for delivery receipt.`;
}

export default function CreateTemplateModal({ open, onClose, onCreated, editTemplate, prefill }: Props) {
  const { currentStore } = useTenant();
  const [formData, setFormData] = useState<CreateTemplateRequest>({
    name: editTemplate?.name || '',
    category: editTemplate?.category || 'UTILITY',
    language: editTemplate?.language || 'en',
    body: editTemplate?.body || '',
    sampleValues: editTemplate?.sampleValues || {},
  });

  const [headerType, setHeaderType] = useState<HeaderType>(editTemplate?.header?.type || 'NONE');
  const [headerContent, setHeaderContent] = useState(editTemplate?.header?.content || '');
  // Media headers: Meta's upload handle, plus a preview that lives only in this browser.
  const [headerHandle, setHeaderHandle] = useState<string | undefined>((editTemplate?.header as { handle?: string } | undefined)?.handle);
  const [headerPreview, setHeaderPreview] = useState('');
  const [uploadingHeader, setUploadingHeader] = useState(false);
  const isMediaHeader = headerType === 'IMAGE' || headerType === 'VIDEO' || headerType === 'DOCUMENT';
  const clearHeaderFile = () => { setHeaderHandle(undefined); setHeaderPreview(''); };
  const [footer, setFooter] = useState(editTemplate?.footer || '');
  const [buttons, setButtons] = useState(editTemplate?.buttons || []);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [testPhone, setTestPhone] = useState('');
  const [sendingTest, setSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<TestResult | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showHeaderEmojiPicker, setShowHeaderEmojiPicker] = useState(false);
  const [showFooterEmojiPicker, setShowFooterEmojiPicker] = useState(false);
  
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const headerRef = useRef<HTMLInputElement>(null);
  const footerRef = useRef<HTMLInputElement>(null);
  const pollTokenRef = useRef(0);

  // Reset form when editTemplate changes
  useEffect(() => {
    if (editTemplate) {
      setFormData({
        name: editTemplate.name,
        category: editTemplate.category,
        language: editTemplate.language,
        body: editTemplate.body,
        sampleValues: editTemplate.sampleValues || {},
      });
      setHeaderType(editTemplate.header?.type || 'NONE');
      setHeaderContent(editTemplate.header?.content || '');
      setHeaderHandle((editTemplate.header as { handle?: string } | undefined)?.handle);
      setHeaderPreview('');
      setFooter(editTemplate.footer || '');
      setButtons(editTemplate.buttons || []);
    } else if (prefill) {
      // New template pre-filled from the Meta Library
      setFormData({
        name: prefill.name || '',
        category: prefill.category || 'UTILITY',
        language: prefill.language || 'en',
        body: prefill.body || '',
        sampleValues: prefill.sampleValues || {},
      });
      setHeaderType(prefill.header?.type || 'NONE');
      setHeaderContent(prefill.header?.content || '');
      clearHeaderFile();
      setFooter(prefill.footer || '');
      setButtons(prefill.buttons || []);
    } else {
      setFormData({
        name: '',
        category: 'UTILITY',
        language: 'en',
        body: '',
        sampleValues: {},
      });
      setHeaderType('NONE');
      setHeaderContent('');
      clearHeaderFile();
      setFooter('');
      setButtons([]);
    }
  }, [editTemplate, prefill, open]);

  // Extract variables from body text
  const extractVariables = (text: string): string[] => {
    const matches = text.match(/\{\{(\w+)\}\}/g);
    if (!matches) return [];
    return [...new Set(matches.map(m => m.replace(/\{\{|\}\}/g, '')))];
  };

  const variables = useMemo(() => extractVariables(formData.body), [formData.body]);

  useEffect(() => {
    setFormData(prev => {
      const next = { ...prev };
      const newSampleValues = { ...next.sampleValues };
      variables.forEach(v => { if (!(v in newSampleValues)) newSampleValues[v] = ''; });
      Object.keys(newSampleValues).forEach(k => { if (!variables.includes(k)) delete newSampleValues[k]; });
      return { ...next, sampleValues: newSampleValues };
    });
  }, [variables]);

  // Text formatting functions
  const insertFormatting = (format: 'bold' | 'italic' | 'code') => {
    if (!bodyRef.current) return;

    const start = bodyRef.current.selectionStart;
    const end = bodyRef.current.selectionEnd;
    const selectedText = formData.body.substring(start, end);
    
    let formattedText = '';
    switch (format) {
      case 'bold':
        formattedText = `*${selectedText}*`;
        break;
      case 'italic':
        formattedText = `_${selectedText}_`;
        break;
      case 'code':
        formattedText = `\`\`\`${selectedText}\`\`\``;
        break;
    }

    const newBody = formData.body.substring(0, start) + formattedText + formData.body.substring(end);
    setFormData({ ...formData, body: newBody });
    
    // Restore cursor position
    setTimeout(() => {
      if (bodyRef.current) {
        bodyRef.current.focus();
        bodyRef.current.setSelectionRange(start + formattedText.length, start + formattedText.length);
      }
    }, 0);
  };

  // Insert variable
  const insertVariable = () => {
    if (!bodyRef.current) return;

    const varName = prompt('Enter variable name (e.g., customer_name, order_id):');
    if (!varName) return;

    const cleanVarName = varName.replace(/[^a-zA-Z0-9_]/g, '_');
    const start = bodyRef.current.selectionStart;
    const variable = `{{${cleanVarName}}}`;
    
    const newBody = formData.body.substring(0, start) + variable + formData.body.substring(start);
    setFormData({ ...formData, body: newBody });
    
    setTimeout(() => {
      if (bodyRef.current) {
        bodyRef.current.focus();
        bodyRef.current.setSelectionRange(start + variable.length, start + variable.length);
      }
    }, 0);
  };

  // Insert emoji
  const insertEmoji = (emojiData: any, target: 'body' | 'header' | 'footer') => {
    const emoji = emojiData.emoji;
    
    switch (target) {
      case 'body':
        if (bodyRef.current) {
          const start = bodyRef.current.selectionStart;
          const newBody = formData.body.substring(0, start) + emoji + formData.body.substring(start);
          setFormData({ ...formData, body: newBody });
        }
        setShowEmojiPicker(false);
        break;
      case 'header':
        setHeaderContent(prev => prev + emoji);
        setShowHeaderEmojiPicker(false);
        break;
      case 'footer':
        setFooter(prev => prev + emoji);
        setShowFooterEmojiPicker(false);
        break;
    }
  };

  // Handle file upload for header
  const handleHeaderFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    e.target.value = ''; // so the same file can be picked again after an error
    setErrors(prev => ({ ...prev, header: '' }));
    clearHeaderFile();
    setHeaderContent('');
    setUploadingHeader(true);
    try {
      const form = new FormData();
      form.set('file', file);
      form.set('type', headerType);
      const res = await fetch('/api/whatsapp/templates/media', {
        method: 'POST',
        headers: currentStore?.id ? { 'x-store-id': currentStore.id } : undefined,
        body: form,
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.handle) throw new Error(data.error || 'Upload failed. Please try again.');
      setHeaderHandle(data.handle);
      setHeaderContent(file.name);
      setHeaderPreview(URL.createObjectURL(file));
    } catch (error) {
      setErrors(prev => ({ ...prev, header: error instanceof Error ? error.message : 'Upload failed. Please try again.' }));
    } finally {
      setUploadingHeader(false);
    }
  };

  const validateForm = (): boolean => {
    const newErrors: Record<string, string> = {};

    // Template name validation
    if (!formData.name.trim()) {
      newErrors.name = 'Template name is required';
    } else if (!/^[a-z0-9_]+$/.test(formData.name)) {
      newErrors.name = 'Name must be lowercase with underscores only';
    } else if (formData.name.length > 512) {
      newErrors.name = 'Name must be less than 512 characters';
    }

    // Body validation
    if (!formData.body.trim()) {
      newErrors.body = 'Body text is required';
    } else if (formData.body.length > 1024) {
      newErrors.body = 'Body must be less than 1024 characters';
    }

    // Header validation
    if (isMediaHeader && !headerHandle) {
      newErrors.header = `Upload the ${headerType.toLowerCase()} first`;
    } else if (headerType === 'TEXT' && !headerContent.trim()) {
      newErrors.header = 'Header content is required';
    }

    // Footer validation
    if (footer && footer.length > 60) {
      newErrors.footer = 'Footer must be less than 60 characters';
    }

    // Variables validation
    const variables = extractVariables(formData.body);
    variables.forEach(varName => {
      if (!formData.sampleValues[varName]?.trim()) {
        newErrors[`var_${varName}`] = `Sample value for {{${varName}}} is required`;
      }
    });

    buttons.forEach((button, index) => {
      if (!button.text?.trim()) {
        newErrors[`button_${index}_text`] = 'Button text is required';
      } else if (button.text.length > 20) {
        newErrors[`button_${index}_text`] = 'Button text cannot exceed 20 characters';
      }

      if (button.type === 'URL') {
        if (!button.url?.trim()) {
          newErrors[`button_${index}_url`] = 'Button URL is required';
        } else {
          try {
            const parsedUrl = new URL(button.url);
            if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
              newErrors[`button_${index}_url`] = 'Button URL must use HTTP or HTTPS';
            }
          } catch {
            newErrors[`button_${index}_url`] = 'Enter a valid button URL';
          }

          if (!newErrors[`button_${index}_url`]) {
            const dynamicUrl = validateDynamicUrlButton(button.url, button.urlExample);
            if (dynamicUrl.error) {
              const isUrlShapeError =
                dynamicUrl.error.includes('placeholder') || dynamicUrl.error.includes('before {{1}}');
              newErrors[
                isUrlShapeError ? `button_${index}_url` : `button_${index}_urlExample`
              ] = dynamicUrl.error;
            }
          }
        }
      }

      if (button.type === 'PHONE_NUMBER' && !/^\+?[1-9]\d{1,14}$/.test(button.phoneNumber ?? '')) {
        newErrors[`button_${index}_phoneNumber`] = 'Enter a valid international phone number';
      }
    });

    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleSaveDraft = async () => {
    if (!validateForm()) return;

    setSaving(true);
    try {
      const templateData = {
        ...formData,
        header: headerType !== 'NONE' ? { type: headerType, content: headerContent, ...(isMediaHeader ? { handle: headerHandle } : {}) } : undefined,
        footer: footer || undefined,
        buttons: buttons.length > 0 ? buttons : undefined,
        variables: extractVariables(formData.body),
      };

      const url = editTemplate
        ? `/api/whatsapp/templates/${editTemplate.id}`
        : '/api/whatsapp/templates';

      const method = editTemplate ? 'PATCH' : 'POST';

      const response = await fetch(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(currentStore?.id ? { 'x-store-id': currentStore.id } : {}),
        },
        body: JSON.stringify({ ...templateData, status: 'DRAFT' }),
      });

      if (response.ok) {
        alert(editTemplate ? '✅ Template updated successfully!' : '✅ Template saved as draft!');
        onCreated();
        onClose();
      } else {
        const error = await response.json();
        alert(`❌ Failed to save: ${error.error}`);
      }
    } catch (error) {
      alert('❌ Error saving template');
    } finally {
          setSaving(false);
    }
  };

  const handleSubmitForApproval = async () => {
    if (!validateForm()) {
      alert('Please fix all errors before submitting');
          return;
        }

    if (editTemplate && editTemplate.status === 'APPROVED') {
      alert('This template is already approved. Edit will create a new version.');
    }

    if (!confirm('Submit this template to Meta for approval? You cannot edit it after submission.')) {
        return;
      }

    setSubmitting(true);
    try {
      const templateData = {
        ...formData,
        header: headerType !== 'NONE' ? { type: headerType, content: headerContent, ...(isMediaHeader ? { handle: headerHandle } : {}) } : undefined,
        footer: footer || undefined,
        buttons: buttons.length > 0 ? buttons : undefined,
        variables: extractVariables(formData.body),
      };

      // Create template (draft persisted per-store in the DB)
      const createResponse = await fetch('/api/whatsapp/templates', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentStore?.id ? { 'x-store-id': currentStore.id } : {}),
        },
        body: JSON.stringify(templateData),
      });
      
      if (!createResponse.ok) {
        throw new Error('Failed to create template');
      }
      
      const { template } = await createResponse.json();

      // Submit to Meta — credentials are resolved server-side from the saved
      // WhatsApp connection (Embedded Signup) for the current store.
      const submitResponse = await fetch(`/api/whatsapp/templates/${template.id}/submit`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(currentStore?.id ? { 'x-store-id': currentStore.id } : {}),
          },
          body: JSON.stringify({ storeId: currentStore?.id }),
      });

      if (submitResponse.ok) {
        alert('✅ Template submitted for approval! Check back in a few hours for approval status.');
          onCreated();
          onClose();
      } else {
        const error = await submitResponse.json();
        const lines = [
          error.userMessage || error.error || 'Failed to submit',
          ...(Array.isArray(error.validationErrors) ? error.validationErrors : []),
          error.suggestion,
        ].filter(Boolean);
        alert(`❌ Failed to submit:\n• ${lines.join('\n• ')}`);
      }
    } catch (error) {
      alert('❌ Error submitting template');
    } finally {
      setSubmitting(false);
    }
  };

  const addButton = () => {
    if (buttons.length >= 3) {
      alert('Maximum 3 buttons allowed');
      return;
    }
    setButtons([...buttons, { type: 'URL', text: '', url: '{{1}}', urlExample: '' }]);
  };

  const removeButton = (index: number) => {
    setButtons(buttons.filter((_, i) => i !== index));
  };

  const setButtonLink = (index: number, link: string, tagged: boolean) => {
    setButtons(buttons.map((button, i) => i === index ? { ...button, ...(tagged ? taggableButton(link) : { url: link, urlExample: undefined }) } : button));
  };

  const updateButton = (index: number, field: string, value: string) => {
    const newButtons = [...buttons];
    newButtons[index] = { ...newButtons[index], [field]: value };
    setButtons(newButtons);
  };

  if (!open) return null;

  // Render the template body as plain text with sample values substituted,
  // prepending a TEXT header and appending the footer — used for the test send.
  const renderForTest = (): string => {
    let text = '';
    if (headerType === 'TEXT' && headerContent.trim()) text += `*${headerContent.trim()}*\n\n`;
    text += formData.body.replace(/\{\{(\w+)\}\}/g, (_m, v: string) => formData.sampleValues?.[v] || `{{${v}}}`);
    if (footer.trim()) text += `\n\n${footer.trim()}`;
    return text.trim();
  };

  const templateVariablesForSend = (): Record<string, string> => {
    const values: Record<string, string> = {};
    variables.forEach(variable => {
      values[variable] = String(formData.sampleValues?.[variable] || '').trim();
    });
    return values;
  };

  const pollTestStatus = async (dbMessageId: string, normalizedPhone: string, pollToken: number) => {
    const terminalStatuses = new Set<TestDeliveryStatus>(['DELIVERED', 'READ', 'FAILED']);
    for (let attempt = 0; attempt < 6; attempt += 1) {
      await new Promise(resolve => setTimeout(resolve, 2500));
      if (pollTokenRef.current !== pollToken) return;

      try {
        const params = new URLSearchParams({ messageId: dbMessageId });
        const res = await fetch(`/api/whatsapp/send-text/status?${params.toString()}`, {
          cache: 'no-store',
          headers: currentStore?.id ? { 'x-store-id': currentStore.id } : undefined,
        });
        const data = await res.json().catch(() => ({}));
        const status = data?.message?.status as TestDeliveryStatus | undefined;
        if (!res.ok || !status) continue;

        setTestResult({
          success: status !== 'FAILED',
          status,
          dbMessageId,
          normalizedPhone,
          message: getStatusMessage(status, normalizedPhone, data?.message?.errorMessage),
        });

        if (terminalStatuses.has(status)) return;
      } catch {
        return;
      }
    }
  };

  const handleSendTest = async () => {
    const phone = normalizeTestPhone(testPhone);
    if (!phone) {
      setTestResult({
        success: false,
        message: 'Enter a WhatsApp phone number. Indian 10-digit numbers are sent as +91 automatically.',
      });
      return;
    }
    if (!formData.body.trim()) {
      setTestResult({ success: false, message: 'Add some body text first.' });
      return;
    }
    const isApprovedTemplate = editTemplate?.status === 'APPROVED';
    const missingVariables = isApprovedTemplate
      ? variables.filter(variable => !String(formData.sampleValues?.[variable] || '').trim())
      : [];
    if (missingVariables.length > 0) {
      setTestResult({
        success: false,
        message: `Add sample values for ${missingVariables.map(variable => `{{${variable}}}`).join(', ')} before sending this approved template.`,
      });
      return;
    }
    const pollToken = pollTokenRef.current + 1;
    pollTokenRef.current = pollToken;
    setSendingTest(true);
    setTestResult(null);
    try {
      const endpoint = isApprovedTemplate ? '/api/whatsapp/send-template' : '/api/whatsapp/send-text';
      const payload = isApprovedTemplate
        ? {
            templateName: formData.name,
            phoneNumber: phone,
            variables: templateVariablesForSend(),
            language: formData.language,
            mediaUrl: isMediaHeader && /^https:/i.test(headerContent) ? headerContent : undefined,
            buttonActions: Object.fromEntries(buttons.map((button, index) => [String(index), button.urlExample ?? ''])),
          }
        : { phoneNumber: phone, message: renderForTest() };
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(currentStore?.id ? { 'x-store-id': currentStore.id } : {}),
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && !data.error) {
        const normalizedPhone = String(data.phoneNumber || phone);
        const dbMessageId = typeof data.dbMessageId === 'string' ? data.dbMessageId : undefined;
        setTestResult({
          success: true,
          status: 'SENT',
          dbMessageId,
          normalizedPhone,
          message: getStatusMessage('SENT', normalizedPhone),
        });
        if (dbMessageId) {
          void pollTestStatus(dbMessageId, normalizedPhone, pollToken);
        }
      } else {
        const raw = String(data.issues?.map((item: any) => item.message + ' ' + item.action).join(' ') || data.userMessage || data.error || '');
        const message = /133010|not registered/i.test(raw)
          ? 'Your WhatsApp number is not registered for sending yet. Go to Settings > WhatsApp > Register for sending, then try again.'
          : raw || (isApprovedTemplate
            ? 'Failed to send approved template. Check that the template is approved and synced from Meta.'
            : 'Failed to send. Plain text tests work only to a number that messaged your WhatsApp in the last 24 hours.');
        setTestResult({ success: false, message });
      }
    } catch {
      setTestResult({ success: false, message: 'Failed to send test message.' });
    } finally {
      setSendingTest(false);
    }
  };

  const normalizedTestPhone = normalizeTestPhone(testPhone);
  const templateStatus = editTemplate?.status;
  const isApprovedTemplate = templateStatus === 'APPROVED';
  const isNonApprovedTemplate = Boolean(templateStatus && templateStatus !== 'APPROVED');

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-7xl w-full max-h-[90vh] relative shadow-2xl flex overflow-hidden">
        {/* Form Section */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6">
          <div>
            {/* Header */}
            <div className="relative mb-6 flex min-w-0 flex-col gap-3 border-b pb-5 sm:mb-8 sm:flex-row sm:items-center sm:justify-between sm:pb-6">
              <div>
                <h2 className="break-words text-2xl font-bold text-gray-900 sm:text-3xl">
                  {editTemplate ? 'Edit Template' : 'Create Template'}
                </h2>
                <p className="text-gray-600 mt-1">
                  {editTemplate ? 'Update your WhatsApp message template' : 'Design your WhatsApp message template'}
                </p>
              </div>
              <button
                onClick={onClose}
                className="absolute top-4 right-4 text-gray-400 hover:text-gray-600 transition-colors z-10"
                aria-label="Close"
              >
                <X className="w-6 h-6" />
              </button>
        </div>

            {/* Form */}
            <div className="space-y-8">
              {/* Template Name */}
              <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                <Label htmlFor="name" className="text-base font-semibold mb-3 block">
                  Template Name *
                </Label>
                <Input
                  id="name"
                  value={formData.name}
                  onChange={(e) => setFormData({ ...formData, name: e.target.value.toLowerCase().replace(/\s/g, '_') })}
                  placeholder="order_confirmation"
                  className="text-base"
                  disabled={editTemplate?.status === 'APPROVED'}
                />
                {errors.name && <p className="text-sm text-red-600 mt-2">{errors.name}</p>}
                <p className="text-sm text-gray-600 mt-2">Lowercase letters, numbers, and underscores only</p>
            </div>

              {/* Category & Language */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-6">
                <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                  <Label htmlFor="category" className="text-base font-semibold mb-3 block">
                    Category *
                  </Label>
                  <select
                    id="category"
                    value={formData.category}
                    onChange={(e) => setFormData({ ...formData, category: e.target.value as TemplateCategory })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-base"
                  >
                    <option value="MARKETING">🛍️ Marketing</option>
                    <option value="UTILITY">⚙️ Utility</option>
                    <option value="AUTHENTICATION">🔐 Authentication</option>
                </select>
              </div>

                <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                  <Label htmlFor="language" className="text-base font-semibold mb-3 block">
                    Language *
                  </Label>
                  <select
                    id="language"
                    value={formData.language}
                    onChange={(e) => setFormData({ ...formData, language: e.target.value })}
                    className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-base"
                  >
                    <option value="en">English</option>
                    <option value="en_US">English (US)</option>
                    <option value="hi">Hindi</option>
                    <option value="es">Spanish</option>
                    <option value="fr">French</option>
                    <option value="pt_BR">Portuguese (BR)</option>
                  </select>
              </div>
            </div>

              {/* Header Section */}
              <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                <Label className="text-base font-semibold mb-3 block">Header (Optional)</Label>
                <select
                  value={headerType}
                  onChange={(e) => { setHeaderType(e.target.value as HeaderType); setHeaderContent(''); clearHeaderFile(); setErrors(prev => ({ ...prev, header: '' })); }}
                  className="w-full px-4 py-3 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent text-base mb-4"
                >
                  <option value="NONE">None</option>
                  <option value="TEXT">📝 Text</option>
                  <option value="IMAGE">🖼️ Image</option>
                  <option value="VIDEO">🎥 Video</option>
                  <option value="DOCUMENT">📄 Document</option>
                </select>

                {headerType !== 'NONE' && (
                  <div className="space-y-3">
                    {headerType === 'TEXT' ? (
                      <div>
                        <div className="flex items-center gap-2 mb-2">
                          <Input
                            ref={headerRef}
                            value={headerContent}
                            onChange={(e) => setHeaderContent(e.target.value)}
                            placeholder="Header text (max 60 characters)"
                            maxLength={60}
                            className="flex-1 text-base"
                          />
                          <div className="relative">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => setShowHeaderEmojiPicker(!showHeaderEmojiPicker)}
                            >
                              <Smile className="w-4 h-4" />
                            </Button>
                            {showHeaderEmojiPicker && (
                              <div className="absolute right-0 top-12 z-50">
                                <EmojiPicker onEmojiClick={(emoji) => insertEmoji(emoji, 'header')} />
                              </div>
                            )}
                          </div>
                        </div>
                        <p className="text-sm text-gray-600">{headerContent.length}/60 characters</p>
                      </div>
                    ) : (
                      <div>
                        <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center">
                          <input
                            type="file"
                            accept={
                              headerType === 'IMAGE' ? 'image/jpeg,image/png' :
                              headerType === 'VIDEO' ? 'video/mp4' :
                              '.pdf'
                            }
                            onChange={handleHeaderFileUpload}
                            disabled={uploadingHeader}
                            className="hidden"
                            id="header-file"
                          />
                          <label
                            htmlFor="header-file"
                            className="cursor-pointer flex flex-col items-center gap-2"
                          >
                            {headerType === 'IMAGE' && <ImageIcon className="w-12 h-12 text-gray-400" />}
                            {headerType === 'VIDEO' && <Video className="w-12 h-12 text-gray-400" />}
                            {headerType === 'DOCUMENT' && <FileText className="w-12 h-12 text-gray-400" />}
                            <span className="text-sm text-gray-600">
                              {uploadingHeader ? 'Uploading to Meta…' : `Click to upload ${headerType === 'IMAGE' ? 'a JPG or PNG (up to 5 MB)' : headerType === 'VIDEO' ? 'an MP4 (up to 16 MB)' : 'a PDF'}`}
                            </span>
                          </label>
                        </div>
                        {headerHandle && (
                          <p className="text-sm text-green-600 mt-2">✓ {headerContent} uploaded</p>
                        )}
                        {!headerHandle && headerContent && !uploadingHeader && (
                          <p className="text-sm text-amber-700 mt-2">Upload the file again to submit a new version.</p>
                        )}
              </div>
                    )}
                    {errors.header && <p className="text-sm text-red-600">{errors.header}</p>}
                </div>
              )}
            </div>

              {/* Body Section with Formatting Toolbar */}
              <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                <Label htmlFor="body" className="text-base font-semibold mb-3 block">
                  Body Text *
                </Label>
                
                {/* Formatting Toolbar */}
                <div className="flex items-center gap-2 mb-3 p-2 bg-white rounded-lg border border-gray-300">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => insertFormatting('bold')}
                    title="Bold (*text*)"
                  >
                    <Bold className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => insertFormatting('italic')}
                    title="Italic (_text_)"
                  >
                    <Italic className="w-4 h-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => insertFormatting('code')}
                    title="Code (```text```)"
                  >
                    <Code className="w-4 h-4" />
                  </Button>
                  <div className="w-px h-6 bg-gray-300 mx-1"></div>
                  <div className="relative">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => setShowEmojiPicker(!showEmojiPicker)}
                      title="Insert Emoji"
                    >
                      <Smile className="w-4 h-4" />
                    </Button>
                    {showEmojiPicker && (
                      <div className="absolute left-0 top-12 z-50">
                        <EmojiPicker onEmojiClick={(emoji) => insertEmoji(emoji, 'body')} />
                      </div>
              )}
            </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={insertVariable}
                    title="Insert Variable"
                  >
                    <span className="text-sm font-mono">{'{{x}}'}</span>
                  </Button>
                  <div className="flex-1"></div>
                  <span className="text-xs text-gray-500">
                    {formData.body.length}/1024
                  </span>
                </div>

                <Textarea
                  ref={bodyRef}
                  id="body"
                  value={formData.body}
                  onChange={(e) => setFormData({ ...formData, body: e.target.value })}
                  placeholder="Hi {{customer_name}}, your order {{order_id}} has been confirmed."
                  rows={8}
                  className="text-base font-mono resize-none"
                  maxLength={1024}
                />
                
                <div className="flex justify-between items-center mt-2 text-sm text-gray-600">
                  <div className="flex flex-wrap gap-2">
                    <span>💡 Formatting:</span>
                    <code className="bg-white px-2 py-0.5 rounded">*bold*</code>
                    <code className="bg-white px-2 py-0.5 rounded">_italic_</code>
                    <code className="bg-white px-2 py-0.5 rounded">```code```</code>
                    <code className="bg-white px-2 py-0.5 rounded">{'{{variable}}'}</code>
                  </div>
                </div>
                {errors.body && <p className="text-sm text-red-600 mt-2">{errors.body}</p>}
            </div>

              {/* Variables Sample Values */}
            {variables.length > 0 && (
                <div className="bg-blue-50 p-6 rounded-xl border border-blue-200">
                  <Label className="text-base font-semibold mb-3 block text-blue-900">
                    Sample Values for Variables *
                  </Label>
                  <p className="text-sm text-blue-700 mb-4">
                    Provide example values for approval. These help Meta understand your template.
                  </p>
                  <div className="space-y-3">
                    {variables.map((varName, idx) => (
                      <div key={idx}>
                        <Label htmlFor={`var-${varName}`} className="text-sm font-medium mb-1 block">
                          {'{{'}{varName}{'}}'}
                        </Label>
                        <Input
                          id={`var-${varName}`}
                          value={formData.sampleValues[varName] || ''}
                          onChange={(e) => setFormData({
                            ...formData,
                            sampleValues: { ...formData.sampleValues, [varName]: e.target.value }
                          })}
                          placeholder={`Example: ${varName === 'customer_name' ? 'John Doe' : varName === 'order_id' ? 'ORD12345' : 'Sample value'}`}
                          className="text-base"
                        />
                        {errors[`var_${varName}`] && (
                          <p className="text-sm text-red-600 mt-1">{errors[`var_${varName}`]}</p>
                        )}
                    </div>
                  ))}
                </div>
              </div>
            )}

              {/* Footer */}
              <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                <Label htmlFor="footer" className="text-base font-semibold mb-3 block">
                  Footer (Optional)
                </Label>
                <div className="flex items-center gap-2">
                  <Input
                    ref={footerRef}
                    id="footer"
                    value={footer}
                    onChange={(e) => setFooter(e.target.value)}
                    placeholder="Thank you for shopping with us"
                    maxLength={60}
                    className="flex-1 text-base"
                  />
                  <div className="relative">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => setShowFooterEmojiPicker(!showFooterEmojiPicker)}
                    >
                      <Smile className="w-4 h-4" />
                    </Button>
                    {showFooterEmojiPicker && (
                      <div className="absolute right-0 top-12 z-50">
                        <EmojiPicker onEmojiClick={(emoji) => insertEmoji(emoji, 'footer')} />
                      </div>
                    )}
                  </div>
                </div>
                <p className="text-sm text-gray-600 mt-2">{footer.length}/60 characters</p>
                {errors.footer && <p className="text-sm text-red-600 mt-2">{errors.footer}</p>}
              </div>

              {/* Buttons */}
              <div className="bg-gray-50 p-6 rounded-xl border border-gray-200">
                <div className="flex items-center justify-between mb-4">
                  <Label className="text-base font-semibold">Buttons (Optional, max 3)</Label>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={addButton}
                    disabled={buttons.length >= 3}
                    className="flex items-center gap-2"
                  >
                    <Plus className="w-4 h-4" />
                    Add Button
                  </Button>
                </div>

                <div className="space-y-4">
                  {buttons.map((button, idx) => (
                    <div key={idx} className="border border-gray-300 rounded-lg p-4 bg-white">
                      <div className="flex items-start gap-3">
                        <div className="flex-1 space-y-3">
                          <select
                            value={button.type}
                            onChange={(e) => updateButton(idx, 'type', e.target.value)}
                            className="w-full px-3 py-2 border border-gray-300 rounded-lg text-base"
                          >
                            <option value="URL">🔗 Call to Action (URL)</option>
                            <option value="PHONE_NUMBER">📞 Phone Number</option>
                            <option value="QUICK_REPLY">💬 Quick Reply</option>
                          </select>

                          <Input
                            value={button.text}
                            onChange={(e) => updateButton(idx, 'text', e.target.value)}
                            placeholder="Button text (e.g., Track Order, Call Us)"
                            className="text-base"
                          />
                          {errors[`button_${idx}_text`] && (
                            <p className="text-sm text-red-600">{errors[`button_${idx}_text`]}</p>
                          )}

                          {button.type === 'URL' && (
                            <div className="space-y-3">
                              <Input
                                value={(isTaggableButton(button.url) ? button.urlExample : button.url) || ''}
                                onChange={(e) => isTaggableButton(button.url) ? setButtonLink(idx, e.target.value, true) : updateButton(idx, 'url', e.target.value)}
                                aria-label="Button link"
                                placeholder="https://yourstore.com/collections/sale"
                                className="text-base"
                              />
                              {(isTaggableButton(button.url) || !button.url?.includes('{{')) && (
                                <label className="flex items-start gap-2 text-sm text-gray-700">
                                  <input
                                    type="checkbox"
                                    className="mt-1"
                                    checked={isTaggableButton(button.url)}
                                    onChange={(e) => setButtonLink(idx, (isTaggableButton(button.url) ? button.urlExample : button.url) || '', e.target.checked)}
                                  />
                                  <span>Add UTM tags to this link <span className="block text-xs text-gray-500">Also lets you change the page for each campaign. Without it, Meta locks the link and orders can&apos;t be tracked from it.</span></span>
                                </label>
                              )}
                              {errors[`button_${idx}_url`] && (
                                <p className="text-sm text-red-600">{errors[`button_${idx}_url`]}</p>
                              )}
                              {isTaggableButton(button.url) && errors[`button_${idx}_urlExample`] && (
                                <p className="text-sm text-red-600">Enter a full link with a page, such as https://yourstore.com/collections/all.</p>
                              )}

                              {button.url?.includes('{{') && !isTaggableButton(button.url) && (
                                <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
                                  <Label
                                    htmlFor={`button-${idx}-url-example`}
                                    className="mb-1 block text-sm font-medium text-blue-900"
                                  >
                                    Full example URL for Meta approval *
                                  </Label>
                                  <Input
                                    id={`button-${idx}-url-example`}
                                    value={button.urlExample || ''}
                                    onChange={(e) => updateButton(idx, 'urlExample', e.target.value)}
                                    placeholder="https://example.com/cart"
                                    className="bg-white text-base"
                                  />
                                  <p className="mt-1 text-xs text-blue-700">
                                    Replace {'{{1}}'} with a real, non-customer example. Meta uses this URL during review.
                                  </p>
                                  {errors[`button_${idx}_urlExample`] && (
                                    <p className="mt-1 text-sm text-red-600">
                                      {errors[`button_${idx}_urlExample`]}
                                    </p>
                                  )}
                                </div>
                              )}
                            </div>
                          )}

                          {button.type === 'PHONE_NUMBER' && (
                            <div>
                              <Input
                                value={button.phoneNumber || ''}
                                onChange={(e) => updateButton(idx, 'phoneNumber', e.target.value)}
                                placeholder="+919876543210"
                                className="text-base"
                              />
                              {errors[`button_${idx}_phoneNumber`] && (
                                <p className="mt-1 text-sm text-red-600">
                                  {errors[`button_${idx}_phoneNumber`]}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() => removeButton(idx)}
                          className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {buttons.length === 0 && (
                  <p className="text-center text-gray-500 py-6 text-sm">
                    No buttons added. Click "Add Button" to create interactive buttons.
                  </p>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-4 mt-10 pt-6 border-t sticky bottom-0 bg-white">
              <Button
                onClick={handleSaveDraft}
                disabled={saving || submitting}
                variant="outline"
                size="lg"
                className="flex-1"
              >
                {saving ? 'Saving...' : editTemplate ? 'Update Draft' : 'Save as Draft'}
              </Button>

              <Button
                onClick={handleSubmitForApproval}
                disabled={saving || submitting}
                size="lg"
                className="flex-1 bg-green-600 hover:bg-green-700"
              >
                {submitting ? 'Submitting...' : 'Submit for Approval'}
              </Button>

              <Button 
                onClick={onClose} 
                variant="ghost" 
                size="lg"
              >
                Cancel
              </Button>
            </div>
            </div>
          </div>

        {/* Preview Panel */}
        <div className="hidden lg:block w-[420px] shrink-0 bg-gradient-to-br from-gray-50 to-gray-100 border-l p-6 overflow-y-auto">
          <div className="flex items-center gap-2 mb-6">
            <Eye className="w-5 h-5 text-gray-700" />
            <h3 className="font-semibold text-lg text-gray-900">Live Preview</h3>
          </div>

          <TemplatePreview
            header={headerType !== 'NONE' ? { type: headerType, content: isMediaHeader ? headerPreview || headerContent : headerContent } : undefined}
            body={formData.body}
            footer={footer}
            buttons={buttons}
            sampleValues={formData.sampleValues}
          />

          {/* Send Test Message */}
          <div className="mt-6 p-4 bg-white rounded-lg border border-gray-200">
            <h4 className="font-semibold mb-1 text-gray-900 flex items-center gap-2">
              <svg className="w-4 h-4 text-green-600" fill="currentColor" viewBox="0 0 24 24"><path d="M12 2C6.48 2 2 6.48 2 12c0 1.77.46 3.43 1.27 4.88L2 22l5.25-1.38A9.96 9.96 0 0012 22c5.52 0 10-4.48 10-10S17.52 2 12 2z"/></svg>
              Send Test Message
            </h4>
            <p className="text-xs text-gray-500 mb-3">
              {isApprovedTemplate
                ? 'Sends the approved WhatsApp template, so it can start a new conversation.'
                : 'Sends a plain-text preview only to numbers that messaged your WhatsApp in the last 24 hours.'}
            </p>
            {isNonApprovedTemplate && (
              <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-800">
                Template is {String(templateStatus).toLowerCase()}. Meta approval is required before this can be sent as a real template to any number.
              </div>
            )}
            <div className="flex gap-2">
              <Input
                type="tel"
                placeholder="7827718504 or 917827718504"
                value={testPhone}
                onChange={e => setTestPhone(e.target.value)}
                className="flex-1"
              />
              <Button
                type="button"
                onClick={handleSendTest}
                disabled={sendingTest}
                className="bg-green-600 hover:bg-green-700 text-white whitespace-nowrap"
              >
                {sendingTest ? 'Sending...' : isApprovedTemplate ? 'Send Template' : 'Send Plain Text'}
              </Button>
            </div>
            {normalizedTestPhone && (
              <p className="mt-2 text-xs text-gray-500">
                Will send to +{normalizedTestPhone}
              </p>
            )}
            {testResult && (
              <div
                className={`mt-2 text-xs rounded-md p-2 ${
                  testResult.success
                    ? testResult.status === 'SENT' || testResult.status === 'ACCEPTED'
                      ? 'bg-blue-50 text-blue-800'
                      : 'bg-green-50 text-green-800'
                    : 'bg-red-50 text-red-700'
                }`}
              >
                {testResult.message}
              </div>
            )}
          </div>

          {/* Preview Tips */}
          <div className="mt-4 p-4 bg-white rounded-lg border border-gray-200 text-sm">
            <h4 className="font-semibold mb-2 text-gray-900">Preview Tips:</h4>
            <ul className="space-y-1 text-gray-600">
              <li>• Variables shown with sample values</li>
              <li>• Formatting will render in WhatsApp</li>
              <li>• Buttons appear at the bottom</li>
              <li>• Test sends as plain text; approved templates send fully</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}


