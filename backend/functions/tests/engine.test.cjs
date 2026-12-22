const test = require("node:test");
const assert = require("node:assert");
const { computeEntitlements, diffEvents, keepRenewal, computeMetrics, mrrMicros, isoPeriodToMonths, convertMicros } = require("../lib/engine");
const { googleSubscriptionPurchase } = require("../lib/google");
const { stripeSubscriptionPurchase } = require("../lib/stripe");
const { applePurchase } = require("../lib/apple");

const now = Date.now(), DAY = 86400000;
const base = { id: "1", store: "app_store", productId: "monthly", type: "subscription", status: "active", purchasedAt: now - 10 * DAY,
  latestPurchaseAt: now - 10 * DAY, expiresAt: now + 20 * DAY, willRenew: true, isTrial: false, isSandbox: false,
  priceMicros: 9_990_000, currency: "EUR", periodMonths: 1, billingIssue: false, updatedAt: now };

test("entitlements: active, expired, lifetime, grace", () => {
  const map = { premium: ["monthly", "lifetime"] };
  assert.equal(computeEntitlements([base], map).premium.active, true);
  assert.equal(computeEntitlements([{ ...base, expiresAt: now - 1 }], map).premium.active, false);
  assert.equal(computeEntitlements([{ ...base, status: "grace" }], map).premium.active, true);
  assert.equal(computeEntitlements([{ ...base, status: "billing_retry" }], map).premium.active, false);
  const e = computeEntitlements([{ ...base, expiresAt: now - 1 }, { ...base, id: "2", productId: "lifetime", type: "non_consumable", expiresAt: null }], map);
  assert.equal(e.premium.active, true); assert.equal(e.premium.productId, "lifetime");
  assert.equal(computeEntitlements([{ ...base, productId: "other" }], map).premium, undefined);
  assert.equal(computeEntitlements([{ ...base, store: "promotional", productId: "promo:premium", type: "non_consumable", expiresAt: null }], map).premium.active, true);
});

test("lifecycle events", () => {
  assert.deepEqual(diffEvents(undefined, base), ["INITIAL_PURCHASE"]);
  assert.deepEqual(diffEvents(undefined, { ...base, isTrial: true }), ["TRIAL_STARTED"]);
  assert.deepEqual(diffEvents({ ...base, isTrial: true }, { ...base, latestPurchaseAt: now }), ["TRIAL_CONVERTED"]);
  assert.deepEqual(diffEvents(base, { ...base, latestPurchaseAt: now }), ["RENEWAL"]);
  assert.deepEqual(diffEvents(base, { ...base, willRenew: false }), ["CANCELLATION"]);
  assert.deepEqual(diffEvents(base, { ...base, status: "expired" }), ["EXPIRATION"]);
  assert.deepEqual(diffEvents(base, { ...base, status: "refunded" }), ["REFUND"]);
  assert.deepEqual(diffEvents(base, { ...base, status: "billing_retry", billingIssue: true }), ["BILLING_ISSUE"]);
  assert.deepEqual(diffEvents({ ...base, status: "billing_retry", billingIssue: true }, { ...base, latestPurchaseAt: now }), ["RENEWAL", "BILLING_RECOVERED"]);
});

test("MRR = payé chaque mois : annuel et trimestriel exclus, mensuel et hebdomadaire comptés", () => {
  const { computeMetrics: cm, mrrMovements } = require("../lib/engine");
  const annual = { ...base, priceMicros: 59_990_000, periodMonths: 12 };
  assert.equal(mrrMicros(annual, "EUR"), 0);
  assert.equal(mrrMicros({ ...base, periodMonths: 3 }, "EUR"), 0);
  assert.equal(mrrMicros({ ...base, priceMicros: 1_000_000, periodMonths: 0.25 }, "EUR"), 4_000_000);
  const m = cm([annual], () => "u", "EUR");
  assert.equal(m.mrrMicros, 0); assert.equal(m.arrMicros, 0); assert.equal(m.activeSubscriptions, 1); assert.equal(m.monthlySubscriptions, 0);
  assert.equal(m.normalizedMonthlyMicros, Math.round(59_990_000 / 12));
  assert.equal(mrrMovements([{ type: "INITIAL_PURCHASE", appUserId: "u", productId: "y", periodMonths: 12, at: 1 }]).starts.length, 0);
});

