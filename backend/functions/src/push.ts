// Native iOS push: APNs over HTTP/2 with a token-based (.p8) key. No third-party SDK.
//
// Four kinds of pushes leave from here, all to the MoneyMaker iOS app (io.moneymaker.app):
//   alert         — un client vient de faire quelque chose (vente, essai, résiliation…) ou premier top 10 ; jamais un calcul
//   liveactivity  — update (or push-to-start) the "Aujourd'hui" Live Activity ; les mises à jour sont silencieuses
//   widgets       — iOS 26 WidgetKit push: tells every widget to reload now
//   background    — content-available nudge for older iOS (app reloads widgets)
//
// Devices live in users/{uid}/devices/{id}. Dead tokens (410 / BadDeviceToken) are pruned on the spot.

import { connect, ClientHttp2Session, constants } from "http2";
import { createPrivateKey, sign, KeyObject } from "crypto";
import { FinanceSettings, financeSettings, netPrice, netTx } from "./finance";
import { db, Project, installsSince } from "./store";
import { convertMicros, isKnownEnd, isRankingNews, readableProductId } from "./engine";
import { Lang, normLang, money, EVENT_TITLES, RC_EVENTS, periodLabel, todayLine, lateSaleLine, todayLabel, RANK_TITLES, CHART_NAMES, categoryLabel, previousRank, countryName, firstCountryLine, newCountriesTitle } from "./i18n";

export const BUNDLE_ID = "io.moneymaker.app";

// ── Device registry ─────────────────────────────────────────────────────────

export interface PushPrefs {
  sales: boolean;       // INITIAL_PURCHASE, NON_RENEWING_PURCHASE, TRIAL_CONVERTED
  renewals: boolean;    // RENEWAL
  trials: boolean;      // TRIAL_STARTED, essai annulé, essai réactivé (jamais la fin d'un essai : isKnownEnd)
  churn: boolean;       // CANCELLATION, EXPIRATION sans résiliation avant (isKnownEnd)
  billing: boolean;     // BILLING_ISSUE, BILLING_RECOVERED
  refunds: boolean;     // REFUND, REVOKED
  rankings: boolean;    // App Store : première entrée dans le top d'un pays, et rien d'autre (isRankingNews)
  sandbox: boolean;     // also notify for sandbox purchases (testing)
  sound: boolean;       // cha-ching vs default sound (legacy, = saleSound !== "none")
  saleSound: string;    // son des ventes : cash | coin | chime | levelup | pop | default | none
  liveActivityAuto: boolean; // server starts the Live Activity on the first sale of the day
  mutedProjects: string[];
}

export const DEFAULT_PREFS: PushPrefs = {
  sales: true, renewals: true, trials: true, churn: true, billing: true, refunds: true, rankings: true,
  sandbox: false, sound: true, saleSound: "cash", liveActivityAuto: true, mutedProjects: [],
};

export interface Device {
  id: string;
  apnsToken?: string;
  env: "sandbox" | "production";
  widgetPushToken?: string;
  liveActivity?: { pushToStartToken?: string; updateToken?: string; startedAt?: number };
  prefs: PushPrefs;
  tz: string;
  currency: string;
  net?: boolean;        // montants sans les frais des stores et de Stripe (réglage de l'app)
  lang?: Lang;          // langue des textes push ("fr" | "en") ; absent = "fr"
  updatedAt: number;
}

export const SALE_SOUNDS = new Set(["cash", "coin", "chime", "levelup", "pop", "default", "none"]);

/** Fichier son APNs d'une vente selon les préférences (undefined = silencieux). */
export function saleSoundFile(prefs: Partial<PushPrefs>): string | undefined {
  const s = prefs.saleSound ?? (prefs.sound === false ? "default" : "cash");
  if (s === "none") return undefined;
  // Pièce, Carillon et Pop ont été retirés de l'app (1.2) : on joue le cha-ching à la place.
  if (s === "coin" || s === "chime" || s === "pop") return "cash.caf";
  return s === "default" ? "default" : `${s}.caf`;
}

const HEX = /^[0-9a-f]{32,400}$/i;

