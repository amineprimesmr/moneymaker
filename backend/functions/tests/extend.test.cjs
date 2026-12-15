const test = require("node:test"), assert = require("node:assert/strict");
const { APIException } = require("@apple/app-store-server-library");
const A = require("../lib/apple");
const now = Date.now(), base = { store: "app_store", type: "subscription", status: "active", willRenew: true, isTrial: false, isSandbox: false, expiresAt: now + 1e7 };
const code = c => e => e.code === c;

test("jours offerts : bornes", () => {
  assert.equal(A.parseExtendDays(30), 30);
  for (const bad of [0, 91, 1.5, "30", null, undefined, NaN]) assert.throws(() => A.parseExtendDays(bad), code("invalid_days"));
});
test("seul un abonnement Apple payé, actif et renouvelé est prolongé, la production d'abord", () => {
  for (const bad of [{ isTrial: true }, { willRenew: false }, { status: "expired" }, { status: "refunded" }, { store: "promotional" }, { type: "non_consumable" }, { expiresAt: now - 1 }])
    assert.equal(A.extendablePurchase([{ ...base, ...bad }], now), null);
  assert.equal(A.extendablePurchase([{ ...base, id: "s", isSandbox: true, expiresAt: now + 9e9 }, { ...base, id: "p" }], now).id, "p");
});
test("refus certain, limite annuelle et réponse incertaine ne se confondent pas", async () => {
  const c = out => ({ extendSubscriptionRenewalDate: async (_i, r) => { assert.equal(r.extendByDays, 30); if (out instanceof Error) throw out; return out; } });
  assert.equal(await A.callExtend(c({ success: true, effectiveDate: 5 }), "1", 30, "r"), 5);
  await assert.rejects(A.callExtend(c(new APIException(403, 4030005)), "1", 30, "r"), code("extension_limit"));
  await assert.rejects(A.callExtend(c(new APIException(403, 4030004)), "1", 30, "r"), code("extension_refused"));
  await assert.rejects(A.callExtend(c({ success: false }), "1", 30, "r"), code("extension_refused"));
  await assert.rejects(A.callExtend(c(new APIException(500)), "1", 30, "r"), code("apple_uncertain"));
  await assert.rejects(A.callExtend(c(new Error("net")), "1", 30, "r"), code("apple_uncertain"));
});
