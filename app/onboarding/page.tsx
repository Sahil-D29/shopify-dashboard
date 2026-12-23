'use client';

import { useState, useEffect } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Loader2, Sparkles, Store, ShoppingBag, CheckCircle2, ArrowRight, SkipForward } from 'lucide-react';
import InstallFromShopify from '@/components/shopify/InstallFromShopify';

export default function OnboardingPage() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { status } = useSession();

  // Step: 1 = brand name, 2 = connect shopify
  const [step, setStep] = useState(1);
  const [brandName, setBrandName] = useState('');
  const [loading, setLoading] = useState(false);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState('');

  // Shopify connect state
  const [shopifyConnected, setShopifyConnected] = useState(false);
  const [connectedStoreName, setConnectedStoreName] = useState('');
  const [connectedDomain, setConnectedDomain] = useState('');

  // ── Handle OAuth return ──────────────────────────────────────────────
  useEffect(() => {
    const success = searchParams.get('success');
    const storeId = searchParams.get('storeId');
    const shopDomainParam = searchParams.get('shopDomain');
    const shopName = searchParams.get('shopName');

    if (success === 'shopify_connected' && storeId) {
      setStep(2);
      setShopifyConnected(true);
      setConnectedStoreName(shopName || shopDomainParam || '');
      setConnectedDomain(shopDomainParam || '');

      // Clean URL
      const cleanUrl = new URL(window.location.href);
      cleanUrl.search = '';
      window.history.replaceState({}, '', cleanUrl.toString());
    }

    const errorParam = searchParams.get('error');
    if (errorParam) {
      setStep(2);
      setError(
        errorParam === 'shopify_oauth_failed'
          ? 'Shopify authorization was denied or failed. Please try again.'
          : errorParam === 'missing_parameters'
            ? 'Missing OAuth parameters. Please try connecting again.'
            : 'Connection failed. Please try again.',
      );
    }
  }, [searchParams]);

  // ── Check onboarding status ──────────────────────────────────────────
  useEffect(() => {
    if (status === 'unauthenticated') {
      router.replace('/auth/signin');
      return;
    }

    if (status === 'authenticated') {
      // Check onboarding status + store status in parallel
      Promise.all([
        fetch('/api/onboarding').then((r) => r.json()),
        fetch('/api/store/status').then((r) => r.json()),
      ])
        .then(([onboardingData, storeData]) => {
          if (onboardingData.onboardingComplete && storeData.connected) {
            // Fully onboarded + store connected → go to dashboard
            router.replace('/');
          } else if (onboardingData.onboardingComplete && !storeData.connected) {
            // Brand name done but no store → show step 2
            setStep(2);
            setChecking(false);
          } else if (onboardingData.onboardingComplete) {
            router.replace('/settings?setup=true');
          } else {
            setChecking(false);
          }

          // If store is already connected, reflect that
          if (storeData.connected && storeData.store) {
            setShopifyConnected(true);
            setConnectedStoreName(storeData.store.name);
            setConnectedDomain(storeData.store.domain);
          }
        })
        .catch(() => setChecking(false));
    }
  }, [status, router]);

  // ── Handle brand name submit ─────────────────────────────────────────
  const handleBrandSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = brandName.trim();

    if (trimmed.length < 2) {
      setError('Brand name must be at least 2 characters');
      return;
    }

    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/onboarding', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ brandName: trimmed }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error || 'Something went wrong');
        return;
      }

      // Move to step 2 instead of redirecting
      setStep(2);
      setError('');
    } catch {
      setError('Failed to save. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  // ── Continue to dashboard ────────────────────────────────────────────
  const handleContinue = () => {
    router.push('/');
  };

  const handleSkip = () => {
    router.push('/settings?setup=true');
  };

  // ── Loading state ────────────────────────────────────────────────────
  if (status === 'loading' || checking) {
    return (
      <div className="min-h-screen flex items-center justify-center" style={{ backgroundColor: '#FAF9F6' }}>
        <Loader2 className="h-8 w-8 animate-spin" style={{ color: '#D4A574' }} />
      </div>
    );
  }

  // ═══════════════════════════════════════════════════════════════════════
  //  RENDER
  // ═══════════════════════════════════════════════════════════════════════
  return (
    <div className="min-h-screen flex items-center justify-center p-4" style={{ backgroundColor: '#FAF9F6' }}>
      <div className="w-full max-w-md">
        {/* Step indicator */}
        <div className="flex items-center justify-center gap-3 mb-8">
          <div className="flex items-center gap-2">
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold text-white"
              style={{ backgroundColor: step >= 1 ? '#D4A574' : '#E8E4DE' }}
            >
              {step > 1 ? <CheckCircle2 className="h-5 w-5" /> : '1'}
            </div>
            <span className="text-sm font-medium" style={{ color: '#4A4139' }}>
              Brand
            </span>
          </div>
          <div className="w-8 h-px" style={{ backgroundColor: '#E8E4DE' }} />
          <div className="flex items-center gap-2">
            <div
              className="w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold"
              style={{
                backgroundColor: step >= 2 ? '#D4A574' : '#E8E4DE',
                color: step >= 2 ? '#FFFFFF' : '#8B7F76',
              }}
            >
              {shopifyConnected ? <CheckCircle2 className="h-5 w-5" /> : '2'}
            </div>
            <span className="text-sm font-medium" style={{ color: step >= 2 ? '#4A4139' : '#8B7F76' }}>
              Shopify
            </span>
          </div>
        </div>

        {/* Header */}
        <div className="text-center mb-8">
          <div
            className="inline-flex items-center justify-center w-16 h-16 rounded-2xl mb-4"
            style={{ backgroundColor: '#D4A574' }}
          >
            {step === 1 ? (
              <Store className="h-8 w-8 text-white" />
            ) : (
              <ShoppingBag className="h-8 w-8 text-white" />
            )}
          </div>
          <h1 className="text-3xl font-bold" style={{ color: '#4A4139' }}>
            {step === 1 ? 'Welcome!' : shopifyConnected ? 'Store Connected!' : 'Connect Your Store'}
          </h1>
          <p className="mt-2 text-base" style={{ color: '#8B7F76' }}>
            {step === 1
              ? "Let's get your brand set up in just a moment."
              : shopifyConnected
                ? 'Your Shopify store is ready to go.'
                : 'Connect it from your Shopify admin.'}
          </p>
        </div>

        {/* ── Step 1: Brand Name ──────────────────────────────────────── */}
        {step === 1 && (
          <div
            className="rounded-2xl border p-4 shadow-sm sm:p-8"
            style={{ backgroundColor: '#FFFFFF', borderColor: '#E8E4DE' }}
          >
            <form onSubmit={handleBrandSubmit} className="space-y-6">
              <div>
                <label
                  htmlFor="brandName"
                  className="block text-sm font-semibold mb-2"
                  style={{ color: '#4A4139' }}
                >
                  What&apos;s your brand name?
                </label>
                <input
                  id="brandName"
                  type="text"
                  value={brandName}
                  onChange={(e) => {
                    setBrandName(e.target.value);
                    if (error) setError('');
                  }}
                  placeholder="e.g., Acme Store"
                  maxLength={100}
                  autoFocus
                  className="w-full px-4 py-3 rounded-xl border text-base outline-none transition-all focus:ring-2"
                  style={{
                    borderColor: error ? '#EF4444' : '#E8E4DE',
                    color: '#4A4139',
                    backgroundColor: '#FAF9F6',
                  }}
                />
                {error && <p className="mt-2 text-sm text-red-500">{error}</p>}
              </div>

              <button
                type="submit"
                disabled={loading || brandName.trim().length < 2}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 rounded-xl text-white font-semibold text-base transition-all disabled:opacity-50 disabled:cursor-not-allowed hover:opacity-90"
                style={{ backgroundColor: '#D4A574' }}
              >
                {loading ? (
                  <>
                    <Loader2 className="h-5 w-5 animate-spin" />
                    Setting up...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-5 w-5" />
                    Continue
                  </>
                )}
              </button>
            </form>

            <p className="mt-4 text-center text-xs" style={{ color: '#8B7F76' }}>
              You can change this later in Settings
            </p>
          </div>
        )}

        {/* ── Step 2: Connect Shopify ─────────────────────────────────── */}
        {step === 2 && !shopifyConnected && (
          <div
            className="rounded-2xl border p-4 shadow-sm sm:p-8"
            style={{ backgroundColor: '#FFFFFF', borderColor: '#E8E4DE' }}
          >
            <div className="space-y-6">
              <InstallFromShopify />
              {error && <p role="alert" className="text-sm text-red-500">{error}</p>}

              {/* Skip */}
              <button
                onClick={handleSkip}
                className="w-full flex items-center justify-center gap-2 py-2 text-sm transition-colors hover:opacity-70"
                style={{ color: '#8B7F76' }}
              >
                <SkipForward className="h-4 w-4" />
                Skip for now
              </button>
            </div>
          </div>
        )}

        {/* ── Step 2: Connected Success ───────────────────────────────── */}
        {step === 2 && shopifyConnected && (
          <div
            className="rounded-2xl border p-4 shadow-sm sm:p-8"
            style={{ backgroundColor: '#FFFFFF', borderColor: '#E8E4DE' }}
          >
            <div className="space-y-6">
              {/* Success card */}
              <div className="p-5 rounded-xl border" style={{ backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' }}>
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-full flex items-center justify-center bg-green-100">
                    <CheckCircle2 className="h-7 w-7 text-green-600" />
                  </div>
                  <div>
                    <p className="font-semibold text-green-900">Successfully Connected</p>
                    <p className="text-sm text-green-700">{connectedStoreName || connectedDomain}</p>
                    {connectedDomain && connectedDomain !== connectedStoreName && (
                      <p className="text-xs text-green-600">{connectedDomain}</p>
                    )}
                  </div>
                </div>
              </div>

              {/* Continue button */}
              <button
                onClick={handleContinue}
                className="w-full flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl text-white font-semibold text-base transition-all hover:opacity-90"
                style={{ backgroundColor: '#D4A574' }}
              >
                Continue to Dashboard
                <ArrowRight className="h-5 w-5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