test("metrics + MRR", () => {
  assert.equal(mrrMicros({ ...base, isTrial: true }, "EUR"), 0);
  assert.equal(mrrMicros({ ...base, isSandbox: true }, "EUR"), 0);
  assert.equal(convertMicros(1_080_000, "USD", "EUR"), 1_000_000);
  const m = computeMetrics([base, { ...base, id: "2", isTrial: true }, { ...base, id: "3", expiresAt: now - 1 }], p => p.id, "EUR");
  assert.equal(m.activeSubscriptions, 1); assert.equal(m.activeTrials, 1); assert.equal(m.mrrMicros, 9_990_000);
  assert.equal(m.activeCustomers, 2);
  // Essai arrêté (renouvellement coupé) : plus compté dans les essais en cours.
  assert.equal(computeMetrics([{ ...base, isTrial: true }, { ...base, id: "2", isTrial: true, willRenew: false }], p => p.id, "EUR").activeTrials, 1);
  assert.equal(isoPeriodToMonths("P1Y"), 12); assert.equal(isoPeriodToMonths("P1M"), 1);
});

test("apple mapping", () => {
  const t = { originalTransactionId: "100", transactionId: "101", productId: "monthly", type: "Auto-Renewable Subscription",
    purchaseDate: now - DAY, originalPurchaseDate: now - 40 * DAY, expiresDate: now + 29 * DAY, environment: "Production",
    price: 9990, currency: "EUR", signedDate: now };
  const p = applePurchase(t, { autoRenewStatus: 1 });
  assert.equal(p.status, "active"); assert.equal(p.periodMonths, 1); assert.equal(p.priceMicros, 9_990_000); assert.equal(p.willRenew, true);
  assert.equal(applePurchase(t, undefined, 4).status, "grace");
  assert.equal(applePurchase({ ...t, revocationDate: now }).status, "refunded");
  assert.equal(applePurchase({ ...t, offerType: 1, offerDiscountType: "FREE_TRIAL", price: 0 }).isTrial, true);
  assert.equal(applePurchase({ ...t, type: "Non-Consumable", expiresDate: undefined }).expiresAt, null);
});

test("google mapping", () => {
  const sub = { subscriptionState: "SUBSCRIPTION_STATE_CANCELED", startTime: new Date(now - DAY).toISOString(),
    lineItems: [{ productId: "annual", expiryTime: new Date(now + 300 * DAY).toISOString(), autoRenewingPlan: { autoRenewEnabled: false } }] };
  const p = googleSubscriptionPurchase("tok", sub, { priceMicros: 49_990_000, currency: "EUR", period: "P1Y" });
  assert.equal(p.status, "active"); assert.equal(p.willRenew, false); assert.equal(p.periodMonths, 12); assert.equal(p.priceMicros, 49_990_000);
});

test("stripe mapping", () => {
  const s = { id: "sub_1", status: "trialing", start_date: (now - DAY) / 1000, cancel_at_period_end: false, livemode: true, metadata: {},
    items: { data: [{ quantity: 1, current_period_start: (now - DAY) / 1000, current_period_end: (now + 6 * DAY) / 1000,
      price: { id: "price_1", unit_amount: 999, currency: "eur", recurring: { interval: "month", interval_count: 1 } } }] } };
  const p = stripeSubscriptionPurchase(s);
  assert.equal(p.isTrial, true); assert.equal(p.priceMicros, 9_990_000); assert.equal(p.currency, "EUR"); assert.equal(p.status, "active");
});

const { summarizeWindow, buildCohorts } = require("../lib/metrics");
const { rankAlerts, parseChart, parseReviews } = require("../lib/appstore");
const { isRankingNews } = require("../lib/engine");
const { describe: describeEvent, sanitizeIntegrations } = require("../lib/integrations");
const { toAlpha2 } = require("../lib/countries");

