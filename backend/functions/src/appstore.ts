// App Store intelligence (Toplify-style): chart rankings in every storefront, alerts, ratings, reviews.
// Data comes from Apple's public feeds, so it also works for competitors' apps.
import { FieldValue } from "firebase-admin/firestore";
import { GoogleAuth } from "google-auth-library";
import { ALL_COUNTRIES } from "./countries";

/** Biggest App Store markets: refreshed every hour. The rest rotate in slices (each every ~6 h). */
export const PRIORITY_COUNTRIES = ["US", "GB", "FR", "DE", "JP", "CN", "KR", "CA", "AU", "IT", "ES", "BR", "MX", "NL", "SE", "CH", "IN", "RU", "TR", "SA", "AE", "TW", "HK", "BE", "PL"];
export const ROTATION_SLICES = 6;

/** Countries to scan on a given hourly run. Pure — unit-tested. */
export function countriesForRun(runIndex: number): string[] {
  const rest = ALL_COUNTRIES.filter(c => !PRIORITY_COUNTRIES.includes(c));
  const slice = rest.filter((_, i) => i % ROTATION_SLICES === ((runIndex % ROTATION_SLICES) + ROTATION_SLICES) % ROTATION_SLICES);
  return [...PRIORITY_COUNTRIES, ...slice];
}
import { HttpError } from "./engine";
import { db } from "./store";

export type Chart = "free" | "paid" | "grossing";
export const CHARTS: Chart[] = ["free", "paid", "grossing"];
const FEED: Record<Chart, string> = { free: "topfreeapplications", paid: "toppaidapplications", grossing: "topgrossingapplications" };
const HISTORY_POINTS = 120;
const DAY = 86400000;
/** Classements Mac : Apple y range aussi les apps iPhone utilisables sur Mac. Par catégorie seulement. */
const MAC_FEED = "topfreemacapps";
/** 1 800 lectures par heure sans un seul refus à ce rythme (mesuré) ; ne pas l'augmenter pour un passage complet. */
const FEED_POOL = 4;

export interface TrackedApp { appId: string; own?: boolean }

/** Apple throttles bursts with 403/429: every caller shares this cool-down. */
const coolDownUntil = new Map<string, number>(); // per host
const refusals = new Map<string, number>();     // per host, reset each scan
const MAX_REFUSALS = 5;
let throttled = 0;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

async function getJSON(url: string, attempts = 3): Promise<any> {
  for (let i = 0; i < attempts; i++) {
    const u = new URL(url);
    const host = u.pathname === "/lookup" ? `${u.host}/lookup` : u.host; // Apple freine les fiches bien avant les classements : deux disjoncteurs
    if ((refusals.get(host) ?? 0) >= MAX_REFUSALS) return null; // circuit open for this scan
    const wait = (coolDownUntil.get(host) ?? 0) - Date.now();
    if (wait > 0) await sleep(wait);
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000), headers: { "User-Agent": "MoneyMaker/1 (+https://usemoneymaker.com)" } });
      if (res.status === 404) return null;
      if (res.status === 403 || res.status === 429) {
        throttled++;
        refusals.set(host, (refusals.get(host) ?? 0) + 1);
        if ((refusals.get(host) ?? 0) >= MAX_REFUSALS) return null;
        coolDownUntil.set(host, Math.max(coolDownUntil.get(host) ?? 0, Date.now() + 5000 * (i + 1)));
        continue;
      }
      if (res.ok) return await res.json();
    } catch { /* retry */ }
    await sleep(400 * (i + 1));
  }
  return null;
}

async function pool<T>(items: T[], size: number, fn: (item: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) await fn(items[i++]);
  }));
}

const entries = (feed: any): any[] => {
  const e = feed?.feed?.entry;
  return !e ? [] : Array.isArray(e) ? e : [e];
};

/** appId → rank (1-based) for one chart feed. */
export function parseChart(feed: any): Map<string, number> {
  const out = new Map<string, number>();
  entries(feed).forEach((e, i) => {
    const id = e?.id?.attributes?.["im:id"];
    if (id) out.set(String(id), i + 1);
  });
  return out;
}

