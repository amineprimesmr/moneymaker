// Argent à venir (virements d'Apple et de Stripe), objectif de MRR, constats du matin et export CSV.
//
//   • Apple verse les ventes d'un mois fiscal environ 33 jours après sa fin. Ses mois ne sont pas ceux du calendrier :
//     12 mois de 5, 4 et 4 semaines, du dimanche au samedi, à partir du lendemain du dernier samedi de septembre.
//   • Google Play verse vers le 15 du mois suivant.
//   • Stripe verse en continu, avec un délai glissant (7 jours par défaut en France).

import { db } from "./store";
import { convertMicros } from "./engine";
import { insightText, money as fmtMoney, payoutLabel, allLangs, type Lang, type Txt, type ExtraLang } from "./i18n";
import { feesOf, computeWaterfall, financeSettings, FinanceSettings, Tx } from "./finance";
import { civilDay, civilDayStart, firstSaleAt, projectTz } from "./anomalies";

const DAY = 86400000;

// ── Versements attendus ─────────────────────────────────────────────────────

export interface Payout { store: string; date: number; amountMicros: number; label: string; labelEn: string; from?: number; to?: number }

/** L'exercice d'Apple finit le dernier samedi de septembre ; le suivant commence le lendemain (minuit UTC).
 *  Exception : l'exercice 2027 a 53 semaines (jusqu'au 2 oct. 2027) d'après les calendriers Adapty, RevenueCat et Qonversion ;
 *  le calendrier officiel n'est visible que dans App Store Connect. */
const fiscalYearStart = (year: number) => { if (year === 2027) return Date.UTC(2027, 9, 3); const end = Date.UTC(year, 8, 30); return end - ((new Date(end).getUTCDay() + 1) % 7) * DAY + DAY; };
const sunday = (t: number) => { const d = Math.floor(t / DAY) * DAY; return d - new Date(d).getUTCDay() * DAY; };

/** Mois fiscal d'Apple qui contient `at` : début (inclus), fin (exclue), mois nommé, date de virement attendue. Pure — unit-tested.
 *  Semaines 5-4-4. Une année sur cinq ou six a 53 semaines : Apple allonge alors décembre d'une semaine (2022-2023). */
export function appleFiscalMonth(at: number): { from: number; to: number; named: number; paidAt: number } {
  const week = sunday(at);
  let y = new Date(at).getUTCFullYear();
  if (week < fiscalYearStart(y)) y--;
  const start = fiscalYearStart(y), weeks = Math.round((fiscalYearStart(y + 1) - start) / (7 * DAY));
  const lengths = [5, 4, weeks === 53 ? 5 : 4, 5, 4, 4, 5, 4, 4, 5, 4, 4];
  let from = start;
  for (let i = 0; i < 12; i++) {
    const to = from + lengths[i] * 7 * DAY;
    if (at < to || i === 11) {
      // 33 jours après le dernier jour ; un jour férié ou un week-end repousse au jour ouvré suivant.
      let paidAt = to - DAY + 33 * DAY;
      const closed = (t: number) => { const d = new Date(t), wd = d.getUTCDay(), md = `${d.getUTCMonth() + 1}-${d.getUTCDate()}`; return wd === 0 || wd === 6 || ["12-25", "12-31", "1-1"].includes(md); };
      while (closed(paidAt)) paidAt += DAY;
      return { from, to, named: Date.UTC(y, 9 + i, 1), paidAt };
    }
    from = to;
  }
  throw new Error("unreachable");
}