test("window summary: revenue split, refunds, countries, MRR movement", () => {
  const t0 = Date.parse("2026-09-01");
  const txs = [
    { appUserId: "a", store: "app_store", productId: "m", kind: "purchase", amountMicrosProject: 10e6, country: "FR", at: t0 },
    { appUserId: "a", store: "app_store", productId: "m", kind: "renewal", amountMicrosProject: 10e6, country: "FR", at: t0 + 30 * DAY },
    { appUserId: "b", store: "stripe", productId: "y", kind: "purchase", amountMicrosProject: 60e6, country: "US", at: t0 },
    { appUserId: "b", store: "stripe", productId: "y", kind: "refund", amountMicrosProject: -60e6, country: "US", at: t0 + DAY },
    { appUserId: "c", store: "stripe", productId: "y", kind: "purchase", amountMicrosProject: 5e6, isSandbox: true, at: t0 },
  ];
  const evs = [
    { type: "INITIAL_PURCHASE", appUserId: "a", productId: "m", store: "app_store", priceMicros: 10e6, currency: "EUR", periodMonths: 1, at: t0 },
    { type: "EXPIRATION", appUserId: "b", productId: "y", store: "stripe", priceMicros: 5e6, currency: "EUR", periodMonths: 1, at: t0 },
    { type: "TRIAL_STARTED", appUserId: "d", productId: "m", store: "app_store", isTrial: true, at: t0 },
  ];
  const w = summarizeWindow(txs, evs, "EUR");
  assert.equal(w.revenueMicros, 80e6); assert.equal(w.refundsMicros, 60e6); assert.equal(w.netRevenueMicros, 20e6);
  assert.equal(w.newRevenueMicros, 70e6); assert.equal(w.renewalRevenueMicros, 10e6);
  assert.equal(w.payingCustomers, 2); assert.equal(w.revenueByCountry.FR, 20e6); assert.equal(w.revenueByCountry.US, 60e6); // ventes brutes par pays
  assert.ok(Object.values(w.revenueByDay).every(v => v >= 0)); assert.equal(Object.values(w.refundsByDay).reduce((a, b) => a + b, 0), 60e6);
  assert.equal(w.paidExpirations, 1);
  assert.equal(w.mrrMovement.newMicros, 10e6); assert.equal(w.mrrMovement.churnedMicros, 5e6);
  assert.deepEqual(w.trialsByProduct.m, { started: 1, converted: 0 });
});

test("cohorts: retention by month offset", () => {
  const m = k => Date.parse(`2026-0${k}-10`);
  const c = buildCohorts([
    { appUserId: "a", amountMicrosProject: 1e6, at: m(1) }, { appUserId: "a", amountMicrosProject: 1e6, at: m(2) },
    { appUserId: "b", amountMicrosProject: 1e6, at: m(1) }, { appUserId: "c", amountMicrosProject: 1e6, at: m(2) },
  ], 3);
  assert.equal(c[0].month, "2026-01"); assert.equal(c[0].size, 2);
  assert.deepEqual(c[0].retention, [1, 0.5, 0]); assert.equal(c[1].size, 1);
  const annual = buildCohorts([{ appUserId: "y", amountMicrosProject: 50e6, periodMonths: 12, at: m(1) }], 3);
  assert.deepEqual(annual[0].retention, [1, 1, 1]);
});

test("ranking alerts", () => {
  const prev = r => (r === undefined ? undefined : { rank: r });
  assert.deepEqual(rankAlerts(prev(undefined), 40, "1", "FR", "free", "all", false).map(a => a.type), ["NEW_COUNTRY"]);
  assert.deepEqual(rankAlerts(prev(null), 40, "1", "FR", "free", "all", true).map(a => a.type), ["TOP_100"]);
  assert.deepEqual(rankAlerts(prev(14), 3, "1", "FR", "free", "all", true).map(a => a.type), ["TOP_10", "JUMP"]);
  assert.deepEqual(rankAlerts(prev(2), 1, "1", "FR", "free", "all", true).map(a => a.type), ["TOP_1"]);
  assert.deepEqual(rankAlerts(prev(5), 30, "1", "FR", "free", "all", true).map(a => a.type), ["DROP"]);
  assert.deepEqual(rankAlerts(prev(5), null, "1", "FR", "free", "all", true).map(a => a.type), ["LEFT_CHART"]);
  assert.deepEqual(rankAlerts(prev(5), 6, "1", "FR", "free", "all", true), []);
  // Notifié : seulement la première fois dans le top 10 ou à la première place, et jamais pour un concurrent.
  const news = (r, best, rank) => rankAlerts({ rank: r, bestRank: best }, rank, "1", "FR", "free", "all", true).filter(isRankingNews).map(a => a.type);
  assert.deepEqual(news(14, 12, 3), ["TOP_10"]); assert.deepEqual(news(14, 4, 3), []); assert.deepEqual(news(null, null, 8), ["TOP_10"]);
  assert.deepEqual(news(2, 2, 1), ["TOP_1"]); assert.deepEqual(news(2, 1, 1), []);
  assert.deepEqual(news(80, 80, 40), []); assert.deepEqual(news(5, 5, 30), []); assert.deepEqual(news(null, 40, 60), []);
  assert.equal(isRankingNews({ type: "TOP_1", first: true, own: false }), false);
});

