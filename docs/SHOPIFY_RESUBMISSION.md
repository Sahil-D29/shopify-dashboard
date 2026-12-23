# Shopify resubmission (on or after January 23, 2027)

## What changed for each issue

| Requirement | What the reviewer saw | Fix |
|---|---|---|
| 2.2.1 Use Shopify APIs | A form for custom app credentials in Settings | Removed from the merchant app. Merchants connect only by installing from Shopify |
| 2.3.1 Installation | Fields asking for a store address | Removed from Settings, onboarding and the install page |
| 1.2.2 Billing | Subscribe opened the plan page of a store the reviewer can't access | The reviewer tests on their own store. Every plan change, including Free, happens on Shopify, and DorZa follows the plan Shopify reports |
| 2.1.1 Errors | Reconnect failed, with no way to use another store | Reconnect works on the first click, and **Use a different store** explains how to connect another one |
| 4.5.3 Screencast | Setup and WhatsApp automation were not shown | New recording from `SHOPIFY_DEMO_VIDEO_SCRIPT.md` |

## Before you resubmit

1. Change the passwords of every account given to Shopify earlier. One was committed to this public repository.
2. Partner Dashboard > DorZa > Pricing:
   - Plans exist with the handles `free`, `starter` and `growth`.
   - Paid plans are free for partners and developers to test, so a reviewer can approve them.
   - Every plan's welcome link is `https://app.dorza.io/api/billing/shopify-confirm`.
3. Create a demo login for the reviewer:
   - Its store has a real WhatsApp number, an approved template and an active order confirmation journey.
   - It is a team member without access to Billing or Settings.
   - It has no two-factor or one-time code.
4. Test on a development store that never had DorZa: install, Reconnect, Starter, Growth, Free, one
   declined plan, uninstall, reinstall, approve again.
5. Record the video and add its link to the submission.
6. Paste `APP_REVIEW_TEST_INSTRUCTIONS.md` into the testing instructions.
7. After the listing is live, set `NEXT_PUBLIC_SHOPIFY_APP_STORE_URL` and redeploy.

## Reply to the review team

> The custom app credential form and all store address fields are removed. Merchants connect only by
> installing DorZa from Shopify, which signs them in to the store they installed from. Please test with
> your own development store: the previous login was tied to our store, which caused the billing and
> connection errors. All plans are chosen and approved on Shopify. The new screencast shows installation,
> billing, WhatsApp setup and an automation that delivers a real message.
