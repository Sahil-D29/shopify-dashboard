'use client';

import { useRef, useState } from 'react';
import { Upload } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { MAX_NUMBERS } from '@/lib/campaigns/audience-definition';
import { isValidPhone, normalizePhone } from '@/lib/whatsapp/normalize-phone';

interface Sheet { name: string; columns: string[]; rows: string[][]; column: number }

const MAX_FILE = 10 * 1024 * 1024;
const entriesOf = (text: string) => text.split(/[\n\r,;\t]+/).map(entry => entry.trim()).filter(Boolean);

function read(text: string) {
  const entries = entriesOf(text);
  const valid = entries.filter(isValidPhone).map(normalizePhone);
  const unique = [...new Set(valid)];
  return { unique, invalid: entries.length - valid.length, repeated: valid.length - unique.length };
}

/** Paste numbers, or add a column of a CSV. Nothing is saved to Contacts. */
export function NumbersInput({ numbers, onChange }: { numbers: string[]; onChange: (numbers: string[]) => void }) {
  const [text, setText] = useState(() => numbers.join('\n'));
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const [error, setError] = useState<string | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { unique, invalid, repeated } = read(text);
  const tooMany = unique.length > MAX_NUMBERS;

  const update = (next: string) => {
    setText(next);
    const found = read(next).unique;
    if (found.length <= MAX_NUMBERS) onChange(found);
  };

  const open = async (chosen: File | undefined) => {
    setError(null);
    setSheet(null);
    if (!chosen) return;
    if (chosen.size > MAX_FILE) return setError('This file is larger than 10 MB. Split it into smaller files.');
    try {
      const { default: Papa } = await import('papaparse');
      const { data } = Papa.parse<string[]>(await chosen.text(), { skipEmptyLines: true });
      const width = Math.max(0, ...data.map(row => row.length));
      if (!data.length || !width) return setError('This file is empty.');
      const hasHeader = !data[0].some(cell => isValidPhone(cell));
      const rows = hasHeader ? data.slice(1) : data;
      const columns = Array.from({ length: width }, (_, i) => (hasHeader && data[0][i]?.trim()) || `Column ${i + 1}`);
      const valid = columns.map((_, i) => rows.slice(0, 500).filter(row => isValidPhone(row[i] ?? '')).length);
      const named = columns.findIndex((column, i) => /phone|mobile|whatsapp/i.test(column) && valid[i] > 0);
      const column = named >= 0 ? named : valid.indexOf(Math.max(...valid));
      if (!valid[column]) return setError('No phone numbers were found in this file. If it came from Excel, format the phone column as text first.');
      setSheet({ name: chosen.name, columns, rows, column });
    } catch {
      setError('This file could not be read. Save it as CSV and try again.');
    } finally {
      if (file.current) file.current.value = '';
    }
  };

  return (
    <div className="space-y-3">
      <Textarea aria-label="Phone numbers" value={text} onChange={event => update(event.target.value)} rows={6} placeholder={'Paste numbers, one per line or separated by commas\n98765 43210\n+91 98765 43211'} className="font-mono text-sm" />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-600" aria-live="polite">
          <strong className="text-gray-900">{unique.length.toLocaleString('en-IN')}</strong> valid
          {invalid > 0 && <span className="text-amber-700"> · {invalid.toLocaleString('en-IN')} not valid</span>}
          {repeated > 0 && <> · {repeated.toLocaleString('en-IN')} repeated</>}
        </p>
        <input ref={file} type="file" accept=".csv,text/csv,.txt" className="hidden" aria-label="CSV file" onChange={event => void open(event.target.files?.[0])} />
        <Button type="button" variant="outline" size="sm" onClick={() => file.current?.click()}><Upload className="mr-2 h-4 w-4" /> Upload CSV</Button>
      </div>
      {sheet && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 text-sm">
          <span className="max-w-[200px] truncate font-medium">{sheet.name}</span>
          <label className="flex items-center gap-2">Phone column
            <select value={sheet.column} onChange={event => setSheet({ ...sheet, column: Number(event.target.value) })} className="h-8 rounded-md border border-input bg-background px-2 text-sm">
              {sheet.columns.map((column, i) => <option key={i} value={i}>{column}</option>)}
            </select>
          </label>
          <Button type="button" size="sm" onClick={() => { update([...entriesOf(text), ...sheet.rows.map(row => (row[sheet.column] ?? '').trim()).filter(Boolean)].join('\n')); setSheet(null); }}>
            Add {sheet.rows.filter(row => (row[sheet.column] ?? '').trim()).length.toLocaleString('en-IN')} rows
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSheet(null)}>Cancel</Button>
        </div>
      )}
      {tooMany && <p role="alert" className="text-sm text-red-600">A campaign can hold up to {MAX_NUMBERS.toLocaleString('en-IN')} numbers. Remove some to continue.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <p className="text-xs text-gray-500">Only add people who agreed to get WhatsApp messages from you. Anyone who opted out is still skipped.</p>
    </div>
  );
}
