# App review: test instructions

Paste the sections below into **Testing instructions** in the Partner Dashboard. Enter the demo
login only in the Partner Dashboard. Never write a password in this file: the repository is public.

## 1. Test with your own store

1. Install DorZa on your development store from the Shopify install link.
2. Approve the permissions. You are signed in to DorZa automatically, on the store you installed from.
   No password, API key or store address is needed.
3. **Settings > Shop** shows your store as connected. **Reconnect** asks Shopify to authorize the same
   store again. **Use a different store** explains how to open DorZa from another store's Shopify admin.

## 2. Billing

1. Open **Billing** and select a plan. DorZa opens Shopify's plan page for your store.
2. Approve the plan. Shopify returns you to DorZa, which shows it as active.
3. To change plan, including to Free, select the other plan and approve it on Shopify.
4. To test a decline, select a plan and cancel on Shopify. DorZa keeps your previous plan.
5. Uninstall and reinstall DorZa, then select a plan. Shopify asks for approval again.

## 3. WhatsApp automation

Sending needs a WhatsApp Business number. The demo login in the Partner Dashboard opens a store that
already has one connected, so you don't need a Facebook or WhatsApp Business account.

1. Sign in at https://app.dorza.io/auth/signin with the demo login.
2. **Templates**: open an approved template, or create one. Meta must approve a new template before it can be sent.
3. **Journeys**: open the order confirmation journey. Its trigger is **Order Placed** and its action is **Send WhatsApp**.
4. **Campaigns**: create a campaign, choose an approved template and use **Send Test** with your own number.
5. **Chat**: reply from your phone. The reply appears in the conversation.

On a store without a WhatsApp number you can still build templates, campaigns and journeys. Nothing is
sent until a number is connected, and Campaigns shows a notice saying so.