/** Validates a device payload from the app. Pure — unit-tested. */
export function sanitizeDevice(id: string, body: any, current?: Partial<Device>): Device {
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(id)) throw new Error("invalid_device_id");
  const tok = (v: unknown, prev?: string) => v === undefined ? prev : v === null || v === "" ? undefined
    : typeof v === "string" && HEX.test(v) ? v.toLowerCase() : (() => { throw new Error("invalid_token"); })();
  const prefsIn = body?.prefs ?? {};
  const prev = { ...DEFAULT_PREFS, ...(current?.prefs ?? {}) };
  const prefs = Object.fromEntries(Object.entries(prev).map(([k, v]) =>
    [k, k === "mutedProjects"
      ? (Array.isArray(prefsIn.mutedProjects) ? prefsIn.mutedProjects.map(String).slice(0, 100) : v)
      : k === "saleSound" ? (SALE_SOUNDS.has(prefsIn.saleSound) ? prefsIn.saleSound : v)
      : typeof prefsIn[k] === "boolean" ? prefsIn[k] : v])) as unknown as PushPrefs;
  if (typeof prefsIn.saleSound === "string" && SALE_SOUNDS.has(prefsIn.saleSound)) prefs.sound = prefsIn.saleSound !== "none";
  const la = body?.liveActivity ?? {};
  let tz = typeof body?.tz === "string" ? body.tz : current?.tz ?? "UTC";
  try { new Intl.DateTimeFormat("en", { timeZone: tz }); } catch { tz = "UTC"; }
  return JSON.parse(JSON.stringify({
    id,
    apnsToken: tok(body?.apnsToken, current?.apnsToken),
    env: body?.env === "sandbox" || body?.env === "production" ? body.env : current?.env ?? "production",
    widgetPushToken: tok(body?.widgetPushToken, current?.widgetPushToken),
    liveActivity: {
      pushToStartToken: tok(la.pushToStartToken, current?.liveActivity?.pushToStartToken),
      updateToken: tok(la.updateToken, current?.liveActivity?.updateToken),
      startedAt: la.updateToken ? Date.now() : la.updateToken === null ? undefined : current?.liveActivity?.startedAt,
    },
    prefs, tz,
    lang: body?.lang !== undefined && body?.lang !== null ? normLang(body.lang, "en") : current?.lang ?? "fr",
    currency: typeof body?.currency === "string" && /^[A-Z]{3}$/.test(body.currency) ? body.currency : current?.currency ?? "EUR",
    net: typeof body?.net === "boolean" ? body.net : current?.net ?? false,
    updatedAt: Date.now(),
  }));
}

export async function devicesFor(uids: string[]): Promise<(Device & { uid: string })[]> {
  const lists = await Promise.all(uids.map(async uid =>
    (await db.collection(`users/${uid}/devices`).get()).docs.map(d => ({ ...(d.data() as Device), uid }))));
  return lists.flat();
}

// ── Event → notification ────────────────────────────────────────────────────

// Même couverture que les notifications de RevenueCat : ventes, renouvellements, essais, résiliations,
// expirations, problèmes de paiement, remboursements (demandés, accordés, refusés, annulés), changements de formule.
const PREF_FOR: Record<string, keyof PushPrefs> = {
  INITIAL_PURCHASE: "sales", NON_RENEWING_PURCHASE: "sales", TRIAL_CONVERTED: "sales", RENEWAL: "renewals", PRODUCT_CHANGE: "sales",
  TRIAL_STARTED: "trials", CANCELLATION: "churn", EXPIRATION: "churn", PAUSED: "churn", UNCANCELLATION: "churn",
  BILLING_ISSUE: "billing", BILLING_RECOVERED: "billing",
  REFUND: "refunds", REVOKED: "refunds", REFUND_REQUESTED: "refunds", REFUND_DECLINED: "refunds", REFUND_REVERSED: "refunds", TEST: "sales",
};
/** Événements d'essai : rangés avec les essais, pas avec les résiliations d'abonnés payants. */
const prefKey = (e: Record<string, any>): keyof PushPrefs | undefined =>
  isKnownEnd(e) ? undefined : e.isTrial && (e.type === "CANCELLATION" || e.type === "UNCANCELLATION") ? "trials" : PREF_FOR[e.type];


