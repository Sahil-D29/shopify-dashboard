export interface ShopifyProductVariant {
  id: number | string;
  price?: string | number | null;
  inventory_quantity?: number | string | null;
}

export interface ShopifyImage {
  id?: number | string;
  src?: string;
  alt?: string | null;
}

export interface ShopifyProduct {
  id: number | string;
  title: string;
  vendor?: string | null;
  product_type?: string | null;
  status?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
  tags?: string | null;
  images?: ShopifyImage[];
  /** Only the first variant; the totals below cover all of them. */
  variants?: ShopifyProductVariant[];
  variants_count?: number;
  total_inventory?: number;
  price_min?: string;
  price_max?: string;
}

export interface ShopifyProductListResponse {
  products?: ShopifyProduct[];
  lastSynced?: number;
  error?: string;
}


