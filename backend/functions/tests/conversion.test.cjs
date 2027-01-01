const test = require("node:test");
const assert = require("node:assert");
const C = require("../lib/conversion");
const P = require("../lib/posthog");
const now = Date.parse("2027-01-01T12:00:00Z");
const row = (version, day, n) => ({ version, day, installs: n[0], onboarding: n[1], paywall: n[1], start: n[2], subscribed: n[3], trial: n[4], paid: n[5] });
const build = (rows, screens = []) => C.buildConversion({ days: 7, now, rows, screens, onboardingEndsAfterPaywall: true, tracked: [], medianSecondsToPurchase: null });

test("le total est la somme des versions et des jours, essais et payants séparés", () => {
  const c = build([row("1.9", "2026-12-30", [100, 70, 40, 6, 2, 4]), row("1.10", "2026-12-31", [200, 180, 90, 12, 5, 7]), row("1.9", "2026-12-22", [60, 30, 10, 2, 0, 2])]);
  const [all, a, b] = c.groups;
  assert.deepStrictEqual(c.groups.map(g => g.version), [null, "1.10", "1.9"]);
  assert.strictEqual(all.counts.installs, 300); assert.strictEqual(all.counts.paid, 11); assert.strictEqual(all.counts.trial, 7);
  for (const k of ["installs", "paywall", "subscribed", "paid"]) {
    assert.strictEqual(all.daily[k].reduce((x, y) => x + y, 0), all.counts[k]);
    assert.strictEqual(a.counts[k] + b.counts[k], all.counts[k]);
  }
  assert.strictEqual(all.previous.installs, 60);
  assert.strictEqual(c.dayKeys.at(-1), "2027-01-01"); assert.strictEqual(c.dayKeys.length, 7);
});

test("une version n'est dite meilleure que si le hasard ne suffit pas", () => {
  assert.strictEqual(C.compareRates(81, 100, 60, 100), "better");
  assert.strictEqual(C.compareRates(60, 100, 81, 100), "worse");
  assert.strictEqual(C.compareRates(4, 120, 3, 110), undefined);
  assert.strictEqual(C.compareRates(8, 8, 300, 1000), undefined);
});

test("écrans dans l'ordre vécu, noms lisibles", () => {
  const c = build([row("1", "2026-12-31", [10, 5, 1, 0, 0, 0])], [
    { version: "1", name: "onboarding/program/goal", seen: 5, left: 1, seconds: 90 }, { version: "1", name: "onboarding/intro/age", seen: 9, left: 4, seconds: 5 }]);
  assert.deepStrictEqual(c.groups[0].screens.map(s => [s.label, s.left]), [["Intro · Age", 4], ["Program · Goal", 1]]);
  assert.strictEqual(C.screenLabel("onboarding/question/perf_pushUps"), "Question · Perf push ups");
});

test("un achat lancé ou annulé n'est jamais pris pour un achat", () => {
  assert.strictEqual(P.suggestMapping([{ event: "purchase_started" }, { event: "purchase_cancelled" }]).purchase, undefined);
});
