'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTenant } from '@/lib/tenant/tenant-context';
import { FIXED_OPTIONS, type OptionKind } from '@/lib/constants/segment-fields';

export interface PickOption {
  value: string;
  label: string;
  count?: number;
}

interface SegmentOptions {
  options: (kind: OptionKind) => PickOption[];
  loading: boolean;
  error: string | null;
  /** Loads the lists the first time they are needed. */
  load: () => void;
  nameOf: (kind: OptionKind | undefined, value: string) => string;
}

const Context = createContext<SegmentOptions>({ options: () => [], loading: false, error: null, load: () => undefined, nameOf: (_, value) => value });
export const useSegmentOptions = () => useContext(Context);

export function SegmentOptionsProvider({ children }: { children: React.ReactNode }) {
  const { currentStore } = useTenant();
  const storeId = currentStore?.id;
  const [lists, setLists] = useState<Partial<Record<OptionKind, PickOption[]>>>({});
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef<string | null>(null);
  const retry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const fetchLists = useCallback(async (store: string, attempt = 0) => {
    if (attempt === 0) setLoading(true);
    setError(null);
    try {
      const response = await fetch('/api/segments/options', { headers: { 'x-store-id': store } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      if (started.current !== store) return;
      setLists(data);
      // Contacts came first; ask again once Shopify's customers have been downloaded.
      if (data.partial && attempt < 4) retry.current = setTimeout(() => void fetchLists(store, attempt + 1), 12_000);
    } catch (cause) {
      if (started.current !== store) return;
      if (attempt === 0) {
        started.current = null;
        setError(cause instanceof Error && cause.message ? cause.message : 'The list could not be loaded.');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    started.current = null;
    setLists({});
    return () => { started.current = null; clearTimeout(retry.current); };
  }, [storeId]);

  const load = useCallback(() => {
    if (!storeId || started.current === storeId) return;
    started.current = storeId;
    void fetchLists(storeId);
  }, [storeId, fetchLists]);

  const value = useMemo<SegmentOptions>(() => {
    const options = (kind: OptionKind) => FIXED_OPTIONS[kind] ?? lists[kind] ?? [];
    return {
      options, loading, error, load,
      nameOf: (kind, item) => (kind ? options(kind).find(option => option.value === item)?.label : undefined) ?? item,
    };
  }, [lists, loading, error, load]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}