/** Apple's newer marketing-tools feed (top free / top paid, overall only) — used when the legacy feed is throttled. */
export function parseChartV2(feed: any): Map<string, number> {
  const out = new Map<string, number>();
  (feed?.feed?.results ?? []).forEach((r: any, i: number) => r?.id && out.set(String(r.id), i + 1));
  return out;
}

export function parseReviews(feed: any, country: string) {
  return entries(feed).filter(e => e?.["im:rating"]).map(e => ({
    id: String(e.id?.label ?? ""), country,
    rating: Number(e["im:rating"]?.label ?? 0), title: String(e.title?.label ?? ""), content: String(e.content?.label ?? ""),
    author: String(e.author?.name?.label ?? ""), version: String(e["im:version"]?.label ?? ""),
    at: Date.parse(e.updated?.label ?? "") || Date.now(), votes: Number(e["im:voteCount"]?.label ?? 0),
  })).filter(r => r.id);
}

export async function lookupApp(appId: string, country = "us") {
  const r = (await getJSON(`https://itunes.apple.com/lookup?id=${encodeURIComponent(appId)}&country=${country}`))?.results?.[0];
  if (!r) return null;
  return {
    appId: String(r.trackId), name: r.trackName, icon: r.artworkUrl512 ?? r.artworkUrl100, developer: r.artistName,
    bundleId: r.bundleId, genreId: String(r.primaryGenreId), genreName: r.primaryGenreName, price: r.price ?? 0,
    rating: r.averageUserRating ?? null, ratingCount: r.userRatingCount ?? 0, version: r.version, url: r.trackViewUrl,
  };
}

/** Fiche trouvée dans le premier pays où l'app est en vente (certaines ne sont pas aux États-Unis). */
export async function lookupAnywhere(appId: string) {
  for (const cc of ["us", "fr", "gb", "de", "jp", "br", "in"]) { const r = await lookupApp(appId, cc).catch(() => null); if (r) return r; }
  return null;
}

export async function searchApps(term: string, country = "us") {
  if (!term || term.length > 100) throw new HttpError(400, "invalid_term");
  const res = await getJSON(`https://itunes.apple.com/search?entity=software&limit=15&country=${encodeURIComponent(country)}&term=${encodeURIComponent(term)}`);
  return (res?.results ?? []).map((r: any) => ({
    appId: String(r.trackId), name: r.trackName, icon: r.artworkUrl100, developer: r.artistName, genreName: r.primaryGenreName,
    rating: r.averageUserRating ?? null, ratingCount: r.userRatingCount ?? 0,
  }));
}

/** Registers the project's tracked apps in the shared `apps` registry (ranks are shared across projects). */
export async function syncTrackers(projectId: string, apps: TrackedApp[], previous: TrackedApp[] = []) {
  const keep = new Set(apps.map(a => a.appId));
  for (const a of previous) if (!keep.has(a.appId)) {
    await db.doc(`apps/${a.appId}`).set({ trackers: FieldValue.arrayRemove(projectId) }, { merge: true });
  }
  for (const a of apps) {
    const ref = db.doc(`apps/${a.appId}`);
    const snap = await ref.get();
    const meta = snap.exists && snap.get("name") && snap.get("genreId") ? {} : (await lookupAnywhere(a.appId) ?? {});
    await ref.set({ appId: a.appId, ...meta, trackers: FieldValue.arrayUnion(projectId), trackedAt: Date.now() }, { merge: true });
  }
}

export interface RankDoc { cc: string; chart: Chart; scope: string; platform?: "mac"; rank: number | null; prevRank: number | null; bestRank: number | null; bestAt: number | null; history: { t: number; r: number | null }[]; daily?: { t: number; r: number }[]; updatedAt: number; firstRankedAt?: number | null }

