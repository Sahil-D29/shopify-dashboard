import type { ConditionOperator } from '@/lib/types/segment';

export type SubFilterPropertyType = 'text' | 'number' | 'date';
export type SubFilterCategory =
  | 'order'
  | 'campaign'
  | 'journey'
  | 'flow'
  | 'product_event'
  | 'cart'
  | 'collection_event'
  | 'search_event'
  | 'universal';

export interface SubFilterProperty {
  name: string;
  label: string;
  type: SubFilterPropertyType;
  parentCategory: SubFilterCategory;
  /** API endpoint to fetch dropdown options from */
  apiEndpoint?: string;
  /** Which field in the API response to use as the option value */
  valueField?: string;
  /** Which field in the API response to display as the label */
  labelField?: string;
  /** Whether the dropdown supports search */
  searchable?: boolean;
  /** Static options (for fields with predefined values) */
  staticOptions?: { value: string; label: string }[];
}

const COLLECTION: Omit<SubFilterProperty, 'parentCategory'> = {
  name: 'collection_id',
  label: 'Collection',
  type: 'text',
  apiEndpoint: '/api/shopify/collections',
  valueField: 'id',
  labelField: 'title',
  searchable: true,
};

/** Sub-filter properties available for each parent category */
export const SUB_FILTER_PROPERTIES: SubFilterProperty[] = [
  // Order sub-filters
  {
    name: 'product_name',
    label: 'Product Name',
    type: 'text',
    parentCategory: 'order',
    apiEndpoint: '/api/shopify/products',
    valueField: 'title',
    labelField: 'title',
    searchable: true,
  },
  {
    name: 'product_price',
    label: 'Product Price',
    type: 'number',
    parentCategory: 'order',
  },
  {
    name: 'product_vendor',
    label: 'Vendor',
    type: 'text',
    parentCategory: 'order',
    apiEndpoint: '/api/shopify/vendors',
    valueField: 'name',
    labelField: 'name',
    searchable: true,
  },
  {
    name: 'product_type',
    label: 'Product Type',
    type: 'text',
    parentCategory: 'order',
    apiEndpoint: '/api/shopify/product-types',
    valueField: 'type',
    labelField: 'type',
    searchable: true,
  },
  {
    name: 'order_total',
    label: 'Order Total',
    type: 'number',
    parentCategory: 'order',
  },
  {
    name: 'discount_code',
    label: 'Discount Code',
    type: 'text',
    parentCategory: 'order',
  },
  {
    name: 'payment_type',
    label: 'Payment (COD or prepaid)',
    type: 'text',
    parentCategory: 'order',
    staticOptions: [
      { value: 'cod', label: 'Cash on delivery' },
      { value: 'prepaid', label: 'Prepaid' },
    ],
  },
  { name: 'payment_method', label: 'Payment Method', type: 'text', parentCategory: 'order' },
  { name: 'shipping_method', label: 'Shipping Method', type: 'text', parentCategory: 'order' },
  { name: 'item_count', label: 'Items in Order', type: 'number', parentCategory: 'order' },
  { ...COLLECTION, parentCategory: 'order' },
  {
    name: 'financial_status',
    label: 'Payment Status',
    type: 'text',
    parentCategory: 'order',
    staticOptions: [
      { value: 'paid', label: 'Paid' },
      { value: 'pending', label: 'Pending' },
      { value: 'partially_paid', label: 'Partially paid' },
      { value: 'refunded', label: 'Refunded' },
      { value: 'partially_refunded', label: 'Partially refunded' },
      { value: 'voided', label: 'Voided' },
    ],
  },

  // Abandoned checkout sub-filters
  { name: 'cart_value', label: 'Cart Value', type: 'number', parentCategory: 'cart' },
  {
    name: 'product_title',
    label: 'Product in Cart',
    type: 'text',
    parentCategory: 'cart',
    apiEndpoint: '/api/shopify/products',
    valueField: 'title',
    labelField: 'title',
    searchable: true,
  },
  { ...COLLECTION, parentCategory: 'cart' },
  { name: 'product_price', label: 'Product Price', type: 'number', parentCategory: 'cart' },
  { name: 'item_count', label: 'Items in Cart', type: 'number', parentCategory: 'cart' },
  {
    name: 'quantity',
    label: 'Quantity',
    type: 'number',
    parentCategory: 'order',
  },
  {
    name: 'sku',
    label: 'SKU',
    type: 'text',
    parentCategory: 'order',
  },
  {
    name: 'fulfillment_status',
    label: 'Fulfillment Status',
    type: 'text',
    parentCategory: 'order',
    staticOptions: [
      { value: 'fulfilled', label: 'Fulfilled' },
      { value: 'unfulfilled', label: 'Unfulfilled' },
      { value: 'partial', label: 'Partially Fulfilled' },
      { value: 'restocked', label: 'Restocked' },
    ],
  },

  // Campaign sub-filters
  {
    name: 'template_name',
    label: 'Template Name',
    type: 'text',
    parentCategory: 'campaign',
    apiEndpoint: '/api/whatsapp/templates',
    valueField: 'name',
    labelField: 'name',
    searchable: true,
  },
  {
    name: 'campaign_type',
    label: 'Campaign Type',
    type: 'text',
    parentCategory: 'campaign',
    staticOptions: [
      { value: 'ONE_TIME', label: 'One Time' },
      { value: 'RECURRING', label: 'Recurring' },
      { value: 'DRIP', label: 'Drip' },
      { value: 'TRIGGER_BASED', label: 'Trigger Based' },
    ],
  },
  {
    name: 'send_date',
    label: 'Send Date',
    type: 'date',
    parentCategory: 'campaign',
  },
  {
    name: 'delivery_status',
    label: 'Delivery Status',
    type: 'text',
    parentCategory: 'campaign',
    staticOptions: [
      { value: 'SENT', label: 'Sent' },
      { value: 'DELIVERED', label: 'Delivered' },
      { value: 'READ', label: 'Read' },
      { value: 'FAILED', label: 'Failed' },
      { value: 'PENDING', label: 'Pending' },
    ],
  },

  // Journey sub-filters
  {
    name: 'enrollment_date',
    label: 'Enrollment Date',
    type: 'date',
    parentCategory: 'journey',
  },
  {
    name: 'completion_date',
    label: 'Completion Date',
    type: 'date',
    parentCategory: 'journey',
  },
  {
    name: 'current_node',
    label: 'Current Node',
    type: 'text',
    parentCategory: 'journey',
  },
  {
    name: 'journey_status',
    label: 'Status',
    type: 'text',
    parentCategory: 'journey',
    staticOptions: [
      { value: 'ACTIVE', label: 'Active' },
      { value: 'COMPLETED', label: 'Completed' },
      { value: 'FAILED', label: 'Failed' },
      { value: 'SUPPRESSED', label: 'Not messaged' },
    ],
  },

  // Flow sub-filters
  {
    name: 'response_value',
    label: 'Response Value',
    type: 'text',
    parentCategory: 'flow',
  },
  {
    name: 'completion_date',
    label: 'Completion Date',
    type: 'date',
    parentCategory: 'flow',
  },

  // Product-event sub-filters (Product Viewed / Added to Cart / Viewed Specific Product)
  {
    name: 'product_title',
    label: 'Product Title',
    type: 'text',
    parentCategory: 'product_event',
    apiEndpoint: '/api/shopify/products',
    valueField: 'title',
    labelField: 'title',
    searchable: true,
  },
  {
    name: 'product_tags',
    label: 'Product Tags',
    type: 'text',
    parentCategory: 'product_event',
    apiEndpoint: '/api/shopify/tags',
    valueField: 'tag',
    labelField: 'tag',
    searchable: true,
  },
  {
    name: 'product_type',
    label: 'Product Type',
    type: 'text',
    parentCategory: 'product_event',
    apiEndpoint: '/api/shopify/product-types',
    valueField: 'type',
    labelField: 'type',
    searchable: true,
  },
  {
    name: 'vendor',
    label: 'Vendor',
    type: 'text',
    parentCategory: 'product_event',
    apiEndpoint: '/api/shopify/vendors',
    valueField: 'name',
    labelField: 'name',
    searchable: true,
  },
  {
    name: 'product_price',
    label: 'Product Price',
    type: 'number',
    parentCategory: 'product_event',
  },

  { ...COLLECTION, parentCategory: 'product_event' },

  // Collection-event sub-filters (Collection Viewed)
  {
    name: 'collection_title',
    label: 'Collection Title',
    type: 'text',
    parentCategory: 'collection_event',
    apiEndpoint: '/api/shopify/collections',
    valueField: 'title',
    labelField: 'title',
    searchable: true,
  },

  // Search-event sub-filters (Searched Product)
  {
    name: 'search_term',
    label: 'Search Term',
    type: 'text',
    parentCategory: 'search_event',
  },

  // Universal sub-filters (available on ALL conditions)
  { name: 'value', label: 'Value', type: 'text', parentCategory: 'universal' },
  { name: 'count', label: 'Count', type: 'number', parentCategory: 'universal' },
  { name: 'date_range', label: 'Date Range', type: 'date', parentCategory: 'universal' },
  {
    name: 'tag',
    label: 'Tag',
    type: 'text',
    parentCategory: 'universal',
    apiEndpoint: '/api/shopify/customer-tags',
    valueField: 'tag',
    labelField: 'tag',
    searchable: true,
  },
  { name: 'source', label: 'Source', type: 'text', parentCategory: 'universal' },
];

