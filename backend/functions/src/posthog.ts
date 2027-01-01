// Lecture de PostHog : entonnoir (ouverture → onboarding → paywall → essai → achat), conversion
// du paywall, installation → payant, utilisateurs actifs et rétention, pour chaque business.
// La clé personnelle (lecture seule, droit « Query ») reste côté serveur dans les credentials.
// Les résultats sont gardés 2 minutes dans projects/{pid}/posthog/{summary…,conversion…}.

import { HttpError } from "./engine";
import { db } from "./store";
import { buildConversion, type CohortRow, type Conversion, type ScreenRow } from "./conversion";

const TTL_MS = 2 * 60 * 1000;
export const POSTHOG_STEPS = ["open", "onboarding", "paywall", "trial", "purchase"] as const;
export type PosthogStep = (typeof POSTHOG_STEPS)[number];

export interface PosthogConfig {
  host: string;
  projectId: string;
  /** Événement PostHog pour chaque étape ; une étape absente est sautée. */
  events: Partial<Record<PosthogStep, string>>;
  /** Projet PostHog partagé par plusieurs apps : ne garder que les événements où property = value. */
  filter?: { property: string; value: string };
}

const SAFE_PROPERTY = /^\$?[A-Za-z_][A-Za-z0-9_]{0,63}$/, SAFE_VALUE = /^[\p{L}\p{N} ._:+-]{1,100}$/u;
/** Condition HogQL du filtre (valeurs contrôlées à l'enregistrement et à la lecture). */
export function appCondition(cfg: Pick<PosthogConfig, "filter">): string {
  const f = cfg.filter;
  if (!f) return "1 = 1";
  if (!SAFE_PROPERTY.test(f.property) || !SAFE_VALUE.test(f.value)) throw new HttpError(400, "invalid_filter", "Filtre PostHog invalide");
  return `properties.${f.property} = '${f.value}'`;
}

export interface PosthogSummary {
  days: number;
  funnel: { step: PosthogStep; event: string; users: number; medianSeconds: number | null }[];
  paywallConversion: number | null;
  installToPaid: number | null;
  dau: number;
  wau: number;
  mau: number;
  retentionD1: number | null;
  retentionD7: number | null;
  retentionD30: number | null;
  /** Personnes vues pour la première fois sur la période. */
  newUsers: number;
  /** Écrans de l'onboarding, du plus vu au moins vu ; vide si l'app ne les envoie pas. */
  onboardingSteps: { name: string; users: number }[];
  updatedAt: number;
}

const HOSTS: Record<string, string> = { eu: "https://eu.posthog.com", us: "https://us.posthog.com" };

export function sanitizePosthog(body: any, prev?: PosthogConfig): { config: PosthogConfig; apiKey?: string } {
  if (typeof body !== "object" || body === null) throw new HttpError(400, "invalid_posthog");
  const rawHost = String(body.host ?? prev?.host ?? "eu").trim();
  const host = HOSTS[rawHost] ?? rawHost.replace(/\/$/, "");
  if (!/^https:\/\/[a-z0-9.-]+$/i.test(host)) throw new HttpError(400, "invalid_host", "Serveur PostHog invalide");
  const projectId = String(body.projectId ?? prev?.projectId ?? "").trim();
  if (!/^\d{1,12}$/.test(projectId)) throw new HttpError(400, "invalid_project_id", "L'identifiant du projet PostHog est un nombre");
  const events: PosthogConfig["events"] = { ...(prev?.events ?? {}) };
  if (body.events && typeof body.events === "object") {
    for (const s of POSTHOG_STEPS) if (s in body.events) {
      const e = body.events[s];
      if (e === null || e === "") delete events[s];
      else if (typeof e === "string" && e.length <= 200) events[s] = e;
    }
  }
  const apiKey = typeof body.apiKey === "string" && body.apiKey.trim() ? body.apiKey.trim() : undefined;
  if (apiKey && !/^phx_[A-Za-z0-9]{20,}$/.test(apiKey)) throw new HttpError(400, "invalid_key", "La clé personnelle PostHog commence par phx_");
  let filter = prev && prev.projectId === projectId ? prev.filter : undefined;
  if (body.filter === null) filter = undefined;
  else if (body.filter !== undefined) { filter = { property: String(body.filter?.property ?? ""), value: String(body.filter?.value ?? "") }; appCondition({ filter }); }
  return { config: { host, projectId, events, ...(filter ? { filter } : {}) }, apiKey };
}