export interface Alert {
  type: "NEW_COUNTRY" | "TOP_100" | "TOP_10" | "TOP_1" | "JUMP" | "DROP" | "LEFT_CHART" | "NEW_RATING" | "NEW_REVIEW";
  appId: string; cc: string; chart: Chart | "ratings"; scope: string; platform?: "mac"; rank: number | null; prevRank: number | null;
  /** Jamais aussi haut ici. */ first?: boolean; /** De retour dans le pays après 7 jours d'absence. */ back?: boolean; /** Sans notification (rareNews). */ quiet?: boolean; /** Tous les pays annoncés ensemble. */ regions?: { cc: string; rank: number }[];
  stars?: number | null; count?: number; rating?: number | null; ratingCount?: number; countries?: string[]; reviewId?: string; title?: string; content?: string;
}

/** Meilleure place de chaque jour (UTC), 31 jours gardés. Pure — unit-tested. */
export function dailyBest(daily: { t: number; r: number }[] | undefined, history: { t: number; r: number | null }[], rank: number | null, now: number) {
  const byDay = new Map<number, { t: number; r: number }>();
  const add = (t: number, r: number | null) => {
    if (r === null || now - t > 31 * DAY) return;
    const d = Math.floor(t / DAY), cur = byDay.get(d);
    if (!cur || r <= cur.r) byDay.set(d, { t, r });
  };
  for (const p of daily ?? history) add(p.t, p.r);
  add(now, rank);
  return [...byDay.values()].sort((a, b) => a.t - b.t);
}

/** Dernier moment où l'app était classée dans un pays, tous classements confondus (null : jamais). Pure — unit-tested. */
export function lastRankedAt(docs: RankDoc[]): number | null {
  let last: number | null = null;
  for (const d of docs) {
    const t = d.rank !== null ? d.updatedAt : [...(d.history ?? [])].reverse().find(p => p.r !== null)?.t ?? null;
    if (t !== null && (last === null || t > last)) last = t;
  }
  return last;
}

/** Decides which alerts a rank change deserves. `first` = jamais aussi haut ici : pour les webhooks. Pure — unit-tested. */
export function rankAlerts(prev: RankDoc | undefined, rank: number | null, appId: string, cc: string, chart: Chart, scope: string, everRankedInCountry: boolean): Alert[] {
  const prevRank = prev?.rank ?? null;
  const base = { appId, cc, chart, scope, rank, prevRank };
  if (rank === null) return prevRank !== null ? [{ ...base, type: "LEFT_CHART" }] : [];
  const out: Alert[] = [], best = prev?.bestRank ?? prevRank;
  if (prevRank === null) out.push({ ...base, type: everRankedInCountry ? "TOP_100" : "NEW_COUNTRY" });
  if (rank === 1 && prevRank !== 1) out.push({ ...base, type: "TOP_1", first: best !== 1 });
  else if (rank <= 10 && (prevRank === null || prevRank > 10)) out.push({ ...base, type: "TOP_10", first: best === null || best > 10 });
  if (prevRank !== null && prevRank - rank >= 10) out.push({ ...base, type: "JUMP" });
  if (prevRank !== null && rank - prevRank >= 15) out.push({ ...base, type: "DROP" });
  return out;
}

