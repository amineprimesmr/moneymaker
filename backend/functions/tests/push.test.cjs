const test = require("node:test");
const assert = require("node:assert");
const { sanitizeDevice, wants, eventNotification, foldToday, startOfDay, DEFAULT_PREFS, liveActivityState, rankingNotification } = require("../lib/push");

const project = { id: "p1", name: "MonApp", members: ["u1"], config: {} };
const sale = { type: "INITIAL_PURCHASE", priceMicros: 9_990_000, currency: "EUR", productId: "monthly", periodMonths: 1, country: "FR", isSandbox: false, isTrial: false };

test("device: validates tokens, merges prefs, keeps previous tokens", () => {
  const d = sanitizeDevice("abcdef12-3456", { apnsToken: "AB".repeat(32), env: "sandbox", tz: "Europe/Paris", prefs: { churn: true, bogus: 1 } });
  assert.equal(d.apnsToken, "ab".repeat(32));
  assert.equal(d.env, "sandbox");
  assert.equal(d.prefs.churn, true);
  assert.equal(d.prefs.sales, true);
  assert.equal(d.prefs.bogus, undefined);
  const d2 = sanitizeDevice("abcdef12-3456", { prefs: { sales: false } }, d);
  assert.equal(d2.apnsToken, d.apnsToken);
  assert.equal(d2.prefs.sales, false);
  assert.equal(d2.prefs.churn, true);
  assert.equal(sanitizeDevice("abcdef12-3456", { tz: "Mars/Olympus" }).tz, "UTC");
  assert.throws(() => sanitizeDevice("x", {}), /invalid_device_id/);
  assert.throws(() => sanitizeDevice("abcdef12-3456", { apnsToken: "not hex!" }), /invalid_token/);
  assert.equal(sanitizeDevice("abcdef12-3456", { apnsToken: null }, d).apnsToken, undefined);
});

test("wants: prefs, sandbox, muted projects", () => {
  assert.equal(wants(DEFAULT_PREFS, "p1", sale), true);
  assert.equal(wants({ ...DEFAULT_PREFS, sales: false }, "p1", sale), false);
  assert.equal(wants(DEFAULT_PREFS, "p1", { ...sale, isSandbox: true }), false);
  assert.equal(wants({ ...DEFAULT_PREFS, sandbox: true }, "p1", { ...sale, isSandbox: true }), true);
  assert.equal(wants({ ...DEFAULT_PREFS, mutedProjects: ["p1"] }, "p1", sale), false);
  assert.equal(wants(DEFAULT_PREFS, "p1", { type: "CANCELLATION" }), true); // résiliations notifiées par défaut (comme RevenueCat)
  assert.equal(wants({ ...DEFAULT_PREFS, churn: false }, "p1", { type: "CANCELLATION" }), false);
  assert.equal(wants({ ...DEFAULT_PREFS, churn: false, trials: true }, "p1", { type: "CANCELLATION", isTrial: true }), true); // essai annulé → préférence « essais »
  // Essai : annulé et réactivé notifiés, fin d'essai jamais (avec ou sans annulation avant).
  assert.equal(wants({ ...DEFAULT_PREFS, churn: false }, "p1", { type: "UNCANCELLATION", isTrial: true }), true);
  assert.equal(wants({ ...DEFAULT_PREFS, trials: false }, "p1", { type: "UNCANCELLATION", isTrial: true }), false);
  for (const wasRenewing of [true, false, null]) assert.equal(wants(DEFAULT_PREFS, "p1", { type: "EXPIRATION", isTrial: true, wasRenewing }), false);
  // Abonnement payant : fin silencieuse après une résiliation, notifiée quand rien ne l'a annoncée.
  assert.equal(wants(DEFAULT_PREFS, "p1", { type: "EXPIRATION", isTrial: false, wasRenewing: false }), false);
  for (const wasRenewing of [true, null, undefined]) assert.equal(wants(DEFAULT_PREFS, "p1", { type: "EXPIRATION", isTrial: false, wasRenewing }), true);
  assert.equal(wants(DEFAULT_PREFS, "p1", { type: "UNCANCELLATION", isTrial: false }), true);
  const back = l => eventNotification(project, { ...sale, type: "UNCANCELLATION", isTrial: true }, DEFAULT_PREFS, undefined, "EUR", l).aps.alert.title;
  assert.match(back("fr"), /Essai réactivé/); assert.match(back("de"), /Testphase reaktiviert/);
  for (const type of ["REFUND_REQUESTED", "REFUND_DECLINED", "REFUND_REVERSED"]) assert.equal(wants(DEFAULT_PREFS, "p1", { type }), true);
  assert.equal(wants({ ...DEFAULT_PREFS, refunds: false }, "p1", { type: "REFUND_REQUESTED" }), false);
  assert.equal(wants(DEFAULT_PREFS, "p1", { type: "TEST", isSandbox: true }), true);
});

