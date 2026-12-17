# Meta App Review — "Dorec integration" (App ID 1429809158356788)

## Why clients see "Feature unavailable" on Connect with Facebook
The app is **Live** and the business **DorZa (1511780540124010) is verified**, but App Review was
never submitted. The WhatsApp Embedded Signup permissions therefore only have *standard access*,
which works only for people with a role on the app (admins, developers, testers). Everyone else
gets Meta's "Facebook Login is currently unavailable for this app…" screen. Nothing in DorZa's
code causes this.

**Fix:** submit App Review for advanced access. **Stopgap until approved:** add the client's Facebook
account as a Tester (App roles → Roles → Add People → Tester); they must accept the invite at
developers.facebook.com/requests before connecting.

## What to submit (App Review → Submissions)

| Permission | Why DorZa needs it |
|---|---|
| `whatsapp_business_management` | Read the client's WhatsApp Business Account after Embedded Signup: phone numbers, message templates (list, create, submit for approval), webhook subscription for their WABA. |
| `whatsapp_business_messaging` | Send and receive WhatsApp messages for the client: live-chat replies, order/abandoned-cart notifications, campaigns to opted-in customers. |
| `business_management` | Embedded Signup returns the client's business portfolio; needed to read the shared WABA and its phone numbers and to register the number. |
| `public_profile` | Identify the person completing Embedded Signup (name) to link the connection to their DorZa account. |

Remove anything not used (Meta rejects unexplained permissions): `whatsapp_business_manage_events`
unless conversion events are sent; the oEmbed use case if no Facebook/Instagram embeds are used.

### Description to paste for each WhatsApp permission
> DorZa (app.dorza.io) is a WhatsApp marketing and support platform for Shopify and D2C brands.
> A merchant signs in to DorZa, opens Settings → WhatsApp and clicks "Connect with Facebook", which
> launches WhatsApp Embedded Signup. After they share their WhatsApp Business Account, DorZa uses
> whatsapp_business_management to list their phone numbers and message templates and to create and
> submit templates for approval, and whatsapp_business_messaging to send order updates, abandoned
> cart reminders and campaign messages to customers who opted in, and to reply to customer chats from
> DorZa's Live Chat inbox. Customers can opt out at any time by replying STOP. We never send
> messages to numbers without opt-in and never use the data for any purpose other than the merchant's
> own WhatsApp messaging.

### Screencast (one per permission, or one covering all) — record at app.dorza.io
1. Sign in to DorZa → Settings → WhatsApp → **Connect with Facebook**.
2. Complete Embedded Signup: pick business, WhatsApp account, phone number; return to DorZa showing "Connected".
3. **Templates**: show the template list loading from the WABA, create a template and submit it.
4. **Live Chat**: receive a message from a phone, reply from DorZa, show it arriving on the phone.
5. **Campaigns**: send a template message to an opted-in contact; show delivery status.
Use English captions or narration; show the permission being used on screen.

### Test credentials for the reviewer (App Review → "How to test")
Give a DorZa login on a store with WhatsApp already connected, plus steps 1–5 above. Create a
dedicated reviewer account (not your own password).

## Before submitting — check App settings → Basic
Privacy policy URL, Terms URL, User data deletion URL (or callback), app icon (1024×1024),
category (Business and pages), and contact email must all be filled; reviewers check them.