async function query(cfg: PosthogConfig, apiKey: string, q: Record<string, unknown>): Promise<any> {
  const r = await fetch(`${cfg.host}/api/projects/${cfg.projectId}/query/`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    // Sans cela, PostHog peut renvoyer un résultat gardé en mémoire depuis des heures.
    body: JSON.stringify({ query: q, refresh: "force_blocking" }),
  });
  if (r.status === 401 || r.status === 403) throw new HttpError(400, "posthog_unauthorized", "Clé PostHog refusée : il faut une clé personnelle avec le droit Query");
  if (r.status === 404) throw new HttpError(400, "posthog_project_not_found", "Projet PostHog introuvable");
  if (!r.ok) throw new HttpError(502, "posthog_error", `PostHog a répondu ${r.status}`);
  return r.json();
}

const hogql = (cfg: PosthogConfig, key: string, sql: string) => query(cfg, key, { kind: "HogQLQuery", query: sql }).then(r => (r.results ?? []) as any[][]);

// Les builds de test portent env=debug ou build_type=debug : ils ne comptent jamais dans les chiffres.
const NOT_DEBUG = "ifNull(toString(properties.env), '') != 'debug' AND ifNull(toString(properties.build_type), '') != 'debug'";

/** Apps présentes dans le projet PostHog, pour repérer un projet partagé. */
export async function appsInProject(cfg: PosthogConfig, apiKey: string): Promise<string[]> {
  const rows = await hogql(cfg, apiKey, `SELECT toString(coalesce(properties.app, properties.$app_namespace)) AS name, count() AS c
    FROM events WHERE timestamp > now() - INTERVAL 30 DAY AND ${NOT_DEBUG} GROUP BY name HAVING name != '' ORDER BY c DESC LIMIT 10`);
  return rows.map(([name]) => String(name)).filter(n => n && n !== "null");
}

/** Événements des 30 derniers jours, du plus fréquent au moins fréquent. */
export async function listEvents(cfg: PosthogConfig, apiKey: string): Promise<{ event: string; count: number }[]> {
  const rows = await hogql(cfg, apiKey,
    `SELECT event, count() AS c FROM events WHERE timestamp > now() - INTERVAL 30 DAY AND ${appCondition(cfg)} GROUP BY event ORDER BY c DESC LIMIT 300`);
  return rows.map(([event, count]) => ({ event: String(event), count: Number(count) }));
}

/** Achat commencé, annulé ou raté : jamais un achat réussi. */
const NOT_DONE = /(start|begin|initiat|tap|click|cancel|fail|error|restore|dismiss|abandon)/i;
const PATTERNS: Record<PosthogStep, RegExp[]> = {
  open: [/^\$?app[_ ]?(installed)$/i, /^application installed$/i, /^\$?app[_ ]?open(ed)?$/i, /^application opened$/i, /first[_ ]?open/i, /^\$screen$/i, /^\$pageview$/i],
  onboarding: [/onboarding.*(complete|finish|done|end)/i, /(complete|finish)(ed)?.*onboarding/i, /onboarding/i],
  paywall: [/paywall.*(view|show|open|present|seen|impression)/i, /(view|show|open|present)(ed)?.*paywall/i, /paywall/i],
  trial: [/trial.*(start|began)/i, /start(ed)?.*trial/i, /rc_trial_started/i],
  purchase: [/^(purchase|subscription)[_ ]?(completed?|success|succeeded|made)$/i, /rc_initial_purchase/i, /purchase/i, /subscri(be|bed|ption)/i, /paid/i],
};

/** Correspondance proposée pour chaque étape, d'après les noms d'événements. */
export function suggestMapping(events: { event: string }[]): PosthogConfig["events"] {
  const out: PosthogConfig["events"] = {};
  const used = new Set<string>();
  for (const step of POSTHOG_STEPS) {
    for (const re of PATTERNS[step]) {
      const hit = events.find(e => re.test(e.event) && !used.has(e.event) && !(step === "purchase" && NOT_DONE.test(e.event)));
      if (hit) { out[step] = hit.event; used.add(hit.event); break; }
    }
  }
  return out;
}

// ── Conversion par personne ─────────────────────────────────────────────────

