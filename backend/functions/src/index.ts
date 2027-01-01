import { isPublicUrl } from "./net";
import { onRequest } from "firebase-functions/v2/https";
import { onDocumentCreated } from "firebase-functions/v2/firestore";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { setGlobalOptions } from "firebase-functions/v2";
import { createHmac } from "crypto";
import { handle } from "./api";
import { db, getProject, getCredentials, loadFx, refreshFxFromEcb } from "./store";
import { snapshotProject } from "./metrics";
import { sendToAppsFlyer } from "./appsflyer";
import { toRevenueCatEvent } from "./rccompat";
import { computeEntitlements } from "./engine";
import { fanOut } from "./integrations";
import { pushEvent, pushRanking } from "./push";
import { insightsForProject } from "./plan";
import { anomaliesForProject } from "./anomalies";
import { resyncProject } from "./resync";
import { syncAllDownloads } from "./downloads";
import { refreshIcon } from "./icons";
import { demoTick } from "./demo";
import { onDocumentUpdated } from "firebase-functions/v2/firestore";

import { importRevenueCat } from "./revenuecat";
import { FieldValue } from "firebase-admin/firestore";
import { markChanged } from "./freshness";
import { scanRankings, scanFeedback, refreshOwnApps, countriesForRun, PRIORITY_COUNTRIES } from "./appstore";
import { ALL_COUNTRIES } from "./countries";

setGlobalOptions({ region: "europe-west1", maxInstances: 20 });

export const api = onRequest({ timeoutSeconds: 60, memory: "512MiB", concurrency: 80, cors: false }, async (req, res) => {
  await loadFx().catch(() => undefined); // taux de change du jour
  return handle(req, res);
});

/** Delivers every lifecycle event to the project's own backends, signed with HMAC-SHA256. Retried by Eventarc on failure. */
export const deliverEvent = onDocumentCreated({ document: "projects/{pid}/events/{eid}", retry: true }, async event => {
  await loadFx().catch(() => undefined);
  // Re-read: on retries the trigger payload is the creation snapshot, not the current delivery state.
  const data = event.data ? (await event.data.ref.get()).data() : undefined;
  if (!data || data.delivered) return;
  const createdAt = Number(data.at ?? Date.now());
  if (Date.now() - createdAt > 24 * 3600000) return; // stop retrying after a day
  const project = await getProject(event.params.pid);
  // iOS push first: it is what the founder feels instantly. Isolated so it never blocks webhooks.
  if (!data.pushed) {
    // Avant de réveiller les widgets : leurs réponses gardées en mémoire datent d'avant cette vente.
    await markChanged(project.members).catch(() => undefined);
    const push = await pushEvent(project, { id: event.params.eid, ...data }).catch(e => ({ error: (e as Error).message }));
    await event.data!.ref.update({ pushed: push });
  }
  const creds = await getCredentials(project.id);
  if (!data.appsflyer) {
    // Attribution is best-effort and isolated: an AppsFlyer outage must not block the customer's own webhooks.
    const status = await sendToAppsFlyer(project, creds, data).catch(e => `error: ${(e as Error).message}`);
    await event.data!.ref.update({ appsflyer: status });
  }
  if (!data.integrations) {
    const status = await fanOut(project, creds, { id: event.params.eid, ...data }, "event");
    await event.data!.ref.update({ integrations: status });
  }
  const hooks = project.config.webhooks.filter(h => !h.events?.length || h.events.includes(data.type));
  if (!hooks.length) { await event.data!.ref.update({ delivered: true }); return; }
  const { webhookSigningSecret } = creds;
  const body = JSON.stringify({ id: event.params.eid, projectId: project.id, ...data, delivered: undefined, appsflyer: undefined, integrations: undefined, pushed: undefined, notifiedBy: undefined });
  const t = Math.floor(Date.now() / 1000);
  const auth = ((creds as any).webhookAuthorization ?? {}) as Record<string, string>;
  const entitlementIds = Object.entries(project.config.entitlements).filter(([, ids]) => ids.includes("*") || ids.includes(data.productId)).map(([id]) => id);
  const rcEvent = hooks.some(h => (h as any).format === "revenuecat") ? toRevenueCatEvent(data, event.params.eid, entitlementIds) : null;
  const failures: string[] = [];
  await Promise.all(hooks.map(async h => {
    try {
      const isRc = (h as any).format === "revenuecat";
      if (isRc && !rcEvent) return; // no RevenueCat equivalent (e.g. GRANT)
      if (!(await isPublicUrl(h.url))) { failures.push(`${h.id}:blocked_private_url`); return; }
      const payload = isRc ? JSON.stringify({ api_version: "1.0", event: rcEvent }) : body;
      const res = await fetch(h.url, {
        method: "POST", body: payload, redirect: "error", signal: AbortSignal.timeout(10000),
        headers: {
          "Content-Type": "application/json", "MoneyMaker-Signature": `t=${t},v1=${createHmac("sha256", webhookSigningSecret).update(`${t}.${payload}`).digest("hex")}`,
          "User-Agent": "MoneyMaker-Webhooks/1", ...(auth[h.id] ? { Authorization: auth[h.id] } : {}),
        },
      });
      if (!res.ok) failures.push(`${h.id}:${res.status}`);
    } catch (e) { failures.push(`${h.id}:${(e as Error).message}`); }
  }));
  await event.data!.ref.update({ delivered: failures.length === 0, deliveryErrors: failures, deliveryAttemptAt: Date.now() });
  if (failures.length) throw new Error(`Webhook delivery failed: ${failures.join(", ")}`);
});

