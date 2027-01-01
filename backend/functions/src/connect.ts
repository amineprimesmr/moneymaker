// One-step store connections: validate credentials, wire the store to MoneyMaker, import catalog and history.
import Stripe from "stripe";
import { createSign } from "crypto";
import { JWT } from "google-auth-library";
import { FieldValue } from "firebase-admin/firestore";
import { HttpError } from "./engine";
import { assertAppleKey, verifyIapKey } from "./setup";
import { Project, ProjectConfig, db, getCredentials, sha256, upsertPurchase, findTransaction } from "./store";
import { storeSubscription, stripeOneTimePurchase, oneTimeOwner, isSubscriptionCharge, invoiceSubscription, isAffiliateSale, chargeIsAffiliate } from "./stripe";
import { toAlpha2 } from "./countries";
import { convertMicros, minorToMicros } from "./engine";
import { syncTrackers } from "./appstore";

export const STRIPE_EVENTS: Stripe.WebhookEndpointCreateParams.EnabledEvent[] = [
  "customer.subscription.created", "customer.subscription.updated", "customer.subscription.deleted",
  "customer.subscription.paused", "customer.subscription.resumed", "invoice.paid", "invoice.payment_failed",
  "checkout.session.completed", "charge.succeeded", "charge.refunded", "charge.dispute.created",
];

/** Stripe: validate key → create the webhook endpoint automatically → import subscriptions + 12 months of invoices. */
export async function connectStripe(project: Project, baseUrl: string, secretKey: string) {
  if (!/^(sk|rk)_(live|test)_/.test(secretKey ?? "")) throw new HttpError(400, "invalid_stripe_key");
  const stripe = new Stripe(secretKey);
  let account: Stripe.Account;
  try { account = await stripe.accounts.retrieveCurrent(); }
  catch (e) {
    if ((e as any)?.type === "StripeAuthenticationError") throw new HttpError(400, "stripe_key_rejected", (e as Error).message);
    // Restricted key without account read: prove it works with a subscriptions read instead.
    try { await stripe.subscriptions.list({ limit: 1 }); } catch (e2) { throw new HttpError(400, "stripe_key_rejected", (e2 as Error).message); }
    account = { id: "stripe", settings: null, business_profile: null } as unknown as Stripe.Account;
  }
  const url = `${baseUrl}/v1/webhooks/stripe/${project.id}`;
  let webhookEndpoint: string | null = null, warning: string | null = null;
  try {
    const existing = (await stripe.webhookEndpoints.list({ limit: 100 })).data.filter(w => w.url === url);
    for (const w of existing) await stripe.webhookEndpoints.del(w.id); // secrets are only returned on creation
    const endpoint = await stripe.webhookEndpoints.create({ url, enabled_events: STRIPE_EVENTS, description: `MoneyMaker · ${project.name}` });
    webhookEndpoint = endpoint.id;
    await db.doc(`projects/${project.id}/private/credentials`).set({ stripe: { secretKey, webhookSecret: endpoint.secret } }, { merge: true });
  } catch (e) {
    // Restricted keys often lack "Webhook Endpoints: write": keep going with the import and say exactly what to add.
    await db.doc(`projects/${project.id}/private/credentials`).set({ stripe: { secretKey } }, { merge: true });
    warning = `Webhook non créé (${(e as Error).message.slice(0, 120)}). Ajoute la permission « Webhook Endpoints : écriture » à la clé restreinte puis reconnecte, ou crée le webhook à la main vers ${url} et colle son secret whsec_ dans Réglages.`;
  }
  await db.doc(`projects/${project.id}`).update({ "config.stripe.enabled": true, "config.stripe.accountName": account.settings?.dashboard?.display_name ?? account.business_profile?.name ?? account.id,
    // Compte Stripe relié : l'app Stripe (══ Stripe App ══ dans api.ts) refuse les requêtes signées pour un autre compte.
    ...(account.id.startsWith("acct_") ? { "config.stripe.accountId": account.id } : {}) });
  const imported = await importStripeHistory(project, stripe);
  return { account: account.settings?.dashboard?.display_name ?? account.id, livemode: secretKey.includes("_live_"), webhookEndpoint, warning, ...imported };
}

