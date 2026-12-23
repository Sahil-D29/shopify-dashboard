# Customer Segments — Architecture & Gotchas

> Living doc for the segment builder + evaluation engine. Read this before touching
> anything under `app/segments`, `app/api/segments`, `lib/segments`, or
> `lib/utils/segment-stats.ts`. Last major rework: unified builder + Contact-centric
> resolution (see "History" at the bottom).

## TL;DR mental model

- A **Segment** = a name + `filters` JSON on the `Segment` Prisma row. `filters.conditionGroups`
  is the real definition: `[{ id, groupOperator: 'AND'|'OR', joinOperator?, conditions: [...] }]`. Groups join with AND unless `groups[1].joinOperator` is `'OR'`.
- A **condition** = `{ field, operator, value, subFilters?, subFilterOperator?, timeWindow?, frequency? }`.
- The **audience** a segment resolves over is **Contacts ⋃ Shopify customers, deduplicated** —
  NOT just the Shopify customer list. This is the most important thing to understand (see below).
- One matcher — `matchPeople()` in `lib/utils/segment-stats.ts`. `calculateSegmentStats()` wraps it
  for the segment pages, `customerInSegment()` for journeys, and `resolveCampaignAudience()`
  (`lib/campaigns/resolve-audience.ts`) for campaigns.
- **A load that fails is an error, never a smaller count.** Campaigns are sent to these lists.

## Audience model (READ THIS)

The store's messageable audience is **Contacts** (`prisma.contact`), which include people from
webhooks / other sources that are **not** Shopify customers (`shopifyCustomerId: null`).
Custom/storefront events are keyed to `Contact.id` for those people.

`loadPeople(storeId, client, { needShopify })` in `lib/segments/data.ts`:
1. Downloads Shopify customers when needed (shared for 2 minutes; `fresh` shares only the last 15 s).
2. Loads all Contacts and merges them (`mergePeople`): Shopify id → phone → email. **Two different
   numbers stay two people**, even when a family shares an email.
3. Each person keeps every id in `__eventKeys`, and `__contact` has the contact's own details.

Records (orders, carts, messages, events) are indexed by any id (`personKeys`), so they attach to
the merged person. **Orders are matched by Shopify customer id**: this store's orders have no email.
Abandoned checkouts are Shiprocket's `abandoned_cart` events plus Shopify checkouts.

`needsShopifyCustomers(groups)`: contact/custom-event/engagement conditions skip the Shopify fetch.

## Conditions

- Event fields (`isEventField`, table `EVENT_FIELDS`) use `is_true` / `is_false` = **Did / Did not**,
  plus `subFilters` (where), `frequency` (count) and `timeWindow` (when). *Did not* is the exact
  opposite of *Did*. Orders are counted as orders, not products.
- Time ranges live in `lib/segments/time-range.ts` (India time); date fields use `in_range` /
  `not_in_range`. Older operators such as `in_last_days` and `contains` still work.
- `incompleteCondition()` refuses blank values and filters. Never skip one: it widens the audience.
- Pickers get the store's own tags, sources and places from `GET /api/segments/options`.

## Campaign audiences

`Campaign.audience` (`lib/campaigns/audience-definition.ts`) = include (segments, conditions, pasted
numbers; any/all), exclude, `limit` + `seed`, `notInCampaignIds`. `null` = an older campaign: people
in **all** of `segmentIds`. The count, the people list and the worker all use
`resolveCampaignAudience()`; exclusions also match by phone number, and anything that can't be
worked out stops the send. "Send to the rest" is `POST /api/campaigns/[id]/duplicate` with `{ rest: true }`.

## Custom events (webhook / external data) — how they resolve

- Custom event DATA lives in the `storefront_events` table, `eventType` = the **raw** event name
  (e.g. `hiu_tagged`, `product_view`, `addtocart`), `customerId` = `Contact.id` (or Shopify id),
  `metadata` = JSON props (e.g. `cart_value`, `product_categories`, `location`). NOTE: the in-app
  events API (`processCustomEvent`) writes `custom:<name>`; the webhook/external path writes the
  raw name. **Match both.**
- Custom event DEFINITIONS live in `CustomEventDefinition` (per store), surfaced in the field
  picker via `getCustomEventSegmentFields()` → fields with value `custom_event:<name>`.
- `SegmentFieldsProvider` (`components/segments/segment-fields-context.tsx`) fetches
  `/api/settings/custom-events` and merges them into the picker so the **Custom Events tab** shows
  (only when the store has definitions). Their properties become sub-filters.
- `loadCustomEvents(storeId, eventNames)` queries
  `storefront_events WHERE eventType IN (<name>, custom:<name>)`, keyed by `customerId`, indexed by
  the bare name. The evaluator handles `custom_event:<name>` (triggered? + property sub-filters +
  time window + frequency).

## Key files