const REVENUE = new Set(["INITIAL_PURCHASE", "NON_RENEWING_PURCHASE", "TRIAL_CONVERTED", "RENEWAL"]);

export function formatMoney(micros: number, currency: string, lang: Lang = "fr") {
  return money(lang, micros, currency);
}

const flag = (cc?: string | null) => cc && /^[A-Z]{2}$/i.test(cc)
  ? String.fromCodePoint(...[...cc.toUpperCase()].map(c => 0x1f1a5 + c.charCodeAt(0))) : "";


/** Whether this device wants this event. Pure — unit-tested. */
export function wants(prefs: PushPrefs, projectId: string, e: Record<string, any>): boolean {
  if (prefs.mutedProjects.includes(projectId)) return false;
  if (e.isSandbox && e.type !== "TEST" && !prefs.sandbox) return false;
  // Deux événements pour une même action : l'autre porte déjà la notification, sauf s'il est coupé dans les réglages.
  if (e.notifiedBy && wants(prefs, projectId, { ...e, type: e.notifiedBy, notifiedBy: null })) return false;
  const key = prefKey(e);
  return Boolean(key && prefs[key]);
}

/** Achat enregistré plus de 2 h après avoir eu lieu (webhook en retard, resync) : pas une vente « en direct ». */
export const isLateEvent = (e: Record<string, any>) =>
  typeof e.purchasedAt === "number" && e.type !== "REFUND" && Number(e.at ?? Date.now()) - e.purchasedAt > 2 * 3600000;

/** APNs alert payload for a subscription event, au format des notifications RevenueCat. Pure — unit-tested. */
export function eventNotification(project: Project, e: Record<string, any>, prefs: PushPrefs, todayMicros?: number, currency = "EUR", lang: Lang = "fr", tz = "Europe/Paris", newCountry = false) {
  const isRevenue = REVENUE.has(e.type) && !e.isTrial && e.priceMicros > 0;
  const late = isRevenue && isLateEvent(e);
  const amount = e.priceMicros > 0 && !e.isTrial ? formatMoney(e.priceMicros, e.currency, lang) : "";
  const key = e.isTrial && e.type === "CANCELLATION" ? "TRIAL_CANCELLATION" : e.isTrial && e.type === "UNCANCELLATION" ? "TRIAL_UNCANCELLATION" : e.type;
  const rc = RC_EVENTS[key];
  // Produit tel que RevenueCat l'affiche (« X Pro weekly ») : nom du produit + période s'il ne la contient pas déjà.
  // Un identifiant Apple brut (« com.v2zero.annual2999 ») ne dit rien : on écrit le nom de l'app.
  const id = readableProductId(e.productId);
  const name = e.productName || (id && !/^[a-z]{2,}(\.[\w-]+){2,}$/i.test(id) ? id : project.name);
  const period = periodLabel(lang, e.periodMonths);
  const product = period && !name.toLowerCase().includes(period.toLowerCase()) ? `${name} ${period}` : name;
  const t = rc?.[lang] ?? rc?.en;
  const title = [flag(e.country), t?.title ?? EVENT_TITLES[lang][key] ?? e.type, rc?.emoji].filter(Boolean).join(" ");
  let body = t ? t.body(product, amount) : product;
  if (late) body += ` ${lateSaleLine(lang, new Date(e.purchasedAt).toLocaleDateString(lang === "fr" ? "fr-FR" : "en-US", { timeZone: tz, day: "numeric", month: "short" }))}.`;
  if (newCountry && e.country) body += ` ${firstCountryLine(lang, countryName(lang, e.country))}`;
  const subtitle = e.isSandbox ? `${project.name} · Sandbox` : project.name;
  const loud = !late && (isRevenue || e.type === "BILLING_ISSUE" || e.type === "REFUND" || e.type === "REFUND_REQUESTED");
  return {
    aps: {
      alert: { title, subtitle, body },
      sound: loud && prefs.sound !== false ? (isRevenue ? saleSoundFile(prefs) : prefs.saleSound === "none" ? undefined : "default") : undefined,
      "thread-id": `project-${project.id}`,
      "interruption-level": late ? "passive" : isRevenue ? "time-sensitive" : "active",
      "relevance-score": isRevenue ? Math.min(1, 0.5 + (e.priceMicros ?? 0) / 200e6) : 0.3,
      "mutable-content": 1,
      category: isRevenue ? "SALE" : "EVENT",
    },
    projectId: project.id, eventType: e.type, url: `moneymaker://project/${project.id}`,
  };
}

