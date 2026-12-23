import type { EventSource } from '@/lib/types/event-source';
import { isEventField } from '@/lib/segments/evaluator';

export type SegmentFieldType = 'text' | 'number' | 'date' | 'tags' | 'boolean' | 'list';

export type EntityType = 'product' | 'campaign' | 'template' | 'segment' | 'journey' | 'collection' | 'country' | 'state' | 'flow' | 'agent' | 'custom_field';

export type FieldStatus = 'available' | 'coming_soon' | 'requires_app';

export interface SegmentFieldOption {
  value: string;
  label: string;
  type: SegmentFieldType;
  group: string;
  entityType?: EntityType;
  status?: FieldStatus;
  supportsSubFilters?: boolean;
  supportsTimeWindow?: boolean;
  supportsFrequency?: boolean;
  sources?: EventSource[];
  /** The store's own values to pick from (see /api/segments/options). */
  options?: OptionKind;
  /** The picker also accepts a value that is not in the list. */
  allowNew?: boolean;
}

export type OptionKind = 'tags' | 'sources' | 'cities' | 'states' | 'countries' | 'segments' | 'journeys' | 'campaigns' | 'templates' | 'flows' | 'optIn' | 'buyer';

/** Lists that never change, so they need no lookup. */
export const FIXED_OPTIONS: Partial<Record<OptionKind, Array<{ value: string; label: string }>>> = {
  optIn: [
    { value: 'OPTED_IN', label: 'Opted in' },
    { value: 'PENDING', label: 'Pending' },
    { value: 'NOT_SET', label: 'Not set' },
    { value: 'OPTED_OUT', label: 'Opted out' },
  ],
  buyer: [
    { value: 'never', label: 'Never bought' },
    { value: 'first_time', label: 'First-time buyer (1 order)' },
    { value: 'repeat', label: 'Repeat buyer (2 or more)' },
  ],
};

