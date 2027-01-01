// Une action d'un client = une seule notification, et rien d'annoncé avant d'être payé.
// Le faux serveur APNs compte ce qui part vraiment vers l'iPhone ; aucune base ni réseau.
const test = require("node:test");
const assert = require("node:assert");
const { EventEmitter } = require("events");
const { generateKeyPairSync } = require("crypto");

const sent = [];
require("http2").connect = () => Object.assign(new EventEmitter(), {
  unref() {}, closed: false, destroyed: false,
  request(h) {
    const r = Object.assign(new EventEmitter(), { setTimeout() {}, close() {}, end(b) {
      sent.push({ type: h["apns-push-type"], ...JSON.parse(b) });
      setImmediate(() => { r.emit("response", { ":status": 200 }); r.emit("end"); });
    } });
    return r;
  },
});
process.env.APNS_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" });
process.env.APNS_KEY_ID = "TESTKEY";

const { db } = require("../lib/store");
const { pushEvent, pushRanking, wants, eventNotification, DEFAULT_PREFS } = require("../lib/push");
const { diffEvents, notifiedBy, holdUnpaid } = require("../lib/engine");
const { periodUnpaid, storeSubscription } = require("../lib/stripe");
const { fanOut } = require("../lib/integrations");

const project = { id: "p1", name: "MonApp", members: ["u1"], config: {} };
const DAY = 86400000, T = Date.UTC(2026, 11, 19, 20, 46);
let device;
const empty = { docs: [], size: 0, empty: true };
const query = path => ({ where: () => query(path), select: () => query(path), limit: () => query(path), orderBy: () => query(path),
  get: async () => path === "users/u1/devices" ? { docs: [{ data: () => device }] } : empty });
db.collection = path => query(path);
db.doc = () => ({ get: async () => ({ get: () => undefined, data: () => undefined, exists: false }), update: async () => {} });

const phone = (prefs = {}, live = { updateToken: "ab".repeat(16), pushToStartToken: "cd".repeat(16), startedAt: Date.now() }) =>
  ({ id: "d1", env: "production", apnsToken: "ef".repeat(16), widgetPushToken: "aa".repeat(16), liveActivity: live, prefs: { ...DEFAULT_PREFS, ...prefs }, tz: "Europe/Paris", currency: "EUR", lang: "fr" });
const push = async (e, d) => { device = d; sent.length = 0; await pushEvent(project, { priceMicros: 34_990_000, currency: "EUR", productId: "annual", periodMonths: 12, country: "FR", at: Date.now(), purchasedAt: Date.now(), ...e }); return sent.map(s => ({ type: s.type, event: s.aps.event, alert: s.aps.alert })); };
const alerts = l => l.filter(s => s.alert);
const closed = { pushToStartToken: "cd".repeat(16) };

test("a sale rings once: the running Live Activity updates silently", async () => {
  const l = await push({ type: "INITIAL_PURCHASE" }, phone());
  assert.equal(alerts(l).length, 1);
  assert.match(alerts(l)[0].alert.title, /Nouvel abonnement/);
  assert.deepEqual(l.filter(s => s.type === "liveactivity").map(s => [s.event, s.alert]), [["update", undefined]]);
});

test("a refund never shows « +amount » nor opens the Live Activity", async () => {
  for (const live of [undefined, closed]) {
    const l = await push({ type: "REFUND" }, live ? phone({}, live) : phone());
    assert.deepEqual(alerts(l).map(s => s.type), ["alert"]);
    assert.match(alerts(l)[0].alert.title, /Remboursement/);
    assert.ok(!l.some(s => s.event === "start"));
  }
});

test("the Live Activity opens on a sale, never for a muted business", async () => {
  assert.ok((await push({ type: "INITIAL_PURCHASE" }, phone({}, closed))).some(s => s.event === "start" && /^\+34,99/.test(s.alert.title)));
  assert.deepEqual(alerts(await push({ type: "INITIAL_PURCHASE" }, phone({ mutedProjects: ["p1"] }, closed))), []);
  assert.deepEqual(alerts(await push({ type: "INITIAL_PURCHASE" }, phone({ mutedProjects: ["p1"] }))), []);
});