/** One full ranking scan for the given apps (default: every tracked app). */
export async function scanRankings(onlyAppIds?: string[], countries: string[] = ALL_COUNTRIES, parallel = FEED_POOL) {
  throttled = 0;
  refusals.clear();
  coolDownUntil.clear();
  const docs = onlyAppIds ? (onlyAppIds.length ? await db.getAll(...onlyAppIds.map(id => db.doc(`apps/${id}`))) : []) : (await db.collection("apps").get()).docs;
  const apps = docs.map(d => d.data()).filter((a): a is FirebaseFirestore.DocumentData => Boolean(a?.appId) && (onlyAppIds ? true : (a!.trackers ?? []).length > 0));
  if (!apps.length || !countries.length) return { apps: 0, feeds: 0 };
  // Sans catégorie, seul le top général est lu et l'app paraît classée nulle part (cas d'Upgrade jusqu'au 1er janv. 2027 : suivie avant sa sortie).
  for (const a of apps) if (!a.genreId) {
    const meta = await lookupAnywhere(a.appId);
    if (meta?.genreId && meta.genreId !== "undefined") { a.genreId = meta.genreId; await db.doc(`apps/${a.appId}`).set({ genreId: meta.genreId, genreName: meta.genreName ?? null }, { merge: true }); }
  }
  const genres = [...new Set(apps.map(a => a.genreId).filter(Boolean))] as string[];
  const scopes = ["all", ...genres];
  const jobs: { cc: string; chart: Chart; scope: string; platform?: "mac" }[] = [];
  for (const cc of countries) {
    for (const chart of CHARTS) for (const scope of scopes) jobs.push({ cc, chart, scope });
    for (const scope of genres) jobs.push({ cc, chart: "free", scope, platform: "mac" });
  }
  const keyOf = (cc: string, chart: string, scope: string, platform?: string) => `${cc}|${platform ?? "ios"}|${chart}|${scope}`;

  const results = new Map<string, Map<string, number>>();
  let ok = 0;
  await pool(jobs, parallel, async j => {
    const url = `https://itunes.apple.com/${j.cc.toLowerCase()}/rss/${j.platform === "mac" ? MAC_FEED : FEED[j.chart]}/limit=100${j.scope === "all" ? "" : `/genre=${j.scope}`}/json`;
    const feed = await getJSON(url, j.scope === "all" && j.chart !== "grossing" ? 1 : 3);
    if (feed) { results.set(keyOf(j.cc, j.chart, j.scope, j.platform), parseChart(feed)); ok++; return; }
    if (j.scope === "all" && j.chart !== "grossing") {
      const v2 = await getJSON(`https://rss.marketingtools.apple.com/api/v2/${j.cc.toLowerCase()}/apps/top-${j.chart}/100/apps.json`);
      if (v2?.feed?.results) { results.set(keyOf(j.cc, j.chart, j.scope), parseChartV2(v2)); ok++; }
    }
  });

  const now = Date.now();
  for (const app of apps) {
    const own = app.genreId ? [String(app.genreId)] : [];
    const slots: { chart: Chart; scope: string; platform?: "mac" }[] = [
      ...CHARTS.flatMap(chart => ["all", ...own].map(scope => ({ chart, scope }))), ...own.map(scope => ({ chart: "free" as Chart, scope, platform: "mac" as const })),
    ];
    const existing = await db.collection(`apps/${app.appId}/ranks`).get();
    const prevDocs = new Map(existing.docs.map(d => [d.id, d.data() as RankDoc]));
    const byCountry = new Map<string, RankDoc[]>();
    for (const d of prevDocs.values()) byCountry.set(d.cc, [...(byCountry.get(d.cc) ?? []), d]);
    // Premier passage dans un pays = point de départ, jamais une nouvelle : sinon tous les pays sembleraient « nouveaux ».
    const baseline = new Set<string>(app.scannedCountries ?? []);
    const alerts: Alert[] = [], scanned = new Set<string>();
    const current = new Map<string, number>(); // meilleur rang actuel par pays
    let writer = db.batch(), pending = 0;
    for (const cc of countries) {
      const before = byCountry.get(cc) ?? [];
      const last = lastRankedAt(before), away = last !== null && now - last >= 7 * DAY;
      let seenHere = before.some(d => d.firstRankedAt), backSaid = false;
      const here: Alert[] = [];
      for (const { chart, scope, platform } of slots) {
        const chartMap = results.get(keyOf(cc, chart, scope, platform));
        if (!chartMap) continue; // feed failed: keep last known state, no false "left chart" alert
        if (scope !== "all" && chart === "free" && !platform) scanned.add(cc);
        const rank = chartMap.get(String(app.appId)) ?? null;
        const where = scope === "all" ? "all" : "genre";
        const id = `${cc}_${platform ? `${platform}_` : ""}${chart}_${where}`;
        const prev = prevDocs.get(id);
        if (!prev && rank === null) continue;
        for (const a of rankAlerts(prev, rank, app.appId, cc, chart, where, seenHere)) {
          if (a.type === "TOP_100" && away && !backSaid) { a.back = true; backSaid = true; }
          here.push(platform ? { ...a, platform } : a);
        }
        if (rank !== null) { seenHere = true; current.set(cc, Math.min(current.get(cc) ?? 999, rank)); }
        const history = [...(prev?.history ?? [])];
        const lastPoint = history[history.length - 1];
        // Keep one point per ~6h unless the rank moved, to bound document size.
        if (!lastPoint || lastPoint.r !== rank || now - lastPoint.t > 6 * 3600000) history.push({ t: now, r: rank });
        const best = rank !== null && (prev?.bestRank == null || rank < prev.bestRank);
        writer.set(db.doc(`apps/${app.appId}/ranks/${id}`), {
          cc, chart, scope: where, ...(platform ? { platform } : {}), rank, prevRank: prev?.rank ?? null,
          bestRank: best ? rank : prev?.bestRank ?? null, bestAt: best ? now : prev?.bestAt ?? null,
          firstRankedAt: prev?.firstRankedAt ?? (rank !== null ? now : null),
          history: history.slice(-HISTORY_POINTS), daily: dailyBest(prev?.daily, prev?.history ?? [], rank, now), updatedAt: now,
        });
        if (++pending >= 400) { await writer.commit(); writer = db.batch(); pending = 0; }
      }
      if (baseline.has(cc)) alerts.push(...here);
    }
    if (pending) await writer.commit();
    // Pays hors de ce passage : leur dernier rang connu compte toujours.
    for (const d of prevDocs.values()) if (d.rank !== null && !countries.includes(d.cc)) current.set(d.cc, Math.min(current.get(d.cc) ?? 999, d.rank));
    const news = rareNews(alerts, app.newsAt ?? null, app.newsWaiting ?? [], now);
    await db.doc(`apps/${app.appId}`).set({
      ...news, countriesRanked: current.size, rankedCountries: [...current.keys()], bestRank: current.size ? Math.min(...current.values()) : null, rankedAt: now,
      ...(scanned.size ? { scannedCountries: FieldValue.arrayUnion(...scanned) } : {}),
    }, { merge: true });
    await fanOutAlerts(app, alerts);
  }
  return { apps: apps.length, feeds: ok, of: jobs.length, throttled };
}

