const test = require("node:test");
const assert = require("node:assert");
const g = require("../lib/growth");

const offerings = { default: { packages: [] }, promo: { packages: [] }, fr: { packages: [] }, b: { packages: [] } };
const ids = new Set(Object.keys(offerings));
const code = c => e => e.code === c;

test("version comparison", () => {
  assert.equal(g.compareVersions("1.10", "1.9"), 1);
  assert.equal(g.compareVersions("2.0", "2.0.0"), 0);
  assert.equal(g.compareVersions("1.2.3", "1.3"), -1);
});

test("rule matching", () => {
  const c = { countries: ["FR", "BE"], platforms: ["ios"], appVersionMin: "2.0", appVersionMax: "3.0", attributes: { plan: "pro" }, newCustomersOnly: true };
  const ok = { country: "fr", platform: "ios", appVersion: "2.5.1", attributes: { plan: "pro" }, isNewCustomer: true };
  assert.equal(g.matchConditions(c, ok), true);
  assert.equal(g.matchConditions(c, { ...ok, country: "US" }), false);
  assert.equal(g.matchConditions(c, { ...ok, platform: "android" }), false);
  assert.equal(g.matchConditions(c, { ...ok, appVersion: "1.9" }), false);
  assert.equal(g.matchConditions(c, { ...ok, appVersion: "3.0.1" }), false);
  assert.equal(g.matchConditions(c, { ...ok, attributes: {} }), false);
  assert.equal(g.matchConditions(c, { ...ok, isNewCustomer: false }), false);
  assert.equal(g.matchConditions(c, { ...ok, country: undefined }), false, "missing context never matches");
  assert.equal(g.matchConditions({}, {}), true);
});

test("targeting: first match wins, placements fall back", () => {
  const targeting = g.sanitizeTargeting({
    rules: [{ id: "r1", conditions: { countries: ["fr"] }, offeringId: "fr" }, { id: "r2", conditions: { platforms: ["ios"] }, offeringId: "promo" }],
    placements: { onboarding: { offeringId: "promo" }, settings: { rules: [{ id: "p1", conditions: { platforms: ["android"] }, offeringId: "b" }] }, empty: {} },
  }, ids);
  const cfg = { offerings, currentOffering: "default", targeting };
  let r = g.resolveOfferings(cfg, { country: "FR", platform: "ios" });
  assert.equal(r.current, "fr");
  assert.deepEqual(r.placements, { onboarding: "promo", settings: "fr", empty: "fr" });
  r = g.resolveOfferings(cfg, { country: "US", platform: "android" });
  assert.equal(r.current, "default");
  assert.equal(r.placements.settings, "b");
  assert.throws(() => g.sanitizeTargeting({ rules: [{ offeringId: "nope" }] }, ids), code("unknown_offering"));
});

test("assignment is deterministic and respects weights", () => {
  const exp = { id: "exp1", variants: [{ id: "a", offeringId: "default", weight: 1 }, { id: "b", offeringId: "b", weight: 3 }] };
  assert.equal(g.assignVariant("user-42", exp).id, g.assignVariant("user-42", exp).id);
  const n = 20000, counts = { a: 0, b: 0 };
  for (let i = 0; i < n; i++) counts[g.assignVariant(`u${i}`, exp).id]++;
  assert.ok(Math.abs(counts.b / n - 0.75) < 0.02, `b share ${counts.b / n}`);
  const zero = { id: "e", variants: [{ id: "a", offeringId: "default", weight: 0 }, { id: "b", offeringId: "b", weight: 1 }] };
  for (let i = 0; i < 200; i++) assert.equal(g.assignVariant(`u${i}`, zero).id, "b");
  // Independent across experiments
  const other = { ...exp, id: "exp2" };
  let same = 0;
  for (let i = 0; i < 2000; i++) same += g.assignVariant(`u${i}`, exp).id === g.assignVariant(`u${i}`, other).id ? 1 : 0;
  assert.ok(same < 1900);
});