export const dailySnapshot = onSchedule({ schedule: "5 0 * * *", timeZone: "UTC", timeoutSeconds: 540, memory: "512MiB" }, async () => {
  await refreshFxFromEcb().catch(e => { console.error("fx", e); return loadFx(true); });
  const projects = await db.collection("projects").select().get();
  // 5 business à la fois : tous doivent avoir leur instantané avant la coupure (sinon trous dans l'historique).
  const ids = projects.docs.map(d => d.id);
  await Promise.all(Array.from({ length: 5 }, async () => {
    for (let id = ids.shift(); id; id = ids.shift()) {
      try { await snapshotProject(await getProject(id)); } catch (e) { console.error("snapshot", id, e); }
    }
  }));
});

/** Ranking alerts → Slack/Discord + the project's own webhooks (type RANKING_*). */
export const deliverAlert = onDocumentCreated({ document: "projects/{pid}/alerts/{aid}", retry: false }, async event => {
  await loadFx().catch(() => undefined);
  const data = event.data?.data();
  if (!data || data.delivered) return;
  const project = await getProject(event.params.pid);
  await pushRanking(project, data).catch(e => console.error("push ranking", e));
  const creds = await getCredentials(project.id);
  const integrations = await fanOut(project, creds, data, "alert");
  const hook = `${data.chart === "ratings" ? "APP" : "RANKING"}_${data.type}`;
  const body = JSON.stringify({ id: event.params.aid, projectId: project.id, ...data, type: hook, delivered: undefined });
  const t = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", creds.webhookSigningSecret).update(`${t}.${body}`).digest("hex");
  await Promise.all(project.config.webhooks.filter(h => !h.events?.length || h.events.includes(hook)).map(h =>
    fetch(h.url, { method: "POST", body, redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { "Content-Type": "application/json", "MoneyMaker-Signature": `t=${t},v1=${signature}` } }).catch(() => null)));
  await event.data!.ref.update({ delivered: true, integrations });
});

/** Apple publishes yesterday's Sales report around 08:00 PT; fill the gaps every morning. */
export const downloadsSync = onSchedule({ schedule: "30 */6 * * *", timeZone: "UTC", timeoutSeconds: 540, memory: "512MiB" }, async () => {
  // Tous les business avec une app App Store : rapport de ventes (numéro de fournisseur) ou rapports Analytics.
  const projects = await db.collection("projects").where("config.apple.appAppleId", "!=", null).select("demo", "testData").get();
  for (const d of projects.docs) {
    if (d.get("demo") || d.get("testData")) continue;
    try { console.log("downloads", d.id, await syncAllDownloads(await getProject(d.id))); } catch (e) { console.error("downloads", d.id, e); }
  }
});

/** Chaque matin, la veille (jour de Paris) comparée aux jours précédents : écrit dans l'historique (insights, anomalies), jamais
 *  notifié. Une notification = un client vient de faire quelque chose. Tout ce qui est calculé après coup (« Journée record »,
 *  « Ta semaine », pics, baisses, « inhabituellement haut ») a été coupé à la demande d'Amine les 20 et 22 déc. 2026 : les ventes,
 *  remboursements et paiements en échec qui les composent ont déjà été notifiés un par un, en direct. */
