/**
 * Contact CSV helpers shared by import (client + server) and export.
 *
 * Columns the app knows (phone, email, name, …) map to contact fields; every other column
 * becomes a custom field named `custom_<header>` (e.g. "Birthday" → custom_birthday), saved
 * in contact.customFields and registered as a CustomFieldDefinition so segments can filter on it.
 */

export const CONTACT_CSV_FIELDS = [
  { value: '', label: '-- Skip --' },
  { value: 'phone', label: 'Phone' },
  { value: 'email', label: 'Email' },
  { value: 'firstName', label: 'First Name' },
  { value: 'lastName', label: 'Last Name' },
  { value: 'name', label: 'Full Name' },
  { value: 'tags', label: 'Tags (separate with ;)' },
  { value: 'optIn', label: 'WhatsApp opt-in (yes/no)' },
  { value: 'custom', label: 'Custom field' },
] as const;

export type ContactCsvField = (typeof CONTACT_CSV_FIELDS)[number]['value'];

/** Columns in the downloadable sample, with one example row. */
export const CONTACT_CSV_TEMPLATE = {
  headers: ['phone', 'email', 'first_name', 'last_name', 'tags', 'whatsapp_opt_in', 'birthday', 'city'],
  example: ['+919876543210', 'priya@example.com', 'Priya', 'Sharma', 'vip;diwali-2026', 'yes', '1995-08-21', 'Jaipur'],
};

export function guessContactCsvField(header: string): ContactCsvField {
  const h = header.toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (!h) return '';
  if (/(phone|mobile|whatsapp_number|^tel|contact_number)/.test(h) && !h.includes('opt')) return 'phone';
  if (h === 'email' || h === 'e_mail' || h === 'email_address') return 'email';
  if (h === 'first_name' || h === 'firstname') return 'firstName';
  if (h === 'last_name' || h === 'lastname' || h === 'surname') return 'lastName';
  if (h === 'name' || h === 'full_name' || h === 'fullname' || h === 'customer_name') return 'name';
  if (h === 'tags' || h === 'tag') return 'tags';
  if (/opt_?in|consent|subscribed/.test(h)) return 'optIn';
  return 'custom';
}

/** "Date of Birth" → "custom_date_of_birth" */
export function customFieldKey(header: string): string {
  const slug = header
    .toLowerCase()
    .trim()
    .replace(/^custom_/, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 50);
  return `custom_${slug || 'field'}`;
}

/** RFC 4180-style parser: quoted fields, escaped quotes, commas/newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  const input = text.replace(/^﻿/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (inQuotes) {
      if (ch === '"' && input[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(field.trim()); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field.trim()); field = '';
      if (row.some(cell => cell !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field.trim());
  if (row.some(cell => cell !== '')) rows.push(row);
  return rows;
}

export function csvCell(value: unknown): string {
  const s = value == null ? '' : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows: unknown[][]): string {
  return rows.map(r => r.map(csvCell).join(',')).join('\r\n');
}

export function isYes(value: string | undefined | null): boolean {
  return /^(y|yes|true|1|opted[_ ]?in|subscribed)$/i.test(String(value ?? '').trim());
}
export function isNo(value: string | undefined | null): boolean {
  return /^(n|no|false|0|opted[_ ]?out|unsubscribed)$/i.test(String(value ?? '').trim());
}

export function guessCustomFieldType(values: string[]): 'TEXT' | 'NUMBER' | 'DATE' {
  const sample = values.filter(Boolean).slice(0, 25);
  if (!sample.length) return 'TEXT';
  if (sample.every(v => /^-?\d+(\.\d+)?$/.test(v))) return 'NUMBER';
  if (sample.every(v => /^\d{4}-\d{1,2}-\d{1,2}$|^\d{1,2}[/-]\d{1,2}[/-]\d{2,4}$/.test(v))) return 'DATE';
  return 'TEXT';
}