test("experiments override targeting for enrolled users", () => {
  const experiments = g.sanitizeExperiments([{ id: "x", name: "Prix", status: "running", variants: [{ id: "ctrl", offeringId: "default", weight: 1 }, { id: "test", offeringId: "b", weight: 1 }] }], ids, [], 1000);
  assert.equal(experiments[0].startedAt, 1000);
  const targeting = { rules: [{ id: "r", conditions: {}, offeringId: "promo" }], placements: {} };
  const r = g.resolveOfferings({ offerings, targeting, experiments }, { appUserId: "u1" });
  assert.ok(["default", "b"].includes(r.current));
  assert.equal(r.experiments.length, 1);
  assert.equal(g.resolveOfferings({ offerings, targeting, experiments }, {}).current, "promo", "no appUserId → no experiment");
});

test("experiment validation", () => {
  const base = { id: "x", status: "running", variants: [{ id: "a", offeringId: "default" }, { id: "b", offeringId: "b" }] };
  const prev = g.sanitizeExperiments([base], ids, [], 5);
  assert.throws(() => g.sanitizeExperiments([{ ...base, variants: [{ id: "a", offeringId: "default" }, { id: "b", offeringId: "promo" }] }], ids, prev), code("experiment_locked"));
  const stopped = g.sanitizeExperiments([{ ...base, status: "stopped" }], ids, prev, 99);
  assert.equal(stopped[0].startedAt, 5);
  assert.equal(stopped[0].stoppedAt, 99);
  assert.throws(() => g.sanitizeExperiments([{ ...base, status: "running" }], ids, stopped), code("experiment_stopped"));
  assert.throws(() => g.sanitizeExperiments([{ ...base, variants: [base.variants[0]] }], ids), code("invalid_variants"));
});

test("paywall validation", () => {
  const p = g.sanitizePaywall({ template: "cards", title: "Pro", features: [{ icon: "star.fill", text: "Illimité" }], colors: { accent: "#00d084" }, localizations: { en: { title: "Pro" } }, closeDelay: 3 });
  assert.equal(p.template, "cards");
  assert.equal(p.showCloseButton, true);
  assert.throws(() => g.sanitizePaywall({ template: "fancy" }), code("invalid_paywall_template"));
  assert.throws(() => g.sanitizePaywall({ colors: { accent: "red" } }), code("invalid_paywall_color"));
  assert.throws(() => g.sanitizePaywall({ heroImage: "http://x" }), code("invalid_paywall_hero_image"));
  assert.throws(() => g.sanitizeOfferings({ x: { packages: [], paywall: { closeDelay: 99 } } }), code("invalid_paywall_close_delay"));
});

test("results attribution and stats", () => {
  const variants = [{ id: "a", offeringId: "default", weight: 1 }, { id: "b", offeringId: "b", weight: 1 }];
  const enrollments = [{ appUserId: "u1", variant: "a", at: 100 }, { appUserId: "u2", variant: "a", at: 100 }, { appUserId: "u3", variant: "b", at: 100 }, { appUserId: "u4", variant: "b", at: 100 }];
  const tx = [
    { appUserId: "u1", at: 50, kind: "purchase", amountMicrosProject: 9e6 }, // before enrollment
    { appUserId: "u3", at: 150, kind: "purchase", amountMicrosProject: 10e6 },
    { appUserId: "u3", at: 250, kind: "renewal", amountMicrosProject: 10e6 },
    { appUserId: "u4", at: 150, kind: "purchase", amountMicrosProject: 10e6, isSandbox: true },
    { appUserId: "zz", at: 150, kind: "purchase", amountMicrosProject: 10e6 },
  ];
  const [a, b] = g.aggregateResults(variants, enrollments, tx, { a: 10, b: 8 });
  assert.deepEqual([a.enrolled, a.conversions, a.revenueMicros, a.impressions], [2, 0, 0, 10]);
  assert.deepEqual([b.enrolled, b.conversions, b.revenueMicros], [2, 1, 20e6]);
  assert.equal(b.conversionRate, 0.5);
  assert.equal(b.arpuMicros, 10e6);
  assert.ok(b.probabilityToBeBest > a.probabilityToBeBest);
});