export const insightsDaily = onSchedule({ schedule: "0 7 * * *", timeZone: "Europe/Paris", timeoutSeconds: 300 }, async () => {
  await loadFx().catch(() => undefined);
  for (const d of (await db.collection("projects").select("testData", "demo").get()).docs) {
    if (d.get("testData") || d.get("demo")) continue; // données fictives : aucune alerte
    try {
      const project = await getProject(d.id);
      const insights = await insightsForProject(d.id);
      for (const i of insights) {
        const ref = db.doc(`projects/${d.id}/insights/${new Date(i.at).toISOString().slice(0, 10)}-${i.type}`);
        if ((await ref.get()).exists) continue;
        await ref.set(i);
      }
      for (const a of await anomaliesForProject(project)) {
        const ref = db.doc(`projects/${d.id}/anomalies/${a.date}-${a.metric}`);
        if ((await ref.get()).exists) continue;
        await ref.set({ ...a });
      }
    } catch (e) { console.error("insights", d.id, e); }
  }
});

/** Synchro en direct, filet de sécurité : toutes les 15 min, Stripe et Apple relus sur 3 jours, ventes manquées rejouées (resync.ts). */
export const storeResync = onSchedule({ schedule: "every 15 minutes", timeoutSeconds: 540, memory: "512MiB" }, async () => {
  await loadFx().catch(() => undefined);
  for (const d of (await db.collection("projects").select("testData", "demo").get()).docs) {
    if (d.get("testData") || d.get("demo")) continue;
    try {
      const r = await resyncProject(await getProject(d.id));
      if (r.fixed.length || r.errors.length) console.log("resync", d.id, JSON.stringify(r));
    } catch (e) { console.error("resync", d.id, e); }
  }
});

/** Icônes des business : toutes les heures (App Store publié, branding Stripe ou site modifiés…). */
export const iconsRefresh = onSchedule({ schedule: "15 * * * *", timeZone: "UTC", timeoutSeconds: 300 }, async () => {
  for (const d of (await db.collection("projects").select().get()).docs) {
    try { console.log("icon", d.id, await refreshIcon(await getProject(d.id))); } catch (e) { console.error("icon", d.id, e); }
  }
});

/** Icône recalculée dès que l'app, le site ou Stripe du business change. */
export const iconOnConfigChange = onDocumentUpdated({ document: "projects/{pid}", timeoutSeconds: 60 }, async event => {
  const pick = (x: any) => JSON.stringify([x?.config?.website, x?.config?.apple, x?.config?.google?.packageName, x?.config?.appStore?.apps, x?.config?.stripe?.enabled]);
  if (pick(event.data?.before.data()) === pick(event.data?.after.data())) return;
  await refreshIcon(await getProject(event.params.pid)).catch(e => console.error("icon", e));
});

/** First import (30 days) as soon as a vendor number is saved. */
export const downloadsBackfill = onDocumentUpdated({ document: "projects/{pid}", timeoutSeconds: 540 }, async event => {
  const b = event.data?.before, a = event.data?.after;
  const changed = (f: string) => !!a?.get(f) && JSON.stringify(a?.get(f)) !== JSON.stringify(b?.get(f)); // Timestamp : comparer les valeurs
  // Numéro de fournisseur saisi, app App Store renseignée ou App Store Connect connecté : téléchargements tout de suite.
  if (!changed("config.apple.vendorNumber") && !changed("config.apple.appAppleId") && !changed("connections.app_store.connectedAt")) return;
  console.log("downloads backfill", event.params.pid, await syncAllDownloads(await getProject(event.params.pid), 365).catch(e => ({ error: (e as Error).message })));
});

const heavy = { timeoutSeconds: 540, memory: "1GiB" as const };

export const rankingsScan = onSchedule({ schedule: "every 60 minutes", ...heavy, timeoutSeconds: 1200 }, async () => {
  const run = Math.floor(Date.now() / 3600000);
  const countries = countriesForRun(run);
  console.log("rankings", await scanRankings(undefined, countries));
  console.log("own apps", JSON.stringify(await refreshOwnApps(countries)));
});

