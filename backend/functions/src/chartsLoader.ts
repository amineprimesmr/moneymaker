import { Project, db } from "./store";
import { computeChart, evolutionSeries, chartInCurrency, ChartData, ChartFilters, ChartResult, Resolution, CHART_NAMES } from "./charts";
import { HttpError, Purchase, convertMicros } from "./engine";
import { FinanceSettings, netPrice, netTx } from "./finance";
import { dayIndex, dayStart, parseTz } from "./days";
import { netMrrShare } from "./metrics";

const DAY = 86400000;
const LOOKBACK = 400 * DAY; // first-payment / prior-churn context before the window

/** Loads the collections a chart needs and runs the pure computation (charts.ts). */
export async function projectChart(project: Project, name: string, q: Record<string, unknown>, net?: FinanceSettings) {
  // Calcul dans la devise du projet, puis conversion vers la devise d'affichage demandée par l'app.
  const to = typeof q.currency === "string" && /^[A-Z]{3}$/.test(q.currency) ? q.currency : project.config.currency;
  const shown = <T extends ChartResult>(r: T): T => chartInCurrency(r, to);
  // Graphiques publicitaires (ads.ts) : agrégats adDaily, pas de reconstruction depuis les achats.
  const { AD_CHART_NAMES, projectAdChart } = await import("./ads");
  if ((AD_CHART_NAMES as readonly string[]).includes(name)) return shown(await projectAdChart(project, name, q) as any);
  if (!(CHART_NAMES as readonly string[]).includes(name)) throw new HttpError(404, "unknown_chart", `Graphiques : ${[...CHART_NAMES, ...AD_CHART_NAMES].join(", ")}`);
  const now = Date.now();
  const days = Math.min(1095, Math.max(1, Number(q.days ?? 30) || 30));
  const resolution: Resolution = q.resolution === "week" || q.resolution === "month" ? q.resolution : "day";
  const tz = parseTz(q.tz);
  const end = now, start = tz ? dayStart(dayIndex(now, tz) - (days - 1), tz) : now - (days - 1) * DAY;
  const filters: ChartFilters = {
    ...(q.store ? { store: String(q.store) } : {}), ...(q.country ? { country: String(q.country).toUpperCase() } : {}),
    ...(q.product ? { product: String(q.product) } : {}),
  };
  const data = await loadChartData(project, start, net);
  try {
    return {
      ...shown(computeChart(name, data, {
        start, end, now, tz, resolution, currency: project.config.currency, filters,
        conversionDays: q.conversionDays !== undefined ? Number(q.conversionDays) : undefined,
        retentionPeriods: q.periods !== undefined ? Number(q.periods) : undefined,
      })),
      days, filters,
    };
  } catch (e) { throw new HttpError(400, (e as Error).message); }
}

async function loadChartData(project: Project, start: number, net?: FinanceSettings): Promise<ChartData> {
  const pid = project.id;
  const from = start - LOOKBACK;
  const [subsSnap, lifetimeSnap, txSnap, evSnap, custSnap, dailySnap, paywallSnap] = await Promise.all([
    db.collectionGroup("purchases").where("projectId", "==", pid).where("expiresAt", ">", start - DAY).get(),
    db.collectionGroup("purchases").where("projectId", "==", pid).where("expiresAt", "==", null).get(),
    db.collection(`projects/${pid}/transactions`).where("at", ">=", from).get(),
    db.collection(`projects/${pid}/events`).where("at", ">=", from).get(),
    db.collection(`projects/${pid}/customers`).where("firstSeenAt", ">=", start - 31 * DAY).select("firstSeenAt", "country").get(),
    db.collection(`projects/${pid}/daily`).where("date", ">=", new Date(start).toISOString().slice(0, 10)).get(),
    db.collection(`projects/${pid}/paywallEvents`).where("at", ">=", start - 31 * DAY).get().catch(() => null),
  ]);
  // Sans les frais : chaque montant est remplacé par ce qui te revient, tous les graphiques suivent.
  const price = <T extends Record<string, any>>(p: T) => net ? netPrice(p, net) : p;
  const purchaseDocs = [...subsSnap.docs, ...lifetimeSnap.docs];
  // Les instantanés du MRR sont enregistrés avec les frais : ramenés à la même part que le MRR d'aujourd'hui.
  const share = net ? netMrrShare(purchaseDocs.map(d => d.data() as Purchase), net, project.config.currency) : 1;
  return {
    purchases: purchaseDocs.map(d => ({ ...price(d.data() as Purchase), appUserId: d.get("appUserId") as string })),
    txs: txSnap.docs.map(d => net ? netTx(d.data() as any, net) : d.data() as any),
    events: evSnap.docs.map(d => price(d.data() as any)),
    customers: custSnap.docs.map(d => ({ id: d.id, firstSeenAt: d.get("firstSeenAt"), country: d.get("country") ?? null })),
    daily: dailySnap.docs.map(d => d.data() as any).map(d => share !== 1 && typeof d.mrrMicros === "number" ? { ...d, mrrMicros: Math.round(d.mrrMicros * share) } : d),
    paywallEvents: paywallSnap && !paywallSnap.empty ? paywallSnap.docs.map(d => d.data() as any) : null,
  };
}

/** Toutes les courbes d'un business en une seule lecture des données (pages de chiffres de l'app). */
export async function projectEvolution(project: Project, q: Record<string, unknown>, net?: FinanceSettings) {
  const to = typeof q.currency === "string" && /^[A-Z]{3}$/.test(q.currency) ? q.currency : project.config.currency;
  const now = Date.now();
  const days = Math.min(366, Math.max(7, Number(q.days ?? 365) || 365));
  const tz = parseTz(q.tz);
  const start = tz ? dayStart(dayIndex(now, tz) - (days - 1), tz) : now - (days - 1) * DAY;
  const r = evolutionSeries(await loadChartData(project, start, net), { start, end: now, now, tz, currency: project.config.currency });
  return { ...r, currency: to, series: { ...r.series, mrr: r.series.mrr.map(v => convertMicros(v, project.config.currency, to)) } };
}
