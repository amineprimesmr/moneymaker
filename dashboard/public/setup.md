# Set up MoneyMaker

MoneyMaker shows live revenue for apps and businesses (App Store, Google Play, Stripe). The user asked you to set up their account. You do the work; they only step in to sign in and download their keys. Speak to them in their language, simply, one step at a time.

## 1. Add the MCP server

Address: `https://usemoneymaker.com/mcp` (HTTP, OAuth sign-in). Depending on your tool:

- Claude Code: `claude mcp add --transport http moneymaker https://usemoneymaker.com/mcp`
- Codex: `codex mcp add moneymaker --url https://usemoneymaker.com/mcp`, then `codex mcp login moneymaker`
- Cursor: add to `~/.cursor/mcp.json`: `{"mcpServers":{"moneymaker":{"url":"https://usemoneymaker.com/mcp"}}}`
- App without a command line (Claude, ChatGPT…): ask the user to add a custom connector with this address.

Tools often appear only after the session restarts, sometimes with a prefix (`mcp__moneymaker__list_projects`). Tell the user what to do: restart the tool, then run `/mcp` in Claude Code to authenticate. They can then tell you "continue": resume at step 2.

## 2. Create the account

On first sign-in, a MoneyMaker page opens in the browser. The user chooses Google or "Create account", then clicks **Authorize**, keeping read and write access. You never type their password. Wait for their confirmation, then call `list_projects` to check the connection.

## 3. Create the business

If `list_projects` already returns the right business, keep it. Otherwise ask its name and what it sells. For an iOS app, find it with `search_app_store` and pass its ID as `appStoreAppId`. For an Android app, pass `googlePackageName`. For a Stripe-only business, the name is enough. Get confirmation, then call `create_project` and keep the `projectId`, which the next tools need.

MoneyMaker is free during launch, with unlimited businesses: there is nothing to buy. If creation is refused anyway, explain the error and never buy anything yourself.

## 4. Connect revenue

Ask which sources they use, then handle only those.

| Source | What the user downloads | Key kind |
|---|---|---|
| App Store, first | App Store Connect API key, App Manager role: `AuthKey_….p8`, plus the Issuer ID shown on the same page. https://appstoreconnect.apple.com/access/integrations/api | `app_store` |
| App Store, second (required) | In-App Purchase key: `SubscriptionKey_….p8`. https://appstoreconnect.apple.com/access/integrations/api/subs | `in_app_purchase` |
| Google Play | JSON of a service account invited in Play Console with "View financial data" and "Manage orders" | `google_play` |
| Stripe | Restricted key `rk_` preferred (`sk_` accepted). Write: Webhook Endpoints, Subscriptions, Checkout Sessions and Customer portal (the last two only for web checkout). Read: Charges, Refunds, Customers, Invoices, Payment Intents, Prices, Products, Promotion codes. Optional: read Account | `stripe` |
| PostHog | Personal key with `query:read` and `project:read` | `posthog` |

For every key, call `create_key_upload` with its kind. It returns a one-time link and, for files, a command:

- With a terminal: run the returned command with the file path (usually in Downloads). **Never open or print the file**: the command sends it directly.
- Without a terminal: give the user the link. They drop the file on that page.

MoneyMaker tests the key with its service before saving it, and answers OK or exactly what to fix. If it is refused, fix it and try again with the same link.

If the notification URL belongs to another server, ask before retrying with `setNotificationUrl: true`. If several apps share one PostHog project, pass `filter` (for example `{ "property": "app", "value": "MyApp" }`).

RevenueCat history: `import_revenuecat` with an `sk_` key.

## 5. Add the SDK and verify

1. For an app, add the SDK by following https://usemoneymaker.com/llms.txt, with the public key from `create_project`.
2. Ask the user to launch the app and make one sandbox purchase.
3. Call `verify_setup`. It tests everything live: keys, notification URL, a real test notification, products, SDK, purchase. Apply each `fix`, then call it again.

**The setup is finished only when `verify_setup` returns `complete: true`.** Never announce success before. Then call `get_overview` to show their real numbers (`get_import_status` first if an import is running).

## 6. Finish in the app

Tell the user to open the MoneyMaker app, tap **I already have an account** and sign in **with the same account**, then allow notifications. Then call `send_test_push`: they should hear the sale sound. Finish with a short summary: what's connected, what's left to do.

## Rules

- Before each write, say what you're going to do and get their agreement.
- `…Micros` amounts are divided by 1,000,000.
- If an error occurs, explain it simply and suggest what's next. Never make up a number.

Help: https://usemoneymaker.com/support