test("notification: sale is loud, time-sensitive, grouped, with today subtitle", () => {
  const n = eventNotification(project, sale, DEFAULT_PREFS, 120_000_000, "EUR");
  assert.equal(n.aps.alert.title, "🇫🇷 Nouvel abonnement 💰");
  assert.equal(n.aps.alert.subtitle, "MonApp");
  assert.match(n.aps.alert.body, /^Un client vient de s'abonner à monthly mensuel pour 9,99\s€\.$/);
  const en = eventNotification(project, sale, DEFAULT_PREFS, 0, "EUR", "en");
  assert.equal(en.aps.alert.title, "🇫🇷 New Subscription 💰");
  assert.match(en.aps.alert.body, /^A customer just started a subscription of monthly for €?9\.99\s?€?\.$/);
  assert.equal(n.aps.sound, "cash.caf");
  assert.equal(n.aps["interruption-level"], "time-sensitive");
  assert.equal(n.aps["thread-id"], "project-p1");
  assert.equal(eventNotification(project, sale, { ...DEFAULT_PREFS, sound: false }).aps.sound, undefined);
  const trial = eventNotification(project, { ...sale, type: "TRIAL_STARTED", isTrial: true }, DEFAULT_PREFS);
  assert.equal(trial.aps.alert.title, "🇫🇷 Essai démarré 🚀");
  assert.equal(trial.aps.sound, undefined);
  assert.equal(rankingNotification(project, { type: "TOP_1", rank: 1, cc: "FR", chart: "free", appName: "X" }).aps.alert.body, "#1 🇫🇷 FR · Gratuites");
});

test("today: local day start, hourly cumulative, refunds, sandbox ignored", () => {
  const tz = "Europe/Paris", now = Date.UTC(2026, 9, 9, 13, 30); // 15:30 Paris
  const start = startOfDay(tz, now);
  assert.equal(start, Date.UTC(2026, 9, 8, 22, 0));
  const H = 3600000;
  const t = foldToday([{ projectName: "A", tx: [
    { amountMicros: 10e6, currency: "EUR", at: start + 1 * H, kind: "purchase", productId: "m" },
    { amountMicros: 5e6, currency: "EUR", at: start + 3 * H, kind: "renewal" },
    { amountMicros: -10e6, currency: "EUR", at: start + 4 * H, kind: "refund" },
    { amountMicros: 99e6, currency: "EUR", at: start + 2 * H, kind: "purchase", isSandbox: true },
    { amountMicros: 7e6, currency: "EUR", at: start - H, kind: "purchase" },
  ], events: [{ type: "TRIAL_STARTED", at: start + H }, { type: "INITIAL_PURCHASE", at: start + H }, { type: "TRIAL_STARTED", at: start - H }] }], "EUR", tz, start);
  assert.equal(t.revenueMicros, 15e6);
  assert.equal(t.refundsMicros, 10e6);
  assert.equal(t.sales, 1); assert.equal(t.renewals, 1); assert.equal(t.trials, 1); assert.equal(t.newSubscribers, 1);
  assert.equal(t.hourly[0], 0); assert.equal(t.hourly[1], 10e6); assert.equal(t.hourly[3], 15e6); assert.equal(t.hourly[23], 15e6); // courbe des ventes : un remboursement ne la fait pas baisser
  assert.equal(t.last.amountMicros, 5e6);
  const s = liveActivityState(t);
  assert.equal(s.revenueMicros, 5e6); assert.equal(s.sales, 2); // Live Activity : solde net du jour (ventes − remboursements) assert.equal(s.hourly.length, 24); assert.equal(s.hourly[3], 15);
});

test("downloads: sales report parsing keeps first downloads of the app only", () => {
  const { parseSalesReport } = require("../lib/downloads");
  const tsv = ["Provider\tSKU\tUnits\tProduct Type Identifier\tCountry Code\tApple Identifier",
    "APPLE\tx\t12\t1F\tFR\t123", "APPLE\tx\t3\t1F\tUS\t123", "APPLE\tx\t40\t7F\tFR\t123", "APPLE\tx\t5\tIA1\tFR\t123", "APPLE\tx\t9\t1F\tFR\t999"].join("\n");
  const r = parseSalesReport(tsv, 123);
  assert.equal(r.units, 15); assert.deepEqual(r.byCountry, { FR: 12, US: 3 });
});

test("setup: SDK optional for Stripe-only web businesses, required with an app", () => {
  const { setupSteps } = require("../lib/api");
  const creds = { stripe: { secretKey: "sk", webhookSecret: "wh" } };
  const web = setupSteps({ config: { entitlements: { pro: ["x"] }, stripe: { enabled: true } } }, creds, { customers: 1, purchases: 1 });
  assert.equal(web.steps.find(s => s.id === "sdk").optional, true);
  assert.equal(web.progress, 1);
  const app = setupSteps({ config: { entitlements: { pro: ["x"] }, apple: { bundleId: "a.b" } } }, creds, { customers: 1, purchases: 1 });
  assert.equal(app.steps.find(s => s.id === "sdk").optional, false);
});

test("icons: apple-touch-icon and dark variant win, svg/ico ignored", () => {
  const { pickIconFromHtml } = require("../lib/icons");
  const a = `<link rel="icon" href="/favicon.ico" sizes="any"/><link rel="icon" href="/icon-512.png" type="image/png" sizes="512x512"/><link rel="apple-touch-icon" href="/apple-touch-icon.png"/>`;
  assert.equal(pickIconFromHtml(a, "https://10kdesign.xyz"), "https://10kdesign.xyz/apple-touch-icon.png");
  const b = `<link rel="icon" type="image/png" href="/assets/light.png" media="(prefers-color-scheme: light)"><link rel="icon" type="image/png" href="/assets/dark.png" media="(prefers-color-scheme: dark)">`;
  assert.equal(pickIconFromHtml(b, "https://usev2.xyz/"), "https://usev2.xyz/assets/dark.png");
  const c = `<link rel="shortcut icon" href="/favicon.ico?v=3"/><link rel="icon" href="/favicon.svg?v=3" type="image/svg+xml"/><link rel="icon" href="/favicon-32.png?v=3" sizes="32x32" type="image/png"/>`;
  assert.equal(pickIconFromHtml(c, "https://scrollshow.io"), "https://scrollshow.io/favicon.svg?v=3");
});

test("icons: normalised to a 256 px PNG from any image", async () => {
  process.env.MM_ALLOW_PRIVATE_FETCH = "1"; // serveur de test local (bloqué en production)
  const sharp = require("sharp");
  const { fetchIcon } = require("../lib/icons");
  const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="30" fill="#0f0"/></svg>');
  const http = require("http");
  const server = http.createServer((q, r) => { r.setHeader("content-type", "image/svg+xml"); r.end(svg); }).listen(0);
  const png = await fetchIcon({ url: `http://127.0.0.1:${server.address().port}/i.svg`, source: "website" });
  server.close();
  delete process.env.MM_ALLOW_PRIVATE_FETCH;
  const meta = await sharp(png).metadata();
  assert.equal(meta.format, "png"); assert.equal(meta.width, 256); assert.equal(meta.height, 256);
});

test("finance: waterfall from gross to pocket", () => {
  const { computeWaterfall, DEFAULT_FINANCE, sanitizeFinance } = require("../lib/finance");
  const txs = [
    { store: "app_store", amountMicros: 12_000_000, currency: "EUR", country: "FR", kind: "purchase", at: 0 },  // 10 HT, 2 TVA, 1,5 Apple
    { store: "stripe", amountMicros: 100_000_000, currency: "EUR", country: "US", kind: "purchase", at: 0 },     // pas de TVA, 1,75 Stripe
    { store: "app_store", amountMicros: 50_000_000, currency: "EUR", country: "FR", kind: "purchase", isSandbox: true, at: 0 },
  ];
  const w = computeWaterfall(txs, sanitizeFinance({ structure: "micro_services", vatFranchise: false, incomeTaxRate: 0.017 }), "EUR", 30);
  assert.equal(w.grossMicros, 112_000_000);
  assert.equal(w.vatMicros, 2_000_000);
  assert.equal(w.storeFeesMicros, 1_500_000);
  assert.equal(w.paymentFeesMicros, 1_750_000);
  assert.equal(w.netRevenueMicros, 106_750_000);
  assert.equal(w.socialMicros, Math.round(106_750_000 * 0.229));
  assert.equal(w.corporateTaxMicros, 0);
  assert.equal(w.pocketMicros, Math.round(106_750_000 * (1 - 0.229)));
  const sasu = computeWaterfall(txs, DEFAULT_FINANCE, "EUR", 365);
  const profit = 106_750_000 * 0.95;
  assert.equal(sasu.corporateTaxMicros, Math.round(profit * 0.15));
  assert.equal(sasu.pocketMicros, Math.round(profit * 0.85 * (1 - 0.314)));
  assert.throws(() => sanitizeFinance({ socialRate: 2 }), /invalid_socialRate/);
});

test("plan: payouts, deadlines, goal, insights, expenses", () => {
  const plan = require("../lib/plan");
  const { DEFAULT_FINANCE } = require("../lib/finance");
  const now = Date.UTC(2026, 9, 9);
  const p = plan.upcomingPayouts([
    { store: "app_store", amountMicros: 12e6, currency: "EUR", country: "FR", kind: "purchase", at: Date.UTC(2026, 9, 2) },
    { store: "app_store", amountMicros: 12e6, currency: "EUR", country: "FR", kind: "purchase", at: Date.UTC(2026, 8, 20) },
    { store: "stripe", amountMicros: 100e6, currency: "EUR", country: "US", kind: "purchase", at: Date.UTC(2026, 9, 8) },
  ], DEFAULT_FINANCE, "EUR", now);
  assert.equal(p.length, 3);
  assert.equal(p[0].store, "stripe"); assert.equal(p[0].date, Date.UTC(2026, 9, 15));
  assert.equal(p[1].date, Date.UTC(2026, 9, 1) + 33 * 86400000); assert.equal(p[1].amountMicros, 8_500_000);
  const dl = plan.deadlines("sasu_is", { social: 0, corporate: 100e6, vat: 50e6 }, now);
  assert.equal(dl[0].kind, "is"); assert.equal(dl.find(d => d.kind === "vat").date, Date.UTC(2027, 0, 31)); // T4 → 31/01
  assert.equal(dl.find(d => d.kind === "is").date, Date.UTC(2026, 11, 15));
  const hist = Array.from({ length: 30 }, (_, i) => ({ t: now - (29 - i) * 86400000, mrr: 1000e6 + i * 10e6 }));
  const g = plan.goalProjection(hist, 1600e6, now);
  assert.ok(g.etaDate > now); assert.equal(Math.round((g.etaDate - now) / 86400000), 31);
  const ins = plan.detectInsights({ id: "p", name: "App" }, { revenue: 5e6, refunds: 4, billing: 0, countries: ["JP"] },
    { revenuePerDay: 40e6, refundsPerDay: 0.5, billingPerDay: 0, knownCountries: new Set(["FR"]) }, "EUR", now);
  assert.deepEqual(ins.map(i => i.type).sort(), ["FIRST_SALE_COUNTRY", "REFUND_SPIKE", "SALES_DROP"]);
  // Une très bonne journée ne produit plus rien (« Journée record » supprimée).
  assert.deepEqual(plan.detectInsights({ id: "p", name: "App" }, { revenue: 900e6, refunds: 0, billing: 0, countries: ["FR"] },
    { revenuePerDay: 40e6, refundsPerDay: 0.5, billingPerDay: 0, knownCountries: new Set(["FR"]) }, "EUR", now), []);
  assert.equal(plan.expensesOverPeriod([{ id: "a", name: "Serveur", amountMicros: 30.44e6, currency: "EUR", every: "month" }], 30.44, "EUR"), 30_440_000);
});

test("finance: franchise en base — no VAT on Stripe, stores still net of VAT", () => {
  const { computeWaterfall, sanitizeFinance } = require("../lib/finance");
  const s = sanitizeFinance({ structure: "micro_services" });
  assert.equal(s.vatFranchise, true); assert.equal(s.incomeTaxRate, 0);
  const w = computeWaterfall([
    { store: "stripe", amountMicros: 59e6, currency: "EUR", country: "DE", kind: "purchase", at: 0 },
    { store: "app_store", amountMicros: 12e6, currency: "EUR", country: "FR", kind: "purchase", at: 0 },
  ], s, "EUR", 30);
  assert.equal(w.vatMicros, 2_000_000); // seulement la TVA collectée par Apple
  assert.equal(w.socialMicros, Math.round(w.netRevenueMicros * 0.212));
});

test("notifications: refund request, trial cancel and cancellation hint", () => {
  const { eventNotification } = require("../lib/push");
  const project = { id: "p1", name: "V2" };
  const n = eventNotification(project, { type: "REFUND_REQUESTED", priceMicros: 9.99e6, currency: "EUR", productId: "com.app.monthly" }, DEFAULT_PREFS, undefined, "EUR", "fr");
  assert.equal(n.aps.alert.title, "Demande de remboursement ⚠️"); assert.equal(n.aps.alert.subtitle, "V2"); assert.match(n.aps.alert.body, /demander un remboursement/);
  // Même format que RevenueCat : « 🇫🇮 Trial Cancellation ❌ » / « A customer just cancelled their free trial of X Pro weekly. »
  const c = eventNotification(project, { type: "CANCELLATION", isTrial: true, productId: "x", productName: "X Pro", periodMonths: 0.25, country: "FI" }, DEFAULT_PREFS, undefined, "EUR", "en");
  assert.equal(c.aps.alert.title, "🇫🇮 Trial Cancellation ❌");
  assert.equal(c.aps.alert.body, "A customer just cancelled their free trial of X Pro weekly.");
  const r = eventNotification(project, { type: "REFUND", priceMicros: 9.99e6, currency: "EUR", productId: "x" }, DEFAULT_PREFS, undefined, "EUR", "fr");
  assert.match(r.aps.alert.body, /remboursé de 9,99/);
  const named = eventNotification(project, { type: "INITIAL_PURCHASE", priceMicros: 19e6, currency: "EUR", productId: "price_123", productName: "Process Pro" }, DEFAULT_PREFS, undefined, "EUR", "fr");
  assert.match(named.aps.alert.body, /Process Pro/);
});

test("notification : nom de l'app à la place d'un identifiant Apple brut", () => {
  const { eventNotification, DEFAULT_PREFS } = require("../lib/push");
  const n = eventNotification({ id: "p", name: "Upgrade" }, { type: "INITIAL_PURCHASE", priceMicros: 29.99e6, currency: "EUR", productId: "com.v2zero.annual2999", periodMonths: 12 }, DEFAULT_PREFS);
  assert.ok(n.aps.alert.body.includes("Upgrade"), n.aps.alert.body);
  assert.ok(!/v2/i.test(JSON.stringify(n.aps.alert)));
  console.log("exemple :", n.aps.alert);
});