/** Map parent field names to their sub-filter category */
export const UNIVERSAL_SUB_FILTER_PROPERTIES: SubFilterProperty[] =
  SUB_FILTER_PROPERTIES.filter(p => p.parentCategory === 'universal');

export const FIELD_TO_SUBFILTER_CATEGORY: Record<string, SubFilterCategory> = {
  // Order fields
  ordered_specific_product: 'order',
  ordered_from_collection: 'order',
  ordered_product_vendor: 'order',
  ordered_product_type: 'order',
  order_discount_code: 'order',
  order_shipping_method: 'order',
  order_payment_method: 'order',
  // Campaign fields
  campaign_received_specific: 'campaign',
  campaign_opened_specific: 'campaign',
  campaign_clicked_specific: 'campaign',
  campaign_converted_specific: 'campaign',
  campaign_delivered_specific: 'campaign',
  campaign_replied_specific: 'campaign',
  campaign_failed_specific: 'campaign',
  // Journey fields
  journey_completed_specific: 'journey',
  journey_active_in: 'journey',
  journey_dropped_off: 'journey',
  // Flow fields
  flow_completed_specific: 'flow',
  flow_started_specific: 'flow',
  flow_dropout: 'flow',
  // Shopify storefront product events
  event_product_viewed: 'product_event',
  viewed_product: 'product_event',
  event_product_added_to_cart: 'product_event',
  added_product_to_cart: 'product_event',
  event_product_removed_from_cart: 'product_event',
  // Shopify cart & checkout events (abandoned items → product props)
  event_cart_abandoned: 'cart',
  event_checkout_started: 'cart',
  event_checkout_abandoned: 'cart',
  event_abandoned_not_ordered: 'cart',
  // Shopify order + fulfillment events (line-item backed — same shape as order sub-filters)
  event_order_created: 'order',
  event_order_paid: 'order',
  event_first_order: 'order',
  event_repeat_order: 'order',
  event_order_updated: 'order',
  event_order_cancelled: 'order',
  event_order_refunded: 'order',
  event_order_fulfilled: 'order',
  event_order_partially_fulfilled: 'order',
  event_order_shipped: 'order',
  event_out_for_delivery: 'order',
  event_order_delivered: 'order',
  // Shopify storefront collection events
  event_collection_viewed: 'collection_event',
  // Shopify storefront search events
  event_product_searched: 'search_event',
};

