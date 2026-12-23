import { ExternalLink } from 'lucide-react';

const LISTING_URL = process.env.NEXT_PUBLIC_SHOPIFY_APP_STORE_URL || '';

/**
 * The only way a merchant connects a store: install (or open) DorZa from Shopify.
 * Shopify doesn't allow apps to ask for a store address, so there is no input here.
 */
export default function InstallFromShopify({ title = 'Connect your Shopify store' }: { title?: string }) {
  return (
    <div className="space-y-4 rounded-lg border bg-white p-5">
      <div className="space-y-1">
        <h3 className="font-semibold text-gray-900">{title}</h3>
        <p className="text-sm text-gray-600">
          Shopify connects the store and signs you in to DorZa. There is nothing to copy or type.
        </p>
      </div>
      <ol className="list-decimal space-y-1 pl-5 text-sm text-gray-700">
        <li>Sign in to the Shopify admin of the store you want to connect.</li>
        <li>
          {LISTING_URL
            ? 'Install DorZa from the Shopify App Store. If it is already installed, open Apps and select DorZa.'
            : 'Open Apps and select DorZa.'}
        </li>
        <li>Approve the permissions if Shopify asks. You return to DorZa with that store connected.</li>
      </ol>
      <a
        href={LISTING_URL || 'https://admin.shopify.com/'}
        target="_blank"
        rel="noopener noreferrer"
        className="inline-flex min-h-10 items-center justify-center gap-2 rounded-md bg-green-700 px-4 py-2 text-sm font-medium text-white hover:bg-green-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-green-700 focus-visible:ring-offset-2"
      >
        {LISTING_URL ? 'Install from Shopify' : 'Open Shopify admin'}
        <ExternalLink className="h-4 w-4" aria-hidden="true" />
      </a>
    </div>
  );
}