/** Entrées dans de nouveaux pays : une seule notification par app et par jour, qui les regroupe toutes. La meilleure place parle pour
 *  les autres (`regions`) ; celles arrivées moins de 20 h après la dernière attendent la suivante. Marque `quiet`. Pure — unit-tested. */
export function rareNews(alerts: Alert[], newsAt: number | null, waiting: { cc: string; rank: number }[], now: number) {
  const entries = alerts.filter(a => a.type === "NEW_COUNTRY" && a.rank !== null).sort((a, b) => a.rank! - b.rank!);
  if (!entries.length) return {};
  const regions = [...entries.map(a => ({ cc: a.cc, rank: a.rank! })), ...waiting.filter(w => !entries.some(a => a.cc === w.cc))];
  const held = newsAt !== null && now - newsAt < 20 * 3600000;
  entries.forEach((a, i) => { if (held || i > 0) a.quiet = true; });
  if (held) return { newsWaiting: regions };
  entries[0].regions = regions;
  return { newsAt: now, newsWaiting: [] };
}

/** Identifiant stable : deux passages simultanés (horaire et ouverture de la fiche) ne créent jamais deux fois la même alerte. Pure — unit-tested. */
export function alertId(a: Alert, now: number): string {
  if (a.type === "NEW_REVIEW") return `${a.appId}_review_${a.reviewId}`;
  if (a.type === "NEW_RATING") return `${a.appId}_rating_${a.ratingCount}`;
  return [a.appId, a.type, a.cc, a.platform ?? "ios", a.chart, a.scope, Math.floor(now / DAY)].join("_");
}