/** Première vente payée venant de ce pays pour ce business (ventes de plus d'une minute avant celle-ci). */
async function firstSaleFromCountry(projectId: string, e: Record<string, any>): Promise<boolean> {
  const cc = typeof e.country === "string" ? e.country.toUpperCase() : "";
  if (!/^[A-Z]{2}$/.test(cc)) return false;
  const at = Number(e.purchasedAt ?? e.at ?? Date.now()) - 60000;
  const snap = await db.collection(`projects/${projectId}/transactions`).where("country", "==", cc).select("at", "isSandbox", "kind").limit(100).get().catch(() => null);
  if (!snap) return false;
  return !snap.docs.some(d => !d.get("isSandbox") && d.get("kind") !== "refund" && Number(d.get("at")) < at);
}

/** Adresse du logo hébergé d'un business (null s'il n'en a pas). */
export async function projectIcon(id: string): Promise<string | null> {
  const v = (await db.doc(`projects/${id}`).get().catch(() => null))?.get("iconVersion");
  return v ? `${process.env.MONEYMAKER_PUBLIC_BASE ?? "https://usemoneymaker.com"}/v1/icons/${id}?v=${v}` : null;
}

/** Logo d'un des business du compte, pour la notification de test. */
export async function anyProjectIcon(uid: string): Promise<string | null> {
  const snap = await db.collection("projects").where("members", "array-contains", uid).select("iconVersion").get();
  const d = snap.docs.find(p => p.get("iconVersion"));
  return d ? projectIcon(d.id) : null;
}

/** Logo du business à droite de la notification : l'extension iOS MoneyMakerNotifications le télécharge et l'attache. */
export function withIcon<T extends { aps: object }>(payload: T, icon: string | null) {
  return icon ? { ...payload, aps: { ...payload.aps, "mutable-content": 1 }, icon } : payload;
}

export function rankingNotification(project: Project, a: Record<string, any>, lang: Lang = "fr") {
  const titles = RANK_TITLES[lang], charts = CHART_NAMES[lang];
  const name = a.appName ?? project.name;
  return {
    aps: {
      alert: (a.regions?.length ?? 0) > 1 ? { title: `${newCountriesTitle(lang, a.regions.length)} · ${name}`, body: a.regions.slice(0, 6).map((r: any) => `${flag(r.cc)} ${countryName(lang, r.cc)} #${r.rank}`).join(" · ") + (a.regions.length > 6 ? ` +${a.regions.length - 6}` : "") } : { title: `${titles[a.type] ?? a.type} · ${name}`, body: `#${a.rank ?? "–"} ${flag(a.cc)} ${countryName(lang, a.cc)} · ${a.platform === "mac" ? "Mac · " : ""}${charts[a.chart] ?? a.chart}${a.scope === "genre" ? ` · ${categoryLabel(lang)}` : ""}${a.prevRank ? ` (${previousRank(lang, a.prevRank)})` : ""}` },
      sound: "default",
      "thread-id": `rankings-${project.id}`, "interruption-level": "active", category: "RANKING",
    },
    projectId: project.id, url: `moneymaker://project/${project.id}`,
  };
}

// ── Today aggregation (shared by /v1/today, Live Activity and summaries) ────

export interface Today {
  currency: string; tz: string; dayStart: number;
  revenueMicros: number; refundsMicros: number; sales: number; renewals: number; trials: number; newSubscribers: number;
  hourly: number[];             // cumulative net revenue per local hour, 24 values
  installs?: number;            // installations du jour vues par le SDK (téléchargements en direct)
  last?: { projectName: string; amountMicros: number; currency: string; productId?: string; country?: string | null; at: number };
}