const FIELDS: SegmentFieldOption[] = [
  // ─── Customer Attributes ───
  { value: 'customer_name', label: 'Customer Name', type: 'text', group: 'Customer Attributes' },
  { value: 'customer_email', label: 'Email', type: 'text', group: 'Customer Attributes' },
  { value: 'customer_phone', label: 'Phone', type: 'text', group: 'Customer Attributes' },
  { value: 'customer_tags', label: 'Tags', type: 'tags', group: 'Customer Attributes', options: 'tags', allowNew: true },
  { value: 'wa_contact_source', label: 'Source', type: 'list', group: 'Customer Attributes', options: 'sources' },
  { value: 'in_segment', label: 'Belongs to Segment', type: 'list', group: 'Customer Attributes', options: 'segments' },
  { value: 'location_country', label: 'Country', type: 'list', group: 'Customer Attributes', options: 'countries', allowNew: true },
  { value: 'location_city', label: 'City', type: 'list', group: 'Customer Attributes', options: 'cities', allowNew: true },
  { value: 'location_state', label: 'State', type: 'list', group: 'Customer Attributes', options: 'states', allowNew: true },
  { value: 'location_postal_code', label: 'Postal Code', type: 'text', group: 'Customer Attributes' },
  { value: 'customer_since', label: 'Customer Since', type: 'date', group: 'Customer Attributes', supportsTimeWindow: true },
  { value: 'marketing_opt_in', label: 'Marketing Opt-in', type: 'boolean', group: 'Customer Attributes' },
  { value: 'sms_opt_in', label: 'SMS Opt-in', type: 'boolean', group: 'Customer Attributes' },
  { value: 'email_opt_in', label: 'Email Opt-in', type: 'boolean', group: 'Customer Attributes' },

  // ─── Order History ───
  { value: 'total_orders', label: 'Total Orders', type: 'number', group: 'Order History', supportsTimeWindow: true },
  { value: 'total_spent', label: 'Total Spent', type: 'number', group: 'Order History', supportsTimeWindow: true },
  { value: 'average_order_value', label: 'Average Order Value', type: 'number', group: 'Order History', supportsTimeWindow: true },
  { value: 'first_order_date', label: 'First Order Date', type: 'date', group: 'Order History', supportsTimeWindow: true },
  { value: 'last_order_date', label: 'Last Order Date', type: 'date', group: 'Order History', supportsTimeWindow: true },
  { value: 'days_since_last_order', label: 'Days Since Last Order', type: 'number', group: 'Order History' },
  { value: 'orders_in_last_x_days', label: 'Orders in Last X Days', type: 'number', group: 'Order History', supportsTimeWindow: true },
  { value: 'buyer_type', label: 'First-time or Repeat Buyer', type: 'list', group: 'Order History', options: 'buyer' },
  { value: 'total_items_purchased', label: 'Total Items Purchased', type: 'number', group: 'Order History', supportsTimeWindow: true },
  { value: 'never_ordered', label: 'Never Ordered', type: 'boolean', group: 'Order History' },
  { value: 'ordered_specific_product', label: 'Ordered Specific Product', type: 'text', group: 'Order History', entityType: 'product', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'ordered_from_collection', label: 'Ordered from Collection', type: 'text', group: 'Order History', entityType: 'collection', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },

  // ─── Advanced Order Filters ───
  { value: 'ordered_product_vendor', label: 'Ordered from Vendor', type: 'text', group: 'Advanced Orders', supportsTimeWindow: true, supportsFrequency: true },
  { value: 'ordered_product_type', label: 'Ordered Product Type', type: 'text', group: 'Advanced Orders', supportsTimeWindow: true, supportsFrequency: true },
  { value: 'order_discount_code', label: 'Discount Code Used', type: 'text', group: 'Advanced Orders', supportsTimeWindow: true, supportsFrequency: true },
  { value: 'order_shipping_method', label: 'Shipping Method', type: 'text', group: 'Advanced Orders' },
  { value: 'order_payment_method', label: 'Payment Method', type: 'text', group: 'Advanced Orders' },
  { value: 'order_fulfillment_status', label: 'Fulfillment Status', type: 'text', group: 'Advanced Orders' },
  { value: 'order_financial_status', label: 'Financial Status', type: 'text', group: 'Advanced Orders' },
  { value: 'clv_tier', label: 'CLV Tier', type: 'text', group: 'Advanced Orders' },
  { value: 'repeat_product_buyer', label: 'Repeat Product Buyer', type: 'boolean', group: 'Advanced Orders' },
  { value: 'order_currency', label: 'Order Currency', type: 'text', group: 'Advanced Orders' },

  // ─── WhatsApp Channel ───
  { value: 'wa_last_message_status', label: 'Last Message Status', type: 'text', group: 'WhatsApp Channel' },
  { value: 'wa_conversation_state', label: 'Conversation State', type: 'text', group: 'WhatsApp Channel' },
  { value: 'wa_reply_rate', label: 'Reply Rate (%)', type: 'number', group: 'WhatsApp Channel' },
  { value: 'wa_avg_response_time', label: 'Avg Response Time (min)', type: 'number', group: 'WhatsApp Channel' },
  { value: 'wa_has_active_conversation', label: 'Has Active Conversation', type: 'boolean', group: 'WhatsApp Channel' },
  { value: 'wa_message_frequency', label: 'Messages Sent Count', type: 'number', group: 'WhatsApp Channel', supportsTimeWindow: true },
  { value: 'wa_last_inbound_message', label: 'Last Inbound Message', type: 'date', group: 'WhatsApp Channel', supportsTimeWindow: true },
  { value: 'wa_last_outbound_message', label: 'Last Outbound Message', type: 'date', group: 'WhatsApp Channel', supportsTimeWindow: true },
  { value: 'wa_total_conversations', label: 'Total Conversations', type: 'number', group: 'WhatsApp Channel' },
  { value: 'wa_opted_in', label: 'Is Opted in to WhatsApp', type: 'boolean', group: 'WhatsApp Channel' },
  { value: 'wa_opt_in_status', label: 'WhatsApp Opt-in Status', type: 'list', group: 'WhatsApp Channel', options: 'optIn' },
  { value: 'wa_message_received', label: 'Sent us a WhatsApp Message', type: 'boolean', group: 'WhatsApp Channel' },
  { value: 'wa_opt_in_date', label: 'Opt-in Date', type: 'date', group: 'WhatsApp Channel', supportsTimeWindow: true },

  // ─── Campaign Performance ───
  { value: 'campaign_received_specific', label: 'Received a Campaign', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_delivered_specific', label: 'Campaign Was Delivered', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_opened_specific', label: 'Read a Campaign', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_replied_specific', label: 'Replied to a Campaign', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_failed_specific', label: 'Campaign Failed to Send', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_clicked_specific', label: 'Tapped a Quick Reply in a Campaign', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_converted_specific', label: 'Ordered from a Campaign', type: 'boolean', group: 'Campaign Performance', options: 'campaigns' },
  { value: 'campaign_total_received', label: 'Total Campaigns Received', type: 'number', group: 'Campaign Performance', supportsTimeWindow: true },
  { value: 'campaign_never_received', label: 'Never Received Any Campaign', type: 'boolean', group: 'Campaign Performance' },
  { value: 'campaign_last_received_date', label: 'Last Campaign Received', type: 'date', group: 'Campaign Performance', supportsTimeWindow: true },
  { value: 'campaign_delivery_rate', label: 'Delivery Rate (%)', type: 'number', group: 'Campaign Performance' },
  { value: 'campaign_read_rate', label: 'Read Rate (%)', type: 'number', group: 'Campaign Performance' },
  { value: 'campaign_last_converted_at', label: 'Last Conversion Date', type: 'date', group: 'Campaign Performance', supportsTimeWindow: true },

  // ─── Journey Status ───
  { value: 'journey_completed_specific', label: 'Completed a Journey', type: 'boolean', group: 'Journey Status', options: 'journeys' },
  { value: 'journey_active_in', label: 'Is in a Journey Now', type: 'boolean', group: 'Journey Status', options: 'journeys' },
  { value: 'journey_dropped_off', label: 'Dropped Off a Journey', type: 'boolean', group: 'Journey Status', options: 'journeys' },
  { value: 'journey_enrollment_count', label: 'Total Enrollments', type: 'number', group: 'Journey Status' },
  { value: 'journey_completion_rate', label: 'Completion Rate (%)', type: 'number', group: 'Journey Status' },
  { value: 'journey_enrolled_date', label: 'Enrollment Date', type: 'date', group: 'Journey Status', entityType: 'journey', supportsTimeWindow: true },
  { value: 'journey_never_enrolled', label: 'Never Enrolled', type: 'boolean', group: 'Journey Status' },
  { value: 'journey_current_node', label: 'Current Node', type: 'text', group: 'Journey Status' },

  // ─── Flow Interactions ───
  { value: 'flow_completed_specific', label: 'Completed a Form (Flow)', type: 'boolean', group: 'Flow Interactions', options: 'flows' },
  { value: 'flow_started_specific', label: 'Started a Form (Flow)', type: 'boolean', group: 'Flow Interactions', options: 'flows' },
  { value: 'flow_dropout', label: 'Dropped Off a Form (Flow)', type: 'boolean', group: 'Flow Interactions', options: 'flows' },
  { value: 'flow_response_value', label: 'Form Answer Contains', type: 'text', group: 'Flow Interactions' },
  { value: 'flow_total_completed', label: 'Total Flows Completed', type: 'number', group: 'Flow Interactions' },
  { value: 'flow_last_interaction', label: 'Last Flow Interaction', type: 'date', group: 'Flow Interactions', supportsTimeWindow: true },

  // ─── Chat & Conversations ───
  { value: 'chat_has_open_conversation', label: 'Has Open Conversation', type: 'boolean', group: 'Chat & Conversations' },
  { value: 'chat_assigned_to_agent', label: 'Assigned to Agent', type: 'text', group: 'Chat & Conversations', entityType: 'agent' },
  { value: 'chat_conversation_count', label: 'Conversation Count', type: 'number', group: 'Chat & Conversations' },
  { value: 'chat_avg_resolution_time', label: 'Avg Resolution Time (hrs)', type: 'number', group: 'Chat & Conversations' },
  { value: 'chat_last_conversation_date', label: 'Last Conversation Date', type: 'date', group: 'Chat & Conversations', supportsTimeWindow: true },
  { value: 'chat_unread_count', label: 'Unread Messages', type: 'number', group: 'Chat & Conversations' },
  { value: 'chat_last_closed_date', label: 'Last Conversation Closed', type: 'date', group: 'Chat & Conversations', supportsTimeWindow: true },

  // ─── Contact Enrichment ───
  { value: 'contact_created_date', label: 'Contact Created Date', type: 'date', group: 'Contact Enrichment', supportsTimeWindow: true },
  { value: 'contact_custom_field', label: 'Custom Field Value', type: 'text', group: 'Contact Enrichment', entityType: 'custom_field' },
  { value: 'contact_has_email', label: 'Has Email', type: 'boolean', group: 'Contact Enrichment' },
  { value: 'contact_has_shopify_link', label: 'Linked to Shopify', type: 'boolean', group: 'Contact Enrichment' },
  { value: 'contact_tags', label: 'Contact Tags', type: 'tags', group: 'Contact Enrichment', options: 'tags', allowNew: true },
  { value: 'contact_has_phone', label: 'Has Phone Number', type: 'boolean', group: 'Contact Enrichment' },

  // ─── Engagement ───
  { value: 'whatsapp_messages_received', label: 'WhatsApp Messages Received', type: 'number', group: 'Engagement', supportsTimeWindow: true },
  { value: 'whatsapp_messages_opened', label: 'WhatsApp Messages Opened', type: 'number', group: 'Engagement', supportsTimeWindow: true },
  { value: 'whatsapp_messages_clicked', label: 'WhatsApp Messages Clicked', type: 'number', group: 'Engagement', supportsTimeWindow: true },
  { value: 'last_message_sent', label: 'Last Message Sent', type: 'date', group: 'Engagement', supportsTimeWindow: true },
  { value: 'campaign_opens', label: 'Campaign Opens', type: 'number', group: 'Engagement', supportsTimeWindow: true },
  { value: 'campaign_clicks', label: 'Campaign Clicks', type: 'number', group: 'Engagement', supportsTimeWindow: true },
  { value: 'engaged_campaign_id', label: 'Engaged with Campaign', type: 'list', group: 'Engagement', options: 'campaigns' },
  { value: 'received_template', label: 'Received Template', type: 'list', group: 'Engagement', options: 'templates' },
  { value: 'accepts_marketing', label: 'Accepts Marketing', type: 'boolean', group: 'Engagement' },

  // ─── Behavioral ───
  { value: 'cart_abandonment_count', label: 'Cart Abandonment Count', type: 'number', group: 'Behavioral', supportsTimeWindow: true },
  { value: 'last_abandoned_cart_date', label: 'Last Abandoned Cart Date', type: 'date', group: 'Behavioral', supportsTimeWindow: true },
  { value: 'last_seen', label: 'Last Seen', type: 'date', group: 'Behavioral', supportsTimeWindow: true },
  { value: 'in_journey', label: 'Enrolled in Journey', type: 'list', group: 'Behavioral', options: 'journeys' },

  // ─── RFM Analysis ───
  { value: 'rfm_recency_score', label: 'RFM Recency Score', type: 'number', group: 'RFM Analysis' },
  { value: 'rfm_frequency_score', label: 'RFM Frequency Score', type: 'number', group: 'RFM Analysis' },
  { value: 'rfm_monetary_score', label: 'RFM Monetary Score', type: 'number', group: 'RFM Analysis' },

  // ─── Predictive ───
  { value: 'churn_risk', label: 'Churn Risk', type: 'number', group: 'Predictive' },
  { value: 'lifetime_value_prediction', label: 'Lifetime Value Prediction', type: 'number', group: 'Predictive' },

  // ─── Shopify Events ─── (ordered: Browse → Cart & Checkout → Order → Fulfillment → Customer → Catalog/Subscription)
  // Browse
  { value: 'event_active_on_site', label: 'Active on Site', type: 'boolean', group: 'Shopify Events', supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_product_viewed', label: 'Product Viewed', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'viewed_product', label: 'Viewed Specific Product', type: 'text', group: 'Shopify Events', entityType: 'product', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_collection_viewed', label: 'Collection Viewed', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_product_searched', label: 'Searched Product', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_product_added_to_cart', label: 'Product Added to Cart', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'added_product_to_cart', label: 'Added Specific Product to Cart', type: 'text', group: 'Shopify Events', entityType: 'product', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_product_removed_from_cart', label: 'Product Removed from Cart', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  // Cart & Checkout
  { value: 'event_cart_abandoned', label: 'Cart Abandoned', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_checkout_started', label: 'Checkout Started', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_checkout_abandoned', label: 'Checkout Abandoned', type: 'boolean', group: 'Shopify Events' },
  { value: 'event_abandoned_not_ordered', label: 'Checkout Abandoned and Not Ordered Since', type: 'boolean', group: 'Shopify Events' },
  // Order
  { value: 'event_order_created', label: 'Order Placed', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_order_paid', label: 'Order Paid', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_first_order', label: 'First Order (New Customer)', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_repeat_order', label: 'Repeat Order (Returning Customer)', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true },
  { value: 'event_order_updated', label: 'Order Updated', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_cancelled', label: 'Order Cancelled', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_refunded', label: 'Order Refunded', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_edited', label: 'Order Edited', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  { value: 'event_draft_order_created', label: 'Draft Order Created', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  // Fulfillment
  { value: 'event_order_fulfilled', label: 'Order Fulfilled', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_partially_fulfilled', label: 'Order Partially Fulfilled', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_shipped', label: 'Order Shipped', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_out_for_delivery', label: 'Out for Delivery', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  { value: 'event_order_delivered', label: 'Order Delivered', type: 'boolean', group: 'Shopify Events', supportsSubFilters: true, supportsTimeWindow: true },
  // Customer
  { value: 'event_customer_created', label: 'Customer Created', type: 'boolean', group: 'Shopify Events', supportsTimeWindow: true },
  { value: 'event_customer_updated', label: 'Customer Updated', type: 'boolean', group: 'Shopify Events', supportsTimeWindow: true },
  { value: 'event_customer_enabled', label: 'Customer Account Enabled', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  { value: 'event_marketing_consent', label: 'Marketing Consent Updated', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  // Catalog / Subscription
  { value: 'event_back_in_stock', label: 'Back in Stock', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  { value: 'event_price_drop', label: 'Price Drop', type: 'boolean', group: 'Shopify Events', status: 'coming_soon', supportsTimeWindow: true },
  { value: 'event_subscription_created', label: 'Subscription Created', type: 'boolean', group: 'Shopify Events', status: 'requires_app', supportsTimeWindow: true },
  { value: 'event_subscription_renewed', label: 'Subscription Renewed', type: 'boolean', group: 'Shopify Events', status: 'requires_app', supportsTimeWindow: true },
  { value: 'event_subscription_cancelled', label: 'Subscription Cancelled', type: 'boolean', group: 'Shopify Events', status: 'requires_app', supportsTimeWindow: true },
];

/** Every event takes a "where", a count and a time. */
export const SEGMENT_FIELD_OPTIONS: SegmentFieldOption[] = FIELDS.map(field =>
  isEventField(field.value) ? { ...field, supportsSubFilters: true, supportsTimeWindow: true, supportsFrequency: true } : field,
);

/** Shown first in the condition list. */
export const MOST_USED_FIELDS = [
  'customer_tags', 'wa_contact_source', 'event_order_created', 'event_checkout_abandoned', 'event_abandoned_not_ordered',
  'total_spent', 'wa_opt_in_status', 'campaign_opened_specific', 'location_city', 'in_segment',
];

export const SEGMENT_OPERATORS: Record<SegmentFieldType, { value: string; label: string }[]> = {
  text: [
    { value: 'contains', label: 'contains' },
    { value: 'starts_with', label: 'starts with' },
    { value: 'ends_with', label: 'ends with' },
    { value: 'equals', label: 'equals' },
    { value: 'not_equals', label: 'not equals' },
    { value: 'in', label: 'is one of' },
    { value: 'not_in', label: 'is not one of' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  number: [
    { value: 'equals', label: '=' },
    { value: 'greater_than', label: '>' },
    { value: 'less_than', label: '<' },
    { value: 'greater_than_or_equal', label: '>=' },
    { value: 'less_than_or_equal', label: '<=' },
    { value: 'between', label: 'between' },
  ],
  date: [
    { value: 'in_range', label: 'is' },
    { value: 'not_in_range', label: 'is not' },
  ],
  tags: [
    { value: 'has_any', label: 'has any of' },
    { value: 'has_all', label: 'has all of' },
    { value: 'has_none', label: 'has none of' },
    { value: 'is_empty', label: 'has no tags' },
  ],
  list: [
    { value: 'has_any', label: 'is any of' },
    { value: 'has_none', label: 'is none of' },
    { value: 'is_empty', label: 'is empty' },
    { value: 'is_not_empty', label: 'is not empty' },
  ],
  boolean: [
    { value: 'is_true', label: 'is true' },
    { value: 'is_false', label: 'is false' },
  ],
};

/** Category display order and icons (Lucide icon names) */
export const SEGMENT_FIELD_GROUPS: { name: string; icon: string }[] = [
  { name: 'Most used', icon: 'Star' },
  { name: 'Customer Attributes', icon: 'User' },
  { name: 'Order History', icon: 'ShoppingCart' },
  { name: 'Advanced Orders', icon: 'Package' },
  { name: 'WhatsApp Channel', icon: 'MessageCircle' },
  { name: 'Campaign Performance', icon: 'Target' },
  { name: 'Journey Status', icon: 'GitBranch' },
  { name: 'Flow Interactions', icon: 'Zap' },
  { name: 'Chat & Conversations', icon: 'MessageSquare' },
  { name: 'Contact Enrichment', icon: 'Contact' },
  { name: 'Engagement', icon: 'Activity' },
  { name: 'Behavioral', icon: 'MousePointer' },
  { name: 'RFM Analysis', icon: 'BarChart3' },
  { name: 'Predictive', icon: 'Brain' },
  { name: 'Shopify Events', icon: 'ShoppingBag' },
  { name: 'Custom Events', icon: 'Webhook' },
];

/** Group SEGMENT_FIELD_OPTIONS by their group property */
export function getFieldOptionsByGroup(): Record<string, SegmentFieldOption[]> {
  return SEGMENT_FIELD_OPTIONS.reduce((acc, field) => {
    if (!acc[field.group]) acc[field.group] = [];
    acc[field.group].push(field);
    return acc;
  }, {} as Record<string, SegmentFieldOption[]>);
}

export interface CustomEventDef {
  eventName: string;
  displayName: string;
  properties?: Array<{ name: string; type?: string }>;
  sources?: EventSource[];
}

/** Generate dynamic segment field options from custom event definitions */
export function getCustomEventSegmentFields(
  customEvents: CustomEventDef[]
): SegmentFieldOption[] {
  return customEvents.map((event) => ({
    value: `custom_event:${event.eventName}`,
    label: event.displayName,
    type: 'boolean' as SegmentFieldType,
    group: 'Custom Events',
    supportsSubFilters: true,
    supportsTimeWindow: true,
    supportsFrequency: true,
    sources: event.sources,
  }));
}