async function fanOutAlerts(app: any, alerts: Alert[]) {
  // LEFT_CHART is noisy for own apps outside top countries; keep it in history but don't notify.
  const notify = alerts.filter(a => a.type !== "LEFT_CHART").slice(0, 200);
  if (!notify.length) return;
  const now = Date.now();
  for (const pid of app.trackers ?? []) {
    const project = (await db.doc(`projects/${pid}`).get()).data();
    const tracked: TrackedApp[] = project?.config?.appStore?.apps ?? [];
    const own = tracked.find(t => t.appId === app.appId)?.own !== false;
    // Notes et avis : seulement ceux de ses propres apps.
    const mine = notify.filter(a => own || a.chart !== "ratings");
    if (!mine.length) continue;
    const refs = mine.map(a => db.doc(`projects/${pid}/alerts/${alertId(a, now)}`));
    const existing = await db.getAll(...refs);
    const batch = db.batch();
    mine.forEach((a, i) => {
      if (existing[i].exists) return;
      batch.set(refs[i], { ...JSON.parse(JSON.stringify(a)), appName: app.name ?? a.appId, appIcon: app.icon ?? null, own, at: now, delivered: false, read: false });
    });
    await batch.commit();
  }
}

// ── Notes et avis ───────────────────────────────────────────────────────────

export interface RatingDoc { cc: string; average: number | null; count: number; version?: string | null; at: number; lowSince?: number | null }

/** Apple répond parfois avec une ancienne copie (72 notes, puis 45, puis 72) : une baisse n'est crue qu'après 24 h. Pure — unit-tested. */
export function settleRating(prev: RatingDoc | undefined, next: RatingDoc): RatingDoc {
  if (!prev || next.count >= prev.count) return { ...next, lowSince: null };
  const since = prev.lowSince ?? next.at;
  return next.at - since >= DAY ? { ...next, lowSince: null } : { ...prev, lowSince: since };
}

/** Notes reçues depuis le dernier passage, et leurs étoiles déduites de la moyenne. Pure — unit-tested. */
export function newRatings(prev: RatingDoc | undefined, next: RatingDoc): { count: number; stars: number | null } | null {
  const count = next.count - (prev?.count ?? 0);
  if (count <= 0) return null;
  const sum = (next.average ?? 0) * next.count - (prev?.average ?? 0) * (prev?.count ?? 0);
  const stars = sum / count;
  return { count, stars: stars >= 0.75 && stars <= 5.25 ? Math.min(5, Math.max(1, stars)) : null };
}

/** Ratings per storefront. Returns what is new since the last scan (empty on the very first one). */
export async function scanRatings(appId: string, countries: string[] = ALL_COUNTRIES, parallel = 2) {
  // Le disjoncteur est par scan : sans cette remise à zéro, les refus du scan précédent vident celui-ci.
  refusals.delete("itunes.apple.com/lookup");
  coolDownUntil.delete("itunes.apple.com/lookup");
  const stored = new Map((await db.collection(`apps/${appId}/ratings`).get()).docs.map(d => [d.id, d.data() as RatingDoc]));
  const fresh: { cc: string; count: number; stars: number | null }[] = [];
  let failed = 0;
  let meta: Record<string, unknown> | null = null;
  const batch = db.batch();
  await pool(countries, parallel, async cc => {
    const json = await getJSON(`https://itunes.apple.com/lookup?id=${appId}&country=${cc.toLowerCase()}&_=${Math.floor(Date.now() / 300000)}`);
    if (!json) { failed++; return; }
    const r = json.results?.[0];
    if (!r) return;
    meta ??= { name: r.trackName, icon: r.artworkUrl512 ?? r.artworkUrl100, developer: r.artistName, version: r.version, url: r.trackViewUrl,
      ...(r.primaryGenreId ? { genreId: String(r.primaryGenreId), genreName: r.primaryGenreName ?? null } : {}) };
    const prev = stored.get(cc);
    const next = settleRating(prev, { cc, average: r.averageUserRating ?? null, count: r.userRatingCount ?? 0, version: r.version ?? null, at: Date.now() });
    const n = prev ? newRatings(prev, next) : null; // premier passage dans ce pays : point de départ, pas une nouveauté
    if (n) fresh.push({ cc, ...n });
    stored.set(cc, next);
    batch.set(db.doc(`apps/${appId}/ratings/${cc}`), next);
  });
  await batch.commit();
  const all = [...stored.values()];
  const ratingCount = all.reduce((a, r) => a + r.count, 0);
  const rating = ratingCount ? all.reduce((a, r) => a + (r.average ?? 0) * r.count, 0) / ratingCount : null;
  // Un scan refusé par Apple ne doit jamais effacer la note connue.
  const summary = ratingCount > 0 || failed === 0 ? { ratingCount, rating, ratingsAt: Date.now() } : {};
  await db.doc(`apps/${appId}`).set({ ...(meta ?? {}), ...summary }, { merge: true });
  return { rating, ratingCount, fresh };
}