/** Start of the current day in `tz`, as a UTC timestamp. */
export function startOfDay(tz: string, now = Date.now()): number {
  const fmt = new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  const parts = (t: number) => fmt.formatToParts(new Date(t)).reduce((o, p) => ({ ...o, [p.type]: p.value }), {} as Record<string, string>);
  const p = parts(now);
  const elapsed = ((Number(p.hour) * 60 + Number(p.minute)) * 60 + Number(p.second)) * 1000 + (now % 1000);
  const start = now - elapsed;
  // Changement d'heure dans la journée : l'heure murale ne mesure plus le temps écoulé, on recale sur minuit.
  const q = parts(start), wall = (Number(q.hour) * 60 + Number(q.minute)) * 60000;
  if (!wall) return start;
  return q.day === p.day ? start - wall : start + 24 * 3600000 - wall;
}

/** Pure fold over the day's transactions and events — unit-tested. */
export function foldToday(
  rows: { projectName: string; tx: { amountMicros: number; currency: string; at: number; kind: string; productId?: string; country?: string | null; isSandbox?: boolean }[]; events: { type: string; at: number; isSandbox?: boolean; isTrial?: boolean }[] }[],
  currency: string, tz: string, dayStart: number,
): Today {
  const t: Today = { currency, tz, dayStart, revenueMicros: 0, refundsMicros: 0, sales: 0, renewals: 0, trials: 0, newSubscribers: 0, hourly: new Array(24).fill(0) };
  const hourly = new Array(24).fill(0);
  for (const r of rows) {
    for (const x of r.tx) {
      if (x.isSandbox || x.at < dayStart) continue;
      const v = convertMicros(x.amountMicros, x.currency, currency);
      const h = Math.min(23, Math.max(0, Math.floor((x.at - dayStart) / 3600000)));
      if (x.kind === "refund") t.refundsMicros += -v; else {
        hourly[h] += v; // courbe des ventes du jour : les remboursements ne la font pas plonger sous zéro
        t.revenueMicros += v;
        if (x.kind === "renewal") t.renewals++; else t.sales++;
        if (!t.last || x.at > t.last.at) t.last = { projectName: r.projectName, amountMicros: x.amountMicros, currency: x.currency, productId: readableProductId(x.productId) ?? undefined, country: x.country, at: x.at };
      }
    }
    for (const e of r.events) {
      if (e.isSandbox || e.at < dayStart) continue;
      if (e.type === "TRIAL_STARTED") t.trials++;
      if (e.type === "INITIAL_PURCHASE" || e.type === "TRIAL_CONVERTED") t.newSubscribers++;
    }
  }
  let acc = 0;
  t.hourly = hourly.map(v => (acc += v));
  return t;
}

export async function todayFor(uid: string, tz: string, currency?: string, projectIds?: string[], net?: FinanceSettings): Promise<Today> {
  const snap = await db.collection("projects").where("members", "array-contains", uid).select("name", "config.currency").get();
  const docs = projectIds?.length ? snap.docs.filter(d => projectIds.includes(d.id)) : snap.docs;
  const cur = currency ?? docs[0]?.get("config.currency") ?? "EUR";
  const dayStart = startOfDay(tz);
  const rows = await Promise.all(docs.map(async p => {
    const [tx, ev] = await Promise.all([
      db.collection(`projects/${p.id}/transactions`).where("at", ">=", dayStart).select("amountMicros", "currency", "at", "kind", "productId", "country", "isSandbox", "store", "affiliate", "feeMicros").get(),
      db.collection(`projects/${p.id}/events`).where("at", ">=", dayStart).select("type", "at", "isSandbox", "isTrial").get(),
    ]);
    return { projectName: String(p.get("name") ?? ""), tx: tx.docs.map(d => net ? netTx(d.data() as any, net) : d.data() as any), events: ev.docs.map(d => d.data() as any) };
  }));
  const installs = await Promise.all(docs.map(p => installsSince(p.id, dayStart).catch(() => 0)));
  return { ...foldToday(rows, cur, tz, dayStart), installs: installs.reduce((a, b) => a + b, 0) };
}