/** Pure : regroupe les transactions encore non versées en virements à venir, remboursements déduits — unit-tested. */
export function upcomingPayouts(txs: Tx[], s: FinanceSettings, currency: string, now = Date.now(), stripeDelayDays = 7): Payout[] {
  const buckets = new Map<string, Payout>();
  for (const t of txs) {
    if (t.isSandbox || !t.amountMicros) continue;
    const net = feesOf({ ...t, affiliate: false }, s).netMicros * convertMicros(t.amountMicros, t.currency, currency) / t.amountMicros;
    const d = new Date(t.at);
    let p: Omit<Payout, "amountMicros">;
    if (t.store === "app_store" || t.store === "mac_app_store") {
      const m = appleFiscalMonth(t.at);
      p = { store: "app_store", date: m.paidAt, label: payoutLabel("fr", "app_store", m.named), labelEn: payoutLabel("en", "app_store", m.named), from: m.from, to: m.to };
    } else if (t.store === "play_store") {
      p = { store: "play_store", date: Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 15), label: payoutLabel("fr", "play_store", t.at), labelEn: payoutLabel("en", "play_store", t.at) };
    } else if (t.store === "stripe") {
      p = { store: "stripe", date: Math.floor(t.at / DAY) * DAY + stripeDelayDays * DAY, label: "Stripe", labelEn: "Stripe" };
    } else continue;
    if (p.date < now - DAY) continue; // déjà versé
    const key = `${p.store}|${p.date}`;
    const b = buckets.get(key) ?? { ...p, amountMicros: 0 };
    b.amountMicros += net;
    buckets.set(key, b);
  }
  // Un jour où les remboursements dépassent les ventes est repris sur le virement suivant du même store.
  const out: Payout[] = [], debt: Record<string, number> = {};
  for (const b of [...buckets.values()].sort((x, y) => x.date - y.date)) {
    const amount = Math.round(b.amountMicros + (debt[b.store] ?? 0));
    debt[b.store] = Math.min(0, amount);
    if (amount > 0) out.push({ ...b, amountMicros: amount });
  }
  return out;
}

// ── Objectif de MRR ─────────────────────────────────────────────────────────

/** Pure : régression linéaire sur l'historique de MRR → date estimée d'atteinte. */
export function goalProjection(history: { t: number; mrr: number }[], goalMicros: number, now = Date.now()) {
  const pts = history.filter(h => Number.isFinite(h.mrr)).sort((a, b) => a.t - b.t);
  if (pts.length < 7) return { slopePerMonthMicros: null, etaDate: null, reached: false };
  const n = pts.length, mx = pts.reduce((a, p) => a + p.t, 0) / n, my = pts.reduce((a, p) => a + p.mrr, 0) / n;
  const num = pts.reduce((a, p) => a + (p.t - mx) * (p.mrr - my), 0), den = pts.reduce((a, p) => a + (p.t - mx) ** 2, 0);
  const slopePerMs = den ? num / den : 0;
  const current = pts[n - 1].mrr;
  const reached = current >= goalMicros;
  const eta = !reached && slopePerMs > 0 ? now + (goalMicros - current) / slopePerMs : null;
  return { slopePerMonthMicros: Math.round(slopePerMs * 30.44 * DAY), etaDate: eta && eta - now < 20 * 365 * DAY ? Math.round(eta) : null, reached };
}

// ── Plan complet ────────────────────────────────────────────────────────────

export async function planFor(uid: string, days: number, projectIds?: string[], goalMicros?: number) {
  const snap = await db.collection("projects").where("members", "array-contains", uid).select("config.currency").get();
  const docs = projectIds?.length ? snap.docs.filter(d => projectIds.includes(d.id)) : snap.docs;
  const cur = docs[0]?.get("config.currency") ?? "EUR";
  const s = await financeSettings(uid);
  const since = Date.now() - Math.max(days, 75) * DAY; // assez d'historique pour les virements Apple en attente
  const [txs, history] = await Promise.all([
    Promise.all(docs.map(async p => (await db.collection(`projects/${p.id}/transactions`).where("at", ">=", since)
      .select("store", "amountMicros", "currency", "country", "kind", "isSandbox", "at", "affiliate", "feeMicros").get()).docs.map(d => d.data() as Tx))).then(a => a.flat()),
    Promise.all(docs.map(async p => (await db.collection(`projects/${p.id}/daily`).orderBy("date", "desc").limit(90).get()).docs.map(d => d.data()))).then(a => a.flat()),
  ]);
  const w = computeWaterfall(txs.filter(t => t.at >= Date.now() - days * DAY), s, cur, days);
  // Historique de MRR agrégé par date.
  const byDate = new Map<string, number>();
  for (const h of history) if (h.date) byDate.set(h.date, (byDate.get(h.date) ?? 0) + convertMicros(h.mrrMicros ?? 0, h.currency ?? cur, cur));
  const mrrHistory = [...byDate.entries()].map(([d, mrr]) => ({ t: Date.parse(d + "T00:00:00Z"), mrr }));
  return {
    currency: cur, days,
    waterfall: w,
    payouts: upcomingPayouts(txs, s, cur).slice(0, 12),
    goal: goalMicros ? { goalMicros, ...goalProjection(mrrHistory, goalMicros) } : null,
    mrrHistory: mrrHistory.sort((a, b) => a.t - b.t).slice(-90),
  };
}