/** Most recent reviews in every storefront that has ratings. Returns newly seen reviews. */
export async function scanReviews(appId: string) {
  const ratings = await db.collection(`apps/${appId}/ratings`).where("count", ">", 0).get();
  const countries = ratings.empty ? ALL_COUNTRIES : ratings.docs.map(d => d.get("cc"));
  const fresh: ReturnType<typeof parseReviews> = [];
  await pool(countries, 3, async cc => {
    const feed = await getJSON(`https://itunes.apple.com/${cc.toLowerCase()}/rss/customerreviews/page=1/id=${appId}/sortby=mostrecent/json`);
    const reviews = parseReviews(feed, cc);
    if (!reviews.length) return;
    const refs = reviews.map(r => db.doc(`apps/${appId}/reviews/${r.id}`));
    const existing = await db.getAll(...refs);
    const batch = db.batch();
    reviews.forEach((r, i) => {
      if (existing[i].exists) return;
      batch.set(refs[i], r);
      fresh.push(r);
    });
    await batch.commit();
  });
  return fresh;
}

/** Alertes d'un passage : un avis écrit compte déjà comme une note, on ne prévient pas deux fois. Pure — unit-tested. */
export function feedbackAlerts(appId: string, r: { rating: number | null; ratingCount: number; fresh: { cc: string; count: number; stars: number | null }[] },
                               reviews: { id: string; country: string; rating: number; title: string; content: string; at: number }[], now: number): Alert[] {
  const base = { appId, chart: "ratings" as const, scope: "all", rank: null, prevRank: null };
  const recent = reviews.filter(x => now - x.at < 14 * DAY).sort((a, b) => b.at - a.at).slice(0, 5);
  const out: Alert[] = recent.map(x => ({ ...base, type: "NEW_REVIEW", cc: x.country, stars: x.rating, reviewId: x.id, title: x.title.slice(0, 120), content: x.content.slice(0, 300) }));
  const left = r.fresh.map(f => ({ ...f, count: f.count - recent.filter(x => x.country === f.cc).length })).filter(f => f.count > 0).sort((a, b) => b.count - a.count);
  if (left.length) {
    const count = left.reduce((a, f) => a + f.count, 0), known = left.filter(f => f.stars !== null);
    const stars = known.length ? known.reduce((a, f) => a + f.stars! * f.count, 0) / known.reduce((a, f) => a + f.count, 0) : null;
    out.push({ ...base, type: "NEW_RATING", cc: left[0].cc, count, stars, rating: r.rating, ratingCount: r.ratingCount, countries: left.map(f => f.cc) });
  }
  return out;
}

/** Notes puis avis d'une app, et les alertes qui vont avec. */
export async function scanFeedback(appId: string, countries?: string[], parallel?: number) {
  const before = (await db.doc(`apps/${appId}`).get()).data() ?? {};
  const ratings = await scanRatings(appId, countries, parallel);
  const reviews = await scanReviews(appId);
  const app = (await db.doc(`apps/${appId}`).get()).data() ?? {};
  // Premier passage : les avis déjà là ne sont pas des nouveautés.
  if (before.ratingsAt) await fanOutAlerts(app, feedbackAlerts(appId, ratings, reviews, Date.now()));
  return ratings;
}

