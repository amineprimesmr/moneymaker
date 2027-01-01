const test = require("node:test");
const assert = require("node:assert/strict");
const { computeWaterfall, feesOf, netTx, netPrice, sanitizeFinance, DEFAULT_FINANCE: S } = require("../lib/finance");
const { appleFiscalMonth, upcomingPayouts } = require("../lib/plan");
const { realFeeMicros } = require("../lib/stripeFees");

const apple = (amount, extra = {}) => ({ store: "app_store", amountMicros: amount * 1e6, currency: "EUR", country: "FR", kind: amount < 0 ? "refund" : "purchase", at: Date.UTC(2026, 11, 20), ...extra });
const stripe = (amount, extra = {}) => ({ ...apple(amount), store: "stripe", ...extra });
const day = t => new Date(t).toISOString().slice(0, 10);

test("Apple : 22,99 € en France = 3,83 € de TVA, 2,87 € de commission, 16,28 € pour toi", () => {
  const w = computeWaterfall([apple(22.99)], S, "EUR", 30);
  assert.equal((w.vatMicros / 1e6).toFixed(2), "3.83");
  assert.equal((w.storeFeesMicros / 1e6).toFixed(2), "2.87");
  assert.equal((w.netRevenueMicros / 1e6).toFixed(2), "16.28");
  assert.equal(w.grossMicros, w.withheldMicros + w.affiliateMicros + w.netRevenueMicros);
});

test("Apple hors Small Business : 26 % dans l'UE depuis octobre 2026, 30 % ailleurs et avant", () => {
  const s = { ...S, appleSmallBusiness: false }, net = t => Math.round(feesOf(t, s).netMicros);
  assert.equal(net(apple(12)), 7_400_000);
  assert.equal(net(apple(12, { at: Date.UTC(2026, 8, 20) })), 7_000_000);
  assert.equal(net(apple(10, { country: "US" })), 7_000_000);
});

test("Stripe : frais réels quand ils sont connus, sinon estimés ; aucune TVA retirée", () => {
  assert.equal(feesOf(stripe(100), S).paymentFeeMicros, 1_750_000);
  assert.equal(feesOf(stripe(100), S).estimated, true);
  const real = feesOf(stripe(100, { feeMicros: 2_750_000 }), S);
  assert.equal(real.netMicros, 97_250_000); assert.equal(real.estimated, false); assert.equal(real.vatMicros, 0);
  assert.equal(realFeeMicros(20e6, { amount: 1800, fee: 90 }), 1_000_000); // payé en $, versé en € : même part
  assert.equal(realFeeMicros(20e6, "txn_1"), null);
  assert.ok(feesOf(stripe(0.1), S).netMicros >= 0);
});

test("remboursement : le store rend tout, Stripe garde ses frais", () => {
  assert.equal(computeWaterfall([apple(12), apple(-12)], S, "EUR", 30).netRevenueMicros, 0);
  const w = computeWaterfall([stripe(100), stripe(-100)], S, "EUR", 30);
  assert.equal(w.netRevenueMicros, -1_750_000); assert.equal(w.refundsMicros, 100e6); assert.equal(w.grossMicros, 0);
  assert.equal(netPrice({ store: "app_store", priceMicros: 12e6, currency: "EUR", country: "FR", at: 0 }, S, true).priceMicros, 8_500_000);
  assert.equal(netPrice({ store: "stripe", priceMicros: 100e6, currency: "EUR", at: 0 }, S, true).priceMicros, 100e6);
});

test("sans les frais : la somme des ventes nettes est celle du détail, achats de test exclus", () => {
  const txs = [apple(22.99), apple(9.99, { country: "DE" }), stripe(59, { feeMicros: 1_135_000 }), apple(-9.99, { country: "DE" }), apple(50, { isSandbox: true })];
  const w = computeWaterfall(txs, S, "EUR", 30);
  const sum = txs.filter(t => !t.isSandbox).reduce((a, t) => a + netTx(t, S).amountMicros, 0);
  assert.ok(Math.abs(sum - w.netRevenueMicros) <= 3);
  assert.equal(netTx({ ...stripe(100), amountMicrosProject: 200e6 }, S).amountMicrosProject, 196_500_000);
});

test("réglages : les anciens réglages fiscaux disparaissent", () => {
  const s = sanitizeFinance({ appleSmallBusiness: false, structure: "sasu_is", socialRate: 0.2 }, { ...S, structure: "micro_vente", incomeTaxRate: 0.01, stripePercent: 0.02 });
  assert.deepEqual(s, { ...S, appleSmallBusiness: false, stripePercent: 0.02 });
  assert.throws(() => sanitizeFinance({ stripePercent: 2 }), /invalid_stripePercent/);
});

test("mois fiscaux d'Apple et dates de virement 2026-2027", () => {
  const m = (...d) => { const r = appleFiscalMonth(Date.UTC(...d)); return [day(r.from), day(r.to - 1), day(r.named).slice(0, 7), day(r.paidAt)]; };
  assert.deepEqual(m(2026, 9, 31, 23), ["2026-09-27", "2026-10-31", "2026-10", "2026-12-03"]);
  assert.deepEqual(m(2026, 10, 1), ["2026-11-01", "2026-11-28", "2026-11", "2027-01-04"]);
assert.deepEqual(m(2027, 0, 2, 23), ["2026-11-29", "2027-01-02", "2026-12", "2027-02-04"]);
  assert.deepEqual(m(2027, 0, 3), ["2027-01-03", "2027-02-06", "2027-01", "2027-03-11"]);
  assert.deepEqual(m(2027, 1, 7), ["2027-02-07", "2027-03-06", "2027-02", "2027-04-08"]);
  assert.deepEqual(m(2027, 9, 3), ["2027-10-03", "2027-11-06", "2027-10", "2027-12-09"]);
});

test("virements : remboursements déduits, un jour négatif est repris sur le suivant", () => {
  const now = Date.UTC(2027, 0, 1);
  const p = upcomingPayouts([apple(12), apple(12), apple(-12), stripe(-10, { at: Date.UTC(2026, 11, 30) }), stripe(100, { at: Date.UTC(2026, 11, 31), feeMicros: 0 })], S, "EUR", now);
  assert.equal(p.find(x => x.store === "app_store").amountMicros, 8_500_000);
  assert.deepEqual(p.filter(x => x.store === "stripe").map(x => x.amountMicros), [90e6]);
});