test("feed parsing + countries + integrations", () => {
  const feed = { feed: { entry: [{ id: { attributes: { "im:id": "11" } } }, { id: { attributes: { "im:id": "22" } } }] } };
  assert.equal(parseChart(feed).get("22"), 2);
  const r = parseReviews({ feed: { entry: { id: { label: "9" }, "im:rating": { label: "5" }, title: { label: "Top" }, content: { label: "Super" }, author: { name: { label: "x" } }, "im:version": { label: "1.0" }, updated: { label: "2026-10-01T10:00:00-07:00" } } } }, "FR");
  assert.equal(r[0].rating, 5); assert.equal(r[0].country, "FR");
  assert.equal(toAlpha2("FRA"), "FR"); assert.equal(toAlpha2("us"), "US"); assert.equal(toAlpha2("ZZZ"), null);
  assert.match(describeEvent({ name: "V2" }, { type: "TOP_10", appName: "V2", rank: 4, cc: "FR", chart: "free", scope: "all" }), /Top 10.*#4 FR/);
  assert.throws(() => sanitizeIntegrations({ slackWebhookUrl: "https://evil.com/x" }));
  assert.equal(sanitizeIntegrations({ slackWebhookUrl: "https://hooks.slack.com/services/a" }).slackWebhookUrl, "https://hooks.slack.com/services/a");
});

test("country rotation covers every storefront within 6 runs", () => {
  const { countriesForRun, PRIORITY_COUNTRIES } = require("../lib/appstore");
  const { ALL_COUNTRIES } = require("../lib/countries");
  const seen = new Set();
  for (let i = 0; i < 6; i++) countriesForRun(i).forEach(c => seen.add(c));
  assert.equal(seen.size, ALL_COUNTRIES.length);
  for (const c of PRIORITY_COUNTRIES) assert.ok(countriesForRun(3).includes(c));
  assert.ok(countriesForRun(0).length < 60);
});

test("v2 marketing feed parsing", () => {
  const { parseChartV2 } = require("../lib/appstore");
  const m = parseChartV2({ feed: { results: [{ id: "5" }, { id: "7" }] } });
  assert.equal(m.get("7"), 2); assert.equal(parseChartV2({}).size, 0);
});

test("setup checklist detects progress", () => {
  const { setupSteps } = require("../lib/api");
  const empty = setupSteps({ config: { entitlements: {} } }, {}, { customers: 0, purchases: 0 });
  assert.equal(empty.next, "products"); assert.equal(empty.progress, 0);
  const ios = setupSteps({ config: { entitlements: { premium: ["m"] }, apple: { bundleId: "a" } }, health: { sdk: { lastAt: 1 } } }, { appStoreConnect: {} }, { customers: 3, purchases: 0 });
  assert.equal(ios.next, "appleNotifications");
  assert.ok(ios.steps.find(s => s.id === "google").optional);
  const done = setupSteps({ config: { entitlements: { premium: ["m"] }, apple: { bundleId: "a" } }, health: { sdk: { lastAt: 1 }, appleNotifications: { lastAt: 1 } } }, { appStoreConnect: {}, apple: {} }, { customers: 3, purchases: 1 });
  assert.equal(done.progress, 1); assert.equal(done.next, null);
});

test("RevenueCat v1 subscriber import mapping", () => {
  const { purchasesFromV1 } = require("../lib/revenuecat");
  const now = Date.parse("2026-10-08T12:00:00Z");
  const ps = purchasesFromV1({
    subscriptions: {
      "com.app.annual": { store: "app_store", purchase_date: "2026-03-01T00:00:00Z", original_purchase_date: "2025-03-01T00:00:00Z", expires_date: "2027-03-01T00:00:00Z", period_type: "normal", is_sandbox: false, price: { amount: 34.99, currency: "eur" } },
      "com.app.monthly": { store: "app_store", purchase_date: "2026-08-01T00:00:00Z", expires_date: "2026-09-01T00:00:00Z", unsubscribe_detected_at: "2026-08-10T00:00:00Z", is_sandbox: false },
      "com.app.trial": { store: "play_store", purchase_date: "2026-10-05T00:00:00Z", expires_date: "2026-10-12T00:00:00Z", period_type: "trial", is_sandbox: false },
    },
    non_subscriptions: { "com.app.lifetime": [{ store: "app_store", purchase_date: "2025-01-01T00:00:00Z", is_sandbox: false }] },
  }, now);
  const by = Object.fromEntries(ps.map(p => [p.productId, p]));
  assert.equal(by["com.app.annual"].status, "active"); assert.equal(by["com.app.annual"].periodMonths, 12); assert.equal(by["com.app.annual"].priceMicros, 34_990_000); assert.equal(by["com.app.annual"].currency, "EUR");
  assert.equal(by["com.app.monthly"].status, "expired"); assert.equal(by["com.app.monthly"].willRenew, false);
  assert.equal(by["com.app.trial"].isTrial, true); assert.equal(by["com.app.trial"].store, "play_store");
  assert.equal(by["com.app.lifetime"].expiresAt, null); assert.ok(by["com.app.lifetime"].id.startsWith("rc_"));
});

test("stripe one-time payment mapping", () => {
  const { stripeOneTimePurchase, appUserIdFrom } = require("../lib/stripe");
  const p = stripeOneTimePurchase({ id: "ch_1", payment_intent: "pi_1", amount_captured: 1599, amount_refunded: 0, created: 1700000000, currency: "eur", livemode: true, paid: true, refunded: false, description: "Carnet", metadata: {}, billing_details: { address: { country: "fr" } } });
  assert.equal(p.id, "pi_1"); assert.equal(p.priceMicros, 15_990_000); assert.equal(p.country, "FR"); assert.equal(p.type, "non_consumable");
  assert.equal(appUserIdFrom({ firebaseUID: "abc" }), "abc"); assert.equal(appUserIdFrom({ foo: "x" }), null);
});

test("RevenueCat-compatible subscriber + events", () => {
  const { toRevenueCatSubscriber, toRevenueCatEvent, promotionalDays } = require("../lib/rccompat");
  const now = Date.now();
  const sub = { id: "100", store: "app_store", productId: "com.useprocess.annual3499", type: "subscription", status: "active", purchasedAt: now - 1e9,
    latestPurchaseAt: now - 1e8, expiresAt: now + 1e9, willRenew: true, isTrial: false, isSandbox: false, priceMicros: 34_990_000, currency: "EUR", periodMonths: 12, billingIssue: false, updatedAt: now };
  const life = { ...sub, id: "200", productId: "com.useprocess.lifetime", type: "non_consumable", expiresAt: null, periodMonths: 0 };
  const r = toRevenueCatSubscriber("u1", [sub, life], { premium: { expiresAt: now + 1e9, productId: sub.productId, purchasedAt: sub.purchasedAt } });
  const s = r.subscriber;
  assert.equal(s.subscriptions["com.useprocess.annual3499"].period_type, "normal");
  assert.ok(Date.parse(s.entitlements.premium.expires_date) > now);
  assert.equal(s.entitlements.premium.product_identifier, "com.useprocess.annual3499");
  assert.equal(s.non_subscriptions["com.useprocess.lifetime"].length, 1);
  assert.equal(promotionalDays("monthly"), 31); assert.equal(promotionalDays("lifetime"), null); assert.equal(promotionalDays("nope"), undefined);
  const conv = toRevenueCatEvent({ type: "TRIAL_CONVERTED", appUserId: "u1", productId: "p", at: now, priceMicros: 9_990_000, currency: "EUR", store: "app_store" }, "e1", ["premium"]);
  assert.equal(conv.type, "RENEWAL"); assert.equal(conv.is_trial_conversion, true); assert.equal(conv.price, 9.99);
  const trial = toRevenueCatEvent({ type: "TRIAL_STARTED", appUserId: "u1", productId: "p", at: now, isTrial: true, priceMicros: 0 }, "e2", []);
  assert.equal(trial.type, "INITIAL_PURCHASE"); assert.equal(trial.period_type, "TRIAL");
  assert.equal(toRevenueCatEvent({ type: "GRANT", appUserId: "u1", at: now }, "e3", []), null);
});

test("currencies: zero-decimal and three-decimal minor units, wider FX table", () => {
  const { minorToMicros, convertMicros } = require("../lib/engine");
  assert.equal(minorToMicros(500, "jpy"), 500e6); assert.equal(minorToMicros(999, "EUR"), 9.99e6); assert.equal(minorToMicros(1500, "KWD"), 1.5e6);
  assert.ok(convertMicros(1000e6, "TWD", "EUR") > 0); assert.ok(convertMicros(100e6, "PHP", "EUR") > 0);
});

test("diffEvents: refund reversed, no reactivation right after purchase", () => {
  const { diffEvents } = require("../lib/engine");
  const base = { id: "t", store: "app_store", productId: "m", type: "subscription", status: "active", purchasedAt: 0, latestPurchaseAt: 1000, expiresAt: Date.now() + 86400000, willRenew: false, isTrial: false, isSandbox: false, priceMicros: 9.99e6, currency: "EUR", periodMonths: 1, billingIssue: false, updatedAt: 2000 };
  assert.deepEqual(diffEvents({ ...base, status: "refunded" }, { ...base, updatedAt: 3000 }), ["REFUND_REVERSED"]);
  assert.deepEqual(diffEvents(base, { ...base, willRenew: true, updatedAt: 1000 + 60000 }), []);
  assert.deepEqual(diffEvents(base, { ...base, willRenew: true, updatedAt: 1000 + 3600000 }), ["UNCANCELLATION"]);
  // Annulation déjà signalée : la reprise compte même quelques minutes après le début de l'essai.
  assert.deepEqual(diffEvents({ ...base, isTrial: true, cancelledAt: 61000 }, { ...base, isTrial: true, willRenew: true, updatedAt: 121000 }), ["UNCANCELLATION"]);
});

test("stripe: MRR with several items and discounts", () => {
  const { subscriptionAmountMinor } = require("../lib/stripe");
  const sub = { items: { data: [{ price: { unit_amount: 1000 }, quantity: 2 }, { price: { unit_amount: 500 }, quantity: 1 }] }, discounts: [{ coupon: { percent_off: 20, duration: "forever" } }] };
  assert.equal(subscriptionAmountMinor(sub), 2000);
  assert.equal(subscriptionAmountMinor({ ...sub, discounts: [{ coupon: { amount_off: 300, duration: "repeating" } }] }), 2200);
  assert.equal(subscriptionAmountMinor({ ...sub, discounts: [{ coupon: { percent_off: 50, duration: "once" } }] }), 2500);
});

test("downloads: analytics report keeps first-time downloads by day and territory", () => {
  const { parseAnalyticsDownloads } = require("../lib/downloads");
  const tsv = ["Date\tApp Name\tApp Apple Identifier\tDownload Type\tTerritory\tCounts",
    "2026-11-19\tV2\t6807027760\tFirst-time download\tFR\t12", "2026-11-19\tV2\t6807027760\tRedownload\tFR\t5",
    "2026-11-19\tV2\t6807027760\tFirst-time download\tUS\t3", "2026-11-20\tV2\t6807027760\tAuto-update\tFR\t40",
    "2026-11-20\tV2\t6807027760\tFirst-time download\tBE\t2", "2026-11-20\tOther\t1\tFirst-time download\tFR\t99"].join("\n");
  const d = parseAnalyticsDownloads(tsv, 6807027760);
  assert.deepEqual(d["2026-11-19"], { units: 15, byCountry: { FR: 12, US: 3 } });
  assert.deepEqual(d["2026-11-20"], { units: 2, byCountry: { BE: 2 } });
});

test("net: private and metadata addresses are refused", async () => {
  const { isPrivateAddress, isPublicUrl } = require("../lib/net");
  for (const ip of ["127.0.0.1", "10.1.2.3", "169.254.169.254", "192.168.1.1", "172.20.0.1", "::1", "fd00::1", "::ffff:10.0.0.1"]) assert.equal(isPrivateAddress(ip), true, ip);
  assert.equal(isPrivateAddress("8.8.8.8"), false);
  assert.equal(await isPublicUrl("http://169.254.169.254/computeMetadata/v1/"), false);
  assert.equal(await isPublicUrl("http://metadata.google.internal/"), false);
  assert.equal(await isPublicUrl("file:///etc/passwd"), false);
});

test("downloads: Apple figures, completed live by SDK installs for days Apple has not published yet", () => {
  const { mergeDownloads } = require("../lib/metrics");
  const apple = { total: 30, byDay: { "2026-11-18": 10, "2026-11-19": 20 }, byCountry: { FR: 30 }, available: true };
  const inst = { total: 12, byDay: { "2026-11-19": 7, "2026-11-20": 4, "2026-11-21": 1 } };
  const m = mergeDownloads(apple, inst);
  assert.deepEqual(m.byDay, { "2026-11-18": 10, "2026-11-19": 20, "2026-11-20": 4, "2026-11-21": 1 });
  assert.equal(m.total, 35); assert.equal(m.source, "mixed");
  const live = mergeDownloads({ total: 0, byDay: {}, byCountry: {}, available: false }, inst);
  assert.equal(live.total, 12); assert.equal(live.source, "live");
  assert.equal(mergeDownloads(apple, { total: 0, byDay: {} }).source, "apple");
  const none = mergeDownloads({ total: 0, byDay: {}, byCountry: {}, available: false }, { total: 0, byDay: {} });
  assert.equal(none.available, false); assert.equal(none.source, null);
});

test("installs: platform from SDK headers, store-only ids are never installs", () => {
  const { sdkPlatform, isStoreOnlyId } = require("../lib/store");
  assert.equal(sdkPlatform(undefined, "MoneyMaker-iOS/1.2.0"), "ios");
  assert.equal(sdkPlatform("iOS", "RevenueCat/5.0 CFNetwork"), "ios");
  assert.equal(sdkPlatform(undefined, "MoneyMaker-Android/1.2.0"), "android");
  assert.equal(sdkPlatform("android", undefined), "android");
  assert.equal(sdkPlatform(undefined, "Mozilla/5.0"), "web");
  assert.equal(sdkPlatform(undefined, "curl/8"), "other");
  assert.equal(isStoreOnlyId("$stripe:cus_1"), true); assert.equal(isStoreOnlyId("$apple:123"), true);
  assert.equal(isStoreOnlyId("$anon:abc"), false); assert.equal(isStoreOnlyId("user_42"), false);
});

test("installs: merged ids count once (RevenueCat rule), reinstall of an existing account is not a new download", () => {
  const { cohortAfterMerge } = require("../lib/store");
  // Nouveau compte créé à la connexion : l'installation anonyme passe au compte.
  assert.deepEqual(cohortAfterMerge({ firstSeenAt: 100, installAt: 100 }, { firstSeenAt: 150 }), { firstSeenAt: 100, installAt: 100, dropInstall: false });
  assert.deepEqual(cohortAfterMerge({ firstSeenAt: 100, installAt: 100 }, null), { firstSeenAt: 100, installAt: 100, dropInstall: false });
  // Compte existant (réinstallation puis connexion) : on retire l'installation, cohorte = premier passage.
  assert.deepEqual(cohortAfterMerge({ firstSeenAt: 500, installAt: 500 }, { firstSeenAt: 10, installAt: 10 }), { firstSeenAt: 10, installAt: 10, dropInstall: true });
  assert.deepEqual(cohortAfterMerge({ firstSeenAt: 500, installAt: 500 }, { firstSeenAt: 10 }), { firstSeenAt: 10, installAt: undefined, dropInstall: true });
  // Sans installation anonyme : seule la cohorte change.
  assert.deepEqual(cohortAfterMerge({ firstSeenAt: 5 }, { firstSeenAt: 10 }), { firstSeenAt: 5, installAt: undefined, dropInstall: false });
});

test("MRR actif : un abonnement résilié sort du MRR tout de suite, mais reste un abonné actif jusqu'à la fin", () => {
  const cancelled = { ...base, id: "c", willRenew: false };
  assert.equal(mrrMicros(cancelled, "EUR", now), 0);
  const m = computeMetrics([base, cancelled], p => p.id, "EUR", now);
  assert.equal(m.mrrMicros, 9_990_000);
  assert.equal(m.activeSubscriptions, 2);
  assert.equal(m.willNotRenew, 1);
});

test("mouvements de MRR : résiliation = perte le jour même, expiration ensuite non recomptée, réactivation rendue", () => {
  const { mrrMovements } = require("../lib/engine");
  const ev = (type, at, extra = {}) => ({ type, appUserId: "u", productId: "monthly", periodMonths: 1, at, ...extra });
  const a = mrrMovements([ev("INITIAL_PURCHASE", 1), ev("CANCELLATION", 2), ev("EXPIRATION", 3)]);
  assert.equal(a.starts.length, 1); assert.equal(a.churns.length, 1); assert.equal(a.churns[0].type, "CANCELLATION");
  const b = mrrMovements([ev("CANCELLATION", 2), ev("UNCANCELLATION", 3)]);
  assert.equal(b.churns.length, 1); assert.equal(b.starts.length, 1); assert.equal(b.starts[0].reactivation, true);
  // Échec de paiement sans résiliation : la perte compte à l'expiration.
  assert.equal(mrrMovements([ev("EXPIRATION", 3, { wasRenewing: true })]).churns.length, 1);
  // Résiliée avant la fenêtre : l'événement d'expiration le dit, pas de double perte.
  assert.equal(mrrMovements([ev("EXPIRATION", 3, { wasRenewing: false })]).churns.length, 0);
  // Les essais ne comptent pas.
  assert.equal(mrrMovements([ev("CANCELLATION", 2, { isTrial: true })]).churns.length, 0);
});

test("type de business : app, SaaS web, ou les deux", () => {
  const { projectKind } = require("../lib/metrics");
  assert.equal(projectKind(["app_store"]), "app");            // Lifteo
  assert.equal(projectKind(["stripe"]), "web");               // Process
  assert.equal(projectKind(["stripe", "app_store"]), "hybrid"); // V2 : app iPhone + paiement Stripe
  assert.equal(projectKind(["stripe"], { ios: 3 }), "hybrid"); // SDK vu dans une app iPhone
  assert.equal(projectKind(["stripe"], { web: 40 }), "web");   // visites du site : pas une app
  assert.equal(projectKind(["promotional"]), null);
  assert.equal(projectKind(["stripe"], {}, "app"), "app");     // réglage manuel
});

test("reçu Apple sans info de renouvellement : jamais une fausse résiliation", () => {
  const now = Date.now();
  const prev = { id: "1", store: "app_store", productId: "a", type: "subscription", status: "active", purchasedAt: now - 9000, latestPurchaseAt: now - 9000,
    expiresAt: now + 864e5 * 365, willRenew: true, isTrial: false, isSandbox: false, priceMicros: 34990000, currency: "EUR", periodMonths: 12, billingIssue: false, updatedAt: now - 1000 };
  const next = { ...prev, willRenew: false, updatedAt: now };
  assert.deepEqual(diffEvents(prev, keepRenewal(prev, next, now)), []);
  assert.equal(keepRenewal(undefined, next, now).willRenew, true);
  // Vraie résiliation connue : conservée, pas de faux réabonnement.
  assert.equal(keepRenewal({ ...prev, willRenew: false }, next, now).willRenew, false);
  // Information fournie par Apple : la résiliation reste signalée.
  assert.deepEqual(diffEvents(prev, next), ["CANCELLATION"]);
});

test("reçu sans info de renouvellement : une vraie résiliation arrivée juste après passe quand même", () => {
  const now = Date.now();
  const receipt = { id: "1", store: "app_store", productId: "a", type: "subscription", status: "active", purchasedAt: now - 9000, latestPurchaseAt: now - 9000,
    expiresAt: now + 864e5 * 365, willRenew: false, isTrial: false, isSandbox: false, priceMicros: 34990000, currency: "EUR", periodMonths: 12, billingIssue: false, updatedAt: now };
  const stored = keepRenewal(undefined, receipt, now);
  const cancel = { ...receipt, updatedAt: now - 2000 };
  assert.ok(stored.updatedAt <= cancel.updatedAt);
  assert.deepEqual(diffEvents(stored, cancel), ["CANCELLATION"]);
});