test("results follow buyers merged into an account", async () => {
  const variants = [{ id: "a", offeringId: "default", weight: 1 }, { id: "b", offeringId: "b", weight: 1 }];
  const enrollments = [{ appUserId: "u1", variant: "a", at: 100 }, { appUserId: "u2", variant: "b", at: 100 }];
  const tx = ["$anon:1", "$anon:2", "$anon:lost", "$anon:loop"].map(appUserId => ({ appUserId, at: 150, kind: "purchase", amountMicrosProject: 10e6 }));
  const merged = { "$anon:1": "u1", "$anon:2": "mid", mid: "u2", "$anon:loop": "$anon:loop" };
  const followed = await g.followMergedBuyers(enrollments, tx, async ids => ids.map(id => merged[id] ?? null));
  const [a, b] = g.aggregateResults(variants, enrollments, followed);
  assert.deepEqual([a.conversions, a.revenueMicros, b.conversions, b.revenueMicros], [1, 10e6, 1, 10e6]);
  assert.deepEqual(followed.slice(2).map(t => t.appUserId), ["$anon:lost", "$anon:loop"]);
});

test("probability to be best", () => {
  const eq = g.probabilityToBeBest([{ enrolled: 1000, conversions: 50 }, { enrolled: 1000, conversions: 50 }]);
  assert.ok(Math.abs(eq[0] - 0.5) < 0.01);
  const clear = g.probabilityToBeBest([{ enrolled: 5000, conversions: 250 }, { enrolled: 5000, conversions: 350 }]);
  assert.ok(clear[1] > 0.99);
  const three = g.probabilityToBeBest([{ enrolled: 100, conversions: 5 }, { enrolled: 100, conversions: 6 }, { enrolled: 100, conversions: 7 }]);
  assert.ok(Math.abs(three.reduce((s, x) => s + x, 0) - 1) < 1e-9);
  assert.ok(three[2] > three[1] && three[1] > three[0]);
});

// ── Public d'un test (comme RevenueCat) ────────────────────────────────────
const run = (over = {}) => g.sanitizeExperiments([{ id: "x", status: "running", variants: [{ id: "a", offeringId: "default" }, { id: "b", offeringId: "b" }], ...over }], ids, [], 1000)[0];
const cfgOf = (...experiments) => ({ offerings, currentOffering: "default", experiments });

test("audience: only matching devices enter", () => {
  const cfg = cfgOf(run({ audience: { platforms: ["ios"], appVersionMin: "1.2" } }));
  const ctx = { appUserId: "u1", platform: "ios", appVersion: "1.2" };
  assert.equal(g.resolveOfferings(cfg, ctx).experiments.length, 1);
  assert.deepEqual(g.resolveOfferings(cfg, ctx).entered, ["x"]);
  for (const out of [{ appVersion: "1.1" }, { appVersion: undefined }, { platform: "android" }, { platform: undefined }]) {
    const r = g.resolveOfferings(cfg, { ...ctx, ...out });
    assert.equal(r.experiments.length, 0, JSON.stringify(out));
    assert.equal(r.current, "default");
  }
  const t = { ...cfg, targeting: { rules: [{ id: "r", conditions: { platforms: ["android"] }, offeringId: "promo" }], placements: {} } };
  assert.equal(g.resolveOfferings(t, { ...ctx, platform: "android" }).current, "promo", "outside the audience, targeting applies");
});