/** Pays à relire pour les notes sans tout parcourir : ceux qui en ont, ceux où l'app est classée, les plus gros marchés. */
async function feedbackCountries(appId: string, ranked: string[]) {
  const rated = (await db.collection(`apps/${appId}/ratings`).where("count", ">", 0).get()).docs.map(d => d.id);
  return rated.length ? [...new Set([...rated, ...ranked, ...PRIORITY_COUNTRIES])].slice(0, 70) : undefined;
}

/** Chaque heure, pour ses propres apps : tous les pays où elles sont classées (pas seulement la tranche du moment), notes et avis. */
export async function refreshOwnApps(done: string[]) {
  const ids = new Set<string>();
  for (const p of (await db.collection("projects").select("config.appStore").get()).docs)
    for (const a of (p.get("config.appStore.apps") ?? []) as TrackedApp[]) if (a.own !== false) ids.add(a.appId);
  const out: Record<string, unknown> = {}, started = Date.now();
  // Les petites apps d'abord : les géantes, classées partout, sont déjà couvertes par la rotation horaire.
  const apps = (ids.size ? await db.getAll(...[...ids].map(id => db.doc(`apps/${id}`))) : []).filter(d => d.exists)
    .map(d => ({ id: d.id, ranked: (d.get("rankedCountries") ?? []) as string[] })).sort((a, b) => a.ranked.length - b.ranked.length);
  for (const { id, ranked } of apps) {
    if (Date.now() - started > 600000) { out.stopped = true; break; } // jamais au-delà du temps alloué à la tâche
    try {
      const rest = ranked.filter(cc => !done.includes(cc)).slice(0, 60);
      if (rest.length) await scanRankings([id], rest);
      const r = await scanFeedback(id, await feedbackCountries(id, ranked), 4);
      out[id] = { ranked: ranked.length, ratings: r.ratingCount, fresh: r.fresh.length };
    } catch (e) { console.error("own app", id, e); }
  }
  return out;
}

/** Fiche ouverte dans l'app : relecture immédiate chez Apple (quelques secondes), au plus toutes les 3 minutes par app. */
export async function refreshLive(appId: string) {
  const ref = db.doc(`apps/${appId}`);
  const go = await db.runTransaction(async tx => {
    const s = await tx.get(ref);
    if (!s.exists || Date.now() - (s.get("liveAt") ?? 0) < 180000) return null;
    tx.set(ref, { liveAt: Date.now() }, { merge: true });
    return (s.get("rankedCountries") ?? []) as string[];
  });
  if (!go) return false;
  await Promise.all([
    scanRankings([appId], go.slice(0, 25), 10).catch(e => console.error("live ranks", appId, e)),
    feedbackCountries(appId, []).then(c => scanFeedback(appId, c ?? PRIORITY_COUNTRIES, 8)).catch(e => console.error("live ratings", appId, e)),
  ]);
  return true;
}

/** Translates a review with Cloud Translation (cached per language on the review). */
export async function translateReview(appId: string, reviewId: string, target: string) {
  if (!/^[a-z]{2}(-[A-Z]{2})?$/.test(target)) throw new HttpError(400, "invalid_language");
  const ref = db.doc(`apps/${appId}/reviews/${reviewId}`);
  const r = (await ref.get()).data();
  if (!r) throw new HttpError(404, "review_not_found");
  if (r.translations?.[target]) return r.translations[target];
  const client = await new GoogleAuth({ scopes: ["https://www.googleapis.com/auth/cloud-translation"] }).getClient();
  const res = await client.request<any>({
    url: "https://translation.googleapis.com/language/translate/v2", method: "POST",
    data: { q: [r.title, r.content], target, format: "text" },
  });
  const [title, content] = res.data.data.translations.map((t: any) => t.translatedText);
  const out = { title, content, from: res.data.data.translations[0].detectedSourceLanguage ?? null };
  await ref.set({ translations: { [target]: out } }, { merge: true });
  return out;
}