const q = (v: string) => `'${v.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
const DAY_MS = 86400000;
const START = [/^(purchase|checkout|subscription)[_ ]?(start|started|initiated|begin|began)$/i, /(purchase|checkout|subscribe).*(start|initiat|begin|began)/i];

/** Étapes choisies, complétées par celles que l'app envoie sous un nom évident. */
function resolveEvents(cfg: PosthogConfig, events: { event: string }[]) {
  const found = suggestMapping(events);
  const e = { ...found, ...cfg.events };
  const used = new Set(Object.values(cfg.events));
  // Un événement choisi pour une étape n'en sert pas une autre.
  for (const s of POSTHOG_STEPS) if (!cfg.events[s] && used.has(e[s]!)) delete e[s];
  const start = START.map(re => events.find(x => re.test(x.event) && !/trial/i.test(x.event))?.event).find(Boolean);
  const screen = events.find(x => /onboarding.*(step|page|screen)/i.test(x.event) && !/(complete|finish)/i.test(x.event))?.event;
  return { ...e, start, screen, hasScreens: events.some(x => x.event === "$screen") };
}

async function computeConversion(cfg: PosthogConfig, apiKey: string, days: number, tz: string): Promise<Conversion | null> {
  const ev = resolveEvents(cfg, await listEvents(cfg, apiKey));
  if (!ev.open || !(ev.paywall || ev.purchase)) return null;
  const now = Date.now(), zone = q(tz);
  const base = `timestamp > now() - INTERVAL 400 DAY AND ${NOT_DEBUG} AND ${appCondition(cfg)}`;
  const since = `toDateTime(${Math.floor((now - (2 * days + 1) * DAY_MS) / 1000)})`;
  const has = (e?: string) => (e ? `countIf(event = ${q(e)})` : "0");
  const first = (e?: string) => (e ? `minIf(timestamp, event = ${q(e)})` : "toDateTime(0)");
  const names = [ev.open, ev.onboarding, ev.paywall, ev.start, ev.trial, ev.purchase].filter(Boolean).map(x => q(x!)).join(", ");
  // Une ligne par personne installée. Payé = achat sans essai, ou achat au moins 1 h après le début de l'essai
  // (beaucoup d'apps envoient aussi « achat réussi » au moment où l'essai gratuit démarre).
  const person = `SELECT person_id, ${first(ev.open)} AS f,
      argMinIf(toString(properties.$app_version), timestamp, event = ${q(ev.open)}) AS v,
      ${has(ev.onboarding)} AS onb, ${has(ev.paywall)} AS pw, ${has(ev.start)} AS st, ${has(ev.trial)} AS tr, ${has(ev.purchase)} AS buy,
      ${first(ev.onboarding)} AS onb_at, ${first(ev.paywall)} AS pw_at, ${first(ev.trial)} AS tr_at, ${first(ev.purchase)} AS buy_at,
      ${ev.purchase ? `maxIf(timestamp, event = ${q(ev.purchase)})` : "toDateTime(0)"} AS buy_last
    FROM events WHERE ${base} AND event IN (${names}) GROUP BY person_id HAVING ${has(ev.open)} > 0`;
  const [[order], cohort] = await Promise.all([
    hogql(cfg, apiKey, `SELECT countIf(onb > 0 AND pw > 0 AND onb_at > pw_at), countIf(onb > 0 AND pw > 0),
        quantileIf(0.5)(dateDiff('second', f, buy_at), buy > 0) FROM (${person}) WHERE f >= ${since}`),
    hogql(cfg, apiKey, `SELECT ifNull(v, '') AS version, toString(toDate(toTimeZone(f, ${zone}))) AS day, count(),
        countIf(onb > 0), countIf(pw > 0), countIf(st > 0), countIf(tr > 0), countIf(buy > 0),
        countIf(buy > 0 AND (tr = 0 OR buy_last > tr_at + INTERVAL 1 HOUR)),
        countIf(pw > 0 OR st > 0 OR tr > 0 OR buy > 0), countIf(st > 0 OR tr > 0 OR buy > 0), countIf(tr > 0 OR buy > 0)
      FROM (${person}) WHERE f >= ${since} GROUP BY version, day LIMIT 50000`),
  ]);
  const after = Number(order?.[1] ?? 0) > 0 && Number(order[0]) / Number(order[1]) > 0.5;
  const rows: CohortRow[] = cohort.map(r => {
    const n = r.slice(2).map(Number);
    return { version: String(r[0] || "?"), day: String(r[1]), installs: n[0],
      onboarding: after ? n[7] : n[1], paywall: n[7], start: n[8], subscribed: n[9], trial: n[4], paid: n[6] };
  });

  // Écrans de l'onboarding : ceux vus, et le dernier vu par chaque personne partie sans voir le paywall.
  const own = ev.screen && /^[\w $.-]+$/.test(ev.screen);
  const name = own ? "toString(coalesce(properties.step, properties.step_name, properties.page, properties.screen))" : "toString(properties.$screen_name)";
  const isScreen = own ? `event = ${q(ev.screen!)}` : `event = '$screen' AND toString(properties.$screen_name) ILIKE '%onboarding%'`;
  const screens: ScreenRow[] = own || ev.hasScreens ? (await hogql(cfg, apiKey, `SELECT version, screen, count(), countIf(reached = 0 AND screen = last_screen), quantile(0.5)(sec) FROM (
      SELECT p.v AS version, p.reached AS reached, s.person_id, s.screen AS screen, dateDiff('second', p.f, s.t) AS sec,
        argMax(s.screen, s.t_last) OVER (PARTITION BY s.person_id) AS last_screen
      FROM (SELECT person_id, ${name} AS screen, min(timestamp) AS t, max(timestamp) AS t_last FROM events
            WHERE ${base} AND ${isScreen} AND ${name} != '' GROUP BY person_id, screen) AS s
      INNER JOIN (SELECT person_id, f, ifNull(v, '') AS v, pw_at, pw > 0 OR st > 0 OR tr > 0 OR buy > 0 AS reached FROM (${person})
            WHERE toDate(toTimeZone(f, ${zone})) > toDate(toTimeZone(now(), ${zone})) - ${days}) AS p ON p.person_id = s.person_id
      WHERE p.reached = 0 OR s.t <= p.pw_at
    ) GROUP BY version, screen LIMIT 5000`).catch(e => { console.error("posthog screens", e); return [] as any[][]; }))
    .map(r => ({ version: String(r[0] || "?"), name: String(r[1]), seen: Number(r[2]), left: Number(r[3]), seconds: Number(r[4]) })) : [];

  const tracked = (["open", "onboarding", "paywall", "start", "trial", "purchase"] as const).filter(k => ev[k]);
  return buildConversion({ days, now, tz, rows, screens, onboardingEndsAfterPaywall: after, tracked: [...tracked],
    medianSecondsToPurchase: order?.[2] == null || Number.isNaN(Number(order[2])) ? null : Number(order[2]) });
}

/** Conversion de l'app sur la période ; null si PostHog n'est pas relié ou n'envoie pas d'installation. */
export async function posthogConversion(pid: string, days = 30, tz = "UTC", force = false): Promise<Conversion | null> {
  const { config, apiKey } = await posthogState(pid);
  if (!config || !apiKey) return null;
  const ref = db.doc(`projects/${pid}/posthog/conversion-${days}-${tz.replace(/[^\w+-]/g, "_")}`);
  const cached = (await ref.get()).data() as { json: string; updatedAt: number } | undefined;
  if (!force && cached && Date.now() - cached.updatedAt < TTL_MS) return JSON.parse(cached.json);
  const fresh = await computeConversion(config, apiKey, days, tz);
  await ref.set({ json: JSON.stringify(fresh), updatedAt: Date.now() });
  return fresh;
}

async function compute(pid: string, cfg: PosthogConfig, apiKey: string, days: number, force: boolean, tz: string): Promise<PosthogSummary> {
  const conversionP = posthogConversion(pid, days, tz, force);
  const activeP = hogql(cfg, apiKey, `SELECT
      uniqIf(person_id, timestamp > now() - INTERVAL 1 DAY),
      uniqIf(person_id, timestamp > now() - INTERVAL 7 DAY),
      uniq(person_id)
    FROM events WHERE timestamp > now() - INTERVAL 30 DAY AND ${NOT_DEBUG} AND ${appCondition(cfg)}`);
  // Rétention : parmi les personnes vues pour la première fois il y a 8 à 37 jours,
  // part de celles revenues au moins 1 jour (J1) / 7 jours (J7) après leur premier événement.
  const retentionP = hogql(cfg, apiKey, `SELECT
      if(count() >= 30, countIf(last >= first + INTERVAL 1 DAY) / count(), NULL),
      if(count() >= 30, countIf(last >= first + INTERVAL 7 DAY) / count(), NULL)
    FROM (SELECT person_id, min(timestamp) AS first, max(timestamp) AS last
          FROM events WHERE timestamp > now() - INTERVAL 60 DAY AND ${NOT_DEBUG} AND ${appCondition(cfg)} GROUP BY person_id)
    WHERE first BETWEEN now() - INTERVAL 37 DAY AND now() - INTERVAL 8 DAY`);
  const longP = hogql(cfg, apiKey, `SELECT
      countIf(first BETWEEN now() - INTERVAL 67 DAY AND now() - INTERVAL 31 DAY AND last >= first + INTERVAL 30 DAY)
        / if(countIf(first BETWEEN now() - INTERVAL 67 DAY AND now() - INTERVAL 31 DAY) >= 30, countIf(first BETWEEN now() - INTERVAL 67 DAY AND now() - INTERVAL 31 DAY), NULL),
      countIf(first > now() - INTERVAL ${days} DAY)
    FROM (SELECT person_id, min(timestamp) AS first, max(timestamp) AS last
          FROM events WHERE timestamp > now() - INTERVAL 120 DAY AND ${NOT_DEBUG} AND ${appCondition(cfg)} GROUP BY person_id)`);
  const [conv, active, retention, long] = await Promise.all([
    conversionP, activeP, retentionP.catch(() => [[null, null]]), longP.catch(() => [[null, 0]]),
  ]);
  const num = (v: unknown) => (v === null || v === undefined || Number.isNaN(Number(v)) ? null : Number(v));
  const g = conv?.groups[0], c = g?.counts;
  const ev = resolveEvents(cfg, []);
  const of = { open: c?.installs, onboarding: c?.onboarding, paywall: c?.paywall, trial: c?.trial, purchase: c?.paid } as Record<PosthogStep, number | undefined>;
  return {
    days,
    funnel: !c ? [] : // Essai et achat sont deux issues différentes du paywall, pas deux étapes qui se suivent : l'essai reste à part.
      POSTHOG_STEPS.filter(s => s !== "trial" && conv!.tracked.includes(s)).map(step => ({
      step, event: ev[step] ?? step, users: of[step] ?? 0, medianSeconds: step === "purchase" ? conv!.medianSecondsToPurchase : null })),
    paywallConversion: c && c.paywall > 0 ? c.paid / c.paywall : null,
    installToPaid: c && c.installs > 0 ? c.paid / c.installs : null,
    dau: Number(active[0]?.[0] ?? 0), wau: Number(active[0]?.[1] ?? 0), mau: Number(active[0]?.[2] ?? 0),
    retentionD1: num(retention[0]?.[0]), retentionD7: num(retention[0]?.[1]),
    retentionD30: num(long[0]?.[0]), newUsers: Number(long[0]?.[1] ?? 0),
    onboardingSteps: (g?.screens ?? []).filter(x => x.seen >= 5).map(x => ({ name: x.label, users: x.seen })).slice(0, 60),
    updatedAt: Date.now(),
  };
}

export async function posthogState(pid: string): Promise<{ config: PosthogConfig | null; apiKey: string | null }> {
  const [p, c] = await Promise.all([db.doc(`projects/${pid}`).get(), db.doc(`projects/${pid}/private/credentials`).get()]);
  return { config: (p.get("posthog") as PosthogConfig | undefined) ?? null, apiKey: (c.get("posthogRead.apiKey") as string | undefined) ?? null };
}

export async function posthogSummary(pid: string, force = false, days = 30, tz = "UTC"): Promise<PosthogSummary | null> {
  const { config, apiKey } = await posthogState(pid);
  if (!config || !apiKey) return null;
  const ref = db.doc(`projects/${pid}/posthog/summary-${tz.replace(/[^\w+-]/g, "_")}`);
  const cached = (await ref.get()).data() as PosthogSummary | undefined;
  if (!force && cached && cached.days === days && Date.now() - cached.updatedAt < TTL_MS) return cached;
  const fresh = await compute(pid, config, apiKey, days, force, tz);
  await ref.set(fresh);
  return fresh;
}

export const invalidatePosthog = async (pid: string) => {
  const docs = await db.collection(`projects/${pid}/posthog`).listDocuments().catch(() => []);
  await Promise.all(docs.map(d => d.delete().catch(() => undefined)));
};
