'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import ContactsTable, { type Contact } from '@/components/contacts/ContactsTable';
import ContactForm, { type ContactFormData } from '@/components/contacts/ContactForm';
import ImportCSVModal from '@/components/contacts/ImportCSVModal';
import {
  Plus,
  Search,
  Upload,
  RefreshCw,
  Users,
  UserCheck,
  UserX,
  Clock,
  Tag,
  Trash2,
  UserMinus,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useTenant } from '@/lib/tenant/tenant-context';
import { PageActions, PageContainer, PageHeader } from '@/components/layout/PageLayout';

const PAGE_SIZE = 25;

export default function ContactsPage() {
  const router = useRouter();
  const { currentStore } = useTenant();

  // Data state
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [serverStats, setServerStats] = useState<{ total: number; optedIn: number; optedOut: number; pending: number } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [optInFilter, setOptInFilter] = useState('ALL');
  const [page, setPage] = useState(1);

  // Selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // "All pages" belongs to one exact selection, so any change to the selection turns it off.
  const [allPagesFor, setAllPagesFor] = useState<Set<string> | null>(null);
  const allPagesSelected = selectedIds.size > 0 && allPagesFor === selectedIds;
  const selectedCount = allPagesSelected ? totalCount : selectedIds.size;

  // Modals
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [showImportCSV, setShowImportCSV] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [bulkRunning, setBulkRunning] = useState(false);
  const [exporting, setExporting] = useState<'all' | 'selected' | null>(null);

  const searchTimeout = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const latestLoad = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const loadContacts = useCallback(async () => {
    // Only the newest request may update the page; a slower older one has the wrong filters.
    const load = ++latestLoad.current;
    const isCurrent = () => isMountedRef.current && load === latestLoad.current;
    try {
      setLoading(true);
      const params = new URLSearchParams();
      params.set('page', page.toString());
      params.set('limit', PAGE_SIZE.toString());
      if (searchQuery) params.set('search', searchQuery);
      if (sourceFilter !== 'ALL') params.set('source', sourceFilter);
      if (optInFilter !== 'ALL') params.set('optInStatus', optInFilter);

      const fetchHeaders: Record<string, string> = {};
      if (currentStore?.id) fetchHeaders['x-store-id'] = currentStore.id;
      const res = await fetch(`/api/contacts?${params.toString()}`, {
        credentials: 'include',
        headers: fetchHeaders,
      });
      if (!res.ok) throw new Error('Failed to load contacts');

      const data = await res.json();
      if (!isCurrent()) return;

      setContacts(data.contacts || []);
      setTotalCount(data.pagination?.total || data.total || 0);
      if (data.stats) {
        setServerStats(data.stats);
      }
    } catch (error) {
      console.error('Failed to load contacts:', error);
      if (isCurrent()) {
        setContacts([]);
        setTotalCount(0);
      }
    } finally {
      if (isCurrent()) {
        setLoading(false);
      }
    }
  }, [page, searchQuery, sourceFilter, optInFilter, currentStore?.id]);

  useEffect(() => {
    loadContacts();
  }, [loadContacts]);

  useEffect(() => {
    setSelectedIds(new Set());
    setPage(1);
  }, [currentStore?.id]);

  // Export as CSV: all contacts matching the current filters, or only the selected ones.
  const handleExport = async (scope: 'all' | 'selected') => {
    setExporting(scope);
    try {
      const headers: Record<string, string> = {};
      if (currentStore?.id) headers['x-store-id'] = currentStore.id;
      let res: Response;
      if (scope === 'selected') {
        res = await fetch('/api/contacts/export', {
          method: 'POST',
          credentials: 'include',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: Array.from(selectedIds) }),
        });
      } else {
        const params = new URLSearchParams();
        if (searchQuery) params.set('search', searchQuery);
        if (sourceFilter !== 'ALL') params.set('source', sourceFilter);
        if (optInFilter !== 'ALL') params.set('optInStatus', optInFilter);
        res = await fetch(`/api/contacts/export?${params.toString()}`, { credentials: 'include', headers });
      }
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Export failed');
      }
      const blob = await res.blob();
      const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'contacts.csv';
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
      toast.success(scope === 'selected' ? `Exported ${selectedIds.size} contact(s)` : 'Contacts exported');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Export failed');
    } finally {
      setExporting(null);
    }
  };

  // Debounced search
  const handleSearchChange = (value: string) => {
    if (searchTimeout.current) clearTimeout(searchTimeout.current);
    searchTimeout.current = setTimeout(() => {
      setSearchQuery(value);
      setPage(1);
      setSelectedIds(new Set());
    }, 300);
  };

  const handleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === contacts.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(contacts.map(c => c.id)));
    }
  };

  const handleSelectAllPages = () => {
    const ids = new Set(contacts.map(c => c.id));
    setSelectedIds(ids);
    setAllPagesFor(ids);
  };

  const handleAddContact = async (data: ContactFormData) => {
    setIsSubmitting(true);
    try {
      const postHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentStore?.id) postHeaders['x-store-id'] = currentStore.id;
      const res = await fetch('/api/contacts', {
        method: 'POST',
        credentials: 'include',
        headers: postHeaders,
        body: JSON.stringify(data),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to add contact');
      }
      setShowAddDialog(false);
      loadContacts();
    } catch (error) {
      console.error('Failed to add contact:', error);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSyncShopify = async () => {
    setSyncing(true);
    try {
      const syncHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentStore?.id) syncHeaders['x-store-id'] = currentStore.id;
      const res = await fetch('/api/contacts/sync-shopify', {
        method: 'POST',
        credentials: 'include',
        headers: syncHeaders,
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(result.error || 'Sync failed');
      if (result.message) alert(result.message);
      loadContacts();
    } catch (error) {
      console.error('Failed to sync Shopify contacts:', error);
      alert(`Shopify sync failed: ${error instanceof Error ? error.message : 'please try again'}`);
    } finally {
      setSyncing(false);
    }
  };

  // Bulk actions, on the ticked contacts or on every contact matching the filters
  const runBulk = async (action: 'delete' | 'opt_in' | 'opt_out' | 'tag', done: string, tag?: string) => {
    setBulkRunning(true);
    try {
      const bulkHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (currentStore?.id) bulkHeaders['x-store-id'] = currentStore.id;
      const target = allPagesSelected
        ? { filters: { search: searchQuery, source: sourceFilter, optInStatus: optInFilter }, expectedCount: totalCount }
        : { contactIds: Array.from(selectedIds) };
      const res = await fetch('/api/contacts/bulk', {
        method: 'POST',
        credentials: 'include',
        headers: bulkHeaders,
        body: JSON.stringify({ action, tag, ...target }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the contacts');
      const skipped = data.skipped ? `, ${data.skipped.toLocaleString()} skipped without a valid phone number` : '';
      toast.success(`${data.updated.toLocaleString()} contact(s) ${done}${skipped}`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the contacts');
    } finally {
      setBulkRunning(false);
      setSelectedIds(new Set());
      loadContacts();
    }
  };

  const handleBulkDelete = () => {
    const count = selectedCount.toLocaleString();
    if (allPagesSelected) {
      const typed = prompt(`This permanently deletes ${count} contacts on all pages, with their chats. Type DELETE to continue.`);
      if (typed?.trim() !== 'DELETE') return;
    } else if (!confirm(`Are you sure you want to delete ${count} contact(s)?`)) return;
    runBulk('delete', 'deleted');
  };

  const handleBulkConsent = (action: 'opt_in' | 'opt_out') => {
    const count = selectedCount.toLocaleString();
    if (action === 'opt_in') {
      const optedOut = allPagesSelected
        ? serverStats?.optedOut ?? 0
        : contacts.filter(c => selectedIds.has(c.id) && c.optInStatus === 'OPTED_OUT').length;
      const warning = optedOut ? `\n\n${optedOut.toLocaleString()} of them opted out earlier.` : '';
      if (!confirm(`Mark ${count} contact(s) as opted in? Only do this if they agreed to get WhatsApp messages from you.${warning}`)) return;
    } else if (allPagesSelected && !confirm(`Mark all ${count} contacts as opted out? They will stop getting WhatsApp messages from you.`)) return;
    runBulk(action, action === 'opt_in' ? 'marked as opted in' : 'marked as opted out');
  };

  const handleBulkTag = () => {
    const tag = prompt(`Enter a tag to add to ${selectedCount.toLocaleString()} contact(s):`)?.trim();
    if (tag) runBulk('tag', `tagged "${tag}"`, tag);
  };

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);

  // Stats — use server-side counts when available, fallback to page-level filter
  const stats = serverStats || {
    total: totalCount,
    optedIn: contacts.filter(c => c.optInStatus === 'OPTED_IN').length,
    optedOut: contacts.filter(c => c.optInStatus === 'OPTED_OUT').length,
    pending: contacts.filter(c => c.optInStatus === 'PENDING').length,
  };

  return (
    <PageContainer className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
        <PageHeader
          title="Contacts"
          description="Manage your WhatsApp contacts, import from CSV, or sync from Shopify"
          actions={
          <PageActions>
            <Button
              onClick={handleSyncShopify}
              variant="outline"
              disabled={syncing}
              className="w-full whitespace-nowrap min-[475px]:w-auto"
            >
              <RefreshCw className={`w-4 h-4 mr-2 ${syncing ? 'animate-spin' : ''}`} />
              {syncing ? 'Syncing...' : 'Sync Shopify'}
            </Button>
            <Button
              onClick={() => handleExport('all')}
              variant="outline"
              disabled={exporting !== null}
              className="w-full whitespace-nowrap min-[475px]:w-auto"
              title={sourceFilter !== 'ALL' || optInFilter !== 'ALL' || searchQuery ? 'Exports every contact matching the current filters' : 'Exports every contact'}
            >
              {exporting === 'all' ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Download className="w-4 h-4 mr-2" />}
              Export All
            </Button>
            <Button
              onClick={() => setShowImportCSV(true)}
              variant="outline"
              className="w-full whitespace-nowrap min-[475px]:w-auto"
            >
              <Upload className="w-4 h-4 mr-2" />
              Import CSV
            </Button>
            <Button
              onClick={() => setShowAddDialog(true)}
              className="w-full whitespace-nowrap bg-blue-600 hover:bg-blue-700 min-[475px]:w-auto"
            >
              <Plus className="w-4 h-4 mr-2" />
              Add Contact
            </Button>
          </PageActions>
          }
        />
      </div>

      {/* Stats Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 sm:gap-6">
        <div className="rounded-xl bg-gradient-to-br from-blue-500 to-blue-600 p-5 text-white shadow-lg sm:p-6">
          <div className="flex items-center justify-between mb-2">
            <Users className="w-8 h-8 opacity-80" />
          </div>
          <div className="text-3xl font-bold">{stats.total.toLocaleString()}</div>
          <div className="text-sm opacity-90">Total Contacts</div>
        </div>

        <div className="rounded-xl bg-gradient-to-br from-green-500 to-green-600 p-5 text-white shadow-lg sm:p-6">
          <div className="flex items-center justify-between mb-2">
            <UserCheck className="w-8 h-8 opacity-80" />
          </div>
          <div className="text-3xl font-bold">{stats.optedIn.toLocaleString()}</div>
          <div className="text-sm opacity-90">Opted In</div>
        </div>

        <div className="rounded-xl bg-gradient-to-br from-red-500 to-red-600 p-5 text-white shadow-lg sm:p-6">
          <div className="flex items-center justify-between mb-2">
            <UserX className="w-8 h-8 opacity-80" />
          </div>
          <div className="text-3xl font-bold">{stats.optedOut.toLocaleString()}</div>
          <div className="text-sm opacity-90">Opted Out</div>
        </div>

        <div className="rounded-xl bg-gradient-to-br from-yellow-500 to-yellow-600 p-5 text-white shadow-lg sm:p-6">
          <div className="flex items-center justify-between mb-2">
            <Clock className="w-8 h-8 opacity-80" />
          </div>
          <div className="text-3xl font-bold">{stats.pending.toLocaleString()}</div>
          <div className="text-sm opacity-90">Pending</div>
        </div>
      </div>

      {/* Filters */}
      <div className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
          {/* Search */}
          <div className="md:col-span-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
              <Input
                placeholder="Search by name, phone, or email..."
                onChange={e => handleSearchChange(e.target.value)}
                className="pl-10 h-11"
              />
            </div>
          </div>

          {/* Source Filter */}
          <div>
            <select
              value={sourceFilter}
              onChange={e => {
                setSourceFilter(e.target.value);
                setPage(1);
                setSelectedIds(new Set());
              }}
              className="w-full h-11 px-4 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            >
              <option value="ALL">All Sources</option>
              <option value="SHOPIFY">Shopify</option>
              <option value="CSV_IMPORT">CSV Import</option>
              <option value="MANUAL">Manual</option>
              <option value="WHATSAPP_INBOUND">WhatsApp</option>
              <option value="WEBHOOK">Webhook</option>
            </select>
          </div>

          {/* Opt-in Filter */}
          <div>
            <select
              value={optInFilter}
              onChange={e => {
                setOptInFilter(e.target.value);
                setPage(1);
                setSelectedIds(new Set());
              }}
              className="w-full h-11 px-4 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent"
            >
              <option value="ALL">All Opt-in Status</option>
              <option value="OPTED_IN">Opted In</option>
              <option value="OPTED_OUT">Opted Out</option>
              <option value="PENDING">Pending</option>
              <option value="NOT_SET">Not set</option>
            </select>
          </div>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-col gap-3 rounded-xl border border-blue-200 bg-blue-50 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm font-medium text-blue-700">
            <span>
              {bulkRunning && <Loader2 className="mr-1 inline h-4 w-4 animate-spin" />}
              {allPagesSelected ? 'All ' : ''}{selectedCount.toLocaleString()} contact{selectedCount > 1 ? 's' : ''} selected{allPagesSelected ? ' on all pages' : ''}
            </span>
            {!allPagesSelected && totalCount > contacts.length && (
              <button type="button" onClick={handleSelectAllPages} disabled={bulkRunning} className="font-semibold underline hover:text-blue-900">
                Select all {totalCount.toLocaleString()} contacts
              </button>
            )}
            <button type="button" onClick={() => setSelectedIds(new Set())} disabled={bulkRunning} className="text-gray-600 underline hover:text-gray-900">
              Clear
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => handleExport(allPagesSelected ? 'all' : 'selected')} disabled={exporting !== null}>
              {exporting === 'selected' ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : <Download className="w-4 h-4 mr-1" />}
              Export
            </Button>
            <Button variant="outline" size="sm" onClick={handleBulkTag} disabled={bulkRunning}>
              <Tag className="w-4 h-4 mr-1" />
              Tag
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleBulkConsent('opt_in')} disabled={bulkRunning}>
              <UserCheck className="w-4 h-4 mr-1" />
              Opt In
            </Button>
            <Button variant="outline" size="sm" onClick={() => handleBulkConsent('opt_out')} disabled={bulkRunning}>
              <UserMinus className="w-4 h-4 mr-1" />
              Opt Out
            </Button>
            <Button variant="outline" size="sm" onClick={handleBulkDelete} disabled={bulkRunning} className="text-red-600 hover:text-red-700 border-red-200 hover:bg-red-50">
              <Trash2 className="w-4 h-4 mr-1" />
              Delete
            </Button>
          </div>
        </div>
      )}

      {/* Contacts Table */}
      <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
        {loading ? (
          <div className="p-6">
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map(i => (
                <div key={i} className="h-14 bg-gray-100 rounded-lg animate-pulse" />
              ))}
            </div>
          </div>
        ) : contacts.length === 0 ? (
          <div className="text-center py-16 px-6">
            <Users className="w-16 h-16 text-gray-300 mx-auto mb-4" />
            <h3 className="text-xl font-semibold text-gray-900 mb-2">
              {searchQuery || sourceFilter !== 'ALL' || optInFilter !== 'ALL'
                ? 'No contacts match your filters'
                : 'No contacts yet'}
            </h3>
            <p className="text-gray-600 mb-6">
              {searchQuery || sourceFilter !== 'ALL' || optInFilter !== 'ALL'
                ? 'Try adjusting your search or filters'
                : 'Add contacts manually, import from CSV, or sync from Shopify'}
            </p>
            {!searchQuery && sourceFilter === 'ALL' && optInFilter === 'ALL' && (
              <div className="flex justify-center gap-3">
                <Button variant="outline" onClick={() => setShowImportCSV(true)}>
                  <Upload className="w-4 h-4 mr-2" />
                  Import CSV
                </Button>
                <Button onClick={() => setShowAddDialog(true)} className="bg-blue-600 hover:bg-blue-700">
                  <Plus className="w-4 h-4 mr-2" />
                  Add Contact
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div>
            <ContactsTable
              contacts={contacts}
              selectedIds={selectedIds}
              onSelect={handleSelect}
              onSelectAll={handleSelectAll}
            />

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex flex-col gap-3 border-t border-gray-200 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                <p className="text-center text-sm text-gray-600 sm:text-left">
                  Showing {(page - 1) * PAGE_SIZE + 1} to {Math.min(page * PAGE_SIZE, totalCount)} of {totalCount} contacts
                </p>
                <div className="flex items-center justify-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => {
                      setPage(p => p - 1);
                      setSelectedIds(new Set());
                    }}
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </Button>
                  <span className="text-sm text-gray-700 px-2">
                    Page {page} of {totalPages}
                  </span>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages}
                    onClick={() => {
                      setPage(p => p + 1);
                      setSelectedIds(new Set());
                    }}
                  >
                    <ChevronRight className="w-4 h-4" />
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Add Contact Dialog */}
      <Dialog open={showAddDialog} onOpenChange={setShowAddDialog}>
        <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add New Contact</DialogTitle>
            <DialogDescription>
              Add a new contact to your WhatsApp contact list.
            </DialogDescription>
          </DialogHeader>
          <ContactForm
            onSubmit={handleAddContact}
            onCancel={() => setShowAddDialog(false)}
            isSubmitting={isSubmitting}
          />
        </DialogContent>
      </Dialog>

      {/* Import CSV Modal */}
      <ImportCSVModal
        open={showImportCSV}
        onOpenChange={setShowImportCSV}
        onImportComplete={() => loadContacts()}
      />
    </PageContainer>
  );
}