/** Live Activity content-state — mirrors `RevenueActivityAttributes.ContentState` in the app. */
export function liveActivityState(t: Today) {
  return {
    revenueMicros: t.revenueMicros - t.refundsMicros, currency: t.currency, sales: t.sales + t.renewals, trials: t.trials, // solde net du jour (ventes − remboursements)
    installs: t.installs ?? 0,
    lastProject: t.last?.projectName ?? null, lastAmountMicros: t.last?.amountMicros ?? 0, lastCurrency: t.last?.currency ?? t.currency, lastCountry: (t.last as any)?.country ?? null,
    lastSaleAt: t.last ? Math.floor(t.last.at / 1000) : null,
    hourly: t.hourly.map(v => Math.round(v / 10000) / 100), updatedAt: Math.floor(Date.now() / 1000),
  };
}

// ── APNs transport ──────────────────────────────────────────────────────────

let jwtCache: { token: string; at: number } | null = null;
let keyObj: KeyObject | null = null;
const sessions = new Map<string, ClientHttp2Session>();

/** APNs .p8 key: env (APNS_KEY / APNS_KEY_ID / APNS_TEAM_ID) or the server-only doc `system/apns` {key, keyId, teamId}. */
let apnsCfg: { key: string; keyId: string; teamId: string } | null | undefined;
let apnsCfgAt = 0;

async function loadApns() {
  if (apnsCfg && Date.now() - apnsCfgAt < 10 * 60000) return apnsCfg;
  if (process.env.APNS_KEY && process.env.APNS_KEY_ID) {
    apnsCfg = { key: process.env.APNS_KEY, keyId: process.env.APNS_KEY_ID, teamId: process.env.APNS_TEAM_ID || "F2CJGJ69XU" };
  } else {
    const d = (await db.doc("system/apns").get().catch(() => null))?.data();
    apnsCfg = d?.key && d?.keyId ? { key: String(d.key), keyId: String(d.keyId), teamId: String(d.teamId ?? "F2CJGJ69XU") } : null;
  }
  if (apnsCfg?.keyId !== jwtKid) { keyObj = null; jwtCache = null; }
  apnsCfgAt = Date.now();
  return apnsCfg;
}
let jwtKid: string | undefined;

export async function apnsConfigured() {
  return Boolean(await loadApns());
}

function providerToken(cfg: { key: string; keyId: string; teamId: string }): string {
  if (jwtCache && Date.now() - jwtCache.at < 45 * 60000) return jwtCache.token;
  keyObj ??= createPrivateKey(cfg.key.replace(/\\n/g, "\n"));
  jwtKid = cfg.keyId;
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const unsigned = `${b64({ alg: "ES256", kid: cfg.keyId })}.${b64({ iss: cfg.teamId, iat: Math.floor(Date.now() / 1000) })}`;
  const sig = sign("sha256", Buffer.from(unsigned), { key: keyObj, dsaEncoding: "ieee-p1363" }).toString("base64url");
  jwtCache = { token: `${unsigned}.${sig}`, at: Date.now() };
  return jwtCache.token;
}

function session(env: Device["env"]): ClientHttp2Session {
  const host = env === "sandbox" ? "https://api.sandbox.push.apple.com" : "https://api.push.apple.com";
  let s = sessions.get(host);
  if (!s || s.closed || s.destroyed) {
    s = connect(host);
    s.on("error", () => sessions.delete(host));
    s.on("close", () => sessions.delete(host));
    s.unref();
    sessions.set(host, s);
  }
  return s;
}

export type PushType = "alert" | "liveactivity" | "widgets" | "background";

export interface PushResult { status: number; reason?: string }