// ── Export des ventes (CSV) ──────────────────────────────────────────────────

export async function accountingCsv(uid: string, month: string, projectIds?: string[]) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("invalid_month");
  const [y, m] = month.split("-").map(Number);
  const from = Date.UTC(y, m - 1, 1), to = Date.UTC(y, m, 1);
  const snap = await db.collection("projects").where("members", "array-contains", uid).select("name", "config.currency").get();
  const docs = projectIds?.length ? snap.docs.filter(d => projectIds.includes(d.id)) : snap.docs;
  const s = await financeSettings(uid);
  const cur = docs[0]?.get("config.currency") ?? "EUR";
  const rows: string[][] = [["date", "business", "store", "pays", "type", "devise_origine", "montant_origine", `paye_par_le_client_${cur}`, `garde_par_le_store_ou_stripe_${cur}`, `pour_toi_${cur}`, "frais"]];
  const total = { gross: 0, net: 0 };
  const e = (v: number) => (v / 1e6).toFixed(2);
  for (const p of docs) {
    const tx = await db.collection(`projects/${p.id}/transactions`).where("at", ">=", from).where("at", "<", to).get();
    for (const d of tx.docs) {
      const t = d.data() as Tx;
      if (t.isSandbox || !t.amountMicros) continue;
      const w = computeWaterfall([t], s, cur, 30);
      total.gross += w.grossMicros; total.net += w.netRevenueMicros;
      rows.push([new Date(t.at).toISOString().slice(0, 10), String(p.get("name") ?? ""), t.store, (t.country ?? "??").toUpperCase(), t.kind, t.currency, e(t.amountMicros),
        e(w.grossMicros), e(w.grossMicros - w.netRevenueMicros), e(w.netRevenueMicros), w.byStore[t.store]?.estimated ? "estimés" : "réels"]);
    }
  }
  rows.push(["total", "", "", "", "", "", "", e(total.gross), e(total.gross - total.net), e(total.net)]);
  const esc = (raw: string) => { const v = /^[=+@\t]/.test(raw) ? `'${raw}` : raw; return /[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }; // jamais de formule dans un tableur
  return "﻿" + rows.map(r => r.map(esc).join(";")).join("\n");
}

// ── Constats du matin (historique seulement, jamais notifiés) ────────────────

export interface Insight { type: "SALES_DROP" | "REFUND_SPIKE" | "BILLING_FAILURES" | "FIRST_SALE_COUNTRY"; projectId: string; projectName: string; title: string; body: string; titleEn: string; bodyEn: string; i18n: Record<ExtraLang, Txt>; at: number }