test("enrolled user: keeps the variant, but never on a device that cannot show it", () => {
  const exp = run({ audience: { platforms: ["ios"], appVersionMin: "1.2", countries: ["FR"] } });
  const cfg = cfgOf(exp), ctx = { appUserId: "u1", platform: "ios", appVersion: "1.2", country: "FR" };
  for (const v of ["a", "b"]) {
    const r = g.resolveOfferings(cfg, { ...ctx, country: "BE" }, { x: v });
    assert.equal(r.experiments[0].variant, v, "stays in after leaving the country");
    assert.deepEqual(r.entered, []);
  }
  assert.equal(g.resolveOfferings(cfg, { ...ctx, platform: "android" }, { x: "b" }).current, "default");
  assert.equal(g.resolveOfferings(cfg, { ...ctx, appVersion: "1.1" }, { x: "b" }).current, "default");
});

test("enrollment type: new customers only, or everyone", () => {
  const ctx = { appUserId: "u1" };
  const only = cfgOf(run({ enrollment: "new" }));
  assert.equal(g.resolveOfferings(only, { ...ctx, firstSeenAt: 999 }).experiments.length, 0);
  assert.equal(g.resolveOfferings(only, { ...ctx, firstSeenAt: 1001 }).experiments.length, 1);
  assert.equal(g.resolveOfferings(only, ctx).experiments.length, 1, "first request ever");
  assert.equal(g.resolveOfferings(cfgOf(run()), { ...ctx, firstSeenAt: 1 }).experiments.length, 1);
  assert.throws(() => run({ enrollment: "old" }), code("invalid_enrollment"));
});

test("percentage: share of the audience, still split evenly", () => {
  const cfg = cfgOf(run({ percentage: 20 }));
  const n = 20000, c = { a: 0, b: 0 };
  for (let i = 0; i < n; i++) { const e = g.resolveOfferings(cfg, { appUserId: `u${i}` }).experiments[0]; if (e) c[e.variant]++; }
  assert.ok(Math.abs((c.a + c.b) / n - 0.2) < 0.02, JSON.stringify(c));
  assert.ok(Math.abs(c.a / (c.a + c.b) - 0.5) < 0.03, JSON.stringify(c));
  const more = cfgOf(run({ percentage: 60 }));
  for (let i = 0; i < 500; i++) if (g.resolveOfferings(cfg, { appUserId: `u${i}` }).experiments.length) assert.equal(g.resolveOfferings(more, { appUserId: `u${i}` }).experiments.length, 1, "raising keeps everyone");
  assert.throws(() => run({ percentage: 5 }), code("invalid_percentage"));
});

test("several experiments: list order is the priority, one per customer", () => {
  const fr = run({ id: "fr", audience: { countries: ["FR"] } }), all = run({ id: "all" });
  const cfg = cfgOf(fr, all);
  assert.equal(g.resolveOfferings(cfg, { appUserId: "u", country: "FR" }).experiments[0].experimentId, "fr");
  assert.equal(g.resolveOfferings(cfg, { appUserId: "u", country: "US" }).experiments[0].experimentId, "all");
  const r = g.resolveOfferings(cfg, { appUserId: "u", country: "FR" }, { all: "b" });
  assert.deepEqual(r.experiments.map(e => e.experimentId), ["all"], "already enrolled elsewhere");
});

test("pause and stop", () => {
  const exp = run();
  const paused = g.sanitizeExperiments([{ ...exp, status: "paused" }], ids, [exp])[0];
  assert.equal(paused.startedAt, 1000);
  assert.equal(g.resolveOfferings(cfgOf(paused), { appUserId: "new" }).experiments.length, 0, "nobody new");
  assert.equal(g.resolveOfferings(cfgOf(paused), { appUserId: "u" }, { x: "b" }).current, "b", "enrolled keep their variant");
  assert.equal(g.sanitizeExperiments([{ ...paused, status: "running" }], ids, [paused])[0].status, "running");
  const stopped = g.sanitizeExperiments([{ ...exp, status: "stopped" }], ids, [exp], 5000)[0];
  assert.equal(g.resolveOfferings(cfgOf(stopped), { appUserId: "u" }, { x: "b" }).current, "default");
  assert.throws(() => run({ status: "paused" }), code("invalid_experiment_status"));
});