/** Get available sub-filter properties for a given parent field */
export function getSubFilterProperties(parentField: string): SubFilterProperty[] {
  const category = FIELD_TO_SUBFILTER_CATEGORY[parentField];
  if (!category) return [];
  return SUB_FILTER_PROPERTIES.filter(p => p.parentCategory === category);
}

/** Get operators available for a sub-filter property type */
export function getSubFilterOperators(type: SubFilterPropertyType): { value: string; label: string }[] {
  switch (type) {
    case 'text':
      return [
        { value: 'equals', label: 'equals' },
        { value: 'not_equals', label: 'not equals' },
        { value: 'contains', label: 'contains' },
        { value: 'not_contains', label: 'does not contain' },
        { value: 'starts_with', label: 'starts with' },
        { value: 'is_empty', label: 'is empty' },
        { value: 'is_not_empty', label: 'is not empty' },
      ];
    case 'number':
      return [
        { value: 'equals', label: '=' },
        { value: 'greater_than', label: '>' },
        { value: 'less_than', label: '<' },
        { value: 'greater_than_or_equal', label: '>=' },
        { value: 'less_than_or_equal', label: '<=' },
        { value: 'between', label: 'between' },
      ];
    case 'date':
      return [
        { value: 'in_last_days', label: 'in last X days' },
        { value: 'after_date', label: 'after date' },
        { value: 'before_date', label: 'before date' },
      ];
  }
}