/** Pure : compare la veille à la moyenne quotidienne des `baseline.days` jours précédents (28 au plus) — unit-tested. */
export function detectInsights(project: { id: string; name: string }, yesterday: { revenue: number; refunds: number; billing: number; countries: string[] },
  baseline: { revenuePerDay: number; refundsPerDay: number; billingPerDay: number; knownCountries: Set<string>; days?: number }, currency: string, now = Date.now()): Insight[] {
  const days = baseline.days ?? 28;
  const out: Insight[] = [];
  const base = { projectId: project.id, projectName: project.name, at: now };
  const both = (type: Insight["type"], f: (lang: Lang) => Txt) => out.push({ ...base, type, ...allLangs(f) });
  const m = (lang: Lang) => (v: number) => fmtMoney(lang, v, currency, 0);
  // Moins de 7 jours d'historique : une moyenne n'a pas de sens, pas d'alerte de ventes.
  if (days >= 7 && baseline.revenuePerDay >= 20e6 && yesterday.revenue < baseline.revenuePerDay * 0.4)
    both("SALES_DROP", l => insightText.SALES_DROP(l, project.name, m(l)(yesterday.revenue), m(l)(baseline.revenuePerDay), days));
  if (yesterday.refunds >= 3 && yesterday.refunds > baseline.refundsPerDay * 3)
    both("REFUND_SPIKE", l => insightText.REFUND_SPIKE(l, project.name, yesterday.refunds, baseline.refundsPerDay));
  if (yesterday.billing >= 3 && yesterday.billing > baseline.billingPerDay * 3)
    both("BILLING_FAILURES", l => insightText.BILLING_FAILURES(l, project.name, yesterday.billing));
  for (const cc of yesterday.countries) if (!baseline.knownCountries.has(cc) && cc !== "??")
    both("FIRST_SALE_COUNTRY", l => insightText.FIRST_SALE_COUNTRY(l, project.name, cc));
  return out;
}

/** La veille (jour civil du business, Paris par défaut) contre les jours précédents depuis la première vente, 28 au plus. */
export async function insightsForProject(projectId: string, now = Date.now()) {
  const p = await db.doc(`projects/${projectId}`).get();
  const cur = p.get("config.currency") ?? "EUR";
  const tz = projectTz(p.get("config")), today = civilDay(now, tz);
  const dayStart = civilDayStart(today, tz), yStart = civilDayStart(today - 1, tz), bStart = civilDayStart(today - 29, tz);
  const first = await firstSaleAt(projectId);
  const days = first === null ? 0 : Math.max(0, today - 1 - Math.max(civilDay(first, tz), today - 29));
  const [tx, ev, allCountries] = await Promise.all([
    db.collection(`projects/${projectId}/transactions`).where("at", ">=", bStart).where("at", "<", dayStart).select("amountMicrosProject", "isSandbox", "at", "country", "kind").get(),
    db.collection(`projects/${projectId}/events`).where("at", ">=", bStart).where("at", "<", dayStart).select("type", "isSandbox", "at").get(),
    db.collection(`projects/${projectId}/transactions`).where("at", "<", yStart).select("country").limit(5000).get(),
  ]);
  const y = { revenue: 0, refunds: 0, billing: 0, countries: [] as string[] }, b = { revenue: 0, refunds: 0, billing: 0 };
  const yCountries = new Set<string>();
  for (const d of tx.docs) {
    const t = d.data(); if (t.isSandbox) continue;
    const inY = t.at >= yStart, v = Number(t.amountMicrosProject ?? 0);
    if (v > 0) { if (inY) { y.revenue += v; yCountries.add(t.country ?? "??"); } else b.revenue += v; }
  }
  for (const d of ev.docs) {
    const e = d.data(); if (e.isSandbox) continue;
    const inY = e.at >= yStart;
    if (e.type === "REFUND") inY ? y.refunds++ : b.refunds++;
    if (e.type === "BILLING_ISSUE") inY ? y.billing++ : b.billing++;
  }
  y.countries = [...yCountries];
  const known = new Set(allCountries.docs.map(d => d.get("country") ?? "??"));
  const per = (v: number) => v / Math.max(days, 1);
  return detectInsights({ id: projectId, name: String(p.get("name") ?? "") }, y,
    { revenuePerDay: per(b.revenue), refundsPerDay: per(b.refunds), billingPerDay: per(b.billing), knownCountries: known, days }, cur, now);
}
