const test = require("node:test");
const assert = require("node:assert");
const A = require("../lib/appstore");
const DAY = 86400000, NOW = Date.parse("2027-01-01T12:00:00Z");

test("best position of each day over the last 31 days", () => {
  const h = [{ t: NOW - 40 * DAY, r: 5 }, { t: NOW - 2 * DAY, r: 50 }, { t: NOW - 2 * DAY + 3600000, r: 43 }, { t: NOW - DAY, r: null }];
  const d = A.dailyBest(undefined, h, 45, NOW);
  assert.deepEqual(d.map(x => x.r), [43, 45]);
  assert.deepEqual(A.dailyBest(d, h, 37, NOW + 3600000).map(x => x.r), [43, 37]);
  assert.deepEqual(A.dailyBest(d, h, null, NOW + 3600000).map(x => x.r), [43, 45]);
});

test("last time an app was ranked in a country, all charts together", () => {
  const doc = (rank, updatedAt, history) => ({ cc: "SN", chart: "free", scope: "genre", rank, updatedAt, history });
  assert.equal(A.lastRankedAt([]), null);
  assert.equal(A.lastRankedAt([doc(null, NOW, [{ t: NOW - 9 * DAY, r: 40 }, { t: NOW - 8 * DAY, r: null }])]), NOW - 9 * DAY);
  assert.equal(A.lastRankedAt([doc(null, NOW, [{ t: NOW - 9 * DAY, r: 40 }]), doc(80, NOW, [])]), NOW);
});

test("an old copy served by Apple never makes ratings go down and up again", () => {
  const r = (count, at = NOW, average = 4) => ({ cc: "FR", average, count, at });
  const kept = A.settleRating(r(72), r(45, NOW + 3600000));
  assert.equal(kept.count, 72); assert.equal(kept.lowSince, NOW + 3600000);
  assert.equal(A.newRatings(kept, A.settleRating(kept, r(72, NOW + 7200000))), null);
  assert.equal(A.settleRating(kept, r(70, NOW + 2 * DAY)).count, 70); // notes vraiment retirées
});

test("new ratings and their stars come from the average", () => {
  const prev = { cc: "FR", average: 3.93056, count: 72, at: 0 };
  const n = A.newRatings(prev, { cc: "FR", average: (3.93056 * 72 + 5) / 73, count: 73, at: 1 });
  assert.equal(n.count, 1); assert.equal(Math.round(n.stars), 5);
  assert.equal(A.newRatings(prev, prev), null);
});

test("a written review is not announced a second time as a rating", () => {
  const rv = { id: "1", country: "FR", rating: 5, title: "Top", content: "x", at: NOW - DAY };
  const r = { rating: 3.9, ratingCount: 75, fresh: [{ cc: "FR", count: 2, stars: 5 }, { cc: "CI", count: 1, stars: 4 }] };
  const out = A.feedbackAlerts("1", r, [rv, { ...rv, id: "2", at: NOW - 60 * DAY }], NOW);
  assert.deepEqual(out.map(a => [a.type, a.cc, a.count]), [["NEW_REVIEW", "FR", undefined], ["NEW_RATING", "FR", 2]]);
  assert.deepEqual(A.feedbackAlerts("1", { ...r, fresh: [{ cc: "FR", count: 1, stars: 5 }] }, [rv], NOW).map(a => a.type), ["NEW_REVIEW"]);
});

test("the same alert found twice keeps one id", () => {
  const a = { type: "NEW_COUNTRY", appId: "1", cc: "SN", chart: "free", scope: "genre" };
  assert.equal(A.alertId(a, NOW), A.alertId(a, NOW + 3600000));
  assert.notEqual(A.alertId(a, NOW), A.alertId({ ...a, platform: "mac" }, NOW));
});

test("new countries: one notification per app and per day, all countries together", () => {
  const mk = (cc, rank, type = "NEW_COUNTRY") => ({ type, appId: "1", cc, chart: "free", scope: "genre", rank, prevRank: null });
  const one = [mk("GY", 52), mk("SN", 36), mk("FR", 8, "TOP_10")];
  assert.deepEqual(A.rareNews(one, null, [], NOW), { newsAt: NOW, newsWaiting: [] });
  assert.deepEqual(one.map(a => !!a.quiet), [true, false, false]);
  assert.deepEqual(one[1].regions.map(r => r.cc), ["SN", "GY"]);
  const later = [mk("CI", 57)];
  const held = A.rareNews(later, NOW, [], NOW + 3600000);
  assert.ok(later[0].quiet); assert.deepEqual(held, { newsWaiting: [{ cc: "CI", rank: 57 }] });
  const next = [mk("ML", 90)];
  assert.equal(A.rareNews(next, NOW, held.newsWaiting, NOW + DAY).newsAt, NOW + DAY);
  assert.deepEqual(next[0].regions.map(r => r.cc), ["ML", "CI"]);
  assert.deepEqual(A.rareNews([mk("FR", 1, "TOP_1")], null, [], NOW), {});
});