export async function importStripeHistory(project: Project, stripe: Stripe) {
  let subscriptions = 0, invoices = 0;
  for await (const sub of stripe.subscriptions.list({ status: "all", limit: 100, expand: ["data.customer", "data.discounts", "data.items.data.price.product"] })) {
    const customerId = typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    await storeSubscription(project, { ...sub, customer: customerId } as Stripe.Subscription, stripe, { silent: true });
    subscriptions++;
  }
  // Revenue history: paid invoices of the last 12 months become transactions (idempotent ids).
  const since = Math.floor(Date.now() / 1000) - 365 * 86400;
  let batch = db.batch(), pending = 0;
  for await (const inv of stripe.invoices.list({ status: "paid", created: { gte: since }, limit: 100 })) {
    const subId = invoiceSubscription(inv);
    if (!inv.amount_paid || !subId) continue; // factures de ventes uniques : importées avec les paiements plus bas
    const appUserId = (await db.doc(`projects/${project.id}/index/${sha256(`stripe:${subId}`)}`).get()).get("appUserId")
      ?? (await db.doc(`projects/${project.id}/index/${sha256(`stripe_cus:${inv.customer}`)}`).get()).get("appUserId")
      ?? `$stripe:${inv.customer}`;
    // Déjà inscrite en direct par le webhook : la réécrire sous un autre identifiant compterait la vente deux fois.
    if (await findTransaction(project.id, subId, Number(inv.lines.data[0]?.period?.start ?? inv.created) * 1000, `stripe_inv_${inv.id}`)
      ?? await findTransaction(project.id, subId, inv.created * 1000, `stripe_inv_${inv.id}`)) continue;
    const currency = inv.currency.toUpperCase();
    const amount = minorToMicros(inv.amount_paid, inv.currency);
    batch.set(db.doc(`projects/${project.id}/transactions/stripe_inv_${inv.id}`), {
      appUserId, store: "stripe", productId: inv.lines.data[0]?.pricing?.price_details?.price ?? (inv.lines.data[0] as any)?.price?.id ?? "stripe",
      purchaseId: subId, kind: inv.billing_reason === "subscription_cycle" ? "renewal" : "purchase",
      amountMicros: amount, currency, amountMicrosProject: convertMicros(amount, currency, project.config.currency),
      isSandbox: !inv.livemode, country: toAlpha2(inv.customer_address?.country), at: inv.created * 1000, imported: true,
      affiliate: isAffiliateSale((inv as any).parent?.subscription_details?.metadata, (inv as any).subscription_details?.metadata, inv.metadata),
    }, { merge: true });
    invoices++;
    if (++pending >= 400) { await batch.commit(); batch = db.batch(); pending = 0; }
  }
  if (pending) await batch.commit();
  // One-time payments (Checkout payment mode, Payment Links, direct charges) of the last 12 months.
  let payments = 0;
  for await (const ch of stripe.charges.list({ created: { gte: since }, limit: 100 })) {
    if (!ch.paid || ch.status !== "succeeded" || await isSubscriptionCharge(stripe, ch)) continue;
    const owner = await oneTimeOwner(project, ch);
    const purchase = { ...stripeOneTimePurchase(ch), affiliate: await chargeIsAffiliate(stripe, ch) };
    await upsertPurchase(project, owner, purchase, [`stripe:${ch.payment_intent ?? ch.id}`, ...(ch.customer ? [`stripe_cus:${ch.customer}`] : [])], { silent: true });
    if (purchase.priceMicros > 0 && !await findTransaction(project.id, purchase.id, undefined, `stripe_ch_${ch.id}`)) {
      await db.doc(`projects/${project.id}/transactions/stripe_ch_${ch.id}`).set({
        appUserId: owner, store: "stripe", productId: purchase.productId, purchaseId: purchase.id, kind: "purchase",
        amountMicros: purchase.priceMicros, currency: purchase.currency, amountMicrosProject: convertMicros(purchase.priceMicros, purchase.currency, project.config.currency),
        isSandbox: purchase.isSandbox, country: purchase.country ?? null, periodMonths: 0, at: purchase.purchasedAt, imported: true, affiliate: !!purchase.affiliate,
      }, { merge: true });
    }
    payments++;
  }
  return { importedSubscriptions: subscriptions, importedInvoices: invoices, importedPayments: payments };
}

