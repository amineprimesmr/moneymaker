const test = require("node:test");
const assert = require("node:assert");
const D = require("../lib/days");
const { startOfDay } = require("../lib/push");
const { mergeDownloads, mrrByDay, summarizeWindow } = require("../lib/metrics");
const { buckets, computeChart } = require("../lib/charts");
const { newerReport } = require("../lib/downloads");
const { refreshesWidgets } = require("../lib/push");

test("local days match the day used by « Aujourd'hui », daylight saving included", () => {
  for (const tz of ["Europe/Paris", "Asia/Bangkok", "America/Los_Angeles", "Asia/Kolkata", "Africa/Cairo", "Pacific/Auckland"])
    for (const t of ["2026-03-29T12:00:00Z", "2026-10-25T20:00:00Z", "2026-12-30T17:30:00Z", "2026-04-24T10:00:00Z", "2026-11-01T18:00:00Z"].map(Date.parse))
      assert.equal(D.dayStart(D.dayIndex(t, tz), tz), startOfDay(tz, t), `${tz} ${new Date(t).toISOString()}`);
  assert.equal(D.localDate(Date.parse("2026-12-30T18:00:00Z"), "Asia/Bangkok"), "2026-12-31");
  assert.equal(D.localDate(Date.parse("2026-12-30T18:00:00Z")), "2026-12-30");
  assert.equal(D.parseTz("Mars/Base"), undefined); assert.equal(D.parseTz(undefined), undefined); assert.equal(D.parseTz("Europe/Paris"), "Europe/Paris");
});

test("an Apple UTC day is split over local days, total unchanged", () => {
  const split = D.splitByLocalDay({ "2026-12-30": 267, "2026-12-15": 4 }, { "2026-12-30": { 3: 20, 16: 30, 17: 100, 20: 63 } }, "Asia/Bangkok");
  assert.equal(Object.values(split).reduce((a, b) => a + b, 0), 271);
  assert.deepEqual(split, { "2026-12-30": 63, "2026-12-31": 204, "2026-12-15": 4 });
  assert.deepEqual(D.splitByLocalDay({ "2026-12-30": 5 }, {}, undefined), { "2026-12-30": 5 });
});

test("a day Apple skipped keeps the live installs", () => {
  const m = mergeDownloads({ total: 7, byDay: { "2026-12-14": 5, "2026-12-16": 2 }, byCountry: {}, available: true }, { total: 9, byDay: { "2026-12-14": 6, "2026-12-15": 1, "2026-12-16": 2 } });
  assert.deepEqual(m.byDay, { "2026-12-14": 5, "2026-12-16": 2, "2026-12-15": 1 });
});

test("sales fall on the day of the person, not the UTC day", () => {
  const tx = at => ({ appUserId: "a", store: "app_store", productId: "p", kind: "purchase", amountMicrosProject: 10e6, at: Date.parse(at) });
  const txs = [tx("2026-12-30T16:59:00Z"), tx("2026-12-30T17:01:00Z")];
  assert.deepEqual(summarizeWindow(txs, [], "EUR", {}, "Asia/Bangkok").revenueByDay, { "2026-12-30": 10e6, "2026-12-31": 10e6 });
  assert.deepEqual(summarizeWindow(txs, [], "EUR").revenueByDay, { "2026-12-30": 20e6 });
});

test("chart buckets follow the time zone; snapshots give the end of each local day", () => {
  const now = Date.parse("2026-12-31T02:00:00Z"); // encore le 30 à Los Angeles
  const tz = "America/Los_Angeles", start = D.dayStart(D.dayIndex(now, tz) - 2, tz);
  const bs = buckets(start, now, "day", tz);
  assert.deepEqual(bs.map(b => b.date), ["2026-12-28", "2026-12-29", "2026-12-30"]);
  assert.equal(bs[0].end, bs[1].start);
  assert.deepEqual(buckets(start, now, "month", tz).map(b => b.date), ["2026-12-01"]);
  const r = computeChart("mrr", { purchases: [], txs: [], events: [], customers: [], daily: [{ date: "2026-12-29", mrrMicros: 1 }, { date: "2026-12-30", mrrMicros: 2 }, { date: "2026-12-31", mrrMicros: 3 }] },
    { start, end: now, now, tz, resolution: "day", currency: "EUR" });
  assert.deepEqual(r.series.map(p => p.value), [1, 2, 0]); // aujourd'hui : en direct, jamais l'instantané
});

test("MRR by day: next day's snapshot is the end of the day, today is live", () => {
  const now = Date.parse("2026-12-31T12:00:00Z");
  assert.deepEqual(mrrByDay([{ date: "2026-12-31", mrrMicros: 100 }, { date: "2026-12-30", mrrMicros: 80 }], 120, "EUR", 0.5, now), { "2026-12-30": 50, "2026-12-29": 40, "2026-12-31": 120 });
});

test("the latest Apple report wins, even when it lowers the day", () => {
  assert.equal(newerReport(undefined, { units: 1, processed: "" }), true);
  assert.equal(newerReport({ units: 50, processed: "2026-12-30" }, { units: 40, processed: "2026-12-31" }), true);
  assert.equal(newerReport({ units: 50, processed: "2026-12-31" }, { units: 60, processed: "2026-12-30" }), false);
});

test("every real event refreshes the widgets", () => {
  assert.equal(refreshesWidgets({ type: "TRIAL_STARTED" }), true);
  assert.equal(refreshesWidgets({ type: "CANCELLATION" }), true);
  assert.equal(refreshesWidgets({ type: "RENEWAL", isSandbox: true }), false);
  assert.equal(refreshesWidgets({ type: "TEST" }), false);
});