export async function apnsSend(env: Device["env"], token: string, type: PushType, payload: object, opts: { priority?: 5 | 10; collapseId?: string; expiration?: number } = {}): Promise<PushResult> {
  const cfg = await loadApns();
  if (!cfg) return { status: 0, reason: "apns_not_configured" };
  const topic = type === "liveactivity" ? `${BUNDLE_ID}.push-type.liveactivity` : type === "widgets" ? `${BUNDLE_ID}.push-type.widgets` : BUNDLE_ID;
  return new Promise(resolve => {
    let req;
    try {
      req = session(env).request({
        [constants.HTTP2_HEADER_METHOD]: "POST", [constants.HTTP2_HEADER_PATH]: `/3/device/${token}`,
        authorization: `bearer ${providerToken(cfg)}`, "apns-topic": topic, "apns-push-type": type,
        "apns-priority": String(opts.priority ?? (type === "background" ? 5 : 10)),
        ...(opts.collapseId ? { "apns-collapse-id": opts.collapseId.slice(0, 64) } : {}),
        ...(opts.expiration !== undefined ? { "apns-expiration": String(opts.expiration) } : {}),
      });
    } catch (e) { resolve({ status: 0, reason: (e as Error).message }); return; }
    let status = 0, body = "";
    req.setTimeout(10000, () => { req.close(); resolve({ status: 0, reason: "timeout" }); });
    req.on("response", h => { status = Number(h[":status"]); });
    req.on("data", c => { body += c; });
    req.on("end", () => resolve({ status, reason: body ? JSON.parse(body).reason : undefined }));
    req.on("error", e => resolve({ status: 0, reason: e.message }));
    req.end(JSON.stringify(payload));
  });
}

const DEAD = new Set(["BadDeviceToken", "Unregistered", "DeviceTokenNotForTopic", "ExpiredToken"]);

async function prune(d: Device & { uid: string }, field: "apnsToken" | "widgetPushToken" | "liveActivity.updateToken" | "liveActivity.pushToStartToken", r: PushResult) {
  if (r.status === 410 || (r.reason && DEAD.has(r.reason))) {
    const { FieldValue } = await import("firebase-admin/firestore");
    await db.doc(`users/${d.uid}/devices/${d.id}`).update({ [field]: FieldValue.delete() }).catch(() => null);
  }
}

// ── Orchestration ───────────────────────────────────────────────────────────

/** Tout événement réel change un chiffre affiché par un widget (essais, MRR, abonnés…), pas seulement les ventes. Pure, testée. */
export const refreshesWidgets = (e: Record<string, any>) => !e.isSandbox && e.type !== "TEST";

/** Every push a subscription event triggers: alert, widget reload, Live Activity. Never throws. */
export async function pushEvent(project: Project, e: Record<string, any>): Promise<Record<string, number>> {
  const devices = await devicesFor(project.members);
  if (!devices.length) return {};
  const stats = { alerts: 0, widgets: 0, live: 0, failed: 0 };
  const isRevenue = REVENUE.has(e.type) || e.type === "REFUND";
  const icon = devices.length ? await projectIcon(project.id) : null;
  const newCountry = isRevenue && e.type !== "REFUND" && !e.isSandbox && !isLateEvent(e) ? await firstSaleFromCountry(project.id, e) : false;
  const feesCache = new Map<string, Promise<FinanceSettings>>();
  const feesFor = (uid: string) => { if (!feesCache.has(uid)) feesCache.set(uid, financeSettings(uid)); return feesCache.get(uid)!; };
  const todayCache = new Map<string, Promise<Today>>();
  const today = (d: Device & { uid: string }) => {
    const k = `${d.uid}|${d.tz}|${d.currency}|${d.net ? "net" : ""}`;
    if (!todayCache.has(k)) todayCache.set(k, d.net ? feesFor(d.uid).then(s => todayFor(d.uid, d.tz, d.currency, undefined, s)) : todayFor(d.uid, d.tz, d.currency));
    return todayCache.get(k)!;
  };
  await Promise.all(devices.map(async d => {
    const prefs = { ...DEFAULT_PREFS, ...d.prefs };
    const t = isRevenue && !e.isSandbox ? await today(d).catch(() => undefined) : undefined;
    const jobs: Promise<void>[] = [];
    // Même montant que dans l'app : sans les frais si ce téléphone l'a choisi.
    const shown = d.net ? await feesFor(d.uid).then(s => netPrice(e, s, e.type === "REFUND")).catch(() => e) : e;
    if (d.apnsToken && wants(prefs, project.id, e)) jobs.push(apnsSend(d.env, d.apnsToken, "alert", withIcon(eventNotification(project, shown, prefs, t ? t.revenueMicros - t.refundsMicros : undefined, d.currency, normLang(d.lang), d.tz || "Europe/Paris", newCountry), icon))
      .then(async r => { r.status === 200 ? stats.alerts++ : stats.failed++; await prune(d, "apnsToken", r); }));
    if (refreshesWidgets(e) && (isRevenue || !isLateEvent(e))) jobs.push((async () => {
      // Une vente passe en priorité ; un essai ou une résiliation (MRR, abonnés) ménage le quota d'iOS.
      const r = d.widgetPushToken ? await apnsSend(d.env, d.widgetPushToken, "widgets", { aps: { "content-changed": true } }, { priority: isRevenue ? 10 : 5 }) : undefined;
      if (r?.status === 200) { stats.widgets++; return; }
      if (r) await prune(d, "widgetPushToken", r);
      // Pas de jeton, ou jeton refusé : l'app est réveillée en silence et recharge les widgets.
      if (d.apnsToken) await apnsSend(d.env, d.apnsToken, "background", { aps: { "content-available": 1 }, refresh: "widgets" }, { priority: 5, collapseId: "refresh" });
    })());
    if (isRevenue && !e.isSandbox) {
      if (t && !isLateEvent(e)) jobs.push(updateLiveActivity(d, t, prefs, project.id, shown).then(n => { stats.live += n; }));
    }
    await Promise.all(jobs);
  }));
  return stats;
}