test("a started experiment is frozen, except its percentage and name", () => {
  const exp = run({ audience: { platforms: ["ios"], appVersionMin: "1.2" }, enrollment: "new" });
  const edit = o => g.sanitizeExperiments([{ ...exp, ...o }], ids, [exp])[0];
  assert.throws(() => edit({ audience: { platforms: ["ios"] } }), code("experiment_locked"));
  assert.throws(() => edit({ audience: null }), code("experiment_locked"));
  assert.throws(() => edit({ enrollment: "all" }), code("experiment_locked"));
  assert.throws(() => edit({ placement: "settings" }), code("experiment_locked"));
  assert.throws(() => edit({ status: "draft" }), code("experiment_locked"));
  assert.equal(edit({ percentage: 50, name: "Nouveau nom" }).percentage, 50);
  // Firestore may return maps with another key order, and older clients leave the new fields out.
  assert.ok(edit({ audience: { appVersionMin: "1.2", platforms: ["ios"] } }));
  const { audience, enrollment, ...old } = exp;
  assert.deepEqual(g.sanitizeExperiments([old], ids, [exp])[0].audience, exp.audience);
});

test("start refused when a platform would lose a plan (V2, 2 Dec. 2026)", () => {
  const off = {
    default: { packages: [{ id: "monthly", productIds: { app_store: "m", play_store: "monthly" } }, { id: "annual", productIds: { app_store: "a", play_store: "annual" } }, { id: "lifetime", productIds: { app_store: "l", play_store: "lifetime" } }] },
    "prix-b": { packages: [{ id: "weekly", productIds: { app_store: "w" } }, { id: "annual", productIds: { app_store: "a", play_store: "annual" } }, { id: "lifetime", productIds: { app_store: "l", play_store: "lifetime" } }] },
  };
  const set = new Set(Object.keys(off)), variants = [{ id: "a", offeringId: "default" }, { id: "b", offeringId: "prix-b" }];
  const start = (over = {}) => g.sanitizeExperiments([{ id: "prix", status: "running", variants, ...over }], set, [], 1, off)[0];
  assert.throws(() => start(), e => e.code === "experiment_missing_products" && /prix-b.*Android.*weekly/.test(e.message));
  assert.equal(start({ status: "draft" }).status, "draft", "drafts are free");
  const ok = start({ audience: { platforms: ["ios"], appVersionMin: "1.2" } });
  assert.equal(ok.status, "running");
  assert.equal(g.sanitizeExperiments([{ ...ok, name: "x" }], set, [ok], 2, off)[0].name, "x", "not re-checked once running");
  // Missing the same way in every variant: nobody loses anything.
  const same = { default: { packages: [{ id: "life", productIds: { app_store: "l" } }, { id: "m", productIds: { app_store: "m", play_store: "m" } }] }, b: { packages: [{ id: "life", productIds: { app_store: "l2" } }, { id: "m", productIds: { app_store: "m2", play_store: "m2" } }] } };
  assert.deepEqual(g.missingProducts({ variants: [{ id: "a", offeringId: "default", weight: 1 }, { id: "b", offeringId: "b", weight: 1 }] }, same), []);
  // Real resolution with the V2 config.
  const cfg = { offerings: off, currentOffering: "default", experiments: [ok] };
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    seen.add(g.resolveOfferings(cfg, { appUserId: `u${i}`, platform: "ios", appVersion: "1.2" }).current);
    for (const ctx of [{ platform: "ios", appVersion: "1.1" }, { platform: "ios", appVersion: "1.0" }, { platform: "android", appVersion: "2.0" }])
      assert.equal(g.resolveOfferings(cfg, { appUserId: `u${i}`, ...ctx }).current, "default");
  }
  assert.deepEqual([...seen].sort(), ["default", "prix-b"]);
});