// ── App Store Connect API (ES256 JWT) ───────────────────────────────────────

export function ascToken(c: { issuerId: string; keyId: string; privateKey: string }) {
  const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const head = `${enc({ alg: "ES256", kid: c.keyId, typ: "JWT" })}.${enc({ iss: c.issuerId, iat: now, exp: now + 1100, aud: "appstoreconnect-v1" })}`;
  const sig = createSign("sha256").update(head).sign({ key: c.privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${head}.${sig}`;
}

export async function asc(c: { issuerId: string; keyId: string; privateKey: string }, path: string, init: RequestInit = {}) {
  const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
    ...init, signal: AbortSignal.timeout(20000),
    headers: { Authorization: `Bearer ${ascToken(c)}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (res.status === 401) throw new HttpError(400, "app_store_connect_key_rejected", "Apple refuse cette clé : vérifie que c'est une clé API App Store Connect (AuthKey_….p8), que l'Issuer ID est le bon et qu'elle n'a pas été révoquée");
  if (res.status === 403) throw new HttpError(400, "app_store_connect_forbidden", "La clé est valable mais n'a pas assez de droits : recrée-la avec le rôle « App Manager »");
  if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, "app_store_connect_error", text.slice(0, 400));
  return text ? JSON.parse(text) : {};
}

/** Adresses de notification à régler : jamais celle d'un autre serveur sans accord (force). */
export function notificationAttributes(app: any, url: string, force?: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (force === false) return out;
  for (const [k, v] of [["subscriptionStatusUrl", "subscriptionStatusUrlVersion"], ["subscriptionStatusUrlForSandbox", "subscriptionStatusUrlVersionForSandbox"]]) {
    const mine = app[k] === url;
    if (mine ? String(app[v] ?? "").toUpperCase() !== "V2" : (!app[k] || force === true)) { out[k] = url; out[v] = "V2"; }
  }
  return out;
}

/** App Store Connect: read the app, optionally point Server Notifications V2 at MoneyMaker, import products, track rankings. */
export async function connectAppStore(project: Project, baseUrl: string, body: any) {
  const c = { issuerId: String(body?.issuerId ?? ""), keyId: String(body?.keyId ?? ""), privateKey: String(body?.privateKey ?? "") };
  assertAppleKey(c);
  const bundleId = String(body?.bundleId ?? project.config.apple?.bundleId ?? "");
  const appAppleId = String(body?.appAppleId ?? project.config.apple?.appAppleId ?? "");
  let app: any;
  if (appAppleId) app = (await asc(c, `/v1/apps/${encodeURIComponent(appAppleId)}`)).data;
  else if (bundleId) app = (await asc(c, `/v1/apps?filter[bundleId]=${encodeURIComponent(bundleId)}`)).data?.find((a: any) => a.attributes.bundleId === bundleId);
  if (!app) throw new HttpError(404, "app_not_found", "Give appAppleId (App Store Connect → App Information → Apple ID)");

  const notificationUrl = `${baseUrl}/v1/webhooks/apple/${project.id}`;
  const previous = { production: app.attributes.subscriptionStatusUrl ?? null, sandbox: app.attributes.subscriptionStatusUrlForSandbox ?? null };
  const attributes = notificationAttributes(app.attributes, notificationUrl, body?.setNotificationUrl);
  if (Object.keys(attributes).length) await asc(c, `/v1/apps/${app.id}`, { method: "PATCH", body: JSON.stringify({ data: { type: "apps", id: app.id, attributes } }) });
  const notificationsConfigured = ["subscriptionStatusUrl", "subscriptionStatusUrlForSandbox"].every(k => (attributes[k] ?? app.attributes[k]) === notificationUrl);

  // Catalog: auto-renewable subscriptions + in-app purchases.
  const productIds: string[] = [];
  const groups = await asc(c, `/v1/apps/${app.id}/subscriptionGroups?include=subscriptions&limit=50`).catch(() => ({ included: [] }));
  for (const s of groups.included ?? []) if (s.type === "subscriptions") productIds.push(s.attributes.productId);
  const iaps = await asc(c, `/v1/apps/${app.id}/inAppPurchasesV2?limit=200`).catch(() => ({ data: [] }));
  for (const p of iaps.data ?? []) if (p.attributes.inAppPurchaseType !== "CONSUMABLE") productIds.push(p.attributes.productId);

  const config: ProjectConfig = { ...project.config };
  config.apple = { bundleId: app.attributes.bundleId, appAppleId: Number(app.id) };
  if (productIds.length) {
    const ent = Object.keys(config.entitlements).length ? config.entitlements : { premium: [] };
    const first = Object.keys(ent)[0];
    ent[first] = [...new Set([...(ent[first] ?? []).filter(x => x !== "*"), ...productIds])];
    config.entitlements = ent;
  }
  const tracked = config.appStore?.apps ?? [];
  if (!tracked.some(a => a.appId === app.id)) config.appStore = { apps: [...tracked, { appId: app.id, own: true }] };
  // Clé d'achats intégrés fournie en même temps : testée auprès d'Apple avant d'être enregistrée.
  if (body?.inAppPurchaseKey) await verifyIapKey(body.inAppPurchaseKey, app.attributes.bundleId);
  await db.doc(`projects/${project.id}`).update({ config, name: project.name || app.attributes.name });
  await db.doc(`projects/${project.id}/private/credentials`).set({ appStoreConnect: c, ...(body?.inAppPurchaseKey ? { apple: body.inAppPurchaseKey } : {}) }, { merge: true });
  await syncTrackers(project.id, config.appStore!.apps, tracked);
  return {
    app: { id: app.id, name: app.attributes.name, bundleId: app.attributes.bundleId },
    notificationsConfigured, notificationUrl, previousNotificationUrls: previous, importedProducts: productIds,
  };
}

export async function googleSubscriptions(sa: { client_email: string; private_key: string }, pkg: string): Promise<any[]> {
  const jwt = new JWT({ email: sa.client_email, key: sa.private_key, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  const { token } = await jwt.getAccessToken().catch(e => { throw new HttpError(400, "google_auth_failed", e.message); });
  const res = await fetch(`https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(pkg)}/subscriptions`, {
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new HttpError(400, "google_play_access_denied", (await res.text()).slice(0, 300));
  return (await res.json()).subscriptions ?? [];
}

/** Google Play: validate the service account against the app and import subscription products. */
export async function connectGooglePlay(project: Project, body: any) {
  let sa: any;
  try { sa = typeof body?.serviceAccount === "string" ? JSON.parse(body.serviceAccount) : body?.serviceAccount; }
  catch { throw new HttpError(400, "invalid_service_account", "Le JSON du compte de service Google est illisible"); }
  const pkg = String(body?.packageName ?? project.config.google?.packageName ?? "");
  if (!sa?.client_email || !sa?.private_key || !pkg) throw new HttpError(400, "invalid_google_connection");
  const productIds = (await googleSubscriptions(sa, pkg)).map((x: any) => x.productId as string);
  const config = { ...project.config, google: { packageName: pkg } };
  if (productIds.length) {
    const ent = Object.keys(config.entitlements).length ? config.entitlements : { premium: [] };
    const first = Object.keys(ent)[0];
    ent[first] = [...new Set([...(ent[first] ?? []).filter(x => x !== "*"), ...productIds])];
    config.entitlements = ent;
  }
  await db.doc(`projects/${project.id}`).update({ config });
  await db.doc(`projects/${project.id}/private/credentials`).set({ google: { serviceAccount: { client_email: sa.client_email, private_key: sa.private_key } } }, { merge: true });
  const creds = await getCredentials(project.id);
  return {
    packageName: pkg, importedProducts: productIds, serviceAccount: sa.client_email,
    rtdn: { pushEndpoint: `/v1/webhooks/google/${project.id}?token=${creds.googleRtdnToken}` },
  };
}

export const markConnected = (pid: string, store: string) =>
  db.doc(`projects/${pid}`).set({ connections: { [store]: { connectedAt: FieldValue.serverTimestamp() } } }, { merge: true });