| File | Role |
|------|------|
| `lib/utils/segment-stats.ts` | THE engine: `matchPeople`, `matchSegment`, `calculateSegmentStats` |
| `lib/segments/data.ts` | Loads people and everything conditions are checked against |
| `lib/segments/describe.ts` | Conditions in plain words |
| `lib/segments/evaluator.ts` | `matchesGroups`, `EVENT_FIELDS`, `getFieldValue`, `dataNeeds`, `incompleteCondition` |
| `lib/segments/resolve-customers.ts` | `customerInSegment` (journeys) |
| `lib/constants/segment-fields.ts` | All `SEGMENT_FIELD_OPTIONS` (incl. the full Shopify Events list), operators, custom-event field gen |
| `lib/constants/sub-filter-properties.ts` | Sub-filter categories + `FIELD_TO_SUBFILTER_CATEGORY` mapping |
| `components/segments/SegmentBuilder.tsx` | The builder UI (unified "Add Condition", live preview, save) |
| `components/segments/ConditionGroupsEditor.tsx` | Groups of conditions, shared by segments and campaigns |
| `components/segments/ConditionRow.tsx` / `FieldSelect.tsx` / `SubFilterRow.tsx` | Condition row + field picker + property filters |
| `components/segments/segment-fields-context.tsx` | Provider that injects custom-event fields into the picker |
| `app/api/segments/route.ts` | List (GET, fast/stored by default) + create (POST) |
| `app/api/segments/[id]/route.ts` | Detail GET (fast/stored unless `?refresh=true`) + PUT |
| `app/api/segments/[id]/analytics/route.ts` / `customers/route.ts` | Read audience from the engine; persist count |
| `lib/shopify/client.ts` | Shopify GraphQL client: timeout, throttling, paging and bulk exports (queries and field mapping are in `resources.ts`) |

## Critical gotchas (don't regress these)

1. **Never fetch the Shopify customer list synchronously on a page load.** It's slow and
   rate-limited (429). The list + detail GET return **stored** stats by default; fresh stats are
   computed only on `?refresh=true` / Force Sync / preview.
2. **Shopify client has a hard 30s request timeout, waits when throttled (5×) and `fetchAll` has a
   deadline.** Without these, a stalled/rate-limited shop hangs the request forever (this caused the
   "edit page stuck on Loading" bug). Lists over 5,000 records use a Shopify bulk export when the
   app may (Dev Dashboard > app > Settings > Access requests > Enable bulk queries; it lapses after 31
   days without use), and are paged otherwise.
3. **`calculateSegmentStats` returns `error` with 0 people when data can't be loaded.** Show the
   error; never show, save or send to that 0. Errors are not cached.
4. **Save (`POST /api/segments`) computes stats fire-and-forget** — it returns 201 immediately so
   saving never blocks on Shopify.
5. **Event-rule path was removed.** A segment that still has `eventRules` is refused
   (`hasUnsupportedRules`), because ignoring them would match everyone.
6. **Sub-filters render off `FIELD_TO_SUBFILTER_CATEGORY`.** A field only shows the "filters" badge
   + a relevant property panel if it has `supportsSubFilters: true` AND a category mapping.

## Downstream consumers

- **Campaigns:** see "Campaign audiences" above.
- **Journeys:** "customer in segment X" entry is gated by `customerInSegment(customer, segmentId)`
  in `lib/journey-engine/trigger-matcher.ts` (single-customer check through the engine).

## Adding a new field / event

1. Add to `SEGMENT_FIELD_OPTIONS` in `segment-fields.ts` (right `group`, `type`, status flags,
   `supportsSubFilters/TimeWindow/Frequency`).
2. In `evaluator.ts`, add an `EVENT_FIELDS` entry (something people do) or a `getFieldValue` case.
3. If it needs new data, add a loader in `data.ts`, a flag in `dataNeeds`, and load it in `matchPeople`.
4. For sub-filters, map it in `FIELD_TO_SUBFILTER_CATEGORY` and add properties if a new category.

## Data / environment notes

- Deploy: push `master` → **Railway** auto-deploys (~5–8 min). (CLAUDE.md still says Render — stale.)
- Verify on `app.dorza.io` in the user's browser; pages are auth-gated (can't curl without cookie).
- Webhook-only contacts have **no Shopify orders**, so Total Value / order-based fields are ₹0 for
  them — correct, not a bug. Some contacts have odd stored phones (e.g. `nitro:<uuid>`) from the
  source tool.
- The mymaatram store's Shopify customer fetch is rate-limited (429); the timeout/retry handles it,
  but order-based segments depend on Shopify being reachable.

## History (what changed and why)

- **Part 1 — Unified builder:** removed the dead "Add Event Rule" path (it matched all customers
  because `matchesGroups` ignored `eventRules`); one "Add Condition" flow; fixed preview stat key;
  responsive layout; per-event sub-filters (product tags/type/vendor/collection) with storefront
  capture+enrich.
- **Part 2 — Full Shopify Events tab:** expanded to ~34 events (Browse → Cart → Order →
  Fulfillment → Customer), derived from Admin-API enrichment; sub-filters/badges on all
  order/cart/fulfillment events; added storefront events (active/search/removed) + journey webhook
  topics.
- **Part 3 — Stop hanging:** fast-by-default list + detail GET; Shopify client 15s timeout +
  `fetchAll` cap; graceful stats; non-blocking save; self-heal stuck "Syncing".
- **Part 4 — Contact-centric resolution (the big one):** audience = merged Contacts ⋃ Shopify
  (deduped); custom-event enrichment matches raw names; analytics/customers routes read from the
  engine; skip Shopify for contact/custom-event segments; 429 retry/backoff. This is what made the
  `hiu` (custom event) segment finally show its 69 contacts instead of 0.
- **Part 5 — Correct matching + campaign audiences:** orders by customer id, working time ranges,
  "Did not", real tag/source pickers, and WhatsApp/campaign/journey/chat conditions (their queries
  used table names that don't exist, so they matched nobody). Campaigns got their own audience.