/** Une vraie vente d'un business non coupé ouvre le direct du jour ; un remboursement, jamais. Pure — unit-tested. */
export const startsLiveActivity = (prefs: PushPrefs, projectId: string, e: Record<string, any>) =>
  prefs.liveActivityAuto && !prefs.mutedProjects.includes(projectId) && REVENUE.has(e.type) && e.priceMicros > 0;

async function updateLiveActivity(d: Device & { uid: string }, t: Today, prefs: PushPrefs, projectId: string, e: Record<string, any>): Promise<number> {
  const state = liveActivityState(t);
  const now = Math.floor(Date.now() / 1000);
  const lang = normLang(d.lang);
  const la = d.liveActivity ?? {};
  const fresh = la.updateToken && la.startedAt && Date.now() - la.startedAt < 8 * 3600000;
  if (fresh) {
    // Mise à jour silencieuse : la vente a déjà sa notification. Une alerte ici en faisait une deuxième, en « +montant » même
    // pour un remboursement, et même pour un business mis en sourdine.
    const r = await apnsSend(d.env, la.updateToken!, "liveactivity", {
      aps: { timestamp: now, event: "update", "content-state": state, "stale-date": now + 3 * 3600, "relevance-score": 100 },
    }, { priority: 10 });
    await prune(d, "liveActivity.updateToken", r);
    return r.status === 200 ? 1 : 0;
  }
  // Push-to-start (iOS 17.2+): open today's activity on the first sale when the user opted in.
  if (startsLiveActivity(prefs, projectId, e) && la.pushToStartToken) {
    // Apple exige une alerte pour ouvrir un direct à distance : c'est la seule qu'il envoie.
    const alert = { title: `+${formatMoney(e.priceMicros, e.currency, lang)}`, body: todayLine(lang, formatMoney(state.revenueMicros, t.currency, lang)) };
    const r = await apnsSend(d.env, la.pushToStartToken, "liveactivity", {
      aps: { timestamp: now, event: "start", "content-state": state, "attributes-type": "RevenueActivityAttributes",
        attributes: { title: todayLabel(lang) }, "stale-date": now + 3 * 3600, alert },
    }, { priority: 10 });
    await prune(d, "liveActivity.pushToStartToken", r);
    return r.status === 200 ? 1 : 0;
  }
  return 0;
}

export async function pushRanking(project: Project, a: Record<string, any>): Promise<number> {
  if (!isRankingNews(a)) return 0;
  const devices = await devicesFor(project.members);
  const icon = devices.length ? await projectIcon(project.id) : null;
  let sent = 0;
  await Promise.all(devices.filter(d => d.apnsToken && { ...DEFAULT_PREFS, ...d.prefs }.rankings && !(d.prefs?.mutedProjects ?? []).includes(project.id))
    .map(async d => { const r = await apnsSend(d.env, d.apnsToken!, "alert", withIcon(rankingNotification(project, a, normLang(d.lang)), icon)); if (r.status === 200) sent++; await prune(d, "apnsToken", r); }));
  return sent;
}