test("rankings: a new country, a return, a first top 10, a rating or a review of one's own app reaches the phone, Slack and Discord", async () => {
  const a = { type: "TOP_10", rank: 8, cc: "FR", chart: "free", appName: "X", own: true };
  const posts = []; const real = global.fetch; global.fetch = async (u, o) => { posts.push(o.body); return { ok: true }; };
  const out = async x => { device = phone(); sent.length = 0; posts.length = 0; await pushRanking(project, x); await fanOut(project, { integrations: { slackWebhookUrl: "https://hooks.slack.com/x" } }, x, "alert"); return [sent.length, posts.length]; };
  try {
    assert.deepEqual(await out({ ...a, first: true }), [1, 1]);
    for (const x of [{ ...a, first: false }, { ...a, first: true, own: false }, { ...a, type: "JUMP" }, { ...a, type: "DROP" }, { ...a, type: "TOP_100" },
      { ...a, type: "NEW_COUNTRY", own: false }, { ...a, type: "NEW_COUNTRY", quiet: true }]) assert.deepEqual(await out(x), [0, 0]);
    assert.deepEqual(await out({ ...a, type: "TOP_100", back: true }), [1, 1]);
    assert.deepEqual(await out({ ...a, type: "NEW_COUNTRY", rank: 38, cc: "SN", scope: "genre" }), [1, 1]);
    assert.equal(sent[0].aps.alert.title, "🌍 Nouveau pays · X"); assert.match(sent[0].aps.alert.body, /^#38 🇸🇳 Sénégal/);
    const note = { type: "NEW_RATING", cc: "FR", chart: "ratings", count: 3, stars: 4.6, rating: 3.9, ratingCount: 98, countries: ["FR", "CI"], appName: "X", own: true };
    assert.deepEqual(await out(note), [1, 1]);
    assert.equal(sent[0].aps.alert.title, "⭐️ 3 nouvelles notes · X"); assert.equal(sent[0].aps.alert.body, "★★★★★ · 🇫🇷 France +1 · moyenne 3,9 sur 98 notes");
    await out({ ...note, type: "NEW_REVIEW", stars: 2, title: "Bof", content: "Trop cher" });
    assert.equal(sent[0].aps.alert.title, "💬 Nouvel avis ★★☆☆☆ · X"); assert.equal(sent[0].aps.alert.body, "🇫🇷 France · Bof : Trop cher");
    // Chaque réglage coupe seulement ses alertes.
    device = phone({ ratings: false }); sent.length = 0; await pushRanking(project, note); await pushRanking(project, { ...a, first: true }); assert.equal(sent.length, 1);
  } finally { global.fetch = real; }
});

// ── Une action, deux événements ──
const titles = (evs, prefs = DEFAULT_PREFS) => evs.map(type => ({ type, notifiedBy: notifiedBy(type, evs), priceMicros: 19e6, currency: "EUR", productId: "pro", isTrial: false }))
  .filter(e => wants(prefs, "p1", e)).map(e => eventNotification(project, e, prefs).aps.alert);

test("one change that yields two events notifies once, with the amount", () => {
  const paid = titles(["RENEWAL", "BILLING_RECOVERED"]);
  assert.equal(paid.length, 1);
  assert.match(paid[0].title, /Paiement récupéré/); assert.match(paid[0].body, /19,00\s€/);
  assert.deepEqual(titles(["PRODUCT_CHANGE", "RENEWAL"]).map(a => a.title), ["Renouvellement 💰"]);
  assert.deepEqual(titles(["PRODUCT_CHANGE"]).map(a => a.title), ["Changement de formule 🔄"]);
  // L'événement principal est coupé dans les réglages : l'autre prend le relais.
  assert.deepEqual(titles(["RENEWAL", "BILLING_RECOVERED"], { ...DEFAULT_PREFS, billing: false }).map(a => a.title), ["Renouvellement 💰"]);
});

// ── Stripe : la période avance une heure avant le prélèvement ──
const sub = (o = {}) => ({ id: "s1", store: "stripe", productId: "pro", type: "subscription", status: "active", purchasedAt: T - 30 * DAY, latestPurchaseAt: T - 30 * DAY, expiresAt: T,
  willRenew: true, isTrial: false, isSandbox: false, priceMicros: 19e6, currency: "EUR", periodMonths: 1, billingIssue: false, updatedAt: T - 30 * DAY, ...o });
const next = (o = {}) => sub({ latestPurchaseAt: T, expiresAt: Date.now() + 30 * DAY, updatedAt: T + 60000, ...o });

test("Stripe renewal is announced when paid, never when the period opens", () => {
  const opened = holdUnpaid(sub(), next());
  assert.deepEqual(diffEvents(sub(), opened), []);
  assert.deepEqual(diffEvents(opened, next()), ["RENEWAL"]);
  // Prélèvement refusé : seulement le problème de paiement, puis une seule annonce quand il passe.
  const refused = holdUnpaid(opened, next({ status: "billing_retry", billingIssue: true }));
  assert.deepEqual(diffEvents(opened, refused), ["BILLING_ISSUE"]);
  assert.equal(titles(diffEvents(refused, next())).length, 1);
});

test("a Stripe trial converts when paid, not one hour before", () => {
  const trial = sub({ isTrial: true });
  const ended = holdUnpaid(trial, next());
  assert.equal(ended.isTrial, true);
  assert.deepEqual(diffEvents(trial, ended), []);
  assert.deepEqual(diffEvents(ended, next()), ["TRIAL_CONVERTED"]);
});

test("periodUnpaid reads the invoice only for a new period; incomplete subscriptions are not customers", async () => {
  let reads = 0;
  const stripe = status => ({ invoices: { retrieve: async () => { reads++; if (!status) throw new Error("permission"); return { status }; } } });
  const s = (start, o = {}) => ({ start_date: 1000, latest_invoice: "in_1", items: { data: [{ current_period_start: start }] }, ...o });
  assert.equal(await periodUnpaid(stripe("draft"), s(1000)), false); assert.equal(reads, 0);
  assert.equal(await periodUnpaid(stripe("draft"), s(2000)), true);
  assert.equal(await periodUnpaid(stripe("open"), s(2000)), true);
  assert.equal(await periodUnpaid(stripe("paid"), s(2000)), false);
  assert.equal(await periodUnpaid(stripe(null), s(2000)), false); // clé sans droit de lecture : comme avant
  assert.equal(await periodUnpaid(undefined, s(2000)), false);
  assert.deepEqual(await storeSubscription(project, { id: "s", status: "incomplete", customer: "c" }), { events: [], entitlements: {} });
});