export const ratingsAndReviewsScan = onSchedule({ schedule: "every 6 hours", ...heavy }, async () => {
  const apps = (await db.collection("apps").get()).docs.filter(d => (d.get("trackers") ?? []).length);
  for (const a of apps) {
    try { await scanFeedback(a.id); } catch (e) { console.error("ratings/reviews", a.id, e); }
  }
});

/** On-demand scan right after an app is tracked or a refresh is requested. */
export const scanOnRequest = onDocumentCreated({ document: "scanRequests/{rid}", ...heavy }, async event => {
  const appIds: string[] = event.data?.get("appIds") ?? [];
  if (!appIds.length) return;
  // Fast first look on the biggest markets; the hourly rotation fills in every other storefront.
  const rankings = await scanRankings(appIds, PRIORITY_COUNTRIES);
  const full: unknown[] = [];
  // App suivie jamais parcourue en entier : tous les autres pays tout de suite, sans attendre les 6 heures de rotation.
  for (const d of await db.getAll(...appIds.map(id => db.doc(`apps/${id}`)))) {
    const seen: string[] = d.get("scannedCountries") ?? [];
    if ((d.get("trackers") ?? []).length && seen.length < 150) full.push({ id: d.id, ...await scanRankings([d.id], ALL_COUNTRIES.filter(c => !seen.includes(c))) });
  }
  for (const id of appIds) await scanFeedback(id).catch(e => console.error("feedback", id, e));
  await event.data!.ref.update({ doneAt: Date.now(), rankings, full });
});

export const runImportJob = onDocumentCreated({ document: "importJobs/{jid}", timeoutSeconds: 540, memory: "512MiB" }, async event => {
  const job = event.data?.data();
  if (!job || job.status !== "queued") return;
  const ref = event.data!.ref;
  await ref.update({ status: "running", startedAt: Date.now() });
  try {
    const result = await importRevenueCat(await getProject(job.projectId), job);
    await ref.update({ status: "done", result, doneAt: Date.now(), secretKey: FieldValue.delete(), appUserIds: FieldValue.delete() });
  } catch (e) {
    await ref.update({ status: "failed", error: (e as Error).message, doneAt: Date.now(), secretKey: FieldValue.delete() });
  }
});

/** Business démo (lecture seule, jeton mm_demo) : quelques ventes chaque heure. */
export const demoRefresh = onSchedule({ schedule: "20 * * * *", timeZone: "UTC", timeoutSeconds: 300 }, async () => { await demoTick(); });

/** Scheduled data exports (S3 / GCS / webhook), incremental since each export's last successful run. */
export const scheduledExports = onSchedule({ schedule: "0 3 * * *", timeZone: "UTC", timeoutSeconds: 540, memory: "1GiB" }, async () => {
  await loadFx().catch(() => undefined);
  const { runProjectExports } = await import("./exports");
  const projects = await db.collection("projects").select("config.exports").get();
  for (const p of projects.docs) {
    if (!(p.get("config.exports") ?? []).length) continue;
    await runProjectExports(p.id).catch(e => console.error("exports", p.id, (e as Error).message));
  }
});

/** Benchmarks anonymisés inter-projets (benchmarks.ts) : percentiles par catégorie × palier de prix, chaque nuit. */
export const benchmarksNightly = onSchedule({ schedule: "40 2 * * *", timeZone: "UTC", timeoutSeconds: 540, memory: "1GiB" }, async () => {
  await loadFx().catch(() => undefined);
  const { runBenchmarks } = await import("./benchmarks");
  console.log("benchmarks", await runBenchmarks());
});

/** Purge quotidienne des codes, jetons et compteurs expirés du connecteur MCP. */
export const cleanupMcpOAuth = onSchedule({ schedule: "every 24 hours", timeoutSeconds: 300 }, async () => {
  const { cleanupOAuth } = await import("./mcp/oauth");
  await cleanupOAuth();
});

// Garde le classement calculé d'avance : la page ne doit jamais attendre le calcul.
export const leaderboardRefresh = onSchedule({ schedule: "every 60 minutes", timeoutSeconds: 300, memory: "512MiB" }, async () => {
  await loadFx().catch(() => undefined);
  const { refreshLeaderboard } = await import("./leaderboard");
  const { PUBLIC_BASE } = await import("./api");
  await refreshLeaderboard(PUBLIC_BASE);
});
