'use client';

import { useState, useRef } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Upload, FileText, CheckCircle2, AlertCircle, Loader2, ArrowRight, ArrowLeft, Download } from 'lucide-react';
import { useTenant } from '@/lib/tenant/tenant-context';
import { CONTACT_CSV_FIELDS, CONTACT_CSV_TEMPLATE, customFieldKey, guessContactCsvField, parseCsv, toCsv } from '@/lib/contacts/csv';

interface ImportCSVModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImportComplete: () => void;
}

type Step = 'upload' | 'mapping' | 'importing' | 'results';

const CONTACT_FIELDS = CONTACT_CSV_FIELDS;

function downloadSampleCsv() {
  const csv = toCsv([CONTACT_CSV_TEMPLATE.headers, CONTACT_CSV_TEMPLATE.example]);
  const url = URL.createObjectURL(new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'dorza-contacts-sample.csv';
  link.click();
  URL.revokeObjectURL(url);
}

interface ImportResults {
  total: number;
  created: number;
  updated: number;
  skipped: number;
  optedIn?: number;
  customFields?: string[];
  errors: string[];
}

export default function ImportCSVModal({ open, onOpenChange, onImportComplete }: ImportCSVModalProps) {
  const [step, setStep] = useState<Step>('upload');
  const [fileName, setFileName] = useState('');
  const [csvHeaders, setCsvHeaders] = useState<string[]>([]);
  const [csvRows, setCsvRows] = useState<string[][]>([]);
  const [allRows, setAllRows] = useState<string[][]>([]);
  const [columnMapping, setColumnMapping] = useState<Record<number, string>>({});
  const [results, setResults] = useState<ImportResults | null>(null);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const { currentStore } = useTenant();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const reset = () => {
    setStep('upload');
    setFileName('');
    setCsvHeaders([]);
    setCsvRows([]);
    setAllRows([]);
    setColumnMapping({});
    setResults(null);
    setError('');
  };

  const handleClose = (open: boolean) => {
    if (!open) {
      reset();
    }
    onOpenChange(open);
  };

  const loadFile = (file: File | undefined) => {
    setError('');
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.csv')) {
      setError('Please upload a CSV file');
      return;
    }
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = event => {
      try {
        const rows = parseCsv(String(event.target?.result ?? ''));
        if (rows.length < 2) {
          setError('CSV file must have at least a header row and one data row');
          return;
        }
        const headers = rows[0];
        const dataRows = rows.slice(1);
        setCsvHeaders(headers);
        setCsvRows(dataRows.slice(0, 3));
        setAllRows(dataRows);
        // Known columns map to contact fields; any other column becomes a custom field.
        const autoMapping: Record<number, string> = {};
        const taken = new Set<string>();
        headers.forEach((header, index) => {
          const guess = guessContactCsvField(header);
          if (guess && guess !== 'custom' && taken.has(guess)) return;
          if (guess) { autoMapping[index] = guess; taken.add(guess); }
        });
        setColumnMapping(autoMapping);
        setStep('mapping');
      } catch {
        setError('Failed to parse CSV file. Please check the file format.');
      }
    };
    reader.onerror = () => setError('Failed to read file');
    reader.readAsText(file);
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    loadFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleImport = async () => {
    // Validate that phone is mapped
    const mappedFields = Object.values(columnMapping);
    if (!mappedFields.includes('phone')) {
      setError('Phone column must be mapped');
      return;
    }

    setStep('importing');
    setError('');

    try {
      const res = await fetch('/api/contacts/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(currentStore?.id ? { 'x-store-id': currentStore.id } : {}) },
        body: JSON.stringify({
          headers: csvHeaders,
          rows: allRows,
          columnMapping,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Import failed');
      }

      const data = await res.json();
      setResults(data);
      setStep('results');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed');
      setStep('mapping');
    }
  };

  const handleDone = () => {
    onImportComplete();
    handleClose(false);
  };

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Import Contacts from CSV</DialogTitle>
          <DialogDescription>
            Upload a CSV file to bulk import contacts into your contact list.
          </DialogDescription>
        </DialogHeader>

        {/* Step indicators */}
        <div className="flex items-center gap-2 py-3">
          {(['upload', 'mapping', 'results'] as const).map((s, i) => (
            <div key={s} className="flex items-center gap-2">
              {i > 0 && <div className="w-8 h-px bg-gray-300" />}
              <div
                className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-medium ${
                  step === s || (step === 'importing' && s === 'results')
                    ? 'bg-blue-600 text-white'
                    : (['results'] as string[]).includes(step) || (step === 'mapping' && s === 'upload')
                    ? 'bg-green-100 text-green-700'
                    : 'bg-gray-100 text-gray-500'
                }`}
              >
                {i + 1}
              </div>
              <span className="text-xs text-gray-600 capitalize">{s}</span>
            </div>
          ))}
        </div>

        {error && (
          <div className="flex items-center gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            {error}
          </div>
        )}

        {/* Step: Upload */}
        {step === 'upload' && (
          <div className="space-y-4">
            <div
              className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors cursor-pointer ${dragging ? 'border-blue-500 bg-blue-50' : 'border-gray-300 hover:border-blue-400'}`}
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={e => { e.preventDefault(); setDragging(false); loadFile(e.dataTransfer.files?.[0]); }}
            >
              <Upload className="w-10 h-10 text-gray-400 mx-auto mb-3" />
              <p className="text-sm font-medium text-gray-700">
                Click to upload or drag and drop
              </p>
              <p className="text-xs text-gray-500 mt-1">CSV files only</p>
              {fileName && (
                <div className="flex items-center justify-center gap-2 mt-3 text-sm text-blue-600">
                  <FileText className="w-4 h-4" />
                  {fileName}
                </div>
              )}
            </div>
            <div className="rounded-lg border bg-gray-50 p-3 text-xs text-gray-600 space-y-1.5">
              <div className="flex items-center justify-between gap-3">
                <span className="font-medium text-gray-800">Not sure about the format?</span>
                <Button type="button" variant="outline" size="sm" onClick={downloadSampleCsv}>
                  <Download className="w-3.5 h-3.5 mr-1" />
                  Download sample CSV
                </Button>
              </div>
              <p>
                <b>phone</b> is required (10-digit Indian numbers get +91 added). Optional: email, first_name,
                last_name, tags (separate with ;) and whatsapp_opt_in (yes/no).
              </p>
              <p>
                Any other column, like <b>birthday</b> or <b>city</b>, is saved as a custom field named
                {' '}<code>custom_birthday</code>, <code>custom_city</code>, which you can filter on in Segments.
              </p>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              className="hidden"
              onChange={handleFileUpload}
            />
          </div>
        )}

        {/* Step: Mapping */}
        {step === 'mapping' && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Map your CSV columns to contact fields. Preview of first {csvRows.length} rows shown below.
            </p>

            <div className="overflow-x-auto border rounded-lg">
              <table className="w-full text-sm">
                <thead>
                  <tr className="bg-gray-50 border-b">
                    {csvHeaders.map((header, colIndex) => (
                      <th key={colIndex} className="px-3 py-2 text-left">
                        <div className="space-y-1.5">
                          <span className="text-xs text-gray-500 font-normal">{header}</span>
                          {columnMapping[colIndex] === 'custom' && (
                            <span className="block text-[10px] text-blue-600 font-mono">{customFieldKey(header)}</span>
                          )}
                          <select
                            value={columnMapping[colIndex] || ''}
                            onChange={e => {
                              setColumnMapping(prev => ({
                                ...prev,
                                [colIndex]: e.target.value,
                              }));
                            }}
                            className="w-full text-xs border border-gray-300 rounded px-2 py-1 focus:ring-1 focus:ring-blue-500"
                          >
                            {CONTACT_FIELDS.map(field => (
                              <option key={field.value} value={field.value}>
                                {field.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {csvRows.map((row, rowIndex) => (
                    <tr key={rowIndex} className="border-b last:border-0">
                      {row.map((cell, cellIndex) => (
                        <td key={cellIndex} className="px-3 py-2 text-xs text-gray-600 truncate max-w-[150px]">
                          {cell || '--'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="text-xs text-gray-500">
              Total rows to import: <span className="font-medium">{allRows.length}</span>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => { reset(); }}>
                <ArrowLeft className="w-4 h-4 mr-1" />
                Back
              </Button>
              <Button onClick={handleImport} className="bg-blue-600 hover:bg-blue-700">
                Import {allRows.length} Contacts
                <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </DialogFooter>
          </div>
        )}

        {/* Step: Importing */}
        {step === 'importing' && (
          <div className="py-12 text-center space-y-4">
            <Loader2 className="w-10 h-10 animate-spin text-blue-600 mx-auto" />
            <p className="text-sm font-medium text-gray-700">Importing contacts...</p>
            <p className="text-xs text-gray-500">This may take a moment for large files.</p>
          </div>
        )}

        {/* Step: Results */}
        {step === 'results' && results && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 p-4 bg-green-50 border border-green-200 rounded-lg">
              <CheckCircle2 className="w-5 h-5 text-green-600" />
              <span className="text-sm font-medium text-green-700">Import completed successfully!</span>
            </div>
            {(results.optedIn || results.customFields?.length) ? (
              <p className="text-xs text-gray-600">
                {results.optedIn ? <>{results.optedIn} contact(s) marked WhatsApp opted in. </> : null}
                {results.customFields?.length ? <>Custom fields saved: {results.customFields.map(f => <code key={f} className="mx-0.5">{f}</code>)}</> : null}
              </p>
            ) : null}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-gray-50 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-gray-900">{results.total}</div>
                <div className="text-xs text-gray-500">Total Processed</div>
              </div>
              <div className="bg-green-50 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-green-700">{results.created}</div>
                <div className="text-xs text-green-600">Created</div>
              </div>
              <div className="bg-blue-50 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-blue-700">{results.updated}</div>
                <div className="text-xs text-blue-600">Updated</div>
              </div>
              <div className="bg-yellow-50 rounded-lg p-3 text-center">
                <div className="text-2xl font-bold text-yellow-700">{results.skipped}</div>
                <div className="text-xs text-yellow-600">Skipped</div>
              </div>
            </div>

            {results.errors.length > 0 && (
              <div className="space-y-2">
                <h4 className="text-sm font-medium text-gray-700">Errors ({results.errors.length})</h4>
                <div className="max-h-32 overflow-y-auto bg-red-50 border border-red-200 rounded-lg p-3 space-y-1">
                  {results.errors.map((err, i) => (
                    <p key={i} className="text-xs text-red-600">{err}</p>
                  ))}
                </div>
              </div>
            )}

            <DialogFooter>
              <Button onClick={handleDone} className="bg-blue-600 hover:bg-blue-700">
                Done
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
